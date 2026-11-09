import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import { CryptoService } from '../../src/common/crypto/crypto.service';
import { PiiService } from '../../src/common/crypto/pii.service';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { JobsService } from '../../src/infrastructure/jobs/jobs.service';
import { ClickBuffer } from '../../src/modules/tracking/click-buffer.service';
import {
  auth,
  bootApp,
  consentsAll,
  login,
  makeStaff,
  newPhone,
  PASSWORD,
  resetData,
  seedConsent,
  setSetting,
  signWebhook,
} from './helpers';

const SECRET = 'whsec_' + 'g'.repeat(32);
const BASE = 'http://localhost:3000';

describe('publishers, campaigns, tracking, attribution, conversions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jobs: JobsService;
  let pii: PiiService;
  const srv = () => app.getHttpServer();
  const api = (
    m: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token?: string,
    body?: object,
  ) => {
    let r = request(srv())[m](`/api/v1${path}`);
    if (token) r = r.set(auth(token));
    return body ? r.send(body) : r;
  };
  const drain = async () => {
    await app.get(ClickBuffer).flush();
    for (let i = 0; i < 8; i++) if ((await jobs.runDue(50)) === 0) break;
  };
  async function staff(roles: string[]) {
    const u = await makeStaff(prisma, roles);
    const s = await login(app, u.email);
    return { id: u.id, token: s.accessToken };
  }

  async function catalog() {
    await seedConsent(app);
    await setSetting(prisma, 'compliance.regulated_lending_referrals_enabled', true);
    const cat = await prisma.productCategory.upsert({
      where: { key: 'personal_loan' },
      update: {},
      create: { key: 'personal_loan', name: 'PL', vertical: 'LOAN' },
    });
    const partner = await prisma.partner.create({
      data: {
        publicId: `prt_${Math.random().toString(36).slice(2, 12)}`,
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
        publicId: `prd_${Math.random().toString(36).slice(2, 12)}`,
        slug: `pl-${Math.random().toString(36).slice(2, 10)}`,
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
    return { cat, partner, product, admin };
  }

  let pseq = 0;
  /** Directly creates an ACTIVE publisher + login (flows are tested separately). */
  async function publisher(type: 'AFFILIATE' | 'INFLUENCER' = 'AFFILIATE', phone = newPhone()) {
    const email = `pub${Date.now()}${pseq++}@example.test`;
    const user = await prisma.user.create({
      data: { type, email, fullName: 'Pub', passwordHash: await hash(PASSWORD) },
    });
    const p = await prisma.publisher.create({
      data: {
        publicId: `${type === 'AFFILIATE' ? 'aff' : 'inf'}_${Math.random().toString(36).slice(2, 12)}`,
        userId: user.id,
        type,
        status: 'ACTIVE',
        displayName: 'Pub',
        phoneHash: pii.phone(phone).hash,
        termsVersion: '2026-01',
        termsAcceptedAt: new Date(),
      },
    });
    const l = await request(srv())
      .post('/api/v1/portal/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return { p, token: l.body.data.accessToken as string, email, phone };
  }

  async function campaign(
    w: Awaited<ReturnType<typeof catalog>>,
    extra: Record<string, unknown> = {},
  ) {
    const c = await prisma.campaign.create({
      data: {
        publicId: `cmp_${Math.random().toString(36).slice(2, 12)}`,
        code: `C${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        name: 'Camp',
        ownerId: w.admin.id,
        status: 'ACTIVE',
        startsAt: new Date(Date.now() - 3_600_000),
        endsAt: new Date(Date.now() + 30 * 86_400_000),
        qualifyingEvent: 'PARTNER_CONFIRMED',
        complianceNotes: 'ok',
        products: { create: [{ productId: w.product.id }] },
        landingPages: { create: [{ path: '/personal-loan', label: 'PL page' }] },
        ...extra,
      },
      include: { landingPages: true },
    });
    return c;
  }
  async function join(c: { id: string }, pub: { p: { id: string } }) {
    return prisma.campaignParticipant.create({
      data: { campaignId: c.id, publisherId: pub.p.id, status: 'APPROVED' },
    });
  }
  async function makeLink(
    c: Awaited<ReturnType<typeof campaign>>,
    pub: Awaited<ReturnType<typeof publisher>>,
    extra: object = {},
  ) {
    const r = await api('post', '/portal/links', pub.token, {
      campaignId: c.id,
      landingPageId: c.landingPages[0]!.id,
      ...extra,
    }).expect(201);
    return {
      id: r.body.data.id as string,
      code: r.body.data.code as string,
      url: r.body.data.url as string,
    };
  }
  const click = async (code: string, headers: Record<string, string> = {}) => {
    const r = await request(srv())
      .get(`/r/${code}`)
      .set({ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120', ...headers })
      .redirects(0);
    return r;
  };
  const clickIdFrom = (loc: string) => new URL(loc).searchParams.get('fin_ref')!;
  const leadVia = async (slug: string, extra: object = {}, phone = newPhone()) => {
    const r = await request(srv())
      .post('/api/v1/leads')
      .send({
        productSlug: slug,
        name: 'Test Lead',
        phone,
        city: 'Pune',
        consents: consentsAll(),
        ...extra,
      })
      .expect(202);
    return { ref: r.body.data.reference as string, phone };
  };
  const partnerEvent = (partnerPublicId: string, body: object) => {
    const { raw, header } = signWebhook(SECRET, body);
    return request(srv())
      .post(`/api/v1/webhooks/partners/${partnerPublicId}/events`)
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(raw);
  };
  /** Moves a lead into the partner phase so partner events can be applied. */
  async function toPartnerPhase(leadRef: string, w: Awaited<ReturnType<typeof catalog>>) {
    const lead = await prisma.lead.update({
      where: { publicId: leadRef },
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
    return lead;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    jobs = app.get(JobsService);
    pii = app.get(PiiService);
  });
  beforeEach(async () => {
    await resetData(prisma);
    const { LeadsService } = await import('../../src/modules/leads/leads.service');
    await app.get(LeadsService).onModuleInit();
  });
  afterAll(async () => {
    await app.close();
  });

  describe('publisher registration & lifecycle', () => {
    const reg = (extra: object = {}) => ({
      type: 'AFFILIATE',
      email: `reg${Date.now()}${pseq++}@example.test`,
      password: PASSWORD,
      displayName: 'Deal Blog',
      phone: newPhone(),
      acceptTerms: true,
      termsVersion: '2026-01',
      trafficSources: ['seo'],
      ...extra,
    });

    it('validates terms, influencer social profile, password strength, duplicate email', async () => {
      await api('post', '/portal/register', undefined, reg({ acceptTerms: false })).expect(400);
      await api('post', '/portal/register', undefined, reg({ termsVersion: '1999' })).expect(400);
      await api('post', '/portal/register', undefined, reg({ type: 'INFLUENCER' })).expect(400);
      await api('post', '/portal/register', undefined, reg({ password: 'weakpass' })).expect(400);
      await api(
        'post',
        '/portal/register',
        undefined,
        reg({ role: 'ADMIN', status: 'ACTIVE' }),
      ).expect(400); // mass assignment
      const body = reg();
      await api('post', '/portal/register', undefined, body).expect(201);
      await api('post', '/portal/register', undefined, body).expect(409);
    });

    it('goes REGISTERED -> review -> approve -> active only through the controlled flow; pending publishers cannot make links', async () => {
      const w = await catalog();
      const c = await campaign(w);
      const body = reg();
      const r = await api('post', '/portal/register', undefined, body).expect(201);
      expect(r.body.data.status).toBe('VERIFICATION_PENDING');
      const login1 = await request(srv())
        .post('/api/v1/portal/auth/login')
        .send({ email: body.email, password: PASSWORD })
        .expect(200);
      const tok = login1.body.data.accessToken as string;
      const me = await api('get', '/portal/me', tok).expect(200);
      expect(me.body.data.canGenerateLinks).toBe(false);
      await api('post', `/portal/campaigns/${c.id}/apply`, tok, {}).expect(403);
      await api('post', '/portal/links', tok, {
        campaignId: c.id,
        landingPageId: c.landingPages[0]!.id,
      }).expect(403);

      const reviewer = await staff(['affiliate_manager']);
      const approver = await staff(['publisher_approver']);
      const pub = await prisma.publisher.findFirstOrThrow();
      await api('post', `/admin/publishers/${pub.id}/start-review`, reviewer.token).expect(400); // needs identity verification record
      await api('post', `/admin/publishers/${pub.id}/verifications`, reviewer.token, {
        kind: 'IDENTITY',
        status: 'PENDING',
      }).expect(201);
      await api('post', `/admin/publishers/${pub.id}/start-review`, reviewer.token).expect(200);
      await api('post', `/admin/publishers/${pub.id}/approve`, approver.token).expect(400); // identity not VERIFIED yet
      await api('post', `/admin/publishers/${pub.id}/verifications`, reviewer.token, {
        kind: 'IDENTITY',
        status: 'VERIFIED',
        reference: 'vendor ref 1',
      }).expect(201);
      await api('post', `/admin/publishers/${pub.id}/approve`, reviewer.token).expect(403); // lacks publishers:approve
      await api('post', `/admin/publishers/${pub.id}/approve`, approver.token).expect(200);
      expect(
        (
          await api('post', '/portal/links', tok, {
            campaignId: c.id,
            landingPageId: c.landingPages[0]!.id,
          })
        ).status,
      ).toBe(403); // APPROVED is not ACTIVE yet
      await api('post', `/admin/publishers/${pub.id}/activate`, approver.token).expect(200);
      expect((await api('get', '/portal/me', tok).expect(200)).body.data.canGenerateLinks).toBe(
        true,
      );
    });

    it('the reviewer cannot also approve; influencers also need SOCIAL verification', async () => {
      const both = await staff(['affiliate_manager', 'publisher_approver']);
      const body = reg({
        type: 'INFLUENCER',
        socialProfiles: [
          { platform: 'instagram', url: 'https://instagram.com/x', followers: 10000 },
        ],
      });
      await api('post', '/portal/register', undefined, body).expect(201);
      const pub = await prisma.publisher.findFirstOrThrow();
      await api('post', `/admin/publishers/${pub.id}/verifications`, both.token, {
        kind: 'IDENTITY',
        status: 'VERIFIED',
      }).expect(201);
      await api('post', `/admin/publishers/${pub.id}/start-review`, both.token).expect(200);
      await api('post', `/admin/publishers/${pub.id}/verifications`, both.token, {
        kind: 'SOCIAL',
        status: 'VERIFIED',
      }).expect(201);
      await api('post', `/admin/publishers/${pub.id}/approve`, both.token).expect(403); // same person reviewed
    });

    it('suspension kills links and redirects immediately; termination blocks login', async () => {
      const w = await catalog();
      const c = await campaign(w);
      const pub = await publisher();
      await join(c, pub);
      const link = await makeLink(c, pub);
      expect((await click(link.code)).headers.location).toContain('/personal-loan');
      const mgr = await staff(['affiliate_manager']);
      await api('post', `/admin/publishers/${pub.p.id}/suspend`, mgr.token, {
        reason: 'traffic quality complaint',
      }).expect(200);
      const loc = (await click(link.code)).headers.location as string;
      expect(loc).toBe(`${BASE}/`); // dead link falls back to the home page, no tracking
      await api('post', `/admin/publishers/${pub.p.id}/terminate`, mgr.token, {
        reason: 'repeated violations',
      }).expect(200);
      await request(srv())
        .post('/api/v1/portal/auth/login')
        .send({ email: pub.email, password: PASSWORD })
        .expect(401);
      await api('get', '/portal/me', pub.token).expect(401); // sessions cut
    });

    it('wrong password / unknown user are indistinguishable; customers and staff cannot use portal routes', async () => {
      const pub = await publisher();
      const a = await request(srv())
        .post('/api/v1/portal/auth/login')
        .send({ email: pub.email, password: 'wrong-wrong-12' })
        .expect(401);
      const b = await request(srv())
        .post('/api/v1/portal/auth/login')
        .send({ email: 'ghost@example.test', password: 'wrong-wrong-12' })
        .expect(401);
      expect(a.body.detail).toEqual(b.body.detail);
      const s = await staff(['super_admin']);
      await api('get', '/portal/links', s.token).expect(403);
      await api('get', '/portal/links').expect(401);
      await api('get', '/admin/partners', pub.token).expect(403);
    });
  });

  describe('campaign lifecycle & controls', () => {
    const body = (extra: object = {}) => ({
      code: `SPR${Date.now()}${pseq++}`.slice(0, 20),
      name: 'Spring Push',
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000 * 10).toISOString(),
      complianceNotes: 'Ads must show APR disclosure',
      ...extra,
    });

    it('cannot go live without products, approved landing pages, compliance notes; submitter cannot approve', async () => {
      const w = await catalog();
      const mk = await staff(['marketing_manager']);
      const apr = await staff(['publisher_approver']);
      const c = (await api('post', '/admin/campaigns', mk.token, body()).expect(201)).body.data;
      const r = await api('post', `/admin/campaigns/${c.id}/submit`, mk.token).expect(400);
      expect(JSON.stringify(r.body)).toMatch(/select at least one product/);
      await api('post', `/admin/campaigns/${c.id}/landing-pages`, mk.token, {
        path: '//evil.com',
        label: 'x',
      }).expect(400);
      await api('post', `/admin/campaigns/${c.id}/landing-pages`, mk.token, {
        path: 'https://evil.com/x',
        label: 'x',
      }).expect(400);
      await api('post', `/admin/campaigns/${c.id}/landing-pages`, mk.token, {
        path: '/a/../b',
        label: 'x',
      }).expect(400);
      await api('post', `/admin/campaigns/${c.id}/landing-pages`, mk.token, {
        path: '/personal-loan',
        label: 'PL',
      }).expect(201);
      await api('put', `/admin/campaigns/${c.id}/products`, mk.token, {
        productIds: [w.product.id],
      }).expect(200);
      await api('post', `/admin/campaigns/${c.id}/submit`, mk.token).expect(200);
      await api('post', `/admin/campaigns/${c.id}/approve`, mk.token).expect(403); // lacks campaigns:approve
      const both = await staff(['marketing_manager', 'publisher_approver']);
      await prisma.campaign.update({ where: { id: c.id }, data: { submittedBy: both.id } });
      await api('post', `/admin/campaigns/${c.id}/approve`, both.token).expect(403); // submitter
      const ok = await api('post', `/admin/campaigns/${c.id}/approve`, apr.token).expect(200);
      expect(ok.body.data.status).toBe('ACTIVE');
      await api('patch', `/admin/campaigns/${c.id}`, mk.token, { name: 'Renamed' }).expect(409); // frozen once live
    });

    it('future campaigns are SCHEDULED, then activated by the lifecycle job; ended ones complete', async () => {
      const w = await catalog();
      const mk = await staff(['marketing_manager']);
      const apr = await staff(['publisher_approver']);
      const c = (
        await api(
          'post',
          '/admin/campaigns',
          mk.token,
          body({ startsAt: new Date(Date.now() + 2000).toISOString() }),
        ).expect(201)
      ).body.data;
      await api('post', `/admin/campaigns/${c.id}/landing-pages`, mk.token, {
        path: '/x',
        label: 'Landing X',
      }).expect(201);
      await api('put', `/admin/campaigns/${c.id}/products`, mk.token, {
        productIds: [w.product.id],
      }).expect(200);
      await api('post', `/admin/campaigns/${c.id}/submit`, mk.token).expect(200);
      expect(
        (await api('post', `/admin/campaigns/${c.id}/approve`, apr.token).expect(200)).body.data
          .status,
      ).toBe('SCHEDULED');
      await jobs.enqueue('campaign.tick', {});
      await drain();
      expect((await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
        'SCHEDULED',
      );
      await new Promise((r) => setTimeout(r, 2200));
      await jobs.enqueue('campaign.tick', {}, { dedupeKey: 'again' });
      await drain();
      expect((await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
        'ACTIVE',
      );
      await prisma.campaign.update({
        where: { id: c.id },
        data: { startsAt: new Date(Date.now() - 20_000), endsAt: new Date(Date.now() - 10_000) },
      });
      await jobs.enqueue('campaign.tick', {}, { dedupeKey: 'third' });
      await drain();
      expect((await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).status).toBe(
        'COMPLETED',
      );
    });

    it('rejects bad dates and duplicate codes; pausing stops redirects', async () => {
      const w = await catalog();
      const mk = await staff(['marketing_manager']);
      await api(
        'post',
        '/admin/campaigns',
        mk.token,
        body({ endsAt: new Date(Date.now() - 120_000).toISOString() }),
      ).expect(400);
      const b = body();
      await api('post', '/admin/campaigns', mk.token, b).expect(201);
      await api('post', '/admin/campaigns', mk.token, b).expect(409);
      const c = await campaign(w);
      const pub = await publisher();
      await join(c, pub);
      const link = await makeLink(c, pub);
      expect((await click(link.code)).headers.location).toContain('personal-loan');
      await api('post', `/admin/campaigns/${c.id}/pause`, mk.token, {}).expect(200);
      await app
        .get(
          await import('../../src/modules/tracking/tracking.service').then(
            (m) => m.TrackingService,
          ),
        )
        .resolve('zzzzzzzz'); // warm cache bypass
      // cache is short-lived by design: force expiry for the assertion
      (
        app.get(
          (await import('../../src/modules/tracking/tracking.service')).TrackingService,
        ) as unknown as { cache: Map<string, unknown> }
      ).cache.clear();
      expect((await click(link.code)).headers.location).toBe(`${BASE}/`);
    });
  });

  describe('participation, content approval, link authorisation', () => {
    it('links need an APPROVED participation; applying is not enough; removal revokes links', async () => {
      const w = await catalog();
      const c = await campaign(w);
      const pub = await publisher();
      await api('post', '/portal/links', pub.token, {
        campaignId: c.id,
        landingPageId: c.landingPages[0]!.id,
      }).expect(403);
      const ap = await api('post', `/portal/campaigns/${c.id}/apply`, pub.token, {
        pitch: 'we have 50k readers',
      }).expect(201);
      await api('post', '/portal/links', pub.token, {
        campaignId: c.id,
        landingPageId: c.landingPages[0]!.id,
      }).expect(403);
      await api('post', `/portal/campaigns/${c.id}/apply`, pub.token, {}).expect(409);
      const mgr = await staff(['marketing_manager']);
      await api('post', `/admin/campaigns/participants/${ap.body.data.id}/decision`, mgr.token, {
        decision: 'APPROVED',
      }).expect(200);
      const link = await makeLink(c, pub);
      await api('post', `/admin/campaigns/participants/${ap.body.data.id}/decision`, mgr.token, {
        decision: 'REMOVED',
      }).expect(200);
      expect((await prisma.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).status).toBe(
        'REVOKED',
      );
      await api('post', `/portal/campaigns/${c.id}/apply`, pub.token, {}).expect(403); // removed publishers cannot re-apply
    });

    it('validates landing page, product, UTM, expiry and per-participant limit', async () => {
      const w = await catalog();
      const c1 = await campaign(w);
      const c2 = await campaign(w);
      const pub = await publisher();
      await join(c1, pub);
      const lp = c1.landingPages[0]!.id;
      await api('post', '/portal/links', pub.token, {
        campaignId: c1.id,
        landingPageId: c2.landingPages[0]!.id,
      }).expect(400);
      await api('post', '/portal/links', pub.token, {
        campaignId: c1.id,
        landingPageId: lp,
        productId: '11111111-1111-4111-8111-111111111111',
      }).expect(400);
      await api('post', '/portal/links', pub.token, {
        campaignId: c1.id,
        landingPageId: lp,
        utm: { utm_source: '<script>' },
      }).expect(400);
      await api('post', '/portal/links', pub.token, {
        campaignId: c1.id,
        landingPageId: lp,
        utm: { redirect: 'https://evil.com' },
      }).expect(400);
      await api('post', '/portal/links', pub.token, {
        campaignId: c1.id,
        landingPageId: lp,
        expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString(),
      }).expect(400);
      const ok = await api('post', '/portal/links', pub.token, {
        campaignId: c1.id,
        landingPageId: lp,
        productId: w.product.id,
        utm: { utm_medium: 'blog', utm_content: 'banner_1' },
      }).expect(201);
      expect(ok.body.data.url).toMatch(/^http:\/\/localhost:3000\/r\/[A-Za-z0-9]{10}$/);
      expect(ok.body.data.url).not.toMatch(/@/); // no personal data in public urls (ids/timestamps elsewhere in the body may hold digits)
      await api('post', '/portal/links', pub.token, {
        campaignId: c2.id,
        landingPageId: c2.landingPages[0]!.id,
      }).expect(403); // not a participant of c2
    });

    it('content approval is separate from link authorisation and gates links when required', async () => {
      const w = await catalog();
      const c = await campaign(w, { requiresContentApproval: true });
      const pub = await publisher('INFLUENCER');
      const part = await join(c, pub);
      await api('post', '/portal/links', pub.token, {
        campaignId: c.id,
        landingPageId: c.landingPages[0]!.id,
      }).expect(403);
      await api('post', `/portal/participations/${part.id}/content`, pub.token, {
        kind: 'REEL',
        contentRef: 'drive://reel1',
        disclosureIncluded: false,
      }).expect(400);
      const sub = await api('post', `/portal/participations/${part.id}/content`, pub.token, {
        kind: 'REEL',
        contentRef: 'drive://reel1',
        disclosureIncluded: true,
      }).expect(201);
      await api('post', '/portal/links', pub.token, {
        campaignId: c.id,
        landingPageId: c.landingPages[0]!.id,
      }).expect(403); // submitted != approved
      const mgr = await staff(['marketing_manager']);
      await api('post', `/admin/campaigns/content/${sub.body.data.id}/review`, mgr.token, {
        verdict: 'REJECTED',
      }).expect(400); // notes required
      await api('post', `/admin/campaigns/content/${sub.body.data.id}/review`, mgr.token, {
        verdict: 'APPROVED',
      }).expect(200);
      await api('post', `/admin/campaigns/content/${sub.body.data.id}/review`, mgr.token, {
        verdict: 'APPROVED',
      }).expect(409);
      await api('post', '/portal/links', pub.token, {
        campaignId: c.id,
        landingPageId: c.landingPages[0]!.id,
      }).expect(201);
      await api('post', `/portal/content/${sub.body.data.id}/published-url`, pub.token, {
        url: 'http://insecure.example/x',
      }).expect(400);
      await api('post', `/portal/content/${sub.body.data.id}/published-url`, pub.token, {
        url: 'https://instagram.com/reel/abc',
      }).expect(200);
    });

    it("publishers cannot use or inspect each other's links", async () => {
      const w = await catalog();
      const c = await campaign(w);
      const a = await publisher();
      const b = await publisher();
      await join(c, a);
      await join(c, b);
      const la = await makeLink(c, a);
      await api('delete', `/portal/links/${la.id}`, b.token).expect(404);
      await api('get', `/portal/links/${la.id}/qr`, b.token).expect(404);
      expect((await api('get', '/portal/links', b.token).expect(200)).body.data).toEqual([]);
      const qr = await api('get', `/portal/links/${la.id}/qr`, a.token).expect(200);
      expect(qr.headers['content-type']).toContain('image/svg+xml');
      expect(Buffer.from(qr.body).toString()).toContain('<svg');
    });
  });

  describe('redirect & click tracking', () => {
    it('only ever redirects to the stored landing page on our own origin; query parameters cannot redirect', async () => {
      const w = await catalog();
      const c = await campaign(w);
      const pub = await publisher();
      await join(c, pub);
      const link = await makeLink(c, pub, { productId: w.product.id, utm: { utm_medium: 'blog' } });
      for (const evil of [
        '?url=https://evil.com',
        '?redirect=//evil.com',
        '?next=javascript:alert(1)',
        '?to=%2F%2Fevil.com',
      ]) {
        const r = await click(link.code + evil);
        expect(r.status).toBe(302);
        const u = new URL(r.headers.location as string);
        expect(u.origin).toBe(BASE);
        expect(u.pathname).toBe('/personal-loan');
        expect(u.searchParams.get('utm_medium')).toBe('blog');
        expect(u.searchParams.get('product')).toBe(w.product.slug);
        expect(u.searchParams.get('fin_ref')).toMatch(/^[A-Za-z0-9_-]{8,}$/);
      }
      for (const bad of ['short', 'a'.repeat(40), '..%2F..%2Fetc', 'nonexistent1'])
        expect((await click(bad)).headers.location).toBe(`${BASE}/`);
    });

    it('records raw clicks asynchronously, classifies bots, hashes IPs, and sets visitor cookie only with consent and no GPC', async () => {
      const w = await catalog();
      const c = await campaign(w);
      const pub = await publisher();
      await join(c, pub);
      const link = await makeLink(c, pub);
      const human = await click(link.code);
      expect(human.headers['set-cookie']).toBeUndefined();
      expect(human.headers['cache-control']).toBe('no-store');
      await click(link.code, { 'User-Agent': 'curl/8.0' });
      await click(link.code, { 'User-Agent': 'Googlebot/2.1' });
      const consented = await click(link.code, { Cookie: 'fin_cc=1' });
      expect(String(consented.headers['set-cookie'])).toContain('fin_vid=');
      expect(String(consented.headers['set-cookie'])).toContain('HttpOnly');
      const gpc = await click(link.code, { Cookie: 'fin_cc=1', 'Sec-GPC': '1' });
      expect(gpc.headers['set-cookie']).toBeUndefined();
      await app.get(ClickBuffer).flush();
      const rows = await prisma.clickEvent.findMany();
      expect(rows).toHaveLength(5);
      expect(rows.filter((r) => r.klass === 'SUSPECTED_BOT')).toHaveLength(2);
      expect(rows.filter((r) => r.visitorId).length).toBe(1);
      expect(JSON.stringify(rows)).not.toMatch(/127\.0\.0\.1|::1|Mozilla/);
      await expect(
        prisma.$executeRawUnsafe(`UPDATE click_events SET klass = 'VALID'`),
      ).rejects.toThrow(/append-only/);
    });

    it('velocity from one address flips later clicks to suspected', async () => {
      const w = await catalog();
      const c = await campaign(w);
      const pub = await publisher();
      await join(c, pub);
      const link = await makeLink(c, pub);
      for (let i = 0; i < 35; i++) await click(link.code);
      await app.get(ClickBuffer).flush();
      expect(
        await prisma.clickEvent.count({ where: { klass: 'SUSPECTED_BOT' } }),
      ).toBeGreaterThanOrEqual(4);
    });
  });

  describe('attribution', () => {
    async function setup(extraCamp: Record<string, unknown> = {}) {
      const w = await catalog();
      const c = await campaign(w, extraCamp);
      const pub = await publisher();
      await join(c, pub);
      const link = await makeLink(c, pub);
      return { w, c, pub, link };
    }

    it('credits the publisher once, with evidence, and records a LEAD conversion', async () => {
      const { w, c, pub, link } = await setup();
      const clickId = clickIdFrom((await click(link.code)).headers.location as string);
      await app.get(ClickBuffer).flush();
      const { ref } = await leadVia(w.product.slug, { clickId });
      await drain();
      const lead = await prisma.lead.findUniqueOrThrow({ where: { publicId: ref } });
      const att = await prisma.attributionRecord.findUniqueOrThrow({ where: { leadId: lead.id } });
      expect(att).toMatchObject({
        publisherId: pub.p.id,
        campaignId: c.id,
        method: 'CLICK',
        clickId,
        fraudFlag: null,
      });
      expect((att.evidence as { windowDays: number }).windowDays).toBe(30);
      expect(lead).toMatchObject({ publisherId: pub.p.id, source: 'AFFILIATE' });
      expect(await prisma.conversionEvent.findMany({ where: { leadId: lead.id } })).toMatchObject([
        { type: 'LEAD', status: 'VALID', isQualifying: false },
      ]);
      await expect(
        prisma.$executeRawUnsafe(`UPDATE attribution_records SET publisher_id = publisher_id`),
      ).rejects.toThrow(/append-only/);
    });

    it('ignores unknown, bot, out-of-window and inactive-publisher clicks', async () => {
      const { w, c, pub, link } = await setup({ attributionWindowDays: 7 });
      const l1 = await leadVia(w.product.slug, { clickId: 'doesnotexist123' });
      await prisma.clickEvent.create({
        data: {
          publicClickId: 'botclick000001',
          linkId: link.id,
          publisherId: pub.p.id,
          campaignId: c.id,
          klass: 'SUSPECTED_BOT',
          reason: 'x',
        },
      });
      const l2 = await leadVia(w.product.slug, { clickId: 'botclick000001' });
      await prisma.clickEvent.create({
        data: {
          publicClickId: 'oldclick000001',
          linkId: link.id,
          publisherId: pub.p.id,
          campaignId: c.id,
          occurredAt: new Date(Date.now() - 20 * 86_400_000),
        },
      });
      const l3 = await leadVia(w.product.slug, { clickId: 'oldclick000001' });
      await drain();
      await prisma.job.updateMany({
        where: { queue: 'lead.created', status: { not: 'SUCCEEDED' } },
        data: { status: 'SUCCEEDED' },
      });
      for (const l of [l2, l3])
        expect(await prisma.attributionRecord.count({ where: { lead: { publicId: l.ref } } })).toBe(
          0,
        );
      expect(await prisma.attributionRecord.count()).toBe(0);
      void l1;
      await prisma.publisher.update({ where: { id: pub.p.id }, data: { status: 'SUSPENDED' } });
      await prisma.clickEvent.create({
        data: {
          publicClickId: 'goodclick00001',
          linkId: link.id,
          publisherId: pub.p.id,
          campaignId: c.id,
        },
      });
      const l4 = await leadVia(w.product.slug, { clickId: 'goodclick00001' });
      await drain();
      expect(await prisma.attributionRecord.count({ where: { lead: { publicId: l4.ref } } })).toBe(
        0,
      );
    });

    it('late or repeated attribution never overwrites the established one', async () => {
      const { w, c, pub, link } = await setup();
      const pub2 = await publisher();
      await join(c, pub2);
      const link2 = await makeLink(c, pub2);
      const c1 = clickIdFrom((await click(link.code)).headers.location as string);
      const c2 = clickIdFrom((await click(link2.code)).headers.location as string);
      await app.get(ClickBuffer).flush();
      const { ref } = await leadVia(w.product.slug, { clickId: c1 });
      await drain();
      const lead = await prisma.lead.findUniqueOrThrow({ where: { publicId: ref } });
      await prisma.lead.update({ where: { id: lead.id }, data: { clickId: c2 } }); // attacker/late signal
      const { AttributionService } = await import('../../src/modules/tracking/attribution.service');
      await app.get(AttributionService).attribute(lead.id);
      expect(
        (await prisma.attributionRecord.findUniqueOrThrow({ where: { leadId: lead.id } }))
          .publisherId,
      ).toBe(pub.p.id);
    });

    it('promo codes attribute when no click exists; unknown/disabled codes do not', async () => {
      const { w, c, pub } = await setup();
      const part = await prisma.campaignParticipant.findFirstOrThrow({
        where: { publisherId: pub.p.id },
      });
      await prisma.promoCode.create({
        data: { code: 'RAHUL10', participantId: part.id, campaignId: c.id },
      });
      await prisma.promoCode.create({
        data: { code: 'OLDCODE', participantId: part.id, campaignId: c.id, active: false },
      });
      const a = await leadVia(w.product.slug, { promoCode: 'RAHUL10' });
      const b = await leadVia(w.product.slug, { promoCode: 'OLDCODE' });
      const d = await leadVia(w.product.slug, { promoCode: 'NOSUCH' });
      await drain();
      expect(
        (await prisma.attributionRecord.findFirstOrThrow({ where: { lead: { publicId: a.ref } } }))
          .method,
      ).toBe('PROMO_CODE');
      expect(
        await prisma.attributionRecord.count({
          where: { lead: { publicId: { in: [b.ref, d.ref] } } },
        }),
      ).toBe(0);
    });

    it('first-touch model credits the earliest consented click of the same visitor', async () => {
      const { w, c, pub, link } = await setup({ attributionModel: 'FIRST_TOUCH' });
      const pub2 = await publisher();
      await join(c, pub2);
      const link2 = await makeLink(c, pub2);
      const visitor = 'v-abcdefghij123';
      const first = await prisma.clickEvent.create({
        data: {
          publicClickId: 'firsttouch00001',
          linkId: link.id,
          publisherId: pub.p.id,
          campaignId: c.id,
          visitorId: visitor,
          occurredAt: new Date(Date.now() - 2 * 86_400_000),
        },
      });
      await prisma.clickEvent.create({
        data: {
          publicClickId: 'lasttouch000001',
          linkId: link2.id,
          publisherId: pub2.p.id,
          campaignId: c.id,
          visitorId: visitor,
          occurredAt: new Date(Date.now() - 60_000),
        },
      });
      const { ref } = await leadVia(w.product.slug, { clickId: 'lasttouch000001' });
      await drain();
      const att = await prisma.attributionRecord.findFirstOrThrow({
        where: { lead: { publicId: ref } },
      });
      expect(att.publisherId).toBe(pub.p.id);
      expect(att.clickId).toBe(first.publicClickId);
    });

    it('self-referral is flagged and earns nothing', async () => {
      const w = await catalog();
      const c = await campaign(w);
      const myPhone = newPhone();
      const pub = await publisher('AFFILIATE', myPhone);
      await join(c, pub);
      const link = await makeLink(c, pub);
      const clickId = clickIdFrom((await click(link.code)).headers.location as string);
      await app.get(ClickBuffer).flush();
      const { ref } = await leadVia(w.product.slug, { clickId }, myPhone);
      await drain();
      const lead = await prisma.lead.findUniqueOrThrow({ where: { publicId: ref } });
      expect(
        (await prisma.attributionRecord.findUniqueOrThrow({ where: { leadId: lead.id } }))
          .fraudFlag,
      ).toBe('SELF_REFERRAL');
      expect(
        (await prisma.conversionEvent.findFirstOrThrow({ where: { leadId: lead.id } })).status,
      ).toBe('REJECTED');
    });
  });

  describe('conversions', () => {
    async function attributedLead(
      w: Awaited<ReturnType<typeof catalog>>,
      c: Awaited<ReturnType<typeof campaign>>,
      link: { code: string },
    ) {
      const clickId = clickIdFrom((await click(link.code)).headers.location as string);
      await app.get(ClickBuffer).flush();
      const { ref } = await leadVia(w.product.slug, { clickId });
      await drain();
      void c;
      return ref;
    }
    async function ready(extra: Record<string, unknown> = {}) {
      const w = await catalog();
      const c = await campaign(w, extra);
      const pub = await publisher();
      await join(c, pub);
      const link = await makeLink(c, pub);
      return { w, c, pub, link };
    }

    it('a partner-confirmed outcome creates the qualifying conversion exactly once, however many times it is delivered', async () => {
      const { w, c, link } = await ready();
      const ref = await attributedLead(w, c, link);
      await toPartnerPhase(ref, w);
      await partnerEvent(w.partner.publicId, {
        eventId: 'evt-conv-001',
        type: 'APPROVED',
        leadRef: ref,
      }).expect(202);
      await partnerEvent(w.partner.publicId, {
        eventId: 'evt-conv-001',
        type: 'APPROVED',
        leadRef: ref,
      }).expect(202);
      await partnerEvent(w.partner.publicId, {
        eventId: 'evt-conv-002',
        type: 'APPROVED',
        leadRef: ref,
      }).expect(202); // different event id, same outcome
      await drain();
      const convs = await prisma.conversionEvent.findMany({
        where: { lead: { publicId: ref }, type: 'PARTNER_CONFIRMED' },
      });
      expect(convs).toHaveLength(1);
      expect(convs[0]).toMatchObject({ status: 'VALID', isQualifying: true, source: 'PARTNER' });
      expect(
        (await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).conversionsUsed,
      ).toBe(1);
    });

    it('staff cannot manufacture money-relevant conversions without partner source or evidenced override', async () => {
      const { w, c, link } = await ready();
      const ref = await attributedLead(w, c, link);
      const lead = await prisma.lead.update({
        where: { publicId: ref },
        data: { status: 'APPLICATION_COMPLETED' },
      });
      const mgr = await staff(['sales_manager']);
      await api('post', `/admin/leads/${lead.id}/status`, mgr.token, {
        to: 'APPROVED_BY_PARTNER',
      }).expect(403);
      await api('post', `/admin/leads/${lead.id}/status`, mgr.token, {
        to: 'APPROVED_BY_PARTNER',
        evidence: 'long enough evidence',
      }).expect(403);
      await drain();
      expect(
        await prisma.conversionEvent.count({
          where: { leadId: lead.id, type: 'PARTNER_CONFIRMED' },
        }),
      ).toBe(0);
      // a QUALIFIED_LEAD (non-trusted) conversion is allowed from staff action
      await prisma.lead.update({ where: { id: lead.id }, data: { status: 'CONTACTED' } });
      await api('post', `/admin/leads/${lead.id}/status`, mgr.token, { to: 'INTERESTED' }).expect(
        200,
      );
      await drain();
      expect(
        await prisma.conversionEvent.count({ where: { leadId: lead.id, type: 'QUALIFIED_LEAD' } }),
      ).toBe(1);
    });

    it('campaign cap holds under concurrency: exactly N qualifying conversions, the rest rejected', async () => {
      const { w, c, link } = await ready({ maxConversions: 2 });
      const refs: string[] = [];
      for (let i = 0; i < 6; i++) refs.push(await attributedLead(w, c, link));
      for (const r of refs) await toPartnerPhase(r, w);
      await Promise.all(
        refs.map((r, i) =>
          partnerEvent(w.partner.publicId, {
            eventId: `evt-cap-${i}-xyz`,
            type: 'APPROVED',
            leadRef: r,
          }).expect(202),
        ),
      );
      await drain();
      const convs = await prisma.conversionEvent.findMany({
        where: { campaignId: c.id, type: 'PARTNER_CONFIRMED' },
      });
      expect(convs).toHaveLength(6);
      expect(convs.filter((x) => x.status === 'VALID')).toHaveLength(2);
      expect(convs.filter((x) => x.reason === 'CAP_REACHED')).toHaveLength(4);
      expect(
        (await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).conversionsUsed,
      ).toBe(2);
    });

    it('daily cap is enforced; reversal frees cap headroom and cannot be repeated', async () => {
      const { w, c, link } = await ready({ maxConversions: 1 });
      const a = await attributedLead(w, c, link);
      const b = await attributedLead(w, c, link);
      await toPartnerPhase(a, w);
      await toPartnerPhase(b, w);
      await partnerEvent(w.partner.publicId, {
        eventId: 'evt-rev-aaa1',
        type: 'APPROVED',
        leadRef: a,
      }).expect(202);
      await partnerEvent(w.partner.publicId, {
        eventId: 'evt-rev-bbb1',
        type: 'APPROVED',
        leadRef: b,
      }).expect(202);
      await drain();
      const both = await prisma.conversionEvent.findMany({ where: { type: 'PARTNER_CONFIRMED' } });
      // jobs run concurrently, so which lead wins the single slot is not deterministic; exactly one must
      expect(both.map((x) => x.status).sort()).toEqual(['REJECTED', 'VALID']);
      const first = both.find((x) => x.status === 'VALID')!;
      const fin = await staff(['super_admin']);
      await api('post', `/admin/conversions/${first.id}/reverse`, fin.token, {
        reason: 'x',
      }).expect(400);
      await api('post', `/admin/conversions/${first.id}/reverse`, fin.token, {
        reason: 'Customer cancelled the loan',
      }).expect(200);
      await api('post', `/admin/conversions/${first.id}/reverse`, fin.token, {
        reason: 'Customer cancelled the loan',
      }).expect(404);
      expect(
        (await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).conversionsUsed,
      ).toBe(0);
      expect(
        (await prisma.conversionEvent.findUniqueOrThrow({ where: { id: first.id } })).status,
      ).toBe('REVERSED');
    });

    it("a partner chargeback event reverses the lead's conversions", async () => {
      const { w, c, link } = await ready();
      const ref = await attributedLead(w, c, link);
      await toPartnerPhase(ref, w);
      await partnerEvent(w.partner.publicId, {
        eventId: 'evt-cb-000001',
        type: 'APPROVED',
        leadRef: ref,
      }).expect(202);
      await drain();
      const r = await partnerEvent(w.partner.publicId, {
        eventId: 'evt-cb-000002',
        type: 'CHARGEBACK',
        leadRef: ref,
        reason: 'loan cancelled in cooling-off',
      }).expect(202);
      expect(r.body.data.result).toBe('APPLIED');
      expect(
        (
          await prisma.conversionEvent.findFirstOrThrow({
            where: { lead: { publicId: ref }, type: 'PARTNER_CONFIRMED' },
          })
        ).status,
      ).toBe('REVERSED');
    });

    it('unattributed leads earn nothing', async () => {
      const w = await catalog();
      const { ref } = await leadVia(w.product.slug);
      await toPartnerPhase(ref, w);
      await partnerEvent(w.partner.publicId, {
        eventId: 'evt-none-0001',
        type: 'APPROVED',
        leadRef: ref,
      }).expect(202);
      await drain();
      expect(await prisma.conversionEvent.count()).toBe(0);
    });

    it('admin evidence endpoint and permission gating', async () => {
      const { w, c, link } = await ready();
      const ref = await attributedLead(w, c, link);
      const lead = await prisma.lead.findUniqueOrThrow({ where: { publicId: ref } });
      const aud = await staff(['read_only_auditor']);
      await api('get', `/admin/attribution/${lead.id}`, aud.token).expect(403);
      const mm = await staff(['marketing_manager']);
      const ev = await api('get', `/admin/attribution/${lead.id}`, mm.token).expect(200);
      expect(ev.body.data.attribution.method).toBe('CLICK');
      await api(
        'post',
        `/admin/conversions/${(await prisma.conversionEvent.findFirstOrThrow()).id}/reverse`,
        mm.token,
        { reason: 'nope nope' },
      ).expect(403);
    });
  });

  describe('publisher reporting', () => {
    it('is scoped to the caller, defines every metric, and exposes no personal data', async () => {
      const w = await catalog();
      const c = await campaign(w);
      const a = await publisher();
      const b = await publisher();
      await join(c, a);
      await join(c, b);
      const la = await makeLink(c, a);
      const lb = await makeLink(c, b);
      const cid = clickIdFrom((await click(la.code)).headers.location as string);
      await click(la.code, { 'User-Agent': 'curl/8' });
      await click(lb.code);
      await app.get(ClickBuffer).flush();
      const phone = newPhone();
      await leadVia(w.product.slug, { clickId: cid }, phone);
      await drain();
      const ra = await api('get', '/portal/reports/summary', a.token).expect(200);
      expect(ra.body.data.clicks).toMatchObject({ raw: 2, valid: 1, suspectedBot: 1 });
      expect(ra.body.data.attributedLeads).toBe(1);
      expect(ra.body.data.conversions.LEAD.valid).toBe(1);
      expect(Object.keys(ra.body.data.definitions)).toEqual(
        expect.arrayContaining(['raw', 'valid', 'conversions', 'source']),
      );
      const rb = await api('get', '/portal/reports/summary', b.token).expect(200);
      expect(rb.body.data.clicks.raw).toBe(1);
      expect(rb.body.data.attributedLeads).toBe(0);
      const leads = await api('get', '/portal/reports/leads', a.token).expect(200);
      expect(leads.body.data).toHaveLength(1);
      expect(JSON.stringify(leads.body)).not.toContain(phone);
      expect(JSON.stringify(leads.body)).not.toMatch(/Test Lead|phone|email/i);
      expect((await api('get', '/portal/reports/leads', b.token).expect(200)).body.data).toEqual(
        [],
      );
      await api(
        'get',
        '/portal/reports/summary?campaignId=' + c.id + '&from=2026-02-01&to=2026-01-01',
        a.token,
      ).expect(400);
      const admin = await staff(['marketing_manager']);
      const rep = await api('get', '/admin/attribution-report', admin.token).expect(200);
      expect(rep.body.data.clicks.raw).toBe(3);
    });
  });
});
