import { inrRound, pct } from './chunk-builders';

/**
 * Answers to "what is the <fact> of <product>" read straight from the stored product, never from retrieved prose.
 * A fact the provider did not publish is stated as NOT PUBLISHED, in those words: the assistant never guesses and never
 * answers with something nearby (an overview, another product, another fact).
 */
export interface FactProduct {
  name: string;
  slug: string;
  dataSource: string | null;
  lastVerifiedAt: Date | string | null;
  loan?: Record<string, unknown> | null;
  insurance?: Record<string, unknown> | null;
}

interface FactDef {
  key: string;
  /** Matches the question. Checked in order; the first match wins. */
  ask: RegExp;
  label: string;
  only?: 'loan' | 'insurance';
  /** The value as a sentence fragment, or null when the provider has not published it. */
  value: (p: FactProduct) => string | null;
}

const num = (v: unknown): number | null =>
  typeof v === 'number'
    ? v
    : typeof v === 'bigint'
      ? Number(v)
      : typeof v === 'string' && v !== '' && !Number.isNaN(Number(v))
        ? Number(v)
        : null;
const range = (
  a: number | null,
  b: number | null,
  fmt: (n: number) => string,
  unit = '',
): string | null => {
  if (a === null && b === null) return null;
  if (a !== null && b !== null)
    return a === b ? `${fmt(a)}${unit}` : `${fmt(a)} to ${fmt(b)}${unit}`;
  return a !== null ? `from ${fmt(a)}${unit}` : `up to ${fmt(b!)}${unit}`;
};
const L = (p: FactProduct) => p.loan ?? {};
const I = (p: FactProduct) => p.insurance ?? {};

export const FACTS: FactDef[] = [
  {
    key: 'foreclosure',
    ask: /foreclos|pre-?pay|part[- ]?pay|pre-?clos/i,
    label: 'Foreclosure / prepayment charge',
    only: 'loan',
    value: (p) =>
      num(L(p).foreclosureChargeBps) !== null
        ? `${pct(num(L(p).foreclosureChargeBps)!)} of the amount prepaid${L(p).prepaymentPolicy ? ` (policy: ${String(L(p).prepaymentPolicy).toLowerCase().replace(/_/g, ' ')})` : ''}`
        : null,
  },
  {
    key: 'processing_fee',
    ask: /processing|admin(istrative)? (fee|charge)/i,
    label: 'Processing fee',
    only: 'loan',
    value: (p) =>
      range(
        num(L(p).processingFeeBpsMin),
        num(L(p).processingFeeBpsMax),
        pct,
        ' of the loan amount',
      ),
  },
  {
    key: 'credit_score',
    ask: /credit score|cibil|bureau score/i,
    label: 'Minimum credit score',
    only: 'loan',
    value: (p) => (num(L(p).minCreditScore) !== null ? String(num(L(p).minCreditScore)) : null),
  },
  {
    key: 'income',
    ask: /\b(minimum |min )?(monthly )?income|salary/i,
    label: 'Minimum monthly income',
    only: 'loan',
    value: (p) =>
      num(L(p).minMonthlyIncomeMinor) !== null ? inrRound(num(L(p).minMonthlyIncomeMinor)!) : null,
  },
  {
    key: 'rate',
    ask: /interest|\brate\b|\broi\b|apr\b/i,
    label: 'Interest rate',
    only: 'loan',
    value: (p) => {
      const r = range(num(L(p).minRateBps), num(L(p).maxRateBps), pct, ' per year');
      return r ? `${r} (indicative; the lender decides the rate for each applicant)` : null;
    },
  },
  {
    key: 'amount',
    ask: /loan amount|how much|maximum loan|minimum loan|amount|borrow/i,
    label: 'Loan amount',
    only: 'loan',
    value: (p) => range(num(L(p).minAmountMinor), num(L(p).maxAmountMinor), inrRound),
  },
  {
    key: 'tenure',
    ask: /tenure|repayment period|how long|\bterm\b/i,
    label: 'Tenure',
    only: 'loan',
    value: (p) =>
      range(num(L(p).minTenureMonths), num(L(p).maxTenureMonths), (n) => String(n), ' months'),
  },
  {
    key: 'age',
    ask: /\bage\b|how old/i,
    label: 'Age',
    only: 'loan',
    value: (p) => range(num(L(p).minAge), num(L(p).maxAge), (n) => String(n), ' years'),
  },
  {
    key: 'csr',
    ask: /claim settlement|\bcsr\b|settle(ment)? ratio/i,
    label: 'Claim settlement ratio',
    only: 'insurance',
    value: (p) => {
      const v = num(I(p).claimSettlementRatioBps);
      if (v === null) return null;
      const y = num(I(p).csrYear);
      return y === null
        ? `${pct(v)} (the year it describes is not published)`
        : `${pct(v)} for ${y}`;
    },
  },
  {
    key: 'waiting',
    ask: /waiting period|wait(ing)? time/i,
    label: 'Waiting period',
    only: 'insurance',
    value: (p) =>
      num(I(p).waitingPeriodDays) !== null ? `${num(I(p).waitingPeriodDays)} days` : null,
  },
  {
    key: 'copay',
    ask: /co-?pay/i,
    label: 'Co-payment',
    only: 'insurance',
    value: (p) => (num(I(p).copayPercent) !== null ? `${num(I(p).copayPercent)}%` : null),
  },
  {
    key: 'room_rent',
    ask: /room rent/i,
    label: 'Room rent limit',
    only: 'insurance',
    value: (p) =>
      typeof I(p).roomRentLimitText === 'string' && I(p).roomRentLimitText
        ? String(I(p).roomRentLimitText)
        : typeof I(p).roomRentLimit === 'string' && I(p).roomRentLimit
          ? String(I(p).roomRentLimit)
          : null,
  },
  {
    key: 'cover',
    ask: /\bcover(age)?\b|sum insured/i,
    label: 'Cover (sum insured)',
    only: 'insurance',
    value: (p) => range(num(I(p).minCoverMinor), num(I(p).maxCoverMinor), inrRound),
  },
  {
    key: 'premium',
    ask: /premium/i,
    label: 'Premium',
    only: 'insurance',
    value: (p) => {
      const v = num(I(p).premiumFromMinor);
      return v === null
        ? null
        : `from ${inrRound(v)}${I(p).premiumSource ? ` (source: ${String(I(p).premiumSource)}${I(p).premiumAsOf ? `, as of ${(I(p).premiumAsOf instanceof Date ? (I(p).premiumAsOf as Date).toISOString() : String(I(p).premiumAsOf)).slice(0, 10)}` : ''})` : ''}, indicative only`;
    },
  },
  {
    key: 'entry_age',
    ask: /entry age|minimum age|maximum age/i,
    label: 'Entry age',
    only: 'insurance',
    value: (p) => range(num(I(p).minEntryAge), num(I(p).maxEntryAge), (n) => String(n), ' years'),
  },
];

