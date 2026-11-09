import 'reflect-metadata';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { APP_ENV } from '../../src/config/config.module';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { auth, bootApp, login, makeStaff, resetData } from './helpers';

// Must be set before the app is created: the proxy setting is read at start-up.
process.env.TRUST_PROXY = '1';
process.env.THROTTLE_LOGIN_PER_MINUTE = '3';

describe('production hardening & observability (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  describe('metrics', () => {
    it('requires the bearer token and exposes route patterns, never ids or personal data', async () => {
      await request(app.getHttpServer()).get('/metrics').expect(401);
      await request(app.getHttpServer())
        .get('/metrics')
        .set('Authorization', 'Bearer wrong-token-wrong-token-1234')
        .expect(401);
      const id = '11111111-1111-4111-8111-111111111111';
      await request(app.getHttpServer())
        .get(`/api/v1/admin/leads/${id}`)
        .set(auth('x'))
        .expect(401);
      await request(app.getHttpServer())
        .post('/api/v1/customer/auth/otp/request')
        .send({ phone: '9876543210' })
        .expect(200);
      const res = await request(app.getHttpServer())
        .get('/metrics')
        .set('Authorization', 'Bearer metrics-token-metrics-token-1234')
        .expect(200);
      expect(res.text).toContain('http_request_duration_seconds_bucket');
      expect(res.text).toContain('route="/api/v1/customer/auth/otp/request"');
      expect(res.text).toContain('background_jobs{status="PENDING"}');
      expect(res.text).toContain('db_pool_connections{state="total"}');
      expect(res.text).not.toContain(id);
      expect(res.text).not.toContain('9876543210');
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('does not exist when no token is configured', async () => {
      const env = app.get<{ METRICS_TOKEN?: string }>(APP_ENV);
      const saved = env.METRICS_TOKEN;
      env.METRICS_TOKEN = undefined;
      try {
        await request(app.getHttpServer())
          .get('/metrics')
          .set('Authorization', 'Bearer metrics-token-metrics-token-1234')
          .expect(404);
      } finally {
        env.METRICS_TOKEN = saved;
      }
    });
  });

  describe('http hardening', () => {
    it('sets security headers and never leaks implementation details', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBeDefined();
      expect(res.headers['content-security-policy']).toContain("default-src 'self'");
      const err = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email": broken')
        .expect(400);
      expect(JSON.stringify(err.body)).not.toMatch(/at |node_modules|SyntaxError|Prisma/);
    });

    it('rejects oversized JSON bodies before they reach any handler', async () => {
      const big = { name: 'x'.repeat(300 * 1024) };
      await request(app.getHttpServer()).post('/api/v1/leads').send(big).expect(413);
    });

    it('rate limits per client address behind a proxy, and honours exactly the configured hop count', async () => {
      const hit = (ip: string) =>
        request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', ip)
          .send({ email: 'nobody@example.test', password: 'wrong-wrong-12' });
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await hit('198.51.100.7')).status);
      expect(codes).toContain(429);
      expect((await hit('198.51.100.8')).status).toBe(401); // a different client has its own budget
      // one trusted hop: the proxy appends the real address LAST; a client-supplied prefix cannot reset its budget
      const spoof = (
        await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', '203.0.113.1, 198.51.100.7')
          .send({ email: 'x@example.test', password: 'wrong-wrong-12' })
      ).status;
      expect(spoof).toBe(429);
    });
  });

  describe('database protection', () => {
    it('logs slow statements without bind parameters', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        await prisma.$queryRawUnsafe(
          `SELECT pg_sleep(0.7)::text AS slept, 'secret-bind-value-should-never-appear' AS x`,
        );
        const lines = warn.mock.calls.map((c) => String(c[0]));
        expect(lines.some((l) => /pg_sleep/.test(l) && /^\d+ms /.test(l))).toBe(true);
      } finally {
        warn.mockRestore();
      }
      const warn2 = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        await prisma.user.findFirst({
          where: { email: 'parameter-should-not-be-logged@example.test' },
        });
        expect(warn2.mock.calls.map((c) => String(c[0])).join('\n')).not.toContain(
          'parameter-should-not-be-logged',
        );
      } finally {
        warn2.mockRestore();
      }
    });

    it('kills runaway statements after the configured timeout and keeps serving afterwards', async () => {
      await expect(prisma.$queryRawUnsafe('SELECT pg_sleep(5)::text')).rejects.toThrow(
        /statement timeout|canceling statement/i,
      );
      await expect(prisma.$queryRaw`SELECT 1 AS ok`).resolves.toBeDefined();
      const u = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, u.email);
      await request(app.getHttpServer())
        .get('/api/v1/admin/users')
        .set(auth(s.accessToken))
        .expect(200);
    });
  });
});

