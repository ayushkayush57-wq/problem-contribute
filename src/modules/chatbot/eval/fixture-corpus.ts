import { GLOSSARY_SEED } from '../../glossary/glossary.seed';
import {
  ChunkDraft,
  contentChunks,
  faqRowChunk,
  glossaryChunk,
  lenderChunk,
  POLICY_CHUNKS,
  productChunks,
  ProductSource,
} from '../chunk-builders';
import { Bm25Index, Hit, IndexedChunk } from '../retrieval';
import { Retriever, ToolBox } from '../answer-engine';
import { ChatTools } from '../tools';
import { CatalogSnapshot, toCatProduct } from '../catalog-answers';
import { CatalogQueries } from '../../products/catalog.public';

/**
 * Offline evaluation corpus. Mirrors the shape of the dev seed catalogue (every name carries [DEV SAMPLE] and every
 * figure is a placeholder, NOT a real provider's terms) so the gold set can run with no database. The real glossary seed
 * and the real static policy chunks are used as they are.
 */
const AS_OF = new Date('2026-10-20T00:00:00Z');
const SRC = 'DEV SAMPLE DATA - not real provider terms';

const none = {
  summary: null,
  description: null,
  benefits: [] as string[],
  faqs: [] as unknown[],
  disclaimers: [] as string[],
  documentsRequired: [] as string[],
  loanFees: [] as ProductSource['loanFees'],
  rateSlabs: [] as ProductSource['rateSlabs'],
  riders: [] as ProductSource['riders'],
  loan: null as ProductSource['loan'],
  insurance: null as ProductSource['insurance'],
  dataSource: SRC,
  lastVerifiedAt: AS_OF,
};

const loanBase: NonNullable<ProductSource['loan']> = {
  loanType: 'PERSONAL',
  minAmountMinor: null,
  maxAmountMinor: null,
  minRateBps: null,
  maxRateBps: null,
  aprBps: null,
  minTenureMonths: null,
  maxTenureMonths: null,
  processingFeeBpsMin: null,
  processingFeeBpsMax: null,
  otherCharges: null,
  minAge: null,
  maxAge: null,
  employmentTypes: [],
  minMonthlyIncomeMinor: null,
  supportedCities: [],
  prepaymentTerms: null,
  foreclosureTerms: null,
  eligibilityNotes: null,
  minCreditScore: null,
  minWorkExperienceMonths: null,
  minBusinessVintageMonths: null,
  maxLtvBps: null,
  topUpAvailable: null,
  balanceTransferEligible: null,
};
const insBase: NonNullable<ProductSource['insurance']> = {
  policyType: 'HEALTH',
  minCoverMinor: null,
  maxCoverMinor: null,
  minEntryAge: null,
  maxEntryAge: null,
  minTermYears: null,
  maxTermYears: null,
  waitingPeriodDays: null,
  copayPercent: null,
  roomRentLimit: null,
  exclusions: [],
  claimProcess: null,
  renewalTerms: null,
  claimSettlementRatioBps: null,
  csrYear: null,
  csrSource: null,
  premiumFromMinor: null,
  premiumSource: null,
  premiumAsOf: null,
  premiumNote: null,
  freeLookDays: null,
  networkHospitalCount: null,
  restorationBenefit: null,
  lifelongRenewal: null,
};

