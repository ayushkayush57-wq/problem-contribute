/* eslint-disable @typescript-eslint/no-explicit-any -- a hand-rolled Prisma fake */
import { CryptoService } from '../../src/common/crypto/crypto.service';
import { PiiService } from '../../src/common/crypto/pii.service';
import { validateEnv } from '../../src/config/env';
import { CustomerAuthService, maskEmail } from '../../src/modules/customers/customer-auth.service';

type Row = Record<string, any>;

/** Just enough of Prisma for the OTP service: customers, users, otp challenges. */
function fakePrisma() {
  const customers: Row[] = [];
  const challenges: Row[] = [];
  let seq = 0;
  const match = (r: Row, where: Row) =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('gt' in v) return r[k] > v.gt;
        if ('lt' in v) return r[k] < v.lt;
        return true;
      }
      return r[k] === v;
    });
  const prisma: any = {
    customer: {
      findUnique: async ({ where }: any) => {
        const c = customers.find((r) => match(r, where));
        return c ? { ...c, user: { status: 'ACTIVE' } } : null;
      },
      findFirst: async ({ where }: any) => customers.find((r) => match(r, where)) ?? null,
      update: async ({ where, data }: any) =>
        Object.assign(
          customers.find((r) => r.id === where.id)!,
          data,
        ),
      create: async ({ data }: any) => {
        const c = {
          id: `c${++seq}`,
          anonymizedAt: null,
          emailEncrypted: null,
          emailHash: null,
          ...data,
        };
        customers.push(c);
        return { ...c, user: { status: 'ACTIVE' } };
      },
    },
    user: { create: async () => ({ id: `u${++seq}` }) },
    otpChallenge: {
      findMany: async ({ where }: any) => challenges.filter((r) => r.phoneHash === where.phoneHash),
      create: async ({ data }: any) => {
        const ch = {
          id: `ch${++seq}`,
          attempts: 0,
          consumedAt: null,
          createdAt: new Date(),
          ...data,
        };
        challenges.push(ch);
        return ch;
      },
      findFirst: async ({ where }: any) =>
        challenges.filter((r) => r.phoneHash === where.phoneHash && !r.consumedAt).at(-1) ?? null,
      updateMany: async ({ where, data }: any) => {
        const ch = challenges.find((r) => r.id === where.id && !r.consumedAt);
        if (!ch) return { count: 0 };
        if (data.attempts) ch.attempts += 1;
        if (data.consumedAt) ch.consumedAt = data.consumedAt;
        return { count: 1 };
      },
      delete: async () => undefined,
    },
    authenticationEvent: { create: async () => undefined },
    lead: { updateMany: jest.fn(async () => ({ count: 0 })) },
    application: { updateMany: jest.fn(async () => ({ count: 0 })) },
    $transaction: async (fn: any) => fn(prisma),
  };
  return { prisma, customers, challenges };
}

function setup(channel: 'sms' | 'email') {
  const env = validateEnv({
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_SECRET: 'x'.repeat(40),
    ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
    CUSTOMER_OTP_CHANNEL: channel,
    SMTP_HOST: 'smtp.example.test',
    SMTP_USER: 'no-reply@example.test',
  });
  const pii = new PiiService(new CryptoService(env), env);
  const { prisma, customers, challenges } = fakePrisma();
  const mails: { to: string; text: string }[] = [];
  const texts: { to: string; code: string }[] = [];
  const email = [
    {
      provider: 'test',
      send: async (to: string, _s: string, _h: string, text: string) => (
        mails.push({ to, text }),
        { providerRef: 'x' }
      ),
    },
  ];
  const sms: any = {
    sendOtp: async (to: string, code: string) => (texts.push({ to, code }), { providerRef: 'x' }),
  };
  const auth: any = { issueSession: async () => ({ accessToken: 'a', refreshToken: 'r' }) };
  const audit: any = { record: async () => undefined };
  const svc = new CustomerAuthService(prisma, pii, auth, audit, sms, email as any, env);
  const ci: any = { ip: '1.2.3.4', userAgent: 'jest', requestId: 'r' };
  const lastCode = () => /code is (\d{6})/.exec(mails.at(-1)!.text)![1]!;
  /** moves every challenge past the resend cooldown */
  const age = () => challenges.forEach((c) => (c.createdAt = new Date(Date.now() - 60_000)));
  return { svc, ci, mails, texts, customers, pii, prisma, lastCode, age };
}

