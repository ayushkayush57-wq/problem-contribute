import { SimulatorLlm } from '../../src/integrations/llm/simulator.llm';
import { AnswerEngine } from '../../src/modules/chatbot/answer-engine';
import {
  catalogAnswer,
  CatalogSnapshot,
  detectCategory,
  toCatProduct,
} from '../../src/modules/chatbot/catalog-answers';
import { fixtureRetriever, fixtureTools } from '../../src/modules/chatbot/eval/fixture-corpus';

const cats = [
  { key: 'personal_loan', name: 'Personal Loan', vertical: 'LOAN' },
  { key: 'gold_loan', name: 'Gold Loan', vertical: 'LOAN' },
  { key: 'health_insurance', name: 'Health Insurance', vertical: 'INSURANCE' },
  { key: 'two_wheeler_insurance', name: 'Two-Wheeler Insurance', vertical: 'INSURANCE' },
  { key: 'two_wheeler_loan', name: 'Two-Wheeler Loan', vertical: 'LOAN' },
];
const loan = (slug: string, name: string, partner: string, extra: Record<string, unknown>) =>
  toCatProduct({
    slug,
    name,
    partner: { displayName: partner },
    category: { key: 'personal_loan', name: 'Personal Loan', vertical: 'LOAN' },
    dataSource: 'Showcase data',
    lastVerifiedAt: new Date('2026-11-20T00:00:00Z'),
    documentsRequired: ['PAN card', 'Salary slips'],
    benefits: ['Quick approval'],
    loan: { employmentTypes: ['SALARIED'], ...extra },
    loanFees: [{ label: 'Annual fee', flatMinor: 0n, gstApplicable: true }],
  });
const health = (slug: string, name: string, partner: string, extra: Record<string, unknown>) =>
  toCatProduct({
    slug,
    name,
    partner: { displayName: partner },
    category: { key: 'health_insurance', name: 'Health Insurance', vertical: 'INSURANCE' },
    dataSource: 'Showcase data',
    lastVerifiedAt: '2026-11-20',
    insurance: { policyType: 'HEALTH', ...extra },
    riders: [{ label: 'Room rent waiver', optional: true }],
  });

const SNAP: CatalogSnapshot = {
  categories: cats,
  products: [
    loan('aurora-flexi', 'Aurora Flexi Personal Loan', 'Aurora Bank', {
      minRateBps: 1250,
      maxRateBps: 2100,
      processingFeeBpsMin: 150,
      processingFeeBpsMax: 250,
      minCreditScore: 700,
      minAge: 21,
      maxAge: 60,
      minTenureMonths: 12,
      maxTenureMonths: 60,
    }),
    loan('zenith-salary', 'Zenith Salary Edge Personal Loan', 'Zenith Finance', {
      minRateBps: 1075,
      maxRateBps: 1600,
      processingFeeBpsMin: 99,
      minCreditScore: 720,
      foreclosureTerms: 'Free after 12 EMIs',
    }),
    health('kiran-floater', 'Kiran Family Floater', 'Kiran Health', {
      claimSettlementRatioBps: 9270,
      csrYear: 2025,
      maxEntryAge: 65,
      waitingPeriodDays: 30,
      networkHospitalCount: 11400,
    }),
    health('sahara-senior', 'Sahara Senior Health Plan', 'Sahara Insurance', {
      claimSettlementRatioBps: 9110,
      csrYear: 2025,
      maxEntryAge: 80,
      waitingPeriodDays: 90,
    }),
  ],
};
const ask = (q: string, prev: string | null = null, advice = false) =>
  catalogAnswer(q, SNAP, { previousUser: prev, advice });

