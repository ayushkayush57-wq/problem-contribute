import { Inject, Injectable } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';

const KEY_ID = /^[a-z0-9_-]{1,16}$/;

/**
 * AES-256-GCM with key ids so keys can be rotated without downtime.
 * Format v2: v2.<keyId>.<iv>.<tag>.<ciphertext> (base64url parts).
 * Legacy v1 (no key id) is still readable: GCM authentication tells us which key it was written with.
 * Encrypt always uses the current key; retired keys are decrypt-only until `rotate-keys` has re-encrypted everything.
 */
@Injectable()
export class CryptoService {
  readonly currentId: string;
  private readonly keys = new Map<string, Buffer>();

  constructor(@Inject(APP_ENV) env: Env) {
    this.currentId = env.ENCRYPTION_KEY_ID;
    this.keys.set(this.currentId, Buffer.from(env.ENCRYPTION_KEY, 'base64'));
    for (const entry of (env.ENCRYPTION_KEYS_RETIRED ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)) {
      const [id, b64] = entry.split(':');
      if (!id || !KEY_ID.test(id) || !b64 || Buffer.from(b64, 'base64').length !== 32)
        throw new Error('ENCRYPTION_KEYS_RETIRED entries must be <id>:<base64 of 32 bytes>');
      if (this.keys.has(id)) throw new Error(`Duplicate encryption key id "${id}"`);
      this.keys.set(id, Buffer.from(b64, 'base64'));
    }
  }

  get retiredKeyIds(): string[] {
    return [...this.keys.keys()].filter((k) => k !== this.currentId);
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.keys.get(this.currentId)!, iv);
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return ['v2', this.currentId, iv, cipher.getAuthTag(), ct]
      .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
      .join('.');
  }

  private open(key: Buffer, iv: string, tag: string, ct: string): string {
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  }

  decrypt(payload: string): string {
    const parts = payload.split('.');
    if (parts[0] === 'v2' && parts.length === 5) {
      const key = this.keys.get(parts[1]!);
      if (!key) throw new Error(`Unknown encryption key id "${parts[1]}"`);
      return this.open(key, parts[2]!, parts[3]!, parts[4]!);
    }
    if (parts[0] === 'v1' && parts.length === 4) {
      for (const key of this.keys.values()) {
        try {
          return this.open(key, parts[1]!, parts[2]!, parts[3]!);
        } catch {
          /* try the next key */
        }
      }
      throw new Error('No configured key can decrypt this value');
    }
    throw new Error('Unsupported ciphertext format');
  }

  /** True when the value is not encrypted with the current key (legacy v1 counts as needing rotation). */
  needsRotation(payload: string): boolean {
    const parts = payload.split('.');
    return !(parts[0] === 'v2' && parts[1] === this.currentId);
  }

  /** Re-encrypts under the current key; returns the same string if already current. */
  rotate(payload: string): string {
    return this.needsRotation(payload) ? this.encrypt(this.decrypt(payload)) : payload;
  }
}

export const sha256Hex = (v: string): string => createHash('sha256').update(v).digest('hex');
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
