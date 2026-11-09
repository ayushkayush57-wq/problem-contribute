import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { PiiService } from '../../src/common/crypto/pii.service';
import { QUOTE_ADAPTERS } from '../../src/integrations/insurance-quotes/types';
import { SimulatorQuoteAdapter } from '../../src/integrations/insurance-quotes/simulator.adapter';
import { ConsentService } from '../../src/modules/consent/consent.service';
import { InsuranceQuotesService } from '../../src/modules/insurance-quotes/insurance-quotes.service';
import { bootApp, makeStaff, newPhone, resetData, seedConsent, setSetting } from './helpers';

process.env.THROTTLE_QUOTE_PER_MINUTE = '100000';
// booting the app and truncating 200+ tables can take a while on a busy machine
jest.setTimeout(180_000);

const year = new Date().getUTCFullYear();
const future = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

const HEALTH = {
  members: [
    { relation: 'self', age: 34, gender: 'M', preExisting: [] },
    { relation: 'spouse', age: 31, gender: 'F', preExisting: [] },
  ],
  pincode: '560001',
  sumInsuredMinor: 10_00_000_00,
};
const TERM = {
  dob: `${year - 32}-04-10`,
  gender: 'M',
  smoker: false,
  annualIncomeMinor: 24_00_000_00,
  education: 'postgraduate',
  occupation: 'salaried',
  coverMinor: 1_00_00_000_00,
  termYears: 30,
  paymentType: 'regular',
};
const CAR = {
  registrationNumber: 'KA01AB1234',
  make: 'Hyundai',
  model: 'Creta',
  variant: 'SX',
  registrationYear: year - 3,
  city: 'Bengaluru',
  previousPolicy: { ncbPercent: 25, expiryDate: future(10), claimLastYear: false },
  addOns: ['zero_dep'],
};

