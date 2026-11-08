import {
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  NotFoundException,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { safeEqual } from '../../common/crypto/crypto.service';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { CacheService } from '../../infrastructure/cache/cache.service';
import { RedisCache } from '../../infrastructure/cache/redis.cache';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { ERROR_TRACKER, ErrorTrackerPort } from '../../infrastructure/observability/error-tracking';
import { OpsService } from '../ops/ops.service';

type Level = 'ok' | 'degraded' | 'down';
interface Check {
  name: string;
  status: Level;
  detail: Record<string, unknown>;
}

/**
 * Readiness DETAILS for the on-call dashboard and the load balancer's deep check. Not public: same bearer token as
 * /metrics (no token configured => the endpoint does not exist). The plain /health/ready stays dependency-light.
 */
@ApiExcludeController()
@Public()
@SkipThrottle()
@Controller({ path: 'health', version: '1' })
export class HealthDetailsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly ops: OpsService,
    @Inject(APP_ENV) private readonly env: Env,
    @Inject(ERROR_TRACKER) private readonly tracker: ErrorTrackerPort,
  ) {}

  @Get('details')
  @Header('Cache-Control', 'no-store')
  async details(
    @Headers('authorization') auth: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!this.env.METRICS_TOKEN) throw new NotFoundException();
    const given = auth?.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!given || !safeEqual(given, this.env.METRICS_TOKEN)) throw new UnauthorizedException();

    const checks: Check[] = [];

    // database
    const t0 = Date.now();
    let dbUp = true;
    try {
      await this.prisma.ping();
    } catch {
      dbUp = false;
    }
    checks.push({
      name: 'database',
      status: dbUp ? 'ok' : 'down',
      detail: { latencyMs: Date.now() - t0 },
    });

    // redis (optional): unreachable means shared limits and caches degrade to per-process, never an outage
    if (this.cache.kind === 'redis') {
      const up = await this.cache.ping();
      const degraded = (this.cache.port as RedisCache).degradedCount ?? 0;
      checks.push({
        name: 'redis',
        status: up ? 'ok' : 'degraded',
        detail: { configured: true, reachable: up, degradedCalls: degraded },
      });
    } else {
      checks.push({
        name: 'redis',
        status: 'ok',
        detail: { configured: false, note: 'per-process cache and rate limits' },
      });
    }

    // jobs
    let jobs: Check = { name: 'jobs', status: 'down', detail: {} };
    if (dbUp) {
      const [oldest, counts] = await Promise.all([
        this.prisma.job.findFirst({
          where: { status: { in: ['PENDING', 'FAILED'] }, runAt: { lte: new Date() } },
          orderBy: { runAt: 'asc' },
          select: { runAt: true },
        }),
        this.prisma.job.groupBy({ by: ['status'], _count: { _all: true } }),
      ]);
      const age = oldest
        ? Math.max(0, Math.round((Date.now() - oldest.runAt.getTime()) / 1000))
        : 0;
      const by = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
      const dead = by.DEAD ?? 0;
      jobs = {
        name: 'jobs',
        status: age > this.env.HEALTH_JOB_BACKLOG_WARN_SECONDS || dead > 0 ? 'degraded' : 'ok',
        detail: {
          oldestRunnableAgeSeconds: age,
          warnAfterSeconds: this.env.HEALTH_JOB_BACKLOG_WARN_SECONDS,
          pending: by.PENDING ?? 0,
          failedRetrying: by.FAILED ?? 0,
          deadLettered: dead,
          workerEnabledHere: this.env.WORKER_ENABLED,
        },
      };
    }
    checks.push(jobs);

    // adapters (vendor ports): simulators are expected in dev, a problem in production
    if (dbUp) {
      const sys = await this.ops.systemStatus();
      const simulators = sys.adapters
        .filter((a) => a.simulator)
        .map((a) => `${a.kind}:${a.provider}`);
      const prod = this.env.NODE_ENV === 'production';
      checks.push({
        name: 'adapters',
        status: prod && simulators.length ? 'degraded' : 'ok',
        detail: {
          total: sys.adapters.length,
          simulators,
          productionReadinessOk: sys.productionReadiness.ok,
          warnings: sys.productionReadiness.warnings,
        },
      });
    }

    checks.push({
      name: 'error_tracking',
      status: 'ok',
      detail: { enabled: this.tracker.enabled },
    });

    const status: Level = checks.some((c) => c.status === 'down')
      ? 'down'
      : checks.some((c) => c.status === 'degraded')
        ? 'degraded'
        : 'ok';
    const body = { status, checkedAt: new Date().toISOString(), checks };
    if (status === 'down') res.status(503);
    return body;
  }
}
