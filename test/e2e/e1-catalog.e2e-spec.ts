import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { csvRow } from '../../src/common/utils/csv';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { INSURANCE_EXAMPLE, INSURANCE_HEADERS } from '../../src/modules/imports/insurance-import';
import { RATE_SLAB_HEADERS } from '../../src/modules/imports/rate-slabs-import';
import {
  auth,
  bootApp,
  loanBody,
  makeCategory,
  makePartner,
  resetData,
  setSetting,
} from './helpers';
import { Fixtures } from './fixtures';

const LOAN_CATS: Record<string, [string, Record<string, unknown>]> = {
  personal_loan: [
    'PERSONAL',
    {
      salaryAccountPreferred: true,
      minNetSalaryTier1Minor: 2_500_000,
      useOfFunds: ['WEDDING', 'ANY'],
    },
  ],
  home_loan: [
    'HOME',
    { propertyTypes: ['READY', 'PLOT'], ltvUpTo30LBps: 9000, pmayEligible: true },
  ],
  loan_against_property: [
    'LAP',
    { propertyTypes: ['RESIDENTIAL'], occupancy: ['SELF_OCCUPIED'], noItrVariant: false },
  ],
  business_loan: [
    'BUSINESS',
    { constitutions: ['LLP'], itrYearsRequired: 2, gstRequired: true, repaymentMode: 'MONTHLY' },
  ],
  education_loan: [
    'EDUCATION',
    { destination: 'ABROAD', taxBenefit80E: true, countries: ['US', 'UK'] },
  ],
  car_loan: ['AUTO', { vehicleCondition: ['NEW'], onRoadFundingBps: 9000 }],
  two_wheeler_loan: ['TWO_WHEELER', { vehicleCondition: ['NEW', 'USED'], minDownPaymentBps: 1000 }],
  gold_loan: [
    'GOLD',
    { purityMinKarat: 18, purityMaxKarat: 24, repaymentModes: ['BULLET', 'EMI'] },
  ],
  loan_against_securities: [
    'SECURITIES',
    { eligibleInstruments: ['MUTUAL_FUNDS'], ltvEquityBps: 5000 },
  ],
  home_loan_balance_transfer: [
    'BALANCE_TRANSFER',
    { minSeasoningEmis: 12, minOutstandingMinor: 50_000_000 },
  ],
  credit_card: ['CREDIT_CARD', { network: 'RUPAY', annualFeeMinor: 50_000, interestFreeDays: 45 }],
};
const INS_CATS: Record<string, [string, Record<string, unknown>]> = {
  health_insurance: ['HEALTH', { planVariant: 'FAMILY_FLOATER', pedWaitingMonths: 24 }],
  term_insurance: ['TERM', { planVariants: ['LIFE', 'RETURN_OF_PREMIUM'] }],
  car_insurance: ['CAR', { planTypes: ['COMPREHENSIVE'], availableAddOns: ['ENGINE_PROTECT'] }],
  two_wheeler_insurance: ['TWO_WHEELER', { planTypes: ['THIRD_PARTY'] }],
  travel_insurance: ['TRAVEL', { medicalCoverMaxMinor: 5_000_000_000, studentPlan: true }],
  home_insurance: ['HOME', { structureCover: true }],
  personal_accident_insurance: ['PERSONAL_ACCIDENT', { accidentalDeathCovered: true }],
  critical_illness_insurance: [
    'CRITICAL_ILLNESS',
    { illnessesCovered: 30, payoutType: 'LUMP_SUM' },
  ],
  savings_insurance: ['SAVINGS', { returnType: 'GUARANTEED', lockInYears: 5 }],
};