describe('customer sign-in with emailed codes (CUSTOMER_OTP_CHANNEL=email)', () => {
  it('signs a new customer up with mobile + email, using a random code sent to that email', async () => {
    const t = setup('email');
    const r = await t.svc.requestOtp({ phone: '9876543210', email: 'Asha@Example.com' }, t.ci);
    expect(r.sentTo).toBe(maskEmail('asha@example.com'));
    expect(t.mails[0]!.to).toBe('asha@example.com');
    const code = t.lastCode();
    expect(code).not.toBe('123456');
    const v = await t.svc.verifyOtp(
      { phone: '9876543210', email: 'asha@example.com' },
      code,
      'Asha',
      t.ci,
    );
    expect(v.customer.isNew).toBe(true);
    expect(t.customers[0]!.emailHash).toBe(t.pii.blindIndex('asha@example.com'));
    // the number is not proven by an emailed code, so earlier enquiries are not linked
    expect(t.prisma.lead.updateMany).not.toHaveBeenCalled();
  });

  it("sends an existing customer's code to their registered email, never to a newly typed one", async () => {
    const t = setup('email');
    await t.svc.requestOtp({ phone: '9876543210', email: 'owner@example.com' }, t.ci);
    await t.svc.verifyOtp(
      { phone: '9876543210', email: 'owner@example.com' },
      t.lastCode(),
      undefined,
      t.ci,
    );
    t.mails.length = 0;
    t.age();
    await t.svc.requestOtp({ phone: '9876543210', email: 'attacker@example.com' }, t.ci);
    expect(t.mails.map((m) => m.to)).toEqual(['owner@example.com']);
  });

  it('signs in with email alone (forgot mobile) and stays silent for unknown emails', async () => {
    const t = setup('email');
    await t.svc.requestOtp({ phone: '9876543210', email: 'asha@example.com' }, t.ci);
    await t.svc.verifyOtp(
      { phone: '9876543210', email: 'asha@example.com' },
      t.lastCode(),
      undefined,
      t.ci,
    );

    t.mails.length = 0;
    const unknown = await t.svc.requestOtp({ email: 'nobody@example.com' }, t.ci);
    expect(unknown.sentTo).toBe(maskEmail('nobody@example.com'));
    expect(t.mails).toHaveLength(0);
    await expect(
      t.svc.verifyOtp({ email: 'nobody@example.com' }, '123456', undefined, t.ci),
    ).rejects.toThrow(/Invalid or expired code/);

    await t.svc.requestOtp({ email: 'ASHA@example.com' }, t.ci);
    const v = await t.svc.verifyOtp({ email: 'asha@example.com' }, t.lastCode(), undefined, t.ci);
    expect(v.customer.isNew).toBe(false);
    await expect(
      t.svc.verifyOtp({ email: 'asha@example.com' }, t.lastCode(), undefined, t.ci),
    ).rejects.toThrow();
  });

  it('refuses a new number with an email that already belongs to another account', async () => {
    const t = setup('email');
    await t.svc.requestOtp({ phone: '9876543210', email: 'asha@example.com' }, t.ci);
    await t.svc.verifyOtp(
      { phone: '9876543210', email: 'asha@example.com' },
      t.lastCode(),
      undefined,
      t.ci,
    );
    await expect(
      t.svc.requestOtp({ phone: '9123456780', email: 'asha@example.com' }, t.ci),
    ).rejects.toThrow(/already linked/);
  });

  it('rejects a wrong code', async () => {
    const t = setup('email');
    await t.svc.requestOtp({ phone: '9876543210', email: 'asha@example.com' }, t.ci);
    const wrong = t.lastCode() === '000000' ? '111111' : '000000';
    await expect(
      t.svc.verifyOtp({ phone: '9876543210', email: 'asha@example.com' }, wrong, undefined, t.ci),
    ).rejects.toThrow(/Invalid or expired code/);
  });
});

describe('customer sign-in with texted codes (default channel)', () => {
  it('keeps the phone-only flow and links earlier enquiries', async () => {
    const t = setup('sms');
    await t.svc.requestOtp({ phone: '9876543210' }, t.ci);
    expect(t.texts[0]).toEqual({ to: '9876543210', code: '123456' });
    const v = await t.svc.verifyOtp({ phone: '9876543210' }, '123456', undefined, t.ci);
    expect(v.customer.isNew).toBe(true);
    expect(t.prisma.lead.updateMany).toHaveBeenCalled();
  });
});

describe('maskEmail', () => {
  it('keeps the first two letters and the domain', () => {
    expect(maskEmail('asha.k@example.com')).toBe('as****@example.com');
    expect(maskEmail('ab@x.in')).toBe('ab***@x.in');
  });
});
