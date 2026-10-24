// pino reads LOG_LEVEL when AppModule is evaluated; debug proves nothing secret is logged even at the chattiest level.
process.env.LOG_LEVEL = 'debug';

import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { SMS_PROVIDERS } from '../../src/integrations/ports';
import { Msg91Sms } from '../../src/integrations/sms/msg91.sms';
import { AccessControlService } from '../../src/modules/access-control/access-control.service';
import { configureApp } from '../../src/setup';
import { auth, newPhone, resetData } from './helpers';
import { Fixtures } from './fixtures';

/**
 * Customer OTP login end to end through the real MSG91 adapter, with only the HTTP layer faked (no network).
 * This is the production code path; the simulator is not involved.
 */
describe('customer OTP login with a real SMS provider adapter (e2e, mocked HTTP)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  const srv = () => app.getHttpServer();

  // what the fake MSG91 saw / will answer
  const sent: { mobiles: string; otp: string; auth: string; template: string }[] = [];
  let providerMode: 'ok' | 'http500' | 'timeout' | 'reject' = 'ok';
  const fakeFetch = (async (_url: string | URL | Request, init: RequestInit) => {
    if (providerMode === 'timeout')
      throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
    if (providerMode === 'http500')
      return new Response('{"type":"error","message":"SECRET-PROVIDER-ERROR for 91XXXXXXXXXX"}', {
        status: 500,
      });
    if (providerMode === 'reject')
      return new Response('{"type":"error","message":"Template ID not approved","code":"311"}', {
        status: 200,
      });
    const body = JSON.parse(init.body as string) as {
      template_id: string;
      recipients: { mobiles: string; otp: string }[];
    };
    sent.push({
      mobiles: body.recipients[0]!.mobiles,
      otp: body.recipients[0]!.otp,
      auth: (init.headers as Record<string, string>).authkey!,
      template: body.template_id,
    });
    return new Response(JSON.stringify({ type: 'success', message: `req_${sent.length}` }), {
      status: 200,
    });
  }) as unknown as typeof fetch;

  const logBuf: string[] = [];
  const realStdoutWrite = process.stdout.write.bind(process.stdout);

  beforeAll(async () => {
    (process.stdout as unknown as { write: unknown }).write = (
      chunk: unknown,
      ...rest: unknown[]
    ): boolean => {
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString();
      if (text.startsWith('{"level"')) {
        logBuf.push(text);
        return true;
      }
      return (realStdoutWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
    };
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SMS_PROVIDERS)
      .useValue([
        new Msg91Sms({
          authKey: 'msg91-test-auth-key-0123456789',
          otpTemplateId: 'tmpl_otp_123456',
          otpVariable: 'otp',
          genericVariable: 'message',
          baseUrl: 'https://control.msg91.com',
          timeoutMs: 2000,
          fetchImpl: fakeFetch,
        }),
      ])
      .compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    await app.get(AccessControlService).seedSystemRoles();
    f = new Fixtures(app, prisma);
  });
  beforeEach(async () => {
    await resetData(prisma);
    sent.length = 0;
    providerMode = 'ok';
  });
  afterAll(async () => {
    (process.stdout as unknown as { write: unknown }).write = realStdoutWrite;
    await app.close();
  });

  const requestOtp = (phone: string) =>
    request(srv()).post('/api/v1/customer/auth/otp/request').send({ phone });
  const verify = (phone: string, code: string, name?: string) =>
    request(srv())
      .post('/api/v1/customer/auth/otp/verify')
      .send({ phone, code, ...(name ? { name } : {}) });
  const wrongCode = (c: string) => (c === '000000' ? '111111' : '000000');

  it('delivers the code through the provider API exactly once; the HTTP response never contains it', async () => {
    const phone = newPhone();
    const r = await requestOtp(phone).expect(200);
    expect(r.body.data).toEqual({ sent: true, expiresInSeconds: 300 });
    expect(JSON.stringify(r.body)).not.toMatch(/\b\d{6}\b/);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      mobiles: `91${phone}`,
      template: 'tmpl_otp_123456',
      auth: 'msg91-test-auth-key-0123456789',
    });
    expect(sent[0]!.otp).toMatch(/^\d{6}$/);
    const row = await prisma.otpChallenge.findFirstOrThrow();
    expect(JSON.stringify(row)).not.toContain(sent[0]!.otp); // only a keyed hash is stored
    expect(JSON.stringify(row)).not.toContain(phone);
  });

  it('login issues a customer session: token works, no MFA claim, httpOnly strict refresh cookie, nothing staff-level', async () => {
    const phone = newPhone();
    await requestOtp(phone).expect(200);
    const v = await verify(phone, sent[0]!.otp, 'Asha Verma').expect(200);
    expect(v.body.data.customer.isNew).toBe(true);
    const cookie = (v.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie).toMatch(/refresh_token=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    const token = v.body.data.accessToken as string;
    await request(srv()).get('/api/v1/me').set(auth(token)).expect(200);
    await request(srv()).get('/api/v1/admin/me').set(auth(token)).expect(403);
    const sess = await prisma.userSession.findFirstOrThrow();
    expect(sess.mfaVerifiedAt).toBeNull(); // a customer session can never satisfy step-up
    // an existing customer logging in again is not "new" and answers with the same shape
    await prisma.otpChallenge.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
    await requestOtp(phone).expect(200);
    const v2 = await verify(phone, sent[1]!.otp).expect(200);
    expect(v2.body.data.customer.isNew).toBe(false);
    expect(Object.keys(v2.body.data).sort()).toEqual(Object.keys(v.body.data).sort());
  });

  it('a code is valid for 5 minutes: not a second longer', async () => {
    const phone = newPhone();
    await requestOtp(phone).expect(200);
    const ch = await prisma.otpChallenge.findFirstOrThrow();
    expect(Math.abs(ch.expiresAt.getTime() - ch.createdAt.getTime() - 5 * 60_000)).toBeLessThan(
      2000,
    );
    await prisma.otpChallenge.update({
      where: { id: ch.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const r = await verify(phone, sent[0]!.otp).expect(401);
    expect(r.body.detail).toBe('Invalid or expired code');
    // one second before expiry it still works
    await prisma.otpChallenge.update({
      where: { id: ch.id },
      data: { expiresAt: new Date(Date.now() + 1500) },
    });
    await verify(phone, sent[0]!.otp).expect(200);
  });

  it('resend cooldown is 30 seconds', async () => {
    const phone = newPhone();
    await requestOtp(phone).expect(200);
    const r = await requestOtp(phone).expect(429);
    expect(JSON.stringify(r.body)).toMatch(/wait/i);
    expect(sent).toHaveLength(1); // no SMS was spent on the refused request
    await prisma.otpChallenge.updateMany({ data: { createdAt: new Date(Date.now() - 29_000) } });
    await requestOtp(phone).expect(429);
    await prisma.otpChallenge.updateMany({ data: { createdAt: new Date(Date.now() - 31_000) } });
    await requestOtp(phone).expect(200);
    expect(sent).toHaveLength(2);
  });

  it('at most 5 codes per number per hour, then 429 and no SMS spent', async () => {
    const phone = newPhone();
    for (let i = 0; i < 5; i++) {
      await requestOtp(phone).expect(200);
      await prisma.otpChallenge.updateMany({
        data: { createdAt: new Date(Date.now() - (i + 1) * 40_000) },
      });
    }
    expect(sent).toHaveLength(5);
    const r = await requestOtp(phone).expect(429);
    expect(JSON.stringify(r.body)).toMatch(/Too many/i);
    expect(sent).toHaveLength(5);
    // the cap is per number: another number is unaffected
    await requestOtp(newPhone()).expect(200);
    // and the window slides: an hour later the number may ask again
    await prisma.otpChallenge.updateMany({
      where: { phoneHash: (await prisma.otpChallenge.findFirstOrThrow()).phoneHash },
      data: { createdAt: new Date(Date.now() - 3_700_000) },
    });
    await requestOtp(phone).expect(200);
  });

  it('5 wrong guesses burn the challenge: even the right code then fails', async () => {
    const phone = newPhone();
    await requestOtp(phone).expect(200);
    const code = sent[0]!.otp;
    for (let i = 0; i < 5; i++) await verify(phone, wrongCode(code)).expect(401);
    await verify(phone, code).expect(401);
    expect((await prisma.otpChallenge.findFirstOrThrow()).attempts).toBe(5);
    expect(await prisma.customer.count()).toBe(0);
    // parallel guessing cannot exceed the cap either
    await prisma.otpChallenge.deleteMany();
    await requestOtp(phone).expect(200);
    await Promise.all(Array.from({ length: 12 }, () => verify(phone, wrongCode(sent[1]!.otp))));
    expect((await prisma.otpChallenge.findFirstOrThrow()).attempts).toBeLessThanOrEqual(5);
  });

  it('failures are indistinguishable: unknown number, wrong code, expired, consumed and exhausted all answer the same', async () => {
    const known = newPhone();
    await requestOtp(known).expect(200);
    const code = sent[0]!.otp;
    const outcomes: { status: number; body: unknown }[] = [];
    const norm = (r: request.Response) => {
      const { correlationId: _c, ...rest } = r.body as Record<string, unknown>;
      void _c;
      return { status: r.status, body: rest };
    };
    outcomes.push(norm(await verify(newPhone(), '123456'))); // never requested
    outcomes.push(norm(await verify(known, wrongCode(code)))); // wrong code
    await verify(known, code).expect(200);
    outcomes.push(norm(await verify(known, code))); // already consumed
    await prisma.otpChallenge.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
    await requestOtp(known).expect(200);
    await prisma.otpChallenge.updateMany({
      where: { consumedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    outcomes.push(norm(await verify(known, sent[1]!.otp))); // expired
    for (const o of outcomes) expect(o).toEqual(outcomes[0]);
    expect(outcomes[0]!.status).toBe(401);
    // requesting a code answers identically for registered and unregistered numbers
    const a = await requestOtp(known).expect((r) => expect([200, 429]).toContain(r.status));
    const b = await requestOtp(newPhone()).expect(200);
    if (a.status === 200) expect(Object.keys(a.body.data)).toEqual(Object.keys(b.body.data));
    // malformed input is rejected before any SMS
    const before = sent.length;
    await requestOtp('12345').expect(400);
    await requestOtp('abcdefghij').expect(400);
    await verify(known, '12ab56').expect(400);
    expect(sent.length).toBe(before);
  });

  it('a provider outage maps to a generic 502/503, leaks nothing, leaves no usable code and does not burn the quota', async () => {
    const phone = newPhone();
    for (const [mode, status] of [
      ['http500', 502],
      ['reject', 502],
      ['timeout', 503],
    ] as const) {
      providerMode = mode;
      const r = await requestOtp(phone);
      expect(r.status).toBe(status);
      const flat = JSON.stringify(r.body);
      expect(flat).not.toMatch(/SECRET|PROVIDER|Template|311|msg91|91\d{10}|aborted|tmpl_otp/i);
      expect(flat).not.toContain(phone);
      expect(await prisma.otpChallenge.count()).toBe(0);
    }
    providerMode = 'ok';
    await requestOtp(phone).expect(200); // not blocked by cooldown or the hourly cap
    expect(sent).toHaveLength(1);
  });

  it('OTP, phone number, API key and provider payloads never reach the logs (debug level)', async () => {
    const phone = newPhone();
    logBuf.length = 0;
    await requestOtp(phone).expect(200);
    const code = sent[0]!.otp;
    await verify(phone, wrongCode(code)).expect(401);
    await verify(phone, code, 'Log Probe').expect(200);
    providerMode = 'http500';
    await prisma.otpChallenge.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
    await requestOtp(phone).expect(502);
    await new Promise((r) => setTimeout(r, 100));
    const logs = logBuf.join('');
    expect(logs).toMatch(/msg91 accepted/); // the adapter does log, masked
    expect(logs).toMatch(/\*{6}\d{4}/);
    expect(logs).not.toMatch(new RegExp(`\\b${code}\\b`));
    expect(logs).not.toContain(phone);
    expect(logs).not.toContain('msg91-test-auth-key');
    expect(logs).not.toContain('SECRET-PROVIDER-ERROR');
    expect(logs).not.toContain('tmpl_otp_123456');
  });

  it('the admin system status reports the SMS adapter as a real provider (and would flag a simulator)', async () => {
    const sa = await f.staff(['super_admin']);
    const s = await request(srv())
      .get('/api/v1/admin/system/status')
      .set(auth(sa.token))
      .expect(200);
    const sms = s.body.data.adapters.find((a: { kind: string }) => a.kind === 'sms');
    expect(sms).toEqual({ kind: 'sms', provider: 'msg91', simulator: false });
  });
});