describe('public catalog cache (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: import('./fixtures').Fixtures;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const { Fixtures } = await import('./fixtures');
    f = new Fixtures(app, prisma);
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  it('serves repeat reads from memory but never keeps a withdrawn product visible', async () => {
    const { CatalogQueries } = await import('../../src/modules/products/catalog.public');
    // The catalogue caches are SharedTtlCache wrappers around a TtlCache (l1); enable caching on the l1 only for this test.
    const q = app.get(CatalogQueries) as unknown as Record<
      'listCache' | 'slugCache' | 'catCache',
      { l1: { ttlMs: number } }
    >;
    for (const k of ['listCache', 'slugCache', 'catCache'] as const) q[k].l1.ttlMs = 60_000;
    const w = await f.world();
    const a = await request(app.getHttpServer())
      .get(`/api/v1/products/${w.product.slug}`)
      .expect(200);
    // a direct DB change is invisible within the TTL (proves the cache is real) ...
    await prisma.product.update({
      where: { id: w.product.id },
      data: { name: 'Renamed in DB only' },
    });
    const b = await request(app.getHttpServer())
      .get(`/api/v1/products/${w.product.slug}`)
      .expect(200);
    expect(b.body.data.name).toBe(a.body.data.name);
    // ... but a governed change (unpublish via the service) clears it immediately
    const pm = await f.staff(['product_publisher']);
    await f.api('post', `/admin/products/${w.product.id}/disable`, pm.token).expect(200);
    await request(app.getHttpServer()).get(`/api/v1/products/${w.product.slug}`).expect(404);
    await f.api('post', `/admin/products/${w.product.id}/enable`, pm.token).expect(200);
    const c = await request(app.getHttpServer())
      .get(`/api/v1/products/${w.product.slug}`)
      .expect(200);
    expect(c.body.data.name).toBe('Renamed in DB only');
    // suspending the partner also withdraws it at once
    const sup = await f.staff(['partner_approver']);
    await f
      .api('post', `/admin/partners/${w.partner.id}/suspend`, sup.token, {
        reason: 'compliance review',
      })
      .expect(200);
    await request(app.getHttpServer()).get(`/api/v1/products/${w.product.slug}`).expect(404);
  });
});

describe('configuration cache (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  it('caches hot settings briefly but a governed change is visible immediately', async () => {
    const { SettingsService } = await import('../../src/modules/settings/settings.service');
    const svc = app.get(SettingsService);
    (svc as unknown as { cache: { ttlMs: number } }).cache['ttlMs' as never] = 60_000 as never;
    expect(await svc.get('leads.dedupe_window_days')).toBe(30);
    await prisma.systemSetting.create({ data: { key: 'leads.dedupe_window_days', value: 99 } }); // out-of-band change
    expect(await svc.get('leads.dedupe_window_days')).toBe(30); // still cached
    const sa = await makeStaff(prisma, ['super_admin']);
    const s = await login(app, sa.email);
    await request(app.getHttpServer())
      .put('/api/v1/admin/settings/leads.dedupe_window_days')
      .set(auth(s.accessToken))
      .send({ value: 45 })
      .expect(200);
    expect(await svc.get('leads.dedupe_window_days')).toBe(45); // governed change clears the cache
  });
});
