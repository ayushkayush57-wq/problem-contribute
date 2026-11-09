import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createCipheriv, randomBytes } from 'node:crypto';
import request from 'supertest';
import { CryptoService } from '../../src/common/crypto/crypto.service';
import { validateEnv } from '../../src/config/env';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { CacheThrottlerStorage } from '../../src/infrastructure/cache/cache.service';
import { RedisCache } from '../../src/infrastructure/cache/redis.cache';
import { EMAIL_PROVIDERS } from '../../src/integrations/ports';
import { SimulatorEmail } from '../../src/integrations/simulators';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/setup';
import { ENCRYPTED_COLUMNS, rotateAll, verifyClean } from '../../scripts/rotate-keys';
import {
  auth,
  bootApp,
  login,
  makeStaff,
  newPhone,
  PASSWORD,
  resetData,
  setSetting,
  totp,
} from './helpers';
import { Fixtures } from './fixtures';

const REDIS_URL = process.env.REDIS_TEST_URL ?? 'redis://localhost:6390';

/** Thin wrapper so these tests exercise the production limiter (CacheThrottlerStorage over RedisCache). */
class RedisThrottlerStorage {
  private readonly cache: RedisCache;
  private readonly storage: CacheThrottlerStorage;
  constructor(url: string, prefix: string) {
    this.cache = RedisCache.connect(url, prefix);
    this.storage = new CacheThrottlerStorage(this.cache);
  }
  increment(...a: Parameters<CacheThrottlerStorage['increment']>) {
    return this.storage.increment(...a);
  }
  get degradedCount() {
    return this.cache.degradedCount;
  }
  onModuleDestroy() {
    return this.cache.close();
  }
}