export const FIXTURE_PRODUCTS: (ProductSource & { slug: string })[] = [
  {
    ...none,
    slug: 'dev-sample-salaried-flex-personal-loan',
    name: '[DEV SAMPLE] Salaried Flex Personal Loan',
    summary: 'An unsecured personal loan for salaried borrowers.',
    category: { name: 'Personal Loan', vertical: 'LOAN' },
    partner: { displayName: '[DEV SAMPLE] Sample Bank Alpha' },
    documentsRequired: [
      'Identity proof',
      'Address proof',
      'Last 3 salary slips',
      'Last 6 months bank statement',
    ],
    loanFees: [
      {
        label: 'Late payment fee',
        flatMinor: 50000n,
        percentBps: null,
        minMinor: null,
        maxMinor: null,
        gstApplicable: true,
        appliesWhen: 'per missed EMI',
        platformFee: false,
      },
    ],
    loan: {
      ...loanBase,
      minAmountMinor: 5_000_000n,
      maxAmountMinor: 400_000_000n,
      minRateBps: 1050,
      maxRateBps: 2400,
      minTenureMonths: 12,
      maxTenureMonths: 84,
      processingFeeBpsMin: 150,
      processingFeeBpsMax: 150,
      minAge: 21,
      maxAge: 60,
      employmentTypes: ['SALARIED'],
      minMonthlyIncomeMinor: 2_500_000n,
      minCreditScore: 700,
      supportedCities: ['Mumbai', 'Delhi', 'Bengaluru', 'Pune'],
      prepaymentTerms: 'No prepayment charge after 6 EMIs; 2% of the amount prepaid before that',
      foreclosureTerms: 'Foreclosure allowed after 6 EMIs',
    },
  },
  {
    ...none,
    slug: 'dev-sample-home-shelter-loan',
    name: '[DEV SAMPLE] Home Shelter Loan',
    summary: 'A home loan for buying or building a house.',
    category: { name: 'Home Loan', vertical: 'LOAN' },
    partner: { displayName: '[DEV SAMPLE] Sample Housing Finance' },
    documentsRequired: ['Identity proof', 'Property papers', 'Income proof'],
    loan: {
      ...loanBase,
      loanType: 'HOME',
      minAmountMinor: 50_000_000n,
      maxAmountMinor: 10_000_000_000n,
      minRateBps: 850,
      maxRateBps: 1050,
      minTenureMonths: 60,
      maxTenureMonths: 360,
      processingFeeBpsMin: 50,
      processingFeeBpsMax: 100,
      minAge: 23,
      maxAge: 65,
      maxLtvBps: 8000,
      prepaymentTerms: 'No prepayment charge on floating rate loans for individuals',
    },
  },
  {
    ...none,
    slug: 'dev-sample-gold-quick-loan',
    name: '[DEV SAMPLE] Gold Quick Loan',
    summary: 'A loan against gold ornaments.',
    category: { name: 'Gold Loan', vertical: 'LOAN' },
    partner: { displayName: '[DEV SAMPLE] Sample Gold Finance' },
    loan: {
      ...loanBase,
      loanType: 'GOLD',
      minAmountMinor: 2_500_000n,
      maxAmountMinor: 100_000_000n,
      minRateBps: 900,
      maxRateBps: 2100,
      minTenureMonths: 3,
      maxTenureMonths: 36,
      maxLtvBps: 7500,
      processingFeeBpsMin: 100,
      processingFeeBpsMax: 100,
    },
  },
  {
    ...none,
    slug: 'dev-sample-auto-drive-loan',
    name: '[DEV SAMPLE] Auto Drive Car Loan',
    summary: 'A car loan for new and used cars.',
    category: { name: 'Car Loan', vertical: 'LOAN' },
    partner: { displayName: '[DEV SAMPLE] Sample Bank Alpha' },
    loan: {
      ...loanBase,
      loanType: 'AUTO',
      minAmountMinor: 20_000_000n,
      maxAmountMinor: 500_000_000n,
      minRateBps: 900,
      maxRateBps: 1450,
      minTenureMonths: 12,
      maxTenureMonths: 84,
      prepaymentTerms:
        'Prepayment charge of 3% of the outstanding principal in the first 12 months',
    },
  },
  {
    ...none,
    slug: 'dev-sample-family-health-cover',
    name: '[DEV SAMPLE] Family Health Cover',
    summary: 'A family floater health insurance plan.',
    category: { name: 'Health Insurance', vertical: 'INSURANCE' },
    partner: { displayName: '[DEV SAMPLE] Sample Insurer One' },
    riders: [
      { label: 'Critical illness rider', description: null, optional: true },
      { label: 'Personal accident rider', description: null, optional: true },
    ],
    insurance: {
      ...insBase,
      minCoverMinor: 30_000_000n,
      maxCoverMinor: 1_000_000_000n,
      minEntryAge: 18,
      maxEntryAge: 65,
      waitingPeriodDays: 30,
      copayPercent: 10,
      roomRentLimit: 'Single private room',
      freeLookDays: 15,
      networkHospitalCount: 7000,
      restorationBenefit: true,
      exclusions: [
        'Cosmetic surgery',
        'Pre-existing conditions during the waiting period',
        'Self-inflicted injury',
      ],
      claimProcess:
        'Cashless at network hospitals with a pre-authorisation request; reimbursement within the policy timelines',
    },
  },
  {
    ...none,
    slug: 'dev-sample-secure-term-plan',
    name: '[DEV SAMPLE] Secure Term Plan',
    summary: 'A pure term life insurance plan.',
    category: { name: 'Term Insurance', vertical: 'INSURANCE' },
    partner: { displayName: '[DEV SAMPLE] Sample Insurer Two' },
    insurance: {
      ...insBase,
      policyType: 'TERM',
      minCoverMinor: 500_000_000n,
      maxCoverMinor: 10_000_000_000n,
      minEntryAge: 18,
      maxEntryAge: 60,
      minTermYears: 10,
      maxTermYears: 40,
      claimSettlementRatioBps: 9800,
      csrYear: 2024,
      csrSource: 'DEV SAMPLE DATA - not an insurer statistic',
      freeLookDays: 30,
    },
  },
];

