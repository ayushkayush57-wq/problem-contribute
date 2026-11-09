import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/argon2';
import { Secret, TOTP } from 'otpauth';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { AccessControlService } from '../../src/modules/access-control/access-control.service';
import { configureApp } from '../../src/setup';

export const PASSWORD = 'Correct-Horse-9-Battery';

export async function bootApp(): Promise<{ app: INestApplication; prisma: PrismaService }> {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication({ rawBody: true });
  configureApp(app);
  await app.init();
  const prisma = app.get(PrismaService);
  await app.get(AccessControlService).seedSystemRoles();
  return { app, prisma };
}

const KEEP = new Set(['_prisma_migrations', 'roles', 'permissions', 'role_permissions']);

export async function resetData(prisma: PrismaService): Promise<void> {
  // Test DB only. Append-only tables are emptied via TRUNCATE (row triggers do not fire).
  const rows = await prisma.$queryRaw<
    { tablename: string }[]
  >`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
  const tables = rows.map((r) => r.tablename).filter((t) => !KEEP.has(t));
  // The schema has 200+ tables; one TRUNCATE can exceed the 3s test statement_timeout on slow disks, so lift it
  // for this single transaction only.
  // 200+ tables: TRUNCATE can outlast Prisma's default 5 s interactive-transaction timeout on slow machines.
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL statement_timeout = 0');
      await tx.$executeRawUnsafe(
        `TRUNCATE ${tables.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
      );
    },
    { timeout: 180_000, maxWait: 60_000 },
  );
  await prisma.role.deleteMany({ where: { isSystem: false } });
}

let seq = 0;
export async function makeStaff(prisma: PrismaService, roleKeys: string[], password = PASSWORD) {
  const email = `staff${Date.now()}${seq++}@example.test`;
  const user = await prisma.user.create({
    data: { type: 'STAFF', email, fullName: 'Test Staff', passwordHash: await hash(password) },
  });
  for (const key of roleKeys) {
    const role = await prisma.role.findUniqueOrThrow({ where: { key } });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  }
  return { ...user, email };
}

export const totp = (secret: string, offsetSeconds = 0): string =>
  new TOTP({
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secret),
  }).generate({
    timestamp: Date.now() + offsetSeconds * 1000,
  });

export interface Session {
  accessToken: string;
  cookie: string;
  secret: string;
}

/** Full login: password -> enrol MFA (first time) -> verify. Returns tokens and TOTP secret. */
export async function login(
  app: INestApplication,
  email: string,
  secret?: string,
  password = PASSWORD,
): Promise<Session> {
  const srv = app.getHttpServer();
  const l = await request(srv).post('/api/v1/auth/login').send({ email, password }).expect(200);
  let s = secret;
  let code: string;
  if (l.body.mfa === 'ENROLL') {
    const e = await request(srv)
      .post('/api/v1/auth/mfa/enroll')
      .send({ mfaToken: l.body.mfaToken })
      .expect(200);
    s = e.body.secret as string;
    code = totp(s);
  } else {
    if (!s) throw new Error('secret required for existing MFA');
    code = totp(s, 30); // next window so we never reuse a code already consumed in this step
  }
  const v = await request(srv)
    .post('/api/v1/auth/mfa/verify')
    .send({ mfaToken: l.body.mfaToken, code });
  if (v.status !== 200) throw new Error(`mfa verify failed: ${v.status} ${JSON.stringify(v.body)}`);
  const setCookie = v.headers['set-cookie'] as unknown as string[];
  return {
    accessToken: v.body.accessToken as string,
    cookie: setCookie[0]!.split(';')[0]!,
    secret: s!,
  };
}

export const auth = (t: string): { Authorization: string } => ({ Authorization: `Bearer ${t}` });

// ───────── catalog fixtures ─────────
export async function makeCategory(
  prisma: PrismaService,
  key: string,
  vertical: 'LOAN' | 'INSURANCE' = 'LOAN',
) {
  return prisma.productCategory.upsert({
    where: { key },
    update: {},
    create: { key, name: key, vertical },
  });
}

