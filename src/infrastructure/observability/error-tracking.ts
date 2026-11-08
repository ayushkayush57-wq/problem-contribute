import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';

/** Where unexpected (5xx) errors go for triage. A port, so the vendor can change without touching callers. */
export interface ErrorTrackerPort {
  readonly enabled: boolean;
  capture(error: unknown, ctx?: ErrorContext): void;
  flush(timeoutMs?: number): Promise<void>;
}
export const ERROR_TRACKER = Symbol('ERROR_TRACKER');

export interface ErrorContext {
  requestId?: string;
  /** Route PATTERN (never the URL with ids), method and status only. */
  route?: string;
  method?: string;
  status?: number;
  /** Queue name for job failures. */
  job?: string;
}

// ───────── PII scrubbing ─────────
const PATTERNS: [RegExp, string][] = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, '[pan]'],
  [/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, '[aadhaar]'],
  [/(?:\+?91[ -]?)?\b[6-9]\d{4}[ -]?\d{5}\b/g, '[phone]'],
  [/\b\d{12,19}\b/g, '[number]'],
  [/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '[credential]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[jwt]'],
  [/\b[0-9a-f]{32,}\b/gi, '[token]'],
  [/(otp|code|token|secret|password|pan|dob)(["'\s:=]+)[^\s"',}]+/gi, '$1$2[redacted]'],
];

export function scrubString(s: string): string {
  let out = s.length > 2000 ? `${s.slice(0, 2000)}...` : s;
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

/** Message and stack only, scrubbed. No request bodies, headers, cookies, query strings or user objects, ever. */
export function scrubError(e: unknown): { type: string; value: string; stack?: string } {
  if (e instanceof Error)
    return {
      type: e.name,
      value: scrubString(e.message),
      stack: e.stack ? scrubString(e.stack.split('\n').slice(0, 25).join('\n')) : undefined,
    };
  return { type: 'NonError', value: scrubString(typeof e === 'string' ? e : 'non-error thrown') };
}

export class NoopErrorTracker implements ErrorTrackerPort {
  readonly enabled = false;
  capture(): void {
    /* off by default */
  }
  flush(): Promise<void> {
    return Promise.resolve();
  }
}

export interface ParsedDsn {
  endpoint: string;
  publicKey: string;
}
export function parseDsn(dsn: string): ParsedDsn {
  const u = new URL(dsn);
  const project = u.pathname.split('/').filter(Boolean).pop();
  if (!u.username || !project) throw new Error('invalid SENTRY_DSN');
  const base = u.pathname.split('/').filter(Boolean).slice(0, -1).join('/');
  return {
    endpoint: `${u.protocol}//${u.host}${base ? `/${base}` : ''}/api/${project}/envelope/`,
    publicKey: u.username,
  };
}

type Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number }>;

/**
 * Sentry-compatible envelope sender (works with Sentry, GlitchTip, self-hosted). No SDK dependency: one small, bounded,
 * fire-and-forget HTTPS POST per event. Rate-limited so an error storm cannot flood the tracker or the event loop.
 */
@Injectable()
export class SentryErrorTracker implements ErrorTrackerPort {
  readonly enabled = true;
  private readonly log = new Logger('ErrorTracking');
  private readonly dsn: ParsedDsn;
  private pending = new Set<Promise<void>>();
  private windowStart = 0;
  private inWindow = 0;
  dropped = 0;

  constructor(
    dsn: string,
    private readonly environment: string,
    private readonly release: string | undefined,
    private readonly doFetch: Fetch = (url, init) => fetch(url, init),
    private readonly maxPerMinute = 30,
  ) {
    this.dsn = parseDsn(dsn);
  }

  /** The exact payload that would be sent; exported for tests (this is what the scrubbing guarantee is about). */
  buildEvent(error: unknown, ctx: ErrorContext = {}): Record<string, unknown> {
    const ex = scrubError(error);
    return {
      event_id: randomUUID().replace(/-/g, ''),
      timestamp: Date.now() / 1000,
      platform: 'node',
      level: 'error',
      environment: this.environment,
      ...(this.release ? { release: this.release } : {}),
      server_name: hostname(),
      exception: {
        values: [
          {
            type: ex.type,
            value: ex.value,
            stacktrace: ex.stack
              ? { frames: [{ filename: 'stack', function: ex.stack }] }
              : undefined,
          },
        ],
      },
      tags: {
        ...(ctx.requestId ? { request_id: ctx.requestId } : {}),
        ...(ctx.route ? { route: ctx.route } : {}),
        ...(ctx.method ? { method: ctx.method } : {}),
        ...(ctx.status ? { status: String(ctx.status) } : {}),
        ...(ctx.job ? { job: ctx.job } : {}),
      },
      // explicitly no user, request, extra or breadcrumbs
      sdk: { name: 'fincaploan.minimal', version: '1' },
    };
  }

  capture(error: unknown, ctx: ErrorContext = {}): void {
    const now = Date.now();
    if (now - this.windowStart > 60_000) {
      this.windowStart = now;
      this.inWindow = 0;
    }
    if (++this.inWindow > this.maxPerMinute) {
      this.dropped++;
      return;
    }
    const event = this.buildEvent(error, ctx);
    const body = [
      JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() }),
      JSON.stringify({ type: 'event' }),
      JSON.stringify(event),
    ].join('\n');
    const p = this.doFetch(this.dsn.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=fincaploan/1, sentry_key=${this.dsn.publicKey}`,
      },
      body,
      signal: AbortSignal.timeout(3000),
    })
      .then((r) => {
        if (!r.ok) this.log.warn(`error tracker answered ${r.status}`);
      })
      .catch(() => this.log.warn('error tracker unreachable'))
      .finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  async flush(timeoutMs = 2000): Promise<void> {
    await Promise.race([
      Promise.allSettled([...this.pending]),
      new Promise((r) => setTimeout(r, timeoutMs)),
    ]);
  }
}
