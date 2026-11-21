import {
  factAnswer,
  FactProduct,
  nameWords,
  pickFact,
} from '../../src/modules/chatbot/product-facts';
import { ToolBoxImpl } from './chatbot-facts.helpers';

const loan: FactProduct = {
  name: 'Instant Personal Loan',
  slug: 'instant-personal-loan',
  dataSource: 'Lender rate card',
  lastVerifiedAt: '2026-11-14T00:00:00Z',
  loan: {
    minRateBps: 1050,
    maxRateBps: 2400,
    processingFeeBpsMin: 150,
    processingFeeBpsMax: 200,
    minAge: 21,
    maxAge: 60,
    minAmountMinor: 5_000_000,
    maxAmountMinor: 400_000_000,
    foreclosureChargeBps: null,
  },
};
const health: FactProduct = {
  name: 'Cedar Health Shield',
  slug: 'cedar-health-shield',
  dataSource: 'Policy wording',
  lastVerifiedAt: null,
  insurance: {
    claimSettlementRatioBps: 9850,
    csrYear: null,
    waitingPeriodDays: 0,
    copayPercent: null,
  },
};

describe('product facts', () => {
  it('reads the exact stored value with its source and verification date', () => {
    expect(factAnswer(loan, pickFact('what is the interest rate', 'LOAN')!).text).toBe(
      'Instant Personal Loan: Interest rate: 10.5% to 24% per year (indicative; the lender decides the rate for each applicant). Source: Lender rate card; last verified 2026-11-14.',
    );
    expect(factAnswer(loan, pickFact('processing fee?', 'LOAN')!).text).toContain(
      '1.5% to 2% of the loan amount',
    );
    expect(factAnswer(loan, pickFact('what is the minimum age', 'LOAN')!).text).toContain(
      '21 to 60 years',
    );
  });

  it('says NOT PUBLISHED for a figure the provider did not publish, never something nearby', () => {
    const a = factAnswer(loan, pickFact('what are the foreclosure charges', 'LOAN')!);
    expect(a.published).toBe(false);
    expect(a.text).toContain('is not published by the provider in our records');
    expect(a.text).toContain("won't guess");
    expect(a.text).not.toMatch(/\d/); // no figure of any kind
  });

  it('keeps 0 distinct from not published (a real 0-day waiting period is a published fact)', () => {
    expect(factAnswer(health, pickFact('waiting period', 'INSURANCE')!)).toMatchObject({
      published: true,
    });
    expect(factAnswer(health, pickFact('waiting period', 'INSURANCE')!).text).toContain('0 days');
    expect(factAnswer(health, pickFact('co-pay', 'INSURANCE')!).published).toBe(false);
  });

  it('always carries the year with a claim settlement ratio, and says when the year is missing', () => {
    expect(factAnswer(health, pickFact('claim settlement ratio', 'INSURANCE')!).text).toContain(
      'the year it describes is not published',
    );
    const withYear = { ...health, insurance: { ...health.insurance, csrYear: 2025 } };
    expect(factAnswer(withYear, pickFact('claim settlement ratio', 'INSURANCE')!).text).toContain(
      '98.5% for 2025',
    );
  });

  it('does not offer an insurance fact for a loan or a loan fact for a policy', () => {
    expect(pickFact('claim settlement ratio', 'LOAN')).toBeNull();
    expect(pickFact('processing fee', 'INSURANCE')).toBeNull();
  });

  it('extracts the product words and drops question and fact words', () => {
    expect(nameWords('What is the processing fee for the Instant Personal Loan?')).toEqual([
      'instant',
      'personal',
      'loan',
    ]);
    expect(nameWords('foreclosure charges on [DEV SAMPLE] Instant Personal Loan')).toEqual([
      'instant',
      'personal',
      'loan',
    ]);
  });
});

describe('dates', () => {
  it('prints a Date as YYYY-MM-DD, not the default string', () => {
    const p: FactProduct = { ...loan, lastVerifiedAt: new Date('2026-11-14T10:00:00Z') };
    expect(factAnswer(p, pickFact('processing fee', 'LOAN')!).text).toContain(
      'last verified 2026-11-14.',
    );
  });
});

describe('ToolBox.productFact', () => {
  const catalog = (
    items: { name: string; slug: string; category: { vertical: 'LOAN' | 'INSURANCE' } }[],
    full: Record<string, unknown>,
  ) => ({
    list: jest.fn(async ({ q }: { q: string }) => ({
      data: items.filter((p) => p.name.toLowerCase().includes(q.split(' ')[0]!)),
    })),
    bySlugs: jest.fn(async (slugs: string[]) => slugs.map((s) => full[s])),
    categories: jest.fn(),
  });
  const P = { ...loan, category: { vertical: 'LOAN' as const } };

  it('answers from the stored row for a named product and fact', async () => {
    const tb = new ToolBoxImpl(
      catalog(
        [
          {
            name: 'Instant Personal Loan',
            slug: 'instant-personal-loan',
            category: { vertical: 'LOAN' },
          },
        ],
        { 'instant-personal-loan': P },
      ) as never,
    );
    const r = await tb.productFact(
      'What is the processing fee for the Instant Personal Loan?',
      'en',
    );
    expect(r).toMatchObject({ tool: 'product_fact', published: true });
    expect(r!.text).toContain('1.5% to 2%');
    expect(r!.citations[0]).toMatchObject({ url: '/products/instant-personal-loan' });
  });

  it('answers "not published" instead of falling through to an overview', async () => {
    const tb = new ToolBoxImpl(
      catalog(
        [
          {
            name: 'Instant Personal Loan',
            slug: 'instant-personal-loan',
            category: { vertical: 'LOAN' },
          },
        ],
        { 'instant-personal-loan': P },
      ) as never,
    );
    const r = await tb.productFact(
      'What are the foreclosure charges on the Instant Personal Loan?',
      'en',
    );
    expect(r).toMatchObject({ published: false });
  });

  it('steps aside (null) when no product is named, the product is ambiguous, or the language is not English', async () => {
    const two = [
      { name: 'Instant Personal Loan', slug: 'a', category: { vertical: 'LOAN' as const } },
      { name: 'Instant Personal Loan Plus', slug: 'b', category: { vertical: 'LOAN' as const } },
    ];
    const tb = new ToolBoxImpl(catalog(two, { a: P, b: P }) as never);
    expect(await tb.productFact('what is the interest rate', 'en')).toBeNull();
    expect(await tb.productFact('interest rate of the Instant Personal Loan', 'en')).toBeNull(); // matches two products
    expect(await tb.productFact('interest rate of the Instant Personal Loan', 'hi')).toBeNull();
  });
});