const HI_GLOSSARY = [
  {
    slug: 'emi',
    locale: 'hi',
    term: 'ईएमआई (समान मासिक किस्त)',
    definition:
      'लोन चुकाने के लिए हर महीने दी जाने वाली तय रकम। इसमें ब्याज और मूलधन दोनों होते हैं।',
  },
  {
    slug: 'waiting-period',
    locale: 'hi',
    term: 'वेटिंग पीरियड (प्रतीक्षा अवधि)',
    definition: 'पॉलिसी लेने के बाद का वह समय जिसमें कुछ बीमारियों के क्लेम नहीं मिलते।',
  },
];

export function fixtureDrafts(): ChunkDraft[] {
  return [
    ...FIXTURE_PRODUCTS.flatMap((p) => productChunks(p)),
    ...GLOSSARY_SEED.map((g) => glossaryChunk({ ...g, locale: 'en' })),
    ...HI_GLOSSARY.map(glossaryChunk),
    ...POLICY_CHUNKS,
    lenderChunk({
      slug: 'sample-bank-alpha',
      name: '[DEV SAMPLE] Sample Bank Alpha',
      kind: 'BANK',
      description: null,
      productCount: 2,
      categories: [{ name: 'Personal Loan' }, { name: 'Car Loan' }],
    }),
    faqRowChunk({
      id: 'f1',
      question: 'How long does a personal loan take to be disbursed?',
      answer:
        'It depends on the lender and on how quickly your documents are verified. The product page shows the expected turnaround where the lender has supplied it.',
    }),
    faqRowChunk({
      id: 'f2',
      question: 'Can I apply for a loan with a co-applicant?',
      answer:
        'Many lenders allow a co-applicant. Adding one with a steady income can be considered by the lender when it assesses repayment capacity, but the lender decides.',
    }),
    ...contentChunks({
      slug: 'how-to-improve-credit-score',
      locale: 'en',
      title: 'How to improve your credit score',
      excerpt: 'Small habits that help your credit profile over time.',
      bodyMarkdown:
        '## Pay on time\n\nPaying every EMI and card bill by the due date is the single biggest factor in your credit history.\n\n## Keep utilisation low\n\nTry to use a small share of your credit card limit each month.\n\n## Avoid many applications\n\nEach loan or card application can lead to a hard enquiry on your report.',
      sources: ['Credit bureau consumer guides'],
      updatedAt: AS_OF,
    }),
  ];
}

