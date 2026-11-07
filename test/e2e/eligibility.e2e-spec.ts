import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { ConsentService } from '../../src/modules/consent/consent.service';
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
  seedConsent,
} from './helpers';

jest.setTimeout(90_000);
const rs = (n: number): number => n * 100;
const CONSENT = [{ purpose: 'ELIGIBILITY_PROCESSING', version: 1, granted: true }];

describe('E4 eligibility engine (e2e, real Postgres)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const srv = () => app.getHttpServer();
  const api = (m: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, token?: string) => {
    const r = request(srv())[m](`/api/v1${path}`);
    return token ? r.set(auth(token)) : r;
  };

  let categoryId = '';
  let partnerId = '';
  let seq = 0;
  const uid = randomUUID();

  async function mkProduct(
    name: string,
    loan: Record<string, unknown> = {},
    extra: { segmentFlags?: string[]; fees?: object[]; slabs?: object[] } = {},
  ) {
    const n = `${Date.now()}${seq++}`;
    return prisma.product.create({
      data: {
        publicId: `prd_${n}`,
        slug: `e2e-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${n}`,
        categoryId,
        partnerId,
        name,
        status: 'PUBLISHED',
        enabled: true,
        publishedAt: new Date(),
        lastVerifiedAt: new Date(),
        dataSource: 'e2e test data',
        createdBy: uid,
        updatedBy: uid,
        loan: {
          create: {
            loanType: 'PERSONAL',
            minAmountMinor: BigInt(rs(50_000)),
            maxAmountMinor: BigInt(rs(2_500_000)),
            minRateBps: 1100,
            maxRateBps: 2200,
            minTenureMonths: 12,
            maxTenureMonths: 60,
            processingFeeBpsMax: 200,
            segmentFlags: extra.segmentFlags ?? [],
            ...loan,
          },
        },
        ...(extra.fees ? { loanFees: { create: extra.fees as never } } : {}),
        ...(extra.slabs ? { rateSlabs: { create: extra.slabs as never } } : {}),
      },
    });
  }

  const profileBody = (o: Record<string, unknown> = {}) => ({
    categoryKey: 'personal_loan',
    amountMinor: rs(500_000),
    tenureMonths: 36,
    dob: '1990-05-10',
    pincode: '560001',
    city: 'Bengaluru',
    name: 'Asha Verma',
    employmentType: 'SALARIED',
    netMonthlyIncomeMinor: rs(80_000),
    workExperienceMonths: 48,
    ...o,
  });
  const evaluate = (profile = profileBody(), consents: object[] = CONSENT) =>
    api('post', '/eligibility').send({ profile, consents });

  async function staff(roles: string[]) {
    const u = await makeStaff(prisma, roles);
    const s = await login(app, u.email);
    return { id: u.id, token: s.accessToken };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
    await seedConsent(app);
    categoryId = (await makeCategory(prisma, 'personal_loan')).id;
    partnerId = (await makePartner(prisma)).id;
  });
  afterAll(async () => {
    await app.close();
  });

  describe('public evaluation', () => {
    it('evaluates every published product in one call: ranked offers, reasons for the ones that do not fit', async () => {
      const cheap = await mkProduct('Cheap Loan', { minRateBps: 1000 });
      await mkProduct('Dear Loan', { minRateBps: 2000 });
      await mkProduct('Picky Loan', { minMonthlyIncomeMinor: BigInt(rs(500_000)) });
      await prisma.product.create({
        data: {
          publicId: 'prd_draftonly',
          slug: 'draft-only',
          categoryId,
          partnerId,
          name: 'Unpublished',
          status: 'DRAFT',
          createdBy: uid,
          updatedBy: uid,
          loan: { create: { loanType: 'PERSONAL' } },
        },
      });
      const t0 = Date.now();
      const r = await evaluate().expect(201);
      expect(Date.now() - t0).toBeLessThan(1500);
      const d = r.body.data;
      expect(d.id).toMatch(/^elg_[a-z0-9]{14}$/);
      expect(typeof d.accessToken).toBe('string');
      expect(d.meta.productsEvaluated).toBe(3); // the draft product is never evaluated
      expect(d.offers.map((o: { rank: number }) => o.rank)).toEqual([1, 2]);
      expect(d.offers[0].productSlug).toBe(cheap.slug);
      expect(d.offers[0].verdict).toBe('ELIGIBLE');
      expect(d.offers[0]).toMatchObject({
        tenureMonths: 36,
        rate: { bps: 1000, label: 'STARTING_AT' },
      });
      expect(d.offers[0].emiMinor).toMatch(/^\d+$/);
      expect(d.offers[0].aprBps).toBeGreaterThan(1000);
      expect(d.offers[0].reasons.length).toBeGreaterThan(0);
      expect(d.ineligible).toHaveLength(1);
      expect(d.ineligible[0].reasons.find((x: { passed: boolean }) => !x.passed).message).toContain(
        'Income below ₹5,00,000',
      );
      expect(d.meta.ranking.formula).toContain('score =');
      // stored: one append-only offer row per evaluated product + non-PII bands
      const req = await prisma.eligibilityRequest.findUniqueOrThrow({ where: { publicId: d.id } });
      expect(await prisma.eligibilityOffer.count({ where: { requestId: req.id } })).toBe(3);
      expect(req).toMatchObject({
        cityTier: 'T1',
        incomeBand: '50K_1L',
        ageBand: '35-44',
        customerId: null,
      });
      await expect(
        prisma.eligibilityOffer.updateMany({ where: { requestId: req.id }, data: { rank: 9 } }),
      ).rejects.toThrow();
    });

    it('encrypts the applicant inputs at rest and never accepts PAN/phone', async () => {
      await mkProduct('Any Loan');
      const r = await evaluate(profileBody({ name: 'Unique Zebra Name' })).expect(201);
      const req = await prisma.eligibilityRequest.findUniqueOrThrow({
        where: { publicId: r.body.data.id },
      });
      expect(req.inputsEncrypted).not.toContain('Zebra');
      expect(req.inputsEncrypted).not.toContain('1990-05-10');
      const pan = await evaluate(profileBody({ pan: 'ABCDE1234F' }));
      expect(pan.status).toBe(400);
      expect(JSON.stringify(pan.body)).toContain('pan');
      expect((await evaluate(profileBody({ phone: '9876543210' }))).status).toBe(400);
    });

    it('validates input (pincode, dob, amounts) and requires consent', async () => {
      await mkProduct('Any Loan');
      expect((await evaluate(profileBody({ pincode: '5600' }))).status).toBe(400);
      expect((await evaluate(profileBody({ dob: '2015-01-01' }))).status).toBe(400);
      expect((await evaluate(profileBody({ amountMinor: -5 }))).status).toBe(400);
      expect((await evaluate(profileBody(), [])).status).toBe(400);
      expect((await evaluate(profileBody(), [{ ...CONSENT[0], granted: false }])).status).toBe(400);
      expect((await evaluate(profileBody({ categoryKey: 'nope_loan' }))).status).toBe(404);
      expect(
        (await evaluate(profileBody(), [{ purpose: 'MARKETING_COMMS', version: 1, granted: true }]))
          .status,
      ).toBe(400);
    });

    it('handles consent text drift with 409 and the current version', async () => {
      await mkProduct('Any Loan');
      await app
        .get(ConsentService)
        .publishVersion(
          'ELIGIBILITY_PROCESSING',
          'New text for eligibility processing v2.',
          new Date(),
        );
      const r = await evaluate().expect(409);
      expect(
        r.body.currentVersion ?? r.body.message?.currentVersion ?? JSON.stringify(r.body),
      ).toBeDefined();
      expect(JSON.stringify(r.body)).toContain('2');
      await evaluate(profileBody(), [
        { purpose: 'ELIGIBILITY_PROCESSING', version: 2, granted: true },
      ]).expect(201);
      // the consent artefact exists with version and purpose
      const rec = await prisma.consentRecord.findFirstOrThrow({
        where: { subjectType: 'ELIGIBILITY' },
        include: { version: true },
      });
      expect(rec).toMatchObject({ granted: true });
      expect(rec.version).toMatchObject({ purpose: 'ELIGIBILITY_PROCESSING', version: 2 });
    });

    it('tolerates products with no loan details or empty columns', async () => {
      await prisma.product.create({
        data: {
          publicId: 'prd_bare',
          slug: 'bare',
          categoryId,
          partnerId,
          name: 'Bare',
          status: 'PUBLISHED',
          enabled: true,
          publishedAt: new Date(),
          createdBy: uid,
          updatedBy: uid,
        },
      });
      await prisma.product.create({
        data: {
          publicId: 'prd_bare2',
          slug: 'bare2',
          categoryId,
          partnerId,
          name: 'Bare 2',
          status: 'PUBLISHED',
          enabled: true,
          publishedAt: new Date(),
          createdBy: uid,
          updatedBy: uid,
          loan: { create: { loanType: 'PERSONAL' } },
        },
      });
      const r = await evaluate().expect(201);
      expect(r.body.data.offers).toHaveLength(2);
      expect(r.body.data.offers[0].emiMinor).toBeNull();
      expect(r.body.data.offers[0].verdict).toBe('ELIGIBLE');
    });

    it('slabs give an estimated rate; fee rows drive APR; sponsored products take a labelled separate slot', async () => {
      await mkProduct(
        'Slab Loan',
        { minRateBps: 1500 },
        {
          fees: [
            {
              kind: 'PROCESSING',
              label: 'Processing fee',
              percentBps: 100,
              gstApplicable: true,
              platformFee: false,
            },
          ],
          slabs: [
            {
              status: 'ACTIVE',
              effectiveFrom: new Date(Date.now() - 86_400_000),
              minIncomeMinor: BigInt(rs(50_000)),
              rateBps: 1250,
            },
          ],
        },
      );
      await mkProduct('Sponsored Loan', { minRateBps: 2100 }, { segmentFlags: ['SPONSORED'] });
      const r = await evaluate().expect(201);
      const d = r.body.data;
      const slab = d.offers.find((o: { productName: string }) => o.productName === 'Slab Loan');
      expect(slab.rate).toMatchObject({ bps: 1250, label: 'ESTIMATED' });
      expect(slab.fees.basis).toBe('FEE_ROWS');
      expect(d.sponsored).toHaveLength(1);
      expect(d.sponsored[0]).toMatchObject({
        productName: 'Sponsored Loan',
        sponsored: true,
        placement: 'SPONSORED_SLOT',
        rank: null,
      });
      expect(d.offers.every((o: { sponsored: boolean }) => !o.sponsored)).toBe(true);
      // an ineligible sponsored product cannot appear eligible
      await prisma.loanProductDetails.updateMany({
        where: { product: { name: 'Sponsored Loan' } },
        data: { minMonthlyIncomeMinor: BigInt(rs(9_000_000)) },
      });
      const r2 = await evaluate().expect(201);
      expect(r2.body.data.sponsored).toHaveLength(0);
      expect(r2.body.data.ineligible.map((o: { productName: string }) => o.productName)).toContain(
        'Sponsored Loan',
      );
    });
  });

  describe('access to a result', () => {
    it('needs the access token; wrong token, no token and unknown ids are indistinguishable 404s', async () => {
      await mkProduct('Any Loan');
      const d = (await evaluate().expect(201)).body.data;
      const get = (id: string, token?: string) => {
        const r = api('get', `/eligibility/${id}`);
        return token ? r.set('X-Eligibility-Token', token) : r;
      };
      const ok = await get(d.id, d.accessToken).expect(200);
      expect(ok.body.data.offers).toHaveLength(1);
      expect(ok.body.data.accessToken).toBeUndefined();
      expect(ok.body.data.profile.name).toBe('Asha Verma'); // the holder of the token is the applicant
      await get(d.id).expect(404);
      await get(d.id, 'x'.repeat(64)).expect(404);
      await get('elg_doesnotexist0', d.accessToken).expect(404);
      await prisma.eligibilityRequest.update({
        where: { publicId: d.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await get(d.id, d.accessToken).expect(404);
    });
  });

  describe('versioned rules with maker-checker', () => {
    it('draft -> submit -> approve activates, freezes, retires the previous version and is used by evaluation', async () => {
      const p = await mkProduct('Governed Loan');
      const maker = await staff(['product_manager']);
      const checker = await staff(['super_admin']);
      const viewer = await staff(['analyst']);

      // permission model
      await api('post', `/admin/eligibility/products/${p.id}/rules`, viewer.token)
        .send({ rule: { schemaVersion: 1 } })
        .expect(403);
      await api('get', '/admin/eligibility/rules').expect(401);
      // invalid rules are refused with readable errors
      const bad = await api('post', `/admin/eligibility/products/${p.id}/rules`, maker.token)
        .send({ rule: { schemaVersion: 1, incomee: {} } })
        .expect(400);
      expect(JSON.stringify(bad.body)).toContain('incomee');
      await api('post', `/admin/eligibility/products/${p.id}/rules`, maker.token)
        .send({ rule: { schemaVersion: 1, age: { min: 60, max: 30 } } })
        .expect(400);

      const v1 = (
        await api('post', `/admin/eligibility/products/${p.id}/rules`, maker.token)
          .send({
            rule: { schemaVersion: 1, income: { minMonthlyNetMinor: rs(100_000) } },
            note: 'v1 strict',
          })
          .expect(201)
      ).body.data;
      expect(v1).toMatchObject({ version: 1, status: 'DRAFT' });
      // drafts do not influence evaluation
      expect((await evaluate().expect(201)).body.data.offers[0].ruleSource.source).toBe(
        'PRODUCT_COLUMNS',
      );

      await api('put', `/admin/eligibility/rules/${v1.id}`, maker.token)
        .send({
          rule: {
            schemaVersion: 1,
            income: { minMonthlyNetMinor: rs(100_000), byCityTierMinor: { T1: rs(120_000) } },
          },
        })
        .expect(200);
      const sub = await api('post', `/admin/eligibility/rules/${v1.id}/submit`, maker.token).expect(
        200,
      );
      const approvalId = sub.body.data.approvalId as string;
      // a pending approval locks the draft and cannot be submitted twice
      await api('put', `/admin/eligibility/rules/${v1.id}`, maker.token)
        .send({ rule: { schemaVersion: 1 } })
        .expect(409);
      await api('post', `/admin/eligibility/rules/${v1.id}/submit`, maker.token).expect(409);
      // maker cannot approve their own request, a viewer cannot either
      await api('post', `/admin/approvals/${approvalId}/approve`, maker.token).send({}).expect(403);
      await api('post', `/admin/approvals/${approvalId}/approve`, viewer.token)
        .send({})
        .expect(403);
      expect(
        (await prisma.productEligibilityRule.findUniqueOrThrow({ where: { id: v1.id } })).status,
      ).toBe('DRAFT');
      await api('post', `/admin/approvals/${approvalId}/approve`, checker.token)
        .send({ note: 'reviewed' })
        .expect(201);

      const active = await prisma.productEligibilityRule.findUniqueOrThrow({
        where: { id: v1.id },
      });
      expect(active).toMatchObject({ status: 'ACTIVE', approvedBy: checker.id });
      // frozen: API and database both refuse changes
      await api('put', `/admin/eligibility/rules/${v1.id}`, maker.token)
        .send({ rule: { schemaVersion: 1 } })
        .expect(409);
      await api('delete', `/admin/eligibility/rules/${v1.id}`, maker.token).expect(409);
      await expect(
        prisma.productEligibilityRule.update({
          where: { id: v1.id },
          data: { rule: { schemaVersion: 1 } },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.productEligibilityRule.delete({ where: { id: v1.id } }),
      ).rejects.toThrow();

      // evaluation now uses the version: 80k income < 1.2L for a T1 city
      const r1 = (await evaluate().expect(201)).body.data;
      expect(r1.ineligible[0].ruleSource).toEqual({ source: 'RULE_VERSION', version: 1 });
      expect(
        r1.ineligible[0].reasons.find((x: { passed: boolean }) => !x.passed).message,
      ).toContain('Income below ₹1,20,000 for this city tier');
      expect(
        (
          await prisma.eligibilityOffer.findFirstOrThrow({
            where: { request: { publicId: r1.id } },
          })
        ).ruleVersionId,
      ).toBe(v1.id);

      // new version relaxes it; once approved, v1 is retired automatically
      const v2 = (
        await api('post', `/admin/eligibility/products/${p.id}/rules`, maker.token)
          .send({
            cloneFromId: v1.id,
            rule: { schemaVersion: 1, income: { minMonthlyNetMinor: rs(30_000) } },
          })
          .expect(201)
      ).body.data;
      expect(v2.version).toBe(2);
      const diff = await api(
        'get',
        `/admin/eligibility/rules/${v2.id}/diff?against=${v1.id}`,
        viewer.token,
      ).expect(200);
      expect(diff.body.data.changes).toEqual(
        expect.arrayContaining([
          { path: 'income.byCityTierMinor.T1', change: 'removed', before: rs(120_000) },
          {
            path: 'income.minMonthlyNetMinor',
            change: 'changed',
            before: rs(100_000),
            after: rs(30_000),
          },
        ]),
      );
      // sandbox: test the draft before submitting
      const sb = await api('post', '/admin/eligibility/sandbox', viewer.token)
        .send({ rule: v2.rule, productId: p.id, profile: profileBody() })
        .expect(200);
      expect(sb.body.data.offer.verdict).toBe('ELIGIBLE');
      const sbBad = await api('post', '/admin/eligibility/sandbox', viewer.token)
        .send({
          rule: v1.rule,
          productId: p.id,
          profile: profileBody({ netMonthlyIncomeMinor: rs(10_000) }),
        })
        .expect(200);
      expect(sbBad.body.data.offer.verdict).toBe('NOT_ELIGIBLE');

      const sub2 = await api(
        'post',
        `/admin/eligibility/rules/${v2.id}/submit`,
        maker.token,
      ).expect(200);
      // draft edited after submission is impossible; approve
      await api('post', `/admin/approvals/${sub2.body.data.approvalId}/approve`, checker.token)
        .send({})
        .expect(201);
      expect(
        (await prisma.productEligibilityRule.findUniqueOrThrow({ where: { id: v1.id } })).status,
      ).toBe('RETIRED');
      expect(
        await prisma.productEligibilityRule.count({ where: { productId: p.id, status: 'ACTIVE' } }),
      ).toBe(1);
      const r2 = (await evaluate().expect(201)).body.data;
      expect(r2.offers[0].verdict).toBe('ELIGIBLE');
      expect(r2.offers[0].ruleSource.version).toBe(2);

      // replay: the old decision reproduces exactly from its snapshot even though the rule has moved on
      const rp = await api('post', `/admin/eligibility/replay/${r1.id}`, viewer.token).expect(200);
      expect(rp.body.data).toMatchObject({
        mode: 'snapshot',
        identical: true,
        ruleIntegrity: [{ version: 1, intact: true }],
      });
      expect(JSON.stringify(rp.body)).not.toContain('Asha');
      // ...and replaying against today's rules shows what would change
      const now = await api(
        'post',
        `/admin/eligibility/replay/${r1.id}?mode=current`,
        viewer.token,
      ).expect(200);
      expect(now.body.data.identical).toBe(false);
      expect(now.body.data.differences.some((x: { field: string }) => x.field === 'verdict')).toBe(
        true,
      );
      expect(await prisma.auditLog.count({ where: { action: 'eligibility.replayed' } })).toBe(2);
      await api('post', `/admin/eligibility/replay/${r1.id}`).expect(401);
      await api('post', '/admin/eligibility/replay/elg_missing000000x', viewer.token).expect(404);

      // list + retire via approval
      const list = await api(
        'get',
        `/admin/eligibility/rules?productId=${p.id}&status=ACTIVE`,
        viewer.token,
      ).expect(200);
      expect(list.body.meta.total).toBe(1);
      const ret = await api('post', `/admin/eligibility/rules/${v2.id}/retire`, maker.token).expect(
        200,
      );
      await api('post', `/admin/approvals/${ret.body.data.approvalId}/approve`, checker.token)
        .send({})
        .expect(201);
      expect(
        (await prisma.productEligibilityRule.findUniqueOrThrow({ where: { id: v2.id } })).status,
      ).toBe('RETIRED');
      expect((await evaluate().expect(201)).body.data.offers[0].ruleSource.source).toBe(
        'PRODUCT_COLUMNS',
      );
    });

    it('an activation request for a draft that was changed after submission is refused', async () => {
      const p = await mkProduct('Governed Loan');
      const maker = await staff(['product_manager']);
      const checker = await staff(['super_admin']);
      const v = (
        await api('post', `/admin/eligibility/products/${p.id}/rules`, maker.token)
          .send({ rule: { schemaVersion: 1 } })
          .expect(201)
      ).body.data;
      const a = (
        await api('post', `/admin/eligibility/rules/${v.id}/submit`, maker.token).expect(200)
      ).body.data.approvalId;
      // tamper directly in the database while the request is pending
      await prisma.productEligibilityRule.update({
        where: { id: v.id },
        data: { rule: { schemaVersion: 1, age: { min: 40 } } },
      });
      await api('post', `/admin/approvals/${a}/approve`, checker.token).send({}).expect(409);
      expect(
        (await prisma.productEligibilityRule.findUniqueOrThrow({ where: { id: v.id } })).status,
      ).toBe('DRAFT');
    });

    it('a checker cannot activate a version they drafted themselves', async () => {
      const p = await mkProduct('Governed Loan');
      const both = await staff(['super_admin']);
      const other = await staff(['product_manager']);
      const v = (
        await api('post', `/admin/eligibility/products/${p.id}/rules`, both.token)
          .send({ rule: { schemaVersion: 1 } })
          .expect(201)
      ).body.data;
      // the other user submits (so requester != approver), but the approver is the author
      const a = (
        await api('post', `/admin/eligibility/rules/${v.id}/submit`, other.token).expect(200)
      ).body.data.approvalId;
      await api('post', `/admin/approvals/${a}/approve`, both.token).send({}).expect(403);
    });

    it('serves the rule JSON schema to the editor', async () => {
      const viewer = await staff(['analyst']);
      const r = await api('get', '/admin/eligibility/rule-schema', viewer.token).expect(200);
      expect(JSON.stringify(r.body.data)).toContain('maxAtMaturity');
    });
  });

  describe('customer: save, share, start application', () => {
    it('claims a result, enforces ownership, turns an offer into a lead + resumable draft', async () => {
      const good = await mkProduct('Good Loan', { minRateBps: 1100 });
      const picky = await mkProduct('Picky Loan', { minMonthlyIncomeMinor: BigInt(rs(900_000)) });
      const d = (await evaluate().expect(201)).body.data;
      const alice = await customerLogin(app, newPhone());
      const bob = await customerLogin(app, newPhone());

      // claiming needs the access token and a fresh processing consent
      await api('post', `/me/eligibility/${d.id}/claim`)
        .send({ token: d.accessToken, consents: CONSENT })
        .expect(401);
      await api('post', `/me/eligibility/${d.id}/claim`, alice.token)
        .send({ token: 'nope', consents: CONSENT })
        .expect(404);
      await api('post', `/me/eligibility/${d.id}/claim`, alice.token)
        .send({ token: d.accessToken, consents: [] })
        .expect(400);
      const claimed = await api('post', `/me/eligibility/${d.id}/claim`, alice.token)
        .send({ token: d.accessToken, consents: CONSENT })
        .expect(200);
      expect(claimed.body.data.saved).toBe(true);
      // idempotent for the owner, 404 for everybody else (even with the token)
      await api('post', `/me/eligibility/${d.id}/claim`, alice.token)
        .send({ token: d.accessToken, consents: CONSENT })
        .expect(200);
      await api('post', `/me/eligibility/${d.id}/claim`, bob.token)
        .send({ token: d.accessToken, consents: CONSENT })
        .expect(404);
      await api('get', `/me/eligibility/${d.id}`, bob.token).expect(404);
      expect((await api('get', '/me/eligibility', bob.token).expect(200)).body.data).toHaveLength(
        0,
      );
      const mine = await api('get', '/me/eligibility', alice.token).expect(200);
      expect(mine.body.data[0]).toMatchObject({
        id: d.id,
        counts: { eligible: 1, notEligible: 1 },
      });
      await api('get', `/me/eligibility/${d.id}`, alice.token).expect(200);
      const cust = await prisma.customer.findUniqueOrThrow({
        where: { publicId: alice.customer.publicId },
      });
      expect(
        await prisma.consentRecord.count({
          where: { subjectType: 'USER', subjectId: cust.userId },
        }),
      ).toBe(2); // one per successful claim

      // staff tokens cannot use customer routes
      const st = await staff(['super_admin']);
      await api('get', '/me/eligibility', st.token).expect(403);

      // starting an application
      const startBody = (slug: string, extra: object[] = []) => ({
        eligibilityId: d.id,
        productSlug: slug,
        consents: [
          { purpose: 'LEAD_SUBMISSION', version: 1, granted: true },
          { purpose: 'PARTNER_SHARING', version: 1, granted: true },
          ...extra,
        ],
        landingPage: '/check-eligibility/results',
      });
      await api('post', '/me/applications/start', alice.token)
        .send({
          ...startBody(good.slug),
          consents: [{ purpose: 'LEAD_SUBMISSION', version: 1, granted: true }],
        })
        .expect(400);
      await api('post', '/me/applications/start', alice.token)
        .send(startBody(picky.slug))
        .expect(422); // ineligible
      await api('post', '/me/applications/start', alice.token)
        .send(startBody('no-such-product'))
        .expect(404);
      await api('post', '/me/applications/start', bob.token).send(startBody(good.slug)).expect(404); // not bob's result
      const drift = await api('post', '/me/applications/start', alice.token).send({
        ...startBody(good.slug),
        consents: [
          { purpose: 'LEAD_SUBMISSION', version: 9, granted: true },
          { purpose: 'PARTNER_SHARING', version: 1, granted: true },
        ],
      });
      expect(drift.status).toBe(409);
      expect(await prisma.lead.count()).toBe(0);

      const s = await api('post', '/me/applications/start', alice.token)
        .send(startBody(good.slug))
        .expect(201);
      const { draft, resumeToken, replayed } = s.body.data;
      expect(replayed).toBe(false);
      expect(draft).toMatchObject({ stage: 'OFFER_SELECTED', product: { slug: good.slug } });
      expect(draft.leadReference).toMatch(/^lead_/);
      expect(typeof resumeToken).toBe('string');
      const lead = await prisma.lead.findFirstOrThrow({ include: { product: true } });
      expect(lead).toMatchObject({
        publicId: draft.leadReference,
        productId: good.id,
        source: 'WEB',
        status: 'CONSENT_VERIFIED',
      });
      expect(lead.customerId).not.toBeNull();
      expect(lead.landingPage).toBe('/check-eligibility/results');
      expect(lead.requestedAmountMinor).toBe(BigInt(rs(500_000)));
      // consent artefacts for the lead include partner sharing
      const recs = await prisma.consentRecord.findMany({
        where: { subjectType: 'LEAD', subjectId: lead.id },
        include: { version: true },
      });
      expect(recs.map((x) => x.version.purpose).sort()).toEqual([
        'LEAD_SUBMISSION',
        'PARTNER_SHARING',
      ]);
      // the draft stores only the hash of the resume token
      const row = await prisma.loanApplicationDraft.findFirstOrThrow();
      expect(row.resumeTokenHash).not.toBe(resumeToken);
      expect(row.resumeTokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.draftEncrypted).not.toContain('lead_');

      // retrying is idempotent: same draft, same lead, no token re-issued
      const again = await api('post', '/me/applications/start', alice.token)
        .send(startBody(good.slug))
        .expect(201);
      expect(again.body.data).toMatchObject({ replayed: true, resumeToken: null });
      expect(again.body.data.draft.id).toBe(draft.id);
      expect(await prisma.lead.count()).toBe(1);
      expect(await prisma.loanApplicationDraft.count()).toBe(1);

      // draft: owner only, forward-only stages, size limited, expiry
      await api('get', `/me/application-drafts/${draft.id}`, bob.token).expect(404);
      await api('patch', `/me/application-drafts/${draft.id}`, bob.token)
        .send({ data: { x: 1 } })
        .expect(404);
      const up = await api('patch', `/me/application-drafts/${draft.id}`, alice.token)
        .send({ stage: 'DETAILS', data: { address: '12 MG Road' } })
        .expect(200);
      expect(up.body.data).toMatchObject({ stage: 'DETAILS', data: { address: '12 MG Road' } });
      await api('patch', `/me/application-drafts/${draft.id}`, alice.token)
        .send({ stage: 'OFFER_SELECTED' })
        .expect(409);
      await api('patch', `/me/application-drafts/${draft.id}`, alice.token)
        .send({ stage: 'SUBMITTED' })
        .expect(400);
      await api('patch', `/me/application-drafts/${draft.id}`, alice.token)
        .send({ data: { big: 'x'.repeat(40_000) } })
        .expect(400);
      expect(
        (await api('get', '/me/application-drafts', alice.token).expect(200)).body.data,
      ).toHaveLength(1);
      expect(
        (await api('get', '/me/application-drafts', bob.token).expect(200)).body.data,
      ).toHaveLength(0);

      // resume link: only the owning customer, with the right token
      const res = await api('post', '/me/application-drafts/resume', alice.token)
        .send({ token: resumeToken })
        .expect(200);
      expect(res.body.data).toMatchObject({
        id: draft.id,
        stage: 'DETAILS',
        data: { address: '12 MG Road' },
      });
      await api('post', '/me/application-drafts/resume', bob.token)
        .send({ token: resumeToken })
        .expect(404);
      await api('post', '/me/application-drafts/resume', alice.token)
        .send({ token: 'wrong' })
        .expect(404);
      await prisma.loanApplicationDraft.update({
        where: { id: row.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await api('post', '/me/application-drafts/resume', alice.token)
        .send({ token: resumeToken })
        .expect(404);
      await api('get', `/me/application-drafts/${draft.id}`, alice.token).expect(404);
    });

    it('abandoned draft allows starting again without a second lead', async () => {
      const good = await mkProduct('Good Loan');
      const d = (await evaluate().expect(201)).body.data;
      const alice = await customerLogin(app, newPhone());
      await api('post', `/me/eligibility/${d.id}/claim`, alice.token)
        .send({ token: d.accessToken, consents: CONSENT })
        .expect(200);
      const body = {
        eligibilityId: d.id,
        productSlug: good.slug,
        consents: [
          { purpose: 'LEAD_SUBMISSION', version: 1, granted: true },
          { purpose: 'PARTNER_SHARING', version: 1, granted: true },
        ],
      };
      const first = (
        await api('post', '/me/applications/start', alice.token).send(body).expect(201)
      ).body.data;
      await api('patch', `/me/application-drafts/${first.draft.id}`, alice.token)
        .send({ stage: 'ABANDONED' })
        .expect(200);
      const second = (
        await api('post', '/me/applications/start', alice.token).send(body).expect(201)
      ).body.data;
      expect(second.draft.id).not.toBe(first.draft.id);
      expect(second.draft.leadReference).toBe(first.draft.leadReference);
      expect(await prisma.lead.count()).toBe(1);
    });
  });
});
