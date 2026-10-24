import { Inject, Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PrismaService } from '../database/prisma.service';

/**
 * Prometheus metrics. Labels are low-cardinality on purpose: the route PATTERN (not the URL), method and status class,
 * so ids, phone numbers or tokens can never end up in a label.
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  private readonly duration: Histogram<'method' | 'route' | 'status'>;
  private readonly inflight: Gauge;
  private readonly errors: Counter<'route'>;
  private readonly jobs: Gauge<'status'>;
  private readonly jobAge: Gauge;
  private readonly pool: Gauge<'state'>;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {
    collectDefaultMetrics({ register: this.registry });
    this.duration = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'API latency',
      labelNames: ['method', 'route', 'status'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });
    this.inflight = new Gauge({
      name: 'http_requests_in_flight',
      help: 'In-flight requests',
      registers: [this.registry],
    });
    this.errors = new Counter({
      name: 'http_server_errors_total',
      help: '5xx responses',
      labelNames: ['route'],
      registers: [this.registry],
    });
    this.jobs = new Gauge({
      name: 'background_jobs',
      help: 'Jobs by status',
      labelNames: ['status'],
      registers: [this.registry],
    });
    this.jobAge = new Gauge({
      name: 'background_jobs_oldest_due_age_seconds',
      help: 'Age of the oldest runnable job',
      registers: [this.registry],
    });
    this.pool = new Gauge({
      name: 'db_pool_connections',
      help: 'pg pool connections',
      labelNames: ['state'],
      registers: [this.registry],
    });
  }

  /** Express middleware; records on response finish. */
  middleware() {
    return (
      req: { method: string; route?: { path?: string }; baseUrl?: string },
      res: { statusCode: number; on: (e: string, f: () => void) => void },
      next: () => void,
    ): void => {
      const start = process.hrtime.bigint();
      this.inflight.inc();
      res.on('finish', () => {
        this.inflight.dec();
        const route = req.route?.path
          ? `${req.baseUrl ?? ''}${String(req.route.path)}`
          : 'unmatched';
        this.duration.observe(
          { method: req.method, route, status: `${String(res.statusCode)[0]}xx` },
          Number(process.hrtime.bigint() - start) / 1e9,
        );
        if (res.statusCode >= 500) this.errors.inc({ route });
      });
      next();
    };
  }

  async render(): Promise<string> {
    const rows = await this.prisma.job
      .groupBy({ by: ['status'], _count: { _all: true } })
      .catch(() => []);
    this.jobs.reset();
    for (const s of ['PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD'])
      this.jobs.set({ status: s }, rows.find((r) => r.status === s)?._count._all ?? 0);
    const oldest = await this.prisma.job
      .findFirst({
        where: { status: { in: ['PENDING', 'FAILED'] }, runAt: { lte: new Date() } },
        orderBy: { runAt: 'asc' },
        select: { runAt: true },
      })
      .catch(() => null);
    this.jobAge.set(oldest ? Math.max(0, (Date.now() - oldest.runAt.getTime()) / 1000) : 0);
    const p = this.prisma.pool;
    this.pool.set({ state: 'total' }, p.totalCount);
    this.pool.set({ state: 'idle' }, p.idleCount);
    this.pool.set({ state: 'waiting' }, p.waitingCount);
    return this.registry.metrics();
  }
}
