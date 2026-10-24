import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { createHmac, hkdfSync } from 'node:crypto';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { CryptoService } from './crypto.service';

/** Normalised Indian mobile: 10 digits starting 6-9. Accepts +91 / 91 / 0 prefixes and separators. */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/[\s()-]/g, '').replace(/^\+/, '');
  const m = /^(?:91|0)?([6-9]\d{9})$/.exec(digits);
  if (!m) throw new BadRequestException('Invalid mobile number');
  return m[1]!;
}

@Injectable()
export class PiiService {
  private readonly blindKey: Buffer;

  constructor(
    private readonly crypto: CryptoService,
    @Inject(APP_ENV) env: Env,
  ) {
    this.blindKey = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(env.BLIND_INDEX_KEY ?? env.ENCRYPTION_KEY, 'base64'),
        Buffer.alloc(0),
        'pii-blind-index-v1',
        32,
      ),
    );
  }

  encrypt(v: string): string {
    return this.crypto.encrypt(v);
  }
  decrypt(v: string): string {
    return this.crypto.decrypt(v);
  }

  /** Deterministic keyed hash for equality lookups. Not reversible without the key. */
  blindIndex(value: string): string {
    return createHmac('sha256', this.blindKey).update(value.trim().toLowerCase()).digest('hex');
  }

  phone(raw: string): { normalized: string; encrypted: string; hash: string; last4: string } {
    const normalized = normalizePhone(raw);
    return {
      normalized,
      encrypted: this.encrypt(normalized),
      hash: this.blindIndex(normalized),
      last4: normalized.slice(-4),
    };
  }

  mask(last4: string): string {
    return `******${last4}`;
  }
}