describe('account recovery, key rotation, retention, shared rate limits (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  let emails: SimulatorEmail[];
  const srv = () => app.getHttpServer();
  const api = (m: 'get' | 'post' | 'put', path: string, token?: string, body?: object) =>
    f.api(m, path, token, body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
    emails = app.get<SimulatorEmail[]>(EMAIL_PROVIDERS);
  });
  beforeEach(async () => {
    await resetData(prisma);
    emails.forEach((e) => {
      e.mode = 'ok';
      e.outbox.length = 0;
    });
    const { NotificationsService } =
      await import('../../src/modules/notifications/notifications.service');
    await app.get(NotificationsService).ensureDefaults();
  });
  afterAll(async () => {
    await app.close();
  });

  const tokenFromEmail = () => {
    const mail = emails[0]!.outbox.at(-1);
    const m = mail && /token=([A-Za-z0-9_-]+)/.exec(mail.text);
    return m?.[1];
  };

  // ───────────────────────── password reset ─────────────────────────
  describe('password reset', () => {
    const NEW = 'Fresh-Passw0rd-Value';
    const reset = (email: string) =>
      request(srv()).post('/api/v1/auth/password-reset/request').send({ email });
    const confirm = (token: string, newPassword = NEW) =>
      request(srv()).post('/api/v1/auth/password-reset/confirm').send({ token, newPassword });

    it('does not reveal whether an account exists; emails a one-time link; stores only a hash', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      const known = await reset(u.email).expect(202);
      const unknown = await reset('ghost@example.test').expect(202);
      expect(known.body).toEqual(unknown.body);
      await f.drain();
      expect(emails[0]!.outbox).toHaveLength(1); // nothing sent for the unknown address
      expect(emails[0]!.outbox[0]!.to).toBe(u.email);
      const token = tokenFromEmail()!;
      expect(token).toHaveLength(43);
      const row = await prisma.passwordResetToken.findFirstOrThrow();
      expect(JSON.stringify(row)).not.toContain(token);
      // the link must not survive in the delivery log
      const log = await prisma.notificationLog.findFirstOrThrow({
        where: { templateKey: 'auth.password_reset' },
      });
      expect(app.get(CryptoService).decrypt(log.varsEncrypted)).toBe('{}');
    });

    it('resets the password once, signs out every session, clears lockout, and keeps MFA mandatory', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      const s1 = await login(app, u.email);
      await prisma.user.update({
        where: { id: u.id },
        data: { failedAttempts: 3, lockedUntil: new Date(Date.now() + 600_000) },
      });
      await reset(u.email).expect(202);
      await f.drain();
      const token = tokenFromEmail()!;
      await confirm(token, 'weak').expect(400);
      await confirm(token).expect(204);
      await confirm(token).expect(400); // single use
      await request(srv()).get('/api/v1/admin/users').set(auth(s1.accessToken)).expect(401); // old session dead
      await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: u.email, password: PASSWORD })
        .expect(401);
      const l = await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: u.email, password: NEW })
        .expect(200);
      expect(l.body.mfa).toBe('VERIFY'); // password reset is not an MFA bypass
      expect(l.body.accessToken).toBeUndefined();
      const v = await request(srv())
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: l.body.mfaToken, code: totp(s1.secret, 30) })
        .expect(200);
      expect(v.body.accessToken).toBeDefined();
      await f.drain();
      expect(emails[0]!.outbox.some((m) => /password was just changed/.test(m.text))).toBe(true);
      expect(await prisma.auditLog.count({ where: { action: 'auth.password_reset' } })).toBe(1);
    });

    it('rejects expired, tampered and unknown tokens identically; concurrent use has one winner', async () => {
      const u = await makeStaff(prisma, ['sales_agent']);
      await reset(u.email).expect(202);
      await f.drain();
      const token = tokenFromEmail()!;
      const a = await confirm('x'.repeat(43)).expect(400);
      const b = await confirm(token.slice(0, -2) + 'AA').expect(400);
      expect(a.body.detail).toEqual(b.body.detail);
      await prisma.passwordResetToken.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await confirm(token).expect(400);
      await prisma.passwordResetToken.updateMany({
        data: { expiresAt: new Date(Date.now() + 600_000) },
      });
      const res = await Promise.all(
        [1, 2, 3, 4].map(() =>
          confirm(token, `Race-Winner-${Math.random().toString(36).slice(2, 8)}A1`),
        ),
      );
      expect(res.filter((r) => r.status === 204)).toHaveLength(1);
    });

    it('limits requests per account, works for publishers, ignores disabled accounts and customers', async () => {
      const u = await makeStaff(prisma, ['sales_agent']);
      for (let i = 0; i < 5; i++) await reset(u.email).expect(202);
      expect(await prisma.passwordResetToken.count()).toBe(3);
      const pub = await f.publisher();
      await reset(pub.email).expect(202);
      await f.drain();
      expect(emails[0]!.outbox.at(-1)!.to).toBe(pub.email);
      await prisma.passwordResetToken.deleteMany();
      await prisma.user.update({ where: { id: u.id }, data: { status: 'DISABLED' } });
      await reset(u.email).expect(202);
      expect(await prisma.passwordResetToken.count()).toBe(0);
      await reset('not-an-email').expect(400);
    });
  });

  describe('MFA reset (staff recovery)', () => {
    it('needs the permission and fresh MFA, cannot be self-service or aimed at someone more privileged, and forces re-enrolment', async () => {
      const sec = await makeStaff(prisma, ['security_admin']);
      const lowUser = await makeStaff(prisma, ['sales_agent']);
      const high = await makeStaff(prisma, ['super_admin']);
      const secS = await login(app, sec.email);
      const lowS = await login(app, lowUser.email);
      await api('post', `/admin/users/${sec.id}/reset-mfa`, secS.accessToken).expect(403); // self
      await api('post', `/admin/users/${high.id}/reset-mfa`, secS.accessToken).expect(403); // more privileged
      await api('post', `/admin/users/${lowUser.id}/reset-mfa`, lowS.accessToken).expect(403); // no permission
      await api('post', `/admin/users/${lowUser.id}/reset-mfa`, secS.accessToken).expect(200);
      await request(srv()).get('/api/v1/admin/leads').set(auth(lowS.accessToken)).expect(401); // sessions revoked
      const l = await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: lowUser.email, password: PASSWORD })
        .expect(200);
      expect(l.body.mfa).toBe('ENROLL');
      expect(await prisma.auditLog.count({ where: { action: 'user.mfa_reset' } })).toBe(1);
      await f.drain();
      expect(
        emails[0]!.outbox.some((m) =>
          /reset your two-factor|reset.*two-factor/i.test(m.subject + m.text),
        ),
      ).toBe(true);
    });
  });

  // ───────────────────────── key rotation ─────────────────────────
  describe('encryption key rotation', () => {
    const k = (n: number) => Buffer.alloc(32, n).toString('base64');
    const cryptoWith = (over: Record<string, string>) =>
      new CryptoService(validateEnv({ ...process.env, ...over }));

    it('covers every encrypted column in the schema (guards against forgetting new ones)', async () => {
      const cols = await prisma.$queryRaw<
        { table_name: string; column_name: string }[]
      >`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name LIKE '%\_encrypted' ESCAPE '\'`;
      const listed = new Set(ENCRYPTED_COLUMNS.map((c) => `${c.table}.${c.column}`));
      // Append-only tables (DB triggers forbid UPDATE) cannot be re-encrypted in place; their old key versions stay
      // decryptable until the rows are purged by retention. Any other encrypted column must be rotatable.
      const appendOnly = new Set([
        'chat_messages.content_encrypted',
        'complaint_events.note_encrypted',
      ]);
      for (const c of cols) {
        const key = `${c.table_name}.${c.column_name}`;
        if (appendOnly.has(key)) continue;
        expect({ key, listed: listed.has(key) }).toEqual({ key, listed: true });
      }
    });

    it('re-encrypts everything under the new key, keeps data readable, is idempotent, and proves the old key is no longer needed', async () => {
      const w = await f.world();
      const cust = await (await import('./helpers')).customerLogin(app, newPhone());
      await request(srv())
        .post('/api/v1/leads')
        .send({
          productSlug: w.product.slug,
          name: 'Rotate Me',
          phone: newPhone(),
          email: 'rotate@example.test',
          city: 'Pune',
          consents: [{ purpose: 'LEAD_SUBMISSION', version: 1, granted: true }],
        })
        .expect(202);
      const pub = await f.publisher();
      await api('post', '/portal/payout-profile', pub.token, {
        method: 'BANK',
        beneficiaryName: 'R S',
        account: '123456789012',
        ifsc: 'HDFC0001234',
        password: PASSWORD,
      });
      await makeStaff(prisma, ['super_admin']).then((u) => login(app, u.email));
      const k1 = process.env.ENCRYPTION_KEY!;
      // a legacy v1 value written before key ids existed
      const legacy = (() => {
        const iv = randomBytes(12);
        const c = createCipheriv('aes-256-gcm', Buffer.from(k1, 'base64'), iv);
        const ct = Buffer.concat([c.update('9000000001', 'utf8'), c.final()]);
        return [
          'v1',
          iv.toString('base64url'),
          c.getAuthTag().toString('base64url'),
          ct.toString('base64url'),
        ].join('.');
      })();
      await prisma.customer.update({
        where: { userId: (await prisma.customer.findFirstOrThrow()).userId },
        data: { emailEncrypted: legacy },
      });
      void cust;

      const before = await prisma.lead.findFirstOrThrow();
      const next = cryptoWith({
        ENCRYPTION_KEY: k(42),
        ENCRYPTION_KEY_ID: 'k2',
        ENCRYPTION_KEYS_RETIRED: `k1:${k1}`,
      });
      expect(next.retiredKeyIds).toEqual(['k1']);
      const dry = await rotateAll(prisma, next, { dryRun: true });
      expect(dry.reduce((a, r) => a + r.needed, 0)).toBeGreaterThan(5);
      expect(dry.reduce((a, r) => a + r.rotated, 0)).toBe(0);
      expect(await verifyClean(prisma, next)).toBeGreaterThan(0);

      const run = await rotateAll(prisma, next, { dryRun: false });
      expect(run.reduce((a, r) => a + r.failed, 0)).toBe(0);
      expect(run.reduce((a, r) => a + r.rotated, 0)).toBe(dry.reduce((a, r) => a + r.needed, 0));
      expect(await verifyClean(prisma, next)).toBe(0);
      const again = await rotateAll(prisma, next, { dryRun: false });
      expect(again.reduce((a, r) => a + r.rotated + r.needed, 0)).toBe(0); // idempotent

      // the retired key is no longer required for anything
      const onlyNew = cryptoWith({
        ENCRYPTION_KEY: k(42),
        ENCRYPTION_KEY_ID: 'k2',
        ENCRYPTION_KEYS_RETIRED: '',
      });
      const lead = await prisma.lead.findFirstOrThrow();
      expect(lead.phoneEncrypted).toMatch(/^v2\.k2\./);
      expect(lead.phoneEncrypted).not.toBe(before.phoneEncrypted);
      expect(onlyNew.decrypt(lead.phoneEncrypted)).toMatch(/^\d{10}$/);
      expect(onlyNew.decrypt(lead.emailEncrypted!)).toBe('rotate@example.test');
      expect(onlyNew.decrypt((await prisma.customer.findFirstOrThrow()).emailEncrypted!)).toBe(
        '9000000001',
      );
      const profile = await prisma.payoutProfile.findFirst();
      if (profile)
        expect(JSON.parse(onlyNew.decrypt(profile.detailsEncrypted))).toMatchObject({
          ifsc: 'HDFC0001234',
        });
      // and the old key alone can no longer read rotated data
      const onlyOld = cryptoWith({
        ENCRYPTION_KEY: k1,
        ENCRYPTION_KEY_ID: 'k1',
        ENCRYPTION_KEYS_RETIRED: '',
      });
      expect(() => onlyOld.decrypt(lead.phoneEncrypted)).toThrow();
    });

    it('lookups by blind index keep working across rotation when BLIND_INDEX_KEY is set separately', async () => {
      const { PiiService } = await import('../../src/common/crypto/pii.service');
      const mk = (enc: string) =>
        new PiiService(
          cryptoWith({ ENCRYPTION_KEY: enc, BLIND_INDEX_KEY: k(77) }),
          validateEnv({ ...process.env, ENCRYPTION_KEY: enc, BLIND_INDEX_KEY: k(77) }),
        );
      expect(mk(k(1)).blindIndex('9876543210')).toBe(mk(k(2)).blindIndex('9876543210'));
    });

    it('tombstones are skipped and unreadable values are reported, never silently dropped', async () => {
      const w = await f.world();
      void w;
      const next = cryptoWith({
        ENCRYPTION_KEY: k(42),
        ENCRYPTION_KEY_ID: 'k2',
        ENCRYPTION_KEYS_RETIRED: `k1:${process.env.ENCRYPTION_KEY}`,
      });
      await request(srv())
        .post('/api/v1/leads')
        .send({
          productSlug: (await prisma.product.findFirstOrThrow()).slug,
          name: 'Tomb Stone',
          phone: newPhone(),
          consents: [{ purpose: 'LEAD_SUBMISSION', version: 1, granted: true }],
        })
        .expect(202);
      await prisma.lead.updateMany({ data: { phoneEncrypted: 'deleted' } });
      const r = await rotateAll(prisma, next, { dryRun: false });
      expect(r.find((x) => x.table === 'leads' && x.column === 'phone_encrypted')!.tombstones).toBe(
        1,
      );
      const stranger = cryptoWith({ ENCRYPTION_KEY: k(99), ENCRYPTION_KEY_ID: 'k9' });
      await prisma.lead.updateMany({ data: { emailEncrypted: next.encrypt('x') } });
      const rr = await rotateAll(prisma, stranger, { dryRun: false });
      expect(rr.find((x) => x.table === 'leads' && x.column === 'email_encrypted')!.failed).toBe(1); // k2 value, k9 current, k2 not loaded
    });
  });

  // ───────────────────────── retention ─────────────────────────
  describe('retention purge', () => {
    const old = (days: number) => new Date(Date.now() - days * 86_400_000);

    async function seed() {
      const w = await f.world();
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      const link = await f
        .api('post', '/portal/links', pub.token, {
          campaignId: c.id,
          landingPageId: c.landingPages[0]!.id,
        })
        .expect(201);
      const dbLink = await prisma.trackingLink.findFirstOrThrow({
        where: { publicCode: link.body.data.code },
      });
      const click = (id: string, at: Date) => ({
        publicClickId: id,
        linkId: dbLink.id,
        publisherId: pub.p.id,
        campaignId: c.id,
        occurredAt: at,
      });
      await prisma.clickEvent.createMany({
        data: [
          click('oldclick000001', old(500)),
          click('oldclick000002', old(400)),
          click('newclick000001', old(10)),
        ],
      });
      const user = await prisma.user.create({
        data: { type: 'STAFF', email: 'x@example.test', fullName: 'X' },
      });
      await prisma.authenticationEvent.createMany({
        data: [
          { event: 'LOGIN_FAILED', userId: user.id, createdAt: old(500) },
          { event: 'LOGIN_SUCCESS', userId: user.id, createdAt: old(2) },
        ],
      });
      await prisma.otpChallenge.createMany({
        data: [
          { phoneHash: 'a', codeHash: 'b', expiresAt: old(3), createdAt: old(3) },
          { phoneHash: 'a', codeHash: 'b', expiresAt: new Date(Date.now() + 1000) },
        ],
      });
      await prisma.job.createMany({
        data: [
          { queue: 'q', payload: {}, status: 'SUCCEEDED', finishedAt: old(30) },
          { queue: 'q', payload: {}, status: 'SUCCEEDED', finishedAt: old(1) },
          { queue: 'q', payload: {}, status: 'DEAD', finishedAt: old(30) },
          { queue: 'q', payload: {}, status: 'DEAD', finishedAt: old(100) },
        ],
      });
      // leads: old closed (erasable), old closed WITH conversion (kept), old open (kept), recent closed (kept)
      const rec = await prisma.consentRecord.create({
        data: {
          subjectType: 'LEAD',
          subjectId: 'x',
          consentVersionId: (await prisma.consentVersion.findFirstOrThrow()).id,
          granted: true,
          channel: 'WEB',
        },
      });
      const mkLead = (ref: string, status: 'CLOSED' | 'ASSIGNED', ageDays: number) =>
        prisma.lead
          .create({
            data: {
              publicId: ref,
              categoryId: w.cat.id,
              vertical: 'LOAN',
              source: 'WEB',
              name: 'Real Name',
              phoneEncrypted: w.cat.id ? app.get(CryptoService).encrypt('9876543210') : '',
              phoneHash: `h-${ref}`,
              phoneLast4: '3210',
              emailEncrypted: app.get(CryptoService).encrypt('a@b.test'),
              city: 'Pune',
              status,
              consentRecordId: rec.id,
            },
          })
          .then(async (l) => {
            await prisma.$executeRawUnsafe(
              `UPDATE leads SET updated_at = $1 WHERE id = $2::uuid`,
              old(ageDays),
              l.id,
            );
            return l;
          });
      const erasable = await mkLead('lead_old_closed', 'CLOSED', 800);
      const withMoney = await mkLead('lead_old_money', 'CLOSED', 800);
      await mkLead('lead_old_open', 'ASSIGNED', 800);
      await mkLead('lead_new_closed', 'CLOSED', 5);
      await prisma.attributionRecord.create({
        data: {
          leadId: withMoney.id,
          publisherId: pub.p.id,
          campaignId: c.id,
          method: 'CLICK',
          model: 'LAST_TOUCH',
          evidence: {},
        },
      });
      await prisma.conversionEvent.create({
        data: {
          leadId: withMoney.id,
          publisherId: pub.p.id,
          campaignId: c.id,
          type: 'LEAD',
          source: 'SYSTEM',
          externalRef: 'r1',
        },
      });
      return { erasable, withMoney, admin: await f.staff(['super_admin']) };
    }

    it('previews exactly what a run removes; run removes expired operational data and keeps everything else', async () => {
      const { erasable, withMoney, admin } = await seed();
      const pv = (await api('get', '/admin/retention/preview', admin.token).expect(200)).body.data;
      const el = (k: string) =>
        pv.categories.find((c: { category: string }) => c.category === k).eligible;
      expect(pv.willRun).toBe(true);
      expect(el('click_events')).toBe(2);
      expect(el('authentication_events')).toBe(1);
      expect(el('otp_challenges')).toBe(1);
      expect(el('jobs_finished')).toBe(1);
      expect(el('jobs_dead')).toBe(1);
      expect(el('lead_personal_data')).toBe(1);
      expect(pv.notPurgedHere).toContain('audit_logs');

      const auditBefore = await prisma.auditLog.count();
      const run = (await api('post', '/admin/retention/run', admin.token).expect(200)).body.data;
      expect(run).toMatchObject({
        click_events: 2,
        authentication_events: 1,
        otp_challenges: 1,
        jobs_finished: 1,
        jobs_dead: 1,
        lead_personal_data: 1,
      });
      expect(await prisma.clickEvent.count()).toBe(1); // the recent one
      expect(
        await prisma.authenticationEvent.count({ where: { event: 'LOGIN_SUCCESS' } }),
      ).toBeGreaterThan(0);
      expect(await prisma.otpChallenge.count()).toBe(1);

      const wiped = await prisma.lead.findUniqueOrThrow({ where: { id: erasable.id } });
      expect(wiped).toMatchObject({
        name: 'Deleted',
        phoneEncrypted: 'deleted',
        emailEncrypted: null,
        city: null,
      });
      expect(wiped.phoneHash).toBe(`purged:${erasable.id}`);
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: withMoney.id } })).name).toBe(
        'Real Name',
      ); // money trail kept
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { publicId: 'lead_old_open' } })).name,
      ).toBe('Real Name');
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { publicId: 'lead_new_closed' } })).name,
      ).toBe('Real Name');
      expect(await prisma.auditLog.count()).toBeGreaterThan(auditBefore); // audit only grows
      expect(await prisma.auditLog.count({ where: { action: 'retention.purged' } })).toBe(1);
      const second = (await api('post', '/admin/retention/run', admin.token).expect(200)).body.data;
      expect(second.click_events).toBe(0); // idempotent
    });

    it('a legal hold stops every purge; only the purge job can delete from append-only tables', async () => {
      const { admin } = await seed();
      await setSetting(prisma, 'retention.legal_hold', true);
      expect((await api('get', '/admin/retention/preview', admin.token)).body.data).toMatchObject({
        legalHold: true,
        willRun: false,
      });
      expect(
        (await api('post', '/admin/retention/run', admin.token).expect(200)).body.data,
      ).toEqual({ skipped: 'LEGAL_HOLD' });
      expect(await prisma.clickEvent.count()).toBe(3);
      expect(
        await prisma.auditLog.count({ where: { action: 'retention.skipped_legal_hold' } }),
      ).toBe(1);
      // outside the purge transaction the immutability trigger still bites
      await expect(prisma.$executeRawUnsafe(`DELETE FROM click_events`)).rejects.toThrow(
        /append-only/,
      );
      await expect(prisma.$executeRawUnsafe(`DELETE FROM authentication_events`)).rejects.toThrow(
        /append-only/,
      );
      await expect(
        prisma.$executeRawUnsafe(`UPDATE click_events SET klass = 'VALID'`),
      ).rejects.toThrow(/append-only/);
      // and the flag does not unlock UPDATE or the evidence tables
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL app.retention_purge = 'on'`);
          await tx.$executeRawUnsafe(`DELETE FROM audit_logs`);
        }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL app.retention_purge = 'on'`);
          await tx.$executeRawUnsafe(`UPDATE click_events SET klass = 'VALID'`);
        }),
      ).rejects.toThrow(/append-only/);
    });

    it('is permission-gated and runs from the daily worker job', async () => {
      const { admin } = await seed();
      const agent = await f.staff(['sales_agent']);
      await api('get', '/admin/retention/preview', agent.token).expect(403);
      await api('post', '/admin/retention/run', agent.token).expect(403);
      const { JobsService } = await import('../../src/infrastructure/jobs/jobs.service');
      await app.get(JobsService).enqueue('retention.purge', {}, { dedupeKey: 'ret1' });
      await f.drain();
      expect(await prisma.clickEvent.count()).toBe(1);
      expect(admin.id).toBeDefined();
    });

    it('retention settings are governed (changing them needs a second approver)', async () => {
      const maker = await f.staff(['super_admin']);
      const r = await api('put', '/admin/settings/retention.click_days', maker.token, {
        value: 60,
      }).expect(202);
      expect(r.body.data.applied).toBe(false);
      await api('put', '/admin/settings/retention.click_days', maker.token, { value: 5 }).expect(
        400,
      ); // below the floor
    });
  });

  // ───────────────────────── shared rate limiting ─────────────────────────
  describe('redis rate limiting', () => {
    const reachable = async () => {
      const s = new RedisThrottlerStorage(REDIS_URL, 'probe');
      const r = await s.increment('p', 1000, 5, 0, 'probe');
      await s.onModuleDestroy();
      return s.degradedCount === 0 && r.totalHits >= 1;
    };

    const maybe = (name: string, fn: () => Promise<void>) =>
      it(name, async () => {
        if (!(await reachable())) {
          if (process.env.REQUIRE_REDIS_TESTS === '1')
            throw new Error(`Redis not reachable at ${REDIS_URL}`);
          console.warn(`SKIPPED (no Redis at ${REDIS_URL}): ${name}`);
          return;
        }
        await fn();
      });

    maybe('counts atomically under concurrency: exactly `limit` requests pass', async () => {
      const s = new RedisThrottlerStorage(REDIS_URL, `t${Date.now()}`);
      const rs = await Promise.all(
        Array.from({ length: 60 }, () => s.increment('k', 30_000, 10, 0, 'default')),
      );
      expect(rs.filter((r) => !r.isBlocked)).toHaveLength(10);
      expect(Math.max(...rs.map((r) => r.totalHits))).toBe(60);
      expect(rs[0]!.timeToExpire).toBeGreaterThan(0);
      await s.onModuleDestroy();
    });

    maybe('window expires and block duration holds a client out past the window', async () => {
      const s = new RedisThrottlerStorage(REDIS_URL, `t${Date.now()}b`);
      for (let i = 0; i < 3; i++) await s.increment('c', 400, 2, 1500, 'default');
      const blocked = await s.increment('c', 400, 2, 1500, 'default');
      expect(blocked).toMatchObject({ isBlocked: true });
      expect(blocked.timeToBlockExpire).toBeGreaterThan(0);
      await new Promise((r) => setTimeout(r, 600)); // window over, block still active
      expect((await s.increment('c', 400, 2, 1500, 'default')).isBlocked).toBe(true);
      await new Promise((r) => setTimeout(r, 1200));
      expect((await s.increment('c', 400, 2, 1500, 'default')).isBlocked).toBe(false);
      await s.onModuleDestroy();
    });

    maybe(
      'two API instances share one budget (this is what per-process limits cannot do)',
      async () => {
        process.env.REDIS_URL = REDIS_URL;
        process.env.THROTTLE_LOGIN_PER_MINUTE = '4';
        const boot = async () => {
          const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
          const a = mod.createNestApplication({ rawBody: true });
          configureApp(a);
          await a.init();
          return a;
        };
        const a = await boot();
        const b = await boot();
        try {
          const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
          const hit = (x: INestApplication) =>
            request(x.getHttpServer())
              .post('/api/v1/auth/login')
              .set('X-Forwarded-For', ip)
              .send({ email: 'nobody@example.test', password: 'wrong-wrong-12' });
          process.env.TRUST_PROXY = '1';
          const codes = [
            (await hit(a)).status,
            (await hit(b)).status,
            (await hit(a)).status,
            (await hit(b)).status,
            (await hit(a)).status,
            (await hit(b)).status,
          ];
          // limit is 4 per minute in total across both instances (TRUST_PROXY read at boot => X-Forwarded-For ignored; same socket IP either way)
          expect(codes.filter((c) => c === 429).length).toBeGreaterThanOrEqual(2);
          expect(codes.slice(0, 4).every((c) => c === 401)).toBe(true);
        } finally {
          await a.close();
          await b.close();
          delete process.env.REDIS_URL;
          process.env.THROTTLE_LOGIN_PER_MINUTE = '10000';
        }
      },
    );

    it('degrades to per-process limiting (and counts it) when Redis is down, instead of failing requests', async () => {
      const s = new RedisThrottlerStorage('redis://127.0.0.1:1', 'down');
      const r1 = await s.increment('k', 30_000, 2, 0, 'default');
      const r2 = await s.increment('k', 30_000, 2, 0, 'default');
      const r3 = await s.increment('k', 30_000, 2, 0, 'default');
      expect([r1.isBlocked, r2.isBlocked, r3.isBlocked]).toEqual([false, false, true]); // still enforced locally
      expect(s.degradedCount).toBe(3);
      await s.onModuleDestroy();
    });
  });
});
