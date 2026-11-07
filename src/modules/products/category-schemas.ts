/**
 * Single source of truth for category-driven catalogue fields (PRD E1 / E3 static).
 *
 * The same metadata drives: (1) server validation of `categoryDetails`, (2) the admin product form
 * (GET /admin/product-categories/:id/field-schema), (3) the labels used by public pages (GET /categories `fields`).
 *
 * Storage conventions (API == DB): money = integer paise, percent = integer basis points, lists = string[]
 * (or number[] for `intlist`), dates = ISO strings. `required` means "required to PUBLISH", drafts may be partial.
 */
import { z } from 'zod';

export const MONEY_MAX = 10_000_000_000_000;

export type FieldType =
  | 'text'
  | 'textarea'
  | 'int'
  | 'money'
  | 'percent'
  | 'bool'
  | 'enum'
  | 'list'
  | 'intlist'
  | 'url'
  | 'date';

export interface FieldOption {
  value: string;
  label: string;
}
export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  /** Display unit for numbers: 'months', 'years', 'days', 'hours', '%', 'INR'... (money and percent imply their own). */
  unit?: string;
  required?: boolean;
  help?: string;
  /** enum: allowed values. list: if present each item must be one of these. */
  options?: FieldOption[];
  min?: number;
  max?: number;
  /** Only show/validate for these schema keys (core fields only). */
  appliesTo?: string[];
}
export type FieldTarget = 'loan' | 'insurance' | 'categoryDetails';
export interface FieldSection {
  key: string;
  label: string;
  target: FieldTarget;
  fields: FieldDef[];
}

const opts = (...pairs: [string, string][]): FieldOption[] =>
  pairs.map(([value, label]) => ({ value, label }));

const f = (
  key: string,
  label: string,
  type: FieldType,
  extra: Partial<FieldDef> = {},
): FieldDef => ({
  key,
  label,
  type,
  ...extra,
});

// ───────────────────────── schema keys ─────────────────────────
export const LOAN_SCHEMA_KEYS = [
  'personal',
  'home',
  'lap',
  'business',
  'education',
  'car',
  'two_wheeler',
  'gold',
  'securities',
  'balance_transfer',
  'credit_card',
] as const;
export const INSURANCE_SCHEMA_KEYS = [
  'health',
  'term',
  'car',
  'two_wheeler',
  'travel',
  'home',
  'personal_accident',
  'critical_illness',
  'savings',
] as const;
export type LoanSchemaKey = (typeof LOAN_SCHEMA_KEYS)[number];
export type InsuranceSchemaKey = (typeof INSURANCE_SCHEMA_KEYS)[number];

const LOAN_ALIASES: Record<string, LoanSchemaKey> = {
  personal_loan: 'personal',
  instant_personal_loan: 'personal',
  home_loan: 'home',
  housing_loan: 'home',
  loan_against_property: 'lap',
  lap: 'lap',
  business_loan: 'business',
  msme_loan: 'business',
  education_loan: 'education',
  car_loan: 'car',
  new_car_loan: 'car',
  used_car_loan: 'car',
  two_wheeler_loan: 'two_wheeler',
  bike_loan: 'two_wheeler',
  gold_loan: 'gold',
  loan_against_securities: 'securities',
  loan_against_shares: 'securities',
  balance_transfer: 'balance_transfer',
  home_loan_balance_transfer: 'balance_transfer',
  personal_loan_balance_transfer: 'balance_transfer',
  credit_card: 'credit_card',
  credit_cards: 'credit_card',
};
const INSURANCE_ALIASES: Record<string, InsuranceSchemaKey> = {
  health_insurance: 'health',
  term_insurance: 'term',
  term_life_insurance: 'term',
  car_insurance: 'car',
  two_wheeler_insurance: 'two_wheeler',
  bike_insurance: 'two_wheeler',
  travel_insurance: 'travel',
  home_insurance: 'home',
  personal_accident_insurance: 'personal_accident',
  critical_illness_insurance: 'critical_illness',
  savings_insurance: 'savings',
  savings_plan: 'savings',
};

/** Maps a ProductCategory.key to a schema key; null when the category has no typed schema (only generic fields). */
export function resolveSchemaKey(categoryKey: string, vertical: string): string | null {
  const k = categoryKey.toLowerCase();
  if (vertical === 'LOAN') {
    if (LOAN_ALIASES[k]) return LOAN_ALIASES[k]!;
    return (LOAN_SCHEMA_KEYS as readonly string[]).includes(k) ? k : null;
  }
  if (vertical === 'INSURANCE') {
    if (INSURANCE_ALIASES[k]) return INSURANCE_ALIASES[k]!;
    return (INSURANCE_SCHEMA_KEYS as readonly string[]).includes(k) ? k : null;
  }
  return null;
}

/** Default `loanType`/`policyType` value for a schema key (prefilled in the admin form). */
export const DEFAULT_TYPE: Record<string, string> = {
  'LOAN:personal': 'PERSONAL',
  'LOAN:home': 'HOME',
  'LOAN:lap': 'LAP',
  'LOAN:business': 'BUSINESS',
  'LOAN:education': 'EDUCATION',
  'LOAN:car': 'AUTO',
  'LOAN:two_wheeler': 'TWO_WHEELER',
  'LOAN:gold': 'GOLD',
  'LOAN:securities': 'SECURITIES',
  'LOAN:balance_transfer': 'BALANCE_TRANSFER',
  'LOAN:credit_card': 'CREDIT_CARD',
  'INSURANCE:health': 'HEALTH',
  'INSURANCE:term': 'TERM',
  'INSURANCE:car': 'CAR',
  'INSURANCE:two_wheeler': 'TWO_WHEELER',
  'INSURANCE:travel': 'TRAVEL',
  'INSURANCE:home': 'HOME',
  'INSURANCE:personal_accident': 'PERSONAL_ACCIDENT',
  'INSURANCE:critical_illness': 'CRITICAL_ILLNESS',
  'INSURANCE:savings': 'SAVINGS',
};

