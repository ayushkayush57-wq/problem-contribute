import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { CryptoService } from '../../src/common/crypto/crypto.service';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { CreditService } from '../../src/modules/credit/credit.service';
import { DEV_KYC_WEBHOOK_SECRET } from '../../src/modules/application-journey/journey-webhook';
import {
  auth,
  bootApp,
  customerLogin,
  login,
  makeCategory,
  makePartner,
  makeStaff,
  newPhone,
  resetData,
  setSetting,
  signWebhook,
} from './helpers';

const PAN = 'ABCDE1234F';
const DOB = '1990-04-12';

describe('E5 credit + E6 KYC/AA/e-sign/e-mandate (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const srv = () => app.getHttpServer();

  beforeAll(async () => {
    process.env.THROTTLE_CREDIT_PULL_PER_MINUTE = '100000';
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  async function newCustomer() {
    const phone = newPhone();
    const c = await customerLogin(app, phone);
    return { ...c, phone, h: auth(c.token) };
  }
  async function grantCredit(h: { Authorization: string }) {
    const st = await request(srv()).get('/api/v1/me/credit/consent').set(h).expect(200);
    return request(srv())
      .post('/api/v1/me/credit/consent')
      .set(h)
      .send({ granted: true, version: st.body.data.text.version })
      .expect(200);
  }
  const pull = (h: { Authorization: string }, body: object = { pan: PAN, dob: DOB }) =>
    request(srv()).post('/api/v1/me/credit/report').set(h).send(body);

  describe('credit: consent, pull, masking', () => {
    it('refuses a pull without consent, supports a decline path, and rejects a stale consent version', async () => {
      const c = await newCustomer();
      const r = await pull(c.h).expect(403);
      expect(JSON.stringify(r.body)).toContain('CONSENT_REQUIRED');
      const st = await request(srv()).get('/api/v1/me/credit/consent').set(c.h).expect(200);
      expect(st.body.data.simulated).toBe(true);
      expect(st.body.data.active).toBe(false);
      await request(srv())
        .post('/api/v1/me/credit/consent')
        .set(c.h)
        .send({ granted: true, version: st.body.data.text.version + 5 })
        .expect(409);
      const declined = await request(srv())
        .post('/api/v1/me/credit/consent')
        .set(c.h)
        .send({ granted: false, version: st.body.data.text.version })
        .expect(200);
      expect(declined.body.data).toMatchObject({ active: false, declined: true });
      await pull(c.h).expect(403);
      expect(await prisma.creditConsent.count()).toBe(0); // a decline creates no consent artefact
      expect(await prisma.creditReport.count()).toBe(0);
    });

    it('pulls a soft report: simulated badge data, PAN masked everywhere, encrypted at rest, audited', async () => {
      const c = await newCustomer();
      await grantCredit(c.h);
      const consent = await prisma.creditConsent.findFirstOrThrow();
      expect(consent.purpose).toBe('CREDIT_BUREAU_SOFTPULL');
      expect((consent.artefact as { softPullOnly: boolean }).softPullOnly).toBe(true);
      const res = await pull(c.h).expect(201);
      const d = res.body.data;
      expect(d.simulated).toBe(true);
      expect(d.softPull).toBe(true);
      expect(d.score).toBeGreaterThanOrEqual(300);
      expect(d.identity.panMasked).toBe('ABCxxxx34F');
      expect(d.factors).toHaveLength(5);
      expect(JSON.stringify(res.body)).not.toContain(PAN);
      const get = await request(srv()).get('/api/v1/me/credit/report').set(c.h).expect(200);
      expect(get.headers['cache-control']).toContain('no-store');
      expect(JSON.stringify(get.body)).not.toContain(PAN);
      const row = await prisma.creditReport.findFirstOrThrow();
      expect(row.mode).toBe('SIMULATOR');
      expect(row.payloadEncrypted).not.toContain(PAN);
      expect(row.payloadEncrypted).not.toContain('Lender');
      expect(JSON.stringify(row.factors)).not.toContain(PAN);
      expect(app.get(CryptoService).decrypt(row.payloadEncrypted)).toContain(PAN); // only inside the ciphertext
      const audits = await prisma.auditLog.findMany({
        where: { action: { startsWith: 'credit.' } },
      });
      expect(audits.map((a) => a.action)).toEqual(
        expect.arrayContaining([
          'credit.consent_granted',
          'credit.report_pulled',
          'credit.report_viewed',
        ]),
      );
      expect(JSON.stringify(audits)).not.toContain(PAN);
      const hist = await request(srv()).get('/api/v1/me/credit/history').set(c.h).expect(200);
      expect(hist.body.data).toHaveLength(1);
    });

    it('validates input (PAN shape, unknown fields) and enforces once per interval unless staff policy allows', async () => {
      const c = await newCustomer();
      await grantCredit(c.h);
      await pull(c.h, { pan: 'bad', dob: DOB }).expect(400);
      await pull(c.h, { pan: PAN, dob: DOB, aadhaar: '123412341234' }).expect(400);
      await pull(c.h, { pan: PAN, dob: '2015-01-01' }).expect(400);
      await pull(c.h).expect(201);
      const again = await pull(c.h).expect(409);
      expect(JSON.stringify(again.body)).toContain('REPORT_TOO_RECENT');
      expect(JSON.stringify(again.body)).toContain('nextEligibleAt');
      await setSetting(prisma, 'credit.force_refresh_allowed', true);
      await pull(c.h).expect(201);
      expect(await prisma.creditReport.count()).toBe(2);
      expect(await prisma.creditScoreSnapshot.count()).toBe(2);
    });

    it('two concurrent pulls create one report', async () => {
      const c = await newCustomer();
      await grantCredit(c.h);
      const rs = await Promise.all([pull(c.h), pull(c.h)]);
      expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await prisma.creditReport.count()).toBe(1);
    });

    it('is owner-only: another customer, staff and anonymous callers cannot read it', async () => {
      const a = await newCustomer();
      const b = await newCustomer();
      await grantCredit(a.h);
      await pull(a.h).expect(201);
      expect((await request(srv()).get('/api/v1/me/credit/report').set(b.h)).status).toBe(403);
      await request(srv()).get('/api/v1/me/credit/report').expect(401);
      const staff = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, staff.email);
      await request(srv()).get('/api/v1/me/credit/report').set(auth(s.accessToken)).expect(403);
    });
  });

  describe('credit: explainer, simulator, plan, alerts', () => {
    it('serves the public guide and a transparent what-if estimate labelled ESTIMATE', async () => {
      const guide = await request(srv()).get('/api/v1/credit/guide').expect(200);
      expect(
        guide.body.data.weights.reduce((s: number, w: { weightPct: number }) => s + w.weightPct, 0),
      ).toBe(100);
      expect(guide.body.data.dispute.steps.length).toBeGreaterThan(2);
      const c = await newCustomer();
      await grantCredit(c.h);
      await request(srv())
        .post('/api/v1/me/credit/simulate')
        .set(c.h)
        .send({ actions: [{ type: 'CLEAR_DUES' }] })
        .expect(404); // no report yet
      await pull(c.h).expect(201);
      const sim = await request(srv())
        .post('/api/v1/me/credit/simulate')
        .set(c.h)
        .send({
          actions: [
            { type: 'PAY_DOWN_UTILISATION', targetPct: 10 },
            { type: 'NEW_ENQUIRY', count: 1 },
          ],
        })
        .expect(200);
      expect(sim.body.data.label).toBe('ESTIMATE');
      expect(sim.body.data.simulated).toBe(true);
      expect(sim.body.data.steps).toHaveLength(2);
      expect(sim.body.data.disclaimer).toMatch(/estimate/i);
      await request(srv())
        .post('/api/v1/me/credit/simulate')
        .set(c.h)
        .send({ actions: [{ type: 'CLOSE_ACCOUNT', accountId: 'nope' }] })
        .expect(400);
      await request(srv())
        .post('/api/v1/me/credit/simulate')
        .set(c.h)
        .send({ actions: [] })
        .expect(400);
      const plan = await request(srv()).get('/api/v1/me/credit/plan').set(c.h).expect(200);
      expect(plan.body.data.label).toBe('ESTIMATE');
      if (plan.body.data.actions.length) {
        const first = plan.body.data.actions[0];
        await request(srv())
          .post(`/api/v1/me/credit/plan/${first.id}/reminder`)
          .set(c.h)
          .send({ inDays: 7 })
          .expect(201);
        expect(await prisma.job.count({ where: { queue: 'credit.reminder' } })).toBe(1);
        await request(srv())
          .post('/api/v1/me/credit/plan/not-an-action/reminder')
          .set(c.h)
          .send({ inDays: 7 })
          .expect(404);
      }
    });

    it('monitoring refreshes stale reports and raises alerts + in-app notifications for drops and new enquiries', async () => {
      const c = await newCustomer();
      await grantCredit(c.h);
      await pull(c.h).expect(201);
      const credit = app.get(CreditService);
      const crypto = app.get(CryptoService);
      // Fresh report: nothing to do.
      expect((await credit.runMonitoring()).refreshed).toBe(0);
      // Make the stored report look like a much better, older one so the refresh shows a drop and a new enquiry.
      const row = await prisma.creditReport.findFirstOrThrow();
      const payload = JSON.parse(crypto.decrypt(row.payloadEncrypted)) as {
        report: { score: number; enquiries: unknown[] };
      };
      payload.report.score = 890;
      payload.report.enquiries = [];
      await prisma.creditReport.update({
        where: { id: row.id },
        data: {
          payloadEncrypted: crypto.encrypt(JSON.stringify(payload)),
          fetchedAt: new Date(Date.now() - 40 * 86_400_000),
        },
      });
      const out = await credit.runMonitoring();
      expect(out.refreshed).toBe(1);
      const alerts = await request(srv()).get('/api/v1/me/credit/alerts').set(c.h).expect(200);
      const kinds = alerts.body.data.map((a: { kind: string }) => a.kind);
      expect(kinds).toEqual(expect.arrayContaining(['SCORE_DROP', 'NEW_ENQUIRY']));
      const user = await prisma.customer.findFirstOrThrow();
      const notes = await prisma.inAppNotification.findMany({ where: { userId: user.userId } });
      expect(notes.length).toBe(kinds.length);
      expect(notes.every((n) => n.link === '/account/credit')).toBe(true);
      await request(srv())
        .post(`/api/v1/me/credit/alerts/${alerts.body.data[0].id}/read`)
        .set(c.h)
        .expect(200);
      expect(await prisma.creditScoreSnapshot.count()).toBe(2);
      // Monitoring can be switched off by policy.
      await setSetting(prisma, 'credit.monitoring_enabled', false);
      await prisma.creditReport.updateMany({
        data: { fetchedAt: new Date(Date.now() - 90 * 86_400_000) },
      });
      expect((await credit.runMonitoring()).refreshed).toBe(0);
    });

    it('creditScoreBandFor returns a band only with active consent and a fresh report', async () => {
      const credit = app.get(CreditService);
      const c = await newCustomer();
      const cust = await prisma.customer.findFirstOrThrow();
      expect(await credit.creditScoreBandFor(cust.id)).toBeNull();
      await grantCredit(c.h);
      expect(await credit.creditScoreBandFor(cust.id)).toBeNull(); // consent but no report
      await pull(c.h).expect(201);
      expect(['POOR', 'FAIR', 'GOOD', 'VERY_GOOD', 'EXCELLENT']).toContain(
        await credit.creditScoreBandFor(cust.id),
      );
      await prisma.creditReport.updateMany({
        data: { fetchedAt: new Date(Date.now() - 45 * 86_400_000) },
      });
      expect(await credit.creditScoreBandFor(cust.id)).toBeNull(); // stale
      await prisma.creditReport.updateMany({ data: { fetchedAt: new Date() } });
      await request(srv()).delete('/api/v1/me/credit/consent').set(c.h).expect(200);
      expect(await credit.creditScoreBandFor(cust.id)).toBeNull(); // withdrawn
    });
  });

  describe('credit: withdrawal and admin', () => {
    it('withdrawal deletes reports, history and alerts immediately by default and blocks further use', async () => {
      const c = await newCustomer();
      await grantCredit(c.h);
      await pull(c.h).expect(201);
      const cust = await prisma.customer.findFirstOrThrow();
      await prisma.creditAlert.create({ data: { customerId: cust.id, kind: 'NEW_ENQUIRY' } });
      const w = await request(srv()).delete('/api/v1/me/credit/consent').set(c.h).expect(200);
      expect(w.body.data).toMatchObject({ active: false, dataDeleted: true });
      expect(await prisma.creditReport.count()).toBe(0);
      expect(await prisma.creditScoreSnapshot.count()).toBe(0);
      expect(await prisma.creditAlert.count()).toBe(0);
      expect((await prisma.creditConsent.findFirstOrThrow()).withdrawnAt).not.toBeNull(); // evidence kept
      await request(srv()).get('/api/v1/me/credit/report').set(c.h).expect(403);
      await pull(c.h).expect(403);
      expect(await prisma.auditLog.count({ where: { action: 'credit.consent_withdrawn' } })).toBe(
        1,
      );
    });

    it('withdrawal honours a retention setting, then the purge job removes the data', async () => {
      await setSetting(prisma, 'credit.withdrawal_retention_days', 7);
      const c = await newCustomer();
      await grantCredit(c.h);
      await pull(c.h).expect(201);
      const w = await request(srv()).delete('/api/v1/me/credit/consent').set(c.h).expect(200);
      expect(w.body.data).toMatchObject({ dataDeleted: false, retentionDays: 7 });
      expect(await prisma.creditReport.count()).toBe(1);
      await request(srv()).get('/api/v1/me/credit/report').set(c.h).expect(403); // not viewable meanwhile
      await prisma.creditReport.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      await app.get(CreditService).purgeExpired();
      expect(await prisma.creditReport.count()).toBe(0);
      expect(await prisma.creditScoreSnapshot.count()).toBe(0);
    });

    it('admin sees masked data only, needs credit:view_reports, and every read is audited', async () => {
      const c = await newCustomer();
      await grantCredit(c.h);
      await pull(c.h).expect(201);
      const cust = await prisma.customer.findFirstOrThrow();
      const admin = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const noPerm = await login(app, (await makeStaff(prisma, ['security_admin'])).email);
      await request(srv())
        .get(`/api/v1/admin/credit/customers/${cust.publicId}`)
        .set(auth(noPerm.accessToken))
        .expect(403);
      const r = await request(srv())
        .get(`/api/v1/admin/credit/customers/${cust.publicId}`)
        .set(auth(admin.accessToken))
        .expect(200);
      expect(r.body.data.report.simulated).toBe(true);
      expect(JSON.stringify(r.body)).not.toContain(PAN);
      expect(r.body.data.report.accounts).toBeUndefined();
      const list = await request(srv())
        .get('/api/v1/admin/credit/reports')
        .set(auth(admin.accessToken))
        .expect(200);
      expect(list.body.meta.total).toBe(1);
      expect(JSON.stringify(list.body)).not.toContain(PAN);
      expect(await prisma.auditLog.count({ where: { action: 'credit.admin_viewed' } })).toBe(1);
    });
  });

  // ───────────────────────── E6 ─────────────────────────
  async function makeApplication(customerPublicId: string) {
    const cust = await prisma.customer.findUniqueOrThrow({ where: { publicId: customerPublicId } });
    const cat = await makeCategory(prisma, 'personal_loan');
    const partner = await makePartner(prisma);
    const admin = await makeStaff(prisma, ['super_admin']);
    const product = await prisma.product.create({
      data: {
        publicId: `prd_${Date.now()}`,
        slug: `p-${Date.now()}`,
        name: 'P',
        categoryId: cat.id,
        partnerId: partner.id,
        createdBy: admin.id,
        updatedBy: admin.id,
      },
    });
    const ver = await prisma.consentVersion.findFirst();
    const rec = await prisma.consentRecord.create({
      data: {
        subjectType: 'LEAD',
        subjectId: 'x',
        consentVersionId: ver?.id ?? (await seedAnyConsentVersion()),
        granted: true,
        channel: 'WEB',
      },
    });
    const lead = await prisma.lead.create({
      data: {
        publicId: `lead_${Date.now()}`,
        customerId: cust.id,
        categoryId: cat.id,
        vertical: 'LOAN',
        source: 'WEB',
        name: 'N',
        phoneEncrypted: 'e',
        phoneHash: `h${Date.now()}`,
        phoneLast4: '1',
        consentRecordId: rec.id,
      },
    });
    return prisma.application.create({
      data: {
        publicId: `app_${Date.now()}`,
        reference: `APP-${Date.now()}`,
        leadId: lead.id,
        customerId: cust.id,
        productId: product.id,
        partnerId: partner.id,
      },
    });
  }
  async function seedAnyConsentVersion() {
    const v = await prisma.consentVersion.create({
      data: {
        purpose: 'LEAD_SUBMISSION',
        version: 1,
        text: 'x',
        textHash: 'x',
        effectiveAt: new Date(),
      },
    });
    return v.id;
  }
  async function grantJourney(h: { Authorization: string }, purpose: string) {
    const list = await request(srv()).get('/api/v1/me/journey-consents').set(h).expect(200);
    const p = list.body.data.find((x: { purpose: string }) => x.purpose === purpose);
    await request(srv())
      .post('/api/v1/me/journey-consents')
      .set(h)
      .send({ purpose, granted: true, version: p.version })
      .expect(200);
  }

  describe('E6: KYC steps', () => {
    it('requires consent, enforces ownership, never stores/returns a full PAN, and is idempotent', async () => {
      const a = await newCustomer();
      const b = await newCustomer();
      const application = await makeApplication(a.customer.publicId);
      const base = `/api/v1/me/applications/${application.publicId}`;
      await request(srv()).post(`${base}/kyc/pan`).set(a.h).send({ pan: PAN }).expect(403);
      await grantJourney(a.h, 'KYC_VERIFICATION');
      // someone else's application is a 404, with or without consent
      await grantJourney(b.h, 'KYC_VERIFICATION');
      await request(srv()).post(`${base}/kyc/pan`).set(b.h).send({ pan: PAN }).expect(404);
      await request(srv()).get(`${base}/journey`).set(b.h).expect(404);
      // Aadhaar numbers are not accepted anywhere
      await request(srv())
        .post(`${base}/kyc/pan`)
        .set(a.h)
        .send({ pan: PAN, aadhaar: '123412341234' })
        .expect(400);
      const ok = await request(srv())
        .post(`${base}/kyc/pan`)
        .set(a.h)
        .send({ pan: PAN })
        .expect(200);
      expect(ok.body.data).toMatchObject({ kind: 'PAN', status: 'VERIFIED', simulated: true });
      expect(ok.body.data.summary.panMasked).toBe('ABCxxxx34F');
      expect(JSON.stringify(ok.body)).not.toContain(PAN);
      const again = await request(srv())
        .post(`${base}/kyc/pan`)
        .set(a.h)
        .send({ pan: PAN })
        .expect(200);
      expect(again.body.data.id).toBe(ok.body.data.id);
      expect(await prisma.kycRecord.count({ where: { kind: 'PAN' } })).toBe(1);
      const rec = await prisma.kycRecord.findFirstOrThrow();
      expect(JSON.stringify(rec)).not.toContain(PAN);
      // invalid PAN (simulator rule: ends in X)
      const bad = await request(srv())
        .post(`${base}/kyc/pan`)
        .set(a.h)
        .send({ pan: 'ABCDE1234X' })
        .expect(200);
      expect(bad.body.data.status).toBe('FAILED');
    });

    it('DigiLocker: simulated redirect, masked fields only, replay-safe return', async () => {
      const a = await newCustomer();
      const application = await makeApplication(a.customer.publicId);
      const base = `/api/v1/me/applications/${application.publicId}`;
      await grantJourney(a.h, 'KYC_VERIFICATION');
      const s = await request(srv()).post(`${base}/kyc/digilocker`).set(a.h).expect(200);
      expect(s.body.data.redirectUrl).toContain('/account/simulated-provider');
      expect(s.body.data.simulated).toBe(true);
      const dbl = await request(srv()).post(`${base}/kyc/digilocker`).set(a.h).expect(200);
      expect(dbl.body.data.id).toBe(s.body.data.id); // double click: same attempt
      const id = s.body.data.id as string;
      await request(srv())
        .post(`${base}/kyc/digilocker/${id}/return`)
        .set(a.h)
        .send({ code: 'sim-approve' })
        .expect(200);
      const r2 = await request(srv())
        .post(`${base}/kyc/digilocker/${id}/return`)
        .set(a.h)
        .send({ code: 'sim-decline' })
        .expect(200);
      expect(r2.body.data.status).toBe('VERIFIED'); // a replayed/late return cannot flip a verified record
      expect(r2.body.data.summary.aadhaarMasked).toMatch(/^xxxx xxxx \d{4}$/);
      expect(r2.body.data.summary.nameMasked).toContain('*');
      const row = await prisma.kycRecord.findUniqueOrThrow({ where: { id } });
      expect(row.payloadEncrypted).not.toContain('Simulated');
      expect(JSON.stringify(row.maskedSummary)).not.toMatch(/Simulated Customer/);
    });

    it('video KYC and bank penny-drop run through their state machines', async () => {
      const a = await newCustomer();
      const application = await makeApplication(a.customer.publicId);
      const base = `/api/v1/me/applications/${application.publicId}`;
      await grantJourney(a.h, 'KYC_VERIFICATION');
      const v = await request(srv()).post(`${base}/kyc/video`).set(a.h).expect(200);
      expect(v.body.data.sessionUrl).toContain('simulated-provider');
      const pending = await request(srv())
        .post(`${base}/kyc/video/${v.body.data.id}/return`)
        .set(a.h)
        .send({})
        .expect(200);
      expect(pending.body.data.status).toBe('IN_PROGRESS');
      const done = await request(srv())
        .post(`${base}/kyc/video/${v.body.data.id}/return`)
        .set(a.h)
        .send({ hint: 'approve' })
        .expect(200);
      expect(done.body.data.status).toBe('VERIFIED');
      const pd = await request(srv())
        .post(`${base}/kyc/bank`)
        .set(a.h)
        .send({ accountNumber: '123456789012', ifsc: 'HDFC0001234' })
        .expect(200);
      expect(pd.body.data.status).toBe('VERIFIED');
      expect(pd.body.data.summary.accountMasked).toBe('xxxx9012');
      expect(JSON.stringify(pd.body)).not.toContain('123456789012');
      const failed = await request(srv())
        .post(`${base}/kyc/bank`)
        .set(a.h)
        .send({ accountNumber: '123456780000', ifsc: 'HDFC0001234' })
        .expect(200);
      expect(failed.body.data.status).toBe('FAILED');
      const j = await request(srv()).get(`${base}/journey`).set(a.h).expect(200);
      const done2 = j.body.data.checklist
        .filter((c: { done: boolean }) => c.done)
        .map((c: { key: string }) => c.key);
      expect(done2).toEqual(expect.arrayContaining(['VIDEO_KYC', 'BANK_PENNYDROP']));
    });
  });

  describe('E6: Account Aggregator, e-sign, e-mandate, webhooks, admin', () => {
    it('AA consent flow produces derived figures only and can be revoked', async () => {
      const a = await newCustomer();
      const application = await makeApplication(a.customer.publicId);
      const base = `/api/v1/me/applications/${application.publicId}`;
      await request(srv())
        .post(`${base}/aa/consent`)
        .set(a.h)
        .send({ handle: 'asha@onemoney' })
        .expect(403);
      await grantJourney(a.h, 'ACCOUNT_AGGREGATOR_ANALYSIS');
      await request(srv()).post(`${base}/aa/consent`).set(a.h).send({ handle: 'nope' }).expect(400);
      const s = await request(srv())
        .post(`${base}/aa/consent`)
        .set(a.h)
        .send({ handle: 'asha@onemoney' })
        .expect(200);
      expect(s.body.data.redirectUrl).toContain('simulated-provider');
      const row = await prisma.accountAggregatorConsent.findFirstOrThrow();
      expect(row.handleEncrypted).not.toContain('asha');
      expect(row.handleHash).toHaveLength(64);
      const aaId = s.body.data.id as string;
      const done = await request(srv())
        .post(`${base}/aa/consent/${aaId}/return`)
        .set(a.h)
        .send({ hint: 'approve' })
        .expect(200);
      expect(done.body.data.status).toBe('ACTIVE');
      const an = done.body.data.analysis;
      expect(an.simulated).toBe(true);
      expect(Number(an.monthlyIncomeMinor)).toBeGreaterThan(0);
      expect(an).toHaveProperty('foirBps');
      expect(an).toHaveProperty('bounceCount');
      expect(an).toHaveProperty('cashFlowScore');
      expect(JSON.stringify(an)).not.toMatch(/transactions?|account/i);
      await request(srv()).post(`${base}/aa/consent/${aaId}/fetch`).set(a.h).expect(200);
      expect(await prisma.bankStatementAnalysis.count()).toBe(2);
      const rv = await request(srv()).delete(`${base}/aa/consent/${aaId}`).set(a.h).expect(200);
      expect(rv.body.data.status).toBe('REVOKED');
      await request(srv()).post(`${base}/aa/consent/${aaId}/fetch`).set(a.h).expect(409);
      const b = await newCustomer();
      await request(srv()).post(`${base}/aa/consent/${aaId}/return`).set(b.h).send({}).expect(404);
    });

    it('e-sign and e-mandate: simulated sign/mandate pages complete via return; terminal states are final', async () => {
      const a = await newCustomer();
      const application = await makeApplication(a.customer.publicId);
      const base = `/api/v1/me/applications/${application.publicId}`;
      const e = await request(srv()).post(`${base}/esign`).set(a.h).expect(200);
      expect(e.body.data.signUrl).toContain('simulated-provider');
      expect(e.body.data.status).toBe('SENT');
      const signed = await request(srv())
        .post(`${base}/esign/${e.body.data.id}/return`)
        .set(a.h)
        .send({ hint: 'approve' })
        .expect(200);
      expect(signed.body.data.status).toBe('SIGNED');
      const later = await request(srv())
        .post(`${base}/esign/${e.body.data.id}/return`)
        .set(a.h)
        .send({ hint: 'decline' })
        .expect(200);
      expect(later.body.data.status).toBe('SIGNED');
      // mandate needs a bank
      await request(srv())
        .post(`${base}/mandate`)
        .set(a.h)
        .send({ kind: 'ENACH', maxAmountMinor: '2500000' })
        .expect(400);
      const m = await request(srv())
        .post(`${base}/mandate`)
        .set(a.h)
        .send({
          kind: 'ENACH',
          maxAmountMinor: '2500000',
          bankName: 'Test Bank',
          accountLast4: '9012',
        })
        .expect(200);
      const mid = m.body.data.id as string;
      const act = await request(srv())
        .post(`${base}/mandate/${mid}/return`)
        .set(a.h)
        .send({ hint: 'approve' })
        .expect(200);
      expect(act.body.data).toMatchObject({ status: 'ACTIVE', bankMasked: 'Test Bank xxxx9012' });
      await request(srv())
        .post(`${base}/mandate`)
        .set(a.h)
        .send({
          kind: 'UPI_AUTOPAY',
          maxAmountMinor: '2500000',
          bankName: 'Test Bank',
          accountLast4: '9012',
        })
        .expect(409);
      await request(srv()).delete(`${base}/mandate/${mid}`).set(a.h).expect(200);
      await request(srv()).delete(`${base}/mandate/${mid}`).set(a.h).expect(200); // idempotent
      const j = await request(srv()).get(`${base}/journey`).set(a.h).expect(200);
      expect(j.body.data.mandates[0].status).toBe('CANCELLED');
      expect(j.body.data.esign[0].simulated).toBe(true);
      // a closed application refuses new steps
      await prisma.application.update({
        where: { id: application.id },
        data: { status: 'CANCELLED' },
      });
      await request(srv()).post(`${base}/esign`).set(a.h).expect(409);
    });

    it('webhooks: signature required, replay-safe, out-of-order safe, idempotent', async () => {
      const a = await newCustomer();
      const application = await makeApplication(a.customer.publicId);
      const base = `/api/v1/me/applications/${application.publicId}`;
      const e = await request(srv()).post(`${base}/esign`).set(a.h).expect(200);
      const row = await prisma.eSignRequest.findUniqueOrThrow({ where: { id: e.body.data.id } });
      const send = (body: object, secret = DEV_KYC_WEBHOOK_SECRET, offset = 0) => {
        const { raw, header } = signWebhook(secret, body, offset);
        return request(srv())
          .post('/api/v1/webhooks/kyc/simulator')
          .set('content-type', 'application/json')
          .set('x-signature', header)
          .send(raw);
      };
      const ev = {
        eventId: 'evt_sign_0001',
        type: 'ESIGN_STATUS',
        providerRef: row.providerRef,
        status: 'SIGNED',
      };
      await request(srv()).post('/api/v1/webhooks/kyc/simulator').send(ev).expect(401);
      await send(ev, 'wrong-secret-wrong-secret-wrong').expect(401);
      await send(ev, DEV_KYC_WEBHOOK_SECRET, -3600).expect(401); // stale timestamp
      const first = await send(ev).expect(202);
      expect(first.body.data.result).toBe('APPLIED');
      const dup = await send(ev).expect(202);
      expect(dup.body.data.result).toBe('DUPLICATE');
      expect((await prisma.eSignRequest.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
        'SIGNED',
      );
      // a late "declined" with a new event id cannot move a terminal state
      const late = await send({ ...ev, eventId: 'evt_sign_0002', status: 'DECLINED' }).expect(202);
      expect(late.body.data.result).toBe('STALE');
      expect((await prisma.eSignRequest.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
        'SIGNED',
      );
      // unknown reference is ignored without revealing anything
      const unk = await send({
        ...ev,
        eventId: 'evt_sign_0003',
        providerRef: 'sim_esign_unknown',
      }).expect(202);
      expect(unk.body.data.result).toBe('IGNORED');
      await send({ eventId: 'evt_bad', type: 'NOPE', providerRef: 'x' }).expect(400);
      expect(await prisma.webhookEvent.count({ where: { source: 'vendor:simulator' } })).toBe(3);

      // KYC + mandate + AA through webhooks
      await grantJourney(a.h, 'KYC_VERIFICATION');
      const v = await request(srv()).post(`${base}/kyc/video`).set(a.h).expect(200);
      const vk = await prisma.kycRecord.findUniqueOrThrow({ where: { id: v.body.data.id } });
      expect(
        (
          await send({
            eventId: 'evt_kyc_0001',
            type: 'KYC_STATUS',
            providerRef: vk.providerRef,
            status: 'VERIFIED',
          }).expect(202)
        ).body.data.result,
      ).toBe('APPLIED');
      expect(
        (
          await send({
            eventId: 'evt_kyc_0002',
            type: 'KYC_STATUS',
            providerRef: vk.providerRef,
            status: 'FAILED',
          }).expect(202)
        ).body.data.result,
      ).toBe('STALE');
      const mand = await request(srv())
        .post(`${base}/mandate`)
        .set(a.h)
        .send({
          kind: 'ENACH',
          maxAmountMinor: '1000000',
          bankName: 'Bank B',
          accountLast4: '1111',
        })
        .expect(200);
      const mrow = await prisma.mandateRequest.findUniqueOrThrow({
        where: { id: mand.body.data.id },
      });
      expect(
        (
          await send({
            eventId: 'evt_mand_0001',
            type: 'MANDATE_STATUS',
            providerRef: mrow.providerRef,
            status: 'ACTIVE',
          }).expect(202)
        ).body.data.result,
      ).toBe('APPLIED');
      await grantJourney(a.h, 'ACCOUNT_AGGREGATOR_ANALYSIS');
      const aa = await request(srv())
        .post(`${base}/aa/consent`)
        .set(a.h)
        .send({ handle: 'asha@onemoney' })
        .expect(200);
      const arow = await prisma.accountAggregatorConsent.findUniqueOrThrow({
        where: { id: aa.body.data.id },
      });
      const act = await send({
        eventId: 'evt_aa_00001',
        type: 'AA_CONSENT',
        providerRef: arow.consentId,
        status: 'ACTIVE',
        consentId: 'artefact-123456',
      }).expect(202);
      expect(act.body.data.result).toBe('APPLIED');
      expect(
        (await prisma.accountAggregatorConsent.findUniqueOrThrow({ where: { id: arow.id } }))
          .consentId,
      ).toBe('artefact-123456');
      expect(await prisma.bankStatementAnalysis.count()).toBe(1);
    });

    it('admin read endpoints need kyc:view and show masked data only', async () => {
      const a = await newCustomer();
      const application = await makeApplication(a.customer.publicId);
      const base = `/api/v1/me/applications/${application.publicId}`;
      await grantJourney(a.h, 'KYC_VERIFICATION');
      await request(srv()).post(`${base}/kyc/pan`).set(a.h).send({ pan: PAN }).expect(200);
      await request(srv()).post(`${base}/kyc/digilocker`).set(a.h).expect(200);
      await request(srv())
        .post(`${base}/kyc/bank`)
        .set(a.h)
        .send({ accountNumber: '123456789012', ifsc: 'HDFC0001234' })
        .expect(200);
      const admin = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const noPerm = await login(app, (await makeStaff(prisma, ['security_admin'])).email);
      await request(srv()).get('/api/v1/admin/kyc').set(auth(noPerm.accessToken)).expect(403);
      await request(srv())
        .get(`/api/v1/admin/applications/${application.id}/journey`)
        .set(auth(noPerm.accessToken))
        .expect(403);
      const list = await request(srv())
        .get('/api/v1/admin/kyc?kind=PAN')
        .set(auth(admin.accessToken))
        .expect(200);
      expect(list.body.meta.total).toBe(1);
      const j = await request(srv())
        .get(`/api/v1/admin/applications/${application.id}/journey`)
        .set(auth(admin.accessToken))
        .expect(200);
      const text = JSON.stringify(j.body) + JSON.stringify(list.body);
      expect(text).not.toContain(PAN);
      expect(text).not.toContain('123456789012');
      expect(text).not.toContain('simulated-provider'); // session links are the customer's, not staff's
      expect(text).toContain('ABCxxxx34F');
      expect(await prisma.auditLog.count({ where: { action: 'journey.admin_viewed' } })).toBe(1);
    });
  });

  // Last on purpose: a tripped limiter blocks the caller for a minute.
  it('rate-limits the pull endpoint', async () => {
    process.env.THROTTLE_CREDIT_PULL_PER_MINUTE = '2';
    try {
      const c = await newCustomer();
      const codes: number[] = [];
      for (let i = 0; i < 4; i++) codes.push((await pull(c.h, { pan: 'bad', dob: DOB })).status);
      expect(codes).toContain(429);
    } finally {
      process.env.THROTTLE_CREDIT_PULL_PER_MINUTE = '100000';
    }
  });
});
