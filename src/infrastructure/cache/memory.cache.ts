import { CachePort, HitResult } from './cache.port';

interface Entry {
  value: string;
  expires: number;
}
interface Counter {
  hits: number;
  expires: number;
  blockedUntil: number;
}

/** In-process implementation. Bounded, expiring, and the exact reference behaviour for the Redis one. */
export class MemoryCache implements CachePort {
  readonly kind = 'memory' as const;
  private readonly data = new Map<string, Entry>();
  private readonly counters = new Map<string, Counter>();

  constructor(
    private readonly maxEntries = 5000,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): Promise<string | null> {
    const e = this.data.get(key);
    if (!e) return Promise.resolve(null);
    if (e.expires <= this.now()) {
      this.data.delete(key);
      return Promise.resolve(null);
    }
    return Promise.resolve(e.value);
  }

  set(key: string, value: string, ttlMs: number): Promise<void> {
    if (ttlMs <= 0) return Promise.resolve();
    if (this.data.size >= this.maxEntries && !this.data.has(key)) this.sweep();
    this.data.set(key, { value, expires: this.now() + ttlMs });
    return Promise.resolve();
  }

  del(key: string): Promise<void> {
    this.data.delete(key);
    return Promise.resolve();
  }

  delPrefix(prefix: string): Promise<void> {
    for (const k of [...this.data.keys()]) if (k.startsWith(prefix)) this.data.delete(k);
    return Promise.resolve();
  }

  hit(key: string, ttlMs: number, limit: number, blockMs: number): Promise<HitResult> {
    const t = this.now();
    let c = this.counters.get(key);
    if (c && c.blockedUntil > t) {
      return Promise.resolve({
        totalHits: c.hits,
        ttlMs: Math.max(0, c.expires - t),
        blocked: true,
        blockMs: c.blockedUntil - t,
      });
    }
    if (!c || c.expires <= t) {
      if (this.counters.size >= this.maxEntries) this.sweepCounters(t);
      c = { hits: 0, expires: t + ttlMs, blockedUntil: 0 };
      this.counters.set(key, c);
    }
    c.hits++;
    if (c.hits > limit) {
      if (blockMs > 0) c.blockedUntil = t + blockMs;
      return Promise.resolve({
        totalHits: c.hits,
        ttlMs: Math.max(0, c.expires - t),
        blocked: true,
        blockMs: blockMs > 0 ? blockMs : 0,
      });
    }
    return Promise.resolve({
      totalHits: c.hits,
      ttlMs: Math.max(0, c.expires - t),
      blocked: false,
      blockMs: 0,
    });
  }

  ping(): Promise<boolean> {
    return Promise.resolve(true);
  }
  close(): Promise<void> {
    return Promise.resolve();
  }

  private sweep(): void {
    const t = this.now();
    for (const [k, e] of this.data) if (e.expires <= t) this.data.delete(k);
    if (this.data.size >= this.maxEntries) this.data.clear(); // crude but bounded; entries are cheap to rebuild
  }
  private sweepCounters(t: number): void {
    for (const [k, c] of this.counters)
      if (c.expires <= t && c.blockedUntil <= t) this.counters.delete(k);
    if (this.counters.size >= this.maxEntries) this.counters.clear();
  }
}