// ───────────────────────── core loan fields (typed columns) ─────────────────────────
const SECURED = [
  'home',
  'lap',
  'gold',
  'securities',
  'car',
  'two_wheeler',
  'education',
  'balance_transfer',
];

export const LOAN_CORE: FieldSection[] = [
  {
    key: 'amount_rate',
    label: 'Amount, rate and tenure',
    target: 'loan',
    fields: [
      f('loanType', 'Loan type code', 'text', {
        required: true,
        help: 'Short code such as PERSONAL, HOME. Prefilled from the category.',
      }),
      f('minAmountMinor', 'Minimum loan amount', 'money'),
      f('maxAmountMinor', 'Maximum loan amount', 'money'),
      f('minRateBps', 'Interest rate from', 'percent', {
        unit: '% p.a.',
        help: 'Lowest advertised annual rate',
      }),
      f('maxRateBps', 'Interest rate to', 'percent', { unit: '% p.a.' }),
      f('rateType', 'Rate type', 'enum', {
        options: opts(
          ['FIXED', 'Fixed'],
          ['FLOATING', 'Floating'],
          ['REDUCING', 'Reducing balance'],
          ['FLAT', 'Flat'],
        ),
      }),
      f('benchmark', 'Benchmark', 'text', {
        help: 'e.g. RLLR, EBLR, MCLR. Required when the rate is floating.',
      }),
      f('spreadBps', 'Spread over benchmark', 'percent', { unit: '%' }),
      f('aprBps', 'APR (headline)', 'percent', {
        unit: '% p.a.',
        help: 'Annual percentage rate including fees, as disclosed by the lender. Required if fees are listed.',
      }),
      f('aprMinBps', 'APR from', 'percent', { unit: '% p.a.' }),
      f('aprMaxBps', 'APR to', 'percent', { unit: '% p.a.' }),
      f('minTenureMonths', 'Minimum tenure', 'int', { unit: 'months', min: 1, max: 480 }),
      f('maxTenureMonths', 'Maximum tenure', 'int', { unit: 'months', min: 1, max: 480 }),
      f('moratoriumMonths', 'Moratorium', 'int', {
        unit: 'months',
        min: 0,
        max: 120,
        appliesTo: ['education', 'home', 'business'],
      }),
      f('maxLtvBps', 'Maximum loan-to-value', 'percent', { unit: '%', appliesTo: SECURED }),
    ],
  },
  {
    key: 'charges_terms',
    label: 'Charges and prepayment',
    target: 'loan',
    fields: [
      f('processingFeeBpsMin', 'Processing fee from (summary)', 'percent', {
        unit: '%',
        help: 'Headline summary; list the detailed fees in the Fees tab.',
        max: 2000,
      }),
      f('processingFeeBpsMax', 'Processing fee to (summary)', 'percent', { unit: '%', max: 2000 }),
      f('otherCharges', 'Other charges (text)', 'textarea'),
      f('prepaymentPolicy', 'Prepayment policy', 'enum', {
        options: opts(
          ['FREE', 'Free'],
          ['CHARGEABLE', 'Chargeable'],
          ['LOCK_IN', 'Lock-in period'],
          ['NOT_ALLOWED', 'Not allowed'],
        ),
      }),
      f('foreclosureChargeBps', 'Foreclosure charge', 'percent', { unit: '%' }),
      f('prepaymentTerms', 'Prepayment terms', 'textarea'),
      f('foreclosureTerms', 'Foreclosure terms', 'textarea'),
      f('partPaymentRules', 'Part-payment rules', 'textarea'),
      f('repaymentFrequency', 'Repayment frequency', 'text'),
    ],
  },
  {
    key: 'eligibility',
    label: 'Eligibility (as published by the lender)',
    target: 'loan',
    fields: [
      f('minAge', 'Minimum age', 'int', { unit: 'years', min: 18, max: 100 }),
      f('maxAge', 'Maximum age', 'int', { unit: 'years', min: 18, max: 100 }),
      f('minAgeAtMaturity', 'Minimum age at maturity', 'int', { unit: 'years', min: 18, max: 120 }),
      f('maxAgeAtMaturity', 'Maximum age at maturity', 'int', { unit: 'years', min: 18, max: 120 }),
      f('employmentTypes', 'Employment types', 'list', {
        options: opts(
          ['SALARIED', 'Salaried'],
          ['SELF_EMPLOYED', 'Self-employed'],
          ['SELF_EMPLOYED_PROFESSIONAL', 'Self-employed professional'],
          ['BUSINESS', 'Business owner'],
          ['PENSIONER', 'Pensioner'],
        ),
      }),
      f('employerCategories', 'Employer categories', 'list', {
        help: 'e.g. Govt, PSU, MNC, Category A',
      }),
      f('minMonthlyIncomeMinor', 'Minimum monthly income', 'money'),
      f('minWorkExperienceMonths', 'Minimum work experience', 'int', {
        unit: 'months',
        min: 0,
        max: 600,
        appliesTo: [
          'personal',
          'home',
          'car',
          'two_wheeler',
          'credit_card',
          'balance_transfer',
          'lap',
        ],
      }),
      f('minBusinessVintageMonths', 'Minimum business vintage', 'int', {
        unit: 'months',
        min: 0,
        max: 600,
        appliesTo: ['business', 'lap'],
      }),
      f('minTurnoverMinor', 'Minimum annual turnover', 'money', { appliesTo: ['business', 'lap'] }),
      f('minCreditScore', 'Minimum credit score', 'int', { min: 300, max: 900 }),
      f('minScoreBand', 'Minimum score band', 'text', { help: 'e.g. 700+' }),
      f('supportedCities', 'Cities served (empty = all)', 'list'),
      f('segmentFlags', 'Segment flags', 'list', {
        options: opts(
          ['WOMEN', 'Women borrowers'],
          ['SALARIED_ONLY', 'Salaried only'],
          ['FIRST_TIME_BUYER', 'First-time buyer'],
          ['GOVT_EMPLOYEE', 'Government employees'],
          ['SENIOR_CITIZEN', 'Senior citizens'],
        ),
      }),
      f('eligibilityNotes', 'Eligibility notes', 'textarea'),
    ],
  },
  {
    key: 'process',
    label: 'Process and flags',
    target: 'loan',
    fields: [
      f('instant', 'Instant approval', 'bool'),
      f('preApprovedAvailable', 'Pre-approved offers available', 'bool'),
      f('digitalProcess', 'Fully digital process', 'bool'),
      f('expectedTatHours', 'Expected decision time', 'int', { unit: 'hours', min: 0, max: 8760 }),
      f('disbursalHours', 'Disbursal time', 'int', { unit: 'hours', min: 0, max: 8760 }),
      f('topUpAvailable', 'Top-up available', 'bool'),
      f('balanceTransferEligible', 'Balance transfer accepted', 'bool'),
    ],
  },
  {
    key: 'links',
    label: 'Disclosure links',
    target: 'loan',
    fields: [
      f('kfsUrl', 'Key Fact Statement (KFS) URL', 'url', {
        help: 'https link to the lender KFS template. Required to publish unless a cost illustration can be computed.',
      }),
      f('sampleAgreementUrl', 'Sample loan agreement URL', 'url'),
    ],
  },
];

