import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { bootApp, resetData } from './helpers';

const TOKEN = 'wd-metrics-token-0123456789abcdef';

describe('wave 2 D: metrics, health details, request ids (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const srv = () => app.getHttpServer();

  beforeAll(async () => {
    process.env.METRICS_TOKEN = TOKEN;
    ({ app, prisma } = await bootApp());
  });
  afterAll(async () => {
    delete process.env.METRICS_TOKEN;
    await app.close();
  });
  beforeEach(async () => {
    await resetData(prisma);
  });

  it('/metrics is not public: 401 without the token, 200 with it, and exposes queue, dead-letter and erasure gauges', async () => {
    await request(srv()).get('/metrics').expect(401);
    await request(srv()).get('/metrics').set('Authorization', 'Bearer nope').expect(401);
    await prisma.job.create({
      data: { queue: 'wd.test', payload: {}, status: 'DEAD', attempts: 5, maxAttempts: 5 },
    });
    await request(srv()).get('/api/v1/health/live').expect(200); // generate one request metric
    const r = await request(srv())
      .get('/metrics')
      .set('Authorization', `Bearer ${TOKEN}`)
      .expect(200);
    expect(r.headers['content-type']).toContain('text/plain');
    expect(r.text).toContain('http_request_duration_seconds');
    expect(r.text).toMatch(/background_jobs_dead_letter 1/);
    expect(r.text).toMatch(/background_jobs_queue_depth\{queue="wd\.test",status="DEAD"\} 1/);
    expect(r.text).toContain('erasure_runs{status="BLOCKED_LEGAL_HOLD"} 0');
    expect(r.text).toContain('privacy_requests_overdue 0');
    expect(r.text).toContain('cache_redis_degraded_calls 0');
    // route patterns only, never raw ids
    expect(r.text).not.toMatch(/route="[^"]*[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it('/health/details needs the token and reports database, redis, jobs and adapters; a dead letter degrades it', async () => {
    await request(srv()).get('/api/v1/health/details').expect(401);
    const ok = await request(srv())
      .get('/api/v1/health/details')
      .set('Authorization', `Bearer ${TOKEN}`)
      .expect(200);
    const names = ok.body.checks.map((c: { name: string }) => c.name);
    expect(names).toEqual(
      expect.arrayContaining(['database', 'redis', 'jobs', 'adapters', 'error_tracking']),
    );
    expect(ok.body.status).toBe('ok');
    expect(ok.body.checks.find((c: { name: string }) => c.name === 'redis').detail.configured).toBe(
      false,
    );
    expect(
      ok.body.checks.find((c: { name: string }) => c.name === 'error_tracking').detail.enabled,
    ).toBe(false);
    await prisma.job.create({
      data: { queue: 'wd.test', payload: {}, status: 'DEAD', attempts: 5, maxAttempts: 5 },
    });
    const bad = await request(srv())
      .get('/api/v1/health/details')
      .set('Authorization', `Bearer ${TOKEN}`)
      .expect(200);
    expect(bad.body.status).toBe('degraded');
    expect(
      bad.body.checks.find((c: { name: string }) => c.name === 'jobs').detail.deadLettered,
    ).toBe(1);
    // a stale runnable job shows as backlog age
    await prisma.job.create({
      data: {
        queue: 'wd.old',
        payload: {},
        status: 'PENDING',
        runAt: new Date(Date.now() - 3_600_000),
      },
    });
    const old = await request(srv())
      .get('/api/v1/health/details')
      .set('Authorization', `Bearer ${TOKEN}`)
      .expect(200);
    expect(
      old.body.checks.find((c: { name: string }) => c.name === 'jobs').detail
        .oldestRunnableAgeSeconds,
    ).toBeGreaterThan(3000);
    // the plain readiness probe stays minimal
    const ready = await request(srv()).get('/api/v1/health/ready').expect(200);
    expect(ready.body).toEqual({ status: 'ok' });
  });

  it('propagates the request id: echoed in the header and as correlationId on errors', async () => {
    const r = await request(srv())
      .get('/api/v1/me/credit/report')
      .set('x-request-id', 'trace-abc-123')
      .expect(401);
    expect(r.headers['x-request-id']).toBe('trace-abc-123');
    expect(r.body.correlationId).toBe('trace-abc-123');
    const gen = await request(srv()).get('/api/v1/health/live').expect(200);
    expect(gen.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});