export async function makePartner(
  prisma: PrismaService,
  type: 'LENDER' | 'INSURER' = 'LENDER',
  status: 'APPROVED' | 'DRAFT' = 'APPROVED',
) {
  const n = `${Date.now()}${seq++}`;
  return prisma.partner.create({
    data: {
      publicId: `prt_${n}`,
      legalName: `Partner ${n} Ltd`,
      displayName: `Partner ${n}`,
      type,
      status,
      contactEmail: 'ops@partner.test',
      coverage: ['IN'],
      approvedAt: status === 'APPROVED' ? new Date() : null,
    },
  });
}

export const loanBody = (categoryId: string, partnerId: string, extra: object = {}) => ({
  categoryId,
  partnerId,
  name: `Test Personal Loan ${seq++}`,
  summary: 'Unsecured loan',
  dataSource: 'Partner rate card v1 (test)',
  lastVerifiedAt: new Date().toISOString(),
  disclaimers: ['Rates are indicative.'],
  loan: {
    loanType: 'PERSONAL',
    minAmountMinor: 5_000_000,
    maxAmountMinor: 500_000_000,
    minRateBps: 1050,
    maxRateBps: 2400,
    minTenureMonths: 12,
    maxTenureMonths: 60,
  },
  ...extra,
});

// ───────── customers / leads fixtures ─────────
import { createHmac } from 'node:crypto';
import { ConsentService } from '../../src/modules/consent/consent.service';
import { SimulatorSms } from '../../src/integrations/simulators';
import { SettingsService } from '../../src/modules/settings/settings.service';

export async function seedConsent(app: INestApplication) {
  const c = app.get(ConsentService);
  for (const purpose of [
    'LEAD_SUBMISSION',
    'PARTNER_SHARING',
    'MARKETING_COMMS',
    'ELIGIBILITY_PROCESSING',
  ]) {
    if (!(await c.currentVersion(purpose)))
      await c.publishVersion(purpose, `Test consent text for ${purpose} version one.`, new Date());
  }
}

export async function setSetting(prisma: PrismaService, key: string, value: unknown) {
  await prisma.systemSetting.upsert({
    where: { key },
    update: { value: value as never },
    create: { key, value: value as never },
  });
}

export const consentsAll = (granted = { partner: true, marketing: false }) => [
  { purpose: 'LEAD_SUBMISSION', version: 1, granted: true },
  { purpose: 'PARTNER_SHARING', version: 1, granted: granted.partner },
  { purpose: 'MARKETING_COMMS', version: 1, granted: granted.marketing },
];

let phoneSeq = 0;
export const newPhone = (): string =>
  `9${String(800000000 + (Date.now() % 100000000) + phoneSeq++).slice(-9)}`;

export async function customerLogin(app: INestApplication, phone: string) {
  const srv = app.getHttpServer();
  const sms = app.get(SimulatorSms);
  const before = sms.outbox.length;
  await request(srv).post('/api/v1/customer/auth/otp/request').send({ phone }).expect(200);
  const msg = sms.outbox[sms.outbox.length - 1]!;
  if (sms.outbox.length !== before + 1) throw new Error('no sms sent');
  const code = /^(\d{6})/.exec(msg.text)![1]!;
  const v = await request(srv)
    .post('/api/v1/customer/auth/otp/verify')
    .send({ phone, code, name: 'Test Customer' });
  if (v.status !== 200) throw new Error(`otp verify failed ${v.status} ${JSON.stringify(v.body)}`);
  return {
    token: v.body.data.accessToken as string,
    customer: v.body.data.customer as { publicId: string; isNew: boolean },
  };
}

export const signWebhook = (secret: string, body: object, tOffset = 0) => {
  const raw = JSON.stringify(body);
  const t = Math.floor(Date.now() / 1000) + tOffset;
  const v1 = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return { raw, header: `t=${t},v1=${v1}` };
};
export { SettingsService };
