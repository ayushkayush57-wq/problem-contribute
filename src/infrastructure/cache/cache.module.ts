import { Global, Module } from '@nestjs/common';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { CACHE_PORT, CachePort } from './cache.port';
import { CacheService } from './cache.service';
import { MemoryCache } from './memory.cache';
import { RedisCache } from './redis.cache';

/** REDIS_URL set -> shared Redis cache and limits; otherwise per-process memory (development, single instance). */
export function createCachePort(env: Pick<Env, 'REDIS_URL'>): CachePort {
  return env.REDIS_URL ? RedisCache.connect(env.REDIS_URL) : new MemoryCache();
}

@Global()
@Module({
  providers: [
    { provide: CACHE_PORT, inject: [APP_ENV], useFactory: createCachePort },
    CacheService,
  ],
  exports: [CACHE_PORT, CacheService],
})
export class CacheModule {}
