import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto';
import { WebPushAdapter } from '../../src/integrations/messaging/webpush';
import { WhatsAppCloudAdapter } from '../../src/integrations/messaging/whatsapp.cloud';
import { validateEnv } from '../../src/config/env';

const baseEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://x:y@localhost:5432/z',
  JWT_SECRET: 'x'.repeat(40),
  ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
};

describe('WhatsAppCloudAdapter (mocked HTTP)', () => {
  it('sends an approved template with positional variables and E.164 recipient', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.ABC' }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const a = new WhatsAppCloudAdapter(
      {
        accessToken: 'tok-123456789012345',
        phoneNumberId: '12345',
        baseUrl: 'https://graph.example/v21.0',
        timeoutMs: 1000,
      },
      fake,
    );
    const r = await a.sendTemplate('9876543210', {
      templateName: 'lead_received_v1',
      language: 'en',
      variables: ['R1'],
    });
    expect(r.providerRef).toBe('wamid.ABC');
    expect(calls[0]!.url).toBe('https://graph.example/v21.0/12345/messages');
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body).toMatchObject({
      messaging_product: 'whatsapp',
      to: '919876543210',
      type: 'template',
      template: { name: 'lead_received_v1', language: { code: 'en' } },
    });
    expect(body.template.components[0].parameters).toEqual([{ type: 'text', text: 'R1' }]);
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      'Bearer tok-123456789012345',
    );
    expect(a.isSimulator).toBe(false);
  });

  it('fails without echoing the response body (it may contain the number)', async () => {
    const fake = (async () =>
      new Response('{"error":"to 919876543210 invalid"}', {
        status: 400,
      })) as unknown as typeof fetch;
    const a = new WhatsAppCloudAdapter(
      {
        accessToken: 'tok-123456789012345',
        phoneNumberId: '1',
        baseUrl: 'https://g.example',
        timeoutMs: 1000,
      },
      fake,
    );
    await expect(a.send('9876543210', 'hi')).rejects.toThrow(/responded 400$/);
  });
});

describe('WebPushAdapter VAPID', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-65);

  it('signs a verifiable ES256 JWT with audience, expiry and subject', () => {
    const a = new WebPushAdapter({
      publicKey: raw.toString('base64url'),
      privateKeyPem: pem,
      subject: 'mailto:ops@example.test',
      timeoutMs: 1000,
    });
    const jwt = a.vapidJwt('https://push.example', 1_700_000_000_000);
    const [h, p, s] = jwt.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
      typ: 'JWT',
      alg: 'ES256',
    });
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toMatchObject({
      aud: 'https://push.example',
      sub: 'mailto:ops@example.test',
      exp: 1_700_000_000 + 43_200,
    });
    expect(Buffer.from(s, 'base64url')).toHaveLength(64);
    const ok = createVerify('SHA256')
      .update(`${h}.${p}`)
      .verify(
        {
          key: createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })),
          dsaEncoding: 'ieee-p1363',
        },
        Buffer.from(s, 'base64url'),
      );
    expect(ok).toBe(true);
  });

  it('sends payload-less, reports gone subscriptions, refuses non-https endpoints', async () => {
    const seen: RequestInit[] = [];
    const codes = [201, 410];
    const fake = (async (_u: string, init: RequestInit) => {
      seen.push(init);
      return new Response(null, { status: codes.shift()! });
    }) as unknown as typeof fetch;
    const a = new WebPushAdapter(
      {
        publicKey: raw.toString('base64url'),
        privateKeyPem: pem,
        subject: 'mailto:ops@example.test',
        timeoutMs: 1000,
      },
      fake,
    );
    const sub = { endpoint: 'https://push.example/s/1', keys: { p256dh: 'a', auth: 'b' } };
    expect((await a.send(sub, { idempotencyKey: 'k1' })).gone).toBeUndefined();
    expect(seen[0]!.body).toBeUndefined();
    expect((seen[0]!.headers as Record<string, string>).Authorization).toMatch(/^vapid t=.+, k=.+/);
    expect((await a.send(sub, { idempotencyKey: 'k2' })).gone).toBe(true);
    await expect(
      a.send({ ...sub, endpoint: 'http://push.example/x' }, { idempotencyKey: 'k3' }),
    ).rejects.toThrow(/https/);
  });
});

describe('simulators cannot be selected in production', () => {
  const prod = {
    ...baseEnv,
    NODE_ENV: 'production',
    SMS_PROVIDER: 'msg91',
    MSG91_AUTH_KEY: 'k'.repeat(24),
    MSG91_OTP_TEMPLATE_ID: 'tmpl123456',
    PUBLIC_BASE_URL: 'https://fin.example.org',
    CORS_ORIGINS: 'https://fin.example.org',
    JWT_SECRET: 'Zq8vK2mWp9xRt4LnB7cHy3Fd6Gs1JaEu5NoPiVb0',
    ENCRYPTION_KEY: Buffer.from('0123456789abcdef0123456789abcdeX').toString('base64'),
    TRUST_PROXY: '1',
    CREDIT_BUREAU_PROVIDER: 'http_generic',
    CREDIT_BUREAU_BASE_URL: 'https://bureau.example.in',
    CREDIT_BUREAU_API_KEY: 'k'.repeat(20),
    KYC_PROVIDER: 'http_generic',
    KYC_BASE_URL: 'https://kyc.example.in',
    KYC_API_KEY: 'k'.repeat(20),
    AA_PROVIDER: 'http_generic',
    AA_BASE_URL: 'https://aa.example.in',
    AA_API_KEY: 'k'.repeat(20),
    ESIGN_PROVIDER: 'http_generic',
    ESIGN_BASE_URL: 'https://esign.example.in',
    ESIGN_API_KEY: 'k'.repeat(20),
    MANDATE_PROVIDER: 'http_generic',
    MANDATE_BASE_URL: 'https://mandate.example.in',
    MANDATE_API_KEY: 'k'.repeat(20),
    OCR_PROVIDER: 'http_generic',
    OCR_BASE_URL: 'https://ocr.example.in',
    OCR_API_KEY: 'k'.repeat(20),
    KYC_WEBHOOK_SECRET: 'w'.repeat(32),
    LLM_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: 'k'.repeat(32),
  };
  it('rejects WHATSAPP_PROVIDER=simulator and PUSH_PROVIDER=simulator', () => {
    expect(() => validateEnv({ ...prod, WHATSAPP_PROVIDER: 'simulator' })).toThrow(
      /WHATSAPP_PROVIDER=simulator/,
    );
    expect(() => validateEnv({ ...prod, PUSH_PROVIDER: 'simulator' })).toThrow(
      /PUSH_PROVIDER=simulator/,
    );
  });
  it('accepts none (channel disabled) and requires credentials for the live adapters', () => {
    expect(
      validateEnv({ ...prod, WHATSAPP_PROVIDER: 'none', PUSH_PROVIDER: 'none' }).WHATSAPP_PROVIDER,
    ).toBe('none');
    expect(() => validateEnv({ ...prod, WHATSAPP_PROVIDER: 'cloud' })).toThrow(
      /WHATSAPP_ACCESS_TOKEN/,
    );
    expect(() => validateEnv({ ...prod, PUSH_PROVIDER: 'webpush' })).toThrow(/VAPID/);
  });
});