// ───────────────────────── core insurance fields ─────────────────────────
const HEALTH = ['health', 'critical_illness', 'personal_accident'];
const MOTOR = ['car', 'two_wheeler'];

export const INSURANCE_CORE: FieldSection[] = [
  {
    key: 'cover_terms',
    label: 'Cover, entry age and term',
    target: 'insurance',
    fields: [
      f('policyType', 'Policy type code', 'text', {
        required: true,
        help: 'Short code such as HEALTH, TERM. Prefilled from the category.',
      }),
      f('uin', 'IRDAI UIN', 'text', {
        help: 'Unique Identification Number of the product. Required for health and term.',
      }),
      f('minCoverMinor', 'Minimum cover / sum insured', 'money'),
      f('maxCoverMinor', 'Maximum cover / sum insured', 'money'),
      f('minEntryAge', 'Minimum entry age', 'int', { unit: 'years', min: 0, max: 100 }),
      f('maxEntryAge', 'Maximum entry age', 'int', { unit: 'years', min: 0, max: 100 }),
      f('minTermYears', 'Minimum term', 'int', { unit: 'years', min: 1, max: 100 }),
      f('maxTermYears', 'Maximum term', 'int', { unit: 'years', min: 1, max: 100 }),
      f('premiumFrequencies', 'Premium frequencies', 'list', {
        options: opts(
          ['MONTHLY', 'Monthly'],
          ['QUARTERLY', 'Quarterly'],
          ['HALF_YEARLY', 'Half-yearly'],
          ['YEARLY', 'Yearly'],
          ['SINGLE', 'Single premium'],
        ),
      }),
      f('premiumPaymentTerms', 'Premium payment terms (years)', 'intlist', {
        appliesTo: ['term', 'savings'],
      }),
      f('payoutOptions', 'Payout options', 'list', {
        appliesTo: ['term', 'savings', 'critical_illness'],
        options: opts(
          ['LUMP_SUM', 'Lump sum'],
          ['MONTHLY_INCOME', 'Monthly income'],
          ['LUMP_SUM_PLUS_INCOME', 'Lump sum plus income'],
        ),
      }),
      f('smokerDifferentiated', 'Smoker / non-smoker rates differ', 'bool', {
        appliesTo: ['term'],
      }),
      f('lifelongRenewal', 'Lifelong renewal', 'bool', { appliesTo: HEALTH }),
      f('freeLookDays', 'Free-look period', 'int', { unit: 'days', min: 0, max: 90 }),
    ],
  },
  {
    key: 'claims_quality',
    label: 'Claims record and solvency (insurer-level)',
    target: 'insurance',
    fields: [
      f('claimSettlementRatioBps', 'Claim settlement ratio (CSR)', 'percent', {
        unit: '%',
        help: 'Always give year and source with a CSR; never show one without them.',
      }),
      f('csrYear', 'CSR financial year (start)', 'int', {
        min: 2000,
        max: 2100,
        help: 'Start year, e.g. 2024 for FY 2024-25',
      }),
      f('csrSource', 'CSR source', 'text', { help: 'e.g. IRDAI Annual Report 2023-24' }),
      f('incurredClaimRatioBps', 'Incurred claim ratio', 'percent', { unit: '%' }),
      f('solvencyRatioBps', 'Solvency ratio', 'percent', { unit: '%', max: 100000 }),
    ],
  },
  {
    key: 'benefits_network',
    label: 'Benefits and network',
    target: 'insurance',
    fields: [
      f('networkHospitalCount', 'Network hospitals (cashless)', 'int', {
        min: 0,
        max: 100000,
        appliesTo: HEALTH,
      }),
      f('networkGarageCount', 'Network garages (cashless)', 'int', {
        min: 0,
        max: 100000,
        appliesTo: MOTOR,
      }),
      f('roomRentLimit', 'Room rent limit (short)', 'text', { appliesTo: ['health'] }),
      f('roomRentLimitText', 'Room rent limit (detail)', 'textarea', { appliesTo: ['health'] }),
      f('copayPercent', 'Co-payment', 'int', {
        unit: '%',
        min: 0,
        max: 100,
        appliesTo: ['health', 'critical_illness'],
      }),
      f('deductibleMinor', 'Deductible', 'money', {
        appliesTo: ['health', 'car', 'two_wheeler', 'travel', 'home'],
      }),
      f('waitingPeriodDays', 'Initial waiting period', 'int', {
        unit: 'days',
        min: 0,
        max: 3650,
        appliesTo: ['health', 'critical_illness', 'personal_accident', 'savings', 'term'],
      }),
      f('preHospDays', 'Pre-hospitalisation cover', 'int', {
        unit: 'days',
        min: 0,
        max: 365,
        appliesTo: ['health'],
      }),
      f('postHospDays', 'Post-hospitalisation cover', 'int', {
        unit: 'days',
        min: 0,
        max: 365,
        appliesTo: ['health'],
      }),
      f('dayCareCount', 'Day-care procedures covered', 'int', {
        min: 0,
        max: 2000,
        appliesTo: ['health'],
      }),
      f('restorationBenefit', 'Restoration of sum insured', 'bool', { appliesTo: ['health'] }),
      f('noClaimBonusBps', 'No-claim bonus on sum insured', 'percent', {
        unit: '%',
        appliesTo: ['health'],
      }),
      f('ayushCovered', 'AYUSH treatment covered', 'bool', { appliesTo: ['health'] }),
      f('opdCovered', 'OPD covered', 'bool', { appliesTo: ['health'] }),
      f('maternityCovered', 'Maternity covered', 'bool', { appliesTo: ['health'] }),
      f('ncbBps', 'No-claim bonus (NCB) on own damage', 'percent', { unit: '%', appliesTo: MOTOR }),
      f('zeroDepAvailable', 'Zero depreciation available', 'bool', { appliesTo: MOTOR }),
      f('idvMinMinor', 'IDV from', 'money', { appliesTo: MOTOR }),
      f('idvMaxMinor', 'IDV to', 'money', { appliesTo: MOTOR }),
      f('tripType', 'Trip type', 'enum', {
        appliesTo: ['travel'],
        options: opts(
          ['SINGLE', 'Single trip'],
          ['MULTI_TRIP_ANNUAL', 'Multi-trip annual'],
          ['STUDENT', 'Student'],
          ['DOMESTIC', 'Domestic'],
        ),
      }),
      f('geography', 'Geography covered', 'list', { appliesTo: ['travel'] }),
    ],
  },
  {
    key: 'premium_docs',
    label: 'Premium, documents and exclusions',
    target: 'insurance',
    fields: [
      f('premiumFromMinor', 'Indicative premium from', 'money', {
        help: 'Never a quote. Needs source and date.',
      }),
      f('premiumSource', 'Premium source', 'text'),
      f('premiumAsOf', 'Premium as of', 'date'),
      f('premiumNote', 'Premium note', 'textarea'),
      f('exclusions', 'Exclusions', 'list', { required: false, help: 'Required to publish.' }),
      f('addOns', 'Add-ons', 'list', {
        help: 'One per line. Optional extras the buyer can add (riders with their own rows are listed in the Riders tab).',
      }),
      f('claimProcess', 'Claim process', 'textarea'),
      f('renewalTerms', 'Renewal terms', 'textarea'),
      f('brochureUrl', 'Brochure URL', 'url'),
      f('policyWordingUrl', 'Policy wording URL', 'url'),
    ],
  },
];

