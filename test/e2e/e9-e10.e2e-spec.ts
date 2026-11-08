import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { RatesService } from '../../src/modules/rates/rates.service';
import { GLOSSARY_SEED } from '../../src/modules/glossary/glossary.seed';
import {
  auth,
  bootApp,
  customerLogin,
  login,
  makeCategory,
  makePartner,
  makeStaff,
  newPhone,
  resetData,
} from './helpers';

const L = 100_000_00;

describe('E9 content/SEO + E10 tools (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  async function admin() {
    const u = await makeStaff(prisma, ['super_admin']);
    const s = await login(app, u.email);
    return { user: u, token: s.accessToken };
  }

  async function product(opts: {
    userId: string;
    categoryId: string;
    partnerId: string;
    slug: string;
    min: number;
    max: number;
    cities?: string[];
    faqs?: object[];
  }) {
    return prisma.product.create({
      data: {
        publicId: `prd_${opts.slug}`,
        slug: opts.slug,
        categoryId: opts.categoryId,
        partnerId: opts.partnerId,
        name: `[DEV SAMPLE] ${opts.slug}`,
        summary: 'sample',
        status: 'PUBLISHED',
        publishedAt: new Date(),
        lastVerifiedAt: new Date(),
        dataSource: 'DEV SAMPLE DATA - not real provider terms',
        faqs: opts.faqs ?? [],
        createdBy: opts.userId,
        updatedBy: opts.userId,
        loan: {
          create: {
            loanType: 'PERSONAL',
            minRateBps: opts.min,
            maxRateBps: opts.max,
            minAmountMinor: 5_000_000,
            maxAmountMinor: 500_000_000,
            minTenureMonths: 12,
            maxTenureMonths: 60,
            supportedCities: opts.cities ?? [],
          },
        },
      },
    });
  }

  describe('calculators', () => {
    const post = (p: string, b: object) => api().post(`/api/v1/calculators/${p}`).send(b);

    it('prepayment: valid, strict unknown field, bounds', async () => {
      const ok = await post('prepayment', {
        principalMinor: 10 * L,
        rateBps: 1000,
        tenureMonths: 120,
        monthsPaid: 24,
        prepaymentMinor: 2 * L,
        mode: 'REDUCE_TENURE',
        prepaymentFeeBps: 0,
      }).expect(200);
      expect(ok.body.data.version).toBe('prepayment-v1');
      expect(ok.body.data.interestSavedMinor).toBeGreaterThan(0);
      expect(ok.body.data.disclaimer).toMatch(/not a loan offer/);
      await post('prepayment', {
        principalMinor: 10 * L,
        rateBps: 1000,
        tenureMonths: 120,
        monthsPaid: 24,
        prepaymentMinor: 2 * L,
        mode: 'REDUCE_TENURE',
        prepaymentFeeBps: 0,
        hack: 1,
      }).expect(400);
      await post('prepayment', {
        principalMinor: 10 * L,
        rateBps: 1000,
        tenureMonths: 120,
        monthsPaid: 24,
        prepaymentMinor: 20 * L,
        mode: 'REDUCE_TENURE',
        prepaymentFeeBps: 0,
      }).expect(400);
      await post('prepayment', {
        principalMinor: 1.5,
        rateBps: 1000,
        tenureMonths: 120,
        monthsPaid: 24,
        prepaymentMinor: 2,
        mode: 'X',
        prepaymentFeeBps: 0,
      }).expect(400);
    });

    it('loan comparison 2-3 loans, tax benefit reads settings, gst + motor', async () => {
      const loan = {
        principalMinor: 5 * L,
        rateBps: 1100,
        tenureMonths: 60,
        processingFeeBps: 100,
        otherFeesMinor: 0,
      };
      const c = await post('loan-comparison', {
        loans: [loan, { ...loan, rateBps: 1000, processingFeeBps: 300 }],
      }).expect(200);
      expect(c.body.data.loans).toHaveLength(2);
      await post('loan-comparison', { loans: [loan] }).expect(400);
      await post('loan-comparison', { loans: [loan, loan, loan, loan] }).expect(400);
      const t = await post('tax-benefit', {
        taxableIncomeBeforeMinor: 20 * L,
        principalRepaidMinor: 2 * L,
        other80cMinor: 0,
        homeLoanInterestMinor: 3 * L,
        selfOccupied: 1,
        educationLoanInterestMinor: 0,
      }).expect(200);
      expect(t.body.data.deduction24bMinor).toBe(2 * L);
      expect(t.body.data.taxYear).toMatch(/FY/);
      const g = await post('gst-fee', {
        loanAmountMinor: 10 * L,
        processingFeeBps: 100,
        flatFeeMinor: 0,
        otherFeesMinor: 0,
        feesIncludeGst: 0,
      }).expect(200);
      expect(g.body.data.gstMinor).toBe(1_800_00);
      const m = await post('motor-idv', {
        listedPriceMinor: 10 * L,
        vehicleAgeMonths: 3,
        accessoriesMinor: 0,
        claimFreeYears: 2,
        ownDamagePremiumMinor: 0,
      }).expect(200);
      expect(m.body.data.indicative).toBe(true);
      for (const [p, b] of [
        [
          'foreclosure',
          {
            principalMinor: 10 * L,
            rateBps: 1000,
            tenureMonths: 120,
            monthsPaid: 12,
            foreclosureChargeBps: 400,
            floatingRateIndividual: 0,
            otherChargesMinor: 0,
          },
        ],
        [
          'home-loan-eligibility',
          {
            age: 30,
            monthlyIncomeMinor: L,
            coApplicantIncomeMinor: 0,
            existingEmiMinor: 0,
            foirPercent: 50,
            rateBps: 850,
            tenureMonths: 240,
          },
        ],
        [
          'debt-consolidation',
          {
            debts: [{ balanceMinor: 3 * L, rateBps: 2400, remainingMonths: 36 }],
            newRateBps: 1200,
            newTenureMonths: 36,
            processingFeeBps: 100,
          },
        ],
        [
          'emi-vs-rent',
          {
            propertyPriceMinor: 80 * L,
            downPaymentMinor: 16 * L,
            loanRateBps: 850,
            tenureMonths: 240,
            monthlyRentMinor: 25_000_00,
            rentIncreaseBps: 500,
            appreciationBps: 500,
            upkeepBpsOfPricePerYear: 100,
            investmentReturnBps: 800,
            horizonYears: 10,
          },
        ],
        [
          'step-up-emi',
          {
            principalMinor: 20 * L,
            rateBps: 900,
            tenureMonths: 120,
            stepUpBps: 500,
            interestOnlyMonths: 0,
          },
        ],
        [
          'health-cover',
          { cityTier: 1, adults: 2, children: 1, eldestAge: 35, employerCoverMinor: 5 * L },
        ],
        [
          'hlv',
          {
            age: 30,
            retirementAge: 60,
            annualIncomeMinor: 12 * L,
            personalExpensePercent: 30,
            incomeGrowthBps: 500,
            discountRateBps: 700,
            liabilitiesMinor: 0,
            goalsMinor: 0,
            existingCoverMinor: 0,
            savingsMinor: 0,
          },
        ],
      ] as [string, object][]) {
        const r = await post(p, b).expect(200);
        expect(r.body.data.view.headline).toBeDefined();
        expect(r.body.data.assumptions.length).toBeGreaterThan(0);
      }
    });

    it('meta lists the new versions', async () => {
      const r = await api().get('/api/v1/calculators/meta').expect(200);
      expect(r.body.data.versions.prepayment).toBe('prepayment-v1');
    });
  });

  describe('glossary', () => {
    it('seeds 40+ terms idempotently, public reads, locale fallback, admin CRUD needs permission', async () => {
      const a = await admin();
      const s1 = await api()
        .post('/api/v1/admin/glossary/seed-defaults')
        .set(auth(a.token))
        .expect(200);
      expect(s1.body.data.created).toBe(GLOSSARY_SEED.length);
      expect(GLOSSARY_SEED.length).toBeGreaterThanOrEqual(40);
      const s2 = await api()
        .post('/api/v1/admin/glossary/seed-defaults')
        .set(auth(a.token))
        .expect(200);
      expect(s2.body.data.created).toBe(0);

      const list = await api().get('/api/v1/glossary').expect(200);
      expect(list.body.data.length).toBe(GLOSSARY_SEED.length);
      const one = await api().get('/api/v1/glossary/emi').expect(200);
      expect(one.body.data.term).toMatch(/EMI/);
      const hiFallback = await api().get('/api/v1/glossary/emi?locale=hi').expect(200);
      expect(hiFallback.body.data.fallback).toBe(true);
      await api().get('/api/v1/glossary/nope-nope').expect(404);
      await api().get('/api/v1/glossary?locale=fr').expect(400);

      const created = await api()
        .post('/api/v1/admin/glossary')
        .set(auth(a.token))
        .send({
          slug: 'emi',
          locale: 'hi',
          term: 'ईएमआई',
          definition: 'हर महीने की निश्चित किस्त जो आप ऋण चुकाने के लिए देते हैं।',
          status: 'PUBLISHED',
        })
        .expect(201);
      await api()
        .post('/api/v1/admin/glossary')
        .set(auth(a.token))
        .send({
          slug: 'emi',
          locale: 'hi',
          term: 'ईएमआई',
          definition: 'हर महीने की निश्चित किस्त जो आप ऋण चुकाने के लिए देते हैं।',
        })
        .expect(409);
      const hi = await api().get('/api/v1/glossary/emi?locale=hi').expect(200);
      expect(hi.body.data.fallback).toBe(false);
      expect(hi.body.data.term).toBe('ईएमआई');
      await api()
        .put(`/api/v1/admin/glossary/${created.body.data.id}`)
        .set(auth(a.token))
        .send({ status: 'DRAFT' })
        .expect(200);
      expect(
        (await api().get('/api/v1/glossary/emi?locale=hi').expect(200)).body.data.fallback,
      ).toBe(true);
      await api()
        .delete(`/api/v1/admin/glossary/${created.body.data.id}`)
        .set(auth(a.token))
        .expect(200);

      const noPerm = await makeStaff(prisma, ['security_admin']);
      const t = (await login(app, noPerm.email)).accessToken;
      await api().get('/api/v1/admin/glossary').set(auth(t)).expect(403);
      await api().post('/api/v1/admin/glossary').send({}).expect(401);
    });
  });

  describe('content translations, listing filters', () => {
    it('overlays a published hi translation, falls back otherwise; filters + facets', async () => {
      const a = await admin();
      const author = await prisma.author.create({
        data: { slug: 'asha-rao', name: 'Asha Rao', credentials: 'CFP' },
      });
      const parent = await prisma.contentPage.create({
        data: {
          publicId: 'pg_parent',
          type: 'CATEGORY',
          slug: 'guides',
          title: 'Guides',
          bodyMarkdown: 'x',
          status: 'PUBLISHED',
          publishedAt: new Date(),
          createdBy: a.user.id,
          updatedBy: a.user.id,
        },
      });
      const page = await prisma.contentPage.create({
        data: {
          publicId: 'pg_1',
          type: 'ARTICLE',
          slug: 'how-emi-works',
          title: 'How EMI works',
          excerpt: 'ex',
          bodyMarkdown: 'Hello **EMI**',
          status: 'PUBLISHED',
          publishedAt: new Date(),
          authorId: author.id,
          parentSlug: 'guides',
          createdBy: a.user.id,
          updatedBy: a.user.id,
        },
      });
      const put = (status: string) =>
        api()
          .put(`/api/v1/admin/content/${page.id}/translations/hi`)
          .set(auth(a.token))
          .send({ title: 'ईएमआई कैसे काम करता है', bodyMarkdown: 'नमस्ते **ईएमआई**', status });
      await put('DRAFT').expect(200);
      expect(
        (await api().get('/api/v1/content/how-emi-works?locale=hi').expect(200)).body.data.locale,
      ).toBe('en');
      await put('PUBLISHED').expect(200);
      const hi = await api().get('/api/v1/content/how-emi-works?locale=hi').expect(200);
      expect(hi.body.data.locale).toBe('hi');
      expect(hi.body.data.title).toBe('ईएमआई कैसे काम करता है');
      expect(hi.body.data.availableLocales).toEqual(['en', 'hi']);
      const en = await api().get('/api/v1/content/how-emi-works').expect(200);
      expect(en.body.data.title).toBe('How EMI works');
      await api().get('/api/v1/content/how-emi-works?locale=xx').expect(400);
      await api()
        .put(`/api/v1/admin/content/${page.id}/translations/fr`)
        .set(auth(a.token))
        .send({ title: 'abc', bodyMarkdown: 'x' })
        .expect(404);
      expect(
        (
          await api()
            .get(`/api/v1/admin/content/${page.id}/translations`)
            .set(auth(a.token))
            .expect(200)
        ).body.data,
      ).toHaveLength(1);

      const byAuthor = await api().get('/api/v1/content?author=asha-rao').expect(200);
      expect(byAuthor.body.data.map((x: { slug: string }) => x.slug)).toEqual(['how-emi-works']);
      const byCat = await api().get('/api/v1/content?category=guides').expect(200);
      expect(byCat.body.data).toHaveLength(1);
      expect(byCat.body.meta.facets.authors[0].slug).toBe('asha-rao');
      expect(byCat.body.meta.facets.categories[0]).toMatchObject({ slug: 'guides', count: 1 });
      expect(byCat.body.meta.facets.types.length).toBeGreaterThan(0);
      expect((await api().get('/api/v1/content?type=ARTICLE').expect(200)).body.data).toHaveLength(
        1,
      );
      void parent;
    });
  });

  describe('lenders, cities, comparisons, rates, sitemap', () => {
    async function seed() {
      const a = await admin();
      const cat = await makeCategory(prisma, 'personal_loan');
      const p1 = await makePartner(prisma);
      const p2 = await makePartner(prisma);
      await prisma.partner.update({
        where: { id: p1.id },
        data: {
          displayName: 'Alpha Finance',
          description: 'A sample lender.',
          cities: ['Pune'],
          customerCarePhone: '1800000000',
          grievanceOfficerName: 'G. Officer',
        },
      });
      await prisma.partner.update({ where: { id: p2.id }, data: { displayName: 'Beta Credit' } });
      const prod1 = await product({
        userId: a.user.id,
        categoryId: cat.id,
        partnerId: p1.id,
        slug: 'alpha-pl',
        min: 1100,
        max: 2200,
        cities: ['Pune', 'Mumbai'],
        faqs: [{ q: 'Is there a fee?', a: 'See the fee table.' }],
      });
      await product({
        userId: a.user.id,
        categoryId: cat.id,
        partnerId: p2.id,
        slug: 'beta-pl',
        min: 1200,
        max: 2400,
        cities: ['Pune'],
      });
      await product({
        userId: a.user.id,
        categoryId: cat.id,
        partnerId: p2.id,
        slug: 'beta-pl-2',
        min: 1300,
        max: 2500,
      });
      return { a, cat, p1, p2, prod1 };
    }

    it('lender list/profile, city page indexability, comparison, rates and sitemap', async () => {
      await seed();
      const list = await api().get('/api/v1/lenders').expect(200);
      expect(list.body.data.map((l: { slug: string }) => l.slug)).toEqual([
        'alpha-finance',
        'beta-credit',
      ]);
      const l = await api().get('/api/v1/lenders/alpha-finance').expect(200);
      expect(l.body.data.customerCare.phone).toBe('1800000000');
      expect(l.body.data.grievanceOfficer.name).toBe('G. Officer');
      expect(l.body.data.rates[0]).toMatchObject({ minRateBps: 1100, maxRateBps: 2200 });
      expect(l.body.data.rates[0].updatedOn).toBeTruthy();
      expect(l.body.data.faqs).toEqual([{ q: 'Is there a fee?', a: 'See the fee table.' }]);
      expect(JSON.stringify(l.body)).not.toMatch(/internalNotes|contactEmail|ops@partner/);
      await api().get('/api/v1/lenders/ghost').expect(404);

      const pune = await api().get('/api/v1/cities/personal_loan/pune').expect(200);
      expect(pune.body.data.indexable).toBe(true);
      expect(pune.body.data.explicitCount).toBe(2);
      const mumbai = await api().get('/api/v1/cities/personal_loan/mumbai').expect(200);
      expect(mumbai.body.data.indexable).toBe(false); // only 1 explicit product: thin page => noindex
      expect(mumbai.body.data.nationalProducts).toHaveLength(1);
      await api().get('/api/v1/cities/personal_loan/atlantis').expect(404);
      const cities = await api().get('/api/v1/cities?category=personal_loan').expect(200);
      expect(cities.body.data.find((c: { slug: string }) => c.slug === 'pune').indexable).toBe(
        true,
      );

      const cmp = await api()
        .get('/api/v1/lender-comparisons/alpha-finance-vs-beta-credit')
        .expect(200);
      expect(cmp.body.data.a.name).toBe('Alpha Finance');
      expect(cmp.body.data.b.minRateBps).toBe(1200);
      await api().get('/api/v1/lender-comparisons/alpha-finance-vs-alpha-finance').expect(404);
      await api()
        .get('/api/v1/lender-comparisons/alpha-finance-vs-beta-credit?category=nope')
        .expect(404);

      const rates = await api().get('/api/v1/rates/personal_loan').expect(200);
      expect(rates.body.data.lenders[0].lender.name).toBe('Alpha Finance');
      expect(rates.body.data.updatedOn).toBeTruthy();
      await api().get('/api/v1/rates/nope').expect(404);

      const xml = (await api().get('/sitemap.xml').expect(200)).text;
      for (const frag of [
        '/lenders/alpha-finance',
        '/loans/personal_loan/in/pune',
        '/rates/personal_loan',
        '/calculators/prepayment',
        '/compare/alpha-finance-vs-beta-credit?category=personal_loan',
        '/glossary</loc>',
      ])
        expect(xml).toContain(frag);
      expect(xml).not.toContain('/loans/personal_loan/in/mumbai');
      const robots = (await api().get('/robots.txt').expect(200)).text;
      expect(robots).toContain('Disallow: /account');
    });

    it('lender profile admin edit is permissioned and audited', async () => {
      const { a, p1 } = await seed();
      const r = await api()
        .patch(`/api/v1/admin/lender-profiles/${p1.id}`)
        .set(auth(a.token))
        .send({
          description: 'Updated text',
          customerCareEmail: 'care@alpha.test',
          websiteUrl: 'https://alpha.test',
        })
        .expect(200);
      expect(r.body.data.description).toBe('Updated text');
      await api()
        .patch(`/api/v1/admin/lender-profiles/${p1.id}`)
        .set(auth(a.token))
        .send({ internalNotes: 'x' })
        .expect(400);
      await api()
        .patch(`/api/v1/admin/lender-profiles/${p1.id}`)
        .set(auth(a.token))
        .send({ websiteUrl: 'http://insecure.test' })
        .expect(400);
      const t = (await login(app, (await makeStaff(prisma, ['security_admin'])).email)).accessToken;
      await api()
        .patch(`/api/v1/admin/lender-profiles/${p1.id}`)
        .set(auth(t))
        .send({ description: 'no' })
        .expect(403);
      expect(await prisma.auditLog.count({ where: { action: 'partner.profile_updated' } })).toBe(1);
    });

    it('rate snapshots, history, price alerts and notifications end to end', async () => {
      const { prod1, cat } = await seed();
      const rates = app.get(RatesService);
      const n = await rates.snapshotPublished('test');
      expect(n).toBe(3);
      expect(await rates.snapshotPublished('test')).toBe(0); // idempotent within the day
      const h = await api().get('/api/v1/rates/history?category=personal_loan&days=30').expect(200);
      expect(h.body.data.series).toHaveLength(1);
      expect(h.body.data.series[0]).toMatchObject({ minBps: 1100, maxBps: 2500 });
      await api()
        .get('/api/v1/rates/history?category=personal_loan&lender=alpha-finance')
        .expect(200);
      await api().get('/api/v1/rates/history?category=personal_loan&lender=ghost').expect(404);
      await api().get('/api/v1/rates/history').expect(400);

      const c1 = await customerLogin(app, newPhone());
      const c2 = await customerLogin(app, newPhone());
      await api()
        .post('/api/v1/me/price-alerts')
        .send({ productSlug: 'alpha-pl', thresholdBps: 25 })
        .expect(401);
      await api()
        .post('/api/v1/me/price-alerts')
        .set(auth(c1.token))
        .send({ thresholdBps: 25 })
        .expect(409);
      await api()
        .post('/api/v1/me/price-alerts')
        .set(auth(c1.token))
        .send({ productSlug: 'alpha-pl', categoryKey: 'personal_loan', thresholdBps: 25 })
        .expect(409);
      await api()
        .post('/api/v1/me/price-alerts')
        .set(auth(c1.token))
        .send({ productSlug: 'nope', thresholdBps: 25 })
        .expect(404);
      await api()
        .post('/api/v1/me/price-alerts')
        .set(auth(c1.token))
        .send({ productSlug: 'alpha-pl', thresholdBps: 1 })
        .expect(400);
      const al = await api()
        .post('/api/v1/me/price-alerts')
        .set(auth(c1.token))
        .send({ productSlug: 'alpha-pl', thresholdBps: 25 })
        .expect(201);
      const catAl = await api()
        .post('/api/v1/me/price-alerts')
        .set(auth(c1.token))
        .send({ categoryKey: 'personal_loan', thresholdBps: 50 })
        .expect(201);
      await api()
        .post('/api/v1/me/price-alerts')
        .set(auth(c1.token))
        .send({ productSlug: 'alpha-pl', thresholdBps: 25 })
        .expect(409);

      expect(await rates.evaluateAlerts()).toBe(0); // nothing moved yet
      // lender cuts the rate by 30 bps (>= 25 product threshold, < 50 category threshold)
      await prisma.loanProductDetails.update({
        where: { productId: prod1.id },
        data: { minRateBps: 1070 },
      });
      expect(await rates.snapshotPublished('test')).toBe(1);
      expect(await rates.evaluateAlerts()).toBe(1);
      expect(await rates.evaluateAlerts()).toBe(0); // not repeated
      const mine = await api().get('/api/v1/me/price-alerts').set(auth(c1.token)).expect(200);
      expect(mine.body.data.alerts).toHaveLength(2);
      expect(mine.body.data.notifications).toHaveLength(1);
      expect(mine.body.data.notifications[0].link).toBe('/products/alpha-pl');
      expect(mine.body.data.notifications[0].body).toMatch(/10\.70%/);
      // a further 25 bps cut crosses the category threshold cumulatively (since creation: 55 >= 50)
      await prisma.loanProductDetails.update({
        where: { productId: prod1.id },
        data: { minRateBps: 1045 },
      });
      await rates.snapshotPublished('test');
      expect(await rates.evaluateAlerts()).toBe(2);
      expect(
        (await api().get('/api/v1/me/price-alerts').set(auth(c1.token))).body.data.notifications
          .length,
      ).toBe(3);
      expect(
        (
          await api()
            .post('/api/v1/me/price-alerts/notifications/read')
            .set(auth(c1.token))
            .expect(200)
        ).body.data.marked,
      ).toBe(3);

      // ownership: another customer gets 404 and sees nothing
      await api()
        .delete(`/api/v1/me/price-alerts/${al.body.data.id}`)
        .set(auth(c2.token))
        .expect(404);
      expect(
        (await api().get('/api/v1/me/price-alerts').set(auth(c2.token))).body.data.alerts,
      ).toHaveLength(0);
      await api()
        .delete(`/api/v1/me/price-alerts/${al.body.data.id}`)
        .set(auth(c1.token))
        .expect(200);
      await api()
        .delete(`/api/v1/me/price-alerts/${catAl.body.data.id}`)
        .set(auth(c1.token))
        .expect(200);
      void cat;
    });
  });
});
