/**
 * Declarative description of the eligibility journeys (PRD 7.2 common steps, 7.3 category fields).
 * The form, the validation (schema.ts) and the API payload are all derived from this one structure.
 * `to` says where an answer goes in the POST /eligibility profile: a top-level profile key, or `details.<key>` for
 * answers that do not affect the engine but are carried into the application so the customer is never asked twice.
 */
export type Values = Record<string, string>;
export type FieldKind = 'text' | 'select' | 'radio' | 'rupees' | 'years' | 'int' | 'percent' | 'date' | 'pincode';
export interface Option { value: string; label: string }
export interface FieldDef {
  name: string;
  label: string;
  kind: FieldKind;
  to: string;
  required?: boolean;
  hint?: string;
  placeholder?: string;
  options?: Option[];
  min?: number;
  max?: number;
  /** shown inside the collapsed "More details (optional)" block of the step */
  advanced?: boolean;
  /** select value is sent as a number */
  number?: boolean;
  /** radio/select value 'YES'/'NO' is sent as a boolean */
  boolean?: boolean;
  autoComplete?: string;
  showIf?: (v: Values) => boolean;
}
export interface StepDef { id: string; title: string; intro?: string; fields: FieldDef[] }
export interface CategoryDef {
  slug: string;
  /** backend ProductCategory.key */
  key: string;
  title: string;
  blurb: string;
  /** default tenure options in months */
  tenures: Option[];
  purposes: Option[];
  steps: StepDef[];
  /** the category's amount is derived from other answers (no "loan amount" question) */
  amountFrom?: 'outstanding';
}

const opt = (...pairs: [string, string][]): Option[] => pairs.map(([value, label]) => ({ value, label }));
const yesNo = opt(['YES', 'Yes'], ['NO', 'No']);
const salaried = (v: Values) => v.employmentType === 'SALARIED';
const selfEmployed = (v: Values) => !!v.employmentType && v.employmentType !== 'SALARIED';

export const EMPLOYMENT: Option[] = opt(['SALARIED', 'Salaried'], ['SELF_EMPLOYED_PROFESSIONAL', 'Self-employed professional (doctor, CA, architect...)'], ['SELF_EMPLOYED_BUSINESS', 'Self-employed business']);
export const EMPLOYER_CATEGORIES: Option[] = opt(['GOVT', 'Government'], ['PSU', 'Public sector (PSU)'], ['MNC', 'Multinational company'], ['LISTED', 'Listed company'], ['PRIVATE_LIMITED', 'Private limited company'], ['OTHER', 'Other']);
const months = (ms: number[]) => ms.map((m) => ({ value: String(m), label: m % 12 === 0 ? `${m / 12} year${m === 12 ? '' : 's'}` : `${m} months` }));