const STOP = new Set([
  'what',
  'whats',
  'is',
  'are',
  'the',
  'of',
  'for',
  'on',
  'in',
  'a',
  'an',
  'to',
  'do',
  'does',
  'how',
  'much',
  'many',
  'tell',
  'me',
  'about',
  'and',
  'its',
  'with',
  'this',
  'that',
  'please',
  'there',
  'any',
  'can',
  'i',
  'my',
  'will',
  'be',
  'have',
  'has',
  'get',
  'apply',
  'minimum',
  'maximum',
  'min',
  'max',
  'charges',
  'charge',
  'fee',
  'fees',
  'rate',
  'rates',
  'interest',
  'processing',
  'foreclosure',
  'prepayment',
  'amount',
  'tenure',
  'age',
  'income',
  'credit',
  'score',
  'cibil',
  'claim',
  'settlement',
  'ratio',
  'waiting',
  'period',
  'copay',
  'cover',
  'premium',
  'room',
  'rent',
  'limit',
  'sum',
  'insured',
  'entry',
  'roi',
  'apr',
  'salary',
  'monthly',
]);

/** The words of the question that could name a product (everything that is not a question or fact word). */
export function nameWords(message: string): string[] {
  return message
    .toLowerCase()
    .replace(/\[dev sample\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w));
}

export function pickFact(message: string, vertical: 'LOAN' | 'INSURANCE' | null): FactDef | null {
  for (const f of FACTS) {
    if (vertical && f.only && (f.only === 'loan') !== (vertical === 'LOAN')) continue;
    if (f.ask.test(message)) return f;
  }
  return null;
}

export function factAnswer(p: FactProduct, f: FactDef): { text: string; published: boolean } {
  const v = f.value(p);
  if (v === null)
    return {
      published: false,
      text: `${p.name}: the ${f.label.toLowerCase()} is not published by the provider in our records, so I can't state it. I won't guess; the provider or a callback can confirm it.`,
    };
  const iso = (d: Date | string): string =>
    (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);
  const when = p.lastVerifiedAt ? `; last verified ${iso(p.lastVerifiedAt)}` : '';
  return {
    published: true,
    text: `${p.name}: ${f.label}: ${v}. Source: ${p.dataSource ?? 'provider-supplied'}${when}.`,
  };
}
