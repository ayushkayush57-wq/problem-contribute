import { CryptoService, safeEqual, sha256Hex } from '../../src/common/crypto/crypto.service';
import { validateEnv } from '../../src/config/env';

const env = validateEnv({
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_SECRET: 'x'.repeat(40),
  ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
});

describe('CryptoService', () => {
  const c = new CryptoService(env);

  it('round-trips and uses a fresh IV each time', () => {
    const a = c.encrypt('secret');
    expect(c.decrypt(a)).toBe('secret');
    expect(c.encrypt('secret')).not.toBe(a);
    expect(a).not.toContain('secret');
  });

  it('detects tampering', () => {
    const parts = c.encrypt('secret').split('.');
    parts[4] = Buffer.from('tampered').toString('base64url');
    expect(() => c.decrypt(parts.join('.'))).toThrow();
  });

  it('safeEqual / sha256Hex', () => {
    expect(safeEqual('a', 'a')).toBe(true);
    expect(safeEqual('a', 'b')).toBe(false);
    expect(sha256Hex('a')).toHaveLength(64);
  });
});