// ───────────────────────── per-category details ─────────────────────────
const yn = (key: string, label: string, help?: string): FieldDef =>
  f(key, label, 'bool', help ? { help } : {});

const LOAN_DETAILS: Record<LoanSchemaKey, FieldDef[]> = {
  personal: [
    yn('salaryAccountPreferred', 'Salary account with lender preferred'),
    f('minNetSalaryTier1Minor', 'Minimum net salary, metro (tier 1)', 'money'),
    f('minNetSalaryTier2Minor', 'Minimum net salary, other cities', 'money'),
    f('useOfFunds', 'Permitted use of funds', 'list', {
      options: opts(
        ['WEDDING', 'Wedding'],
        ['MEDICAL', 'Medical'],
        ['TRAVEL', 'Travel'],
        ['HOME_RENOVATION', 'Home renovation'],
        ['DEBT_CONSOLIDATION', 'Debt consolidation'],
        ['ANY', 'Any lawful purpose'],
      ),
    }),
    yn('loanInsuranceOption', 'Loan protection insurance offered'),
    yn('partPrepaymentAllowed', 'Part-prepayment allowed'),
  ],
  home: [
    f('propertyTypes', 'Property types financed', 'list', {
      required: true,
      options: opts(
        ['READY', 'Ready to move'],
        ['UNDER_CONSTRUCTION', 'Under construction'],
        ['PLOT', 'Plot'],
        ['CONSTRUCTION', 'Self construction'],
        ['RENOVATION', 'Renovation'],
        ['EXTENSION', 'Extension'],
      ),
    }),
    f('ltvUpTo30LBps', 'LTV for loans up to 30 lakh', 'percent', { unit: '%' }),
    f('ltv30To75LBps', 'LTV for loans 30 to 75 lakh', 'percent', { unit: '%' }),
    f('ltvAbove75LBps', 'LTV for loans above 75 lakh', 'percent', { unit: '%' }),
    yn('pmayEligible', 'PMAY interest subsidy supported'),
    yn('womenBorrowerBenefit', 'Concession for women borrowers'),
    yn('firstTimeBuyerBenefit', 'Concession for first-time buyers'),
    f('variants', 'Variants', 'list', {
      options: opts(
        ['STEP_UP', 'Step-up EMI'],
        ['FLEXI', 'Flexi'],
        ['OVERDRAFT', 'Home loan overdraft'],
      ),
    }),
    f('legalTechnicalChargesNote', 'Legal and technical charges', 'textarea'),
    f('approvedProjectsNote', 'Approved projects / builder tie-ups', 'textarea'),
  ],
  lap: [
    f('propertyTypes', 'Property types accepted', 'list', {
      required: true,
      options: opts(
        ['RESIDENTIAL', 'Residential'],
        ['COMMERCIAL', 'Commercial'],
        ['INDUSTRIAL', 'Industrial'],
      ),
    }),
    f('occupancy', 'Occupancy', 'list', {
      options: opts(['SELF_OCCUPIED', 'Self-occupied'], ['RENTED', 'Rented']),
    }),
    f('valuationProcess', 'Valuation process', 'textarea'),
    f('purposes', 'Permitted purposes', 'list'),
    yn('noItrVariant', 'Variant without ITR available'),
  ],
  business: [
    f('constitutions', 'Eligible constitutions', 'list', {
      options: opts(
        ['PROPRIETORSHIP', 'Proprietorship'],
        ['PARTNERSHIP', 'Partnership'],
        ['PRIVATE_LIMITED', 'Private limited'],
        ['LLP', 'LLP'],
        ['PUBLIC_LIMITED', 'Public limited'],
      ),
    }),
    f('itrYearsRequired', 'ITR years required', 'int', { min: 0, max: 10 }),
    yn('gstRequired', 'GST registration required'),
    f('minAnnualProfitMinor', 'Minimum annual profit', 'money'),
    f('collateralFreeLimitMinor', 'Collateral-free limit', 'money'),
    yn('cgtmseCovered', 'CGTMSE cover'),
    f('repaymentMode', 'Repayment mode', 'enum', {
      options: opts(['MONTHLY', 'Monthly'], ['WEEKLY', 'Weekly'], ['DAILY', 'Daily']),
    }),
    yn('seasonalRepayment', 'Seasonal repayment structure'),
    f('industryRestrictions', 'Industry restrictions', 'textarea'),
  ],
  education: [
    f('destination', 'Study destination', 'enum', {
      required: true,
      options: opts(
        ['DOMESTIC', 'Domestic'],
        ['ABROAD', 'Abroad'],
        ['BOTH', 'Domestic and abroad'],
      ),
    }),
    f('courseTypes', 'Course types', 'list'),
    f('instituteCategories', 'Institute categories', 'list'),
    f('collateralThresholdMinor', 'Loan amount above which collateral is needed', 'money'),
    yn('taxBenefit80E', 'Interest deduction under section 80E applies'),
    yn('coApplicantRequired', 'Co-applicant required'),
    f('countries', 'Countries covered', 'list'),
    f('interestSubsidySchemes', 'Interest subsidy schemes', 'list'),
  ],
  car: [
    f('vehicleCondition', 'Vehicle condition', 'list', {
      options: opts(['NEW', 'New'], ['USED', 'Used']),
    }),
    f('maxVehicleAgeAtEndYears', 'Maximum vehicle age at loan end', 'int', {
      unit: 'years',
      min: 0,
      max: 30,
    }),
    f('onRoadFundingBps', 'Maximum funding of on-road price', 'percent', { unit: '%' }),
    f('minDownPaymentBps', 'Minimum down payment', 'percent', { unit: '%' }),
    yn('balloonEmiAvailable', 'Balloon EMI option'),
    yn('stepUpEmiAvailable', 'Step-up EMI option'),
    f('dealerTieUps', 'Dealer tie-ups', 'list'),
    yn('insuranceBundling', 'Insurance bundling offered'),
  ],
  two_wheeler: [
    f('vehicleCondition', 'Vehicle condition', 'list', {
      options: opts(['NEW', 'New'], ['USED', 'Used']),
    }),
    f('maxVehicleAgeAtEndYears', 'Maximum vehicle age at loan end', 'int', {
      unit: 'years',
      min: 0,
      max: 30,
    }),
    f('onRoadFundingBps', 'Maximum funding of on-road price', 'percent', { unit: '%' }),
    f('minDownPaymentBps', 'Minimum down payment', 'percent', { unit: '%' }),
    f('dealerTieUps', 'Dealer tie-ups', 'list'),
    yn('insuranceBundling', 'Insurance bundling offered'),
  ],
  gold: [
    f('purityMinKarat', 'Minimum gold purity', 'int', { unit: 'karat', min: 18, max: 24 }),
    f('purityMaxKarat', 'Maximum gold purity', 'int', { unit: 'karat', min: 18, max: 24 }),
    f('repaymentModes', 'Repayment modes', 'list', {
      required: true,
      options: opts(['BULLET', 'Bullet'], ['EMI', 'EMI'], ['INTEREST_ONLY', 'Interest-only']),
    }),
    f('valuationNote', 'Valuation process', 'textarea'),
    f('safeKeepingNote', 'Safe-keeping and insurance of gold', 'textarea'),
    f('releaseProcess', 'Release process', 'textarea'),
    f('perGramRateNote', 'Per-gram rate slabs (text)', 'textarea'),
  ],
  securities: [
    f('eligibleInstruments', 'Eligible instruments', 'list', {
      required: true,
      options: opts(
        ['MUTUAL_FUNDS', 'Mutual funds'],
        ['SHARES', 'Shares'],
        ['BONDS', 'Bonds'],
        ['FIXED_DEPOSITS', 'Fixed deposits'],
        ['INSURANCE_POLICIES', 'Insurance policies'],
      ),
    }),
    f('ltvEquityBps', 'LTV on equity', 'percent', { unit: '%' }),
    f('ltvDebtBps', 'LTV on debt instruments', 'percent', { unit: '%' }),
    f('facilityTypes', 'Facility', 'list', {
      options: opts(['TERM', 'Term loan'], ['OVERDRAFT', 'Overdraft']),
    }),
    f('marginCallRules', 'Margin-call rules', 'textarea'),
  ],
  balance_transfer: [
    f('minSeasoningEmis', 'Minimum EMIs already paid', 'int', { required: true, min: 0, max: 120 }),
    f('minOutstandingMinor', 'Minimum outstanding', 'money'),
    f('maxOutstandingMinor', 'Maximum outstanding', 'money'),
    f('sourceLoanTypes', 'Loan types accepted for transfer', 'list'),
    yn('topUpOnTransfer', 'Top-up on transfer'),
    f('foreclosureImpactNote', 'Foreclosure charge impact', 'textarea'),
  ],
  credit_card: [
    f('network', 'Card network', 'enum', {
      required: true,
      options: opts(
        ['VISA', 'Visa'],
        ['MASTERCARD', 'Mastercard'],
        ['RUPAY', 'RuPay'],
        ['AMEX', 'American Express'],
        ['DINERS', 'Diners Club'],
      ),
    }),
    f('tier', 'Card tier', 'text'),
    f('joiningFeeMinor', 'Joining fee', 'money'),
    f('annualFeeMinor', 'Annual fee', 'money'),
    f('feeWaiverRule', 'Fee waiver rule', 'textarea'),
    f('rewardRateNote', 'Rewards', 'textarea'),
    f('loungeAccess', 'Lounge access', 'text'),
    yn('fuelSurchargeWaiver', 'Fuel surcharge waiver'),
    yn('emiConversion', 'EMI conversion'),
    f('interestFreeDays', 'Interest-free days', 'int', { unit: 'days', min: 0, max: 90 }),
    yn('securedCard', 'Secured card'),
    f('coBrand', 'Co-brand partner', 'text'),
    f('bestFor', '"Best for" tags', 'list'),
  ],
};