export function fixtureChunks(): IndexedChunk[] {
  return fixtureDrafts().map((d, i) => ({
    id: `fx-${String(i).padStart(4, '0')}`,
    sourceKind: d.sourceKind,
    sourceId: d.sourceId,
    locale: d.locale,
    title: d.title,
    url: d.url,
    text: d.text,
  }));
}

/** Retriever over the in-memory fixture corpus with the same locale preference and de-duplication as KnowledgeService. */
export function fixtureRetriever(chunks = fixtureChunks()): Retriever {
  const idx = new Bm25Index(chunks);
  return {
    search(query: string, locale: string, limit = 4): Promise<Hit[]> {
      const hits = idx
        .search(query, { limit: 40 })
        .map((h) => ({ ...h, score: h.chunk.locale === locale ? h.score * 1.2 : h.score }));
      hits.sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id));
      const seen = new Set<string>();
      const out: Hit[] = [];
      for (const h of hits) {
        const k = `${h.chunk.sourceKind}|${h.chunk.sourceId}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(h);
        if (out.length >= limit) break;
      }
      return Promise.resolve(out);
    },
  };
}

/** The real ChatTools over a stub catalogue that serves the fixture products. */
export function fixtureTools(): ToolBox {
  const cats = [
    { key: 'personal_loan', name: 'Personal Loan', vertical: 'LOAN' },
    { key: 'home_loan', name: 'Home Loan', vertical: 'LOAN' },
    { key: 'gold_loan', name: 'Gold Loan', vertical: 'LOAN' },
    { key: 'car_loan', name: 'Car Loan', vertical: 'LOAN' },
    { key: 'health_insurance', name: 'Health Insurance', vertical: 'INSURANCE' },
    { key: 'term_insurance', name: 'Term Insurance', vertical: 'INSURANCE' },
  ];
  const stub = {
    categories: () => Promise.resolve({ data: cats }),
    list: (q: { category?: string }) =>
      Promise.resolve({
        data: FIXTURE_PRODUCTS.filter(
          (p) => cats.find((c) => c.key === q.category)?.name === p.category.name,
        ).map((p) => ({
          slug: p.slug,
          name: p.name,
          provider: { name: p.partner.displayName },
          dataSource: p.dataSource,
          lastVerifiedAt: p.lastVerifiedAt,
          loan: p.loan
            ? { minRateBps: p.loan.minRateBps, maxRateBps: p.loan.maxRateBps }
            : undefined,
          insurance: p.insurance ? { policyType: p.insurance.policyType } : undefined,
        })),
      }),
  };
  const tools = new ChatTools(stub as unknown as CatalogQueries);
  tools.useSnapshot(() => Promise.resolve(fixtureSnapshot(cats)));
  return tools;
}

/** The fixture products as the catalogue snapshot the structured catalogue answers read. */
export function fixtureSnapshot(
  cats: { key: string; name: string; vertical: string }[] = FIXTURE_CATEGORIES,
): CatalogSnapshot {
  return {
    categories: cats,
    products: FIXTURE_PRODUCTS.map((p) =>
      toCatProduct(
        {
          ...p,
          category: { ...p.category, key: cats.find((c) => c.name === p.category.name)?.key ?? '' },
        } as unknown as Record<string, unknown>,
        p.partner.displayName === '[DEV SAMPLE] Sample Bank Alpha' ? 'sample-bank-alpha' : null,
      ),
    ),
  };
}

const FIXTURE_CATEGORIES = [
  { key: 'personal_loan', name: 'Personal Loan', vertical: 'LOAN' },
  { key: 'home_loan', name: 'Home Loan', vertical: 'LOAN' },
  { key: 'gold_loan', name: 'Gold Loan', vertical: 'LOAN' },
  { key: 'car_loan', name: 'Car Loan', vertical: 'LOAN' },
  { key: 'health_insurance', name: 'Health Insurance', vertical: 'INSURANCE' },
  { key: 'term_insurance', name: 'Term Insurance', vertical: 'INSURANCE' },
];