describe('E1 catalogue depth (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  const api = (m: 'get' | 'post' | 'put' | 'patch' | 'delete', p: string, t?: string, b?: object) =>
    f.api(m, p, t, b);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
  }, 120_000);
  beforeEach(async () => {
    await resetData(prisma);
  }, 120_000);
  afterAll(async () => {
    await app.close();
  });

  const insBody = (
    categoryId: string,
    partnerId: string,
    extra: object = {},
    ins: object = {},
  ) => ({
    categoryId,
    partnerId,
    name: `Test Health ${Math.random().toString(36).slice(2, 8)}`,
    dataSource: 'Insurer brochure (test)',
    lastVerifiedAt: new Date().toISOString(),
    disclaimers: ['Insurance is the subject matter of solicitation.'],
    insurance: {
      policyType: 'HEALTH',
      minCoverMinor: 50_000_000,
      maxCoverMinor: 1_000_000_000,
      exclusions: ['Cosmetic surgery'],
      ...ins,
    },
    ...extra,
  });

  describe('field schema', () => {
    it('serves typed, labelled metadata per category; requires auth and permission', async () => {
      const pm = await f.staff(['product_manager']);
      const home = await makeCategory(prisma, 'home_loan', 'LOAN');
      const r = await api(
        'get',
        `/admin/product-categories/${home.id}/field-schema`,
        pm.token,
      ).expect(200);
      const d = r.body.data;
      expect(d).toMatchObject({ categoryKey: 'home_loan', schemaKey: 'home', defaultType: 'HOME' });
      const keys = d.sections.map((s: { key: string }) => s.key);
      expect(keys).toEqual(
        expect.arrayContaining([
          'amount_rate',
          'charges_terms',
          'eligibility',
          'process',
          'links',
          'category_details',
        ]),
      );
      const det = d.sections.find((s: { key: string }) => s.key === 'category_details');
      expect(det.target).toBe('categoryDetails');
      const pt = det.fields.find((x: { key: string }) => x.key === 'propertyTypes');
      expect(pt).toMatchObject({ label: expect.any(String), type: 'list', required: true });
      expect(pt.options.map((o: { value: string }) => o.value)).toContain('UNDER_CONSTRUCTION');
      const core = d.sections.find((s: { key: string }) => s.key === 'amount_rate');
      expect(core.fields.find((x: { key: string }) => x.key === 'maxAmountMinor')).toMatchObject({
        type: 'money',
      });
      expect(core.fields.find((x: { key: string }) => x.key === 'minRateBps')).toMatchObject({
        type: 'percent',
      });
      // fields that do not apply to the category are not offered (business vintage is not a home-loan field)
      const elig = d.sections.find((s: { key: string }) => s.key === 'eligibility');
      expect(elig.fields.map((x: { key: string }) => x.key)).not.toContain(
        'minBusinessVintageMonths',
      );
      await api('get', `/admin/product-categories/${home.id}/field-schema`).expect(401);
      const nobody = await f.staff([]);
      await api('get', `/admin/product-categories/${home.id}/field-schema`, nobody.token).expect(
        403,
      );
      await api(
        'get',
        '/admin/product-categories/00000000-0000-4000-8000-000000000000/field-schema',
        pm.token,
      ).expect(404);
    });

    it('insurance schema exposes UIN/CSR and public /categories carries display labels', async () => {
      const pm = await f.staff(['product_manager']);
      await setSetting(prisma, 'compliance.insurance_distribution_enabled', true);
      const health = await makeCategory(prisma, 'health_insurance', 'INSURANCE');
      await makeCategory(prisma, 'gold_loan', 'LOAN');
      const r = await api(
        'get',
        `/admin/product-categories/${health.id}/field-schema`,
        pm.token,
      ).expect(200);
      const all = r.body.data.sections.flatMap((s: { fields: { key: string }[] }) =>
        s.fields.map((x) => x.key),
      );
      expect(all).toEqual(
        expect.arrayContaining([
          'uin',
          'claimSettlementRatioBps',
          'csrYear',
          'csrSource',
          'networkHospitalCount',
          'planVariant',
        ]),
      );
      const cats = await api('get', '/categories').expect(200);
      const h = cats.body.data.find((c: { key: string }) => c.key === 'health_insurance');
      expect(h.fields.find((x: { key: string }) => x.key === 'uin')).toMatchObject({
        label: 'IRDAI UIN',
        type: 'text',
      });
      const g = cats.body.data.find((c: { key: string }) => c.key === 'gold_loan');
      expect(
        g.fields.find((x: { key: string }) => x.key === 'repaymentModes').options.length,
      ).toBeGreaterThan(1);
    });
  });

  describe('categoryDetails validation per category', () => {
    it.each(Object.entries(LOAN_CATS))(
      'loan %s accepts valid details and rejects bad ones',
      async (key, [loanType, details]) => {
        const pm = await f.staff(['product_manager']);
        const cat = await makeCategory(prisma, key, 'LOAN');
        const partner = await makePartner(prisma);
        const ok = await api(
          'post',
          '/admin/products',
          pm.token,
          loanBody(cat.id, partner.id, {
            loan: { loanType, minRateBps: 1000, categoryDetails: details },
          }),
        ).expect(201);
        expect(ok.body.data.loan.categoryDetails).toEqual(details);
        const unknown = await api(
          'post',
          '/admin/products',
          pm.token,
          loanBody(cat.id, partner.id, {
            loan: { loanType, minRateBps: 1000, categoryDetails: { notAField: 1 } },
          }),
        ).expect(400);
        expect(JSON.stringify(unknown.body)).toMatch(/categoryDetails/);
        const firstKey = Object.keys(details)[0]!;
        await api(
          'post',
          '/admin/products',
          pm.token,
          loanBody(cat.id, partner.id, {
            loan: { loanType, minRateBps: 1000, categoryDetails: { [firstKey]: { nested: true } } },
          }),
        ).expect(400);
      },
    );

    it.each(Object.entries(INS_CATS))(
      'insurance %s accepts valid details and rejects bad ones',
      async (key, [policyType, details]) => {
        const pm = await f.staff(['product_manager']);
        const cat = await makeCategory(prisma, key, 'INSURANCE');
        const partner = await makePartner(prisma, 'INSURER');
        const ok = await api(
          'post',
          '/admin/products',
          pm.token,
          insBody(cat.id, partner.id, {}, { policyType, categoryDetails: details }),
        ).expect(201);
        expect(ok.body.data.insurance.categoryDetails).toEqual(details);
        await api(
          'post',
          '/admin/products',
          pm.token,
          insBody(cat.id, partner.id, {}, { policyType, categoryDetails: { bogus: true } }),
        ).expect(400);
      },
    );

    it('rejects out-of-range numbers and bad enums with readable messages; unknown categories take no details', async () => {
      const pm = await f.staff(['product_manager']);
      const cat = await makeCategory(prisma, 'gold_loan', 'LOAN');
      const partner = await makePartner(prisma);
      const r = await api(
        'post',
        '/admin/products',
        pm.token,
        loanBody(cat.id, partner.id, {
          loan: {
            loanType: 'GOLD',
            minRateBps: 900,
            categoryDetails: { purityMinKarat: 30, repaymentModes: ['CASH'] },
          },
        }),
      ).expect(400);
      const problems = JSON.stringify(r.body);
      expect(problems).toMatch(/Minimum gold purity/);
      expect(problems).toMatch(/Repayment modes/);
      const other = await makeCategory(prisma, 'agri_loan', 'LOAN');
      await api(
        'post',
        '/admin/products',
        pm.token,
        loanBody(other.id, partner.id, {
          loan: { loanType: 'AGRI', minRateBps: 900, categoryDetails: { anything: 1 } },
        }),
      ).expect(400);
      await api(
        'post',
        '/admin/products',
        pm.token,
        loanBody(other.id, partner.id, { loan: { loanType: 'AGRI', minRateBps: 900 } }),
      ).expect(201);
    });

    it('rejects inconsistent ranges and incomplete fee rows as 400, not 500', async () => {
      const pm = await f.staff(['product_manager']);
      const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
      const partner = await makePartner(prisma);
      await api(
        'post',
        '/admin/products',
        pm.token,
        loanBody(cat.id, partner.id, {
          loan: { loanType: 'PERSONAL', minRateBps: 1000, aprMinBps: 2000, aprMaxBps: 1000 },
        }),
      ).expect(400);
      await api(
        'post',
        '/admin/products',
        pm.token,
        loanBody(cat.id, partner.id, { fees: [{ kind: 'PROCESSING', label: 'Processing fee' }] }),
      ).expect(400);
      await api(
        'post',
        '/admin/products',
        pm.token,
        loanBody(cat.id, partner.id, {
          fees: [
            {
              kind: 'PROCESSING',
              label: 'Processing fee',
              percentBps: 100,
              minMinor: 5000,
              maxMinor: 100,
            },
          ],
        }),
      ).expect(400);
      await api(
        'post',
        '/admin/products',
        pm.token,
        loanBody(cat.id, partner.id, {
          rateSlabs: [{ effectiveFrom: '2026-01-01', minScore: 800, maxScore: 700, rateBps: 1000 }],
        }),
      ).expect(400);
    });
  });

  describe('home loan with fees and slabs: publish rules, versions, snapshots, public shape', () => {
    async function setup() {
      const pm = await f.staff(['product_manager']);
      const pub = await f.staff(['product_publisher']);
      const cat = await makeCategory(prisma, 'home_loan', 'LOAN');
      const partner = await makePartner(prisma);
      await prisma.partner.update({
        where: { id: partner.id },
        data: {
          lenderKind: 'BANK',
          rbiLicenceNo: 'RBI-TEST-001',
          grievanceOfficerName: 'Test Officer',
          grievanceOfficerEmail: 'grievance@lender.test',
          customerCarePhone: '1800000000',
          ratingValue: 4.2,
          ratingCount: 120,
          ratingSource: 'Test rating source',
          ratingAsOf: new Date(),
        },
      });
      return { pm, pub, cat, partner };
    }
    const body = (catId: string, partnerId: string, over: object = {}) =>
      loanBody(catId, partnerId, {
        name: 'E1 Home Loan',
        disclaimers: ['Indicative'],
        loan: {
          loanType: 'HOME',
          minAmountMinor: 100_000_000,
          maxAmountMinor: 5_000_000_000,
          minRateBps: 850,
          maxRateBps: 1100,
          minTenureMonths: 60,
          maxTenureMonths: 360,
          rateType: 'FLOATING',
          benchmark: 'EBLR',
          maxLtvBps: 8000,
          prepaymentPolicy: 'FREE',
          categoryDetails: { propertyTypes: ['READY'] },
        },
        fees: [
          {
            kind: 'PROCESSING',
            label: 'Processing fee',
            percentBps: 50,
            minMinor: 1000000,
            maxMinor: 5000000,
          },
          {
            kind: 'PREPAYMENT',
            label: 'Prepayment',
            percentBps: 0,
            appliesWhen: 'floating rate, individual borrower',
          },
        ],
        rateSlabs: [
          { effectiveFrom: '2026-01-01', minScore: 750, maxScore: 900, rateBps: 850, feeBps: 50 },
          { effectiveFrom: '2026-01-01', minScore: 300, maxScore: 749, rateBps: 1100, feeBps: 75 },
        ],
        ...over,
      });

    it('enforces extended publish rules, activates slabs, snapshots rates and exposes the public shape', async () => {
      const { pm, pub, cat, partner } = await setup();
      const created = await api(
        'post',
        '/admin/products',
        pm.token,
        body(cat.id, partner.id),
      ).expect(201);
      const { id, slug } = created.body.data;
      expect(created.body.data.loanFees).toHaveLength(2);
      expect(
        created.body.data.rateSlabs.map((s: { status: string; version: number }) => [
          s.status,
          s.version,
        ]),
      ).toEqual([
        ['DRAFT', 1],
        ['DRAFT', 1],
      ]);
      expect(created.body.data.eligibilityRules).toEqual([]);

      // readiness: fees but no APR
      const r1 = await api('get', `/admin/products/${id}/readiness`, pm.token).expect(200);
      expect(r1.body.data.ready).toBe(false);
      expect(r1.body.data.problems.join('|')).toMatch(/APR/);
      await api('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      const blocked = await api('post', `/admin/products/${id}/publish`, pub.token, {}).expect(400);
      expect(JSON.stringify(blocked.body)).toMatch(/APR/);

      // add APR; floating without benchmark is blocked
      const noBench = body(cat.id, partner.id);
      await api('patch', `/admin/products/${id}`, pm.token, {
        loan: { ...noBench.loan, aprBps: 905, benchmark: undefined },
      }).expect(200);
      await api('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      const b2 = await api('post', `/admin/products/${id}/publish`, pub.token, {}).expect(400);
      expect(JSON.stringify(b2.body)).toMatch(/benchmark/);
      await api('patch', `/admin/products/${id}`, pm.token, {
        loan: { ...noBench.loan, aprBps: 905 },
      }).expect(200);
      // required category detail missing
      await api('patch', `/admin/products/${id}`, pm.token, {
        loan: { ...noBench.loan, aprBps: 905, categoryDetails: {} },
      }).expect(200);
      const r2 = await api('get', `/admin/products/${id}/readiness`, pm.token).expect(200);
      expect(r2.body.data.problems.join('|')).toMatch(/Property types financed is required/);
      await api('patch', `/admin/products/${id}`, pm.token, {
        loan: { ...noBench.loan, aprBps: 905 },
      }).expect(200);
      const r3 = await api('get', `/admin/products/${id}/readiness`, pm.token).expect(200);
      expect(r3.body.data).toEqual({ ready: true, problems: [] });
      await api('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      await api('post', `/admin/products/${id}/publish`, pub.token, {}).expect(200);

      // slabs went live, a snapshot was written
      const slabs = await prisma.loanRateSlab.findMany({ where: { productId: id } });
      expect(slabs.every((s) => s.status === 'ACTIVE' && s.approvedBy === pub.id)).toBe(true);
      const snaps = await prisma.rateSnapshot.findMany({ where: { productId: id } });
      expect(snaps).toHaveLength(1);
      expect(snaps[0]).toMatchObject({ rateMinBps: 850, rateMaxBps: 1100, partnerId: partner.id });

      // public shape
      const pubView = await api('get', `/products/${slug}`).expect(200);
      const p = pubView.body.data;
      expect(p.fees).toHaveLength(2);
      expect(p.fees[0]).toMatchObject({ kind: 'PROCESSING', percentBps: 50, gstApplicable: true });
      expect(p.rateSlabs).toHaveLength(2);
      expect(p.loan).toMatchObject({
        aprBps: 905,
        rateType: 'FLOATING',
        benchmark: 'EBLR',
        maxLtvBps: 8000,
        categoryDetails: { propertyTypes: ['READY'] },
      });
      expect(p.costIllustration).toMatchObject({
        indicative: true,
        sampleTenureMonths: 240,
        feesSupplied: true,
      });
      expect(p.costIllustration.label).toMatch(/Indicative illustration only/);
      expect(p.costIllustration.scenarios).toHaveLength(2);
      expect(BigInt(p.costIllustration.scenarios[0].totalPayableMinor)).toBeGreaterThan(
        BigInt(p.costIllustration.sampleAmountMinor),
      );
      expect(p.provider).toMatchObject({
        kind: 'BANK',
        rbiLicenceNo: 'RBI-TEST-001',
        grievanceOfficer: { name: 'Test Officer' },
        customerCare: { phone: '1800000000' },
        rating: { value: 4.2, count: 120, source: 'Test rating source' },
      });
      expect(p.freshness).toMatchObject({ stale: false, staleAfterDays: 90 });
      expect(JSON.stringify(pubView.body)).not.toMatch(
        /createdBy|approvedBy|internalNotes|contactEmail|partnerId|categoryId|[0-9a-f]{8}-[0-9a-f]{4}-/,
      );
      expect(p.provider.contactEmail).toBeUndefined();

      // listing carries the same enriched shape
      const list = await api('get', '/products?category=home_loan').expect(200);
      expect(list.body.data[0].costIllustration).toBeTruthy();

      // new rate version: revise -> edit slabs (version 2) -> republish retires v1
      await api('post', `/admin/products/${id}/revise`, pub.token).expect(200);
      await api('patch', `/admin/products/${id}`, pm.token, {
        rateSlabs: [{ effectiveFrom: '2026-06-01', minScore: 300, maxScore: 900, rateBps: 800 }],
      }).expect(200);
      const hist = await prisma.loanRateSlab.findMany({
        where: { productId: id },
        orderBy: { version: 'asc' },
      });
      expect(hist.filter((s) => s.version === 1 && s.status === 'ACTIVE')).toHaveLength(2); // history untouched
      expect(hist.filter((s) => s.version === 2 && s.status === 'DRAFT')).toHaveLength(1);
      await api('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      await api('post', `/admin/products/${id}/publish`, pub.token, {}).expect(200);
      const after = await prisma.loanRateSlab.findMany({ where: { productId: id } });
      expect(
        after
          .filter((s) => s.version === 1)
          .every((s) => s.status === 'RETIRED' && s.effectiveTo !== null),
      ).toBe(true);
      expect(after.filter((s) => s.version === 2).every((s) => s.status === 'ACTIVE')).toBe(true);
      expect(await prisma.rateSnapshot.count({ where: { productId: id } })).toBe(2);
      const pub2 = await api('get', `/products/${slug}`).expect(200);
      expect(pub2.body.data.rateSlabs).toHaveLength(1);
      expect(pub2.body.data.rateSlabs[0].rateBps).toBe(800);
    });

    it('a loan without a rate, KFS or cost illustration is not publishable; a KFS link fixes it', async () => {
      const { pm, pub, cat, partner } = await setup();
      const b = loanBody(cat.id, partner.id, {
        loan: {
          loanType: 'HOME',
          maxAmountMinor: 100_000_000,
          categoryDetails: { propertyTypes: ['READY'] },
        },
      });
      const { id } = (await api('post', '/admin/products', pm.token, b).expect(201)).body.data;
      await api('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      const r = await api('post', `/admin/products/${id}/publish`, pub.token, {}).expect(400);
      expect(JSON.stringify(r.body)).toMatch(/Key Fact Statement/);
      await api('patch', `/admin/products/${id}`, pm.token, {
        loan: { ...b.loan, kfsUrl: 'https://lender.example.test/kfs.pdf' },
      }).expect(200);
      await api('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      await api('post', `/admin/products/${id}/publish`, pub.token, {}).expect(200);
    });

    it('never fabricates: no rate means no cost illustration; missing fields stay null', async () => {
      const { pm, pub, cat, partner } = await setup();
      const b = loanBody(cat.id, partner.id, {
        loan: {
          loanType: 'HOME',
          maxAmountMinor: 100_000_000,
          kfsUrl: 'https://lender.example.test/kfs.pdf',
          categoryDetails: { propertyTypes: ['READY'] },
        },
      });
      const { id, slug } = (await api('post', '/admin/products', pm.token, b).expect(201)).body
        .data;
      await api('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      await api('post', `/admin/products/${id}/publish`, pub.token, {}).expect(200);
      const p = (await api('get', `/products/${slug}`).expect(200)).body.data;
      expect(p.costIllustration).toBeNull();
      expect(p.loan.aprBps).toBeNull();
      expect(p.fees).toEqual([]);
      expect(p.rateSlabs).toEqual([]);
      expect(await prisma.rateSnapshot.count({ where: { productId: id } })).toBe(0);
    });

    it('comparison returns the extended rows with not-supplied handled', async () => {
      const { pm, pub, cat, partner } = await setup();
      const mk = async (name: string, over: object) => {
        const { id, slug } = (
          await api(
            'post',
            '/admin/products',
            pm.token,
            body(cat.id, partner.id, { name, ...over }),
          ).expect(201)
        ).body.data;
        await api('patch', `/admin/products/${id}`, pm.token, {
          loan: {
            ...body(cat.id, partner.id).loan,
            aprBps: 900,
            ...(over as { loan?: object }).loan,
          },
        }).expect(200);
        await api('post', `/admin/products/${id}/submit`, pm.token).expect(200);
        await api('post', `/admin/products/${id}/publish`, pub.token, {}).expect(200);
        return slug as string;
      };
      const a = await mk('Compare A', {});
      const b = await mk('Compare B', { fees: [], rateSlabs: [] });
      const r = await api('post', '/comparisons', undefined, { slugs: [a, b] }).expect(200);
      const rows = r.body.data.rows as {
        key: string;
        format: string;
        group: string;
        cells: { available: boolean; value: unknown; slug: string }[];
      }[];
      const row = (k: string) => rows.find((x) => x.key === k)!;
      expect(row('fee_processing').cells[0]!.available).toBe(true);
      expect(String(row('fee_processing').cells[0]!.value)).toMatch(/0\.50%/);
      expect(row('fee_processing').cells[1]).toMatchObject({ available: false, value: null });
      expect(row('slabs').cells[0]!.available).toBe(true);
      expect(row('slabs').cells[1]!.available).toBe(false);
      expect(row('apr').cells[0]!.value).toBe(900);
      expect(row('max_ltv').format).toBe('bps');
      expect(row('detail_propertyTypes').cells[0]!.value).toEqual(['READY']);
      expect(row('effective_apr').cells[0]!.available).toBe(true);
      expect(rows.map((x) => x.group)).toEqual(
        expect.arrayContaining(['Rate', 'Fees', 'Eligibility', 'Process']),
      );
    });
  });

  describe('insurance depth', () => {
    async function setup() {
      await setSetting(prisma, 'compliance.insurance_distribution_enabled', true);
      const pm = await f.staff(['product_manager']);
      const pub = await f.staff(['product_publisher']);
      const cat = await makeCategory(prisma, 'health_insurance', 'INSURANCE');
      const partner = await makePartner(prisma, 'INSURER');
      return { pm, pub, cat, partner };
    }
    it('health plans need a UIN; a CSR must carry year and source; insurer stats and riders are public', async () => {
      const { pm, pub, cat, partner } = await setup();
      const details = { planVariant: 'INDIVIDUAL' };
      await api(
        'post',
        '/admin/products',
        pm.token,
        insBody(
          cat.id,
          partner.id,
          {},
          { claimSettlementRatioBps: 9800, categoryDetails: details },
        ),
      ).expect(400); // CSR without year/source
      const b = insBody(
        cat.id,
        partner.id,
        {
          riders: [
            {
              key: 'critical_illness',
              label: 'Critical illness rider',
              premiumNote: 'Extra premium applies',
            },
            { key: 'pa', label: 'Personal accident', optional: false },
          ],
        },
        {
          categoryDetails: details,
          networkHospitalCount: 9000,
          claimSettlementRatioBps: 9800,
          csrYear: 2024,
          csrSource: 'Test annual report',
          addOns: [{ label: 'Zero waiting period' }],
        },
      );
      const { id, slug } = (await api('post', '/admin/products', pm.token, b).expect(201)).body
        .data;
      await api('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      const r = await api('post', `/admin/products/${id}/publish`, pub.token, {}).expect(400);
      expect(JSON.stringify(r.body)).toMatch(/UIN/);
      await api('patch', `/admin/products/${id}`, pm.token, {
        insurance: { ...b.insurance, uin: 'TESTUIN001V01' },
      }).expect(200);
      // insurer-level stats with source
      await api('put', `/admin/partners/${partner.id}/insurer-stats`, pm.token, {
        year: 2024,
        csrIndividualBps: 9810,
        source: 'Test annual report',
      }).expect(403); // pm cannot edit partners
      const admin = await f.staff(['super_admin']);
      await api('put', `/admin/partners/${partner.id}/insurer-stats`, admin.token, {
        year: 2024,
        csrIndividualBps: 9810,
        icrBps: 8700,
        source: 'Test annual report',
        sourceUrl: 'https://insurer.example.test/ar.pdf',
      }).expect(200);
      await api('put', `/admin/partners/${partner.id}/insurer-stats`, admin.token, {
        year: 2024,
        csrIndividualBps: 9820,
        source: 'Test annual report',
      }).expect(200); // upsert
      const stats = await api(
        'get',
        `/admin/partners/${partner.id}/insurer-stats`,
        pm.token,
      ).expect(200);
      expect(stats.body.data).toHaveLength(1);
      await api('put', `/admin/partners/${partner.id}/insurer-stats`, admin.token, {
        year: 2024,
        csrIndividualBps: 9820,
      }).expect(400); // source is mandatory
      await api('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      await api('post', `/admin/products/${id}/publish`, pub.token, {}).expect(200);

      const p = (await api('get', `/products/${slug}`).expect(200)).body.data;
      expect(p.insurance).toMatchObject({
        uin: 'TESTUIN001V01',
        claimSettlementRatioBps: 9800,
        csrYear: 2024,
        csrSource: 'Test annual report',
        networkHospitalCount: 9000,
      });
      expect(p.riders.map((x: { key: string }) => x.key)).toEqual(['critical_illness', 'pa']);
      expect(p.insurerStats[0]).toMatchObject({
        year: 2024,
        csrIndividualBps: 9820,
        source: 'Test annual report',
      });
      expect(p.costIllustration).toBeUndefined();

      // comparison: CSR carries its own year/source
      const second = (
        await api(
          'post',
          '/admin/products',
          pm.token,
          insBody(cat.id, partner.id, {}, { categoryDetails: details, uin: 'TESTUIN002V01' }),
        ).expect(201)
      ).body.data;
      await api('post', `/admin/products/${second.id}/submit`, pm.token).expect(200);
      await api('post', `/admin/products/${second.id}/publish`, pub.token, {}).expect(200);
      const cmp = (
        await api('post', '/comparisons', undefined, { slugs: [slug, second.slug] }).expect(200)
      ).body.data;
      const csr = cmp.rows.find((x: { key: string }) => x.key === 'csr');
      expect(csr.cells[0]).toMatchObject({ available: true, value: 9800 });
      expect(csr.cells[0].source).toMatch(/Test annual report \(FY 2024-25\)/);
      expect(csr.cells[1]).toMatchObject({ available: false, value: null });
      expect(cmp.rows.find((x: { key: string }) => x.key === 'riders').cells[0].value).toEqual([
        'Critical illness rider (optional)',
        'Personal accident',
      ]);
      expect(
        cmp.rows.find((x: { key: string }) => x.key === 'network_hosp').cells[1].available,
      ).toBe(false);
    });
  });

  describe('partner lender profile', () => {
    it('stores licence, grievance officer, customer care and a sourced rating; rating without source is rejected', async () => {
      const admin = await f.staff(['super_admin']);
      const partner = await makePartner(prisma);
      const ok = await api('patch', `/admin/partners/${partner.id}`, admin.token, {
        lenderKind: 'NBFC',
        rbiLicenceNo: 'N-13.01234',
        websiteUrl: 'https://lender.example.test',
        cities: ['Mumbai', 'Pune'],
        grievanceOfficerName: 'A Officer',
        grievanceOfficerEmail: 'go@lender.example.test',
        customerCarePhone: '1800 123 456',
        ratingValue: 4.1,
        ratingCount: 10,
        ratingSource: 'Test source',
        ratingAsOf: '2026-10-01',
      }).expect(200);
      expect(ok.body.data).toMatchObject({
        lenderKind: 'NBFC',
        rbiLicenceNo: 'N-13.01234',
        cities: ['Mumbai', 'Pune'],
      });
      await api('patch', `/admin/partners/${partner.id}`, admin.token, {
        ratingValue: 5,
        ratingSource: '',
      }).expect(400);
      const fresh = await makePartner(prisma);
      await api('patch', `/admin/partners/${fresh.id}`, admin.token, { ratingValue: 4.5 }).expect(
        400,
      );
      await api('patch', `/admin/partners/${fresh.id}`, admin.token, {
        websiteUrl: 'http://insecure.test',
      }).expect(400);
      const one = await api('get', `/admin/partners/${partner.id}`, admin.token).expect(200);
      expect(one.body.data.grievanceOfficerEmail).toBe('go@lender.example.test');
    });
  });

  describe('imports: PRODUCTS columns, INSURANCE_PRODUCTS columns, RATE_SLABS', () => {
    const upload = (token: string, kind: string, csv: string) =>
      request(app.getHttpServer())
        .post('/api/v1/admin/imports')
        .set(auth(token))
        .field('kind', kind)
        .attach('file', Buffer.from(csv), { filename: 'x.csv' });
    const rowsOf = async (token: string, id: string) =>
      (await api('get', `/admin/imports/${id}/rows`, token).expect(200)).body.data as {
        rowNumber: number;
        status: string;
        errors: string[];
      }[];

    it('PRODUCTS: new template includes wave-1 and fee columns; old-header files still work; fees and typed columns are applied', async () => {
      const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
      void cat;
      const partner = await makePartner(prisma);
      const up = await f.staff(['data_steward']);
      const ok = await f.staff(['data_steward']);
      const t = await api('get', '/admin/imports/templates/products', up.token).expect(200);
      const header = t.text.split('\n')[0]!.split(',');
      expect(header).toEqual(
        expect.arrayContaining(['name', 'kfsUrl', 'fee_processing_pct', 'rateType', 'maxLtvBps']),
      );

      const oldHeaders = ['categoryKey', 'partnerPublicId', 'name', 'dataSource', 'lastVerifiedAt'];
      const old =
        csvRow([...oldHeaders, 'loanType', 'minRateBps', 'maxRateBps']) +
        csvRow([
          'personal_loan',
          partner.publicId,
          'Legacy file product',
          'src',
          '2026-10-01',
          'PERSONAL',
          '1050',
          '2400',
        ]);
      const jOld = (await upload(up.token, 'PRODUCTS', old).expect(201)).body.data;
      await f.drain();
      expect((await api('get', `/admin/imports/${jOld.id}`, up.token)).body.data).toMatchObject({
        status: 'PREVIEW_READY',
        validRows: 1,
      });

      const headers = [
        ...oldHeaders,
        'loanType',
        'minRateBps',
        'aprBps',
        'rateType',
        'benchmark',
        'kfsUrl',
        'instant',
        'fee_processing_pct',
        'fee_processing_min_minor',
        'fee_late_payment_flat_minor',
        'minCreditScore',
      ];
      const mk = (over: Record<string, string>) =>
        headers.map(
          (h) =>
            ({
              categoryKey: 'personal_loan',
              partnerPublicId: partner.publicId,
              dataSource: 'src',
              lastVerifiedAt: '2026-10-01',
              loanType: 'PERSONAL',
              minRateBps: '1050',
              ...over,
            })[h as string] ?? '',
        );
      const rows = [
        mk({
          name: 'Wave1 imported loan',
          aprBps: '1180',
          rateType: 'FIXED',
          kfsUrl: 'https://lender.example.test/kfs.pdf',
          instant: 'yes',
          fee_processing_pct: '1.5',
          fee_processing_min_minor: '100000',
          fee_late_payment_flat_minor: '50000',
          minCreditScore: '720',
        }),
        mk({ name: 'Bad pct loan', fee_processing_pct: '150.5' }),
        mk({ name: 'Floating no bench', rateType: 'FLOATING' }),
        mk({ name: 'Score out of range', minCreditScore: '950' }),
      ];
      const j = (
        await upload(up.token, 'PRODUCTS', csvRow(headers) + rows.map(csvRow).join('')).expect(201)
      ).body.data;
      await f.drain();
      const rs = await rowsOf(up.token, j.id);
      expect(rs.map((r) => r.status)).toEqual(['VALID', 'INVALID', 'INVALID', 'INVALID']);
      expect(rs[1]!.errors.join()).toMatch(/fee_processing_pct/);
      expect(rs[2]!.errors.join()).toMatch(/benchmark/);
      await api('post', `/admin/imports/${j.id}/commit`, ok.token, { skipInvalid: true }).expect(
        200,
      );
      await f.drain();
      const made = await prisma.product.findFirstOrThrow({
        where: { name: 'Wave1 imported loan' },
        include: { loan: true, loanFees: true },
      });
      expect(made.status).toBe('DRAFT');
      expect(made.loan).toMatchObject({
        aprBps: 1180,
        rateType: 'FIXED',
        instant: true,
        minCreditScore: 720,
        kfsUrl: 'https://lender.example.test/kfs.pdf',
      });
      expect(
        made.loanFees
          .map((x) => [
            x.kind,
            x.percentBps,
            x.flatMinor?.toString() ?? null,
            x.minMinor?.toString() ?? null,
          ])
          .sort(),
      ).toEqual([
        ['LATE_PAYMENT', null, '50000', null],
        ['PROCESSING', 150, null, '100000'],
      ]);
    });

    it('INSURANCE_PRODUCTS: wave-1 columns and riders; a CSR without year/source is invalid', async () => {
      await setSetting(prisma, 'compliance.insurance_distribution_enabled', true);
      await makeCategory(prisma, 'health_insurance', 'INSURANCE');
      const insurer = await makePartner(prisma, 'INSURER');
      const up = await f.staff(['data_steward']);
      const ok = await f.staff(['data_steward']);
      const base = Object.fromEntries(INSURANCE_HEADERS.map((h, i) => [h, INSURANCE_EXAMPLE[i]!]));
      const mk = (over: Record<string, string>) => ({
        ...base,
        categoryKey: 'health_insurance',
        partnerPublicId: insurer.publicId,
        ...over,
      });
      const rows = [
        mk({
          name: 'Imp Health One',
          uin: 'IMPUIN001',
          claimSettlementRatioBps: '9700',
          csrYear: '2024',
          csrSource: 'Test report',
          networkHospitalCount: '8000',
          restorationBenefit: 'yes',
          premiumPaymentTerms: '5;10',
          riders: 'Critical illness;Personal accident',
          brochureUrl: 'https://insurer.example.test/b.pdf',
        }),
        mk({ name: 'Imp Health Two', claimSettlementRatioBps: '9700' }),
        mk({ name: 'Imp Health Three', premiumFromMinor: '1200000' }),
      ];
      const csv =
        csvRow([...INSURANCE_HEADERS]) +
        rows
          .map((r) => csvRow(INSURANCE_HEADERS.map((h) => r[h as keyof typeof r] ?? '')))
          .join('');
      const j = (await upload(up.token, 'INSURANCE_PRODUCTS', csv).expect(201)).body.data;
      await f.drain();
      const rs = await rowsOf(up.token, j.id);
      expect(rs.map((r) => r.status)).toEqual(['VALID', 'INVALID', 'INVALID']);
      expect(rs[1]!.errors.join()).toMatch(/csrYear and csrSource/);
      expect(rs[2]!.errors.join()).toMatch(/premiumSource and premiumAsOf/);
      await api('post', `/admin/imports/${j.id}/commit`, ok.token, { skipInvalid: true }).expect(
        200,
      );
      await f.drain();
      const made = await prisma.product.findFirstOrThrow({
        where: { name: 'Imp Health One' },
        include: { insurance: true, riders: true },
      });
      expect(made.insurance).toMatchObject({
        uin: 'IMPUIN001',
        claimSettlementRatioBps: 9700,
        csrYear: 2024,
        restorationBenefit: true,
        premiumPaymentTerms: [5, 10],
      });
      expect(made.riders.map((x) => x.key).sort()).toEqual([
        'critical_illness',
        'personal_accident',
      ]);
    });

    it('RATE_SLABS: template, validation, four-eyes commit, slab versioning, snapshots, rollback', async () => {
      const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
      const partner = await makePartner(prisma);
      const pm = await f.staff(['product_manager']);
      const pub = await f.staff(['product_publisher']);
      const created = (
        await api(
          'post',
          '/admin/products',
          pm.token,
          loanBody(cat.id, partner.id, {
            name: 'Rate feed loan',
            rateSlabs: [{ effectiveFrom: '2026-01-01', rateBps: 1500 }],
          }),
        ).expect(201)
      ).body.data;
      await api('post', `/admin/products/${created.id}/submit`, pm.token).expect(200);
      await api('post', `/admin/products/${created.id}/publish`, pub.token, {}).expect(200);
      expect(await prisma.rateSnapshot.count({ where: { productId: created.id } })).toBe(1);

      const up = await f.staff(['data_steward']);
      const ok = await f.staff(['data_steward']);
      const t = await api('get', '/admin/imports/templates/rate_slabs', up.token).expect(200);
      expect(t.text.split('\n')[0]).toBe(RATE_SLAB_HEADERS.join(','));
      const slug = created.slug as string;
      const row = (o: Record<string, string>) => ({
        productSlug: slug,
        version: '2',
        effectiveFrom: '2026-03-01',
        minScore: '',
        maxScore: '',
        minIncome: '',
        employerCategory: '',
        minAmount: '',
        maxAmount: '',
        minTenure: '',
        maxTenure: '',
        rateBps: '1050',
        feeBps: '',
        ...o,
      });
      const rows = [
        row({
          minScore: '750',
          maxScore: '900',
          minIncome: '50000',
          employerCategory: 'CAT_A',
          minAmount: '100000',
          maxAmount: '2500000',
          minTenure: '12',
          maxTenure: '60',
          rateBps: '1050',
          feeBps: '100',
        }),
        row({ minScore: '300', maxScore: '749', rateBps: '1450' }),
        row({ minScore: '300', maxScore: '749', rateBps: '1460' }), // duplicate dimensions
        row({ productSlug: 'no-such-product' }),
        row({ version: '1' }), // not higher than the existing version
        row({ minScore: '800', maxScore: '700' }),
        row({ rateBps: '15.5' }),
        row({ effectiveFrom: 'soon' }),
        row({ employerCategory: '=CMD()' }),
      ];
      const csv =
        csvRow([...RATE_SLAB_HEADERS]) +
        rows.map((r) => RATE_SLAB_HEADERS.map((h) => r[h]).join(',') + '\n').join(''); // raw cells: csvRow() would neutralise the formula cell
      // wrong header is rejected
      const bad = (
        await upload(up.token, 'RATE_SLABS', csvRow(['productSlug', 'rate'])).expect(201)
      ).body.data;
      await f.drain();
      expect((await api('get', `/admin/imports/${bad.id}`, up.token)).body.data.status).toBe(
        'FAILED',
      );

      const j = (await upload(up.token, 'RATE_SLABS', csv).expect(201)).body.data;
      await f.drain();
      const rs = await rowsOf(up.token, j.id);
      expect(rs.map((r) => r.status)).toEqual([
        'VALID',
        'VALID',
        'DUPLICATE',
        'INVALID',
        'INVALID',
        'INVALID',
        'INVALID',
        'INVALID',
        'INVALID',
      ]);
      expect(rs[3]!.errors.join()).toMatch(/unknown product/);
      expect(rs[4]!.errors.join()).toMatch(/not higher/);
      expect(rs[5]!.errors.join()).toMatch(/minScore must be <= maxScore/);
      expect(rs[8]!.errors.join()).toMatch(/must not start with =/);

      await api('post', `/admin/imports/${j.id}/commit`, up.token, { skipInvalid: true }).expect(
        403,
      ); // four eyes
      await api('post', `/admin/imports/${j.id}/commit`, ok.token, {}).expect(400); // invalid rows need skipInvalid
      await api('post', `/admin/imports/${j.id}/commit`, ok.token, { skipInvalid: true }).expect(
        200,
      );
      await f.drain();
      expect((await api('get', `/admin/imports/${j.id}`, ok.token)).body.data).toMatchObject({
        status: 'COMPLETED',
        appliedRows: 2,
        failedRows: 0,
      });

      const slabs = await prisma.loanRateSlab.findMany({
        where: { productId: created.id },
        orderBy: [{ version: 'asc' }, { rateBps: 'asc' }],
      });
      expect(slabs.map((s) => [s.version, s.status])).toEqual([
        [1, 'RETIRED'],
        [2, 'ACTIVE'],
        [2, 'ACTIVE'],
      ]);
      const v2 = slabs.find((s) => s.rateBps === 1050)!;
      expect(v2).toMatchObject({
        minScore: 750,
        employerCategory: 'CAT_A',
        feeBps: 100,
        approvedBy: ok.id,
      });
      expect(v2.minIncomeMinor).toBe(5_000_000n); // 50,000 rupees in paise
      expect(v2.maxAmountMinor).toBe(250_000_000n);
      expect(slabs[0]!.effectiveTo?.toISOString()).toBe(v2.effectiveFrom.toISOString());
      const snaps = await prisma.rateSnapshot.findMany({
        where: { productId: created.id },
        orderBy: { capturedAt: 'asc' },
      });
      expect(snaps).toHaveLength(2);
      expect(snaps[1]).toMatchObject({ rateMinBps: 1050, rateMaxBps: 1450 });
      expect(snaps[1]!.source).toContain('rate_slabs_import');
      const live = (await api('get', `/products/${slug}`).expect(200)).body.data;
      expect(live.rateSlabs.map((s: { rateBps: number }) => s.rateBps).sort()).toEqual([
        1050, 1450,
      ]);

      // rollback removes the imported version and re-opens the previous one
      const rb = await api('post', `/admin/imports/${j.id}/rollback`, ok.token).expect(200);
      expect(rb.body.data).toMatchObject({ archived: 2, reopened: 1 });
      const after = await prisma.loanRateSlab.findMany({ where: { productId: created.id } });
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ version: 1, status: 'ACTIVE', effectiveTo: null });
      expect((await api('get', `/admin/imports/${j.id}`, ok.token)).body.data.status).toBe(
        'ROLLED_BACK',
      );
      const live2 = (await api('get', `/products/${slug}`).expect(200)).body.data;
      expect(live2.rateSlabs).toHaveLength(1);
    });
  });
});