const INSURANCE_DETAILS: Record<InsuranceSchemaKey, FieldDef[]> = {
  health: [
    f('planVariant', 'Plan variant', 'enum', {
      required: true,
      options: opts(
        ['INDIVIDUAL', 'Individual'],
        ['FAMILY_FLOATER', 'Family floater'],
        ['SENIOR', 'Senior citizen'],
        ['TOP_UP', 'Top-up'],
        ['SUPER_TOP_UP', 'Super top-up'],
      ),
    }),
    f('initialWaitingDays', 'Initial waiting period', 'int', { unit: 'days', min: 0, max: 365 }),
    f('pedWaitingMonths', 'Pre-existing disease waiting period', 'int', {
      unit: 'months',
      min: 0,
      max: 96,
    }),
    f('specificDiseaseWaitingMonths', 'Specific disease waiting period', 'int', {
      unit: 'months',
      min: 0,
      max: 96,
    }),
    f('maternityWaitingMonths', 'Maternity waiting period', 'int', {
      unit: 'months',
      min: 0,
      max: 96,
    }),
    f('subLimits', 'Sub-limits (cataract, joints, ...)', 'textarea'),
    f('cumulativeBonusMaxBps', 'Maximum cumulative bonus', 'percent', { unit: '%' }),
    yn('healthCheckups', 'Annual health check-up'),
    f('ambulanceCoverMinor', 'Ambulance cover', 'money'),
    yn('domiciliary', 'Domiciliary treatment'),
    yn('zonePricing', 'Zone-based pricing'),
    yn('globalCover', 'Global cover'),
    yn('mentalHealthCovered', 'Mental health covered'),
    yn('organDonorCovered', 'Organ donor expenses covered'),
    yn('consumablesCovered', 'Consumables covered'),
    f('claimsTatHours', 'Typical claim settlement time', 'int', {
      unit: 'hours',
      min: 0,
      max: 8760,
    }),
  ],
  term: [
    f('planVariants', 'Plan variants', 'list', {
      required: true,
      options: opts(
        ['LIFE', 'Life cover'],
        ['LIFE_PLUS', 'Life plus'],
        ['RETURN_OF_PREMIUM', 'Return of premium'],
        ['INCREASING_COVER', 'Increasing cover'],
        ['DECREASING_COVER', 'Decreasing cover'],
        ['WHOLE_LIFE', 'Whole life'],
      ),
    }),
    f('premiumPaymentTypes', 'Premium payment types', 'list', {
      options: opts(['SINGLE', 'Single'], ['LIMITED', 'Limited pay'], ['REGULAR', 'Regular pay']),
    }),
    yn('nriCoverAvailable', 'NRI cover available'),
    f('medicalUnderwritingNote', 'Medical underwriting', 'textarea'),
    f('financialUnderwritingNote', 'Financial underwriting', 'textarea'),
    f('taxBenefitNote', 'Tax benefit note', 'textarea'),
  ],
  car: [
    f('planTypes', 'Plan types', 'list', {
      required: true,
      options: opts(
        ['COMPREHENSIVE', 'Comprehensive'],
        ['THIRD_PARTY', 'Third-party only'],
        ['OWN_DAMAGE', 'Own damage only'],
      ),
    }),
    f('availableAddOns', 'Add-ons available', 'list', {
      options: opts(
        ['ENGINE_PROTECT', 'Engine protect'],
        ['RETURN_TO_INVOICE', 'Return to invoice'],
        ['CONSUMABLES', 'Consumables'],
        ['ROADSIDE_ASSISTANCE', 'Roadside assistance'],
        ['KEY_REPLACEMENT', 'Key replacement'],
        ['NCB_PROTECT', 'NCB protect'],
        ['PASSENGER_COVER', 'Passenger cover'],
      ),
    }),
    yn('paOwnerDriverIncluded', 'Personal accident cover for owner-driver'),
    yn('breakInPolicy', 'Break-in policies accepted'),
    f('claimTatDays', 'Typical claim settlement time', 'int', { unit: 'days', min: 0, max: 365 }),
    f('inspectionNote', 'Inspection rules', 'textarea'),
  ],
  two_wheeler: [
    f('planTypes', 'Plan types', 'list', {
      required: true,
      options: opts(
        ['COMPREHENSIVE', 'Comprehensive'],
        ['THIRD_PARTY', 'Third-party only'],
        ['OWN_DAMAGE', 'Own damage only'],
      ),
    }),
    f('availableAddOns', 'Add-ons available', 'list', {
      options: opts(
        ['ZERO_DEP', 'Zero depreciation'],
        ['ROADSIDE_ASSISTANCE', 'Roadside assistance'],
        ['CONSUMABLES', 'Consumables'],
        ['NCB_PROTECT', 'NCB protect'],
        ['PILLION_COVER', 'Pillion rider cover'],
      ),
    }),
    yn('paOwnerDriverIncluded', 'Personal accident cover for owner-driver'),
    yn('breakInPolicy', 'Break-in policies accepted'),
    f('claimTatDays', 'Typical claim settlement time', 'int', { unit: 'days', min: 0, max: 365 }),
  ],
  travel: [
    f('medicalCoverMaxMinor', 'Maximum medical cover', 'money'),
    yn('tripDelayCovered', 'Trip delay'),
    yn('tripCancellationCovered', 'Trip cancellation'),
    yn('baggageLossCovered', 'Baggage loss'),
    yn('passportLossCovered', 'Passport loss'),
    yn('adventureSportsCovered', 'Adventure sports'),
    yn('preExistingCovered', 'Pre-existing conditions'),
    yn('studentPlan', 'Student plan'),
    yn('visaCompliantLetter', 'Visa-compliant cover letter'),
    f('claimHelpline', 'Claim helpline', 'text'),
  ],
  home: [
    yn('structureCover', 'Structure cover'),
    yn('contentsCover', 'Contents cover'),
    yn('naturalCalamityCovered', 'Natural calamity'),
    yn('theftCovered', 'Theft'),
    yn('tenantPlan', 'Tenant plan available'),
    f('locationsNote', 'Locations covered', 'textarea'),
  ],
  personal_accident: [
    yn('accidentalDeathCovered', 'Accidental death'),
    yn('permanentDisabilityCovered', 'Permanent disability'),
    yn('temporaryDisabilityCovered', 'Temporary disability'),
    yn('medicalExpensesCovered', 'Accident medical expenses'),
    f('occupationNote', 'Occupation restrictions', 'textarea'),
  ],
  critical_illness: [
    f('illnessesCovered', 'Number of illnesses covered', 'int', {
      required: true,
      min: 1,
      max: 200,
    }),
    f('illnessList', 'Illnesses covered', 'list'),
    f('survivalPeriodDays', 'Survival period', 'int', { unit: 'days', min: 0, max: 365 }),
    f('payoutType', 'Payout type', 'enum', {
      options: opts(
        ['LUMP_SUM', 'Lump sum'],
        ['INCOME', 'Income'],
        ['LUMP_SUM_PLUS_INCOME', 'Lump sum plus income'],
      ),
    }),
  ],
  savings: [
    f('returnType', 'Return type', 'enum', {
      required: true,
      options: opts(['GUARANTEED', 'Guaranteed'], ['MARKET_LINKED', 'Market-linked']),
    }),
    f('lockInYears', 'Lock-in', 'int', { unit: 'years', min: 0, max: 60 }),
    f('surrenderValueNote', 'Surrender value', 'textarea'),
    f('chargesNote', 'Charges', 'textarea'),
    f('taxTreatmentNote', 'Tax treatment', 'textarea'),
    f('illustrationNote', 'Benefit illustration note (IRDAI-prescribed rates only)', 'textarea', {
      help: 'Do not present returns beyond IRDAI-prescribed illustration rates.',
    }),
  ],
};

