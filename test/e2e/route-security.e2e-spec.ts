import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { inventory, RouteInfo } from '../../src/common/route-inventory';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { auth, bootApp, login, makeStaff, resetData } from './helpers';

/**
 * Structural guard rails over EVERY route, read from the real decorator metadata. A new endpoint that forgets its
 * permission, or that is made public by accident, fails this test instead of reaching production.
 */
describe('route security inventory (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let routes: RouteInfo[];

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    routes = inventory(app);
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  const key = (r: RouteInfo) => `${r.method} ${r.path}`;

  it('finds the whole API surface', () => {
    expect(routes.length).toBeGreaterThan(240);
  });

  it('the set of PUBLIC routes is exactly the reviewed allow-list', () => {
    const pub = routes
      .filter((r) => r.public)
      .map(key)
      .sort();
    expect(pub).toEqual(
      [
        'GET /api/v1/calculators/meta',
        'GET /api/v1/consent/:purpose/current',
        'GET /api/v1/credit/guide',
        'GET /api/v1/categories',
        'GET /api/v1/content',
        'GET /api/v1/content/*slug',
        'GET /api/v1/cities',
        'GET /api/v1/cities/:category/:city',
        'GET /api/v1/eligibility/:publicId',
        'GET /api/v1/faqs',
        'GET /api/v1/experiments/:key/assignment',
        'GET /api/v1/glossary',
        'GET /api/v1/glossary/:slug',
        'GET /api/v1/lender-comparisons/:pair',
        'GET /api/v1/lenders',
        'GET /api/v1/lenders/:slug',
        'GET /api/v1/rates/:category',
        'GET /api/v1/rates/history',
        'GET /api/v1/files/:token',
        'GET /api/v1/lenders/:lender/reviews',
        'GET /api/v1/insurance/quotes/:publicId',
        'GET /api/v1/insurance/quotes-availability',
        'POST /api/v1/insurance/quotes',
        'POST /api/v1/insurance/quotes/:publicId/select',
        'POST /api/v1/insurance/vehicle-lookup',
        'GET /api/v1/health/live',
        'GET /api/v1/health/ready',
        'GET /api/v1/health/details',
        'GET /api/v1/media/:id',
        'GET /api/v1/partner/api/v1/leads',
        'GET /api/v1/portal/terms',
        'GET /api/v1/products',
        'GET /api/v1/products/:slug',
        'GET /api/v1/products/:slug/questions',
        'GET /api/v1/products/:slug/reviews',
        'GET /api/v1/redirects/resolve',
        'GET /metrics',
        'GET /r/:code',
        'GET /robots.txt',
        'GET /sitemap.xml',
        'POST /api/v1/auth/login',
        'POST /api/v1/auth/mfa/enroll',
        'POST /api/v1/auth/mfa/verify',
        'POST /api/v1/auth/password-reset/confirm',
        'POST /api/v1/auth/password-reset/request',
        'POST /api/v1/auth/refresh',
        'POST /api/v1/callbacks',
        'POST /api/v1/calculators/affordability',
        'POST /api/v1/calculators/balance-transfer',
        'POST /api/v1/calculators/emi',
        'POST /api/v1/calculators/premium',
        'POST /api/v1/calculators/debt-consolidation',
        'POST /api/v1/calculators/emi-vs-rent',
        'POST /api/v1/calculators/foreclosure',
        'POST /api/v1/calculators/gst-fee',
        'POST /api/v1/calculators/health-cover',
        'POST /api/v1/calculators/hlv',
        'POST /api/v1/calculators/home-loan-eligibility',
        'POST /api/v1/calculators/loan-comparison',
        'POST /api/v1/calculators/motor-idv',
        'POST /api/v1/calculators/prepayment',
        'POST /api/v1/calculators/step-up-emi',
        'POST /api/v1/calculators/tax-benefit',
        'POST /api/v1/calculators/schedule',
        'POST /api/v1/calculators/term-cover',
        'POST /api/v1/comparisons',
        'POST /api/v1/customer/auth/otp/request',
        'POST /api/v1/customer/auth/otp/verify',
        'POST /api/v1/events',
        'POST /api/v1/eligibility',
        'POST /api/v1/leads',
        'POST /api/v1/partner/api/v1/leads/:ref/status',
        'POST /api/v1/partner/auth/login',
        'POST /api/v1/portal/auth/login',
        'POST /api/v1/portal/register',
        'POST /api/v1/webhooks/kyc/:provider',
        'POST /api/v1/webhooks/partners/:partnerPublicId/events',
        'POST /api/v1/webhooks/payments/:provider',
        'GET /api/v1/complaints/meta',
        'GET /api/v1/complaints/transparency',
        'POST /api/v1/complaints',
        'POST /api/v1/complaints/track',
        // chatbot (wave 2 E): anonymous visitors own a session through an unguessable X-Chat-Token
        'GET /api/v1/chat/config',
        'POST /api/v1/chat/sessions',
        'POST /api/v1/chat/sessions/:id/messages',
        'POST /api/v1/chat/sessions/:id/consent',
        'POST /api/v1/chat/sessions/:id/feedback',
        'POST /api/v1/chat/sessions/:id/escalate',
        'DELETE /api/v1/chat/sessions/:id',
        // apply/quote gate: public by design. config says whether a hand-off exists; intent registers a guest's consented
        // identity; withdraw erases it; go/* is the click redirect (destination comes only from the product row)
        'GET /api/v1/apply/config',
        'POST /api/v1/apply/intent',
        'POST /api/v1/apply/withdraw',
        'GET /api/v1/go/:token',
        'GET /api/v1/go/direct/:slug',
        // provider postback for apply clicks: authenticated by the partner's HMAC signature, not a bearer token
        'POST /api/v1/webhooks/partners/:partnerPublicId/apply-clicks',
        // which public features are switched off; carries no data about anyone
        'GET /api/v1/config/features',
        // illustrative cost/cover figures from published terms; no personal data in or out
        'POST /api/v1/compare/value',
        // co-applicant invitation: the single-use invite token in the body is the authorisation
        'POST /api/v1/co-applicant-invites/lookup',
        'POST /api/v1/co-applicant-invites/respond',
      ].sort(),
    );
  });

  it('every /admin route demands a permission (the two lead reads enforce row scope in the service instead)', () => {
    // admin/me returns only the caller's own profile + permission list (UI gating); it exposes nothing about anyone else.
    const SERVICE_SCOPED = new Set([
      'GET /api/v1/admin/leads',
      'GET /api/v1/admin/leads/:id',
      'GET /api/v1/admin/me',
      // the Today queue: open to any staff member, but each counter is filtered by the permission of its destination
      'GET /api/v1/admin/today',
    ]);
    const open = routes.filter(
      (r) =>
        r.path.startsWith('/api/v1/admin') &&
        !r.public &&
        r.permissions.length === 0 &&
        !SERVICE_SCOPED.has(key(r)),
    );
    expect(open.map(key)).toEqual([]);
  });

  it('service-scoped lead reads really do refuse users without any lead permission', async () => {
    const u = await makeStaff(prisma, ['security_admin']);
    const s = await login(app, u.email);
    await request(app.getHttpServer())
      .get('/api/v1/admin/leads')
      .set(auth(s.accessToken))
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/admin/leads/11111111-1111-4111-8111-111111111111')
      .set(auth(s.accessToken))
      .expect(403);
  });

  it('portal and /me routes are bound to the right principal type', () => {
    const portalOpen = new Set([
      'POST /api/v1/portal/register',
      'POST /api/v1/portal/auth/login',
      'GET /api/v1/portal/terms',
    ]);
    for (const r of routes.filter(
      (x) => x.path.startsWith('/api/v1/portal') && !portalOpen.has(key(x)),
    )) {
      expect([
        key(r),
        r.userTypes.every((t) => ['AFFILIATE', 'INFLUENCER'].includes(t)) && r.userTypes.length > 0,
      ]).toEqual([key(r), true]);
    }
    for (const r of routes.filter((x) => /^\/api\/v1\/me(\/|$)/.test(x.path)))
      expect([key(r), r.userTypes]).toEqual([key(r), ['CUSTOMER']]);
  });

  it('partner portal routes are bound to the PARTNER principal; machine API is key-authenticated', () => {
    const open = new Set([
      'POST /api/v1/partner/auth/login',
      'GET /api/v1/partner/api/v1/leads',
      'POST /api/v1/partner/api/v1/leads/:ref/status',
    ]);
    const mine = routes.filter((x) => x.path.startsWith('/api/v1/partner') && !open.has(key(x)));
    expect(mine.length).toBeGreaterThan(20);
    for (const r of mine) expect([key(r), r.userTypes]).toEqual([key(r), ['PARTNER']]);
    for (const r of routes.filter((x) => x.path.startsWith('/api/v1/admin/partner-ops')))
      expect([key(r), r.permissions.length > 0]).toEqual([key(r), true]);
  });

  it('money, privilege and compliance actions require fresh MFA', () => {
    const mustStepUp = [
      /^POST \/api\/v1\/admin\/payouts\/:id\/approve$/,
      /^POST \/api\/v1\/admin\/payout-batches$/,
      /^POST \/api\/v1\/admin\/payouts\/:id\/retry-dispatch$/,
      /^POST \/api\/v1\/admin\/payout-profiles\//,
      /^POST \/api\/v1\/admin\/roles$/,
      /^PUT \/api\/v1\/admin\/roles\/:id$/,
      /^DELETE \/api\/v1\/admin\/roles\/:id$/,
      /^POST \/api\/v1\/admin\/users$/,
      /^POST \/api\/v1\/admin\/users\/:id\/roles$/,
      /^PATCH \/api\/v1\/admin\/users\/:id\/disable$/,
      /^PUT \/api\/v1\/admin\/settings\/:key$/,
      /^POST \/api\/v1\/admin\/approvals\/:id\/(approve|reject)$/,
      /^PUT \/api\/v1\/admin\/partners\/:id\/integrations\//,
      /^POST \/api\/v1\/admin\/partners\/:id\/integrations\/:kind\/activate$/,
      /^POST \/api\/v1\/admin\/partners\/:id\/approve$/,
      /^POST \/api\/v1\/admin\/products\/:id\/publish$/,
      /^POST \/api\/v1\/admin\/campaigns\/:id\/approve$/,
      /^POST \/api\/v1\/admin\/conversions\/:id\/reverse$/,
      /^POST \/api\/v1\/admin\/commission-rules$/,
      /^POST \/api\/v1\/admin\/commission-adjustments$/,
      /^POST \/api\/v1\/admin\/imports\/:id\/(commit|rollback)$/,
      /^PUT \/api\/v1\/admin\/feature-flags\/:key$/,
      /^POST \/api\/v1\/admin\/publishers\/:id\/(approve|activate|suspend|terminate)$/,
      /^POST \/api\/v1\/admin\/partners\/:id\/users$/,
      /^POST \/api\/v1\/admin\/partner-ops\/(api-keys|feeds\/:id\/apply|invoices\/:id\/(request-issue|status))/,
    ];
    const missing = routes.filter((r) => mustStepUp.some((re) => re.test(key(r))) && !r.stepUp);
    expect(missing.map(key)).toEqual([]);
    expect(routes.filter((r) => mustStepUp.some((re) => re.test(key(r)))).length).toBeGreaterThan(
      20,
    );
  });

  it('every permission a route asks for exists in the catalogue (typos would silently lock everyone out)', async () => {
    const known = new Set((await prisma.permission.findMany()).map((p) => p.key));
    const unknown = [...new Set(routes.flatMap((r) => r.permissions))].filter((p) => !known.has(p));
    expect(unknown).toEqual([]);
  });
});
