import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { JobsService } from '../../src/infrastructure/jobs/jobs.service';
import { PUSH_PROVIDERS, WHATSAPP_PROVIDERS } from '../../src/integrations/ports';
import { SimulatorSms } from '../../src/integrations/simulators';
import { SimulatorPush } from '../../src/integrations/messaging/simulators';
import { CallbacksService } from '../../src/modules/cx/callbacks.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import {
  endOfQuietHours,
  inQuietHours,
} from '../../src/modules/notifications/comms-policy.service';
import { OrchestratorService } from '../../src/modules/notifications/orchestrator.service';
import { Fixtures } from './fixtures';
import {
  auth,
  bootApp,
  consentsAll,
  customerLogin,
  newPhone,
  resetData,
  seedConsent,
  setSetting,
} from './helpers';

process.env.THROTTLE_CX_PER_MINUTE = '100000';
process.env.DB_STATEMENT_TIMEOUT_MS = '60000'; // see note below: the shared machine can starve Postgres
// The shared dev machine can be badly overloaded; boot + TRUNCATE of 200+ tables is slow there.
jest.setTimeout(600_000);

const istHour = () =>
  (new Date().getUTCHours() + 5 + (new Date().getUTCMinutes() + 30 >= 60 ? 1 : 0)) % 24;
/** A 60 minute window tomorrow at 11:00 IST (inside the default 09-20 hours). */
const tomorrowWindow = (startH = 11, endH = 12) => {
  const d = new Date(Date.now() + 86_400_000 + 330 * 60_000);
  const day = d.toISOString().slice(0, 10);
  const at = (h: number) =>
    new Date(`${day}T${String(h).padStart(2, '0')}:00:00+05:30`).toISOString();
  return { windowStart: at(startH), windowEnd: at(endH) };
};

