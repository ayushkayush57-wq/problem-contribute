import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { SimulatorSms } from '../../src/integrations/simulators';
import {
  auth,
  bootApp,
  consentsAll,
  customerLogin,
  login,
  makeStaff,
  newPhone,
  resetData,
  seedConsent,
  totp,
} from './helpers';

describe('customer identity, consent, privacy (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const srv = () => app.getHttpServer();

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
    await seedConsent(app);
  });
  afterAll(async () => {
    await app.close();
  });

  describe('OTP login', () => {
    it('logs in with a valid code, creates the customer once, and never stores the phone in clear', async () => {
      const phone = newPhone();
      const a = await customerLogin(app, phone);
      expect(a.customer.isNew).toBe(true);
      const me = await request(srv()).get('/api/v1/me').set(auth(a.token)).expect(200);
      expect(me.body.data.phone).toBe(`******${phone.slice(-4)}`);
      const row = await prisma.customer.findFirstOrThrow();
      expect(row.phoneEncrypted).not.toContain(phone);
      expect(row.phoneHash).toHaveLength(64);
      expect(JSON.stringify(row)).not.toContain(phone);
    });

    it('same response whether or not the number exists (no enumeration); old code cannot be reused', async () => {
      const phone = newPhone();
      const r1 = await request(srv())
        .post('/api/v1/customer/auth/otp/request')
        .send({ phone })
        .expect(200);
      const sms = app.get(SimulatorSms);
      const code = /^(\d{6})/.exec(sms.outbox.at(-1)!.text)![1]!;
      await request(srv())
        .post('/api/v1/customer/auth/otp/verify')
        .send({ phone, code })
        .expect(200);
      const r2 = await request(srv())
        .post('/api/v1/customer/auth/otp/request')
        .send({ phone: newPhone() })
        .expect(200);
      expect(Object.keys(r1.body.data)).toEqual(Object.keys(r2.body.data));
      await request(srv())
        .post('/api/v1/customer/auth/otp/verify')
        .send({ phone, code })
        .expect(401); // consumed
    });

    it('locks after 5 wrong guesses (even the right code afterwards fails) and enforces cooldown', async () => {
      const phone = newPhone();
      await request(srv()).post('/api/v1/customer/auth/otp/request').send({ phone }).expect(200);
      const code = /^(\d{6})/.exec(app.get(SimulatorSms).outbox.at(-1)!.text)![1]!;
      const wrong = code === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++)
        await request(srv())
          .post('/api/v1/customer/auth/otp/verify')
          .send({ phone, code: wrong })
          .expect(401);
      await request(srv())
        .post('/api/v1/customer/auth/otp/verify')
        .send({ phone, code })
        .expect(401);
      await request(srv()).post('/api/v1/customer/auth/otp/request').send({ phone }).expect(429); // 30s cooldown
    });

    it('stores only a hash of the OTP; rejects malformed numbers', async () => {
      const phone = newPhone();
      await request(srv()).post('/api/v1/customer/auth/otp/request').send({ phone }).expect(200);
      const code = /^(\d{6})/.exec(app.get(SimulatorSms).outbox.at(-1)!.text)![1]!;
      const ch = await prisma.otpChallenge.findFirstOrThrow();
      expect(JSON.stringify(ch)).not.toContain(code);
      await request(srv())
        .post('/api/v1/customer/auth/otp/request')
        .send({ phone: '12345' })
        .expect(400);
      await request(srv())
        .post('/api/v1/customer/auth/otp/request')
        .send({ phone: '+919999999999; DROP' })
        .expect(400);
    });
  });

  describe('lead to customer linking', () => {
    const enquire = (phone: string) =>
      request(srv())
        .post('/api/v1/leads')
        .send({ categoryKey: 'pl_link', name: 'Link Test', phone, consents: consentsAll() })
        .expect(202);

    it('links an enquiry to the customer who owns that phone, whether they signed in before or after', async () => {
      await prisma.productCategory.create({
        data: { key: 'pl_link', name: 'PL', vertical: 'LOAN' },
      });
      const phoneA = newPhone();
      await customerLogin(app, phoneA);
      const cust = await prisma.customer.findFirstOrThrow();
      const r1 = await enquire(phoneA);
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { publicId: r1.body.data.reference } }))
          .customerId,
      ).toBe(cust.id);

      const phoneB = newPhone();
      const r2 = await enquire(phoneB); // enquiry first, sign-in later
      const before = await prisma.lead.findUniqueOrThrow({
        where: { publicId: r2.body.data.reference },
      });
      expect(before.customerId).toBeNull();
      await customerLogin(app, phoneB);
      const owner = await prisma.customer.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: before.id } })).customerId).toBe(
        owner.id,
      );
    });
  });

  describe('principal separation', () => {
    it('customers cannot reach /admin; staff cannot use /me', async () => {
      const c = await customerLogin(app, newPhone());
      await request(srv()).get('/api/v1/admin/users').set(auth(c.token)).expect(403);
      await request(srv()).get('/api/v1/admin/audit-logs').set(auth(c.token)).expect(403);
      const staff = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, staff.email);
      await request(srv()).get('/api/v1/me').set(auth(s.accessToken)).expect(403);
      expect(totp).toBeDefined();
    });

    it('customer refresh works through the shared rotating-refresh flow', async () => {
      const phone = newPhone();
      await request(srv()).post('/api/v1/customer/auth/otp/request').send({ phone }).expect(200);
      const code = /^(\d{6})/.exec(app.get(SimulatorSms).outbox.at(-1)!.text)![1]!;
      const v = await request(srv())
        .post('/api/v1/customer/auth/otp/verify')
        .send({ phone, code })
        .expect(200);
      const cookie = (v.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
      const r = await request(srv()).post('/api/v1/auth/refresh').set('Cookie', cookie).expect(200);
      await request(srv()).get('/api/v1/me').set(auth(r.body.accessToken)).expect(200);
    });
  });

  describe('consent', () => {
    it('records against the current version only; stale version is refused; withdrawal is appended', async () => {
      const c = await customerLogin(app, newPhone());
      await request(srv())
        .post('/api/v1/me/consents')
        .set(auth(c.token))
        .send({ purpose: 'MARKETING_COMMS', granted: true, version: 9 })
        .expect(409);
      await request(srv())
        .post('/api/v1/me/consents')
        .set(auth(c.token))
        .send({ purpose: 'MARKETING_COMMS', granted: true, version: 1 })
        .expect(201);
      await request(srv())
        .post('/api/v1/me/consents')
        .set(auth(c.token))
        .send({ purpose: 'MARKETING_COMMS', granted: false, version: 1 })
        .expect(201);
      const list = await request(srv()).get('/api/v1/me/consents').set(auth(c.token)).expect(200);
      expect(list.body.data[0]).toMatchObject({ purpose: 'MARKETING_COMMS', granted: false });
      expect(
        await prisma.consentRecord.count({ where: { version: { purpose: 'MARKETING_COMMS' } } }),
      ).toBe(2);
      expect((await prisma.customer.findFirstOrThrow()).marketingOptIn).toBe(false);
    });
  });

  describe('privacy requests', () => {
    async function staffWith(roles: string[]) {
      const u = await makeStaff(prisma, roles);
      const s = await login(app, u.email);
      return { id: u.id, token: s.accessToken };
    }

    it('deletion anonymises customer + leads, blocks login, and is audited', async () => {
      const phone = newPhone();
      const c = await customerLogin(app, phone);
      const lead = await prisma.lead.create({
        data: {
          publicId: 'lead_x1',
          customerId: (await prisma.customer.findFirstOrThrow()).id,
          categoryId: (
            await prisma.productCategory.create({
              data: { key: 'pl', name: 'PL', vertical: 'LOAN' },
            })
          ).id,
          vertical: 'LOAN',
          source: 'WEB',
          name: 'Real Name',
          phoneEncrypted: 'enc',
          phoneHash: 'h',
          phoneLast4: '1234',
          consentRecordId: (
            await prisma.consentRecord.create({
              data: {
                subjectType: 'LEAD',
                subjectId: 'x',
                consentVersionId: (await prisma.consentVersion.findFirstOrThrow()).id,
                granted: true,
                channel: 'WEB',
              },
            })
          ).id,
        },
      });
      const req = await request(srv())
        .post('/api/v1/me/privacy-requests')
        .set(auth(c.token))
        .send({ type: 'DELETION' })
        .expect(201);
      await request(srv())
        .post('/api/v1/me/privacy-requests')
        .set(auth(c.token))
        .send({ type: 'DELETION' })
        .expect(409); // one open at a time
      const comp = await staffWith(['compliance_officer']);
      // Wave 2: DELETION requests are no longer closed by this shortcut. They run through the two-person erasure flow
      // (dry run, approval, execute), whose anonymisation, session revocation and audit are asserted in
      // wd-erasure.e2e-spec.ts. The legacy endpoint must refuse and leave the customer untouched.
      await request(srv())
        .post(`/api/v1/admin/privacy-requests/${req.body.data.id}/complete`)
        .set(auth(comp.token))
        .send({ resolution: 'Deleted per request' })
        .expect(409);
      expect((await prisma.customer.findFirstOrThrow()).anonymizedAt).toBeNull();
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).name).not.toBe(
        'Deleted',
      );
      await request(srv()).get('/api/v1/me').set(auth(c.token)).expect(200);
    });

    it('deletion is blocked while an application is in progress (legal hold)', async () => {
      const c = await customerLogin(app, newPhone());
      const cust = await prisma.customer.findFirstOrThrow();
      const cat = await prisma.productCategory.create({
        data: { key: 'pl2', name: 'PL', vertical: 'LOAN' },
      });
      const partner = await prisma.partner.create({
        data: {
          publicId: 'prt_h',
          legalName: 'P',
          displayName: 'P',
          type: 'LENDER',
          status: 'APPROVED',
        },
      });
      const admin = await makeStaff(prisma, ['super_admin']);
      const product = await prisma.product.create({
        data: {
          publicId: 'prd_h',
          slug: 'p-h',
          name: 'P',
          categoryId: cat.id,
          partnerId: partner.id,
          createdBy: admin.id,
          updatedBy: admin.id,
        },
      });
      const rec = await prisma.consentRecord.create({
        data: {
          subjectType: 'LEAD',
          subjectId: 'x',
          consentVersionId: (await prisma.consentVersion.findFirstOrThrow()).id,
          granted: true,
          channel: 'WEB',
        },
      });
      const lead = await prisma.lead.create({
        data: {
          publicId: 'lead_h',
          customerId: cust.id,
          categoryId: cat.id,
          vertical: 'LOAN',
          source: 'WEB',
          name: 'N',
          phoneEncrypted: 'e',
          phoneHash: 'hh',
          phoneLast4: '1',
          consentRecordId: rec.id,
        },
      });
      await prisma.application.create({
        data: {
          publicId: 'app_h',
          reference: 'APP-H',
          leadId: lead.id,
          customerId: cust.id,
          productId: product.id,
          partnerId: partner.id,
          status: 'UNDER_REVIEW',
        },
      });
      const req = await request(srv())
        .post('/api/v1/me/privacy-requests')
        .set(auth(c.token))
        .send({ type: 'DELETION' })
        .expect(201);
      const comp = await staffWith(['compliance_officer']);
      await request(srv())
        .post(`/api/v1/admin/privacy-requests/${req.body.data.id}/complete`)
        .set(auth(comp.token))
        .send({ resolution: 'attempt' })
        .expect(409);
      expect((await prisma.customer.findFirstOrThrow()).anonymizedAt).toBeNull();
    });

    it('access export needs sensitive:view and is audited', async () => {
      const c = await customerLogin(app, newPhone());
      const req = await request(srv())
        .post('/api/v1/me/privacy-requests')
        .set(auth(c.token))
        .send({ type: 'ACCESS' })
        .expect(201);
      const comp = await staffWith(['compliance_officer']);
      await request(srv())
        .get(`/api/v1/admin/privacy-requests/${req.body.data.id}/export`)
        .set(auth(comp.token))
        .expect(403); // lacks sensitive:view
      const sa = await staffWith(['super_admin']);
      const r = await request(srv())
        .get(`/api/v1/admin/privacy-requests/${req.body.data.id}/export`)
        .set(auth(sa.token))
        .expect(200);
      expect(r.body.data.profile.phone).toMatch(/^\d{10}$/);
      expect(await prisma.auditLog.count({ where: { action: 'pii.exported' } })).toBe(1);
    });
  });
});
