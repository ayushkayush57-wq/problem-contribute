import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { validateEnv } from '../../src/config/env';
import {
  CircuitBreaker,
  GenericHttpQuoteAdapter,
} from '../../src/integrations/insurance-quotes/http.adapter';
import {
  normaliseFeatures,
  type CatalogueFacts,
} from '../../src/integrations/insurance-quotes/normalise';
import { priceFor } from '../../src/integrations/insurance-quotes/pricing';
import { QuoteAdapterRegistry } from '../../src/integrations/insurance-quotes/registry';
import {
  parseQuoteInputs,
  deriveBands,
  type QuoteVertical,
} from '../../src/integrations/insurance-quotes/request-schemas';
import {
  SimulatorQuoteAdapter,
  SimulatorVehicleLookup,
} from '../../src/integrations/insurance-quotes/simulator.adapter';
import { simulateQuote } from '../../src/integrations/insurance-quotes/simulator.engine';
import type { InsurerContext } from '../../src/integrations/insurance-quotes/types';

const year = new Date().getUTCFullYear();
const future = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const RAW: Record<QuoteVertical, unknown> = {
  health: {
    members: [
      { relation: 'self', age: 34, gender: 'M', preExisting: [] },
      { relation: 'spouse', age: 32, gender: 'F', preExisting: ['thyroid'] },
    ],
    pincode: '560001',
    sumInsuredMinor: 10_00_000_00,
  },
  term: {
    dob: `${year - 32}-04-10`,
    gender: 'M',
    smoker: false,
    annualIncomeMinor: 24_00_000_00,
    education: 'postgraduate',
    occupation: 'salaried',
    coverMinor: 1_00_00_000_00,
    termYears: 30,
    paymentType: 'regular',
  },
  car: {
    registrationNumber: 'ka 01 ab 1234',
    make: 'Hyundai',
    model: 'Creta',
    variant: 'SX',
    registrationYear: year - 3,
    city: 'Bengaluru',
    previousPolicy: { ncbPercent: 25, expiryDate: future(10), claimLastYear: false },
    addOns: ['zero_dep'],
  },
  two_wheeler: {
    registrationNumber: 'MH12DE1433',
    make: 'Honda',
    model: 'Activa 6G',
    variant: 'DLX',
    registrationYear: year - 2,
    city: 'Pune',
  },
  travel: {
    destinations: ['Schengen'],
    startDate: future(20),
    endDate: future(30),
    travellers: [{ age: 35 }, { age: 8 }],
    tripType: 'single',
    medicalCoverUsd: 100_000,
    activities: ['adventure_sports'],
  },
};

const insurer = (over: Partial<InsurerContext> = {}): InsurerContext => ({
  partnerId: 'p1',
  partnerPublicId: 'prt_aaa',
  displayName: 'Sim Insurer',
  config: {},
  secretRef: null,
  catalogue: [],
  ...over,
});
function inputs(v: QuoteVertical) {
  const r = parseQuoteInputs(v, RAW[v]);
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.value;
}