describe('catalogue answers (structured, from the public catalogue)', () => {
  it('ranks a category by the published figure and cites every product it names', () => {
    const r = ask('Which personal loan has the lowest interest rate?')!;
    expect(r.intent).toBe('rank');
    expect(r.text).toContain(
      '**Zenith Salary Edge Personal Loan** (Zenith Finance) publishes the lowest starting interest rate: 10.75% to 16%',
    );
    expect(r.text.indexOf('1. **Zenith')).toBeLessThan(r.text.indexOf('2. **Aurora'));
    expect(r.text).toContain('not a recommendation');
    expect(r.text).toContain('Source: Showcase data; as of 2026-11-20.');
    expect(r.citations.map((c) => c.url)).toEqual([
      '/products/zenith-salary',
      '/products/aurora-flexi',
    ]);
    expect(r.quickReplies.length).toBeGreaterThan(0);
  });

  it('ranks insurance by claim settlement ratio (highest first) with its year', () => {
    const r = ask('Which health insurance has the highest claim settlement ratio?')!;
    expect(r.text).toContain('1. **Kiran Family Floater** (Kiran Health): 92.7% for FY 2025');
  });

  it('answers a named product fact, and says "not published" instead of guessing', () => {
    const r = ask('What is the processing fee on Aurora Flexi?')!;
    expect(r.intent).toBe('product_fact');
    expect(r.text).toContain('1.5% to 2.5% of the loan amount');
    expect(ask('What is the waiting period of the Kiran Family Floater?')!.text).toContain(
      '30 days',
    );
    const none = ask('What are the prepayment charges on Aurora Flexi?')!;
    expect(none.intent).toBe('product_fact_not_published');
    expect(none.text).toContain('not published');
  });

  it('compares two named products side by side', () => {
    const r = ask('Compare Aurora Flexi and Zenith Salary Edge')!;
    expect(r.intent).toBe('compare');
    expect(r.text).toContain('Aurora Flexi Personal Loan');
    expect(r.text).toContain('Zenith Salary Edge Personal Loan');
    const cmp = r.actions.find((a) => a.url.startsWith('/compare?slugs='))!;
    expect(cmp.url.split('=')[1]!.split(',').sort()).toEqual(['aurora-flexi', 'zenith-salary']);
  });

  it('lists a category (tool_products) and answers category-wide facts', () => {
    expect(ask('Show me personal loan options')!.behaviour).toBe('tool_products');
    expect(ask('What documents do I need for a personal loan?')!.text).toContain(
      'PAN card (2 of 2 products)',
    );
    expect(ask('What is the eligibility for a personal loan?')!.text).toContain(
      'Minimum credit score: 700',
    );
  });

  it('shows only the matching fee line for "annual fee"', () => {
    const r = ask('What is the annual fee on personal loans?')!;
    expect(r.text).toContain('Annual fee: Nil');
    expect(r.text).not.toContain('Processing fee');
  });

  it('follows up on the previous question for "what about ...?"', () => {
    const r = ask(
      'What about the processing fee?',
      'Which personal loan has the lowest interest rate?',
    )!;
    expect(r.text).toContain('0.99%');
  });

  it('for a "best for X" (advice) question gives neutral facts relevant to X, never a pick', () => {
    const r = ask('Recommend a health insurance for my senior parents', null, true)!;
    expect(r.text.startsWith('I can’t tell you which one to choose')).toBe(true);
    expect(r.text.indexOf('Sahara Senior')).toBeLessThan(r.text.indexOf('Kiran Family'));
    expect(r.text).not.toMatch(/you should|best (?:policy|loan) for you/i);
  });

  it('steps aside for definitions, unknown names and non-catalogue questions', () => {
    expect(ask('What is a waiting period?')).toBeNull();
    expect(ask('What does NCB mean in health insurance?')).toBeNull();
    // a provider we do not list: said plainly, with only the listed products of that category (never its figures)
    const unlisted = ask('What is the interest rate of the HDFC Platinum Personal Loan?')!;
    expect(unlisted.intent).toBe('provider_not_listed');
    expect(unlisted.text).toMatch(/^I don't have published details for "HDFC Platinum Personal Loan" on Fincaploan/);
    expect(ask('Home loan rates in Mumbai')?.intent).not.toBe('provider_not_listed');
    expect(ask('How do callbacks work?')).toBeNull();
  });

  it('maps everyday names to categories, insurance before loans for vehicles', () => {
    expect(detectCategory('bike insurance renewal', cats)?.key).toBe('two_wheeler_insurance');
    expect(detectCategory('price of a scooter loan', cats)?.key).toBe('two_wheeler_loan');
    expect(detectCategory('mediclaim for my family', cats)?.key).toBe('health_insurance');
  });
});

describe('answer engine with the catalogue tool', () => {
  const engine = new AnswerEngine(fixtureRetriever(), fixtureTools(), new SimulatorLlm());
  const run = (text: string, locale: 'en' | 'hi' = 'en') =>
    engine.answer({ text, history: [], locale, budgetOk: true });

  it('answers a catalogue question with product citations', async () => {
    const r = await run('What is the maximum tenure of the home loan?');
    expect(r.behaviour).toBe('answer');
    expect(r.citations[0]!.url).toMatch(/^\/products\//);
    expect(r.quickReplies.length).toBeGreaterThan(0);
  });

  it('replies in English even when the client asks for Hindi', async () => {
    const r = await run('What is EMI?', 'hi');
    expect(r.text).toMatch(/Equated Monthly Instalment/);
    expect(r.text).not.toMatch(/[ऀ-ॿ]/);
  });

  it('keeps the advice refusal (behaviour and flag) when it adds neutral facts', async () => {
    const r = await run('Which is the best personal loan?');
    expect(r.behaviour).toBe('advice_declined');
    expect(r.flags.refused).toBe(true);
    expect(r.citations.length).toBeGreaterThan(0);
  });
});
