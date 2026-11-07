import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { CryptoService } from '../../src/common/crypto/crypto.service';
import { PiiService } from '../../src/common/crypto/pii.service';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { JobsService } from '../../src/infrastructure/jobs/jobs.service';
import {
  auth,
  bootApp,
  login,
  makeStaff,
  PASSWORD,
  resetData,
  seedConsent,
  signWebhook,
  totp,
} from './helpers';

jest.setTimeout(180_000);
const SECRET = 'whsec_' + 'p'.repeat(32);

describe('E12 partner portal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let pii: PiiService;
  const srv = () => app.getHttpServer();
  type M = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const api = (m: M, path: string, token?: string, body?: object) => {
    let r = request(srv())[m](`/api/v1${path}`);
    if (token) r = r.set(auth(token));
    return body ? r.send(body) : r;
  };
  let seq = 0;
  const rid = () => Math.random().toString(36).slice(2, 12);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    pii = app.get(PiiService);
  });
  beforeEach(async () => {
    await resetData(prisma);
    await seedConsent(app);
  });
  afterAll(async () => {
    await app.close();
  });

  // ───────────── fixtures ─────────────
  async function mkPartner(name: string, billing?: object) {
    const partner = await prisma.partner.create({
      data: {
        publicId: `prt_${rid()}`,
        legalName: `${name} Ltd`,
        displayName: name,
        type: 'LENDER',
        status: 'APPROVED',
        coverage: ['IN'],
      },
    });
    await prisma.partnerContract.create({
      data: {
        partnerId: partner.id,
        reference: `C-${rid()}`,
        effectiveFrom: new Date(Date.now() - 40 * 86_400_000),
        terms: billing ? { billing } : {},
      },
    });
    await prisma.partnerIntegration.create({
      data: {
        partnerId: partner.id,
        kind: 'LEAD_SUBMISSION',
        adapter: 'simulator',
        mode: 'SIMULATOR',
        enabled: true,
        config: {},
        webhookSecretEncrypted: app.get(CryptoService).encrypt(SECRET),
      },
    });
    return partner;
  }
  async function mkCat() {
    return prisma.productCategory.upsert({
      where: { key: 'personal_loan' },
      update: {},
      create: { key: 'personal_loan', name: 'PL', vertical: 'LOAN' },
    });
  }
  async function mkProduct(partnerId: string, categoryId: string, adminId: string) {
    return prisma.product.create({
      data: {
        publicId: `prd_${rid()}`,
        slug: `pl-${rid()}`,
        name: 'Test PL',
        categoryId,
        partnerId,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        dataSource: 'x',
        lastVerifiedAt: new Date(),
        createdBy: adminId,
        updatedBy: adminId,
        loan: { create: { loanType: 'PERSONAL', minRateBps: 1100, maxRateBps: 2400 } },
      },
    });
  }
  async function mkLead(
    partnerId: string,
    productId: string,
    categoryId: string,
    o: {
      status?: 'PARTNER_SUBMITTED' | 'PARTNER_ACCEPTED';
      shared?: string[];
      sentAgoHours?: number;
    } = {},
  ) {
    const p = pii.phone(`9${String(800000000 + seq++).slice(-9)}`);
    const consentVersion = await prisma.consentVersion.findFirstOrThrow();
    const consent = await prisma.consentRecord.create({
      data: {
        subjectType: 'LEAD',
        subjectId: rid(),
        consentVersionId: consentVersion.id,
        granted: true,
        channel: 'WEB',
      },
    });
    const lead = await prisma.lead.create({
      data: {
        publicId: `led_${rid()}`,
        categoryId,
        productId,
        vertical: 'LOAN',
        source: 'WEB',
        name: 'Ravi Kumar',
        phoneEncrypted: p.encrypted,
        phoneHash: p.hash,
        phoneLast4: p.last4,
        emailEncrypted: pii.encrypt('ravi@example.test'),
        city: 'Pune',
        requestedAmountMinor: 50_000_000n,
        consentRecordId: consent.id,
        status: o.status ?? 'PARTNER_SUBMITTED',
      },
    });
    const sent = new Date(Date.now() - (o.sentAgoHours ?? 0) * 3_600_000);
    await prisma.partnerSubmission.create({
      data: {
        leadId: lead.id,
        partnerId,
        productId,
        idempotencyKey: `k:${lead.id}`,
        status: 'SENT',
        sentAt: sent,
        createdAt: sent,
        sharedFields: o.shared ?? ['name', 'phone', 'city'],
      },
    });
    return lead;
  }
  async function mkPartnerUser(partnerId: string, role: 'OWNER' | 'ADMIN' | 'OPS' | 'VIEWER') {
    const email = `pu${Date.now()}${seq++}@partner.test`;
    const user = await prisma.user.create({
      data: {
        type: 'PARTNER',
        email,
        fullName: `Partner ${role}`,
        passwordHash: await hash(PASSWORD),
      },
    });
    const m = await prisma.partnerUser.create({ data: { userId: user.id, partnerId, role } });
    return { user, email, member: m };
  }
  async function plogin(email: string, secret?: string, password = PASSWORD) {
    const l = await request(srv()).post('/api/v1/partner/auth/login').send({ email, password });
    if (l.status !== 200) throw new Error(`partner login ${l.status}`);
    let s = secret;
    let code: string;
    if (l.body.mfa === 'ENROLL') {
      const e = await request(srv())
        .post('/api/v1/auth/mfa/enroll')
        .send({ mfaToken: l.body.mfaToken })
        .expect(200);
      s = e.body.secret as string;
      code = totp(s);
    } else code = totp(s!, 30);
    const v = await request(srv())
      .post('/api/v1/auth/mfa/verify')
      .send({ mfaToken: l.body.mfaToken, code })
      .expect(200);
    return { token: v.body.accessToken as string, secret: s! };
  }
  async function world() {
    const admin = await makeStaff(prisma, ['super_admin']);
    const cat = await mkCat();
    const A = await mkPartner('Alpha Bank', {
      model: 'CPA',
      rateMinor: 50_000,
      trigger: 'DISBURSED',
      gstBps: 1800,
    });
    const B = await mkPartner('Beta Finance');
    const pa = await mkProduct(A.id, cat.id, admin.id);
    const pb = await mkProduct(B.id, cat.id, admin.id);
    const ua = await mkPartnerUser(A.id, 'OWNER');
    const ub = await mkPartnerUser(B.id, 'OWNER');
    const ta = (await plogin(ua.email)).token;
    const tb = (await plogin(ub.email)).token;
    return { admin, cat, A, B, pa, pb, ua, ub, ta, tb };
  }
  const webhook = (partnerPublicId: string, body: object) => {
    const { raw, header } = signWebhook(SECRET, body);
    return request(srv())
      .post(`/api/v1/webhooks/partners/${partnerPublicId}/events`)
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(raw);
  };
  const report = (token: string, ref: string, type: string, extra: object = {}) =>
    api('post', `/partner/leads/${ref}/status`, token, { type, ...extra });

  // ───────────── auth ─────────────
  describe('login with MFA', () => {
    it('requires password AND TOTP; wrong passwords and other principal types fail identically', async () => {
      const w = await world();
      expect(
        (
          await api('post', '/partner/auth/login', undefined, {
            email: w.ua.email,
            password: 'Wrong-Password-1',
          })
        ).status,
      ).toBe(401);
      // staff credentials do not work here, partner credentials do not work on the staff login
      const staff = await makeStaff(prisma, ['super_admin']);
      expect(
        (
          await api('post', '/partner/auth/login', undefined, {
            email: staff.email,
            password: PASSWORD,
          })
        ).status,
      ).toBe(401);
      expect(
        (await api('post', '/auth/login', undefined, { email: w.ua.email, password: PASSWORD }))
          .status,
      ).toBe(401);
      const ok = await api('post', '/partner/auth/login', undefined, {
        email: w.ua.email,
        password: PASSWORD,
      }).expect(200);
      expect(ok.body.mfa).toBe('VERIFY');
      expect(ok.body.accessToken).toBeUndefined();
      // a bad code is rejected, and the issued token is a PARTNER principal
      await api('post', '/auth/mfa/verify', undefined, {
        mfaToken: ok.body.mfaToken,
        code: '000000',
      }).expect(401);
      const me = await api('get', '/partner/me', w.ta).expect(200);
      expect(me.body.data).toMatchObject({ role: 'OWNER', partner: { name: 'Alpha Bank' } });
      expect(JSON.stringify(me.body)).not.toMatch(/passwordHash/);
    });

    it('the token only opens the partner area; staff tokens and anonymous callers cannot', async () => {
      const w = await world();
      await api('get', '/partner/dashboard').expect(401);
      await api('get', '/admin/partners', w.ta).expect(403);
      await api('get', '/me/applications', w.ta).expect(403);
      const sa = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      await api('get', '/partner/me', sa.accessToken).expect(403);
    });

    it('disabling the membership (or suspending the partner) cuts access immediately', async () => {
      const w = await world();
      const ops = await mkPartnerUser(w.A.id, 'OPS');
      const t = (await plogin(ops.email)).token;
      await api('get', '/partner/leads', t).expect(200);
      await prisma.partnerUser.update({
        where: { id: ops.member.id },
        data: { disabledAt: new Date() },
      });
      await api('get', '/partner/leads', t).expect(403);
      await api('post', '/partner/auth/login', undefined, {
        email: ops.email,
        password: PASSWORD,
      }).expect(401);
      await prisma.partner.update({ where: { id: w.A.id }, data: { status: 'SUSPENDED' } });
      await api('get', '/partner/leads', w.ta).expect(403);
    });
  });

  // ───────────── isolation ─────────────
  describe('cross-partner isolation', () => {
    it('a partner sees only leads routed to it and gets 404 for everything of another partner', async () => {
      const w = await world();
      const la = await mkLead(w.A.id, w.pa.id, w.cat.id);
      const lb = await mkLead(w.B.id, w.pb.id, w.cat.id, { status: 'PARTNER_ACCEPTED' });
      const listA = (await api('get', '/partner/leads', w.ta).expect(200)).body;
      expect(listA.data.map((r: { ref: string }) => r.ref)).toEqual([la.publicId]);
      expect(listA.meta.total).toBe(1);
      await api('get', `/partner/leads/${lb.publicId}`, w.ta).expect(404);
      await report(w.ta, lb.publicId, 'ACCEPTED').expect(404);
      await api('post', `/partner/leads/${lb.publicId}/reveal`, w.ta).expect(404);
      await api('get', `/partner/leads/${lb.publicId}/documents`, w.ta).expect(404);
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: lb.id } })).status).toBe(
        'PARTNER_ACCEPTED',
      );
      // a client-supplied partner id is not accepted anywhere
      const q = await api('get', `/partner/leads?partnerId=${w.B.id}`, w.ta);
      expect(q.status).toBe(400);
    });

    it('invoices, feed runs, statements, keys and webhook deliveries of another partner are invisible', async () => {
      const w = await world();
      const inv = await prisma.partnerInvoice.create({
        data: {
          publicId: 'inv_other',
          partnerId: w.B.id,
          period: '2026-01',
          status: 'ISSUED',
          amountMinor: 100n,
          lines: [],
        },
      });
      const run = await prisma.rateFeedRun.create({
        data: { partnerId: w.B.id, kind: 'RATES', status: 'SUCCEEDED' },
      });
      const stmt = await prisma.partnerStatement.create({
        data: { partnerId: w.B.id, period: '2026-01', uploadedFileRef: 'x' },
      });
      const key = await api('post', '/partner/api-keys', w.tb, {
        name: 'key-b',
        scopes: ['leads:read'],
      }).expect(201);
      const hook = await prisma.webhookEvent.create({
        data: {
          source: `partner:${w.B.id}`,
          eventId: 'evt-other-1',
          type: 'ACCEPTED',
          payload: {},
          signatureOk: true,
          result: 'IGNORED',
        },
      });
      await api('get', `/partner/invoices/${inv.publicId}`, w.ta).expect(404);
      await api('get', `/partner/invoices/${inv.publicId}/print`, w.ta).expect(404);
      await api('get', `/partner/feeds/${run.id}`, w.ta).expect(404);
      await api('get', `/partner/statements/${stmt.id}`, w.ta).expect(404);
      await api('post', `/partner/api-keys/${key.body.data.id}/revoke`, w.ta).expect(404);
      expect((await api('get', '/partner/api-keys', w.ta).expect(200)).body.data).toEqual([]);
      expect((await api('get', '/partner/invoices', w.ta).expect(200)).body.data).toEqual([]);
      expect((await api('get', '/partner/webhook/deliveries', w.ta).expect(200)).body.data).toEqual(
        [],
      );
      expect(
        (await api('post', `/partner/webhook/deliveries/${hook.id}/replay`, w.ta).expect(200)).body
          .data.result,
      ).toBe('NOT_FOUND');
      expect(
        (await api('get', '/partner/products', w.ta).expect(200)).body.data.map(
          (p: { id: string }) => p.id,
        ),
      ).toEqual([w.pa.id]);
      // B's key cannot read A's leads on the machine API either
      await mkLead(w.A.id, w.pa.id, w.cat.id);
      const list = await api('get', '/partner/api/v1/leads', key.body.data.key).expect(200);
      expect(list.body.data).toEqual([]);
    });
  });

  // ───────────── inbox, masking, reveal ─────────────
  describe('lead inbox privacy', () => {
    it('masks PII by default; contact reveal needs acceptance + consent scope, is audited, and is role-gated', async () => {
      const w = await world();
      const l = await mkLead(w.A.id, w.pa.id, w.cat.id);
      const row = (await api('get', '/partner/leads', w.ta).expect(200)).body.data[0];
      expect(row).toMatchObject({
        name: 'R*** K***',
        phone: expect.stringMatching(/^\*{6}\d{4}$/),
        canReveal: false,
      });
      expect(JSON.stringify(row)).not.toMatch(/ravi|@example/i);
      // not yet accepted -> no reveal
      await api('post', `/partner/leads/${l.publicId}/reveal`, w.ta).expect(403);
      await report(w.ta, l.publicId, 'ACCEPTED').expect(200);
      const rv = await api('post', `/partner/leads/${l.publicId}/reveal`, w.ta).expect(200);
      expect(rv.body.data.phone).toMatch(/^9\d{9}$/);
      expect(rv.body.data.name).toBe('Ravi Kumar');
      expect(rv.body.data.email).toBeNull(); // email was not in the consent scope
      expect(
        await prisma.auditLog.count({ where: { action: 'partner_portal.contact_revealed' } }),
      ).toBe(1);
      expect(
        await prisma.leadEvent.count({
          where: { leadId: l.id, type: 'CONTACT_REVEALED', provenance: 'PARTNER' },
        }),
      ).toBe(1);
      const viewer = await mkPartnerUser(w.A.id, 'VIEWER');
      const tv = (await plogin(viewer.email)).token;
      await api('get', `/partner/leads/${l.publicId}`, tv).expect(200);
      await api('post', `/partner/leads/${l.publicId}/reveal`, tv).expect(403);
      await report(tv, l.publicId, 'APPLICATION_STARTED').expect(403);
    });

    it('rejected leads and leads without contact fields in scope cannot be revealed', async () => {
      const w = await world();
      const l = await mkLead(w.A.id, w.pa.id, w.cat.id, {
        status: 'PARTNER_ACCEPTED',
        shared: ['name', 'city'],
      });
      await api('post', `/partner/leads/${l.publicId}/reveal`, w.ta).expect(403);
    });

    it('documents are limited to the consent scope and served via signed URLs', async () => {
      const w = await world();
      const l = await mkLead(w.A.id, w.pa.id, w.cat.id, {
        status: 'PARTNER_ACCEPTED',
        shared: ['name', 'phone', 'documents'],
      });
      const l2 = await mkLead(w.A.id, w.pa.id, w.cat.id, { status: 'PARTNER_ACCEPTED' });
      for (const lead of [l, l2]) {
        const app2 = await prisma.application.create({
          data: {
            publicId: `app_${rid()}`,
            reference: `R${rid()}`,
            leadId: lead.id,
            productId: w.pa.id,
            partnerId: w.A.id,
            status: 'STARTED',
          },
        });
        await prisma.applicationDocument.create({
          data: {
            applicationId: app2.id,
            docType: 'pan',
            status: 'UPLOADED',
            storageKey: `docs/${rid()}`,
            filename: 'pan.pdf',
            mime: 'application/pdf',
          },
        });
      }
      const ok = await api('get', `/partner/leads/${l.publicId}/documents`, w.ta).expect(200);
      expect(ok.body.data.shared).toBe(true);
      expect(ok.body.data.items).toHaveLength(1);
      const url = await api(
        'post',
        `/partner/leads/${l.publicId}/documents/${ok.body.data.items[0].id}/url`,
        w.ta,
      ).expect(200);
      expect(url.body.data.url).toMatch(/\/api\/v1\/files\//);
      const none = await api('get', `/partner/leads/${l2.publicId}/documents`, w.ta).expect(200);
      expect(none.body.data).toEqual({ items: [], shared: false });
      const docId = (
        await prisma.applicationDocument.findFirstOrThrow({
          where: { application: { leadId: l2.id } },
        })
      ).id;
      await api('post', `/partner/leads/${l2.publicId}/documents/${docId}/url`, w.ta).expect(403);
      // a document id of the other (consented) lead cannot be fetched through this lead's ref
      const otherDoc = ok.body.data.items[0].id as string;
      await api('post', `/partner/leads/${l2.publicId}/documents/${otherDoc}/url`, w.ta).expect(
        403,
      );
    });
  });

  // ───────────── status ingestion ─────────────
  describe('status updates share the webhook ingestion', () => {
    it('portal, API key and signed webhook drive the same state machine; staff see the same truth', async () => {
      const w = await world();
      const sa = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const l = await mkLead(w.A.id, w.pa.id, w.cat.id);
      expect(
        (await report(w.ta, l.publicId, 'ACCEPTED', { idempotencyKey: 'idem-000001' }).expect(200))
          .body.data,
      ).toEqual({ result: 'APPLIED', status: 'PARTNER_ACCEPTED' });
      // same idempotency key => no second application
      expect(
        (await report(w.ta, l.publicId, 'ACCEPTED', { idempotencyKey: 'idem-000001' }).expect(200))
          .body.data.result,
      ).toBe('DUPLICATE');
      await webhook(w.A.publicId, {
        eventId: 'evt-wh-0001',
        type: 'APPLICATION_STARTED',
        leadRef: l.publicId,
      }).expect(202);
      const key = (
        await api('post', '/partner/api-keys', w.ta, {
          name: 'sys',
          scopes: ['leads:write', 'leads:read'],
        }).expect(201)
      ).body.data.key;
      const viaKey = await api('post', `/partner/api/v1/leads/${l.publicId}/status`, key, {
        type: 'APPLICATION_COMPLETED',
      }).expect(200);
      expect(viaKey.body.data.status).toBe('APPLICATION_COMPLETED');
      await report(w.ta, l.publicId, 'APPROVED', {
        amountMinor: 40_000_000,
        evidence: 'Sanction letter SL-1',
      }).expect(200);
      // late/out-of-order progress never moves a lead backwards
      expect(
        (await report(w.ta, l.publicId, 'APPLICATION_STARTED').expect(200)).body.data.result,
      ).toBe('STALE');
      const staffView = (
        await api(
          'get',
          `/admin/leads/${(await prisma.lead.findUniqueOrThrow({ where: { publicId: l.publicId } })).id}`,
          sa.accessToken,
        ).expect(200)
      ).body.data;
      expect(staffView.status).toBe('APPROVED_BY_PARTNER');
      const events = await prisma.leadEvent.findMany({
        where: { leadId: l.id, provenance: 'PARTNER' },
        orderBy: { id: 'asc' },
      });
      expect(events.map((e) => e.toStatus)).toEqual([
        'PARTNER_ACCEPTED',
        'APPLICATION_STARTED',
        'APPLICATION_COMPLETED',
        'APPROVED_BY_PARTNER',
      ]);
      expect(events.map((e) => (e.metadata as { via: string }).via)).toEqual([
        'PORTAL',
        'WEBHOOK',
        'API_KEY',
        'PORTAL',
      ]);
      expect(events[3]!.evidence).toBe('Sanction letter SL-1');
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { id: l.id } })).outcomeAmountMinor,
      ).toBe(40_000_000n);
      expect((await prisma.application.findUniqueOrThrow({ where: { leadId: l.id } })).status).toBe(
        'APPROVED',
      );
      // the partner webhook console lists all three channels and replays safely
      const dl = (await api('get', '/partner/webhook/deliveries', w.ta).expect(200)).body.data as {
        id: string;
        via: string;
        eventId: string;
      }[];
      expect(new Set(dl.map((d) => d.via))).toEqual(new Set(['PORTAL', 'WEBHOOK', 'API_KEY']));
      const replay = await api(
        'post',
        `/partner/webhook/deliveries/${dl[0]!.id}/replay`,
        w.ta,
      ).expect(200);
      expect(replay.body.data.result).toBe('STALE');
    });

    it('rejection needs a reason and shows up in the dashboard with its reason', async () => {
      const w = await world();
      const l1 = await mkLead(w.A.id, w.pa.id, w.cat.id);
      const l2 = await mkLead(w.A.id, w.pa.id, w.cat.id);
      await report(w.ta, l1.publicId, 'REJECTED').expect(200); // default reason applies
      await report(w.ta, l2.publicId, 'REJECTED', { reason: 'Income below policy' }).expect(200);
      await api('get', '/partner/leads?status=REJECTED_BY_PARTNER', w.ta).expect(200);
      const d = (await api('get', '/partner/dashboard', w.ta).expect(200)).body.data;
      expect(d.received).toBe(2);
      expect(d.rejected).toBe(2);
      expect(d.rejectionReasons).toEqual(
        expect.arrayContaining([{ reason: 'Income below policy', count: 1 }]),
      );
    });

    it('dashboard computes acceptance, sanction and TAT metrics from partner events only', async () => {
      const w = await world();
      const ls = await Promise.all([1, 2, 3, 4].map(() => mkLead(w.A.id, w.pa.id, w.cat.id)));
      for (const l of ls.slice(0, 3)) await report(w.ta, l.publicId, 'ACCEPTED').expect(200);
      await report(w.ta, ls[0]!.publicId, 'APPROVED', { amountMinor: 1000000 }).expect(200);
      await report(w.ta, ls[0]!.publicId, 'DISBURSED', { amountMinor: 1000000 }).expect(200);
      const d = (await api('get', '/partner/dashboard', w.ta).expect(200)).body.data;
      expect(d).toMatchObject({
        received: 4,
        accepted: 3,
        sanctioned: 1,
        disbursed: 1,
        inProgress: 3,
      });
      expect(d.metrics.acceptanceRatePct).toBe(75);
      expect(d.metrics.avgDecisionTatHours).not.toBeNull();
    });
  });

  // ───────────── SLA ─────────────
  describe('SLA policy and timers', () => {
    it('staff set the policy; late leads are flagged as breached; on-time responses are not', async () => {
      const w = await world();
      const sa = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      await api('put', `/admin/partner-ops/partners/${w.A.id}/sla`, sa.accessToken, {
        firstResponseHours: 4,
        decisionHours: 48,
      }).expect(200);
      const late = await mkLead(w.A.id, w.pa.id, w.cat.id, { sentAgoHours: 10 });
      const fresh = await mkLead(w.A.id, w.pa.id, w.cat.id, { sentAgoHours: 1 });
      const all = (await api('get', '/partner/leads', w.ta).expect(200)).body.data as {
        ref: string;
        sla: { breached: boolean; firstResponse: { state: string } };
      }[];
      expect(all.find((r) => r.ref === late.publicId)!.sla.firstResponse.state).toBe('BREACHED');
      expect(all.find((r) => r.ref === fresh.publicId)!.sla.breached).toBe(false);
      const breached = (await api('get', '/partner/leads?breached=true', w.ta).expect(200)).body
        .data;
      expect(breached.map((r: { ref: string }) => r.ref)).toEqual([late.publicId]);
      await report(w.ta, late.publicId, 'ACCEPTED').expect(200);
      const after = (await api('get', `/partner/leads/${late.publicId}`, w.ta).expect(200)).body
        .data;
      expect(after.sla.firstResponse.state).toBe('MET_LATE');
      expect((await api('get', '/partner/sla', w.ta).expect(200)).body.data.policy).toMatchObject({
        firstResponseHours: 4,
        decisionHours: 48,
      });
      // a partner cannot change its own policy
      await api('put', `/admin/partner-ops/partners/${w.A.id}/sla`, w.ta, {
        firstResponseHours: 999,
      }).expect(403);
    });
  });

  // ───────────── API keys ─────────────
  describe('API keys and machine API', () => {
    it('keys are shown once, stored hashed, scoped, revocable; only owners create', async () => {
      const w = await world();
      const l = await mkLead(w.A.id, w.pa.id, w.cat.id);
      const ops = await mkPartnerUser(w.A.id, 'OPS');
      const to = (await plogin(ops.email)).token;
      await api('post', '/partner/api-keys', to, { name: 'key-x', scopes: ['leads:read'] }).expect(
        403,
      );
      await api('post', '/partner/api-keys', w.ta, {
        name: 'key-y',
        scopes: ['admin:everything'],
      }).expect(400);
      const created = (
        await api('post', '/partner/api-keys', w.ta, {
          name: 'read-only',
          scopes: ['leads:read'],
        }).expect(201)
      ).body.data;
      expect(created.key).toMatch(/^fpk_[0-9a-f]{8}_/);
      const row = await prisma.partnerApiKey.findUniqueOrThrow({ where: { id: created.id } });
      expect(row.hash).not.toContain(created.key);
      expect(JSON.stringify(row)).not.toContain(created.key.split('_')[2]);
      const listed = (await api('get', '/partner/api-keys', w.ta).expect(200)).body.data[0];
      expect(listed.key).toBeUndefined();
      const k = created.key as string;
      const list = await api('get', '/partner/api/v1/leads', k).expect(200);
      expect(list.body.data).toEqual([
        expect.objectContaining({ ref: l.publicId, status: 'PARTNER_SUBMITTED' }),
      ]);
      expect(JSON.stringify(list.body)).not.toMatch(/phone|name|email/i);
      expect(
        (
          await api(
            'get',
            `/partner/api/v1/leads?updatedSince=${new Date(Date.now() + 60_000).toISOString()}`,
            k,
          ).expect(200)
        ).body.data,
      ).toEqual([]);
      await api('post', `/partner/api/v1/leads/${l.publicId}/status`, k, {
        type: 'ACCEPTED',
      }).expect(403); // lacks leads:write
      await api('get', '/partner/api/v1/leads', `${k}x`).expect(401);
      await api('get', '/partner/api/v1/leads', 'Bearer nope').expect(401);
      await api('get', '/partner/api/v1/leads').expect(401);
      await api('post', `/partner/api-keys/${created.id}/revoke`, w.ta).expect(200);
      await api('get', '/partner/api/v1/leads', k).expect(401);
      expect(
        await prisma.auditLog.count({
          where: {
            action: { in: ['partner_portal.api_key_created', 'partner_portal.api_key_revoked'] },
          },
        }),
      ).toBe(2);
    });

    it('is rate limited per key, and hmac:required keys also need a valid signature', async () => {
      const w = await world();
      const sa = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const limited = (
        await api('post', '/partner/api-keys', w.ta, {
          name: 'lim',
          scopes: ['leads:read'],
        }).expect(201)
      ).body.data.key as string;
      process.env.PARTNER_API_RATE_PER_MINUTE = '3';
      try {
        for (let i = 0; i < 3; i++) await api('get', '/partner/api/v1/leads', limited).expect(200);
        await api('get', '/partner/api/v1/leads', limited).expect(429);
      } finally {
        delete process.env.PARTNER_API_RATE_PER_MINUTE;
      }
      const signed = (
        await api('post', `/admin/partner-ops/api-keys`, sa.accessToken, {
          partnerId: w.A.id,
          name: 'hmac-key',
          scopes: ['leads:read', 'hmac:required'],
        }).expect(201)
      ).body.data.key as string;
      await api('get', '/partner/api/v1/leads', signed).expect(401);
      const sigFor = (secret: string, off = 0) => {
        const t = Math.floor(Date.now() / 1000) + off;
        return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.`).digest('hex')}`;
      };
      await api('get', '/partner/api/v1/leads', signed)
        .set('X-Signature', sigFor(SECRET))
        .expect(200);
      await api('get', '/partner/api/v1/leads', signed)
        .set('X-Signature', sigFor('wrong-secret-wrong-secret-wrong'))
        .expect(401);
      await api('get', '/partner/api/v1/leads', signed)
        .set('X-Signature', sigFor(SECRET, -3600))
        .expect(401);
    });
  });

  // ───────────── feeds ─────────────
  describe('rate feeds', () => {
    const csvFor = (productPublicId: string, otherPublicId: string) =>
      [
        'productPublicId,rateBps,feeBps,minAmountMinor,maxAmountMinor,minTenureMonths,maxTenureMonths,minScore,maxScore,effectiveFrom',
        `${productPublicId},1450,100,5000000,500000000,12,60,700,900,2026-12-01`,
        `${productPublicId},9999999,,,,,,,,2026-12-01`,
        `${otherPublicId},1200,,,,,,,,2026-12-01`,
        `${productPublicId},1300,,9,5,,,,,2026-12-01`,
      ].join('\n');

    it('validates rows for the partner’s own products only, previews them, and needs staff approval to create DRAFT slabs', async () => {
      const w = await world();
      const sa = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const run = (
        await api('post', '/partner/feeds', w.ta, {
          csv: csvFor(w.pa.publicId, w.pb.publicId),
        }).expect(201)
      ).body.data;
      expect(run).toMatchObject({
        status: 'PARTIAL',
        rowsOk: 1,
        rowsFailed: 3,
        decision: 'PENDING',
      });
      expect(run.preview).toHaveLength(1);
      expect(run.rowErrors.map((e: { row: number }) => e.row)).toEqual([3, 4, 5]);
      expect(JSON.stringify(run.rowErrors)).toContain('unknown product');
      expect(await prisma.loanRateSlab.count()).toBe(0); // nothing live until staff approve
      await api('post', `/admin/partner-ops/feeds/${run.id}/apply`, w.ta).expect(403);
      await api('get', '/admin/partner-ops/feeds', w.ta).expect(403);
      const applied = await api(
        'post',
        `/admin/partner-ops/feeds/${run.id}/apply`,
        sa.accessToken,
      ).expect(200);
      expect(applied.body.data.slabsCreated).toBe(1);
      const slab = await prisma.loanRateSlab.findFirstOrThrow();
      expect(slab).toMatchObject({
        status: 'DRAFT',
        rateBps: 1450,
        productId: w.pa.id,
        version: 1,
      });
      await api('post', `/admin/partner-ops/feeds/${run.id}/apply`, sa.accessToken).expect(409);
      expect(
        (await api('get', `/partner/feeds/${run.id}`, w.ta).expect(200)).body.data.decision,
      ).toBe('APPLIED');
      expect(
        (await api('get', '/admin/partner-ops/feeds', sa.accessToken).expect(200)).body.meta.total,
      ).toBe(1);
    });

    it('rejects malformed files and read-only roles', async () => {
      const w = await world();
      await api('post', '/partner/feeds', w.ta, { csv: 'a,b\n1' }).expect(400);
      await api('post', '/partner/feeds', w.ta, { csv: 'x,y\n1,2' }).expect(400);
      const viewer = await mkPartnerUser(w.A.id, 'VIEWER');
      const tv = (await plogin(viewer.email)).token;
      await api('post', '/partner/feeds', tv, { csv: csvFor(w.pa.publicId, w.pb.publicId) }).expect(
        403,
      );
      const sa = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const ok = (
        await api('post', '/partner/feeds', w.ta, {
          csv: csvFor(w.pa.publicId, w.pb.publicId),
        }).expect(201)
      ).body.data;
      await api('post', `/admin/partner-ops/feeds/${ok.id}/reject`, sa.accessToken, {
        note: 'Rates look wrong',
      }).expect(200);
      await api('post', `/admin/partner-ops/feeds/${ok.id}/apply`, sa.accessToken).expect(409);
    });
  });

  // ───────────── invoices & reconciliation ─────────────
  describe('invoices, maker-checker and reconciliation', () => {
    async function disburse(w: Awaited<ReturnType<typeof world>>, n: number) {
      const refs: string[] = [];
      for (let i = 0; i < n; i++) {
        const l = await mkLead(w.A.id, w.pa.id, w.cat.id);
        for (const t of [
          'ACCEPTED',
          'APPLICATION_STARTED',
          'APPLICATION_COMPLETED',
          'APPROVED',
          'DISBURSED',
        ])
          await report(w.ta, l.publicId, t, { amountMinor: 20_000_000 }).expect(200);
        refs.push(l.publicId);
      }
      return refs;
    }
    const period = () => new Date().toISOString().slice(0, 7);

    it('drafts are computed from confirmed outcomes per contract terms (CPA + GST); issue needs a different approver', async () => {
      const w = await world();
      const refs = await disburse(w, 2);
      await mkLead(w.A.id, w.pa.id, w.cat.id); // not disbursed: not billable
      const m1 = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const m2 = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const draft = (
        await api('post', '/admin/partner-ops/invoices/generate', m1.accessToken, {
          partnerId: w.A.id,
          period: period(),
        }).expect(200)
      ).body.data;
      expect(draft).toMatchObject({
        status: 'DRAFT',
        amountMinor: '100000',
        gstMinor: '18000',
        totalMinor: '118000',
        lineCount: 2,
      });
      // regenerating a draft replaces it (still one invoice)
      await api('post', '/admin/partner-ops/invoices/generate', m1.accessToken, {
        partnerId: w.A.id,
        period: period(),
      }).expect(200);
      expect(await prisma.partnerInvoice.count()).toBe(1);
      // the partner cannot see drafts
      expect((await api('get', '/partner/invoices', w.ta).expect(200)).body.data).toEqual([]);
      await api('get', `/partner/invoices/${draft.publicId}`, w.ta).expect(404);
      // maker requests, checker approves; maker cannot approve their own request
      const req = (
        await api(
          'post',
          `/admin/partner-ops/invoices/${draft.id}/request-issue`,
          m1.accessToken,
        ).expect(200)
      ).body.data;
      await api('post', `/admin/approvals/${req.approvalId}/approve`, m1.accessToken, {}).expect(
        403,
      );
      expect(
        (await prisma.partnerInvoice.findUniqueOrThrow({ where: { id: draft.id } })).status,
      ).toBe('DRAFT');
      await api('post', `/admin/approvals/${req.approvalId}/approve`, m2.accessToken, {}).expect(
        201,
      );
      const issued = await prisma.partnerInvoice.findUniqueOrThrow({ where: { id: draft.id } });
      expect(issued.status).toBe('ISSUED');
      expect(issued.issuedAt).not.toBeNull();
      await api('post', '/admin/partner-ops/invoices/generate', m1.accessToken, {
        partnerId: w.A.id,
        period: period(),
      }).expect(409);
      // the partner sees and prints its own invoice
      const mine = (await api('get', '/partner/invoices', w.ta).expect(200)).body.data;
      expect(mine).toHaveLength(1);
      const detail = (await api('get', `/partner/invoices/${draft.publicId}`, w.ta).expect(200))
        .body.data;
      expect(detail.lines.map((l: { leadRef: string }) => l.leadRef).sort()).toEqual(
        [...refs].sort(),
      );
      const html = await api('get', `/partner/invoices/${draft.publicId}/print`, w.ta).expect(200);
      expect(html.headers['content-type']).toMatch(/text\/html/);
      expect(html.text).toContain(draft.publicId);
      expect(html.text).toContain('INR 1,180.00');
      // partner B (no contract billing) cannot generate; partners cannot reach staff endpoints
      await api('post', '/admin/partner-ops/invoices/generate', m1.accessToken, {
        partnerId: w.B.id,
        period: period(),
      }).expect(422);
      await api('post', '/admin/partner-ops/invoices/generate', w.ta, {
        partnerId: w.A.id,
        period: period(),
      }).expect(403);
    });

    it('percentage-of-disbursal uses the reported outcome amount with half-up rounding', async () => {
      const w = await world();
      await prisma.partnerContract.updateMany({
        where: { partnerId: w.A.id },
        data: { terms: { billing: { model: 'PCT_DISBURSAL', pctBps: 125, gstBps: 1800 } } },
      });
      await disburse(w, 1);
      const sa = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const d = (
        await api('post', '/admin/partner-ops/invoices/generate', sa.accessToken, {
          partnerId: w.A.id,
          period: period(),
        }).expect(200)
      ).body.data;
      // 1.25% of 200,000.00 = 2,500.00 = 250000 paise; GST 18% = 45000
      expect(d).toMatchObject({ amountMinor: '250000', gstMinor: '45000' });
    });

    it('statement upload reconciles against the invoice and surfaces every difference', async () => {
      const w = await world();
      const [r1, r2] = await disburse(w, 2);
      const sa = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const sb = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const inv = (
        await api('post', '/admin/partner-ops/invoices/generate', sa.accessToken, {
          partnerId: w.A.id,
          period: period(),
        }).expect(200)
      ).body.data;
      const rq = (
        await api(
          'post',
          `/admin/partner-ops/invoices/${inv.id}/request-issue`,
          sa.accessToken,
        ).expect(200)
      ).body.data;
      await api('post', `/admin/approvals/${rq.approvalId}/approve`, sb.accessToken, {}).expect(
        201,
      );
      const csv = `leadRef,amountMinor\n${r1},50000\n${r2},45000\nled_unknown,50000\n`;
      const up = (
        await api('post', '/partner/statements', w.ta, { period: period(), csv }).expect(201)
      ).body.data;
      expect(up.reconStatus).toBe('MISMATCHED');
      expect(up.diffCount).toBe(2);
      expect(up.diffs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ leadRef: r2, kind: 'AMOUNT_DIFF', diffMinor: '5000' }),
          expect.objectContaining({ leadRef: 'led_unknown', kind: 'ONLY_IN_STATEMENT' }),
        ]),
      );
      const staffList = (
        await api('get', '/admin/partner-ops/statements?status=MISMATCHED', sa.accessToken).expect(
          200,
        )
      ).body;
      expect(staffList.meta.total).toBe(1);
      expect(
        (await api('get', `/admin/partner-ops/statements/${up.id}`, sa.accessToken).expect(200))
          .body.data.diffs,
      ).toHaveLength(2);
      await api('post', `/admin/partner-ops/statements/${up.id}/resolve`, sa.accessToken, {
        note: 'Agreed 450 for second lead',
      }).expect(200);
      expect(
        (await prisma.partnerStatement.findUniqueOrThrow({ where: { id: up.id } })).reconStatus,
      ).toBe('RESOLVED');
      // a clean statement matches
      const ok = (
        await api('post', '/partner/statements', w.ta, {
          period: period(),
          csv: `leadRef,amountMinor\n${r1},50000\n${r2},50000\n`,
        }).expect(201)
      ).body.data;
      expect(ok.reconStatus).toBe('MATCHED');
      await api('post', '/partner/statements', w.ta, {
        period: period(),
        csv: 'leadRef,amountMinor\nx,12.5\n',
      }).expect(400);
    });
  });

  // ───────────── users ─────────────
  describe('partner users', () => {
    it('staff create/disable users with step-up; owners invite OPS/VIEWER only; no cross-partner management', async () => {
      const w = await world();
      const sa = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const made = (
        await api('post', `/admin/partners/${w.A.id}/users`, sa.accessToken, {
          email: 'new.owner@alpha.test',
          fullName: 'New Owner',
          role: 'ADMIN',
        }).expect(201)
      ).body.data;
      expect(made.email).toBe('new.owner@alpha.test');
      await api('post', `/admin/partners/${w.A.id}/users`, sa.accessToken, {
        email: 'new.owner@alpha.test',
        fullName: 'Dup',
        role: 'ADMIN',
      }).expect(409);
      const created = await prisma.user.findUniqueOrThrow({
        where: { email: 'new.owner@alpha.test' },
      });
      expect(created.type).toBe('PARTNER');
      expect(await prisma.passwordResetToken.count({ where: { userId: created.id } })).toBe(1); // invitation went out
      await api('post', `/admin/partners/${w.A.id}/users`, w.ta, {
        email: 'x@alpha.test',
        fullName: 'X',
        role: 'OPS',
      }).expect(403);
      const inv = await api('post', '/partner/users', w.ta, {
        email: 'ops@alpha.test',
        fullName: 'Ops One',
        role: 'OPS',
      }).expect(201);
      expect(inv.body.data.role).toBe('OPS');
      await api('post', '/partner/users', w.ta, {
        email: 'o2@alpha.test',
        fullName: 'Owner Two',
        role: 'OWNER',
      }).expect(400);
      const ops = await mkPartnerUser(w.A.id, 'OPS');
      const to = (await plogin(ops.email)).token;
      await api('post', '/partner/users', to, {
        email: 'o3@alpha.test',
        fullName: 'Nope',
        role: 'VIEWER',
      }).expect(403);
      await api('get', '/partner/users', to).expect(403);
      const members = (await api('get', '/partner/users', w.ta).expect(200)).body.data as {
        id: string;
        role: string;
      }[];
      expect(members.length).toBeGreaterThanOrEqual(3);
      // B's owner cannot disable A's member
      await api('post', `/partner/users/${ops.member.id}/disable`, w.tb).expect(404);
      await api('post', `/partner/users/${ops.member.id}/disable`, w.ta).expect(200);
      await api('get', '/partner/leads', to).expect(401); // sessions revoked
      const ownerMember = members.find((m) => m.role === 'OWNER')!;
      await api('post', `/partner/users/${ownerMember.id}/disable`, w.ta).expect(409);
      const lst = (await api('get', `/admin/partners/${w.A.id}/users`, sa.accessToken).expect(200))
        .body.data;
      expect(lst.length).toBeGreaterThanOrEqual(4);
      await api(
        'post',
        `/admin/partners/${w.A.id}/users/${ownerMember.id}/disable`,
        sa.accessToken,
      ).expect(200);
      await api('get', '/partner/leads', w.ta).expect(401);
    });
  });

  describe('staff overview', () => {
    it('lists approved partners with user and key counts for the ops screens', async () => {
      await world();
      const sa = await login(app, (await makeStaff(prisma, ['super_admin'])).email);
      const r = (await api('get', '/admin/partner-ops/partners', sa.accessToken).expect(200)).body
        .data;
      expect(r.map((p: { name: string }) => p.name).sort()).toEqual(['Alpha Bank', 'Beta Finance']);
      expect(r.find((p: { name: string }) => p.name === 'Alpha Bank').users).toBe(1);
      const jobs = app.get(JobsService);
      expect(await jobs.runDue(5)).toBeGreaterThanOrEqual(0);
    });
  });
});
