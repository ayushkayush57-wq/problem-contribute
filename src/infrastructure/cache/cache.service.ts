import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { TtlCache } from '../../common/utils/ttl-cache';
import { CACHE_PORT, CachePort, decodeValue, encodeValue } from './cache.port';

/**
 * Same API as TtlCache, plus a shared second level. Without Redis it IS a TtlCache (no extra work, identical
 * behaviour). With Redis, a miss in this process asks Redis before loading, and a load is written back so other
 * instances reuse it. `clear()` empties both levels.
 */
export class SharedTtlCache<V> {
  private readonly l1: TtlCache<V>;

  constructor(
    private readonly port: CachePort,
    private readonly ns: string,
    private readonly ttlMs: number,
    maxEntries = 500,
  ) {
    this.l1 = new TtlCache<V>(ttlMs, maxEntries);
  }

  getOrLoad(key: string, load: () => Promise<V>): Promise<V> {
    if (this.port.kind !== 'redis') return this.l1.getOrLoad(key, load);
    return this.l1.getOrLoad(key, async () => {
      const k = `${this.ns}:${key}`;
      try {
        const hit = await this.port.get(k);
        if (hit !== null) return decodeValue<V>(hit);
      } catch {
        /* a bad or unreachable shared entry is just a miss */
      }
      const value = await load();
      try {
        await this.port.set(k, encodeValue(value), this.ttlMs);
      } catch {
        /* caching is best effort */
      }
      return value;
    });
  }

  clear(): void {
    this.l1.clear();
    if (this.port.kind === 'redis') void this.port.delPrefix(`${this.ns}:`).catch(() => undefined);
  }
}

/** Plugs the shared limiter into @nestjs/throttler. Only used when Redis is configured; otherwise Nest's own store runs. */
export class CacheThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly port: CachePort) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const r = await this.port.hit(`${throttlerName}:${key}`, ttl, limit, blockDuration);
    return {
      totalHits: r.totalHits,
      timeToExpire: Math.max(0, Math.ceil(r.ttlMs / 1000)),
      isBlocked: r.blocked,
      timeToBlockExpire: Math.ceil(r.blockMs / 1000),
    };
  }
}

@Injectable()
export class CacheService implements OnModuleDestroy {
  constructor(@Inject(CACHE_PORT) readonly port: CachePort) {}

  get kind(): 'redis' | 'memory' {
    return this.port.kind;
  }

  async getJson<T>(key: string): Promise<T | undefined> {
    try {
      const s = await this.port.get(key);
      return s === null ? undefined : decodeValue<T>(s);
    } catch {
      return undefined;
    }
  }

  async setJson(key: string, value: unknown, ttlMs: number): Promise<void> {
    try {
      await this.port.set(key, encodeValue(value), ttlMs);
    } catch {
      /* best effort */
    }
  }

  del(key: string): Promise<void> {
    return this.port.del(key).catch(() => undefined);
  }

  shared<V>(ns: string, ttlMs: number, maxEntries = 500): SharedTtlCache<V> {
    return new SharedTtlCache<V>(this.port, ns, ttlMs, maxEntries);
  }

  ping(): Promise<boolean> {
    return this.port.ping();
  }

  async onModuleDestroy(): Promise<void> {
    await this.port.close();
  }
}
