import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { Fixtures } from './fixtures';
import { bootApp, makeStaff, PASSWORD, resetData, setSetting } from './helpers';

describe('frontend-gap endpoints (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  const get = (path: string) => request(app.getHttpServer()).get(`/api/v1${path}`);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  describe('GET /categories (public)', () => {
    async function seed() {
      const w = await f.world();
      const ins = await prisma.productCategory.create({
        data: { key: 'term_life', name: 'Term life', vertical: 'INSURANCE', sortOrder: 5 },
      });
      await prisma.productCategory.create({
        data: { key: 'old_cat', name: 'Old', vertical: 'LOAN', active: false },
      });
      await prisma.productCategory.update({
        where: { id: w.cat.id },
        data: {
          name: 'Personal loan',
          sortOrder: 1,
          attributeSchema: [
            {
              key: 'foreclosure',
              label: 'Foreclosure charge',
              type: 'number',
              unit: '%',
              comparable: true,
            },
            { key: 'secret', type: 'text' },
            'junk',
          ],
        },
      });
      // an unpublished draft must not count
      await prisma.product.create({
        data: {
          publicId: 'prd_draft1',
          slug: 'draft-pl',
          name: 'Draft',
          categoryId: w.cat.id,
          partnerId: w.partner.id,
          status: 'DRAFT',
          dataSource: 'x',
          disclaimers: [],
          createdBy: w.admin.id,
          updatedBy: w.admin.id,
        },
      });
      return { w, ins };
    }

    it('lists active categories with counts and attribute labels; hides insurance until enabled', async () => {
      await seed();
      const r = await get('/categories').expect(200);
      expect(r.headers['cache-control']).toContain('public');
      expect(r.body.meta).toEqual({ insuranceEnabled: false });
      expect(r.body.data).toEqual([
        {
          key: 'personal_loan',
          name: 'Personal loan',
          vertical: 'LOAN',
          sortOrder: 1,
          productCount: 1,
          attributes: [
            { key: 'foreclosure', label: 'Foreclosure charge', unit: '%', comparable: true },
          ],
          // E1: typed field labels from the shared category metadata
          fields: expect.arrayContaining([
            expect.objectContaining({ key: 'loanType', label: expect.any(String), target: 'loan' }),
          ]),
        },
      ]);
      expect(JSON.stringify(r.body)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|old_cat|term_life/);

      await setSetting(prisma, 'compliance.insurance_distribution_enabled', true);
      const on = await get('/categories').expect(200);
      expect(on.body.meta.insuranceEnabled).toBe(true);
      expect(on.body.data.map((c: { key: string }) => c.key)).toEqual([
        'personal_loan',
        'term_life',
      ]);
      expect(on.body.data[1].productCount).toBe(0);
    });

    it('does not count disabled products', async () => {
      const { w } = await seed();
      await prisma.product.update({ where: { id: w.product.id }, data: { enabled: false } });
      const r = await get('/categories').expect(200);
      expect(r.body.data[0].productCount).toBe(0);
    });
  });

  describe('GET /content (public listing)', () => {
    async function page(slug: string, extra: object = {}) {
      const u = await makeStaff(prisma, ['content_editor']);
      return prisma.contentPage.create({
        data: {
          publicId: `pg_${slug}`,
          type: 'ARTICLE',
          slug,
          title: `Title ${slug}`,
          excerpt: `Excerpt ${slug}`,
          bodyMarkdown: 'SECRET BODY',
          status: 'PUBLISHED',
          publishedAt: new Date(),
          createdBy: u.id,
          updatedBy: u.id,
          ...extra,
        },
      });
    }

    it('returns only published, indexable pages without body or internal fields; filters and paginates', async () => {
      const author = await prisma.author.create({ data: { slug: 'a-one', name: 'Asha Rao' } });
      await page('guides/emi', { authorId: author.id, publishedAt: new Date(Date.now() - 1000) });
      await page('guides/credit', { publishedAt: new Date(Date.now() - 5000) });
      await page('draft-one', { status: 'DRAFT', publishedAt: null });
      await page('hidden', { noindex: true });
      await page('about', { type: 'PAGE' });

      const r = await get('/content?type=ARTICLE').expect(200);
      expect(r.headers['cache-control']).toContain('public');
      // E9 added facets (authors/categories/types) to meta; pagination fields stay exact.
      expect(r.body.meta).toMatchObject({ page: 1, pageSize: 20, total: 2 });
      expect(Object.keys(r.body.meta.facets).sort()).toEqual(['authors', 'categories', 'types']);
      expect(r.body.data.map((p: { slug: string }) => p.slug)).toEqual([
        'guides/emi',
        'guides/credit',
      ]);
      expect(r.body.data[0]).toEqual({
        slug: 'guides/emi',
        title: 'Title guides/emi',
        excerpt: 'Excerpt guides/emi',
        type: 'ARTICLE',
        publishedAt: expect.any(String),
        author: { name: 'Asha Rao', slug: 'a-one' },
        category: null,
      });
      expect(r.body.data[1].author).toBeNull();
      expect(JSON.stringify(r.body)).not.toMatch(/SECRET BODY|createdBy|[0-9a-f]{8}-[0-9a-f]{4}-/);

      const q = await get('/content?q=CREDIT').expect(200);
      expect(q.body.data).toHaveLength(1);
      const p2 = await get('/content?type=ARTICLE&pageSize=1&page=2').expect(200);
      expect(p2.body.data.map((p: { slug: string }) => p.slug)).toEqual(['guides/credit']);
      expect(p2.body.meta.total).toBe(2);
    });

    it('validates the query and still serves /content/*slug', async () => {
      await page('guides/emi');
      await get('/content?type=NOPE').expect(400);
      await get('/content?pageSize=500').expect(400);
      await get('/content?page=0').expect(400);
      const one = await get('/content/guides/emi').expect(200);
      expect(one.body.data.slug).toBe('guides/emi');
      await get('/content/missing').expect(404);
    });
  });

  describe('GET /admin/campaigns/:id/links', () => {
    it('lists links with publisher, status, expiry and click counts; permission-gated', async () => {
      const w = await f.world();
      const c = await f.campaign(w);
      const other = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      await f.join(other, pub);
      const mk = async (cc: typeof c, extra: object = {}) =>
        (
          await f
            .api('post', '/portal/links', pub.token, {
              campaignId: cc.id,
              landingPageId: cc.landingPages[0]!.id,
              ...extra,
            })
            .expect(201)
        ).body.data as { id: string; code: string };
      const l1 = await mk(c);
      const l2 = await mk(c);
      await mk(other);
      await request(app.getHttpServer())
        .get(`/r/${l1.code}`)
        .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120')
        .redirects(0);
      await f.drain();

      const viewer = await f.staff(['marketing_manager']);
      const admin = await f.staff(['super_admin']);
      const r = await f.api('get', `/admin/campaigns/${c.id}/links`, viewer.token).expect(200);
      expect(r.body.meta).toEqual({ page: 1, pageSize: 25, total: 2 });
      const byId = new Map(r.body.data.map((x: { id: string }) => [x.id, x]));
      expect(byId.get(l1.id)).toMatchObject({
        code: l1.code,
        status: 'ACTIVE',
        clicks: 1,
        validClicks: 1,
        expiresAt: null,
        publisher: { id: pub.p.id, publicId: pub.p.publicId, name: 'Pub' },
      });
      expect(byId.get(l2.id)).toMatchObject({ clicks: 0 });

      await f.api('delete', `/admin/campaigns/links/${l2.id}`, admin.token).expect(200);
      const revoked = await f
        .api('get', `/admin/campaigns/${c.id}/links?status=REVOKED`, viewer.token)
        .expect(200);
      expect(revoked.body.data.map((x: { id: string }) => x.id)).toEqual([l2.id]);
      await f.api('get', `/admin/campaigns/${c.id}/links?status=BOGUS`, viewer.token).expect(400);
      await f
        .api('get', `/admin/campaigns/00000000-0000-4000-8000-000000000000/links`, viewer.token)
        .expect(404);
      await f.api('get', `/admin/campaigns/not-a-uuid/links`, viewer.token).expect(400);

      const noPerm = await f.staff(['finance_manager']);
      await f.api('get', `/admin/campaigns/${c.id}/links`, noPerm.token).expect(403);
      await f.api('get', `/admin/campaigns/${c.id}/links`).expect(401);
    });
  });

  describe('GET /admin/payout-profiles/:publisherId', () => {
    it('returns non-secret fields only, is audited, and needs payouts:verify_profile', async () => {
      const pub = await f.publisher();
      await f
        .api('post', '/portal/payout-profile', pub.token, {
          method: 'BANK',
          beneficiaryName: 'Rahul Sharma',
          account: '123456789012',
          ifsc: 'HDFC0001234',
          password: PASSWORD,
        })
        .expect(201);
      const fin = await f.staff(['finance_manager']);
      const r = await f.api('get', `/admin/payout-profiles/${pub.p.id}`, fin.token).expect(200);
      expect(r.body.data).toEqual({
        method: 'BANK',
        beneficiaryName: 'Rahul Sharma',
        last4: '9012',
        masked: 'A/c ••••9012',
        verification: 'UNVERIFIED',
        version: 1,
        verifiedAt: null,
        updatedAt: expect.any(String),
      });
      expect(JSON.stringify(r.body)).not.toMatch(/123456789012|HDFC0001234|details|ifsc/i);
      const log = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'payout_profile.read' },
      });
      expect(log).toMatchObject({ actorId: fin.id, entityId: pub.p.id });

      // roles that can view payouts but not verify beneficiaries are refused (and not audited)
      for (const role of [
        'finance_approver',
        'payout_executor',
        'marketing_manager',
        'support_agent',
      ]) {
        const t = await f.staff([role]);
        await f.api('get', `/admin/payout-profiles/${pub.p.id}`, t.token).expect(403);
      }
      await f.api('get', `/admin/payout-profiles/${pub.p.id}`, pub.token).expect(403);
      await f.api('get', `/admin/payout-profiles/${pub.p.id}`).expect(401);
      expect(await prisma.auditLog.count({ where: { action: 'payout_profile.read' } })).toBe(1);

      const none = await f.staff(['finance_manager']);
      await f
        .api('get', `/admin/payout-profiles/00000000-0000-4000-8000-000000000000`, none.token)
        .expect(404);
      await f.api('get', `/admin/payout-profiles/nope`, none.token).expect(400);
    });
  });
});