describe('quote request validation (PRD 8.3)', () => {
  it.each(['health', 'term', 'car', 'two_wheeler', 'travel'] as const)(
    'accepts a valid %s request',
    (v) => {
      expect(parseQuoteInputs(v, RAW[v]).ok).toBe(true);
    },
  );
  it('normalises the registration number and rejects malformed ones', () => {
    const r = parseQuoteInputs('car', RAW.car);
    expect(r.ok && (r.value as { registrationNumber: string }).registrationNumber).toBe(
      'KA01AB1234',
    );
    expect(
      parseQuoteInputs('car', { ...(RAW.car as object), registrationNumber: 'HELLO' }).ok,
    ).toBe(false);
    expect(
      parseQuoteInputs('car', { ...(RAW.car as object), registrationNumber: '22BH1234AA' }).ok,
    ).toBe(true);
  });
  it('rejects unknown keys, bad pincodes, impossible ages and bad dates', () => {
    expect(parseQuoteInputs('health', { ...(RAW.health as object), extra: 1 }).ok).toBe(false);
    expect(parseQuoteInputs('health', { ...(RAW.health as object), pincode: '012345' }).ok).toBe(
      false,
    );
    expect(
      parseQuoteInputs('term', { ...(RAW.term as object), dob: `${year - 70}-01-01` }).ok,
    ).toBe(false);
    expect(parseQuoteInputs('term', { ...(RAW.term as object), dob: '2000-02-31' }).ok).toBe(false);
    expect(parseQuoteInputs('travel', { ...(RAW.travel as object), endDate: future(1) }).ok).toBe(
      false,
    );
    expect(
      parseQuoteInputs('health', {
        ...(RAW.health as object),
        members: [{ relation: 'son', age: 5, gender: 'M' }],
      }).ok,
    ).toBe(false);
  });
  it('derives coarse bands, never raw values', () => {
    const b = deriveBands('health', inputs('health'));
    expect(b).toEqual({ ageBand: '30-39', coverBand: '10-25L', cityTier: 'T1' });
  });
});