// ───────────────────────── API ─────────────────────────
function appliesTo(def: FieldDef, schemaKey: string | null): boolean {
  return !def.appliesTo || (schemaKey !== null && def.appliesTo.includes(schemaKey));
}

export function detailFields(vertical: string, schemaKey: string | null): FieldDef[] {
  if (!schemaKey) return [];
  if (vertical === 'LOAN') return LOAN_DETAILS[schemaKey as LoanSchemaKey] ?? [];
  if (vertical === 'INSURANCE') return INSURANCE_DETAILS[schemaKey as InsuranceSchemaKey] ?? [];
  return [];
}

export interface CategoryFieldSchema {
  categoryKey: string;
  vertical: string;
  schemaKey: string | null;
  defaultType: string | null;
  sections: FieldSection[];
}

/** Everything the admin form and public pages need to render a category. */
export function describeCategory(categoryKey: string, vertical: string): CategoryFieldSchema {
  const schemaKey = resolveSchemaKey(categoryKey, vertical);
  const core = vertical === 'LOAN' ? LOAN_CORE : vertical === 'INSURANCE' ? INSURANCE_CORE : [];
  const sections: FieldSection[] = core
    .map((s) => ({ ...s, fields: s.fields.filter((d) => appliesTo(d, schemaKey)) }))
    .filter((s) => s.fields.length > 0);
  const details = detailFields(vertical, schemaKey);
  if (details.length)
    sections.push({
      key: 'category_details',
      label: schemaKey ? `${schemaKey.replace(/_/g, ' ')} specifics` : 'Category specifics',
      target: 'categoryDetails',
      fields: details,
    });
  return {
    categoryKey,
    vertical,
    schemaKey,
    defaultType: schemaKey ? (DEFAULT_TYPE[`${vertical}:${schemaKey}`] ?? null) : null,
    sections,
  };
}

