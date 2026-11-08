/**
 * Cache / rate-limit abstraction. Two implementations: in-process memory (default, dev/test, single instance) and Redis
 * (selected by REDIS_URL, shared across instances). Callers must behave identically on both, so everything here is
 * best-effort: a cache miss or a Redis outage never changes a result, only how fast it is produced.
 */
export interface HitResult {
  totalHits: number;
  /** ms until the counting window resets */
  ttlMs: number;
  blocked: boolean;
  /** ms until the block lifts (0 when not blocked) */
  blockMs: number;
}

export interface CachePort {
  readonly kind: 'redis' | 'memory';
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  del(key: string): Promise<void>;
  /** Removes every key that starts with `prefix`. */
  delPrefix(prefix: string): Promise<void>;
  /**
   * Atomic fixed-window counter used for rate limiting: counts a hit, starts the window on the first one and,
   * once `limit` is exceeded, optionally starts a block window of `blockMs`.
   */
  hit(key: string, ttlMs: number, limit: number, blockMs: number): Promise<HitResult>;
  /** True when the backing store answers. Memory is always up. */
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

export const CACHE_PORT = Symbol('CACHE_PORT');

// ───────── value codec: JSON that round-trips bigint and Date ─────────

export function encodeValue(v: unknown): string {
  return JSON.stringify(v, function (this: Record<string, unknown>, key: string, val: unknown) {
    const raw = this[key];
    if (typeof raw === 'bigint') return { $big: raw.toString() };
    if (raw instanceof Date) return { $date: raw.toISOString() };
    return val;
  });
}

export function decodeValue<T>(s: string): T {
  return JSON.parse(s, (_k, val: unknown) => {
    if (val && typeof val === 'object') {
      const o = val as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.length === 1 && typeof o.$big === 'string') return BigInt(o.$big);
      if (keys.length === 1 && typeof o.$date === 'string') return new Date(o.$date);
    }
    return val;
  }) as T;
}