// ───────── common steps ─────────
const loanStep = (amountLabel: string, required = true): StepDef => ({
  id: 'loan', title: 'The loan you want',
  fields: [
    { name: 'amount', label: amountLabel, kind: 'rupees', to: 'amountMinor', required, min: 1_000, hint: 'Type 5,00,000 or 5 lakh or 1.5 cr' },
    { name: 'tenureMonths', label: 'Preferred tenure', kind: 'select', to: 'tenureMonths', number: true, hint: 'Leave blank if you are not sure: we assume a typical tenure and tell you so.' },
    { name: 'purpose', label: 'What is the loan for?', kind: 'select', to: 'purpose' },
  ],
});
const aboutStep: StepDef = {
  id: 'about', title: 'About you',
  intro: 'We use your date of birth and pincode to apply each lender\'s age and area rules. We do not ask for your PAN or Aadhaar here.',
  fields: [
    { name: 'name', label: 'Full name', kind: 'text', to: 'name', required: true, autoComplete: 'name' },
    { name: 'dob', label: 'Date of birth', kind: 'date', to: 'dob', required: true, min: 18, max: 100, hint: 'You must be at least 18.', autoComplete: 'bday' },
    { name: 'gender', label: 'Gender', kind: 'select', to: 'gender', advanced: true, options: opt(['FEMALE', 'Female'], ['MALE', 'Male'], ['OTHER', 'Other']), hint: 'Some lenders have special offers for women applicants.' },
    { name: 'pincode', label: 'Pincode', kind: 'pincode', to: 'pincode', required: true, autoComplete: 'postal-code', hint: '6 digits' },
    { name: 'city', label: 'City', kind: 'text', to: 'city', required: true, autoComplete: 'address-level2' },
  ],
};
const workStep: StepDef = {
  id: 'work', title: 'Work and income',
  fields: [
    { name: 'employmentType', label: 'How do you earn?', kind: 'radio', to: 'employmentType', required: true, options: EMPLOYMENT },
    { name: 'employerName', label: 'Employer name', kind: 'text', to: 'employerName', showIf: salaried, advanced: true },
    { name: 'employerCategory', label: 'Employer type', kind: 'select', to: 'employerCategory', showIf: salaried, options: EMPLOYER_CATEGORIES, hint: 'Lenders often price by employer type.' },
    { name: 'netMonthlyIncome', label: 'Net monthly income (take-home)', kind: 'rupees', to: 'netMonthlyIncomeMinor', required: true, min: 0, showIf: salaried, hint: 'After tax and deductions, e.g. 80,000' },
    { name: 'workExperienceYears', label: 'Total work experience (years)', kind: 'years', to: 'workExperienceMonths', showIf: salaried, min: 0, max: 60 },
    { name: 'netMonthlyIncomeSE', label: 'Average monthly income from your work', kind: 'rupees', to: 'netMonthlyIncomeMinor', showIf: selfEmployed, min: 0, hint: 'Optional if you give your annual profit instead.' },
    { name: 'businessVintageYears', label: 'Years in current profession or business', kind: 'years', to: 'businessVintageMonths', showIf: selfEmployed, min: 0, max: 80, required: true },
    { name: 'annualTurnover', label: 'Annual turnover', kind: 'rupees', to: 'annualTurnoverMinor', showIf: selfEmployed, min: 0 },
    { name: 'annualProfit', label: 'Annual net profit (after tax)', kind: 'rupees', to: 'annualNetProfitMinor', showIf: selfEmployed, min: 0 },
    { name: 'existingEmi', label: 'Total EMIs you pay every month today', kind: 'rupees', to: 'existingEmiMinor', min: 0, hint: 'All loans and credit card EMIs. Enter 0 if none.', required: true },
    { name: 'coApplicantIncome', label: 'Co-applicant monthly income (optional)', kind: 'rupees', to: 'coApplicantMonthlyIncomeMinor', min: 0, advanced: true, hint: 'A spouse or parent who will apply with you.' },
    { name: 'residenceType', label: 'Where do you live?', kind: 'select', to: 'residenceType', advanced: true, options: opt(['OWNED', 'Own house'], ['RENTED', 'Rented'], ['COMPANY_PROVIDED', 'Company provided'], ['PARENTAL', 'With parents']) },
    { name: 'creditScore', label: 'Credit score, if you know it (optional)', kind: 'int', to: 'creditScore', min: 300, max: 900, advanced: true, hint: 'Self-declared: we do not check your credit report here. It only helps us estimate your rate.' },
  ],
};

const PURPOSE_PERSONAL = opt(['MEDICAL', 'Medical'], ['WEDDING', 'Wedding'], ['TRAVEL', 'Travel'], ['HOME_RENOVATION', 'Home renovation'], ['DEBT_CONSOLIDATION', 'Pay off other debt'], ['EDUCATION', 'Education'], ['OTHER', 'Other']);
const PROPERTY_TYPES = opt(['READY_TO_MOVE', 'Ready to move'], ['UNDER_CONSTRUCTION', 'Under construction'], ['PLOT', 'Plot'], ['SELF_CONSTRUCTION', 'Self construction'], ['RENOVATION', 'Renovation or extension']);
const LAP_PROPERTY = opt(['RESIDENTIAL', 'Residential'], ['COMMERCIAL', 'Commercial'], ['INDUSTRIAL', 'Industrial']);

const hasProperty = (v: Values) => v.propertyIdentified === 'YES';

