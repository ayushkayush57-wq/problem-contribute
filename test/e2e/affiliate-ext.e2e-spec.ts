import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { createHmac } from 'node:crypto';
import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';
import { CryptoService } from '../../src/common/crypto/crypto.service';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { JobsService } from '../../src/infrastructure/jobs/jobs.service';
import { canonical } from '../../src/modules/postbacks/postbacks.service';
import { ClickBuffer } from '../../src/modules/tracking/click-buffer.service';
import {
  auth,
  bootApp,
  consentsAll,
  makeStaff,
  newPhone,
  PASSWORD,
  resetData,
  seedConsent,
  setSetting,
  signWebhook,
} from './helpers';

jest.setTimeout(180_000);
const SECRET = 'whsec_' + 'e'.repeat(32);

describe('E13 affiliate extensions: sub-IDs, postbacks, time series, creatives (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jobs: JobsService;
  const srv = () => app.getHttpServer();
  type M = 'get' | 'post' | 'put' | 'patch' | 'delete';
  const api = (m: M, path: string, token?: string, body?: object) => {
    let r = request(srv())[m](`/api/v1${path}`);
    if (token) r = r.set(auth(token));
    return body ? r.send(body) : r;
  };
  const drain = async () => {
    await app.get(ClickBuffer).flush();
    for (let i = 0; i < 8; i++) if ((await jobs.runDue(50)) === 0) break;
  };

  // local receiver for postbacks
  let receiver: Server;
  let port = 0;
  const hits: { url: string; method: string; body: string }[] = [];
  let respond = 200;
  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    jobs = app.get(JobsService);
    receiver = createServer((req: IncomingMessage, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        hits.push({ url: req.url ?? '', method: req.method ?? '', body });
        res.statusCode = respond;
        res.end('ok');
      });
    });
    await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
    port = (receiver.address() as AddressInfo).port;
  });
  beforeEach(async () => {
    await resetData(prisma);
    hits.length = 0;
    respond = 200;
    const { LeadsService } = await import('../../src/modules/leads/leads.service');
    await app.get(LeadsService).onModuleInit();
  });
  afterAll(async () => {
    await new Promise((r) => receiver.close(r));
    await app.close();
  });

  const rid = () => Math.random().toString(36).slice(2, 12);
  async function world() {
    await seedConsent(app);
    await setSetting(prisma, 'compliance.regulated_lending_referrals_enabled', true);
    const cat = await prisma.productCategory.upsert({
      where: { key: 'personal_loan' },
      update: {},
      create: { key: 'personal_loan', name: 'PL', vertical: 'LOAN' },
    });
    const partner = await prisma.partner.create({
      data: {
        publicId: `prt_${rid()}`,
        legalName: 'Bank',
        displayName: 'Bank',
        type: 'LENDER',
        status: 'APPROVED',
        coverage: ['IN'],
      },
    });
    await prisma.partnerContract.create({
      data: {
        partnerId: partner.id,
        reference: 'C',
        effectiveFrom: new Date(Date.now() - 86_400_000),
      },
    });
    await prisma.partnerIntegration.create({
      data: {
        partnerId: partner.id,
        kind: 'LEAD_SUBMISSION',
        adapter: 'simulator',
        mode: 'SIMULATOR',
        enabled: true,
        config: {},
        webhookSecretEncrypted: app.get(CryptoService).encrypt(SECRET),
      },
    });
    const admin = await makeStaff(prisma, ['super_admin']);
    const product = await prisma.product.create({
      data: {
        publicId: `prd_${rid()}`,
        slug: `pl-${rid()}`,
        name: 'PL',
        categoryId: cat.id,
        partnerId: partner.id,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        dataSource: 'x',
        lastVerifiedAt: new Date(),
        disclaimers: ['d'],
        createdBy: admin.id,
        updatedBy: admin.id,
        loan: { create: { loanType: 'PERSONAL' } },
      },
    });
    await prisma.partnerProduct.create({
      data: { partnerId: partner.id, productId: product.id, approved: true },
    });
    const campaign = await prisma.campaign.create({
      data: {
        publicId: `cmp_${rid()}`,
        code: `C${rid().toUpperCase()}`,
        name: 'Camp',
        ownerId: admin.id,
        status: 'ACTIVE',
        startsAt: new Date(Date.now() - 3_600_000),
        endsAt: new Date(Date.now() + 30 * 86_400_000),
        qualifyingEvent: 'PARTNER_CONFIRMED',
        complianceNotes: 'ok',
        products: { create: [{ productId: product.id }] },
        landingPages: { create: [{ path: '/personal-loan', label: 'PL page' }] },
        creatives: {
          create: [
            {
              kind: 'BANNER',
              title: 'Approved banner',
              ref: 'https://cdn.example.test/a.png',
              approved: true,
            },
            { kind: 'COPY', title: 'Draft copy', ref: 'Buy now', approved: false },
          ],
        },
      },
      include: { landingPages: true },
    });
    return { partner, product, campaign };
  }
  async function publisher() {
    const email = `pub${Date.now()}${rid()}@example.test`;
    const user = await prisma.user.create({
      data: { type: 'AFFILIATE', email, fullName: 'Pub', passwordHash: await hash(PASSWORD) },
    });
    const p = await prisma.publisher.create({
      data: {
        publicId: `aff_${rid()}`,
        userId: user.id,
        type: 'AFFILIATE',
        status: 'ACTIVE',
        displayName: 'Pub',
        termsVersion: '2026-01',
        termsAcceptedAt: new Date(),
      },
    });
    const l = await request(srv())
      .post('/api/v1/portal/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return { p, token: l.body.data.accessToken as string };
  }
  const click = (code: string) =>
    request(srv())
      .get(`/r/${code}`)
      .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120')
      .redirects(0);

  async function linkAndLead(utm: Record<string, string> = {}) {
    const w = await world();
    const pub = await publisher();
    await prisma.campaignParticipant.create({
      data: { campaignId: w.campaign.id, publisherId: pub.p.id, status: 'APPROVED' },
    });
    const link = (
      await api('post', '/portal/links', pub.token, {
        campaignId: w.campaign.id,
        landingPageId: w.campaign.landingPages[0]!.id,
        utm,
      }).expect(201)
    ).body.data;
    const redirect = await click(link.code);
    const clickId = new URL(redirect.headers.location as string).searchParams.get('fin_ref')!;
    await app.get(ClickBuffer).flush();
    const lead = await request(srv())
      .post('/api/v1/leads')
      .send({
        productSlug: w.product.slug,
        name: 'Test Lead',
        phone: newPhone(),
        city: 'Pune',
        consents: consentsAll(),
        clickId,
      })
      .expect(202);
    await drain();
    return { w, pub, link, redirect, clickId, ref: lead.body.data.reference as string };
  }
  async function confirm(w: Awaited<ReturnType<typeof world>>, ref: string) {
    const lead = await prisma.lead.update({
      where: { publicId: ref },
      data: { status: 'PARTNER_ACCEPTED' },
    });
    await prisma.partnerSubmission.create({
      data: {
        leadId: lead.id,
        partnerId: w.partner.id,
        idempotencyKey: `k:${lead.id}`,
        status: 'ACCEPTED',
      },
    });
    const { raw, header } = signWebhook(SECRET, {
      eventId: `evt-${rid()}`,
      type: 'APPROVED',
      leadRef: ref,
    });
    await request(srv())
      .post(`/api/v1/webhooks/partners/${w.partner.publicId}/events`)
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(raw)
      .expect(202);
    await drain();
  }

  describe('sub-IDs', () => {
    it('are validated, stored in the link and echoed on the landing URL', async () => {
      const w = await world();
      const pub = await publisher();
      await prisma.campaignParticipant.create({
        data: { campaignId: w.campaign.id, publisherId: pub.p.id, status: 'APPROVED' },
      });
      const body = (utm: object) => ({
        campaignId: w.campaign.id,
        landingPageId: w.campaign.landingPages[0]!.id,
        utm,
      });
      await api('post', '/portal/links', pub.token, body({ sub4: 'x' })).expect(400);
      await api('post', '/portal/links', pub.token, body({ sub1: 'has space' })).expect(400);
      const link = (
        await api(
          'post',
          '/portal/links',
          pub.token,
          body({ sub1: 'banner-a', sub2: 'homepage', sub3: 'v2', utm_medium: 'email' }),
        ).expect(201)
      ).body.data;
      expect(link.utm).toMatchObject({
        sub1: 'banner-a',
        sub2: 'homepage',
        sub3: 'v2',
        utm_medium: 'email',
      });
      const loc = new URL((await click(link.code)).headers.location as string);
      expect(loc.searchParams.get('sub1')).toBe('banner-a');
      expect(loc.searchParams.get('sub3')).toBe('v2');
    });
  });

  describe('postbacks', () => {
    const cfgBody = (extra: object = {}) => ({
      url: `http://127.0.0.1:${port}/pb?aff=7`,
      method: 'GET',
      enabled: true,
      ...extra,
    });

    it('configuration validates the URL and shows the signing secret exactly once', async () => {
      const pub = await publisher();
      expect(
        (await api('get', '/portal/postback', pub.token).expect(200)).body.data.config,
      ).toBeNull();
      await api('put', '/portal/postback', pub.token, cfgBody({ url: 'not a url' })).expect(400);
      await api(
        'put',
        '/portal/postback',
        pub.token,
        cfgBody({ url: 'ftp://x.example.test/p' }),
      ).expect(400);
      await api('put', '/portal/postback', pub.token, cfgBody({ method: 'DELETE' })).expect(400);
      const saved = (await api('put', '/portal/postback', pub.token, cfgBody()).expect(200)).body
        .data;
      expect(saved.secret).toMatch(/^pbs_/);
      const again = (await api('put', '/portal/postback', pub.token, cfgBody()).expect(200)).body
        .data;
      expect(again.secret).toBeUndefined();
      const view = (await api('get', '/portal/postback', pub.token).expect(200)).body.data.config;
      expect(view).toEqual({ url: cfgBody().url, method: 'GET', enabled: true, hasSecret: true });
      expect(JSON.stringify(view)).not.toContain(saved.secret);
      const stored = await prisma.systemSetting.findFirstOrThrow({
        where: { key: { startsWith: 'publisher.postback.' } },
      });
      expect(JSON.stringify(stored.value)).not.toContain(saved.secret); // encrypted at rest
      const rotated = (
        await api('put', '/portal/postback', pub.token, cfgBody({ rotateSecret: true })).expect(200)
      ).body.data;
      expect(rotated.secret).not.toBe(saved.secret);
      await api('put', '/portal/postback', undefined, cfgBody()).expect(401);
    });

    it('a validated conversion fires a signed server-to-server call carrying click id and sub-IDs, and is logged', async () => {
      const x = await linkAndLead({ sub1: 'banner-a', sub2: 'home' });
      const secret = (await api('put', '/portal/postback', x.pub.token, cfgBody()).expect(200)).body
        .data.secret as string;
      await confirm(x.w, x.ref);
      expect(hits).toHaveLength(1);
      const u = new URL(`http://x${hits[0]!.url}`);
      expect(hits[0]!.method).toBe('GET');
      expect(u.pathname).toBe('/pb');
      expect(u.searchParams.get('aff')).toBe('7'); // existing query string is preserved
      expect(u.searchParams.get('click_id')).toBe(x.clickId);
      expect(u.searchParams.get('sub1')).toBe('banner-a');
      expect(u.searchParams.get('sub2')).toBe('home');
      expect(u.searchParams.get('type')).toBe('PARTNER_CONFIRMED');
      expect(u.searchParams.get('status')).toBe('VALID');
      expect(hits[0]!.url).not.toMatch(/phone|name|email|city/i); // no PII in postbacks
      const params = Object.fromEntries(
        [...u.searchParams.entries()].filter(([k]) => !['aff', 'sig'].includes(k)),
      );
      const expected = createHmac('sha256', secret).update(canonical(params)).digest('hex');
      expect(u.searchParams.get('sig')).toBe(expected);
      const log = (await api('get', '/portal/postback/deliveries', x.pub.token).expect(200)).body
        .data;
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({ result: 'DELIVERED', type: 'PARTNER_CONFIRMED' });
      // another publisher sees nothing of this log
      const other = await publisher();
      expect(
        (await api('get', '/portal/postback/deliveries', other.token).expect(200)).body.data,
      ).toEqual([]);
    });

    it('POST method sends a form body; disabled or missing config sends nothing', async () => {
      const x = await linkAndLead();
      await api(
        'put',
        '/portal/postback',
        x.pub.token,
        cfgBody({ method: 'POST', enabled: false }),
      ).expect(200);
      await confirm(x.w, x.ref);
      expect(hits).toHaveLength(0);
      const y = await linkAndLead();
      await api('put', '/portal/postback', y.pub.token, cfgBody({ method: 'POST' })).expect(200);
      await confirm(y.w, y.ref);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.method).toBe('POST');
      expect(new URLSearchParams(hits[0]!.body).get('sig')).toMatch(/^[0-9a-f]{64}$/);
    });

    it('failures are retried with backoff, logged, and a failed delivery can be re-queued', async () => {
      const x = await linkAndLead();
      await api('put', '/portal/postback', x.pub.token, cfgBody()).expect(200);
      respond = 500;
      await confirm(x.w, x.ref);
      expect(hits).toHaveLength(1);
      let log = (await api('get', '/portal/postback/deliveries', x.pub.token).expect(200)).body
        .data;
      expect(log[0]).toMatchObject({ result: 'RETRYING' });
      expect(log[0].detail).toMatchObject({ attempts: 1, httpStatus: 500 });
      // backoff means nothing is due yet
      await drain();
      expect(hits).toHaveLength(1);
      // time passes, the endpoint recovers
      respond = 200;
      await prisma.job.updateMany({
        where: { queue: 'postback.deliver', status: 'FAILED' },
        data: { runAt: new Date() },
      });
      await drain();
      expect(hits).toHaveLength(2);
      log = (await api('get', '/portal/postback/deliveries', x.pub.token).expect(200)).body.data;
      expect(log[0]).toMatchObject({ result: 'DELIVERED' });
      expect(log[0].detail.attempts).toBe(2);
    });

    it('exhausted retries end FAILED (dead-lettered) and can be retried by the publisher', async () => {
      const x = await linkAndLead();
      await api('put', '/portal/postback', x.pub.token, cfgBody()).expect(200);
      respond = 500;
      await confirm(x.w, x.ref);
      for (let i = 0; i < 6; i++) {
        await prisma.job.updateMany({
          where: { queue: 'postback.deliver', status: 'FAILED' },
          data: { runAt: new Date() },
        });
        await drain();
      }
      const log = (await api('get', '/portal/postback/deliveries', x.pub.token).expect(200)).body
        .data;
      expect(log[0]).toMatchObject({ result: 'FAILED' });
      expect(await prisma.job.count({ where: { queue: 'postback.deliver', status: 'DEAD' } })).toBe(
        1,
      );
      respond = 200;
      const before = hits.length;
      await api('post', `/portal/postback/deliveries/${log[0].id}/retry`, x.pub.token).expect(200);
      await drain();
      expect(hits.length).toBe(before + 1);
      expect(
        (await api('get', '/portal/postback/deliveries', x.pub.token).expect(200)).body.data[0]
          .result,
      ).toBe('DELIVERED');
      const other = await publisher();
      await api('post', `/portal/postback/deliveries/${log[0].id}/retry`, other.token).expect(404);
    });
  });

  describe('reports and creatives', () => {
    it('time series is aggregated per day for the caller only; creatives list approved items of joined campaigns', async () => {
      const x = await linkAndLead();
      await confirm(x.w, x.ref);
      const ts = (await api('get', '/portal/reports/timeseries', x.pub.token).expect(200)).body
        .data;
      const today = new Date().toISOString().slice(0, 10);
      expect(ts.points).toEqual([{ day: today, clicks: 1, leads: 1, conversions: 2 }]); // LEAD + PARTNER_CONFIRMED
      const other = await publisher();
      expect(
        (await api('get', '/portal/reports/timeseries', other.token).expect(200)).body.data.points,
      ).toEqual([]);
      await api(
        'get',
        `/portal/reports/timeseries?from=${new Date().toISOString()}&to=2020-01-01`,
        x.pub.token,
      ).expect(400);
      const cr = (await api('get', '/portal/creatives', x.pub.token).expect(200)).body.data;
      expect(cr.map((c: { title: string }) => c.title)).toEqual(['Approved banner']);
      expect((await api('get', '/portal/creatives', other.token).expect(200)).body.data).toEqual(
        [],
      );
    });
  });
});
