import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import {
  pickVariant,
  validateVariants,
} from '../../src/modules/product-analytics/experiments.service';
import { sanitizeProps } from '../../src/modules/product-analytics/taxonomy';
import { auth, bootApp, login, makeStaff, resetData } from './helpers';

jest.setTimeout(180_000);

process.env.THROTTLE_EVENTS_PER_MINUTE = '100000';
process.env.THROTTLE_ASSIGN_PER_MINUTE = '100000';

describe('E16 analytics events and experiments (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const srv = () => app.getHttpServer();
  type M = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const api = (m: M, path: string, token?: string, body?: object) => {
    let r = request(srv())[m](`/api/v1${path}`);
    if (token) r = r.set(auth(token));
    return body ? r.send(body) : r;
  };
  const ANON = 'anon_0123456789abcdef';

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });
  const staff = async (roles = ['super_admin']) =>
    (await login(app, (await makeStaff(prisma, roles)).email)).accessToken;

  describe('POST /events', () => {
    it('stores events only with analytics consent and without Do-Not-Track', async () => {
      const ev = {
        anonId: ANON,
        events: [{ name: 'visit', props: { path: '/loans', source: 'seo' } }],
      };
      const none = await api('post', '/events', undefined, { ...ev, consent: 'ESSENTIAL' }).expect(
        202,
      );
      expect(none.body.data).toMatchObject({ accepted: 0, dropped: 'no_consent' });
      const dnt = await api('post', '/events', undefined, { ...ev, consent: 'ALL' })
        .set('DNT', '1')
        .expect(202);
      expect(dnt.body.data).toMatchObject({ accepted: 0, dropped: 'dnt' });
      expect(await prisma.analyticsEvent.count()).toBe(0);
      const noId = await api('post', '/events', undefined, {
        consent: 'ANALYTICS',
        events: ev.events,
      }).expect(202);
      expect(noId.body.data.accepted).toBe(0);
      const ok = await api('post', '/events', undefined, { ...ev, consent: 'ANALYTICS' }).expect(
        202,
      );
      expect(ok.body.data.accepted).toBe(1);
      const row = await prisma.analyticsEvent.findFirstOrThrow();
      expect(row).toMatchObject({ name: 'visit', consentState: 'ANALYTICS', customerId: null });
      expect(row.sessionHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(ANON); // only a keyed hash of the anonymous id
    });

    it('validates names against the taxonomy and bounds batch size; PII-like props never reach the database', async () => {
      await api('post', '/events', undefined, {
        anonId: ANON,
        consent: 'ALL',
        events: [{ name: 'hack_the_planet' }],
      }).expect(400);
      await api('post', '/events', undefined, { anonId: ANON, consent: 'ALL', events: [] }).expect(
        400,
      );
      await api('post', '/events', undefined, {
        anonId: ANON,
        consent: 'ALL',
        events: Array.from({ length: 26 }, () => ({ name: 'visit' })),
      }).expect(400);
      await api('post', '/events', undefined, {
        anonId: ANON,
        consent: 'ALL',
        extra: 1,
        events: [{ name: 'visit' }],
      }).expect(400);
      const r = await api('post', '/events', undefined, {
        anonId: ANON,
        consent: 'ALL',
        events: [
          {
            name: 'otp_sent',
            props: {
              category: 'personal_loan',
              phone: '9876543210',
              contact: 'a@b.com',
              note: '9876543210',
              email_hint: 'x',
              amount_band: '5-10L',
              deep: { a: 1 },
            },
          },
        ],
      }).expect(202);
      expect(r.body.data.scrubbedProps).toBeGreaterThanOrEqual(4);
      const row = await prisma.analyticsEvent.findFirstOrThrow();
      expect(row.props).toEqual({ category: 'personal_loan', amount_band: '5-10L' });
      expect(sanitizeProps({ a: 'x'.repeat(65) }).props).toEqual({});
    });
  });

  describe('admin analytics', () => {
    async function seed() {
      const send = (anon: string, names: string[], props: object = {}) =>
        api('post', '/events', undefined, {
          anonId: anon.padEnd(16, '0'),
          consent: 'ANALYTICS',
          events: names.map((name) => ({ name, props })),
        }).expect(202);
      await send(
        's1',
        [
          'visit',
          'product_view',
          'eligibility_start',
          'offer_view',
          'offer_select',
          'application_submit',
        ],
        { source: 'seo', category: 'personal_loan', lender: 'Alpha Bank', product: 'alpha-pl' },
      );
      await send('s2', ['visit', 'product_view', 'eligibility_start'], {
        source: 'seo',
        category: 'personal_loan',
      });
      await send('s3', ['visit', 'product_view'], { source: 'affiliate', category: 'home_loan' });
      await send('s4', ['visit'], { source: 'affiliate', category: 'home_loan' });
    }

    it('funnel counts, drop-off, source/category/day splits and top lenders are aggregated server-side', async () => {
      await seed();
      const t = await staff();
      const f = (await api('get', '/admin/analytics/funnel', t).expect(200)).body.data;
      const by = Object.fromEntries(
        f.steps.map((s: { step: string; sessions: number }) => [s.step, s.sessions]),
      );
      expect(by).toMatchObject({
        visit: 4,
        product_view: 3,
        eligibility_start: 2,
        offer_view: 1,
        application_submit: 1,
        disbursal: 0,
      });
      expect(f.dropOff[0]).toMatchObject({
        from: 'visit',
        to: 'product_view',
        lost: 1,
        dropPct: 25,
      });
      expect(f.bySource.find((x: { key: string }) => x.key === 'seo').counts.visit).toBe(2);
      expect(f.byDay).toHaveLength(1);
      const seo = (
        await api('get', '/admin/analytics/funnel?source=seo&category=personal_loan', t).expect(200)
      ).body.data;
      expect(seo.steps[0].sessions).toBe(2);
      const top = (await api('get', '/admin/analytics/top', t).expect(200)).body.data;
      expect(top.lenders[0]).toMatchObject({ key: 'Alpha Bank' });
      expect(top.products[0].key).toBe('alpha-pl');
      await api('get', '/admin/analytics/funnel?from=2030-01-01&to=2029-01-01', t).expect(400);
      const future = (
        await api(
          'get',
          `/admin/analytics/funnel?from=${new Date(Date.now() + 86_400_000).toISOString()}&to=${new Date(Date.now() + 2 * 86_400_000).toISOString()}`,
          t,
        ).expect(200)
      ).body.data;
      expect(future.steps[0].sessions).toBe(0);
    });

    it('requires reports:view / experiments:manage; per-lender lead quality comes from operational tables', async () => {
      const none = await staff(['security_admin']);
      await api('get', '/admin/analytics/funnel', none).expect(403);
      await api('get', '/admin/experiments', none).expect(403);
      const t = await staff();
      expect((await api('get', '/admin/analytics/lead-quality', t).expect(200)).body.data).toEqual(
        [],
      );
    });
  });

  describe('experiments', () => {
    const variants = [
      { key: 'control', weightBps: 5000 },
      { key: 'b', weightBps: 5000 },
    ];
    it('validates weights; only draft experiments are editable; runs are limited', async () => {
      const t = await staff();
      await api('post', '/admin/experiments', t, {
        key: 'cta_color',
        variants: [
          { key: 'control', weightBps: 4000 },
          { key: 'b', weightBps: 4000 },
        ],
      }).expect(400);
      await api('post', '/admin/experiments', t, { key: 'Bad Key', variants }).expect(400);
      await api('post', '/admin/experiments', t, {
        key: 'cta_color',
        variants: [{ key: 'control', weightBps: 10000 }],
      }).expect(400);
      await api('post', '/admin/experiments', t, {
        key: 'cta_color',
        name: 'CTA',
        variants,
      }).expect(201);
      await api('post', '/admin/experiments', t, { key: 'cta_color', variants }).expect(409);
      await api('put', '/admin/experiments/cta_color', t, {
        variants: [
          { key: 'control', weightBps: 2000 },
          { key: 'b', weightBps: 8000 },
        ],
      }).expect(200);
      await api('post', '/admin/experiments/cta_color/status', t, { status: 'COMPLETED' }).expect(
        409,
      );
      await api('post', '/admin/experiments/cta_color/status', t, { status: 'RUNNING' }).expect(
        200,
      );
      await api('put', '/admin/experiments/cta_color', t, { variants }).expect(409);
      expect(() =>
        validateVariants([
          { key: 'a', weightBps: 1 },
          { key: 'b', weightBps: 9999 },
        ]),
      ).not.toThrow();
    });

    it('assignment is deterministic per anonymous id, roughly follows the weights, and is stored only with consent', async () => {
      const t = await staff();
      await api('post', '/admin/experiments', t, { key: 'hero_copy', variants }).expect(201);
      const before = await api('get', `/experiments/hero_copy/assignment?anonId=${ANON}`).expect(
        200,
      );
      expect(before.body.data).toEqual({ key: 'hero_copy', variant: 'control', running: false });
      await api('post', '/admin/experiments/hero_copy/status', t, { status: 'RUNNING' }).expect(
        200,
      );
      const first = (
        await api('get', `/experiments/hero_copy/assignment?anonId=${ANON}`).expect(200)
      ).body.data;
      for (let i = 0; i < 5; i++)
        expect(
          (await api('get', `/experiments/hero_copy/assignment?anonId=${ANON}`).expect(200)).body
            .data,
        ).toEqual(first);
      expect(await prisma.experimentAssignment.count()).toBe(0); // no consent => nothing persisted
      await api('get', `/experiments/hero_copy/assignment?anonId=${ANON}&consent=ANALYTICS`).expect(
        200,
      );
      await api('get', `/experiments/hero_copy/assignment?anonId=${ANON}&consent=ANALYTICS`).expect(
        200,
      );
      const stored = await prisma.experimentAssignment.findMany();
      expect(stored).toHaveLength(1);
      expect(stored[0]!.variant).toBe(first.variant);
      expect(JSON.stringify(stored)).not.toContain(ANON);
      await api('get', `/experiments/hero_copy/assignment?anonId=${ANON}&consent=ANALYTICS`)
        .set('DNT', '1')
        .expect(200);
      await api('get', '/experiments/nope_nope/assignment?anonId=' + ANON).expect(404);
      await api('get', '/experiments/hero_copy/assignment?anonId=short').expect(400);
      // distribution over many ids is close to 50/50 and stable across calls
      const counts: Record<string, number> = { control: 0, b: 0 };
      for (let i = 0; i < 400; i++) {
        const v = (
          await api(
            'get',
            `/experiments/hero_copy/assignment?anonId=user_${String(i).padStart(12, '0')}`,
          )
        ).body.data.variant as string;
        counts[v] = (counts[v] ?? 0) + 1;
      }
      expect(counts.control).toBeGreaterThan(140);
      expect(counts.b).toBeGreaterThan(140);
    });

    it('pickVariant is a pure function of the bucket', () => {
      expect(pickVariant(0, variants)).toBe('control');
      expect(pickVariant(4999, variants)).toBe('control');
      expect(pickVariant(5000, variants)).toBe('b');
      expect(pickVariant(9999, variants)).toBe('b');
    });

    it('results include a sample-ratio check and exposure-to-goal conversion', async () => {
      const t = await staff();
      await api('post', '/admin/experiments', t, { key: 'srm_demo', variants }).expect(201);
      await api('post', '/admin/experiments/srm_demo/status', t, { status: 'RUNNING' }).expect(200);
      // a heavily skewed assignment table must be flagged
      const exp = await prisma.experiment.findUniqueOrThrow({ where: { key: 'srm_demo' } });
      await prisma.experimentAssignment.createMany({
        data: Array.from({ length: 200 }, (_, i) => ({
          experimentKey: exp.key,
          subjectHash: `h${i}`,
          variant: i < 170 ? 'control' : 'b',
        })),
      });
      await api('post', '/events', undefined, {
        anonId: ANON,
        consent: 'ANALYTICS',
        events: [
          { name: 'experiment_exposure', props: { experiment: 'srm_demo', variant: 'b' } },
          { name: 'application_submit' },
        ],
      }).expect(202);
      const r = (await api('get', '/admin/experiments/srm_demo/results', t).expect(200)).body.data;
      expect(r.sampleRatioMismatch).toBe(true);
      expect(r.variants.find((v: { variant: string }) => v.variant === 'b')).toMatchObject({
        assigned: 30,
        exposed: 1,
        converted: 1,
        conversionPct: 100,
      });
      expect(r.guardrails.length).toBeGreaterThan(2);
      await api('get', '/admin/experiments/srm_demo/results?goal=bogus', t).expect(400);
    });
  });

  describe('rate limiting', () => {
    it('POST /events is rate limited per client (429 once the per-minute budget is spent)', async () => {
      process.env.THROTTLE_EVENTS_PER_MINUTE = '3';
      try {
        const body = { anonId: ANON, consent: 'ESSENTIAL', events: [{ name: 'visit' }] };
        const codes: number[] = [];
        for (let i = 0; i < 12; i++)
          codes.push((await api('post', '/events', undefined, body)).status);
        expect(codes).toContain(429);
        expect(codes.every((c) => c === 202 || c === 429)).toBe(true);
      } finally {
        delete process.env.THROTTLE_EVENTS_PER_MINUTE;
      }
    });
  });
});
