import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Optional,
  OnApplicationShutdown,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PrismaService } from '../database/prisma.service';
import { ERROR_TRACKER, ErrorTrackerPort } from '../observability/error-tracking';

export interface JobContext {
  id: string;
  attempt: number;
  maxAttempts: number;
}
export type JobHandler<T = unknown> = (payload: T, ctx: JobContext) => Promise<void>;

interface Registration {
  handler: JobHandler<never>;
  baseBackoffMs: number;
  recurringMs?: number;
}

interface Claimed {
  id: string;
  queue: string;
  payload: Prisma.JsonValue;
  attempts: number;
  max_attempts: number;
}

/**
 * Durable Postgres-backed queue (SKIP LOCKED). At-least-once delivery: handlers MUST be idempotent.
 * Exhausted jobs end in status DEAD (dead-letter) and stay queryable for ops.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger(JobsService.name);
  private readonly regs = new Map<string, Registration>();
  private timer?: NodeJS.Timeout;
  private stopped = true;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: Env,
    @Optional() @Inject(ERROR_TRACKER) private readonly tracker?: ErrorTrackerPort,
  ) {}

  register<T>(
    queue: string,
    handler: JobHandler<T>,
    opts: { baseBackoffMs?: number; recurringMs?: number } = {},
  ): void {
    if (this.regs.has(queue)) throw new Error(`Job queue already registered: ${queue}`);
    this.regs.set(queue, {
      handler: handler as JobHandler<never>,
      baseBackoffMs: opts.baseBackoffMs ?? 5000,
      recurringMs: opts.recurringMs,
    });
  }

  /** Returns false when a live job with the same dedupeKey already exists. */
  async enqueue(
    queue: string,
    payload: Prisma.InputJsonValue,
    opts: { runAt?: Date; dedupeKey?: string; maxAttempts?: number } = {},
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const db = tx ?? this.prisma;
    try {
      await db.job.create({
        data: {
          queue,
          payload,
          runAt: opts.runAt ?? new Date(),
          dedupeKey: opts.dedupeKey,
          maxAttempts: opts.maxAttempts ?? 5,
        },
      });
      return true;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return false;
      throw e;
    }
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.env.WORKER_ENABLED) return;
    for (const [queue, r] of this.regs)
      if (r.recurringMs) await this.enqueue(queue, {}, { dedupeKey: 'recurring' });
    this.stopped = false;
    void this.loop();
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /**
   * Poll loop: while there is work, keep draining without sleeping; sleep only when idle.
   * (A fixed 1s tick capped throughput at batch-size jobs/second.)
   */
  private async loop(): Promise<void> {
    while (!this.stopped) {
      let n = 0;
      try {
        n = await this.runDue(this.env.JOB_BATCH_SIZE);
      } catch (e) {
        this.log.error(`poll failed: ${e instanceof Error ? e.message : e}`);
      }
      if (this.stopped) break;
      if (n < this.env.JOB_BATCH_SIZE)
        await new Promise<void>((r) => {
          this.timer = setTimeout(r, this.env.JOB_POLL_INTERVAL_MS);
          this.timer.unref();
        });
    }
  }

  private async claim(limit: number): Promise<Claimed[]> {
    return this.prisma.$queryRaw<Claimed[]>`
      UPDATE background_job_records SET status = 'RUNNING', locked_at = now(), attempts = attempts + 1
      WHERE id IN (
        SELECT id FROM background_job_records
        WHERE (status IN ('PENDING','FAILED') AND run_at <= now())
           OR (status = 'RUNNING' AND locked_at < now() - interval '5 minutes')
        ORDER BY run_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
      RETURNING id, queue, payload, attempts, max_attempts`;
  }

  /** Processes up to `limit` due jobs. Returns number processed. Safe to call concurrently from many workers. */
  async runDue(limit = 20): Promise<number> {
    const jobs = await this.claim(limit);
    // bounded concurrency: handlers share the DB pool with the API, so never fan out unbounded
    const queue = [...jobs];
    const workers = Array.from(
      { length: Math.min(this.env.JOB_CONCURRENCY, queue.length) },
      async () => {
        for (let j = queue.shift(); j; j = queue.shift()) await this.execute(j);
      },
    );
    await Promise.all(workers);
    return jobs.length;
  }

  private async execute(j: Claimed): Promise<void> {
    const reg = this.regs.get(j.queue);
    try {
      if (!reg) throw new Error(`No handler registered for queue ${j.queue}`);
      await reg.handler(j.payload as never, {
        id: j.id,
        attempt: j.attempts,
        maxAttempts: j.max_attempts,
      });
      await this.prisma.job.update({
        where: { id: j.id },
        data: { status: 'SUCCEEDED', finishedAt: new Date(), lastError: null, dedupeKey: null },
      });
      if (reg.recurringMs)
        await this.enqueue(
          j.queue,
          {},
          { dedupeKey: 'recurring', runAt: new Date(Date.now() + reg.recurringMs) },
        );
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 1000);
      const dead = j.attempts >= j.max_attempts;
      const base = reg?.baseBackoffMs ?? 5000;
      const delay =
        Math.min(base * 2 ** (j.attempts - 1), 3_600_000) * (0.75 + Math.random() * 0.5);
      await this.prisma.job.update({
        where: { id: j.id },
        data: dead
          ? { status: 'DEAD', lastError: message, finishedAt: new Date(), dedupeKey: null }
          : {
              status: 'FAILED',
              lastError: message,
              runAt: new Date(Date.now() + delay),
              lockedAt: null,
            },
      });
      if (dead) this.tracker?.capture(err, { job: j.queue });
      this.log.warn(
        `job ${j.queue}/${j.id} attempt ${j.attempts} failed${dead ? ' (dead-lettered)' : ''}: ${message}`,
      );
      if (reg?.recurringMs && dead)
        await this.enqueue(
          j.queue,
          {},
          { dedupeKey: 'recurring', runAt: new Date(Date.now() + reg.recurringMs) },
        );
    }
  }

  async stats() {
    const rows = await this.prisma.job.groupBy({ by: ['status'], _count: { _all: true } });
    return Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  }
}
