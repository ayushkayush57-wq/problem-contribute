import { validateEnv } from '../../src/config/env';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_SECRET: 'x'.repeat(40),
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

describe('validateEnv', () => {
  it('allows password-only staff login outside production only', () => {
    expect(validateEnv({ ...base }).DEV_STAFF_PASSWORD_ONLY).toBe(false);
    expect(validateEnv({ ...base, DEV_STAFF_PASSWORD_ONLY: 'true' }).DEV_STAFF_PASSWORD_ONLY).toBe(
      true,
    );
  });

  it('shows sample products by default only in development', () => {
    expect(validateEnv({ ...base }).PUBLIC_INCLUDE_SAMPLES).toBe(true);
    expect(validateEnv({ ...base, NODE_ENV: 'development' }).PUBLIC_INCLUDE_SAMPLES).toBe(true);
    expect(validateEnv({ ...base, NODE_ENV: 'test' }).PUBLIC_INCLUDE_SAMPLES).toBe(false);
    expect(
      validateEnv({ ...base, NODE_ENV: 'development', PUBLIC_INCLUDE_SAMPLES: 'false' })
        .PUBLIC_INCLUDE_SAMPLES,
    ).toBe(false);
  });

  it('applies defaults', () => {
    const env = validateEnv(base);
    expect(env.PORT).toBe(3000);
    expect(env.SWAGGER_ENABLED).toBe(false);
    expect(env.CORS_ORIGINS).toEqual([]);
  });

  it('rejects missing DATABASE_URL', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
  });

  it('rejects weak secrets', () => {
    expect(() => validateEnv({ ...base, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
    expect(() => validateEnv({ ...base, ENCRYPTION_KEY: 'abc' })).toThrow(/ENCRYPTION_KEY/);
  });

  describe('production guard rails', () => {
    const prod = {
      ...base,
      JWT_SECRET: Buffer.from('prod-grade-random-material-0123456789abcdef!!').toString('base64'),
      ENCRYPTION_KEY: Buffer.from('0123456789abcdef0123456789abcdeF').toString('base64'),
      NODE_ENV: 'production',
      // regulated-vendor adapters: simulators are refused in production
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
      PUBLIC_BASE_URL: 'https://www.example.in',
      CORS_ORIGINS: 'https://www.example.in',
      TRUST_PROXY: '1',
      // production refuses the SMS simulator, so a sane config names a real provider
      SMS_PROVIDER: 'msg91',
      MSG91_AUTH_KEY: 'k'.repeat(24),
      MSG91_OTP_TEMPLATE_ID: 'tmpl0123456789',
    };
    it('accepts a sane production config', () => {
      expect(() => validateEnv(prod)).not.toThrow();
    });
    it.each([
      [{ SWAGGER_ENABLED: 'true' }, /SWAGGER_ENABLED/],
      [{ PUBLIC_BASE_URL: 'http://www.example.in' }, /PUBLIC_BASE_URL/],
      [{ CORS_ORIGINS: '' }, /CORS_ORIGINS/],
      [{ CORS_ORIGINS: '*' }, /CORS_ORIGINS/],
      [{ CORS_ORIGINS: 'http://insecure.example.in' }, /CORS_ORIGINS/],
      [{ JWT_SECRET: 'replace-with-at-least-32-random-characters' }, /placeholder/],
      [{ ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') }, /entropy/],
      [{ TRUST_PROXY: '0' }, /TRUST_PROXY/],
      [{ PUBLIC_INCLUDE_SAMPLES: 'true' }, /PUBLIC_INCLUDE_SAMPLES/],
      [{ SMS_PROVIDER: 'simulator' }, /SMS_PROVIDER=simulator/],
      [{ DEV_STAFF_PASSWORD_ONLY: 'true' }, /DEV_STAFF_PASSWORD_ONLY/],
      [{ MSG91_AUTH_KEY: undefined }, /MSG91_AUTH_KEY/],
      [{ JWT_SECRET: 'please-changeme-' + 'a'.repeat(30) }, /placeholder/],
      [{ JWT_SECRET: 'my-dev-secret-' + 'a'.repeat(30) }, /placeholder/],
      [{ ENCRYPTION_KEY: Buffer.alloc(32, 0).toString('base64') }, /entropy/],
      [{ CORS_ORIGINS: 'https://ok.example.in,*' }, /CORS_ORIGINS/],
    ])('rejects %j in production', (override, re) => {
      expect(() => validateEnv({ ...prod, ...override })).toThrow(re);
    });
  });

  it('reports every unsafe production setting at once, not just the first', () => {
    const bad = {
      ...base,
      NODE_ENV: 'production',
      SWAGGER_ENABLED: 'true',
      PUBLIC_BASE_URL: 'http://x.example',
      CORS_ORIGINS: '*',
    };
    expect(() => validateEnv(bad)).toThrow(/SWAGGER_ENABLED.*PUBLIC_BASE_URL.*CORS_ORIGINS/s);
  });

  it('parses CORS list', () => {
    expect(
      validateEnv({ ...base, CORS_ORIGINS: 'https://a.in, https://b.in' }).CORS_ORIGINS,
    ).toEqual(['https://a.in', 'https://b.in']);
  });
});