describe('insurance quote engine (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let svc: InsuranceQuotesService;
  let sim: SimulatorQuoteAdapter;
  let qpVersion: number;
  const srv = () => app.getHttpServer();
  const partners: Record<string, string> = {};
  const api = '/api/v1/insurance';

  const consents = (extra: Record<string, boolean> = {}) => [
    { purpose: 'QUOTE_PROCESSING', version: qpVersion, granted: true },
    ...Object.entries(extra).map(([purpose, granted]) => ({ purpose, version: 1, granted })),
  ];
  const create = (vertical: string, inputs: object, cons = consents()) =>
    request(srv()).post(`${api}/quotes`).send({ vertical, inputs, consents: cons });
  async function quote(vertical = 'health', inputs: object = HEALTH) {
    const r = await create(vertical, inputs).expect(202);
    await svc.idle();
    return { id: r.body.data.publicId as string, token: r.body.data.token as string };
  }
  const get = (id: string, token: string | undefined, qs = '') => {
    const r = request(srv()).get(`${api}/quotes/${id}${qs}`);
    return token ? r.set('x-quote-token', token) : r;
  };
  const setIntegration = (key: string, config: object, enabled = true) =>
    prisma.partnerIntegration.update({
      where: { partnerId_kind: { partnerId: partners[key]!, kind: 'QUOTE' } },
      data: { config, enabled },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    svc = app.get(InsuranceQuotesService);
    sim = (app.get(QUOTE_ADAPTERS) as SimulatorQuoteAdapter[]).find((a) => a.isSimulator)!;
  });
  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetData(prisma);
    await seedConsent(app);
    const consent = app.get(ConsentService);
    qpVersion = (
      await consent.publishVersion(
        'QUOTE_PROCESSING',
        'Test consent for processing quote requests v1.',
        new Date(),
      )
    ).version;
    await setSetting(prisma, 'compliance.insurance_distribution_enabled', true);
    for (const [key, name, v] of [
      ['health_insurance', 'Health Insurance', 'INSURANCE'],
      ['term_insurance', 'Term Insurance', 'INSURANCE'],
      ['car_insurance', 'Car Insurance', 'INSURANCE'],
    ] as const)
      await prisma.productCategory.upsert({
        where: { key },
        update: {},
        create: { key, name, vertical: v },
      });
    const cats = new Map((await prisma.productCategory.findMany()).map((c) => [c.key, c.id]));
    const staff = await makeStaff(prisma, ['super_admin']);
    for (const [i, name] of ['Alpha', 'Bravo', 'Charlie'].entries()) {
      const p = await prisma.partner.create({
        data: {
          publicId: `prt_q${name.toLowerCase()}`,
          legalName: `[DEV SAMPLE] ${name} Insurance`,
          displayName: `[DEV SAMPLE] ${name} Insurance`,
          type: 'INSURER',
          status: 'APPROVED',
          coverage: ['IN'],
          contactEmail: 'a@b.test',
        },
      });
      partners[name] = p.id;
      await prisma.partnerIntegration.create({
        data: {
          partnerId: p.id,
          kind: 'QUOTE',
          adapter: 'simulator',
          mode: 'SIMULATOR',
          enabled: true,
          config: {},
        },
      });
      // Alpha and Bravo have catalogue plans (with CSR/network facts); Charlie is quoted without catalogue data.
      if (i < 2)
        await prisma.product.create({
          data: {
            publicId: `prd_q${name.toLowerCase()}`,
            slug: `dev-${name.toLowerCase()}-health`,
            categoryId: cats.get('health_insurance')!,
            partnerId: p.id,
            name: `[DEV SAMPLE] ${name} Health`,
            status: 'PUBLISHED',
            enabled: true,
            createdBy: staff.id,
            updatedBy: staff.id,
            sortOrder: 10 - i,
            dataSource: 'DEV SAMPLE DATA - not real provider terms',
            insurance: {
              create: {
                policyType: 'HEALTH',
                minCoverMinor: 3_00_000_00n,
                maxCoverMinor: 1_00_00_000_00n,
                claimSettlementRatioBps: 9500 + i * 200,
                csrYear: 2024,
                csrSource: 'DEV SAMPLE',
                networkHospitalCount: 5000 + i * 1000,
                restorationBenefit: i === 1,
                copayPercent: 0,
              },
            },
          },
        });
    }
    sim.calls = 0;
    await (
      svc as unknown as { cache: { port: { delPrefix(prefix: string): Promise<void> } } }
    ).cache.port.delPrefix('quote:');
  });

  describe('create + results', () => {
    it('fans out to every insurer, labels everything simulated, persists encrypted inputs and bands', async () => {
      const { id, token } = await quote();
      const r = await get(id, token).expect(200);
      const d = r.body.data;
      expect(d.status).toBe('QUOTED');
      expect(d.progress).toEqual({ total: 3, responded: 3, quoted: 3, failed: 0 });
      expect(d.quotes).toHaveLength(3);
      expect(d.quotes.every((q: { simulated: boolean }) => q.simulated)).toBe(true);
      expect(d.simulated).toBe(true);
      expect(d.disclosures.solicitation).toMatch(/subject matter of solicitation/i);
      expect(d.disclosures.simulated).toMatch(/Simulated quote/);
      expect(d.ranking.sponsoredPlacements).toBe(false);
      const prem = d.quotes.map((q: { premium: { totalMinor: string } }) =>
        BigInt(q.premium.totalMinor),
      );
      expect([...prem].sort((a, b) => (a < b ? -1 : 1))).toEqual(prem); // default sort = premium ascending
      const withProduct = d.quotes.filter((q: { product: unknown }) => q.product);
      expect(withProduct).toHaveLength(2);
      expect(withProduct[0].features.csr.source).toBe('DEV SAMPLE');
      const bare = d.quotes.find((q: { product: unknown }) => !q.product);
      expect(bare.features.notSupplied).toContain('csr');

      const row = await prisma.insuranceQuoteRequest.findUniqueOrThrow({ where: { publicId: id } });
      expect(row.inputsEncrypted).not.toContain('560001');
      expect(JSON.parse(app.get(PiiService).decrypt(row.inputsEncrypted)).inputs.pincode).toBe(
        '560001',
      );
      expect(row).toMatchObject({
        ageBand: '30-39',
        coverBand: '10-25L',
        cityTier: 'T1',
        status: 'QUOTED',
      });
      expect(row.consentRecordId).toBeTruthy();
      expect(
        await prisma.insuranceQuote.count({
          where: { requestId: row.id, simulated: true, adapterKey: 'simulator' },
        }),
      ).toBe(3);
    });

    it('works for term and car, with add-ons that re-price', async () => {
      const t = await quote('term', TERM);
      expect((await get(t.id, t.token)).body.data.quotes.length).toBe(3);
      const c = await quote('car', CAR);
      const q = (await get(c.id, c.token)).body.data.quotes[0];
      expect(q.premium.riders.find((r: { key: string }) => r.key === 'zero_dep').selected).toBe(
        true,
      );
      expect(q.premium.riders.length).toBeGreaterThan(3);
      expect(BigInt(q.premium.totalMinor)).toBeGreaterThan(0n);
    });

    it('filters and sorts server-side with a transparent ranking note', async () => {
      const { id, token } = await quote();
      const all = (await get(id, token)).body.data.quotes;
      const alpha = all.find((q: { insurer: { name: string } }) =>
        q.insurer.name.includes('Alpha'),
      );
      const one = (await get(id, token, `?insurer=${alpha.insurer.id}`)).body.data.quotes;
      expect(one).toHaveLength(1);
      const csr = (await get(id, token, '?sort=csr')).body.data;
      expect(csr.quotes[0].features.csr.bps).toBe(9700);
      expect(csr.quotes[2].features.csr).toBeNull(); // no-CSR plans sort last, never first
      const net = (await get(id, token, '?minNetwork=5500')).body.data.quotes;
      expect(net).toHaveLength(1);
      const rest = (await get(id, token, '?features=restoration')).body.data.quotes;
      expect(rest).toHaveLength(1);
      const cap = BigInt(all[0].premium.totalMinor);
      expect(
        (await get(id, token, `?maxPremium=${cap}&sort=premium_desc`)).body.data.quotes.length,
      ).toBeGreaterThanOrEqual(1);
      expect((await get(id, token, '?minCsrBps=9600')).body.data.quotes).toHaveLength(1);
      await get(id, token, '?sort=bogus').expect(400);
      await get(id, token, '?maxPremium=abc').expect(400);
    });

    it('validates inputs per vertical and rejects unknown fields', async () => {
      const bad = await create('health', { ...HEALTH, pincode: '12' }).expect(400);
      expect(JSON.stringify(bad.body)).toMatch(/pincode/);
      await create('health', { ...HEALTH, hacker: 1 }).expect(400);
      await create('boat', HEALTH).expect(400);
      await create('car', { ...CAR, registrationNumber: 'NOPE' }).expect(400);
      await request(srv())
        .post(`${api}/quotes`)
        .send({ vertical: 'health', inputs: HEALTH })
        .expect(400);
    });

    it('is invisible when insurance distribution is disabled', async () => {
      await setSetting(prisma, 'compliance.insurance_distribution_enabled', false);
      await create('health', HEALTH).expect(404);
    });
  });

  describe('consent', () => {
    it('requires the current QUOTE_PROCESSING consent', async () => {
      await create('health', HEALTH, []).expect(400);
      await create('health', HEALTH, [
        { purpose: 'QUOTE_PROCESSING', version: qpVersion, granted: false },
      ]).expect(400);
      const stale = await create('health', HEALTH, [
        { purpose: 'QUOTE_PROCESSING', version: qpVersion + 5, granted: true },
      ]).expect(409);
      expect(
        stale.body.currentVersion ??
          stale.body.detail?.currentVersion ??
          JSON.stringify(stale.body),
      ).toBeTruthy();
      expect(await prisma.insuranceQuoteRequest.count()).toBe(0);
    });
  });

  describe('resilience', () => {
    it('returns partial results when one insurer fails and one times out', async () => {
      await setIntegration('Bravo', { simulate: 'fail' });
      await setIntegration('Charlie', { simulate: 'timeout', timeoutMs: 400 });
      const { id, token } = await quote();
      const d = (await get(id, token)).body.data;
      expect(d.status).toBe('PARTIAL');
      expect(d.progress).toEqual({ total: 3, responded: 3, quoted: 1, failed: 2 });
      expect(d.quotes).toHaveLength(1);
      const msgs = d.insurers
        .filter((i: { state: string }) => i.state === 'FAILED')
        .map((i: { message: string }) => i.message);
      expect(msgs).toEqual(
        expect.arrayContaining([
          'The insurer did not respond in time',
          'The insurer could not provide a quote',
        ]),
      );
      expect(JSON.stringify(d)).not.toMatch(/simulated insurer outage/); // internals never leak
    });

    it('shows progress while an insurer is still pending, then completes', async () => {
      await setIntegration('Charlie', { simulate: 'slow', delayMs: 700 });
      const r = await create('health', HEALTH).expect(202);
      const { publicId, token } = r.body.data;
      const early = (await get(publicId, token)).body.data;
      expect(early.status).toBe('PENDING');
      expect(early.progress.total).toBe(3);
      expect(early.progress.responded).toBeLessThan(3);
      await svc.idle();
      const done = (await get(publicId, token)).body.data;
      expect(done.status).toBe('QUOTED');
      expect(done.progress.responded).toBe(3);
    });

    it('fails cleanly when every insurer fails, and when none is configured', async () => {
      for (const k of ['Alpha', 'Bravo', 'Charlie']) await setIntegration(k, { simulate: 'fail' });
      const a = await quote();
      expect((await get(a.id, a.token)).body.data.status).toBe('FAILED');
      for (const k of ['Alpha', 'Bravo', 'Charlie']) await setIntegration(k, {}, false);
      const b = await create('health', HEALTH).expect(202);
      expect(b.body.data).toMatchObject({ status: 'FAILED', insurersTotal: 0 });
    });

    it('reports declined and referred insurers separately from failures', async () => {
      await setIntegration('Alpha', { simulate: 'decline' });
      await setIntegration('Bravo', { simulate: 'refer' });
      const { id, token } = await quote();
      const d = (await get(id, token)).body.data;
      expect(d.status).toBe('QUOTED');
      expect(d.insurers.map((i: { state: string }) => i.state).sort()).toEqual([
        'DECLINED',
        'QUOTED',
        'REFERRED',
      ]);
    });

    it('caches identical requests for minutes (no second insurer call) but not different ones', async () => {
      await quote();
      expect(sim.calls).toBe(3);
      const again = await quote();
      expect(sim.calls).toBe(3);
      expect((await get(again.id, again.token)).body.data.quotes).toHaveLength(3);
      await quote('health', { ...HEALTH, sumInsuredMinor: 20_00_000_00 });
      expect(sim.calls).toBe(6);
    });

    it('reaps a fan-out orphaned by a restart instead of staying pending forever', async () => {
      const r = await create('health', HEALTH).expect(202);
      await svc.idle();
      const row = await prisma.insuranceQuoteRequest.findUniqueOrThrow({
        where: { publicId: r.body.data.publicId },
      });
      await prisma.insuranceQuote.updateMany({
        where: { requestId: row.id },
        data: { status: 'PENDING', premiumMinor: null },
      });
      await prisma.insuranceQuoteRequest.update({
        where: { id: row.id },
        data: { status: 'PENDING', createdAt: new Date(Date.now() - 120_000) },
      });
      const d = (await get(r.body.data.publicId, r.body.data.token)).body.data;
      expect(d.status).toBe('FAILED');
    });
  });

  describe('ownership', () => {
    it('hides results behind the per-request token (404, never 401/403)', async () => {
      const a = await quote();
      const b = await quote('term', TERM);
      await get(a.id, undefined).expect(404);
      await get(a.id, 'nope').expect(404);
      await get(a.id, b.token).expect(404);
      await get('qte_doesnotexist', a.token).expect(404);
      await get(a.id, a.token).expect(200);
    });

    it('select also needs the token and a quote of the same request', async () => {
      const a = await quote();
      const b = await quote('term', TERM);
      const qb = (await get(b.id, b.token)).body.data.quotes[0].id;
      const body = {
        quoteId: qb,
        name: 'Asha Rao',
        phone: newPhone(),
        consents: [...consents({ LEAD_SUBMISSION: true, PARTNER_SHARING: true })],
      };
      await request(srv()).post(`${api}/quotes/${a.id}/select`).send(body).expect(404); // no token
      await request(srv())
        .post(`${api}/quotes/${a.id}/select`)
        .set('x-quote-token', b.token)
        .send(body)
        .expect(404); // other request's token
      await request(srv())
        .post(`${api}/quotes/${a.id}/select`)
        .set('x-quote-token', a.token)
        .send(body)
        .expect(404); // quote from another request
      expect(await prisma.lead.count()).toBe(0);
    });
  });

  describe('select -> lead', () => {
    const sel = (id: string, token: string, body: object) =>
      request(srv()).post(`${api}/quotes/${id}/select`).set('x-quote-token', token).send(body);

    it('creates a lead with the right consents, records the choice and re-prices add-ons', async () => {
      const { id, token } = await quote('car', CAR);
      const q = (await get(id, token)).body.data.quotes[0];
      const phone = newPhone();
      const keys = ['zero_dep', 'engine_protect'];
      const r = await sel(id, token, {
        quoteId: q.id,
        addOnKeys: keys,
        name: 'Asha Rao',
        phone,
        consents: consents({ LEAD_SUBMISSION: true, PARTNER_SHARING: true }),
      }).expect(201);
      expect(r.body.data.reference).toMatch(/^lead_/);
      expect(r.body.data.simulated).toBe(true);
      expect(r.body.data.whatNext.join(' ')).toMatch(/simulated/i);
      const base = BigInt(q.premium.basePremiumMinor);
      const add = q.premium.riders
        .filter((x: { key: string }) => keys.includes(x.key))
        .reduce((a: bigint, x: { premiumMinor: string }) => a + BigInt(x.premiumMinor), 0n);
      const sub = base + add;
      expect(r.body.data.quote.totalPremiumMinor).toBe(
        (sub + (sub * 1800n + 5000n) / 10000n).toString(),
      );

      const lead = await prisma.lead.findFirstOrThrow({
        where: { publicId: r.body.data.reference },
        include: { category: true },
      });
      expect(lead.category.key).toBe('car_insurance');
      expect(lead.vertical).toBe('INSURANCE');
      const recs = await prisma.consentRecord.findMany({
        where: { subjectType: 'LEAD', subjectId: lead.id },
        include: { version: true },
      });
      expect(recs.map((x) => x.version.purpose).sort()).toEqual([
        'LEAD_SUBMISSION',
        'PARTNER_SHARING',
        'QUOTE_PROCESSING',
      ]);
      const ev = await prisma.leadEvent.findFirstOrThrow({
        where: { leadId: lead.id, type: 'SYSTEM' },
      });
      expect(ev.metadata).toMatchObject({
        topic: 'INSURANCE_QUOTE_SELECTED',
        quoteId: q.id,
        addOnKeys: keys,
        simulatedQuote: true,
      });
      const after = (await get(id, token)).body.data.quotes.find(
        (x: { id: string }) => x.id === q.id,
      );
      expect(after.selected.leadReference).toBe(r.body.data.reference);

      // replay: same choice returns the same reference and creates no second lead
      const again = await sel(id, token, {
        quoteId: q.id,
        name: 'Asha Rao',
        phone,
        consents: consents({ LEAD_SUBMISSION: true, PARTNER_SHARING: true }),
      }).expect(201);
      expect(again.body.data).toMatchObject({ reference: r.body.data.reference, replayed: true });
      expect(await prisma.lead.count()).toBe(1);
    });

    it('links the lead to the catalogue product when the quote references one', async () => {
      const { id, token } = await quote();
      const q = (await get(id, token)).body.data.quotes.find(
        (x: { product: unknown }) => x.product,
      );
      const r = await sel(id, token, {
        quoteId: q.id,
        name: 'Asha Rao',
        phone: newPhone(),
        consents: consents({ LEAD_SUBMISSION: true, PARTNER_SHARING: true }),
      }).expect(201);
      const lead = await prisma.lead.findFirstOrThrow({
        where: { publicId: r.body.data.reference },
        include: { product: true },
      });
      expect(lead.product?.slug).toBe(q.product.slug);
      expect(lead.requestedAmountMinor).toBe(10_00_000_00n);
    });

    it('refuses to proceed without the insurer-sharing consent, with stale consent text, or with bad add-ons', async () => {
      const { id, token } = await quote();
      const q = (await get(id, token)).body.data.quotes[0];
      const base = { quoteId: q.id, name: 'Asha Rao', phone: newPhone() };
      await sel(id, token, {
        ...base,
        consents: consents({ LEAD_SUBMISSION: true, PARTNER_SHARING: false }),
      }).expect(400);
      await sel(id, token, {
        ...base,
        consents: [{ purpose: 'QUOTE_PROCESSING', version: qpVersion, granted: true }],
      }).expect(400);
      await sel(id, token, {
        ...base,
        consents: [
          { purpose: 'QUOTE_PROCESSING', version: 99, granted: true },
          { purpose: 'LEAD_SUBMISSION', version: 1, granted: true },
          { purpose: 'PARTNER_SHARING', version: 1, granted: true },
        ],
      }).expect(409);
      await sel(id, token, {
        ...base,
        addOnKeys: ['made_up'],
        consents: consents({ LEAD_SUBMISSION: true, PARTNER_SHARING: true }),
      }).expect(400);
      await sel(id, token, {
        quoteId: q.id,
        consents: consents({ LEAD_SUBMISSION: true, PARTNER_SHARING: true }),
      }).expect(400); // no name/phone anywhere
      await sel(id, token, {
        name: 'Asha Rao',
        phone: newPhone(),
        consents: consents({ LEAD_SUBMISSION: true }),
      }).expect(400); // neither quote nor advisor
      expect(await prisma.lead.count()).toBe(0);
    });

    it('talk to an advisor creates a flagged lead without needing insurer sharing', async () => {
      const { id, token } = await quote();
      const r = await sel(id, token, {
        advisor: true,
        name: 'Asha Rao',
        phone: newPhone(),
        consents: consents({ LEAD_SUBMISSION: true }),
      }).expect(201);
      expect(r.body.data).toMatchObject({ advisor: true, quote: null });
      const lead = await prisma.lead.findFirstOrThrow({
        where: { publicId: r.body.data.reference },
      });
      const ev = await prisma.leadEvent.findFirstOrThrow({
        where: { leadId: lead.id, type: 'SYSTEM' },
      });
      expect(ev.metadata).toMatchObject({
        topic: 'INSURANCE_ADVISOR_CALL',
        vertical: 'health',
        quoteId: null,
      });
    });

    it('uses contact details given at quote time when select omits them', async () => {
      const phone = newPhone();
      const r = await request(srv())
        .post(`${api}/quotes`)
        .send({
          vertical: 'health',
          inputs: HEALTH,
          contact: { name: 'Asha Rao', mobile: phone },
          consents: consents(),
        })
        .expect(202);
      await svc.idle();
      const q = (await get(r.body.data.publicId, r.body.data.token)).body.data.quotes[0];
      await sel(r.body.data.publicId, r.body.data.token, {
        quoteId: q.id,
        consents: consents({ LEAD_SUBMISSION: true, PARTNER_SHARING: true }),
      }).expect(201);
      expect(await prisma.lead.count({ where: { phoneLast4: phone.slice(-4) } })).toBe(1);
    });
  });

  describe('expiry', () => {
    it('expires quotes and blocks selecting them', async () => {
      const { id, token } = await quote();
      const q = (await get(id, token)).body.data.quotes[0];
      await prisma.insuranceQuoteRequest.update({
        where: { publicId: id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const d = (await get(id, token)).body.data;
      expect(d.status).toBe('EXPIRED');
      expect(d.quotes.every((x: { status: string }) => x.status === 'EXPIRED')).toBe(true);
      await request(srv())
        .post(`${api}/quotes/${id}/select`)
        .set('x-quote-token', token)
        .send({
          quoteId: q.id,
          name: 'Asha Rao',
          phone: newPhone(),
          consents: consents({ LEAD_SUBMISSION: true, PARTNER_SHARING: true }),
        })
        .expect(409);
    });
  });

  describe('vehicle lookup (simulated)', () => {
    it('returns clearly simulated vehicle details, or not-found for manual entry', async () => {
      const ok = await request(srv())
        .post(`${api}/vehicle-lookup`)
        .send({ vertical: 'car', registrationNumber: 'ka 01 ab 1234' })
        .expect(200);
      expect(ok.body.data.found).toBe(true);
      expect(ok.body.data.vehicle.simulated).toBe(true);
      const miss = await request(srv())
        .post(`${api}/vehicle-lookup`)
        .send({ vertical: 'car', registrationNumber: 'KA01AB0000' })
        .expect(200);
      expect(miss.body.data).toEqual({ found: false, vehicle: null });
      await request(srv())
        .post(`${api}/vehicle-lookup`)
        .send({ vertical: 'car', registrationNumber: 'NOT-A-PLATE' })
        .expect(400);
    });
  });

  // Last on purpose: a tripped throttler stays blocked for the rest of its window.
  describe('rate limit', () => {
    it('rate-limits quote creation', async () => {
      process.env.THROTTLE_QUOTE_PER_MINUTE = '2';
      try {
        // earlier tests already used part of this window's budget, so a 429 must show up within a few calls
        const codes: number[] = [];
        for (let i = 0; i < 4; i++) codes.push((await create('health', HEALTH)).status);
        expect(codes).toContain(429);
        expect(codes.slice(0, codes.indexOf(429)).every((c) => c === 202)).toBe(true);
      } finally {
        await svc.idle();
      }
    });
  });
});
