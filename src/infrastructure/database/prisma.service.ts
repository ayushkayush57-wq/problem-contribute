import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient } from '../../generated/prisma/client';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';

/** Long-lived pools are created before the Prisma client so we can size, time-limit and observe them. */
function createPool(env: Env): Pool {
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    // Force UTC sessions: the adapter drops the offset when parsing timestamptz, so a non-UTC server TZ would shift DB-side now() values.
    // statement_timeout stops a runaway query from holding a connection (and its locks) forever.
    options: `-c timezone=UTC -c statement_timeout=${env.DB_STATEMENT_TIMEOUT_MS}`,
  });
  const log = new Logger('SlowQuery');
  pool.on('error', (e) => log.error(`idle client error: ${e.message}`));
  pool.on('connect', (client) => {
    const orig = client.query.bind(client) as (...a: unknown[]) => unknown;
    (client as unknown as { query: (...a: unknown[]) => unknown }).query = (...args: unknown[]) => {
      const started = performance.now();
      const first = args[0];
      const text =
        typeof first === 'string' ? first : ((first as { text?: string } | undefined)?.text ?? '');
      // pg-pool's pool.query() calls client.query(..., callback); client.query() with no callback returns a promise.
      const cb = args[args.length - 1];
      if (typeof cb === 'function') {
        args[args.length - 1] = (...cbArgs: unknown[]) => {
          report(started, text);
          return (cb as (...a: unknown[]) => unknown)(...cbArgs);
        };
        return orig(...args);
      }
      const res = orig(...args);
      if (res && typeof (res as Promise<unknown>).then === 'function') {
        void (res as Promise<unknown>).then(
          () => report(started, text),
          () => report(started, text),
        );
      }
      return res;
    };
  });
  const report = (started: number, text: string) => {
    const ms = performance.now() - started;
    // statement text only, never bind parameters: parameters can carry personal data
    if (ms >= env.SLOW_QUERY_MS)
      log.warn(`${Math.round(ms)}ms ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
  };
  return pool;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  readonly pool: Pool;

  constructor(@Inject(APP_ENV) env: Env) {
    const pool = createPool(env);
    super({ adapter: new PrismaPg(pool) });
    this.pool = pool;
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    await this.pool.end().catch(() => undefined);
  }

  /** Cheap liveness probe of the DB connection. */
  async ping(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }
}
