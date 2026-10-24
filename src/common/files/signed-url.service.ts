import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { STORAGE_PORT, StoragePort } from '../../integrations/ports';

/** Short-lived, tamper-proof download links for private objects. The token itself is the authorisation. */
@Injectable()
export class SignedUrlService {
  private readonly key: Buffer;

  constructor(
    @Inject(APP_ENV) private readonly env: Env,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {
    this.key = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(env.ENCRYPTION_KEY, 'base64'),
        Buffer.alloc(0),
        'file-url-v1',
        32,
      ),
    );
  }

  sign(o: { key: string; filename: string; mime: string; actorId: string }): {
    url: string;
    expiresInSeconds: number;
  } {
    const exp = Math.floor(Date.now() / 1000) + this.env.FILE_URL_TTL_SECONDS;
    const body = Buffer.from(
      JSON.stringify({ k: o.key, e: exp, f: o.filename, m: o.mime, a: o.actorId }),
    ).toString('base64url');
    const sig = createHmac('sha256', this.key).update(body).digest('base64url');
    return {
      url: `${this.env.PUBLIC_BASE_URL}/api/v1/files/${body}.${sig}`,
      expiresInSeconds: this.env.FILE_URL_TTL_SECONDS,
    };
  }

  async read(token: string): Promise<{ data: Buffer; filename: string; mime: string }> {
    const [body, sig] = token.split('.');
    if (!body || !sig) throw new NotFoundException();
    const expected = createHmac('sha256', this.key).update(body).digest();
    const given = Buffer.from(sig, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      throw new NotFoundException();
    let c: { k: string; e: number; f: string; m: string };
    try {
      c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      throw new NotFoundException();
    }
    if (c.e < Date.now() / 1000) throw new NotFoundException();
    try {
      return { data: await this.storage.get(c.k), filename: c.f, mime: c.m };
    } catch {
      throw new NotFoundException();
    }
  }
}
