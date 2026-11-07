import { createPrivateKey, createSign, KeyObject } from 'node:crypto';
import { PushPort, PushSubscriptionData } from '../ports';

export interface WebPushConfig {
  /** base64url uncompressed P-256 public key (65 bytes) */
  publicKey: string;
  /** PKCS8 PEM private key (ES256) */
  privateKeyPem: string;
  /** mailto: or https: contact for the push service operator */
  subject: string;
  timeoutMs: number;
}

const b64u = (b: Buffer): string => b.toString('base64url');

/** DER ECDSA signature -> raw r||s (64 bytes) as JWS ES256 requires. */
export function derToJose(der: Buffer): Buffer {
  let o = 2;
  if (der[1]! & 0x80) o += der[1]! & 0x7f;
  const read = (): Buffer => {
    const len = der[o + 1]!;
    let v = der.subarray(o + 2, o + 2 + len);
    o += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.subarray(1);
    return Buffer.concat([Buffer.alloc(32 - v.length), v]);
  };
  const r = read();
  const s = read();
  return Buffer.concat([r, s]);
}

/**
 * Web Push (RFC 8030) with VAPID (RFC 8292). Production-shaped skeleton: sends payload-less pushes, so no message
 * encryption (RFC 8291) is needed and no content ever transits the push service; the service worker shows a generic
 * "you have an update" notification and the app shows the real inbox once opened and signed in.
 */
export class WebPushAdapter implements PushPort {
  readonly provider = 'webpush-vapid';
  readonly isSimulator = false;
  readonly publicKey: string;
  private readonly key: KeyObject;

  constructor(
    private readonly cfg: WebPushConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.publicKey = cfg.publicKey;
    this.key = createPrivateKey(cfg.privateKeyPem);
  }

  vapidJwt(audience: string, now = Date.now()): string {
    const head = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const body = b64u(
      Buffer.from(
        JSON.stringify({
          aud: audience,
          exp: Math.floor(now / 1000) + 12 * 3600,
          sub: this.cfg.subject,
        }),
      ),
    );
    const sig = createSign('SHA256').update(`${head}.${body}`).sign(this.key);
    return `${head}.${body}.${b64u(derToJose(sig))}`;
  }

  async send(
    sub: PushSubscriptionData,
    ctx: { idempotencyKey: string; ttlSeconds?: number },
  ): Promise<{ providerRef: string; gone?: boolean }> {
    const url = new URL(sub.endpoint);
    if (url.protocol !== 'https:') throw new Error('push endpoint must be https');
    const res = await this.fetchImpl(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `vapid t=${this.vapidJwt(url.origin)}, k=${this.cfg.publicKey}`,
        TTL: String(ctx.ttlSeconds ?? 86_400),
        Urgency: 'normal',
        Topic: ctx.idempotencyKey.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'fincaploan',
        'Content-Length': '0',
      },
      signal: AbortSignal.timeout(this.cfg.timeoutMs),
    });
    if (res.status === 404 || res.status === 410) return { providerRef: 'gone', gone: true };
    if (!res.ok) throw new Error(`push service responded ${res.status}`);
    return { providerRef: res.headers.get('location') ?? `push-${res.status}` };
  }
}