describe('simulator rating', () => {
  const run = (v: QuoteVertical, i = insurer()) =>
    simulateQuote({
      vertical: v,
      inputs: inputs(v),
      partnerPublicId: i.partnerPublicId,
      displayName: i.displayName,
      catalogue: i.catalogue,
      now: new Date('2026-06-01T00:00:00Z'),
    });

  it.each(['health', 'term', 'car', 'two_wheeler', 'travel'] as const)(
    '%s: deterministic, positive, GST 18% on the total',
    (v) => {
      const a = run(v);
      const b = run(v);
      expect(JSON.stringify(a, (_k, x) => (typeof x === 'bigint' ? x.toString() : x))).toBe(
        JSON.stringify(b, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)),
      );
      expect(a.status).toBe('QUOTED');
      if (a.status !== 'QUOTED') return;
      const p = a.plans[0]!;
      expect(p.basePremiumMinor > 0n).toBe(true);
      const price = priceFor(p, new Set(p.riders.filter((r) => r.selected).map((r) => r.key)));
      expect(price.gstMinor).toBe((price.subtotalMinor * 1800n + 5000n) / 10000n);
      expect(price.totalMinor).toBe(price.subtotalMinor + price.gstMinor);
    },
  );

  it('premium rises with age, cover and smoking (term)', () => {
    const base = inputs('term') as unknown as Record<string, unknown>;
    const q = (o: Record<string, unknown>) => {
      const r = simulateQuote({
        vertical: 'term',
        inputs: { ...base, ...o } as never,
        partnerPublicId: 'prt_aaa',
        displayName: 'x',
        catalogue: [],
        now: new Date('2026-06-01T00:00:00Z'),
      });
      if (r.status !== 'QUOTED') throw new Error(r.reason);
      return r.plans[0]!.basePremiumMinor;
    };
    expect(q({ smoker: true }) > q({})).toBe(true);
    expect(q({ dob: `${year - 45}-04-10` }) > q({})).toBe(true);
    expect(q({ coverMinor: 2_00_00_000_00 }) > q({})).toBe(true);
    expect(q({ paymentType: 'single' }) > q({ paymentType: 'regular' })).toBe(true);
  });

  it('premium rises with members, cover and declared conditions (health)', () => {
    const base = inputs('health') as unknown as { members: { preExisting: string[] }[] };
    const q = (o: Record<string, unknown>) => {
      const r = simulateQuote({
        vertical: 'health',
        inputs: { ...base, ...o } as never,
        partnerPublicId: 'prt_aaa',
        displayName: 'x',
        catalogue: [],
      });
      if (r.status !== 'QUOTED') throw new Error(r.reason);
      return r.plans[0]!.basePremiumMinor;
    };
    expect(q({ sumInsuredMinor: 25_00_000_00 }) > q({})).toBe(true);
    expect(
      q({
        members: [
          ...base.members,
          { relation: 'father', age: 62, gender: 'M', preExisting: ['diabetes'] },
        ],
      }) > q({}),
    ).toBe(true);
    const cancer = simulateQuote({
      vertical: 'health',
      inputs: {
        ...base,
        members: [{ relation: 'self', age: 40, gender: 'M', preExisting: ['cancer'] }],
      } as never,
      partnerPublicId: 'x',
      displayName: 'x',
      catalogue: [],
    });
    expect(cancer.status).toBe('REFERRED');
  });

  it('applies NCB for a claim-free previous policy and drops it after a claim (car)', () => {
    const base = inputs('car') as unknown as Record<string, unknown>;
    const q = (prev: unknown) => {
      const r = simulateQuote({
        vertical: 'car',
        inputs: { ...base, previousPolicy: prev } as never,
        partnerPublicId: 'prt_aaa',
        displayName: 'x',
        catalogue: [],
        now: new Date('2026-06-01T00:00:00Z'),
      });
      if (r.status !== 'QUOTED') throw new Error(r.reason);
      return r.plans[0]!;
    };
    const exp = future(10);
    const withNcb = q({ ncbPercent: 50, expiryDate: exp, claimLastYear: false });
    const claimed = q({ ncbPercent: 50, expiryDate: exp, claimLastYear: true });
    expect(withNcb.basePremiumMinor < claimed.basePremiumMinor).toBe(true);
    expect(withNcb.discounts.some((d) => d.key === 'ncb')).toBe(true);
    expect(claimed.discounts).toHaveLength(0);
  });

  it('add-ons are priced separately and only requested ones are pre-selected', () => {
    const r = run('car');
    if (r.status !== 'QUOTED') throw new Error('expected quote');
    const p = r.plans[0]!;
    expect(p.riders.filter((x) => x.selected).map((x) => x.key)).toEqual(['zero_dep']);
    const none = priceFor(p, new Set()).totalMinor;
    const all = priceFor(p, new Set(p.riders.map((x) => x.key))).totalMinor;
    expect(all > none).toBe(true);
  });

  it('insurers price differently but each is stable; catalogue plans bound by cover/age', () => {
    const a = run('health', insurer({ partnerPublicId: 'prt_aaa' }));
    const b = run('health', insurer({ partnerPublicId: 'prt_bbb' }));
    if (a.status !== 'QUOTED' || b.status !== 'QUOTED') throw new Error();
    expect(a.plans[0]!.basePremiumMinor).not.toBe(b.plans[0]!.basePremiumMinor);
    const cat = {
      productId: 'x',
      slug: 'small',
      publicId: 'p',
      name: 'Small',
      uin: null,
      policyType: 'HEALTH',
      minCoverMinor: 1_00_000_00n,
      maxCoverMinor: 5_00_000_00n,
      minEntryAge: 18,
      maxEntryAge: 65,
      idvMinMinor: null,
      idvMaxMinor: null,
    };
    expect(run('health', insurer({ catalogue: [cat] })).status).toBe('DECLINED');
  });

  it('declines or refers out-of-appetite risks (term income multiple, age)', () => {
    const t = inputs('term') as unknown as Record<string, unknown>;
    const mk = (o: Record<string, unknown>) =>
      simulateQuote({
        vertical: 'term',
        inputs: { ...t, ...o } as never,
        partnerPublicId: 'x',
        displayName: 'x',
        catalogue: [],
        now: new Date('2026-06-01T00:00:00Z'),
      });
    expect(mk({ coverMinor: 50_00_00_000_00 }).status).toBe('REFERRED');
    expect(mk({ dob: `${year - 60}-01-01`, termYears: 40 }).status).toBe('DECLINED');
  });
});