/** Compact label map used by public pages: { key, label, type, unit, target, options }. */
export function publicFieldLabels(categoryKey: string, vertical: string) {
  return describeCategory(categoryKey, vertical).sections.flatMap((s) =>
    s.fields.map((d) => ({
      key: d.key,
      label: d.label,
      type: d.type,
      unit: d.unit ?? null,
      target: s.target,
      options: d.options ?? null,
    })),
  );
}

const optional = <T extends z.ZodType>(t: T) =>
  z.preprocess((v) => (v === null || v === '' ? undefined : v), t.optional());

function zodFor(d: FieldDef): z.ZodType {
  switch (d.type) {
    case 'text':
      return optional(z.string().trim().max(300));
    case 'textarea':
      return optional(z.string().trim().max(3000));
    case 'url':
      return optional(
        z
          .string()
          .max(500)
          .refine((s) => {
            try {
              const u = new URL(s);
              return (
                u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.')
              );
            } catch {
              return false;
            }
          }, 'must be an https:// URL'),
      );
    case 'date':
      return optional(z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'must be a date'));
    case 'bool':
      return optional(z.boolean());
    case 'int':
      return optional(
        z
          .number()
          .int()
          .min(d.min ?? 0)
          .max(d.max ?? 1_000_000),
      );
    case 'money':
      return optional(
        z
          .number()
          .int()
          .min(0)
          .max(d.max ?? MONEY_MAX),
      );
    case 'percent':
      return optional(
        z
          .number()
          .int()
          .min(d.min ?? 0)
          .max(d.max ?? 10000),
      );
    case 'enum':
      return optional(z.enum((d.options ?? []).map((o) => o.value) as [string, ...string[]]));
    case 'list': {
      const item = d.options?.length
        ? z.enum(d.options.map((o) => o.value) as [string, ...string[]])
        : z.string().trim().min(1).max(200);
      return optional(z.array(item).max(60));
    }
    case 'intlist':
      return optional(z.array(z.number().int().min(0).max(100)).max(30));
  }
}

