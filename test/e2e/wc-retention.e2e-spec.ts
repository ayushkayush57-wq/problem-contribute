import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { SimulatorSms } from '../../src/integrations/simulators';
import { FraudService } from '../../src/modules/fraud/fraud.service';
import { PartnerRoutingService } from '../../src/modules/leads/partner-routing.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { RemindersService } from '../../src/modules/locker/reminders.service';
import { addDays, istDate, sendInstant } from '../../src/modules/locker/reminder.rules';
import { Fixtures } from './fixtures';
import {
  bootApp,
  consentsAll,
  customerLogin,
  newPhone,
  resetData,
  seedConsent,
  setSetting,
} from './helpers';

process.env.THROTTLE_CX_PER_MINUTE = '100000';
process.env.DB_STATEMENT_TIMEOUT_MS = '60000';
jest.setTimeout(600_000);

describe('wave 2 C: policy locker, loans, reminders, advisor workbench, fraud (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  const api = (
    m: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token?: string,
    body?: object,
  ) => f.api(m, path, token, body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
  }, 600_000);
  beforeEach(async () => {
    await resetData(prisma);
    await seedConsent(app);
    await app.get(NotificationsService).ensureDefaults();
    app.get(SimulatorSms).outbox.length = 0;
  }, 600_000);
  afterAll(async () => {
    await app.close();
  });

  const today = () => istDate(new Date());
  /** 10:00 IST today: after the 09:00 send moment, inside the generation window. */
  const nowAt = () => new Date(sendInstant(today()).getTime() + 3_600_000);

  async function customer() {
    const phone = newPhone();
    const c = await customerLogin(app, phone);
    const row = await prisma.customer.findFirstOrThrow({
      where: { publicId: c.customer.publicId },
    });
    return { ...c, phone, row, userId: row.userId };
  }
  const policyBody = (over: Record<string, unknown> = {}) => ({
    insurerName: 'Sample Insurer',
    type: 'HEALTH',
    policyNumber: 'POL-1234-5678',
    startDate: addDays(today(), -300),
    endDate: addDays(today(), 7),
    ...over,
  });

  // ───────────────────────── locker ─────────────────────────
  describe('policy locker and loan tracker', () => {
    it('creates, reads, edits, deletes; encrypts the number; labels manual entries; hides others', async () => {
      const c = await customer();
      const created = await api(
        'post',
        '/me/policies',
        c.token,
        policyBody({ premiumMinor: '1250000' }),
      ).expect(201);
      const p = created.body.data;
      expect(p.source).toBe('MANUAL');
      expect(p.sourceLabel).toBe('Added by you');
      expect(p.policyNumberMasked).toBe('****5678');
      expect(p.policyNumber).toBe('POL12345678');
      expect(p.premiumMinor).toBe('1250000');
      expect(p.claimGuide.steps.length).toBeGreaterThan(2);
      expect(p.insurerContact).toBeNull(); // no invented contact data

      const stored = await prisma.customerPolicy.findFirstOrThrow({ where: { publicId: p.id } });
      expect(stored.policyNumberEncrypted).not.toContain('POL12345678');
      expect(stored.policyNumberHash).toMatch(/^[0-9a-f]{64}$/);

      const list = await api('get', '/me/policies', c.token).expect(200);
      expect(list.body.data).toHaveLength(1);
      expect(list.body.data[0].policyNumber).toBeUndefined(); // list never carries the full number

      await api('post', '/me/policies', c.token, policyBody()).expect(409);
      await api(
        'post',
        '/me/policies',
        c.token,
        policyBody({ policyNumber: 'DATE-0001', endDate: addDays(today(), -400) }),
      ).expect(400);
      await api(
        'post',
        '/me/policies',
        c.token,
        policyBody({ policyNumber: 'x', type: 'BOGUS' }),
      ).expect(400);
      await api('post', '/me/policies', c.token, {
        ...policyBody({ policyNumber: 'ABCD-1111' }),
        sneaky: 1,
      }).expect(400);

      const other = await customer();
      await api('get', `/me/policies/${p.id}`, other.token).expect(404);
      await api('patch', `/me/policies/${p.id}`, other.token, { status: 'LAPSED' }).expect(404);
      await api('delete', `/me/policies/${p.id}`, other.token).expect(404);
      expect((await api('get', '/me/policies', other.token)).body.data).toHaveLength(0);

      const upd = await api('patch', `/me/policies/${p.id}`, c.token, {
        endDate: addDays(today(), 40),
      }).expect(200);
      expect(upd.body.data.daysToRenewal).toBe(40);
      await api('delete', `/me/policies/${p.id}`, c.token).expect(200);
      await api('get', `/me/policies/${p.id}`, c.token).expect(404);
      // re-adding the same number restores it instead of failing on the unique key
      await api('post', '/me/policies', c.token, policyBody()).expect(201);
    });

    it('platform-sourced policy needs a real POLICY_ISSUED application of the customer; contact comes from partner data', async () => {
      const c = await customer();
      const w = await f.world();
      await prisma.partner.update({
        where: { id: w.partner.id },
        data: {
          type: 'INSURER',
          displayName: 'Care Insurer',
          customerCarePhone: '1800-111-222',
          customerCareUrl: 'https://care.example.test',
        },
      });
      const ref = (
        await api('post', '/leads', undefined, {
          productSlug: w.product.slug,
          name: 'Asha Verma',
          phone: c.phone,
          consents: consentsAll(),
        }).expect(202)
      ).body.data.reference as string;
      const lead = await prisma.lead.update({
        where: { publicId: ref },
        data: { customerId: c.row.id, status: 'POLICY_ISSUED' },
      });
      const application = await prisma.application.create({
        data: {
          publicId: 'app_wc1',
          reference: 'APPWC1',
          leadId: lead.id,
          customerId: c.row.id,
          productId: w.product.id,
          partnerId: w.partner.id,
          status: 'POLICY_ISSUED',
        },
      });
      const sug = await api('get', '/me/policies/suggestions', c.token).expect(200);
      expect(sug.body.data).toHaveLength(1);
      expect(sug.body.data[0].insurerName).toBe('Care Insurer');
      expect(sug.body.data[0].note).toMatch(/Add them yourself/);

      await api('post', '/me/policies', c.token, policyBody({ applicationId: 'app_nope' })).expect(
        404,
      );
      const other = await customer();
      await api(
        'post',
        '/me/policies',
        other.token,
        policyBody({ applicationId: application.publicId }),
      ).expect(404);

      const r = await api(
        'post',
        '/me/policies',
        c.token,
        policyBody({ applicationId: application.publicId, insurerName: 'Care Insurer' }),
      ).expect(201);
      expect(r.body.data.source).toBe('PLATFORM');
      expect(r.body.data.sourceLabel).toMatch(/details added by you/);
      expect(r.body.data.insurerContact).toMatchObject({
        phone: '1800-111-222',
        url: 'https://care.example.test',
      });
      expect((await api('get', '/me/policies/suggestions', c.token)).body.data).toHaveLength(0);
    });

    it('loan CRUD validates EMI day and money, masks the account reference, scopes to the owner', async () => {
      const c = await customer();
      const body = {
        lenderName: 'Sample Bank',
        loanType: 'PERSONAL',
        emiMinor: '1500000',
        emiDay: 5,
        accountRef: 'LN-998877',
      };
      await api('post', '/me/loans', c.token, { ...body, emiDay: 32 }).expect(400);
      await api('post', '/me/loans', c.token, { ...body, emiMinor: '0' }).expect(400);
      await api('post', '/me/loans', c.token, { ...body, emiMinor: '12.5' }).expect(400);
      const r = await api('post', '/me/loans', c.token, body).expect(201);
      expect(r.body.data.accountRefMasked).toBe('****8877');
      expect(r.body.data.sourceLabel).toBe('Added by you');
      expect(r.body.data.emiMinor).toBe('1500000');
      await api('post', '/me/loans', c.token, body).expect(409);
      const other = await customer();
      await api('get', `/me/loans/${r.body.data.id}`, other.token).expect(404);
      await api('patch', `/me/loans/${r.body.data.id}`, c.token, { emiDay: 31 }).expect(200);
      await api('delete', `/me/loans/${r.body.data.id}`, c.token).expect(200);
      expect((await api('get', '/me/loans', c.token)).body.data).toHaveLength(0);
    });

    it('is customer-only', async () => {
      const staff = await f.staff(['super_admin']);
      await api('get', '/me/policies', staff.token).expect(403);
      await api('get', '/me/loans', staff.token).expect(403);
      await api('get', '/me/policies').expect(401);
    });
  });

  // ───────────────────────── reminders ─────────────────────────
  describe('reminders', () => {
    it('generates idempotently, dispatches via the orchestrator, writes one inbox entry, never double-sends', async () => {
      const c = await customer();
      const svc = app.get(RemindersService);
      await api('post', '/me/policies', c.token, policyBody()).expect(201); // ends in 7 days -> 7-day reminder due today
      const now = nowAt();
      expect((await svc.generate(now)).created).toBe(1);
      expect((await svc.generate(now)).created).toBe(0);
      expect(await prisma.reminder.count()).toBe(1);

      const d1 = await svc.dispatch(now);
      expect(d1).toEqual({ processed: 1, sent: 1 });
      const d2 = await svc.dispatch(now);
      expect(d2.processed).toBe(0);
      const row = await prisma.reminder.findFirstOrThrow();
      expect(row.status).toBe('SENT');
      expect(row.sentAt).not.toBeNull();
      const sms = app.get(SimulatorSms).outbox;
      await f.drain();
      expect(
        app
          .get(SimulatorSms)
          .outbox.some((m) => m.text.includes('Sample Insurer') && m.text.includes('health')),
      ).toBe(true);
      expect(sms.every((m) => !m.text.includes('POL12345678'))).toBe(true); // no policy number in messages
      const inbox = await prisma.inAppNotification.findMany({
        where: { userId: c.userId, kind: 'reminder' },
      });
      expect(inbox).toHaveLength(1);
      expect(inbox[0]!.link).toBe('/account/policies');
      const log = await prisma.notificationLog.findFirstOrThrow({
        where: { templateKey: 'reminder.policy_renewal' },
      });
      const tpl = await prisma.notificationTemplate.findFirstOrThrow({
        where: { key: 'reminder.policy_renewal', channel: 'SMS' },
      });
      expect(tpl.category).toBe('TRANSACTIONAL');
      expect(log.channel).toBe('SMS');

      const mine = await api('get', '/me/reminders', c.token).expect(200);
      expect(mine.body.data[0]).toMatchObject({
        kind: 'POLICY_RENEWAL',
        status: 'SENT',
        channel: 'SMS',
      });
    });

    it('honours SMS opt-out (skipped with a reason, inbox entry still written) and customer rules', async () => {
      const c = await customer();
      const svc = app.get(RemindersService);
      await api('put', '/account/channel-preferences', c.token, {
        channel: 'SMS',
        purpose: 'TRANSACTIONAL',
        optIn: false,
      }).expect(200);
      await api('post', '/me/policies', c.token, policyBody()).expect(201);
      const now = nowAt();
      await svc.generate(now);
      await svc.dispatch(now);
      const row = await prisma.reminder.findFirstOrThrow();
      expect(row.status).toBe('SKIPPED');
      expect(row.lastError).toMatch(/opted out/);
      expect(row.lastError).toMatch(/inbox only/);
      expect(
        await prisma.inAppNotification.count({ where: { userId: c.userId, kind: 'reminder' } }),
      ).toBe(1);
      expect(
        app.get(SimulatorSms).outbox.filter((m) => /Reminder from your Fincaploan/.test(m.text)),
      ).toHaveLength(0);

      // rule: nothing for a deactivated kind; validation of lead days / channels
      await api('put', '/me/reminder-rules/BOGUS', c.token, { active: false }).expect(404);
      await api('put', '/me/reminder-rules/POLICY_RENEWAL', c.token, { leadDays: [] }).expect(400);
      await api('put', '/me/reminder-rules/POLICY_RENEWAL', c.token, {
        channels: ['CARRIER_PIGEON'],
      }).expect(400);
      const rules = await api('put', '/me/reminder-rules/POLICY_RENEWAL', c.token, {
        active: false,
      }).expect(200);
      expect(
        rules.body.data.find((r: { kind: string }) => r.kind === 'POLICY_RENEWAL').active,
      ).toBe(false);
      await prisma.reminder.deleteMany();
      expect((await svc.generate(now)).created).toBe(0);
    });

    it('EMI reminders follow the customer rule (lead days, channel) and clamp EMI day 31 to month end', async () => {
      const c = await customer();
      const svc = app.get(RemindersService);
      const due = addDays(today(), 5);
      const day = Number(due.slice(8, 10));
      await api('post', '/me/loans', c.token, {
        lenderName: 'Sample Bank',
        loanType: 'HOME',
        emiMinor: '2500000',
        emiDay: day,
      }).expect(201);
      await api('put', '/me/reminder-rules/EMI_DUE', c.token, {
        leadDays: [5],
        channels: ['EMAIL', 'SMS'],
      }).expect(200);
      const now = nowAt();
      const r = await svc.generate(now);
      expect(r.created).toBe(2);
      const rows = await prisma.reminder.findMany({ orderBy: { channel: 'asc' } });
      expect(rows.map((x) => x.channel).sort()).toEqual(['EMAIL', 'SMS']);
      expect(
        rows.every((x) => x.dedupeKey.startsWith(`EMI_DUE:${rows[0]!.loanId}:${due}:5:`)),
      ).toBe(true);
      await svc.dispatch(now);
      await f.drain();
      expect(
        await prisma.inAppNotification.count({ where: { userId: c.userId, kind: 'reminder' } }),
      ).toBe(1); // one inbox entry for two channels
      expect(app.get(SimulatorSms).outbox.some((m) => m.text.includes('Sample Bank'))).toBe(true);
      // email skipped (no email on file) but SMS delivered
      const email = await prisma.reminder.findFirstOrThrow({ where: { channel: 'EMAIL' } });
      expect(email.status).toBe('SKIPPED');
      expect(email.lastError).toMatch(/no email/);
    });

    it('vault document expiry reminder', async () => {
      const c = await customer();
      await prisma.customerVaultDocument.create({
        data: {
          publicId: 'vdoc_wc1',
          customerId: c.row.id,
          kind: 'PAN',
          label: 'PAN card',
          storageRefEncrypted: 'x',
          mime: 'application/pdf',
          sizeBytes: 10,
          sha256: 'a'.repeat(64),
          status: 'ACTIVE',
          expiresAt: new Date(`${addDays(today(), 7)}T06:00:00Z`),
        },
      });
      const now = nowAt();
      const svc = app.get(RemindersService);
      expect((await svc.generate(now)).created).toBe(1);
      expect((await svc.dispatch(now)).sent).toBe(1);
      const row = await prisma.reminder.findFirstOrThrow();
      expect(row.kind).toBe('DOC_EXPIRY');
      expect(row.vaultDocumentId).not.toBeNull();
    });

    it('per-item mute stops generation and cancels pending rows; unmute restores; other items unaffected', async () => {
      const c = await customer();
      const svc = app.get(RemindersService);
      const a = (await api('post', '/me/policies', c.token, policyBody()).expect(201)).body.data;
      await api(
        'post',
        '/me/policies',
        c.token,
        policyBody({ policyNumber: 'POL-2222-3333', insurerName: 'Other Insurer' }),
      ).expect(201);
      const now = nowAt();
      expect((await svc.generate(now)).created).toBe(2);
      await api('post', '/me/reminders/mute', c.token, {
        subjectType: 'policy',
        subjectId: a.id,
        muted: true,
      }).expect(200);
      expect((await api('get', `/me/policies/${a.id}`, c.token)).body.data.remindersMuted).toBe(
        true,
      );
      const sent = await svc.dispatch(now);
      expect(sent.sent).toBe(1); // only the un-muted policy
      await prisma.reminder.deleteMany({ where: { NOT: { dedupeKey: { startsWith: 'MUTE:' } } } });
      expect((await svc.generate(now)).created).toBe(1);
      await api('post', '/me/reminders/mute', c.token, {
        subjectType: 'policy',
        subjectId: a.id,
        muted: false,
      }).expect(200);
      expect((await svc.generate(now)).created).toBe(1);
      expect(
        await prisma.reminder.count({ where: { NOT: { dedupeKey: { startsWith: 'MUTE:' } } } }),
      ).toBe(2);
      const other = await customer();
      await api('post', '/me/reminders/mute', other.token, {
        subjectType: 'policy',
        subjectId: a.id,
        muted: true,
      }).expect(404);
    });

    it('stale rows are cancelled when the subject date changes after generation', async () => {
      const c = await customer();
      const svc = app.get(RemindersService);
      const p = (await api('post', '/me/policies', c.token, policyBody()).expect(201)).body.data;
      const now = nowAt();
      await svc.generate(now);
      // simulate an edit that bypassed the tidy-up (direct DB change)
      await prisma.customerPolicy.updateMany({
        where: { publicId: p.id },
        data: { endDate: new Date(`${addDays(today(), 90)}T00:00:00Z`) },
      });
      await svc.dispatch(now);
      const row = await prisma.reminder.findFirstOrThrow();
      expect(row.status).toBe('CANCELLED');
      expect(
        app.get(SimulatorSms).outbox.filter((m) => /Reminder from your Fincaploan/.test(m.text)),
      ).toHaveLength(0);
    });

    it('classification: plain reminders are transactional and ignore quiet hours; renewal OFFER is marketing, needs setting + consent, and is held in quiet hours', async () => {
      const c = await customer();
      const svc = app.get(RemindersService);
      await api(
        'post',
        '/me/policies',
        c.token,
        policyBody({ endDate: addDays(today(), 30) }),
      ).expect(201);
      const now = nowAt();
      const istHour =
        (new Date().getUTCHours() + 5 + (new Date().getUTCMinutes() + 30 >= 60 ? 1 : 0)) % 24;
      await setSetting(prisma, 'comms.quiet_hours', {
        enabled: true,
        startHour: istHour,
        endHour: (istHour + 2) % 24,
      });

      // setting off (default): only the transactional 30-day reminder
      expect((await svc.generate(now)).created).toBe(1);
      await prisma.reminder.deleteMany();
      // setting on but no marketing consent: still no offer
      await setSetting(prisma, 'reminders.renewal_offer_enabled', true);
      expect((await svc.generate(now)).created).toBe(1);
      await prisma.reminder.deleteMany();
      // setting on + consent: reminder + offer
      await prisma.customer.update({ where: { id: c.row.id }, data: { marketingOptIn: true } });
      expect((await svc.generate(now)).created).toBe(2);
      await svc.dispatch(now);
      const keys = (await prisma.reminder.findMany()).map((r) => r.dedupeKey);
      expect(keys.filter((k) => k.endsWith(':OFFER'))).toHaveLength(1);
      const tx = await prisma.notificationLog.findFirstOrThrow({
        where: { templateKey: 'reminder.policy_renewal' },
      });
      const mk = await prisma.notificationLog.findFirstOrThrow({
        where: { templateKey: 'reminder.policy_renewal_offer' },
      });
      const txJob = await prisma.job.findFirstOrThrow({
        where: { queue: 'notification.send', payload: { path: ['logId'], equals: tx.id } },
      });
      const mkJob = await prisma.job.findFirstOrThrow({
        where: { queue: 'notification.send', payload: { path: ['logId'], equals: mk.id } },
      });
      expect(txJob.runAt.getTime()).toBeLessThanOrEqual(Date.now() + 5_000); // not held
      expect(mkJob.runAt.getTime()).toBeGreaterThan(Date.now() + 30 * 60_000); // held to the end of quiet hours
      const cat = async (key: string) =>
        (await prisma.notificationTemplate.findFirstOrThrow({ where: { key, channel: 'SMS' } }))
          .category;
      expect(await cat('reminder.policy_renewal')).toBe('TRANSACTIONAL');
      expect(await cat('reminder.policy_renewal_offer')).toBe('MARKETING');
      // the offer never writes an inbox entry; the plain reminder does
      expect(
        await prisma.inAppNotification.count({ where: { userId: c.userId, kind: 'reminder' } }),
      ).toBe(1);

      // consent withdrawn before send: an already-created offer is skipped, not sent
      await prisma.reminder.deleteMany();
      await svc.generate(now);
      await prisma.customer.update({ where: { id: c.row.id }, data: { marketingOptIn: false } });
      await svc.dispatch(now);
      const offer = await prisma.reminder.findFirstOrThrow({
        where: { dedupeKey: { endsWith: ':OFFER' } },
      });
      expect(offer.status).toBe('SKIPPED');
      expect(offer.lastError).toMatch(/no marketing consent/);
    });
  });

  // ───────────────────────── advisor ─────────────────────────
  describe('advisor workbench', () => {
    async function lead(over: Record<string, unknown> = {}) {
      const w = await f.world();
      const phone = (over.phone as string) ?? newPhone();
      const ref = (
        await api('post', '/leads', undefined, {
          productSlug: w.product.slug,
          name: 'Asha Verma',
          phone,
          city: 'Pune',
          consents: consentsAll(),
          ...over,
        }).expect(202)
      ).body.data.reference as string;
      return { w, phone, row: await prisma.lead.findUniqueOrThrow({ where: { publicId: ref } }) };
    }

    it('requires advisor:work; unified queue, redacted call notes, dispositions, next actions, timeline', async () => {
      const { row, phone } = await lead();
      const noPerm = await f.staff(['security_admin']);
      await api('get', '/admin/advisor/queue', noPerm.token).expect(403);

      const agent = await f.staff(['sales_agent']);
      const q0 = (await api('get', '/admin/advisor/queue', agent.token).expect(200)).body;
      const nl = q0.data.find((i: { kind: string }) => i.kind === 'NEW_LEAD');
      expect(nl.leadId).toBe(row.id);
      expect(nl.phone).toMatch(/^\*+\d{4}$/);
      expect(JSON.stringify(q0)).not.toContain(phone); // masked in the queue
      expect(q0.meta.counts.newLeads).toBe(1);

      // a callback for the same number appears in the queue linked to that lead
      const cb = await prisma.callbackRequest.create({
        data: {
          publicId: 'cbk_wc1',
          phoneEncrypted: 'x',
          phoneHash: row.phoneHash,
          phoneLast4: row.phoneLast4,
          topic: 'LOAN_ENQUIRY',
          status: 'QUEUED',
        },
      });
      const q1 = (await api('get', '/admin/advisor/queue', agent.token).expect(200)).body.data;
      const cbItem = q1.find((i: { kind: string }) => i.kind === 'CALLBACK');
      expect(cbItem.callbackId).toBe(cb.publicId);
      expect(cbItem.leadId).toBe(row.id);

      const next = new Date(Date.now() + 2 * 3_600_000).toISOString();
      const call = await api('post', `/admin/advisor/leads/${row.id}/calls`, agent.token, {
        outcome: 'CALL_BACK_LATER',
        body: 'Wants a call. PAN ABCDE1234F, otp is 482913, card 4111 1111 1111 1111',
        nextAction: 'Call back with options',
        nextActionAt: next,
        durationSec: 90,
      }).expect(201);
      expect(call.body.data.redacted).toBe(true);
      expect(call.body.data.status).toBe('FOLLOW_UP_REQUIRED');
      const note = await prisma.advisorCallNote.findFirstOrThrow({ where: { leadId: row.id } });
      expect(note.body).not.toMatch(/ABCDE1234F|482913|4111/);
      expect(note.body).toContain('[removed]');
      expect(note.staffUserId).toBe(agent.id);
      const claimed = await prisma.lead.findUniqueOrThrow({ where: { id: row.id } });
      expect(claimed.assignedUserId).toBe(agent.id); // claimed from the pool
      expect(claimed.firstContactAt).not.toBeNull();

      const q2 = (
        await api('get', '/admin/advisor/queue?kind=NEXT_ACTION', agent.token).expect(200)
      ).body;
      expect(q2.data).toHaveLength(1);
      expect(q2.data[0].title).toBe('Call back with options');
      expect(q2.data[0].sla).toBe('ON_TRACK');

      // one-click disposition that also closes the linked callback
      const d = await api('post', `/admin/advisor/leads/${row.id}/calls`, agent.token, {
        outcome: 'CONNECTED_INTERESTED',
        callbackId: cb.publicId,
      }).expect(201);
      expect(d.body.data.status).toBe('INTERESTED');
      expect(d.body.data.callback).toBe('CLOSED');
      expect(
        (await prisma.callbackRequest.findUniqueOrThrow({ where: { id: cb.id } })).status,
      ).toBe('DONE');

      const ws = (await api('get', `/admin/advisor/leads/${row.id}`, agent.token).expect(200)).body
        .data;
      expect(ws.lead.status).toBe('INTERESTED');
      expect(ws.lead.phone).toMatch(/^\*+\d{4}$/);
      expect(ws.canRevealContact).toBe(true);
      expect(ws.timeline.some((t: { type: string }) => t.type === 'CALL_NOTE')).toBe(true);
      expect(ws.timeline.some((t: { type: string }) => t.type === 'STATUS_CHANGE')).toBe(true);
      expect(JSON.stringify(ws)).not.toContain(phone);

      // phone reveal reuses the existing audited endpoint
      const rev = await api('post', `/admin/leads/${row.id}/reveal-contact`, agent.token).expect(
        200,
      );
      expect(rev.body.data.phone).toBe(phone);
      expect(
        await prisma.auditLog.count({
          where: { action: 'pii.contact_revealed', entityId: row.id },
        }),
      ).toBe(1);

      // completing the next action
      await api(
        'post',
        `/admin/advisor/next-actions/${q2.data[0].nextActionId}/status`,
        agent.token,
        { status: 'DONE' },
      ).expect(200);
      await api(
        'post',
        `/admin/advisor/next-actions/${q2.data[0].nextActionId}/status`,
        agent.token,
        { status: 'DONE' },
      ).expect(409);
      expect(
        (await api('get', '/admin/advisor/queue?kind=NEXT_ACTION', agent.token)).body.data,
      ).toHaveLength(0);
    });

    it('validation, scope (another agent’s lead is 404), and do-not-contact', async () => {
      const mine = await lead();
      const agentA = await f.staff(['sales_agent']);
      const agentB = await f.staff(['sales_agent']);
      await api('post', `/admin/advisor/leads/${mine.row.id}/calls`, agentA.token, {
        outcome: 'NO_ANSWER',
      }).expect(201);
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: mine.row.id } })).status).toBe(
        'CONTACT_ATTEMPTED',
      );
      await api('get', `/admin/advisor/leads/${mine.row.id}`, agentB.token).expect(404);
      await api('post', `/admin/advisor/leads/${mine.row.id}/calls`, agentB.token, {
        outcome: 'NO_ANSWER',
      }).expect(404);
      await api('post', `/admin/advisor/leads/${mine.row.id}/calls`, agentA.token, {
        outcome: 'NOT_A_CODE',
      }).expect(400);
      await api('post', `/admin/advisor/leads/${mine.row.id}/calls`, agentA.token, {
        outcome: 'NO_ANSWER',
        nextAction: 'x',
        nextActionAt: '2020-01-01T00:00:00Z',
      }).expect(400);
      await api('post', `/admin/advisor/leads/${mine.row.id}/calls`, agentA.token, {
        outcome: 'NO_ANSWER',
        extra: 1,
      }).expect(400);

      const c = await customer();
      await prisma.lead.update({ where: { id: mine.row.id }, data: { customerId: c.row.id } });
      await prisma.customer.update({ where: { id: c.row.id }, data: { marketingOptIn: true } });
      const dnc = await api('post', `/admin/advisor/leads/${mine.row.id}/calls`, agentA.token, {
        outcome: 'DO_NOT_CONTACT',
        nextAction: 'ignored',
        nextActionAt: new Date(Date.now() + 3_600_000).toISOString(),
      }).expect(201);
      expect(dnc.body.data.status).toBe('LOST');
      expect(dnc.body.data.nextActionId).toBeNull();
      expect(
        (await prisma.customer.findUniqueOrThrow({ where: { id: c.row.id } })).marketingOptIn,
      ).toBe(false);
      expect(await prisma.auditLog.count({ where: { action: 'advisor.do_not_contact' } })).toBe(1);
    });
  });

  // ───────────────────────── fraud ─────────────────────────
  describe('fraud and duplicate detection', () => {
    async function mk(
      w: Awaited<ReturnType<Fixtures['world']>>,
      over: Record<string, unknown> = {},
    ) {
      const res = await api('post', '/leads', undefined, {
        productSlug: w.product.slug,
        name: 'Asha Verma',
        phone: newPhone(),
        consents: consentsAll(),
        ...over,
      })
        .set('User-Agent', 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0.0.0')
        .expect(202);
      return prisma.lead.findUniqueOrThrow({ where: { publicId: res.body.data.reference } });
    }

    it('writes fingerprints, PII-free signals and a duplicate group; flag only; review queue works', async () => {
      const w = await f.world();
      await setSetting(prisma, 'fraud.ip_velocity_per_hour', 2);
      const phone = newPhone();
      const a = await mk(w, { phone, name: 'Asha Verma', email: 'asha@example.test' });
      const b = await mk(w, { phone, name: 'Zoltan Quimby', email: 'trash@mailinator.com' });
      const c3 = await mk(w); // third lead from the same /24 in an hour
      expect(
        (await prisma.leadRiskSignal.findMany({ where: { leadId: c3.id } })).map((x) => x.kind),
      ).toContain('IP_VELOCITY');

      const fps = await prisma.leadFingerprint.findMany({ where: { leadId: b.id } });
      expect(fps.map((x) => x.kind).sort()).toEqual(['DEVICE', 'EMAIL', 'IP', 'PHONE'].sort());
      expect(fps.every((x) => /^[0-9a-f]{64}$/.test(x.hash))).toBe(true);
      expect(fps.find((x) => x.kind === 'PHONE')!.hash).toBe(b.phoneHash);

      const sig = await prisma.leadRiskSignal.findMany({ where: { leadId: b.id } });
      const kinds = sig.map((s) => s.kind);
      expect(kinds).toEqual(
        expect.arrayContaining(['DUPLICATE_PHONE', 'DISPOSABLE_EMAIL', 'NAME_MISMATCH']),
      );
      const blob = JSON.stringify(sig.map((s) => s.detail));
      expect(blob).not.toContain(phone);
      expect(blob).not.toContain('mailinator');
      expect(blob).not.toContain('Zoltan');
      expect(sig.every((s) => s.score >= 30 && s.score <= 100 && s.reviewStatus === 'NEW')).toBe(
        true,
      );

      // flag only: the lead is untouched (the same-phone repeat is the pre-existing DUPLICATE status, not ours)
      const group = await prisma.duplicateGroup.findFirstOrThrow({
        where: { keyKind: 'PHONE', keyHash: b.phoneHash },
        include: { members: true },
      });
      expect(group.leadCount).toBe(2);
      expect(group.members.map((m) => m.leadId).sort()).toEqual([a.id, b.id].sort());

      const noPerm = await f.staff(['sales_agent']);
      await api('get', '/admin/fraud/signals', noPerm.token).expect(403);
      const rev = await f.staff(['compliance_officer']);
      const list = await api('get', '/admin/fraud/signals?minScore=30', rev.token).expect(200);
      expect(list.body.meta.total).toBeGreaterThan(2);
      expect(list.body.data[0].score).toBeGreaterThanOrEqual(list.body.data[1].score);
      expect(JSON.stringify(list.body)).not.toContain(phone); // phone is masked
      const summary = (await api('get', '/admin/fraud/summary', rev.token).expect(200)).body.data;
      expect(summary.openSignals).toBeGreaterThan(2);
      expect(summary.partnerSharingBlocked).toBe(false);

      const one = list.body.data.find((s: { kind: string }) => s.kind === 'DISPOSABLE_EMAIL');
      await api('post', `/admin/fraud/signals/${one.id}/review`, rev.token, {
        decision: 'FALSE_POSITIVE',
        note: 'known test inbox',
      }).expect(200);
      await api('post', `/admin/fraud/signals/${one.id}/review`, rev.token, {
        decision: 'CONFIRMED_FRAUD',
      }).expect(409);
      await api('post', `/admin/fraud/signals/${one.id}/review`, rev.token, {
        decision: 'MAYBE',
      }).expect(400);
      expect(await prisma.auditLog.count({ where: { action: 'fraud.signal_reviewed' } })).toBe(1);
      const lr = (await api('get', `/admin/fraud/leads/${b.id}`, rev.token).expect(200)).body.data;
      expect(lr.groups.map((g: { keyKind: string }) => g.keyKind).sort()).toEqual([
        'DEVICE',
        'PHONE',
      ]); // 3 leads from one device and IP prefix
      expect(lr.score).toBeGreaterThanOrEqual(50);

      // group view + resolve (link only, nothing else changes)
      const groups = (await api('get', '/admin/fraud/groups', rev.token).expect(200)).body;
      expect(groups.meta.total).toBeGreaterThanOrEqual(1);
      const gd = (await api('get', `/admin/fraud/groups/${group.id}`, rev.token).expect(200)).body
        .data;
      expect(gd.members).toHaveLength(2);
      await api('post', `/admin/fraud/groups/${group.id}/resolve`, rev.token, {
        status: 'CONFIRMED',
        primaryLeadId: '00000000-0000-4000-8000-000000000000',
      }).expect(409);
      await api('post', `/admin/fraud/groups/${group.id}/resolve`, rev.token, {
        status: 'CONFIRMED',
        primaryLeadId: a.id,
      }).expect(200);
      await api('post', `/admin/fraud/groups/${group.id}/resolve`, rev.token, {
        status: 'DISMISSED',
      }).expect(409);
      const after = await prisma.lead.findUniqueOrThrow({ where: { id: b.id } });
      expect(after.duplicateOfId).toBe(a.id);
      expect(after.status).toBe(b.status); // status never changed by review
    });

    it('does not block partner sharing unless the setting says so', async () => {
      const w = await f.world();
      await setSetting(prisma, 'fraud.ip_velocity_per_hour', 2);
      const phone = newPhone();
      await mk(w, { phone });
      const l = await mk(w, { phone, name: 'Zoltan Quimby', email: 'x@mailinator.com' });
      const routing = app.get(PartnerRoutingService);
      const before = await routing.evaluate(l.id);
      expect(before.length).toBeGreaterThan(0);
      expect(before.every((v) => !v.reasons.includes('lead is held for risk review'))).toBe(true);

      await setSetting(prisma, 'fraud.block_partner_sharing', { enabled: true, minScore: 50 });
      const held = await routing.evaluate(l.id);
      expect(
        held.every((v) => !v.eligible && v.reasons.includes('lead is held for risk review')),
      ).toBe(true);

      // a human marks every signal a false positive -> released
      await prisma.leadRiskSignal.updateMany({
        where: { leadId: l.id },
        data: { reviewStatus: 'FALSE_POSITIVE' },
      });
      const released = await routing.evaluate(l.id);
      expect(released.every((v) => !v.reasons.includes('lead is held for risk review'))).toBe(true);
    });

    it('never breaks lead creation if assessment fails', async () => {
      const w = await f.world();
      const fraud = app.get(FraudService);
      const spy = jest
        .spyOn(fraud as unknown as { doAssess: () => Promise<unknown> }, 'doAssess')
        .mockRejectedValue(new Error('boom'));
      const l = await mk(w);
      expect(l.status).toBe('CONSENT_VERIFIED');
      spy.mockRestore();
    });
  });
});