describe('SimulatorQuoteAdapter / vehicle lookup', () => {
  const ac = () => new AbortController();
  it('fails, declines and hangs on demand and tags itself as a simulator', async () => {
    const a = new SimulatorQuoteAdapter();
    expect(a.isSimulator).toBe(true);
    await expect(
      a.quote('health', inputs('health'), insurer({ config: { simulate: 'fail' } }), {
        signal: ac().signal,
        timeoutMs: 100,
        idempotencyKey: 'k',
      }),
    ).rejects.toThrow(/outage/);
    expect(
      (
        await a.quote('health', inputs('health'), insurer({ config: { simulate: 'decline' } }), {
          signal: ac().signal,
          timeoutMs: 100,
          idempotencyKey: 'k',
        })
      ).status,
    ).toBe('DECLINED');
    const c = ac();
    const hang = a.quote('health', inputs('health'), insurer({ config: { simulate: 'timeout' } }), {
      signal: c.signal,
      timeoutMs: 100,
      idempotencyKey: 'k',
    });
    c.abort();
    await expect(hang).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
  it('lookup is synthetic, deterministic and can miss', async () => {
    const l = new SimulatorVehicleLookup();
    const a = await l.lookup('KA01AB1234', 'car');
    expect(a?.simulated).toBe(true);
    expect(await l.lookup('KA01AB1234', 'car')).toEqual(a);
    expect(await l.lookup('KA01AB0000', 'car')).toBeNull();
  });
});

describe('registry and env guard rails', () => {
  const sim = new SimulatorQuoteAdapter();
  const http = new GenericHttpQuoteAdapter({ resolveSecret: () => undefined });
  it('never resolves a simulator in production, nor a live adapter for a SIMULATOR row', () => {
    expect(
      new QuoteAdapterRegistry([sim, http], true, false).resolve('simulator', 'SIMULATOR').adapter,
    ).toBe(sim);
    expect(
      new QuoteAdapterRegistry([sim, http], true, true).resolve('simulator', 'SIMULATOR').adapter,
    ).toBeNull();
    expect(
      new QuoteAdapterRegistry([sim, http], false, false).resolve('simulator', 'SIMULATOR').adapter,
    ).toBeNull();
    expect(
      new QuoteAdapterRegistry([sim, http], true, false).resolve('http', 'SIMULATOR').adapter,
    ).toBeNull();
    expect(
      new QuoteAdapterRegistry([sim, http], true, false).resolve('simulator', 'LIVE').adapter,
    ).toBeNull();
    expect(
      new QuoteAdapterRegistry([sim, http], true, true).list().find((x) => x.key === 'simulator')
        ?.active,
    ).toBe(false);
  });
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_SECRET: Buffer.from('prod-grade-random-material-0123456789abcdef!!').toString('base64'),
    ENCRYPTION_KEY: Buffer.from('0123456789abcdef0123456789abcdeF').toString('base64'),
    NODE_ENV: 'production',
    PUBLIC_BASE_URL: 'https://www.example.in',
    CORS_ORIGINS: 'https://www.example.in',
    TRUST_PROXY: '1',
    CREDIT_BUREAU_PROVIDER: 'http_generic',
    CREDIT_BUREAU_BASE_URL: 'https://bureau.example.in',
    CREDIT_BUREAU_API_KEY: 'k'.repeat(20),
    KYC_PROVIDER: 'http_generic',
    KYC_BASE_URL: 'https://kyc.example.in',
    KYC_API_KEY: 'k'.repeat(20),
    AA_PROVIDER: 'http_generic',
    AA_BASE_URL: 'https://aa.example.in',
    AA_API_KEY: 'k'.repeat(20),
    ESIGN_PROVIDER: 'http_generic',
    ESIGN_BASE_URL: 'https://esign.example.in',
    ESIGN_API_KEY: 'k'.repeat(20),
    MANDATE_PROVIDER: 'http_generic',
    MANDATE_BASE_URL: 'https://mandate.example.in',
    MANDATE_API_KEY: 'k'.repeat(20),
    OCR_PROVIDER: 'http_generic',
    OCR_BASE_URL: 'https://ocr.example.in',
    OCR_API_KEY: 'k'.repeat(20),
    KYC_WEBHOOK_SECRET: 'w'.repeat(32),
    LLM_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: 'k'.repeat(32),
    SMS_PROVIDER: 'msg91',
    MSG91_AUTH_KEY: 'k'.repeat(24),
    MSG91_OTP_TEMPLATE_ID: 'tmpl0123456789',
  };
  it('validateEnv: simulator quote adapters are refused in production, default to live there', () => {
    expect(() => validateEnv({ ...base, INSURANCE_QUOTE_ADAPTERS: 'simulator' })).toThrow(
      /INSURANCE_QUOTE_ADAPTERS=simulator/,
    );
    expect(validateEnv(base).INSURANCE_QUOTE_ADAPTERS).toBe('live');
    expect(validateEnv({ ...base, NODE_ENV: 'development' }).INSURANCE_QUOTE_ADAPTERS).toBe(
      'simulator',
    );
  });
});

describe('normalisation (catalogue facts -> canonical features)', () => {
  const facts: CatalogueFacts = {
    details: {
      policyType: 'HEALTH',
      uin: 'UIN1',
      claimSettlementRatioBps: 9800,
      csrYear: 2024,
      csrSource: 'IRDAI annual report',
      networkHospitalCount: 9000,
      networkGarageCount: null,
      roomRentLimitText: 'No cap',
      roomRentLimit: null,
      copayPercent: 0,
      waitingPeriodDays: 30,
      preHospDays: 60,
      postHospDays: 90,
      dayCareCount: 500,
      restorationBenefit: true,
      noClaimBonusBps: 5000,
      ncbBps: null,
      ayushCovered: null,
      opdCovered: false,
      maternityCovered: null,
      lifelongRenewal: true,
      freeLookDays: 30,
      zeroDepAvailable: null,
      smokerDifferentiated: null,
      payoutOptions: [],
      tripType: null,
      geography: [],
      claimProcess: null,
      exclusions: ['Cosmetic'],
      brochureUrl: null,
      policyWordingUrl: null,
    },
    riders: [{ key: 'opd', label: 'OPD', optional: true }],
    insurerStats: { year: 2023, csrIndividualBps: 9000, source: 'stats' },
  };
  it('maps supplied fields and marks the rest "not supplied" instead of guessing', () => {
    const f = normaliseFeatures('health', { planName: 'P', insurerName: 'I' }, facts);
    expect(f.csr).toEqual({ bps: 9800, year: 2024, source: 'IRDAI annual report' });
    expect(f.cashless).toBe(true);
    expect(f.networkHospitals).toBe(9000);
    expect(f.opdCovered).toBe(false);
    expect(f.ayushCovered).toBeNull();
    expect(f.notSupplied).toEqual(expect.arrayContaining(['ayushCovered', 'maternityCovered']));
    expect(f.notSupplied).not.toContain('csr');
    expect(f.highlights).toEqual(
      expect.arrayContaining(['No co-payment', '9,000 cashless network hospitals']),
    );
  });
  it('falls back to dated insurer stats for CSR, and to nothing without a catalogue plan', () => {
    const noCsr = {
      ...facts,
      details: { ...facts.details, claimSettlementRatioBps: null, csrYear: null, csrSource: null },
    };
    expect(normaliseFeatures('health', { planName: 'P', insurerName: 'I' }, noCsr).csr).toEqual({
      bps: 9000,
      year: 2023,
      source: 'stats',
    });
    const bare = normaliseFeatures('health', { planName: 'P', insurerName: 'I' }, null);
    expect(bare.csr).toBeNull();
    expect(bare.cashless).toBeNull();
    expect(bare.notSupplied).toContain('csr');
  });
  it('lets the insurer response override the catalogue', () => {
    expect(
      normaliseFeatures('health', { planName: 'P', insurerName: 'I' }, facts, { copayPercent: 10 })
        .copayPercent,
    ).toBe(10);
  });
});

describe('GenericHttpQuoteAdapter', () => {
  let server: Server;
  let hits = 0;
  let mode: 'ok' | '500' | 'hang' | '401' | 'bad' = 'ok';
  let lastAuth: string | undefined;
  let url = '';
  beforeAll(async () => {
    server = createServer((req, res) => {
      hits++;
      lastAuth = req.headers.authorization;
      req.resume();
      if (mode === 'hang') return;
      if (mode === '500') return void res.writeHead(500).end();
      if (mode === '401') return void res.writeHead(401).end();
      res.setHeader('content-type', 'application/json');
      if (mode === 'bad') return void res.end('{"status":"QUOTED","plans":[{"planCode":"x"}]}');
      res.end(
        JSON.stringify({
          status: 'QUOTED',
          plans: [
            {
              planCode: 'p1',
              planName: 'Plan 1',
              sumInsuredMinor: '100000000',
              basePremiumMinor: '1500000',
              gstBps: 1800,
              riders: [{ key: 'opd', label: 'OPD', premiumMinor: '100000', selected: false }],
            },
          ],
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/quote`;
  });
  afterAll(() => new Promise((r) => server.close(r)));
  beforeEach(() => {
    hits = 0;
    mode = 'ok';
  });
  const mk = () =>
    new GenericHttpQuoteAdapter({
      allowInsecure: true,
      resolveSecret: (r) => (r === 'ref1' ? 's3cret' : undefined),
      sleep: async () => undefined,
    });
  const call = (
    a: GenericHttpQuoteAdapter,
    config: Record<string, unknown> = {},
    secretRef: string | null = 'ref1',
    signal = new AbortController().signal,
  ) =>
    a.quote(
      'health',
      inputs('health'),
      insurer({ config: { endpoint: url, ...config }, secretRef }),
      { signal, timeoutMs: 500, idempotencyKey: 'idem' },
    );

  it('maps the canonical wire format and sends the credential from secretRef', async () => {
    const r = await call(mk());
    expect(r.status).toBe('QUOTED');
    if (r.status === 'QUOTED') expect(r.plans[0]!.basePremiumMinor).toBe(1500000n);
    expect(lastAuth).toBe('Bearer s3cret');
  });
  it('fails closed without a credential and refuses non-https public endpoints by default', async () => {
    await expect(call(mk(), {}, 'missing')).rejects.toMatchObject({ code: 'AUTH' });
    const strict = new GenericHttpQuoteAdapter({ resolveSecret: () => 'x' });
    await expect(call(strict)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
  it('retries idempotent reads on 5xx only, then opens the circuit', async () => {
    mode = '500';
    const a = mk();
    await expect(
      call(a, { retries: 1, breakerThreshold: 3, breakerOpenMs: 60_000 }),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(hits).toBe(2);
    await expect(
      call(a, { retries: 1, breakerThreshold: 3, breakerOpenMs: 60_000 }),
    ).rejects.toBeDefined();
    const before = hits;
    await expect(call(a, { breakerThreshold: 3, breakerOpenMs: 60_000 })).rejects.toMatchObject({
      code: 'CIRCUIT_OPEN',
    });
    expect(hits).toBe(before);
  });
  it('does not retry auth failures or malformed responses', async () => {
    mode = '401';
    await expect(call(mk(), { retries: 2 })).rejects.toMatchObject({ code: 'AUTH' });
    expect(hits).toBe(1);
    hits = 0;
    mode = 'bad';
    await expect(call(mk(), { retries: 2 })).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    expect(hits).toBe(1);
  });
  it('honours the abort signal', async () => {
    mode = 'hang';
    const c = new AbortController();
    const p = call(mk(), {}, 'ref1', c.signal);
    setTimeout(() => c.abort(), 50);
    await expect(p).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});

describe('CircuitBreaker', () => {
  it('opens after the threshold, probes after the window, closes on success', () => {
    let t = 0;
    const b = new CircuitBreaker(2, 1000, () => t);
    b.failure();
    expect(b.allow()).toBe(true);
    b.failure();
    expect(b.allow()).toBe(false);
    t = 1500;
    expect(b.allow()).toBe(true);
    expect(b.allow()).toBe(false);
    b.success();
    expect(b.state).toBe('closed');
  });
});