export const CATEGORIES: CategoryDef[] = [
  {
    slug: 'personal', key: 'personal_loan', title: 'Personal loan', blurb: 'Unsecured loan for any personal need.',
    tenures: months([12, 24, 36, 48, 60, 72, 84]), purposes: PURPOSE_PERSONAL,
    steps: [loanStep('Loan amount you need'), aboutStep, {
      ...workStep,
      fields: [...workStep.fields.slice(0, 3),
        { name: 'designation', label: 'Designation', kind: 'text', to: 'details.designation', showIf: salaried, advanced: true },
        { name: 'salaryMode', label: 'How is your salary paid?', kind: 'select', to: 'details.salaryMode', showIf: salaried, advanced: true, options: opt(['BANK_TRANSFER', 'Bank transfer'], ['CHEQUE', 'Cheque'], ['CASH', 'Cash']) },
        ...workStep.fields.slice(3)],
    }],
  },
  {
    slug: 'home', key: 'home_loan', title: 'Home loan', blurb: 'Buy, build or renovate a home.',
    tenures: months([120, 180, 240, 300, 360]), purposes: [],
    steps: [loanStep('Loan amount you need'), aboutStep, workStep, {
      id: 'property', title: 'The property',
      fields: [
        { name: 'propertyIdentified', label: 'Have you identified a property?', kind: 'radio', to: 'details.propertyIdentified', boolean: true, options: yesNo, required: true },
        { name: 'propertyType', label: 'Property type', kind: 'select', to: 'propertyType', options: PROPERTY_TYPES, required: true },
        { name: 'propertyCity', label: 'Property city', kind: 'text', to: 'details.propertyCity', showIf: hasProperty },
        { name: 'propertyValue', label: 'Property value or agreement cost', kind: 'rupees', to: 'propertyValueMinor', min: 100_000, required: true },
        { name: 'downPayment', label: 'Down payment you can make', kind: 'rupees', to: 'downPaymentMinor', min: 0 },
        { name: 'builder', label: 'Builder or project name', kind: 'text', to: 'details.builder', showIf: hasProperty, advanced: true },
        { name: 'firstTimeBuyer', label: 'First home?', kind: 'radio', to: 'details.firstHome', boolean: true, options: yesNo, advanced: true },
      ],
    }],
  },
  {
    slug: 'lap', key: 'loan_against_property', title: 'Loan against property', blurb: 'Borrow against a home or commercial property you own.',
    tenures: months([60, 120, 180, 240]), purposes: opt(['BUSINESS', 'Business need'], ['EDUCATION', 'Education'], ['MEDICAL', 'Medical'], ['WEDDING', 'Wedding'], ['OTHER', 'Other']),
    steps: [loanStep('Loan amount you need'), aboutStep, workStep, {
      id: 'property', title: 'Your property',
      fields: [
        { name: 'propertyType', label: 'Property type', kind: 'select', to: 'propertyType', options: LAP_PROPERTY, required: true },
        { name: 'propertyValue', label: 'Current market value', kind: 'rupees', to: 'propertyValueMinor', min: 100_000, required: true },
        { name: 'ownership', label: 'Ownership', kind: 'select', to: 'details.ownership', options: opt(['SELF', 'Self owned'], ['JOINT', 'Jointly owned']) },
        { name: 'occupancy', label: 'Occupancy', kind: 'select', to: 'details.occupancy', options: opt(['SELF_OCCUPIED', 'Self occupied'], ['RENTED', 'Rented out'], ['VACANT', 'Vacant']) },
        { name: 'existingOnProperty', label: 'Existing loan on this property?', kind: 'radio', to: 'details.existingLoanOnProperty', boolean: true, options: yesNo },
        { name: 'itrAvailable', label: 'Do you file income tax returns?', kind: 'radio', to: 'details.itrAvailable', boolean: true, options: yesNo },
      ],
    }],
  },
  {
    slug: 'business', key: 'business_loan', title: 'Business loan', blurb: 'Working capital and growth funding for your business.',
    tenures: months([12, 24, 36, 48, 60]), purposes: opt(['WORKING_CAPITAL', 'Working capital'], ['EXPANSION', 'Expansion'], ['EQUIPMENT', 'Equipment or machinery'], ['INVENTORY', 'Inventory'], ['OTHER', 'Other']),
    steps: [loanStep('Loan amount you need'), aboutStep, workStep, {
      id: 'business', title: 'Your business',
      fields: [
        { name: 'constitution', label: 'Business type', kind: 'select', to: 'details.constitution', required: true, options: opt(['PROPRIETORSHIP', 'Proprietorship'], ['PARTNERSHIP', 'Partnership'], ['LLP', 'LLP'], ['PRIVATE_LIMITED', 'Private limited'], ['OTHER', 'Other']) },
        { name: 'industry', label: 'Industry', kind: 'text', to: 'details.industry', required: true },
        { name: 'gstRegistered', label: 'GST registered?', kind: 'radio', to: 'details.gstRegistered', boolean: true, options: yesNo, required: true },
        { name: 'itrYears', label: 'Years of income tax returns filed', kind: 'int', to: 'details.itrYears', min: 0, max: 10 },
        { name: 'collateral', label: 'Can you offer collateral?', kind: 'radio', to: 'details.collateralAvailable', boolean: true, options: yesNo, advanced: true },
      ],
    }],
  },
  {
    slug: 'education', key: 'education_loan', title: 'Education loan', blurb: 'Fund studies in India or abroad.',
    tenures: months([60, 84, 120, 180]), purposes: [],
    steps: [loanStep('Loan amount you need'), aboutStep, workStep, {
      id: 'study', title: 'The course',
      fields: [
        { name: 'studyLocation', label: 'Where will you study?', kind: 'radio', to: 'details.studyLocation', options: opt(['INDIA', 'In India'], ['ABROAD', 'Abroad']), required: true },
        { name: 'country', label: 'Country', kind: 'text', to: 'country', showIf: (v) => v.studyLocation === 'ABROAD' },
        { name: 'institute', label: 'Institute and course', kind: 'text', to: 'details.instituteCourse', required: true },
        { name: 'courseFee', label: 'Total course fee', kind: 'rupees', to: 'courseFeeMinor', min: 1_000 },
        { name: 'admission', label: 'Admission status', kind: 'select', to: 'details.admissionStatus', options: opt(['CONFIRMED', 'Confirmed'], ['APPLIED', 'Applied, awaiting result'], ['PLANNING', 'Still planning']) },
        { name: 'collateral', label: 'Can you offer collateral?', kind: 'radio', to: 'details.collateralAvailable', boolean: true, options: yesNo, advanced: true },
      ],
    }],
  },
  {
    slug: 'car', key: 'car_loan', title: 'Car loan', blurb: 'New or used car.',
    tenures: months([12, 24, 36, 48, 60, 72, 84]), purposes: [],
    steps: [loanStep('Loan amount you need (leave blank to use price minus down payment)', false), aboutStep, workStep, vehicleStep('car')],
  },
  {
    slug: 'two-wheeler', key: 'two_wheeler_loan', title: 'Two-wheeler loan', blurb: 'Bike or scooter, new or used.',
    tenures: months([12, 18, 24, 36, 48]), purposes: [],
    steps: [loanStep('Loan amount you need (leave blank to use price minus down payment)', false), aboutStep, workStep, vehicleStep('two-wheeler')],
  },
  {
    slug: 'gold', key: 'gold_loan', title: 'Gold loan', blurb: 'Borrow against gold jewellery.',
    tenures: months([3, 6, 12, 18, 24, 36]), purposes: [],
    steps: [loanStep('Loan amount you need'), aboutStep, workStep, {
      id: 'gold', title: 'Your gold',
      fields: [
        { name: 'goldWeight', label: 'Gold weight (grams)', kind: 'int', to: 'details.goldWeightGrams', min: 1, max: 100_000, required: true },
        { name: 'purity', label: 'Purity', kind: 'select', to: 'details.goldPurity', required: true, options: opt(['18K', '18 carat'], ['20K', '20 carat'], ['22K', '22 carat'], ['24K', '24 carat']) },
        { name: 'goldValue', label: 'Approximate value of your gold (optional)', kind: 'rupees', to: 'collateralValueMinor', min: 0, hint: 'Lenders value gold on the day. This only helps us estimate the amount.' },
        { name: 'repaymentMode', label: 'How would you like to repay?', kind: 'select', to: 'details.repaymentMode', options: opt(['EMI', 'Monthly EMI'], ['BULLET', 'Pay everything at the end'], ['INTEREST_ONLY', 'Pay interest monthly']) },
      ],
    }],
  },
  {
    slug: 'balance-transfer', key: 'balance_transfer', title: 'Balance transfer', blurb: 'Move an existing loan to a lower rate.', amountFrom: 'outstanding',
    tenures: [], purposes: [],
    steps: [aboutStep, workStep, {
      id: 'current', title: 'Your current loan',
      fields: [
        { name: 'currentLender', label: 'Current lender', kind: 'text', to: 'details.currentLender', required: true },
        { name: 'outstanding', label: 'Outstanding principal', kind: 'rupees', to: 'currentOutstandingMinor', min: 10_000, required: true },
        { name: 'currentRate', label: 'Current interest rate (% a year)', kind: 'percent', to: 'currentRateBps', min: 1, max: 40, required: true, hint: 'For example 10.5' },
        { name: 'remainingYears', label: 'Tenure left (years)', kind: 'years', to: 'remainingTenureMonths', min: 0.5, max: 40, required: true },
        { name: 'currentEmi', label: 'Current EMI', kind: 'rupees', to: 'details.currentEmiMinor', min: 0 },
        { name: 'emisPaid', label: 'EMIs paid so far', kind: 'int', to: 'details.emisPaid', min: 0, max: 480 },
      ],
    }],
  },
  {
    slug: 'credit-card', key: 'credit_card', title: 'Credit card', blurb: 'Cards matched to your income and spends.',
    tenures: [], purposes: [], amountFrom: undefined,
    steps: [aboutStep, workStep, {
      id: 'cards', title: 'How you use cards',
      fields: [
        { name: 'existingCards', label: 'Credit cards you hold today', kind: 'int', to: 'details.existingCards', min: 0, max: 30 },
        { name: 'monthlySpend', label: 'Typical monthly card spend', kind: 'rupees', to: 'details.monthlySpendMinor', min: 0 },
        { name: 'preference', label: 'What matters most?', kind: 'select', to: 'details.preference', options: opt(['TRAVEL', 'Travel'], ['FUEL', 'Fuel'], ['SHOPPING', 'Shopping'], ['DINING', 'Dining'], ['LOW_FEES', 'Low fees']) },
      ],
    }],
  },
];

