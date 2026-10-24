import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { JobsService } from '../../src/infrastructure/jobs/jobs.service';
import { OpsService } from '../../src/modules/ops/ops.service';
import { RollupService } from '../../src/modules/analytics/rollup.service';
import { bootApp, consentsAll, newPhone, resetData } from './helpers';
import { Fixtures } from './fixtures';

describe('analytics, reports, integration health, dashboard (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  let rollup: RollupService;
  const api = (m: 'get' | 'post', path: string, token?: string, body?: object) =>
    f.api(m, path, token, body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
    rollup = app.get(RollupService);
  });
  beforeEach(async () => {
    await resetData(prisma);
    const { LeadsService } = await import('../../src/modules/leads/leads.service');
    await app.get(LeadsService).onModuleInit();
  });
  afterAll(async () => {
    await app.close();
  });

  const lead = (slug: string, extra: object = {}) =>
    request(app.getHttpServer())
      .post('/api/v1/leads')
      .send({
        productSlug: slug,
        name: 'Report Lead',
        phone: newPhone(),
        city: 'Pune',
        consents: consentsAll(),
        ...extra,
      })
      .expect(202);
  const analyst = () => f.staff(['analyst']);

  describe('rollups & reports', () => {
    it('daily summaries are idempotent, pick up late data, and match the source tables', async () => {
      const w = await f.world();
      for (let i = 0; i < 3; i++) await lead(w.product.slug);
      const dupPhone = newPhone();
      await lead(w.product.slug, { phone: dupPhone });
      await lead(w.product.slug, { phone: dupPhone }); // duplicate
      await rollup.rollupDay(new Date());
      await rollup.rollupDay(new Date());
      const a = await analyst();
      const rep = (await api('get', '/admin/reports/leads?groupBy=category', a.token).expect(200))
        .body.data;
      expect(rep.rows).toEqual([
        { key: 'personal_loan', created: 4, duplicates: 1, slaBreached: 0 },
      ]);
      expect(rep.funnel.leads).toBe(4);
      expect(rep.rates.leadToApplication).toBe(0); // 0 applications out of 4 leads: a real zero
      await lead(w.product.slug); // late arrival
      await rollup.rollupDay(new Date());
      expect(
        (await api('get', '/admin/reports/leads?groupBy=source', a.token)).body.data.rows,
      ).toEqual([{ key: 'WEB', created: 5, duplicates: 1, slaBreached: 0 }]);
      expect(await prisma.analyticsDaily.count({ where: { metric: 'leads_created' } })).toBe(1); // replaced, not appended
    });

    it('every report declares its definitions, source and time zone; ranges and names are validated', async () => {
      const a = await analyst();
      for (const name of [
        'leads',
        'partners',
        'publishers',
        'campaigns',
        'sla',
        'traffic-quality',
        'operations',
      ]) {
        const r = (await api('get', `/admin/reports/${name}`, a.token).expect(200)).body.data;
        expect(r.definitions.timeZone).toBe('UTC');
        expect(Object.keys(r.definitions).length).toBeGreaterThan(2);
      }
      await api('get', '/admin/reports/nope', a.token).expect(400);
      await api('get', '/admin/reports/leads?from=2020-01-01&to=2026-01-01', a.token).expect(400);
      await api('get', '/admin/reports/leads?from=2026-02-01&to=2026-01-01', a.token).expect(400);
      await api('get', '/admin/reports/leads?groupBy=hacker', a.token).expect(400);
      const agent = await f.staff(['sales_agent']);
      await api('get', '/admin/reports/leads', agent.token).expect(403);
      await api('get', '/admin/reports/leads').expect(401);
    });

    it('publisher/campaign/traffic reports follow the click -> lead -> conversion funnel', async () => {
      const w = await f.world();
      await f.rule({
        name: 'Fixed',
        trigger: 'PARTNER_CONFIRMED',
        model: 'FIXED',
        fixedMinor: 1000,
      });
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      await f.confirmedDeal(w, c, pub);
      await f.attributedLead(w, c, pub);
      const link = await prisma.trackingLink.findFirstOrThrow();
      await prisma.clickEvent.create({
        data: {
          publicClickId: 'botbot000001',
          linkId: link.id,
          publisherId: pub.p.id,
          campaignId: c.id,
          klass: 'SUSPECTED_BOT',
          reason: 'x',
        },
      });
      await rollup.rollupDay(new Date());
      const a = await analyst();
      const p = (await api('get', '/admin/reports/publishers', a.token).expect(200)).body.data
        .rows[0];
      expect(p).toMatchObject({
        validClicks: 2,
        botClicks: 1,
        attributedLeads: 2,
        partnerConfirmed: 1,
        reversed: 0,
      });
      expect(p.clickToLead).toBe(1);
      expect(p.label).toContain(pub.p.publicId);
      const cm = (await api('get', '/admin/reports/campaigns', a.token)).body.data.rows[0];
      expect(cm).toMatchObject({ id: c.id, partnerConfirmed: 1 });
      const t = (await api('get', '/admin/reports/traffic-quality', a.token)).body.data.rows[0];
      expect(t).toMatchObject({ campaignId: c.id, valid: 2, suspectedBot: 1 });
      expect(t.suspectedBotRate).toBeCloseTo(1 / 3);
      // reversal shows up after the next rollup
      const conv = await prisma.conversionEvent.findFirstOrThrow({
        where: { type: 'PARTNER_CONFIRMED' },
      });
      const fin = await f.staff(['super_admin']);
      await api('post', `/admin/conversions/${conv.id}/reverse`, fin.token, {
        reason: 'customer cancelled loan',
      }).expect(200);
      await rollup.rollupDay(new Date());
      const p2 = (await api('get', '/admin/reports/publishers', a.token)).body.data.rows[0];
      expect(p2).toMatchObject({ partnerConfirmed: 0, reversed: 1 });
    });

    it('partner and SLA reports compute latency percentiles and null (not zero) when there is no data', async () => {
      const a = await analyst();
      const empty = (await api('get', '/admin/reports/partners', a.token)).body.data;
      expect(empty.rows).toEqual([]);
      const sla0 = (await api('get', '/admin/reports/sla', a.token)).body.data;
      expect(sla0.leads.breachRate).toBeNull();
      expect(sla0.leads.firstContactSecondsP50).toBeNull();

      const w = await f.world();
      const mgr = await f.staff(['super_admin']);
      const ref = (await lead(w.product.slug)).body.data.reference;
      const l = await prisma.lead.update({
        where: { publicId: ref },
        data: { status: 'INTERESTED' },
      });
      await api('post', `/admin/leads/${l.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(201);
      await prisma.partnerSubmission.updateMany({
        where: { leadId: l.id },
        data: { createdAt: new Date(Date.now() - 10_000) },
      });
      await f.drain();
      const part = (await api('get', '/admin/reports/partners', a.token)).body.data.rows[0];
      expect(part).toMatchObject({ submitted: 1, delivered: 1, accepted: 1, acceptanceRate: 1 });
      expect(part.deliverySecondsP50).toBeGreaterThanOrEqual(9);
      await prisma.lead.update({
        where: { id: l.id },
        data: {
          firstContactAt: new Date(l.createdAt.getTime() + 120_000),
          slaBreachedAt: new Date(),
        },
      });
      const sla = (await api('get', '/admin/reports/sla', a.token)).body.data;
      expect(sla.leads).toMatchObject({ total: 1, contacted: 1, breached: 1, breachRate: 1 });
      expect(Math.round(sla.leads.firstContactSecondsP50)).toBe(120);
    });

    it('operations report surfaces dead letters', async () => {
      await prisma.job.create({
        data: {
          queue: 'partner.submit',
          payload: {},
          status: 'DEAD',
          attempts: 6,
          lastError: 'partner down',
          finishedAt: new Date(),
        },
      });
      const ops = await f.staff(['ops_engineer']);
      const r = (await api('get', '/admin/reports/operations', ops.token).expect(200)).body.data;
      expect(r.deadLetters[0]).toMatchObject({
        queue: 'partner.submit',
        lastError: 'partner down',
      });
    });

    it('background rollup job and async backfill work through the queue', async () => {
      const w = await f.world();
      await lead(w.product.slug);
      await app.get(JobsService).enqueue('analytics.rollup', {}, { dedupeKey: 'r1' });
      await f.drain();
      expect(await prisma.analyticsDaily.count({ where: { metric: 'leads_created' } })).toBe(1);
      await prisma.analyticsDaily.deleteMany();
      const sa = await f.staff(['super_admin']);
      const from = new Date(Date.now() - 86_400_000).toISOString();
      await api('post', '/admin/reports/backfill', sa.token, {
        from,
        to: new Date().toISOString(),
      }).expect(202);
      await api('post', '/admin/reports/backfill', sa.token, {
        from: '2020-01-01',
        to: '2026-01-01',
      }).expect(400);
      await f.drain();
      expect(await prisma.analyticsDaily.count({ where: { metric: 'leads_created' } })).toBe(1);
      const an = await analyst();
      await api('post', '/admin/reports/backfill', an.token, { from, to: from }).expect(403);
    });
  });

  describe('integration & system health', () => {
    it('derives integration health from real delivery outcomes', async () => {
      const w = await f.world();
      const ops = await f.staff(['ops_engineer']);
      const status = async () =>
        (await api('get', '/admin/integrations/health', ops.token).expect(200)).body.data[0] as {
          status: string;
          last24h: { delivered: number; failed: number; successRate: number | null };
          warnings: string[];
        };
      expect((await status()).status).toBe('IDLE');
      const mk = (st: 'ACCEPTED' | 'DEAD', n: number) =>
        Promise.all(
          Array.from({ length: n }, async () => {
            const l = await prisma.lead.create({
              data: {
                publicId: `lead_${Math.random().toString(36).slice(2, 10)}`,
                categoryId: w.cat.id,
                vertical: 'LOAN',
                source: 'WEB',
                name: 'n',
                phoneEncrypted: 'e',
                phoneHash: 'h',
                phoneLast4: '1',
                consentRecordId:
                  (await prisma.consentRecord.findFirst())?.id ??
                  (
                    await prisma.consentRecord.create({
                      data: {
                        subjectType: 'LEAD',
                        subjectId: 'x',
                        consentVersionId: (await prisma.consentVersion.findFirstOrThrow()).id,
                        granted: true,
                        channel: 'WEB',
                      },
                    })
                  ).id,
              },
            });
            await prisma.partnerSubmission.create({
              data: {
                leadId: l.id,
                partnerId: w.partner.id,
                idempotencyKey: `k${l.id}`,
                status: st,
                sentAt: st === 'ACCEPTED' ? new Date() : null,
              },
            });
          }),
        );
      await mk('ACCEPTED', 19);
      await mk('DEAD', 1);
      expect(await status()).toMatchObject({
        status: 'HEALTHY',
        last24h: { delivered: 19, failed: 1 },
      });
      await mk('DEAD', 6);
      expect((await status()).status).toBe('DEGRADED');
      await mk('DEAD', 20);
      expect((await status()).status).toBe('DOWN');
      await prisma.partner.update({ where: { id: w.partner.id }, data: { status: 'SUSPENDED' } });
      expect((await status()).status).toBe('DISABLED');
      await prisma.partnerIntegration.updateMany({
        data: { webhookSecretEncrypted: null, enabled: true },
      });
      expect((await status()).warnings.join()).toMatch(/no webhook secret/);
      const agent = await f.staff(['sales_agent']);
      await api('get', '/admin/integrations/health', agent.token).expect(403);
    });

    it('system status reports queues, adapters and flags simulators as a production-readiness problem', async () => {
      const ops = await f.staff(['ops_engineer']);
      const s = (await api('get', '/admin/system/status', ops.token).expect(200)).body.data;
      expect(s.database).toBe('ok');
      expect(s.queue).toHaveProperty('oldestDueAgeSeconds');
      expect(s.adapters.map((x: { kind: string }) => x.kind)).toEqual(
        expect.arrayContaining(['sms', 'email', 'payments', 'storage']),
      );
      expect(s.productionReadiness.environment).toBe('test');
      // same service under a production environment must complain about every simulator
      const real = app.get(OpsService) as unknown as {
        env: { NODE_ENV: string; PAYMENTS_WEBHOOK_SECRET?: string; WORKER_ENABLED: boolean };
      };
      const prev = { ...real.env };
      real.env = {
        ...real.env,
        NODE_ENV: 'production',
        PAYMENTS_WEBHOOK_SECRET: undefined,
        WORKER_ENABLED: false,
      } as never;
      try {
        const prod = await app.get(OpsService).systemStatus();
        expect(prod.productionReadiness.ok).toBe(false);
        expect(prod.productionReadiness.warnings.join('\n')).toMatch(/payments: simulator/);
        expect(prod.productionReadiness.warnings.join('\n')).toMatch(/sms: simulator/);
        expect(prod.productionReadiness.warnings.join('\n')).toMatch(/PAYMENTS_WEBHOOK_SECRET/);
      } finally {
        real.env = prev as never;
      }
      const events = await api('get', '/admin/webhook-events', ops.token).expect(200);
      expect(events.body.meta).toHaveProperty('total');
    });
  });

  describe('dashboard', () => {
    it('shows real numbers, honours filters, and only includes sections the caller may see', async () => {
      const w = await f.world();
      const other = await prisma.productCategory.create({
        data: { key: 'home_loan', name: 'Home', vertical: 'LOAN' },
      });
      for (let i = 0; i < 3; i++) await lead(w.product.slug);
      await prisma.lead.updateMany({
        data: { source: 'AFFILIATE' },
        where: { createdAt: { gt: new Date(0) } },
      });
      const l4 = (await lead(w.product.slug)).body.data.reference;
      await prisma.lead.update({ where: { publicId: l4 }, data: { categoryId: other.id } });
      const sa = await f.staff(['super_admin']);
      const all = (await api('get', '/admin/dashboard/summary', sa.token).expect(200)).body.data;
      expect(all.leads.total).toBe(4);
      expect(all.leads.byCategory).toEqual({ personal_loan: 3, home_loan: 1 });
      const filtered = (
        await api(
          'get',
          '/admin/dashboard/summary?category=personal_loan&source=AFFILIATE',
          sa.token,
        )
      ).body.data;
      expect(filtered.leads.total).toBe(3);
      expect(filtered.filters).toEqual({
        category: 'personal_loan',
        source: 'AFFILIATE',
        partner: null,
      });
      const byPartner = (
        await api('get', `/admin/dashboard/summary?partner=${w.partner.publicId}`, sa.token)
      ).body.data;
      expect(byPartner.leads.total).toBe(0); // no lead has been submitted to that partner
      await api('get', '/admin/dashboard/summary?partner=prt_nope', sa.token).expect(400);
      await api('get', '/admin/dashboard/summary?category=Bad%20Key', sa.token).expect(400);
      for (const k of [
        'leads',
        'growth',
        'finance',
        'operations',
        'partners',
        'security',
        'applications',
      ])
        expect(all).toHaveProperty(k);
      expect(all.finance.definitions).toBeDefined();

      const dashOnly = await f.staff(['security_admin']); // dashboard:view + audit:view only
      const lim = (await api('get', '/admin/dashboard/summary', dashOnly.token)).body.data;
      expect(lim.security).toBeDefined();
      for (const k of ['leads', 'growth', 'finance', 'operations', 'partners', 'applications'])
        expect(lim).not.toHaveProperty(k);
    });
  });
});
