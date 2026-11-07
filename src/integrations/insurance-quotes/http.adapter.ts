import { isIP } from 'node:net';
import {
  type AdapterOutcome,
  type AdapterPlan,
  type InsurerContext,
  type InsuranceQuotePort,
  type QuoteCallContext,
  type QuoteInputs,
  type QuoteVertical,
  QuoteAdapterError,
} from './types';
import { QUOTE_VERTICALS } from './request-schemas';

/** Failure-count circuit breaker, one per insurer. Open => calls fail fast until `openMs` has passed (then one probe). */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  constructor(
    private readonly threshold = 5,
    private readonly openMs = 30_000,
    private readonly now: () => number = Date.now,
  ) {}
  get state(): 'closed' | 'open' | 'half-open' {
    if (this.failures < this.threshold) return 'closed';
    return this.now() - this.openedAt >= this.openMs ? 'half-open' : 'open';
  }
  allow(): boolean {
    if (this.state === 'open') return false;
    if (this.state === 'half-open') this.openedAt = this.now(); // let exactly one probe through per window
    return true;
  }
  success(): void {
    this.failures = 0;
  }
  failure(): void {
    this.failures++;
    if (this.failures >= this.threshold) this.openedAt = this.now();
  }
}

export type RequestMapper = (
  vertical: QuoteVertical,
  inputs: QuoteInputs,
  insurer: InsurerContext,
) => unknown;
export type ResponseMapper = (body: unknown, insurer: InsurerContext) => AdapterOutcome;

/** Default wire format = our canonical shape (money as decimal strings). Per-insurer mappers replace it via `config.mapper`. */
export const canonicalResponseMapper: ResponseMapper = (body) => {
  const b = body as { status?: string; reason?: string; plans?: unknown[] } | null;
  if (!b || typeof b !== 'object')
    throw new QuoteAdapterError('Insurer response was not an object', 'BAD_RESPONSE');
  if (b.status === 'DECLINED' || b.status === 'REFERRED')
    return { status: b.status, reason: String(b.reason ?? 'No reason supplied').slice(0, 300) };
  if (
    b.status !== 'QUOTED' ||
    !Array.isArray(b.plans) ||
    b.plans.length === 0 ||
    b.plans.length > 20
  )
    throw new QuoteAdapterError('Insurer response had no usable plans', 'BAD_RESPONSE');
  return { status: 'QUOTED', plans: b.plans.map(parsePlan) };
};

const money = (v: unknown, what: string): bigint => {
  if ((typeof v !== 'string' && typeof v !== 'number') || !/^\d{1,15}$/.test(String(v)))
    throw new QuoteAdapterError(`Bad money value for ${what}`, 'BAD_RESPONSE');
  return BigInt(v);
};
function parsePlan(raw: unknown): AdapterPlan {
  const p = raw as Record<string, unknown>;
  if (!p || typeof p.planCode !== 'string' || typeof p.planName !== 'string')
    throw new QuoteAdapterError('Plan is missing code or name', 'BAD_RESPONSE');
  const gstBps = Number(p.gstBps ?? 1800);
  if (!Number.isInteger(gstBps) || gstBps < 0 || gstBps > 4000)
    throw new QuoteAdapterError('Bad gstBps', 'BAD_RESPONSE');
  const arr = (x: unknown): Record<string, unknown>[] =>
    Array.isArray(x) ? (x as Record<string, unknown>[]) : [];
  return {
    planCode: p.planCode.slice(0, 80),
    planName: p.planName.slice(0, 160),
    sumInsuredMinor: p.sumInsuredMinor == null ? null : money(p.sumInsuredMinor, 'sumInsuredMinor'),
    termYears: p.termYears == null ? null : Number(p.termYears),
    basePremiumMinor: money(p.basePremiumMinor, 'basePremiumMinor'),
    gstBps,
    riders: arr(p.riders)
      .slice(0, 30)
      .map((r) => ({
        key: String(r.key).slice(0, 60),
        label: String(r.label).slice(0, 120),
        description: r.description ? String(r.description).slice(0, 300) : undefined,
        premiumMinor: money(r.premiumMinor, 'rider premium'),
        selected: r.selected === true,
      })),
    discounts: arr(p.discounts)
      .slice(0, 20)
      .map((d) => ({
        key: String(d.key).slice(0, 60),
        label: String(d.label).slice(0, 120),
        amountMinor: money(d.amountMinor, 'discount'),
      })),
    features:
      p.features && typeof p.features === 'object'
        ? (p.features as Record<string, unknown>)
        : undefined,
    responseRef: typeof p.responseRef === 'string' ? p.responseRef.slice(0, 120) : undefined,
    validUntil:
      typeof p.validUntil === 'string' && !Number.isNaN(Date.parse(p.validUntil))
        ? new Date(p.validUntil)
        : undefined,
  };
}