function vehicleStep(kind: 'car' | 'two-wheeler'): StepDef {
  return {
    id: 'vehicle', title: kind === 'car' ? 'The car' : 'The two-wheeler',
    fields: [
      { name: 'condition', label: 'New or used?', kind: 'radio', to: 'details.vehicleCondition', options: opt(['NEW', 'New'], ['USED', 'Used']), required: true },
      { name: 'model', label: 'Make, model and variant', kind: 'text', to: 'details.vehicleModel' },
      { name: 'price', label: 'On-road price', kind: 'rupees', to: 'vehiclePriceMinor', min: 10_000, required: true },
      { name: 'downPayment', label: 'Down payment you can make', kind: 'rupees', to: 'downPaymentMinor', min: 0 },
      { name: 'dealerCity', label: 'Dealer city', kind: 'text', to: 'details.dealerCity', advanced: true },
    ],
  };
}

export const CATEGORY_BY_SLUG = new Map(CATEGORIES.map((c) => [c.slug, c]));
export const slugForCategoryKey = (key: string): string | undefined => CATEGORIES.find((c) => c.key === key)?.slug;

/** Steps for a category, in order; the amount/tenure/purpose options are filled from the category definition. */
export function stepsFor(cat: CategoryDef): StepDef[] {
  return cat.steps.map((s) => ({
    ...s,
    fields: s.fields.map((f) => {
      if (f.name === 'tenureMonths') return { ...f, options: cat.tenures };
      if (f.name === 'purpose') return { ...f, options: cat.purposes };
      return f;
    }).filter((f) => !((f.name === 'tenureMonths' && cat.tenures.length === 0) || (f.name === 'purpose' && cat.purposes.length === 0))),
  }));
}
