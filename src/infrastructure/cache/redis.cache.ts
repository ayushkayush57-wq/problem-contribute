import { Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { CachePort, HitResult } from './cache.port';
import { MemoryCache } from './memory.cache';

/** The slice of ioredis this class uses; tests pass a fake. */
export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'PX', ttlMs: number): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  scan(
    cursor: string,
    match: 'MATCH',
    pattern: string,
    count: 'COUNT',
    n: number,
  ): Promise<[string, string[]]>;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
  ping(): Promise<string>;
  quit(): Promise<unknown>;
}

/** Atomic fixed window: INCR, expire on the first hit, optionally start a block window once the limit is exceeded. */
export const HIT_SCRIPT = `
local blocked = redis.call('PTTL', KEYS[2])
if blocked > 0 then
  return {tonumber(redis.call('GET', KEYS[1]) or '0'), redis.call('PTTL', KEYS[1]), 1, blocked}
end
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
if hits > tonumber(ARGV[2]) then
  local block = tonumber(ARGV[3])
  if block > 0 then
    redis.call('SET', KEYS[2], '1', 'PX', block)
    return {hits, ttl, 1, block}
  end
  return {hits, ttl, 1, 0}
end
return {hits, ttl, 0, 0}
`;

const globEscape = (s: string): string => s.replace(/[\\*?[\]]/g, '\\$&');

/**
 * Redis implementation. If Redis is unreachable it degrades to the in-memory implementation and logs it (once per 30 s):
 * availability over strictness for a cache and a rate limiter. It is never used for authorisation decisions.
 */
export class RedisCache implements CachePort {
  readonly kind = 'redis' as const;
  private readonly log = new Logger('Cache');
  private readonly fallback = new MemoryCache();
  private lastWarn = 0;
  /** Calls served from the fallback because Redis failed; exposed on the readiness endpoint. */
  degradedCount = 0;

  constructor(
    private readonly redis: RedisLike,
    private readonly prefix = 'fin',
  ) {}

  static connect(url: string, prefix = 'fin'): RedisCache {
    const client = new Redis(url, {
      maxRetriesPerRequest: 1,
      // commands issued while the first connection is still opening wait briefly instead of failing; commandTimeout
      // bounds every call so an unreachable Redis degrades quickly rather than hanging requests
      enableOfflineQueue: true,
      commandTimeout: 1000,
      connectTimeout: 2000,
    });
    client.on('error', () => undefined); // surfaced per call below, not as unhandled events
    return new RedisCache(client as unknown as RedisLike, prefix);
  }

  private k(key: string): string {
    return `${this.prefix}:${key}`;
  }

  private degrade(e: unknown): void {
    this.degradedCount++;
    if (Date.now() - this.lastWarn > 30_000) {
      this.lastWarn = Date.now();
      this.log.error(
        `Redis unavailable (${e instanceof Error ? e.message : 'error'}); using per-process cache and limits until it recovers`,
      );
    }
  }

  async get(key: string): Promise<string | null> {
    try {
      return await this.redis.get(this.k(key));
    } catch (e) {
      this.degrade(e);
      return this.fallback.get(key);
    }
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    if (ttlMs <= 0) return;
    try {
      await this.redis.set(this.k(key), value, 'PX', Math.ceil(ttlMs));
    } catch (e) {
      this.degrade(e);
      await this.fallback.set(key, value, ttlMs);
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.redis.del(this.k(key));
    } catch (e) {
      this.degrade(e);
    }
    await this.fallback.del(key);
  }

  async delPrefix(prefix: string): Promise<void> {
    await this.fallback.delPrefix(prefix);
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.redis.scan(
          cursor,
          'MATCH',
          `${globEscape(this.k(prefix))}*`,
          'COUNT',
          200,
        );
        cursor = next;
        if (keys.length) await this.redis.del(...keys);
      } while (cursor !== '0');
    } catch (e) {
      this.degrade(e);
    }
  }

  async hit(key: string, ttlMs: number, limit: number, blockMs: number): Promise<HitResult> {
    const k = this.k(`rl:${key}`);
    try {
      const [hits, pttl, blocked, blockLeft] = (await this.redis.eval(
        HIT_SCRIPT,
        2,
        k,
        `${k}:blk`,
        ttlMs,
        limit,
        blockMs,
      )) as [number, number, number, number];
      return {
        totalHits: Number(hits),
        ttlMs: Math.max(0, Number(pttl)),
        blocked: Number(blocked) === 1,
        blockMs: Math.max(0, Number(blockLeft)),
      };
    } catch (e) {
      this.degrade(e);
      return this.fallback.hit(key, ttlMs, limit, blockMs);
    }
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.redis.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
