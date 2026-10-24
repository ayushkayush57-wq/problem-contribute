import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { JobsService } from '../../src/infrastructure/jobs/jobs.service';
import { SimulatorLeadAdapter } from '../../src/integrations/simulators';
import { ClickBuffer } from '../../src/modules/tracking/click-buffer.service';
import { bootApp, consentsAll, newPhone, resetData } from './helpers';
import { Fixtures } from './fixtures';
import request from 'supertest';

describe('failure handling & recovery (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  let jobs: JobsService;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
    jobs = app.get(JobsService);
  });
  beforeEach(async () => {
    await resetData(prisma);
    const { LeadsService } = await import('../../src/modules/leads/leads.service');
    await app.get(LeadsService).onModuleInit();
    const a = app.get(SimulatorLeadAdapter);
    a.received.clear();
    a.calls = 0;
  });
  afterAll(async () => {
    await app.close();
  });

  describe('job queue', () => {
    it('a worker that dies mid-job does not lose it: a stale RUNNING job is reclaimed', async () => {
      let ran = 0;
      jobs.register('resilience.crash', async () => {
        ran++;
      });
      await jobs.enqueue('resilience.crash', {});
      // simulate a crashed worker: claimed 10 minutes ago, never finished
      await prisma.job.updateMany({
        where: { queue: 'resilience.crash' },
        data: { status: 'RUNNING', lockedAt: new Date(Date.now() - 10 * 60_000), attempts: 1 },
      });
      await jobs.runDue();
      expect(ran).toBe(1);
      expect(
        (await prisma.job.findFirstOrThrow({ where: { queue: 'resilience.crash' } })).status,
      ).toBe('SUCCEEDED');
      // a job that is legitimately running right now is NOT stolen
      await jobs.enqueue('resilience.crash', {});
      await prisma.job.updateMany({
        where: { queue: 'resilience.crash', status: 'PENDING' },
        data: { status: 'RUNNING', lockedAt: new Date() },
      });
      await jobs.runDue();
      expect(ran).toBe(1);
    });

    it('a poison job cannot block healthy ones', async () => {
      const done: number[] = [];
      jobs.register(
        'resilience.poison',
        async () => {
          throw new Error('always fails');
        },
        { baseBackoffMs: 1 },
      );
      jobs.register<{ n: number }>('resilience.ok', async (p) => {
        done.push(p.n);
      });
      await jobs.enqueue('resilience.poison', {}, { maxAttempts: 1 });
      for (let n = 0; n < 5; n++) await jobs.enqueue('resilience.ok', { n });
      await jobs.runDue(20);
      expect(done.sort()).toEqual([0, 1, 2, 3, 4]);
      expect(
        (await prisma.job.findFirstOrThrow({ where: { queue: 'resilience.poison' } })).status,
      ).toBe('DEAD');
    });

    it('jobs for an unregistered queue dead-letter instead of spinning', async () => {
      await jobs.enqueue('resilience.nobody-home', {}, { maxAttempts: 1 });
      await jobs.runDue();
      const j = await prisma.job.findFirstOrThrow({ where: { queue: 'resilience.nobody-home' } });
      expect(j).toMatchObject({ status: 'DEAD' });
      expect(j.lastError).toMatch(/No handler/);
    });
  });

  describe('click pipeline', () => {
    it('one bad row never blocks the batch; shutdown flushes what is buffered', async () => {
      const w = await f.world();
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      const link = await f
        .api('post', '/portal/links', pub.token, {
          campaignId: c.id,
          landingPageId: c.landingPages[0]!.id,
        })
        .expect(201);
      const dbLink = await prisma.trackingLink.findFirstOrThrow({
        where: { publicCode: link.body.data.code },
      });
      const buf = app.get(ClickBuffer);
      const before = buf.dropped;
      const good = (id: string) => ({
        publicClickId: id,
        linkId: dbLink.id,
        publisherId: pub.p.id,
        campaignId: c.id,
      });
      buf.add(good('goodclick000001'));
      buf.add({ ...good('poisonclick0001'), linkId: '00000000-0000-4000-8000-000000000000' }); // FK violation
      buf.add(good('goodclick000002'));
      await buf.flush();
      expect(await prisma.clickEvent.count()).toBe(2);
      expect(buf.dropped).toBe(before + 1);
      buf.add(good('goodclick000003'));
      await buf.onApplicationShutdown();
      expect(await prisma.clickEvent.count()).toBe(3);
    });
  });

  describe('partner outages', () => {
    it('circuit breaker stops hammering a failing partner without losing submissions', async () => {
      const w = await f.world();
      const admin = await f.staff(['super_admin']);
      await prisma.partnerIntegration.updateMany({
        where: { partnerId: w.partner.id },
        data: { config: { simulate: 'fail', fields: ['name', 'phone'] } },
      });
      const adapter = app.get(SimulatorLeadAdapter);
      for (let i = 0; i < 8; i++) {
        const r = await request(app.getHttpServer())
          .post('/api/v1/leads')
          .send({
            productSlug: w.product.slug,
            name: 'Breaker Test',
            phone: newPhone(),
            city: 'Pune',
            consents: consentsAll(),
          })
          .expect(202);
        const l = await prisma.lead.update({
          where: { publicId: r.body.data.reference },
          data: { status: 'INTERESTED' },
        });
        await f
          .api('post', `/admin/leads/${l.id}/submit-to-partner`, admin.token, {
            partnerId: w.partner.id,
          })
          .expect(201);
      }
      await jobs.runDue(50);
      // 5 real attempts opened the breaker; the other 3 were refused without calling the partner
      expect(adapter.calls).toBe(5);
      const subs = await prisma.partnerSubmission.findMany();
      expect(subs.filter((x) => x.status === 'FAILED')).toHaveLength(5);
      const refused = subs.filter((x) => x.status === 'PENDING');
      expect(refused).toHaveLength(3);
      expect(refused.every((x) => /circuit open/.test(x.lastError ?? '') && x.attempts === 0)).toBe(
        true,
      );
      // all submissions remain retryable (not dead): nothing was lost during the outage
      expect(await prisma.job.count({ where: { queue: 'partner.submit', status: 'FAILED' } })).toBe(
        8,
      );
    });
  });

  describe('readiness', () => {
    it('reports not-ready (and nothing sensitive) when the database is unreachable', async () => {
      const res0 = await request(app.getHttpServer()).get('/api/v1/health/ready');
      expect(res0.status).toBe(200);
      const original = prisma.ping.bind(prisma);
      prisma.ping = () => Promise.reject(new Error('connect ECONNREFUSED 10.1.2.3:5432'));
      try {
        const res = await request(app.getHttpServer()).get('/api/v1/health/ready');
        expect(res.status).toBe(503);
        expect(JSON.stringify(res.body)).not.toMatch(/ECONNREFUSED|10\.1\.2\.3|5432/);
        expect((await request(app.getHttpServer()).get('/api/v1/health/live')).status).toBe(200); // liveness is independent
      } finally {
        prisma.ping = original;
      }
    });
  });
});