const zodCache = new Map<string, z.ZodType>();
function detailsSchema(vertical: string, schemaKey: string | null): z.ZodType {
  const ck = `${vertical}:${schemaKey}`;
  let s = zodCache.get(ck);
  if (!s) {
    const shape: Record<string, z.ZodType> = {};
    for (const d of detailFields(vertical, schemaKey)) shape[d.key] = zodFor(d);
    s = z.object(shape).strict();
    zodCache.set(ck, s);
  }
  return s;
}

export interface ValidatedDetails {
  ok: boolean;
  value: Record<string, unknown>;
  errors: string[];
}

/** Validates (and normalises) `categoryDetails` for a category; unknown keys are rejected. */
export function validateCategoryDetails(
  categoryKey: string,
  vertical: string,
  input: unknown,
): ValidatedDetails {
  const raw = input === undefined || input === null ? {} : input;
  if (typeof raw !== 'object' || Array.isArray(raw))
    return { ok: false, value: {}, errors: ['categoryDetails must be an object'] };
  const schemaKey = resolveSchemaKey(categoryKey, vertical);
  const r = detailsSchema(vertical, schemaKey).safeParse(raw);
  if (!r.success)
    return {
      ok: false,
      value: {},
      errors: r.error.issues.map((i) => {
        const key = String(i.path[0] ?? '');
        const label = detailFields(vertical, schemaKey).find((d) => d.key === key)?.label ?? key;
        return `categoryDetails.${key || 'value'} (${label}): ${i.message}`;
      }),
    };
  const value: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r.data as Record<string, unknown>))
    if (v !== undefined) value[k] = v;
  return { ok: true, value, errors: [] };
}

const present = (v: unknown): boolean =>
  v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0) && v !== '';

/** Labels of required (publish-time) fields that are not filled in. */
export function missingRequired(
  categoryKey: string,
  vertical: string,
  core: Record<string, unknown> | null | undefined,
  details: Record<string, unknown> | null | undefined,
): string[] {
  const schemaKey = resolveSchemaKey(categoryKey, vertical);
  const out: string[] = [];
  for (const s of describeCategory(categoryKey, vertical).sections) {
    const src = s.target === 'categoryDetails' ? details : core;
    for (const d of s.fields) if (d.required && !present(src?.[d.key])) out.push(d.label);
  }
  void schemaKey;
  return out;
}