export interface HttpAdapterOptions {
  /** Resolves a PartnerIntegration.secretRef to the credential. Never logged. */
  resolveSecret: (ref: string) => string | undefined;
  /** Test hook: permit http:// and loopback hosts. Production never sets this. */
  allowInsecure?: boolean;
  fetchImpl?: typeof fetch;
  requestMappers?: Record<string, RequestMapper>;
  responseMappers?: Record<string, ResponseMapper>;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Production-shaped insurer adapter (adapter key `http`). Integration config (non-secret):
 *   endpoint (https URL, required), authScheme 'bearer' | 'header', authHeader (name for 'header'),
 *   retries (default 1; only on network errors, 429 and 5xx), breakerThreshold, breakerOpenMs,
 *   requestMapper / mapper (names of registered mapping hooks), verticals (optional allow-list).
 * The credential comes from `secretRef` via the secrets manager, never from config or code.
 */
export class GenericHttpQuoteAdapter implements InsuranceQuotePort {
  readonly key = 'http';
  readonly isSimulator = false;
  private readonly breakers = new Map<string, CircuitBreaker>();
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: HttpAdapterOptions) {
    this.fetchFn = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  supports(vertical: QuoteVertical): boolean {
    return (QUOTE_VERTICALS as readonly string[]).includes(vertical);
  }

  breakerFor(insurer: InsurerContext): CircuitBreaker {
    let b = this.breakers.get(insurer.partnerId);
    if (!b) {
      b = new CircuitBreaker(
        Number(insurer.config.breakerThreshold ?? 5),
        Number(insurer.config.breakerOpenMs ?? 30_000),
      );
      this.breakers.set(insurer.partnerId, b);
    }
    return b;
  }

  private endpoint(insurer: InsurerContext): URL {
    let url: URL;
    try {
      url = new URL(String(insurer.config.endpoint));
    } catch {
      throw new QuoteAdapterError('Insurer endpoint is not configured', 'UNAVAILABLE');
    }
    if (!this.opts.allowInsecure) {
      if (
        url.protocol !== 'https:' ||
        isIP(url.hostname) !== 0 ||
        /^(localhost|.*\.local|.*\.internal)$/i.test(url.hostname)
      )
        throw new QuoteAdapterError(
          'Insurer endpoint must be a public https hostname',
          'UNAVAILABLE',
        );
    }
    return url;
  }

  async quote(
    vertical: QuoteVertical,
    inputs: QuoteInputs,
    insurer: InsurerContext,
    ctx: QuoteCallContext,
  ): Promise<AdapterOutcome> {
    const allowed = insurer.config.verticals;
    if (Array.isArray(allowed) && !allowed.includes(vertical))
      return { status: 'DECLINED', reason: 'Insurer does not quote this product' };
    const url = this.endpoint(insurer);
    const breaker = this.breakerFor(insurer);
    if (!breaker.allow()) throw new QuoteAdapterError('Insurer circuit is open', 'CIRCUIT_OPEN');

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
      'idempotency-key': ctx.idempotencyKey,
    };
    if (insurer.secretRef) {
      const secret = this.opts.resolveSecret(insurer.secretRef);
      if (!secret) throw new QuoteAdapterError('Insurer credential is not available', 'AUTH');
      if (insurer.config.authScheme === 'header')
        headers[String(insurer.config.authHeader ?? 'x-api-key').toLowerCase()] = secret;
      else headers.authorization = `Bearer ${secret}`;
    }
    const mapReq = this.opts.requestMappers?.[String(insurer.config.requestMapper ?? '')];
    const body = JSON.stringify(mapReq ? mapReq(vertical, inputs, insurer) : { vertical, inputs });
    const mapRes =
      this.opts.responseMappers?.[String(insurer.config.mapper ?? '')] ?? canonicalResponseMapper;
    const maxRetries = Math.min(2, Math.max(0, Number(insurer.config.retries ?? 1)));

    let lastErr: QuoteAdapterError | undefined;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (ctx.signal.aborted)
        throw new QuoteAdapterError('Insurer did not respond in time', 'TIMEOUT');
      try {
        const res = await this.fetchFn(url, {
          method: 'POST',
          headers,
          body,
          signal: ctx.signal,
          redirect: 'error',
        });
        if (res.status === 401 || res.status === 403) {
          breaker.failure();
          throw new QuoteAdapterError('Insurer rejected our credentials', 'AUTH');
        }
        if (res.status === 429 || res.status >= 500) {
          lastErr = new QuoteAdapterError(`Insurer returned ${res.status}`, 'UNAVAILABLE');
          breaker.failure();
          await this.sleep(100 * 2 ** attempt);
          continue; // idempotent read: safe to retry
        }
        if (!res.ok) {
          breaker.failure();
          throw new QuoteAdapterError(`Insurer returned ${res.status}`, 'BAD_RESPONSE');
        }
        const text = await res.text();
        if (text.length > 1_000_000)
          throw new QuoteAdapterError('Insurer response too large', 'BAD_RESPONSE');
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          throw new QuoteAdapterError('Insurer response was not JSON', 'BAD_RESPONSE');
        }
        const out = mapRes(json, insurer);
        breaker.success();
        return out;
      } catch (e) {
        if (e instanceof QuoteAdapterError) {
          if (e.code === 'BAD_RESPONSE' || e.code === 'AUTH') throw e;
          lastErr = e;
          continue;
        }
        if (ctx.signal.aborted)
          throw new QuoteAdapterError('Insurer did not respond in time', 'TIMEOUT');
        breaker.failure();
        lastErr = new QuoteAdapterError('Could not reach the insurer', 'UNAVAILABLE');
        await this.sleep(100 * 2 ** attempt);
      }
    }
    throw lastErr ?? new QuoteAdapterError('Insurer unavailable', 'UNAVAILABLE');
  }
}

/** Default secret lookup: env var QUOTE_SECRET_<REF> (ref upper-cased, non-alphanumerics => "_"). Mount from the secrets manager. */
export function envSecretResolver(
  env: NodeJS.ProcessEnv = process.env,
): (ref: string) => string | undefined {
  return (ref) => env[`QUOTE_SECRET_${ref.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`];
}