describe('customer experience: tracker, callbacks, comms, reviews, referrals (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  let jobs: JobsService;
  const srv = () => app.getHttpServer();
  const api = (
    m: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token?: string,
    body?: object,
  ) => f.api(m, path, token, body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
    jobs = app.get(JobsService);
  }, 600_000);
  beforeEach(async () => {
    await resetData(prisma);
    await seedConsent(app);
    await app.get(NotificationsService).ensureDefaults();
    app.get(SimulatorSms).outbox.length = 0;
    app.get<{ outbox: unknown[] }[]>(WHATSAPP_PROVIDERS).forEach((w) => (w.outbox.length = 0));
    const push = app.get<SimulatorPush[]>(PUSH_PROVIDERS)[0]!;
    push.outbox.length = 0;
    push.mode = 'ok';
  }, 600_000);
  afterAll(async () => {
    await app.close();
  });

  /** Customer + product + (optionally completed) application, via the real lead API. */
  async function scenario(status: 'STARTED' | 'COMPLETED' | 'DOCUMENTS_PENDING' = 'STARTED') {
    const w = await f.world();
    const phone = newPhone();
    const cust = await customerLogin(app, phone);
    const customer = await prisma.customer.findFirstOrThrow({
      where: { publicId: cust.customer.publicId },
    });
    const ref = (
      await api('post', '/leads', undefined, {
        productSlug: w.product.slug,
        name: 'Asha Verma',
        phone,
        city: 'Pune',
        consents: consentsAll(),
      }).expect(202)
    ).body.data.reference as string;
    const lead = await prisma.lead.update({
      where: { publicId: ref },
      data: { customerId: customer.id, status: 'PARTNER_ACCEPTED' },
    });
    await prisma.leadEvent.create({
      data: {
        leadId: lead.id,
        type: 'STATUS_CHANGE',
        fromStatus: 'NEW',
        toStatus: 'PARTNER_SUBMITTED',
        provenance: 'SYSTEM',
        evidence: 'INTERNAL NOTE staff only',
      },
    });
    const application = await prisma.application.create({
      data: {
        publicId: `app_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        reference: `APP${Date.now().toString(36).toUpperCase()}`,
        leadId: lead.id,
        customerId: customer.id,
        productId: w.product.id,
        partnerId: w.partner.id,
        status,
      },
    });
    return { w, cust, customer, phone, lead, application };
  }

  // ───────────────────────── E7 tracker ─────────────────────────
  describe('application tracker', () => {
    it('returns product, lender, customer-safe timeline, checklist with rejection reason, open requests; hides staff notes', async () => {
      const { w, cust, application } = await scenario('DOCUMENTS_PENDING');
      await prisma.partner.update({
        where: { id: w.partner.id },
        data: { customerCarePhone: '1800-000-000', customerCareUrl: 'https://care.example.test' },
      });
      await prisma.applicationEvent.create({
        data: {
          applicationId: application.id,
          fromStatus: 'STARTED',
          toStatus: 'DOCUMENTS_PENDING',
          provenance: 'STAFF',
          evidence: 'SECRET staff evidence 9876543210',
        },
      });
      await prisma.applicationDocument.createMany({
        data: [
          {
            applicationId: application.id,
            docType: 'pan',
            status: 'REJECTED',
            reviewNote: 'Blurred. Call 9876543210 or mail a@b.co',
          },
          { applicationId: application.id, docType: 'bank_statement', status: 'REQUESTED' },
          {
            applicationId: application.id,
            docType: 'photo',
            status: 'INFECTED',
            reviewNote: 'virus signature X',
          },
        ],
      });
      await prisma.applicationInfoRequest.create({
        data: {
          applicationId: application.id,
          message: 'Please confirm employer name',
          createdBy: w.admin.id,
        },
      });
      const list = await api('get', '/me/applications', cust.token).expect(200);
      expect(list.body.data).toHaveLength(1);
      expect(list.body.data[0].product.name).toBe('PL');
      expect(list.body.data[0].lender.name).toBe('Bank');
      expect(list.body.data[0].pendingActions).toBe(4);
      const r = await api('get', `/me/applications/${application.publicId}`, cust.token).expect(
        200,
      );
      const d = r.body.data;
      expect(d.lender.customerCare.phone).toBe('1800-000-000');
      expect(d.statusSummary.nextStep).toMatch(/Upload/);
      expect(d.openRequests).toHaveLength(1);
      const pan = d.documentChecklist.find((x: { docType: string }) => x.docType === 'pan');
      expect(pan.rejectionReason).toContain('Blurred');
      expect(pan.rejectionReason).not.toMatch(/9876543210|a@b\.co/);
      const photo = d.documentChecklist.find((x: { docType: string }) => x.docType === 'photo');
      expect(photo.rejectionReason).not.toContain('virus signature');
      const titles = d.timeline.map((t: { title: string }) => t.title);
      expect(titles).toEqual(
        expect.arrayContaining([
          'Enquiry received',
          'Sent to the provider',
          'Documents needed',
          'More information requested',
        ]),
      );
      const dates = d.timeline.map((t: { at: string }) => Date.parse(t.at));
      expect([...dates].sort((a, b) => a - b)).toEqual(dates);
      const raw = JSON.stringify(d);
      expect(raw).not.toContain('SECRET');
      expect(raw).not.toContain('INTERNAL NOTE');
    });

    it('404 for an application that belongs to someone else, and staff tokens are refused', async () => {
      const { application } = await scenario();
      const other = await customerLogin(app, newPhone());
      await api('get', `/me/applications/${application.publicId}`, other.token).expect(404);
      const tasks = await api('get', '/me/tasks', other.token).expect(200);
      expect(tasks.body.data).toEqual([]);
      const staff = await f.staff(['super_admin']);
      await api('get', `/me/applications/${application.publicId}`, staff.token).expect(403);
    });

    it('tasks list real work items only and ask for a review of a completed application', async () => {
      const a = await scenario('DOCUMENTS_PENDING');
      await prisma.applicationDocument.create({
        data: { applicationId: a.application.id, docType: 'pan', status: 'REQUESTED' },
      });
      const t = await api('get', '/me/tasks', a.cust.token).expect(200);
      expect(t.body.data.map((x: { kind: string }) => x.kind)).toEqual(['UPLOAD_DOCUMENT']);
      await prisma.application.update({
        where: { id: a.application.id },
        data: { status: 'COMPLETED' },
      });
      const t2 = await api('get', '/me/tasks', a.cust.token).expect(200);
      expect(t2.body.data.map((x: { kind: string }) => x.kind)).toEqual(['REVIEW_EXPERIENCE']);
    });
  });

  // ───────────────────────── E7/E8 callbacks ─────────────────────────
  describe('callbacks', () => {
    const body = (extra: object = {}) => ({
      phone: newPhone(),
      topic: 'LOAN_ENQUIRY',
      language: 'hi',
      consent: true,
      ...extra,
    });

    it('public request needs consent, stores the phone encrypted, returns the NDNC note, validates the window', async () => {
      await api('post', '/callbacks', undefined, body({ consent: false })).expect(400);
      const phone = newPhone();
      const ok = await api(
        'post',
        '/callbacks',
        undefined,
        body({ phone, ...tomorrowWindow() }),
      ).expect(201);
      expect(ok.body.data.note).toMatch(/NDNC/);
      expect(ok.body.data.phone).toBe(`******${phone.slice(-4)}`);
      const row = await prisma.callbackRequest.findFirstOrThrow();
      expect(row.phoneEncrypted).not.toContain(phone);
      expect(row.phoneHash).toHaveLength(64);
      expect(row.consentRecordId).toBeTruthy();
      // outside allowed hours (22:00-23:00 IST), in the past, too long, and half-specified
      await api('post', '/callbacks', undefined, body(tomorrowWindow(22, 23))).expect(400);
      await api(
        'post',
        '/callbacks',
        undefined,
        body({
          windowStart: new Date(Date.now() - 3 * 86_400_000).toISOString(),
          windowEnd: new Date(Date.now() - 3 * 86_400_000 + 3_600_000).toISOString(),
        }),
      ).expect(400);
      await api('post', '/callbacks', undefined, body(tomorrowWindow(9, 18))).expect(400);
      await api(
        'post',
        '/callbacks',
        undefined,
        body({ windowStart: tomorrowWindow().windowStart }),
      ).expect(400);
      await api('post', '/callbacks', undefined, body({ topic: 'BOGUS' })).expect(400);
      await api('post', '/callbacks', undefined, body({ phone: '12' })).expect(400);
    });

    it('limits requests per number per day and de-duplicates an open request', async () => {
      const phone = newPhone();
      const first = await api('post', '/callbacks', undefined, body({ phone })).expect(201);
      const dup = await api('post', '/callbacks', undefined, body({ phone })).expect(201);
      expect(dup.body.data.id).toBe(first.body.data.id);
      for (const t of ['INSURANCE_ENQUIRY', 'APPLICATION_HELP'])
        await api('post', '/callbacks', undefined, body({ phone, topic: t })).expect(201);
      await api('post', '/callbacks', undefined, body({ phone, topic: 'OTHER' })).expect(429);
    });

    it('customers see and cancel only their own; staff queue needs callbacks:work, assigns, logs attempts, dispositions, audits reveal', async () => {
      const a = await customerLogin(app, newPhone());
      const b = await customerLogin(app, newPhone());
      const mine = await api('post', '/me/callbacks', a.token, {
        topic: 'OTHER',
        consent: true,
      }).expect(201);
      const id = mine.body.data.id as string;
      expect((await api('get', '/me/callbacks', a.token).expect(200)).body.data).toHaveLength(1);
      expect((await api('get', '/me/callbacks', b.token).expect(200)).body.data).toHaveLength(0);
      await api('delete', `/me/callbacks/${id}`, b.token).expect(404);

      const noPerm = await f.staff(['security_admin']);
      await api('get', '/admin/callbacks', noPerm.token).expect(403);
      await request(srv()).get('/api/v1/admin/callbacks').expect(401);
      const s = await f.staff(['super_admin']);
      const q = await api('get', '/admin/callbacks', s.token).expect(200);
      expect(q.body.data[0].id).toBe(id);
      expect(q.body.data[0].phone).toMatch(/^\*{6}\d{4}$/);
      expect(q.body.data[0].slaState).toBe('ON_TRACK');
      await api('post', `/admin/callbacks/${id}/assign`, s.token, {}).expect(200);
      await api('post', `/admin/callbacks/${id}/attempts`, s.token, {
        outcome: 'NO_ANSWER',
        note: 'rang out',
      }).expect(201);
      const detail = await api('get', `/admin/callbacks/${id}`, s.token).expect(200);
      expect(detail.body.data.attempts).toBe(1);
      expect(detail.body.data.status).toBe('ATTEMPTED');
      expect(detail.body.data.history.map((h: { action: string }) => h.action)).toEqual(
        expect.arrayContaining(['callback.assigned', 'callback.attempt']),
      );
      const rev = await api('post', `/admin/callbacks/${id}/reveal-phone`, s.token).expect(200);
      expect(rev.body.data.phone).toMatch(/^\d{10}$/);
      expect(await prisma.auditLog.count({ where: { action: 'callback.phone_revealed' } })).toBe(1);
      await api('post', `/admin/callbacks/${id}/disposition`, s.token, {
        disposition: 'RESCHEDULE',
        ...tomorrowWindow(),
      }).expect(200);
      expect((await api('get', `/admin/callbacks/${id}`, s.token)).body.data.status).toBe(
        'SCHEDULED',
      );
      await api('post', `/admin/callbacks/${id}/disposition`, s.token, {
        disposition: 'DONE',
      }).expect(200);
      await api('post', `/admin/callbacks/${id}/attempts`, s.token, { outcome: 'SPOKE' }).expect(
        409,
      );
      await api('delete', `/me/callbacks/${id}`, a.token).expect(409);
    });

    it('an overdue open callback is flagged BREACHED and the expiry job closes stale ones', async () => {
      const s = await f.staff(['super_admin']);
      const r = await api('post', '/callbacks', undefined, body()).expect(201);
      await prisma.callbackRequest.update({
        where: { publicId: r.body.data.id },
        data: { createdAt: new Date(Date.now() - 3 * 3_600_000) },
      });
      const q = await api('get', '/admin/callbacks', s.token).expect(200);
      expect(q.body.data[0].slaState).toBe('BREACHED');
      await prisma.callbackRequest.update({
        where: { publicId: r.body.data.id },
        data: { createdAt: new Date(Date.now() - 80 * 3_600_000) },
      });
      expect(await app.get(CallbacksService).expireStale()).toBe(1);
      expect((await prisma.callbackRequest.findFirstOrThrow()).status).toBe('CANCELLED');
    });
  });

  // ───────────────────────── E8 comms ─────────────────────────
  describe('channel preferences and orchestration', () => {
    async function waTemplate(s: { token: string }) {
      await api('put', '/admin/notification-templates/lead.received/WHATSAPP', s.token, {
        category: 'TRANSACTIONAL',
        subject: 'lead_received_v1',
        body: 'We have received your enquiry {{reference}}.',
        allowedVariables: ['reference'],
        active: true,
      }).expect(200);
    }

    it('WhatsApp templates must carry the approved template id', async () => {
      const s = await f.staff(['super_admin']);
      await api('put', '/admin/notification-templates/lead.received/WHATSAPP', s.token, {
        category: 'TRANSACTIONAL',
        body: 'Hi {{reference}}',
        allowedVariables: ['reference'],
        active: true,
      }).expect(400);
      await waTemplate(s);
    });

    it('WhatsApp needs an explicit evidenced opt-in; without it the message is skipped and the next channel is used', async () => {
      const s = await f.staff(['super_admin']);
      await waTemplate(s);
      const c = await customerLogin(app, newPhone());
      const user = await prisma.user.findFirstOrThrow({ where: { type: 'CUSTOMER' } });
      const orch = app.get(OrchestratorService);
      const r1 = await orch.notifyUser(user.id, {
        templateKey: 'lead.received',
        vars: { reference: 'R1' },
        idempotencyKey: 'ev1',
        inApp: { kind: 'LEAD', title: 'Enquiry received' },
      });
      expect(r1.attempts[0]).toEqual({
        channel: 'WHATSAPP',
        outcome: 'skipped: no whatsapp opt-in',
      });
      expect(r1.delivered).toBe('SMS');
      expect(r1.inAppId).toBeTruthy();
      await jobs.runDue(50);
      expect(app.get(SimulatorSms).outbox.some((m) => m.text.includes('R1'))).toBe(true);

      // opt-in refused without the explicit act or with a wrong statement hash
      const prefs = (await api('get', '/account/channel-preferences', c.token).expect(200)).body
        .data;
      const stmt = prefs.statements.WHATSAPP.TRANSACTIONAL;
      await api('put', '/account/channel-preferences', c.token, {
        channel: 'WHATSAPP',
        purpose: 'TRANSACTIONAL',
        optIn: true,
      }).expect(400);
      await api('put', '/account/channel-preferences', c.token, {
        channel: 'WHATSAPP',
        purpose: 'TRANSACTIONAL',
        optIn: true,
        explicit: true,
        statementHash: 'a'.repeat(64),
      }).expect(400);
      await api('put', '/account/channel-preferences', c.token, {
        channel: 'WHATSAPP',
        purpose: 'TRANSACTIONAL',
        optIn: true,
        explicit: true,
        statementHash: stmt.hash,
      }).expect(200);
      const proof = (await prisma.channelOptIn.findFirstOrThrow({ where: { channel: 'WHATSAPP' } }))
        .proof as Record<string, unknown>;
      expect(proof.statement).toBe(stmt.text);
      expect(proof.explicit).toBe(true);

      const r2 = await orch.notifyUser(user.id, {
        templateKey: 'lead.received',
        vars: { reference: 'R2' },
        idempotencyKey: 'ev2',
      });
      expect(r2.delivered).toBe('WHATSAPP');
      await jobs.runDue(50);
      const wa =
        app.get<{ outbox: { template?: { templateName: string; variables: string[] } }[] }[]>(
          WHATSAPP_PROVIDERS,
        )[0]!;
      expect(wa.outbox[0]!.template).toMatchObject({
        templateName: 'lead_received_v1',
        variables: ['R2'],
      });
      const log = await prisma.notificationLog.findFirstOrThrow({
        where: { channel: 'WHATSAPP', status: 'SENT' },
      });
      expect(log.provider).toBe('sim-wa-primary');

      // withdrawal in one tap
      await api('put', '/account/channel-preferences', c.token, {
        channel: 'WHATSAPP',
        purpose: 'TRANSACTIONAL',
        optIn: false,
      }).expect(200);
      const r3 = await orch.notifyUser(user.id, {
        templateKey: 'lead.received',
        vars: { reference: 'R3' },
        idempotencyKey: 'ev3',
      });
      expect(r3.delivered).toBe('SMS');
    });

    it('SMS opt-out is honoured; security category ignores preferences', async () => {
      const c = await customerLogin(app, newPhone());
      const user = await prisma.user.findFirstOrThrow({ where: { type: 'CUSTOMER' } });
      await api('put', '/account/channel-preferences', c.token, {
        channel: 'SMS',
        purpose: 'TRANSACTIONAL',
        optIn: false,
      }).expect(200);
      const r = await app.get(OrchestratorService).notifyUser(user.id, {
        templateKey: 'lead.received',
        vars: { reference: 'R9' },
        idempotencyKey: 'sms-off',
        channels: ['SMS'],
      });
      expect(r.delivered).toBeNull();
      expect(r.attempts[0]!.outcome).toBe('skipped: recipient opted out');
    });

    it('marketing is held in quiet hours (IST) and blocked for NDNC numbers and without marketing consent', async () => {
      const s = await f.staff(['super_admin']);
      await api('put', '/admin/notification-templates/promo.test/SMS', s.token, {
        category: 'MARKETING',
        body: 'Offer {{code}}',
        allowedVariables: ['code'],
        active: true,
      }).expect(200);
      const phone = newPhone();
      const c = await customerLogin(app, phone);
      const user = await prisma.user.findFirstOrThrow({ where: { type: 'CUSTOMER' } });
      const orch = app.get(OrchestratorService);
      const ev = (k: string) => ({
        templateKey: 'promo.test',
        vars: { code: 'X1' },
        idempotencyKey: k,
        channels: ['SMS' as const],
        purpose: 'MARKETING' as const,
      });
      // no marketing consent
      expect((await orch.notifyUser(user.id, ev('m1'))).delivered).toBeNull();
      await api('post', '/me/consents', c.token, {
        purpose: 'MARKETING_COMMS',
        granted: true,
        version: 1,
      }).expect(201);
      // quiet hours = the current IST hour
      const h = istHour();
      await setSetting(prisma, 'comms.quiet_hours', {
        enabled: true,
        startHour: h,
        endHour: (h + 1) % 24,
      });
      const held = await orch.notifyUser(user.id, ev('m2'));
      expect(held.delivered).toBe('SMS');
      await jobs.runDue(50);
      expect(app.get(SimulatorSms).outbox.some((m) => m.text.includes('X1'))).toBe(false);
      expect(
        (await prisma.notificationLog.findFirstOrThrow({ where: { idempotencyKey: 'm2:SMS' } }))
          .status,
      ).toBe('QUEUED');
      // outside quiet hours it is delivered
      await setSetting(prisma, 'comms.quiet_hours', { enabled: false, startHour: 21, endHour: 8 });
      expect((await orch.notifyUser(user.id, ev('m3'))).delivered).toBe('SMS');
      await jobs.runDue(50);
      expect(app.get(SimulatorSms).outbox.some((m) => m.text.includes('X1'))).toBe(true);
      // NDNC hook
      const cust = await prisma.customer.findFirstOrThrow();
      await setSetting(prisma, 'comms.ndnc_hashes', [cust.phoneHash]);
      const blocked = await orch.notifyUser(user.id, ev('m4'));
      expect(blocked.delivered).toBeNull();
      expect(blocked.attempts[0]!.outcome).toBe('skipped: number on NDNC registry');
    });

    it('quiet-hours maths: spans midnight, 21:00-08:00 IST', () => {
      const q = { enabled: true, startHour: 21, endHour: 8 };
      const at = (utc: string) => new Date(`2026-03-01T${utc}:00Z`);
      expect(inQuietHours(q, at('16:00'))).toBe(true); // 21:30 IST
      expect(inQuietHours(q, at('02:00'))).toBe(true); // 07:30 IST
      expect(inQuietHours(q, at('03:00'))).toBe(false); // 08:30 IST
      expect(inQuietHours(q, at('10:00'))).toBe(false); // 15:30 IST
      expect(endOfQuietHours(q, at('16:00')).toISOString()).toBe('2026-03-02T02:30:00.000Z');
    });

    it('push: subscription is stored encrypted, needs opt-in, falls back to SMS when gone; inbox is private and counts unread', async () => {
      const c = await customerLogin(app, newPhone());
      const other = await customerLogin(app, newPhone());
      const user = await prisma.user.findFirstOrThrow({
        where: { type: 'CUSTOMER' },
        orderBy: { createdAt: 'asc' },
      });
      const endpoint = 'https://push.example.test/send/abc123';
      await api('post', '/me/push-subscription', c.token, {
        endpoint: 'http://insecure.test/x',
        keys: { p256dh: 'abc', auth: 'def' },
      }).expect(400);
      await api('post', '/me/push-subscription', c.token, {
        endpoint,
        keys: { p256dh: 'BNc-abc_123', auth: 'xyz_789' },
      }).expect(201);
      const sub = await prisma.pushSubscription.findFirstOrThrow();
      expect(sub.keysEncrypted).not.toContain('push.example.test');
      expect(
        (await api('get', '/me/push-subscription', c.token).expect(200)).body.data,
      ).toMatchObject({ available: true, simulated: true, subscriptions: 1 });
      const orch = app.get(OrchestratorService);
      const noOptIn = await orch.notifyUser(user.id, {
        templateKey: 'lead.received',
        vars: { reference: 'P0' },
        idempotencyKey: 'p0',
        channels: ['PUSH'],
      });
      expect(noOptIn.attempts[0]!.outcome).toBe('no push opt-in');
      const prefs = (await api('get', '/account/channel-preferences', c.token)).body.data;
      await api('put', '/account/channel-preferences', c.token, {
        channel: 'PUSH',
        purpose: 'TRANSACTIONAL',
        optIn: true,
        explicit: true,
        statementHash: prefs.statements.PUSH.TRANSACTIONAL.hash,
      }).expect(200);
      const ok = await orch.notifyUser(user.id, {
        templateKey: 'lead.received',
        vars: { reference: 'P1' },
        idempotencyKey: 'p1',
        inApp: { kind: 'LEAD', title: 'Hello', link: '/account' },
      });
      expect(ok.delivered).toBe('PUSH');
      const push = app.get<SimulatorPush[]>(PUSH_PROVIDERS)[0]!;
      expect(push.outbox).toHaveLength(1);
      expect(push.outbox[0]!.simulated).toBe(true);
      expect(
        (await prisma.notificationLog.findFirstOrThrow({ where: { channel: 'PUSH' } })).status,
      ).toBe('SENT');
      // subscription expired at the push service -> revoked, falls back to SMS
      push.mode = 'gone';
      const fb = await orch.notifyUser(user.id, {
        templateKey: 'lead.received',
        vars: { reference: 'P2' },
        idempotencyKey: 'p2',
      });
      expect(fb.delivered).toBe('SMS');
      expect((await prisma.pushSubscription.findFirstOrThrow()).revokedAt).not.toBeNull();

      // inbox
      const inbox = await api('get', '/me/notifications', c.token).expect(200);
      expect(inbox.body.meta.unread).toBe(1);
      const nid = inbox.body.data[0].id as string;
      await api('post', `/me/notifications/${nid}/read`, other.token).expect(404);
      await api('post', `/me/notifications/${nid}/read`, c.token).expect(200);
      expect((await api('get', '/me/notifications/unread-count', c.token)).body.data.unread).toBe(
        0,
      );
      expect((await api('get', '/me/notifications', other.token)).body.data).toHaveLength(0);
      await api('delete', '/me/push-subscription', c.token, { endpoint }).expect(200);
      expect(await prisma.pushSubscription.count()).toBe(0);
    });

    it('admin channel health lists adapters (simulators flagged) and requires notifications:view', async () => {
      const s = await f.staff(['super_admin']);
      const r = await api('get', '/admin/channel-health', s.token).expect(200);
      const wa = r.body.data.adapters.find((a: { channel: string }) => a.channel === 'WHATSAPP');
      expect(wa.simulator).toBe(true);
      expect(r.body.data.adapters.some((a: { channel: string }) => a.channel === 'PUSH')).toBe(
        true,
      );
      const c = await customerLogin(app, newPhone());
      await api('get', '/admin/channel-health', c.token).expect(403);
      const ops = await api('get', '/admin/system', s.token);
      if (ops.status === 200) expect(JSON.stringify(ops.body)).toContain('push');
    });
  });

  // ───────────────────────── E11 reviews ─────────────────────────
  describe('reviews and Q&A', () => {
    const review = (slug: string, extra: object = {}) => ({
      productSlug: slug,
      rating: 4,
      title: 'Smooth process',
      body: 'The process was quick and the staff explained everything clearly.',
      ...extra,
    });

    it('only customers with a completed application can review; one live review per product; filters links and profanity', async () => {
      const a = await scenario('STARTED');
      await api('post', '/me/reviews', a.cust.token, review(a.w.product.slug)).expect(403);
      await prisma.application.update({
        where: { id: a.application.id },
        data: { status: 'COMPLETED' },
      });
      await api(
        'post',
        '/me/reviews',
        a.cust.token,
        review(a.w.product.slug, { body: 'Great, visit www.spam.com for more offers today' }),
      ).expect(400);
      await api(
        'post',
        '/me/reviews',
        a.cust.token,
        review(a.w.product.slug, { body: 'Call me on 9876543210 for the same deal' }),
      ).expect(400);
      await api(
        'post',
        '/me/reviews',
        a.cust.token,
        review(a.w.product.slug, { body: 'This is absolute shit service honestly' }),
      ).expect(400);
      await api(
        'post',
        '/me/reviews',
        a.cust.token,
        review(a.w.product.slug, { rating: 6 }),
      ).expect(400);
      await api(
        'post',
        '/me/reviews',
        a.cust.token,
        review(a.w.product.slug, { body: 'short' }),
      ).expect(400);
      const ok = await api('post', '/me/reviews', a.cust.token, review(a.w.product.slug)).expect(
        201,
      );
      expect(ok.body.data.status).toBe('PENDING');
      expect((await prisma.review.findFirstOrThrow()).verifiedPurchase).toBe(true);
      await api('post', '/me/reviews', a.cust.token, review(a.w.product.slug)).expect(409);
      // another customer without an application cannot
      const other = await customerLogin(app, newPhone());
      await api('post', '/me/reviews', other.token, review(a.w.product.slug)).expect(403);
      expect((await api('get', '/me/reviews', other.token)).body.data).toEqual([]);
    });

    it('moderation: pending is invisible publicly; approve publishes with a real aggregate; reject needs a reason and can be resubmitted; reply on approved only', async () => {
      const a = await scenario('COMPLETED');
      const s = await f.staff(['super_admin']);
      const slug = a.w.product.slug;
      const created = (await api('post', '/me/reviews', a.cust.token, review(slug)).expect(201))
        .body.data.id as string;
      let pub = await api('get', `/products/${slug}/reviews`).expect(200);
      expect(pub.body.data.summary.count).toBe(0);
      expect(pub.body.data.summary.average).toBeNull();
      expect(pub.body.data.items).toEqual([]);
      const cust = await customerLogin(app, newPhone());
      await api('get', '/admin/reviews', cust.token).expect(403);
      await api('post', `/admin/reviews/${created}/reject`, s.token, {}).expect(400);
      await api('post', `/admin/reviews/${created}/reply`, s.token, {
        body: 'Thanks for the feedback',
      }).expect(409);
      await api('post', `/admin/reviews/${created}/reject`, s.token, {
        reason: 'Mentions another company',
      }).expect(200);
      const mine = (await api('get', '/me/reviews', a.cust.token)).body.data[0];
      expect(mine.status).toBe('REJECTED');
      expect(mine.rejectionReason).toBe('Mentions another company');
      expect((await api('get', '/me/notifications', a.cust.token)).body.data[0].title).toMatch(
        /not published/,
      );
      // resubmission allowed after rejection
      const again = (
        await api('post', '/me/reviews', a.cust.token, review(slug, { rating: 5 })).expect(201)
      ).body.data.id as string;
      const queue = await api('get', '/admin/reviews?status=PENDING', s.token).expect(200);
      expect(queue.body.data.map((r: { id: string }) => r.id)).toEqual([again]);
      await api('post', `/admin/reviews/${again}/approve`, s.token).expect(200);
      await api('post', `/admin/reviews/${again}/approve`, s.token).expect(409);
      await api('post', `/admin/reviews/${again}/reply`, s.token, {
        body: 'Thank you for choosing us',
      }).expect(200);
      pub = await api('get', `/products/${slug}/reviews`).expect(200);
      expect(pub.body.data.summary).toMatchObject({
        count: 1,
        average: 5,
        aggregateRatingEligible: false,
      });
      expect(pub.body.data.summary.distribution['5']).toBe(1);
      expect(pub.body.data.items[0]).toMatchObject({
        rating: 5,
        verifiedPurchase: true,
        author: 'Test',
        reply: { body: 'Thank you for choosing us' },
      });
      expect(JSON.stringify(pub.body)).not.toContain(a.customer.publicId);
      const lender = await api('get', `/lenders/${a.w.partner.publicId}/reviews`).expect(200);
      expect(lender.body.data.summary.count).toBe(1);
      await api('get', '/products/does-not-exist/reviews').expect(404);
    });

    it('aggregateRatingEligible only at >= 5 approved real reviews; average is computed from rows', async () => {
      const w = await f.world();
      const ratings = [5, 4, 4, 3, 5];
      for (let i = 0; i < ratings.length; i++) {
        const c = await prisma.customer.create({
          data: {
            publicId: `cus_t${i}`,
            userId: (
              await prisma.user.create({
                data: { type: 'CUSTOMER', email: `r${i}@example.test`, fullName: 'R' },
              })
            ).id,
            phoneEncrypted: 'x',
            phoneHash: `h${i}`,
            phoneLast4: '0000',
          },
        });
        await prisma.review.create({
          data: {
            publicId: `rev_t${i}`,
            customerId: c.id,
            productId: w.product.id,
            partnerId: w.partner.id,
            rating: ratings[i]!,
            body: 'seeded for aggregate test only',
            status: i === 4 ? 'PENDING' : 'APPROVED',
            verifiedPurchase: true,
          },
        });
      }
      let r = await api('get', `/products/${w.product.slug}/reviews`).expect(200);
      expect(r.body.data.summary).toMatchObject({
        count: 4,
        average: 4,
        aggregateRatingEligible: false,
      });
      await prisma.review.updateMany({ data: { status: 'APPROVED' } });
      r = await api(
        'get',
        `/products/${w.product.slug}/reviews?pageSize=2&page=2&sort=lowest`,
      ).expect(200);
      expect(r.body.data.summary).toMatchObject({
        count: 5,
        average: 4.2,
        aggregateRatingEligible: true,
      });
      expect(r.body.data.items).toHaveLength(2);
      expect(r.body.meta).toMatchObject({ page: 2, pageSize: 2, total: 5 });
    });

    it('Q&A: asking needs a signed-in customer, is moderated, answered by staff, and only approved items are public', async () => {
      const w = await f.world();
      const c = await customerLogin(app, newPhone());
      const s = await f.staff(['super_admin']);
      const slug = w.product.slug;
      await request(srv())
        .post(`/api/v1/products/${slug}/questions`)
        .send({ body: 'What is the prepayment charge?' })
        .expect(401);
      await api('post', `/products/${slug}/questions`, c.token, { body: 'short' }).expect(400);
      await api('post', `/products/${slug}/questions`, c.token, {
        body: 'Email me at me@example.com about this',
      }).expect(400);
      const q = (
        await api('post', `/products/${slug}/questions`, c.token, {
          body: 'What is the prepayment charge?',
        }).expect(201)
      ).body.data.id as string;
      expect((await api('get', `/products/${slug}/questions`)).body.data).toEqual([]);
      await api('post', `/admin/questions/${q}/answers`, s.token, {
        body: 'See the key fact statement.',
      }).expect(409);
      await api('post', `/admin/questions/${q}/approve`, s.token).expect(200);
      await api('post', `/admin/questions/${q}/answers`, s.token, {
        body: 'Please see the key fact statement for the exact charge.',
      }).expect(201);
      const pub = (await api('get', `/products/${slug}/questions`).expect(200)).body.data;
      expect(pub).toHaveLength(1);
      expect(pub[0].answers[0]).toMatchObject({ by: 'Fincaploan team' });
      expect(JSON.stringify(pub)).not.toContain(c.customer.publicId);
      await api('get', '/admin/questions?status=APPROVED', c.token).expect(403);
    });
  });

  // ───────────────────────── referrals ─────────────────────────
  describe('referrals', () => {
    it('gives a stable code, tracks status only (no rewards), applies once, never to self', async () => {
      const a = await customerLogin(app, newPhone());
      const r1 = (await api('get', '/me/referral', a.token).expect(200)).body.data;
      const r2 = (await api('get', '/me/referral', a.token).expect(200)).body.data;
      expect(r1.code).toBe(r2.code);
      expect(r1.rewards.enabled).toBe(false);
      expect(r1.rewards.note).toMatch(/finance/);
      await api('post', '/me/referral/apply', a.token, { code: r1.code }).expect(409);
      const b = await customerLogin(app, newPhone());
      await api('post', '/me/referral/apply', b.token, { code: 'FINAAAAAA' }).expect(404);
      await api('post', '/me/referral/apply', b.token, { code: r1.code }).expect(200);
      await api('post', '/me/referral/apply', b.token, { code: r1.code }).expect(409);
      const after = (await api('get', '/me/referral', a.token)).body.data;
      expect(after.stats.signedUp).toBe(1);
      expect(after.rewards.ledger).toEqual([
        { status: 'SIGNED_UP', at: expect.any(String), amount: null },
      ]);
      expect(
        (await prisma.referral.findMany({ where: { rewardMinor: { not: null } } })).length,
      ).toBe(0);
    });

    it('a code supplied at OTP verification is applied only for a brand-new account', async () => {
      const a = await customerLogin(app, newPhone());
      const code = (await api('get', '/me/referral', a.token)).body.data.code as string;
      const phone = newPhone();
      const sms = app.get(SimulatorSms);
      await request(srv()).post('/api/v1/customer/auth/otp/request').send({ phone }).expect(200);
      const otp = /^(\d{6})/.exec(sms.outbox.at(-1)!.text)![1]!;
      await request(srv())
        .post('/api/v1/customer/auth/otp/verify')
        .send({ phone, code: otp, name: 'New Person', referralCode: code })
        .expect(200);
      expect((await api('get', '/me/referral', a.token)).body.data.stats.signedUp).toBe(1);
      await request(srv())
        .post('/api/v1/customer/auth/otp/request')
        .send({ phone: newPhone() })
        .expect(200);
      const bad = await request(srv())
        .post('/api/v1/customer/auth/otp/verify')
        .send({ phone, code: '000000', referralCode: 'nope' });
      expect(bad.status).toBe(400); // malformed codes are rejected by validation, never silently accepted
    });
  });
});
