import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { ThrottlerStorageService } from '@nestjs/throttler';
import Redis from 'ioredis';

/**
 * Atomic fixed-window counter shared by every API instance. One script call per request:
 * INCR, set expiry on the first hit, and (optionally) start a block window once the limit is exceeded.
 */
const SCRIPT = `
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

/**
 * Redis-backed limiter. If Redis is unreachable it degrades to per-process counting (and says so in the log)
 * instead of rejecting all traffic: availability over strictness for a rate limiter, never for authorisation.
 */
export class RedisThrottlerStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly log = new Logger('RateLimit');
  private readonly redis: Redis;
  private readonly fallback = new ThrottlerStorageService();
  private lastWarn = 0;
  degradedCount = 0;

  constructor(
    url: string,
    private readonly prefix = 'rl',
  ) {
    this.redis = new Redis(url, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 2000,
      lazyConnect: false,
    });
    this.redis.on('error', () => undefined); // surfaced per call below, not as unhandled events
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const k = `${this.prefix}:${throttlerName}:${key}`;
    try {
      const [hits, pttl, blocked, blockLeft] = (await this.redis.eval(
        SCRIPT,
        2,
        k,
        `${k}:blk`,
        ttl,
        limit,
        blockDuration,
      )) as [number, number, number, number];
      return {
        totalHits: hits,
        timeToExpire: Math.max(0, Math.ceil(pttl / 1000)),
        isBlocked: blocked === 1,
        timeToBlockExpire: Math.ceil(blockLeft / 1000),
      };
    } catch (e) {
      this.degradedCount++;
      if (Date.now() - this.lastWarn > 30_000) {
        this.lastWarn = Date.now();
        this.log.error(
          `Redis unavailable (${e instanceof Error ? e.message : e}); rate limiting is per-process until it recovers`,
        );
      }
      return this.fallback.increment(key, ttl, limit, blockDuration, throttlerName);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
