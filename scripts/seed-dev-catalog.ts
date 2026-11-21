/**
 * Local development / E2E catalogue ONLY. Refuses to run in production.
 * Every record is labelled "[DEV SAMPLE]" and its dataSource says so. These are NOT real lender or insurer terms:
 * the numbers are realistic in SHAPE (so every UI state can be exercised) but invented. No ratings or claim
 * ratios of any real company are used; sample CSRs are labelled "DEV SAMPLE DATA".
 * Writes directly through Prisma (bypasses maker-checker) so a single dev admin can bootstrap a browsable catalogue.
 *
 * Usage: pnpm seed:dev-catalog            (adds what is missing)
 *        pnpm seed:dev-catalog -- --refresh   (recreates the [DEV SAMPLE] products so they pick up new fields)
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { Prisma } from '../src/generated/prisma/client';

const TAG = '[DEV SAMPLE] ';
const SOURCE = 'DEV SAMPLE DATA - not real provider terms';
const kfs = (slug: string) => `https://dev-sample.example.test/kfs/${slug}.pdf`;

// ── sample providers (4 lenders, 4 insurers) ──
interface Prov {
  publicId: string;
  name: string;
  kind: 'BANK' | 'NBFC' | 'HFC' | 'FINTECH' | 'INSURER';
}
const LENDERS: Prov[] = [
  { publicId: 'prt_devlender01', name: 'Sample Lender', kind: 'BANK' },
  { publicId: 'prt_devlender02', name: 'Sample Finance Co', kind: 'NBFC' },
  { publicId: 'prt_devlender03', name: 'Sample Housing Finance', kind: 'HFC' },
  { publicId: 'prt_devlender04', name: 'Sample Fintech Lending', kind: 'FINTECH' },
];
const INSURERS: Prov[] = [
  { publicId: 'prt_devinsurer1', name: 'Sample Insurer', kind: 'INSURER' },
  { publicId: 'prt_devinsurer2', name: 'Sample Life Assurance', kind: 'INSURER' },
  { publicId: 'prt_devinsurer3', name: 'Sample General Insurance', kind: 'INSURER' },
  { publicId: 'prt_devinsurer4', name: 'Sample Health Insurance Co', kind: 'INSURER' },
];

// ── loans ──
interface LoanSpec {
  cat: string;
  catName: string;
  type: string;
  names: [string, string, string];
  /** rupees */ amount: [number, number];
  rate: [number, number];
  tenure: [number, number];
  feePct: number;
  secured: boolean;
  docs: string[];
  details: Record<string, unknown>;
  loan?: Record<string, unknown>;
  about: string;
}
const KYC = ['PAN card', 'Aadhaar / address proof', 'Passport size photograph'];
const SPECS: LoanSpec[] = [
  { cat: 'personal_loan', catName: 'Personal Loan', type: 'PERSONAL', names: ['Instant Personal Loan', 'Salaried Flex Personal Loan', 'Pay Day Plus Personal Loan'], amount: [50_000, 4_000_000], rate: [1050, 2400], tenure: [12, 84], feePct: 150, secured: false, docs: [...KYC, 'Last 3 salary slips', 'Last 6 months bank statement'], details: { salaryAccountPreferred: true, minNetSalaryTier1Minor: 2_500_000, minNetSalaryTier2Minor: 2_000_000, useOfFunds: ['ANY'], loanInsuranceOption: true, partPrepaymentAllowed: true }, loan: { employmentTypes: ['SALARIED'], minAge: 21, maxAge: 60, minMonthlyIncomeMinor: 2_500_000, minCreditScore: 700, instant: true, digitalProcess: true, expectedTatHours: 24, disbursalHours: 48 }, about: 'unsecured personal loan' },
  { cat: 'home_loan', catName: 'Home Loan', type: 'HOME', names: ['Home Saver Loan', 'Green Home Loan', 'First Home Starter Loan'], amount: [500_000, 75_000_000], rate: [825, 1200], tenure: [60, 360], feePct: 50, secured: true, docs: [...KYC, 'Income proof (salary slips / ITR)', 'Property documents', 'Last 6 months bank statement'], details: { propertyTypes: ['READY', 'UNDER_CONSTRUCTION', 'CONSTRUCTION'], ltvUpTo30LBps: 9000, ltv30To75LBps: 8000, ltvAbove75LBps: 7500, pmayEligible: true, womenBorrowerBenefit: true, firstTimeBuyerBenefit: true, variants: ['STEP_UP', 'FLEXI'] }, loan: { rateType: 'FLOATING', benchmark: 'EBLR', employmentTypes: ['SALARIED', 'SELF_EMPLOYED'], minAge: 21, maxAge: 65, maxAgeAtMaturity: 70, maxLtvBps: 9000, prepaymentPolicy: 'FREE', topUpAvailable: true, balanceTransferEligible: true, digitalProcess: true, expectedTatHours: 72 }, about: 'home purchase and construction loan' },
  { cat: 'loan_against_property', catName: 'Loan Against Property', type: 'LAP', names: ['Property Plus Loan', 'Self-Occupied LAP', 'Commercial Property Loan'], amount: [500_000, 50_000_000], rate: [950, 1500], tenure: [36, 180], feePct: 100, secured: true, docs: [...KYC, 'Property title documents', 'Income proof', 'Last 12 months bank statement'], details: { propertyTypes: ['RESIDENTIAL', 'COMMERCIAL'], occupancy: ['SELF_OCCUPIED', 'RENTED'], valuationProcess: 'Lender-appointed valuer (DEV SAMPLE text).', purposes: ['Business expansion', 'Education', 'Medical'], noItrVariant: false }, loan: { rateType: 'FLOATING', benchmark: 'RLLR', minAge: 25, maxAge: 65, maxLtvBps: 6500, minBusinessVintageMonths: 36, prepaymentPolicy: 'CHARGEABLE', foreclosureChargeBps: 200 }, about: 'loan against residential or commercial property' },
  { cat: 'business_loan', catName: 'Business Loan', type: 'BUSINESS', names: ['MSME Working Capital Loan', 'Merchant Cash Advance Loan', 'Equipment Growth Loan'], amount: [200_000, 20_000_000], rate: [1200, 2200], tenure: [12, 60], feePct: 200, secured: false, docs: [...KYC, 'GST registration', 'ITR for last 2 years', 'Last 12 months bank statement', 'Business proof'], details: { constitutions: ['PROPRIETORSHIP', 'PARTNERSHIP', 'PRIVATE_LIMITED'], itrYearsRequired: 2, gstRequired: true, minAnnualProfitMinor: 30_000_000, collateralFreeLimitMinor: 200_000_000, cgtmseCovered: true, repaymentMode: 'MONTHLY', seasonalRepayment: false }, loan: { employmentTypes: ['SELF_EMPLOYED'], minAge: 24, maxAge: 65, minBusinessVintageMonths: 24, minTurnoverMinor: 1_000_000_000, minCreditScore: 680, digitalProcess: true, expectedTatHours: 48 }, about: 'working-capital and growth loan for small businesses' },
  { cat: 'education_loan', catName: 'Education Loan', type: 'EDUCATION', names: ['Study Abroad Loan', 'Domestic Higher Education Loan', 'Skill Course Loan'], amount: [300_000, 15_000_000], rate: [950, 1450], tenure: [24, 180], feePct: 100, secured: true, docs: [...KYC, 'Admission letter', 'Fee structure', 'Co-applicant income proof', 'Academic records'], details: { destination: 'ABROAD', courseTypes: ['Masters', 'Undergraduate'], instituteCategories: ['Top ranked', 'Recognised'], collateralThresholdMinor: 750_000_000, taxBenefit80E: true, coApplicantRequired: true, countries: ['Country A', 'Country B'], interestSubsidySchemes: [] }, loan: { rateType: 'FLOATING', benchmark: 'RLLR', moratoriumMonths: 12, minAge: 18, maxAge: 35, maxLtvBps: 10000 }, about: 'education loan with course-period moratorium' },
  { cat: 'car_loan', catName: 'Car Loan', type: 'AUTO', names: ['New Car Loan', 'Used Car Loan', 'EV Car Loan'], amount: [200_000, 10_000_000], rate: [850, 1300], tenure: [12, 84], feePct: 100, secured: true, docs: [...KYC, 'Income proof', 'Last 6 months bank statement', 'Vehicle quotation'], details: { vehicleCondition: ['NEW'], maxVehicleAgeAtEndYears: 10, onRoadFundingBps: 9000, minDownPaymentBps: 1000, balloonEmiAvailable: true, stepUpEmiAvailable: false, dealerTieUps: ['Authorised dealers (DEV SAMPLE)'], insuranceBundling: true }, loan: { rateType: 'REDUCING', minAge: 21, maxAge: 65, maxLtvBps: 9000, prepaymentPolicy: 'CHARGEABLE', foreclosureChargeBps: 300, instant: true, digitalProcess: true }, about: 'car loan with quick disbursal' },
  { cat: 'two_wheeler_loan', catName: 'Two-Wheeler Loan', type: 'TWO_WHEELER', names: ['Bike Quick Loan', 'Scooter Easy EMI', 'Premium Bike Loan'], amount: [30_000, 800_000], rate: [1100, 2200], tenure: [6, 48], feePct: 200, secured: true, docs: [...KYC, 'Income proof', 'Vehicle quotation'], details: { vehicleCondition: ['NEW', 'USED'], maxVehicleAgeAtEndYears: 8, onRoadFundingBps: 8500, minDownPaymentBps: 1500, dealerTieUps: [], insuranceBundling: true }, loan: { rateType: 'FLAT', minAge: 21, maxAge: 60, maxLtvBps: 8500, instant: true, digitalProcess: true, expectedTatHours: 4 }, about: 'two-wheeler financing' },
  { cat: 'gold_loan', catName: 'Gold Loan', type: 'GOLD', names: ['Quick Gold Loan', 'Gold Overdraft Facility', 'Monthly Interest Gold Loan'], amount: [20_000, 5_000_000], rate: [900, 2100], tenure: [3, 36], feePct: 50, secured: true, docs: [...KYC, 'Gold ornaments for valuation'], details: { purityMinKarat: 18, purityMaxKarat: 24, repaymentModes: ['BULLET', 'INTEREST_ONLY'], valuationNote: 'In-branch purity test (DEV SAMPLE text).', safeKeepingNote: 'Stored in vault and insured (DEV SAMPLE text).', releaseProcess: 'Release on full repayment.', perGramRateNote: 'DEV SAMPLE: rate per gram varies daily.' }, loan: { rateType: 'FIXED', minAge: 18, maxAge: 75, maxLtvBps: 7500, prepaymentPolicy: 'FREE', instant: true, expectedTatHours: 1 }, about: 'loan against gold ornaments' },
  { cat: 'loan_against_securities', catName: 'Loan Against Securities', type: 'SECURITIES', names: ['Mutual Fund Backed Loan', 'Shares Overdraft', 'Bond and FD Backed Loan'], amount: [100_000, 20_000_000], rate: [900, 1400], tenure: [12, 36], feePct: 100, secured: true, docs: [...KYC, 'Demat statement', 'Mutual fund statement'], details: { eligibleInstruments: ['MUTUAL_FUNDS', 'SHARES'], ltvEquityBps: 5000, ltvDebtBps: 8000, facilityTypes: ['OVERDRAFT', 'TERM'], marginCallRules: 'Top-up or part-repay if LTV breaches limit (DEV SAMPLE text).' }, loan: { rateType: 'FLOATING', benchmark: 'MCLR', minAge: 21, maxAge: 70, maxLtvBps: 8000, digitalProcess: true }, about: 'overdraft against pledged securities' },
  { cat: 'home_loan_balance_transfer', catName: 'Balance Transfer', type: 'BALANCE_TRANSFER', names: ['Home Loan Switch', 'Top-Up Balance Transfer', 'Salaried Balance Transfer'], amount: [500_000, 50_000_000], rate: [800, 1100], tenure: [36, 300], feePct: 35, secured: true, docs: [...KYC, 'Existing loan statement', 'Foreclosure letter', 'Property documents'], details: { minSeasoningEmis: 12, minOutstandingMinor: 50_000_000, maxOutstandingMinor: 5_000_000_000, sourceLoanTypes: ['Home loan'], topUpOnTransfer: true, foreclosureImpactNote: 'Existing lender charges may apply (DEV SAMPLE text).' }, loan: { rateType: 'FLOATING', benchmark: 'EBLR', minAge: 21, maxAge: 65, topUpAvailable: true, balanceTransferEligible: true, prepaymentPolicy: 'FREE' }, about: 'balance transfer with optional top-up' },
  { cat: 'credit_card', catName: 'Credit Cards', type: 'CREDIT_CARD', names: ['Everyday Rewards Card', 'Travel Plus Card', 'Secured Starter Card'], amount: [30_000, 1_000_000], rate: [3000, 4200], tenure: [1, 1], feePct: 0, secured: false, docs: [...KYC, 'Income proof'], details: { network: 'RUPAY', tier: 'Platinum', joiningFeeMinor: 50_000, annualFeeMinor: 50_000, feeWaiverRule: 'Annual fee waived above a yearly spend threshold (DEV SAMPLE text).', rewardRateNote: 'DEV SAMPLE: reward points on spends.', loungeAccess: '2 per quarter (DEV SAMPLE)', fuelSurchargeWaiver: true, emiConversion: true, interestFreeDays: 48, securedCard: false, coBrand: '', bestFor: ['Everyday spends'] }, loan: { minAge: 21, maxAge: 65, minMonthlyIncomeMinor: 3_000_000, minCreditScore: 720, instant: false, digitalProcess: true }, about: 'credit card (shown here with its revolving APR)' },
];

// ── insurance ──
interface InsSpec {
  cat: string;
  catName: string;
  type: string;
  names: [string, string, string];
  cover: [number, number];
  entry: [number, number];
  term?: [number, number];
  details: Record<string, unknown>;
  ins: Record<string, unknown>;
  riders: [string, string][];
  exclusions: string[];
  docs: string[];
}
const INS: InsSpec[] = [
  { cat: 'health_insurance', catName: 'Health Insurance', type: 'HEALTH', names: ['Family Health Cover', 'Senior Care Health Plan', 'Super Top-Up Health Plan'], cover: [300_000, 10_000_000], entry: [18, 65], details: { planVariant: 'FAMILY_FLOATER', initialWaitingDays: 30, pedWaitingMonths: 36, specificDiseaseWaitingMonths: 24, maternityWaitingMonths: 36, subLimits: 'Cataract and joint replacement have sub-limits (DEV SAMPLE).', healthCheckups: true, domiciliary: true, zonePricing: true, claimsTatHours: 72 }, ins: { copayPercent: 10, roomRentLimit: 'Single private room', preHospDays: 60, postHospDays: 90, dayCareCount: 540, restorationBenefit: true, noClaimBonusBps: 5000, ayushCovered: true, opdCovered: false, maternityCovered: true, lifelongRenewal: true, freeLookDays: 15, networkHospitalCount: 7000, waitingPeriodDays: 30 }, riders: [['critical_illness', 'Critical illness rider'], ['personal_accident', 'Personal accident rider'], ['opd_care', 'OPD care add-on']], exclusions: ['Cosmetic surgery', 'Pre-existing conditions during the waiting period', 'Self-inflicted injury'], docs: ['Proposal form', 'ID proof', 'Medical reports if required'] },
  { cat: 'term_insurance', catName: 'Term Insurance', type: 'TERM', names: ['Pure Term Plan', 'Term Plan with Return of Premium', 'Increasing Cover Term Plan'], cover: [5_000_000, 500_000_000], entry: [18, 65], term: [10, 40], details: { planVariants: ['LIFE', 'RETURN_OF_PREMIUM'], premiumPaymentTypes: ['SINGLE', 'LIMITED', 'REGULAR'], nriCoverAvailable: true, medicalUnderwritingNote: 'Tests depend on age and cover (DEV SAMPLE text).', taxBenefitNote: 'Tax benefits as per prevailing law; consult an adviser.' }, ins: { minPolicyTermYears: 10, premiumPaymentTerms: [5, 10, 20], payoutOptions: ['LUMP_SUM', 'MONTHLY_INCOME'], smokerDifferentiated: true, freeLookDays: 30 }, riders: [['accidental_death', 'Accidental death benefit'], ['waiver_of_premium', 'Waiver of premium'], ['critical_illness', 'Critical illness benefit']], exclusions: ['Suicide within the first year', 'Death due to undisclosed conditions'], docs: ['Proposal form', 'ID and address proof', 'Income proof'] },
  { cat: 'car_insurance', catName: 'Car Insurance', type: 'CAR', names: ['Comprehensive Car Cover', 'Zero Depreciation Car Cover', 'Third-Party Car Cover'], cover: [100_000, 5_000_000], entry: [18, 99], details: { planTypes: ['COMPREHENSIVE'], availableAddOns: ['ENGINE_PROTECT', 'RETURN_TO_INVOICE', 'ROADSIDE_ASSISTANCE', 'NCB_PROTECT'], paOwnerDriverIncluded: true, breakInPolicy: true, claimTatDays: 7, inspectionNote: 'Self-inspection for renewals (DEV SAMPLE text).' }, ins: { ncbBps: 5000, zeroDepAvailable: true, idvMinMinor: 20_000_000, idvMaxMinor: 300_000_000, networkGarageCount: 3500 }, riders: [['engine_protect', 'Engine protect'], ['roadside_assistance', 'Roadside assistance']], exclusions: ['Drunk driving', 'Wear and tear', 'Driving without a valid licence'], docs: ['Registration certificate', 'Previous policy', 'ID proof'] },
  { cat: 'two_wheeler_insurance', catName: 'Two-Wheeler Insurance', type: 'TWO_WHEELER', names: ['Bike Comprehensive Cover', 'Scooter Own-Damage Cover', 'Bike Third-Party Cover'], cover: [20_000, 500_000], entry: [18, 99], details: { planTypes: ['COMPREHENSIVE', 'THIRD_PARTY'], availableAddOns: ['ZERO_DEP', 'ROADSIDE_ASSISTANCE'], paOwnerDriverIncluded: true, breakInPolicy: false, claimTatDays: 5 }, ins: { ncbBps: 5000, zeroDepAvailable: true, idvMinMinor: 2_000_000, idvMaxMinor: 30_000_000, networkGarageCount: 2000 }, riders: [['zero_dep', 'Zero depreciation'], ['pillion_cover', 'Pillion rider cover']], exclusions: ['Riding without helmet-related claims', 'Wear and tear'], docs: ['Registration certificate', 'Previous policy'] },
  { cat: 'travel_insurance', catName: 'Travel Insurance', type: 'TRAVEL', names: ['Single Trip Travel Cover', 'Annual Multi-Trip Cover', 'Student Abroad Cover'], cover: [2_000_000, 50_000_000], entry: [0, 70], details: { medicalCoverMaxMinor: 5_000_000_000, tripDelayCovered: true, tripCancellationCovered: true, baggageLossCovered: true, passportLossCovered: true, adventureSportsCovered: false, preExistingCovered: false, studentPlan: false, visaCompliantLetter: true, claimHelpline: '+91-0000000000 (DEV SAMPLE)' }, ins: { tripType: 'SINGLE', geography: ['Worldwide excluding USA and Canada'], freeLookDays: 15 }, riders: [['adventure_sports', 'Adventure sports cover'], ['trip_cancellation', 'Trip cancellation']], exclusions: ['Travel against medical advice', 'War and terrorism', 'Pre-existing conditions'], docs: ['Passport copy', 'Visa copy', 'Travel itinerary'] },
  { cat: 'home_insurance', catName: 'Home Insurance', type: 'HOME', names: ['Home Structure Cover', 'Home Contents Cover', 'Tenant Home Cover'], cover: [500_000, 50_000_000], entry: [18, 99], details: { structureCover: true, contentsCover: true, naturalCalamityCovered: true, theftCovered: true, tenantPlan: false, locationsNote: 'Residential properties in covered cities (DEV SAMPLE text).' }, ins: { freeLookDays: 15 }, riders: [['jewellery', 'Jewellery cover'], ['electronics', 'Electronics cover']], exclusions: ['Wear and tear', 'Intentional damage'], docs: ['Property documents', 'ID proof'] },
  { cat: 'personal_accident_insurance', catName: 'Personal Accident Insurance', type: 'PERSONAL_ACCIDENT', names: ['Accident Shield', 'Family Accident Cover', 'Income Protect Accident Plan'], cover: [500_000, 20_000_000], entry: [18, 70], details: { accidentalDeathCovered: true, permanentDisabilityCovered: true, temporaryDisabilityCovered: true, medicalExpensesCovered: false, occupationNote: 'Hazardous occupations need loading (DEV SAMPLE text).' }, ins: { freeLookDays: 15 }, riders: [['hospital_cash', 'Hospital cash'], ['education_benefit', 'Child education benefit']], exclusions: ['Self-inflicted injury', 'Participation in hazardous sports unless covered'], docs: ['ID proof', 'Proposal form'] },
  { cat: 'critical_illness_insurance', catName: 'Critical Illness Insurance', type: 'CRITICAL_ILLNESS', names: ['Critical Care 30', 'Critical Care Plus 40', 'Heart and Cancer Cover'], cover: [500_000, 20_000_000], entry: [18, 65], details: { illnessesCovered: 30, illnessList: ['Cancer', 'Heart attack', 'Stroke'], survivalPeriodDays: 30, payoutType: 'LUMP_SUM' }, ins: { waitingPeriodDays: 90, freeLookDays: 15, payoutOptions: ['LUMP_SUM'] }, riders: [['premium_waiver', 'Premium waiver'], ['multi_claim', 'Multi-claim benefit']], exclusions: ['Illness within the waiting period', 'Self-inflicted conditions'], docs: ['Proposal form', 'Medical reports'] },
  { cat: 'savings_insurance', catName: 'Savings and Guaranteed Plans', type: 'SAVINGS', names: ['Guaranteed Income Plan', 'Child Savings Plan', 'Long-Term Savings Plan'], cover: [500_000, 100_000_000], entry: [0, 60], term: [10, 30], details: { returnType: 'GUARANTEED', lockInYears: 5, surrenderValueNote: 'Surrender value after the lock-in (DEV SAMPLE text).', chargesNote: 'Charges are in the benefit illustration (DEV SAMPLE).', taxTreatmentNote: 'Tax treatment as per prevailing law.', illustrationNote: 'Illustrations use IRDAI-prescribed rates only (DEV SAMPLE).' }, ins: { premiumPaymentTerms: [5, 10], payoutOptions: ['LUMP_SUM', 'MONTHLY_INCOME'], freeLookDays: 30, minPolicyTermYears: 10 }, riders: [['accidental_death', 'Accidental death benefit'], ['waiver_of_premium', 'Waiver of premium']], exclusions: ['Suicide within the first year'], docs: ['Proposal form', 'ID proof', 'Income proof'] },
];

const slugOf = (name: string) => `dev-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('seed-dev-catalog must not run in production');
  const refresh = process.argv.includes('--refresh');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const prisma = app.get(PrismaService);
  const admin = await prisma.user.findFirstOrThrow({
    where: { type: 'STAFF' },
    orderBy: { createdAt: 'asc' },
  });
  const now = new Date();

  const cats = new Map<string, string>();
  const catEntries: [string, string, 'LOAN' | 'INSURANCE'][] = [
    ...SPECS.map((s) => [s.cat, s.catName, 'LOAN'] as [string, string, 'LOAN']),
    ...INS.map((s) => [s.cat, s.catName, 'INSURANCE'] as [string, string, 'INSURANCE']),
  ];
  for (const [key, name, vertical] of catEntries) {
    const c = await prisma.productCategory.upsert({
      where: { key },
      update: {},
      create: { key, name, vertical },
    });
    cats.set(key, c.id);
  }

  const partners = new Map<string, string>();
  const mkPartner = async (p: Prov, i: number, type: 'LENDER' | 'INSURER') => {
    const profile = {
      lenderKind: p.kind === 'INSURER' ? ('INSURER' as const) : p.kind,
      description: `${TAG}Illustrative ${type.toLowerCase()} profile for development. Not a real company.`,
      websiteUrl: `https://dev-sample.example.test/${p.publicId}`,
      cities: ['Mumbai', 'Delhi', 'Bengaluru'],
      grievanceOfficerName: 'DEV SAMPLE Grievance Officer',
      grievanceOfficerEmail: `grievance-${p.publicId}@example.test`,
      grievanceOfficerPhone: '+91 00000 00000',
      customerCarePhone: '1800 000 0000',
      customerCareEmail: `care-${p.publicId}@example.test`,
      customerCareUrl: `https://dev-sample.example.test/${p.publicId}/help`,
      ...(type === 'LENDER'
        ? { rbiLicenceNo: `DEV-SAMPLE-RBI-${String(i + 1).padStart(4, '0')}` }
        : { irdaiRegNo: `DEV-SAMPLE-IRDAI-${String(i + 1).padStart(4, '0')}` }),
    };
    const row = await prisma.partner.upsert({
      where: { publicId: p.publicId },
      update: { status: 'APPROVED', ...profile },
      create: {
        publicId: p.publicId,
        legalName: `${TAG}${p.name} Pvt Ltd`,
        displayName: TAG + p.name,
        type,
        status: 'APPROVED',
        coverage: ['IN'],
        approvedAt: now,
        approvedBy: admin.id,
        submittedBy: admin.id,
        ...profile,
      },
    });
    partners.set(p.publicId, row.id);
  };
  for (const [i, p] of LENDERS.entries()) await mkPartner(p, i, 'LENDER');
  for (const [i, p] of INSURERS.entries()) await mkPartner(p, i, 'INSURER');

  // Insurer-level stats: sample CSR rows, clearly not real.
  for (const [i, p] of INSURERS.entries()) {
    const partnerId = partners.get(p.publicId)!;
    for (const year of [2023, 2024]) {
      await prisma.insurerStats.upsert({
        where: { partnerId_year_source: { partnerId, year, source: 'DEV SAMPLE DATA - not a real CSR' } },
        update: {},
        create: {
          partnerId,
          year,
          csrIndividualBps: 9000 + i * 100 + (year - 2023) * 10,
          icrBps: 8000 + i * 50,
          solvencyRatioBps: 20000 + i * 100,
          source: 'DEV SAMPLE DATA - not a real CSR',
          verifiedAt: now,
          verifiedBy: admin.id,
        },
      });
    }
  }

  const base = {
    dataSource: SOURCE,
    isSample: true, // never public: see src/common/sample-products.ts
    lastVerifiedAt: now,
    status: 'PUBLISHED' as const,
    enabled: true,
    publishedAt: now,
    createdBy: admin.id,
    updatedBy: admin.id,
    disclaimers: ['Sample data for development only. Not an offer.'],
  };
  const exists = async (slug: string): Promise<boolean> => {
    const cur = await prisma.product.findUnique({ where: { slug }, select: { id: true, name: true } });
    if (!cur) return false;
    if (refresh && cur.name.startsWith(TAG)) {
      // rate_snapshots is append-only history and references products, so retire the old record instead of deleting it
      const stamp = Date.now().toString(36);
      await prisma.product.update({
        where: { id: cur.id },
        data: { slug: `${slug}-old-${stamp}`, publicId: `prd_old${stamp}${cur.id.slice(0, 8)}`, status: 'ARCHIVED', enabled: false },
      });
      return false;
    }
    return true;
  };

  let order = 0;
  let made = 0;
  for (const [ci, s] of SPECS.entries()) {
    for (let v = 0; v < 3; v++) {
      const name = s.names[v]!;
      const slug = slugOf(name);
      order++;
      if (await exists(slug)) continue;
      const lender = LENDERS[(ci + v) % LENDERS.length]!;
      const minRate = s.rate[0] + v * 60;
      const maxRate = s.rate[1] + v * 60;
      const fee = s.feePct + v * 25;
      const aprMin = minRate + (s.feePct === 0 ? 0 : 120);
      const aprMax = maxRate + (s.feePct === 0 ? 0 : 150);
      const minAmt = BigInt(s.amount[0]) * 100n;
      const maxAmt = BigInt(s.amount[1]) * 100n;
      const mid = minRate + Math.round((maxRate - minRate) / 2 / 25) * 25;
      const fees: Prisma.LoanProductFeeCreateWithoutProductInput[] =
        s.feePct === 0
          ? [
              { kind: 'OTHER', label: 'Joining fee (see card details)', flatMinor: 50_000, gstApplicable: true, sortOrder: 0 },
              { kind: 'LATE_PAYMENT', label: 'Late payment charge', percentBps: 1500, appliesWhen: 'on the unpaid minimum due', gstApplicable: true, sortOrder: 1 },
            ]
          : [
              { kind: 'PROCESSING', label: 'Processing fee', percentBps: fee, minMinor: 100_000, maxMinor: 2_500_000, gstApplicable: true, sortOrder: 0 },
              { kind: 'DOCUMENTATION', label: 'Documentation charge', flatMinor: 99_900, gstApplicable: true, sortOrder: 1 },
              ...(s.secured
                ? ([{ kind: 'VALUATION', label: 'Valuation / technical charge', flatMinor: 250_000, gstApplicable: true, sortOrder: 2 }] as Prisma.LoanProductFeeCreateWithoutProductInput[])
                : []),
              { kind: 'PREPAYMENT', label: 'Prepayment charge', percentBps: v === 0 ? 0 : 200, appliesWhen: v === 0 ? 'floating rate, individual borrower' : 'within first 12 months', gstApplicable: true, sortOrder: 3 },
              { kind: 'LATE_PAYMENT', label: 'Late payment charge', percentBps: 200, appliesWhen: 'per month on the overdue amount', gstApplicable: true, sortOrder: 4 },
              { kind: 'BOUNCE', label: 'Cheque / mandate bounce charge', flatMinor: 50_000, gstApplicable: true, sortOrder: 5 },
            ];
      const slabFrom = new Date('2026-01-01T00:00:00Z');
      const slab = (minScore: number, maxScore: number, rateBps: number, feeBps: number): Prisma.LoanRateSlabCreateWithoutProductInput => ({
        version: 1,
        status: 'ACTIVE',
        effectiveFrom: slabFrom,
        minScore,
        maxScore,
        rateBps,
        feeBps,
        createdBy: admin.id,
        approvedBy: admin.id,
      });
      const p = await prisma.product.create({
        data: {
          ...base,
          slug,
          publicId: `prd_dev${String(order).padStart(3, '0')}`,
          name: TAG + name,
          summary: `${TAG}Illustrative ${s.about} for UI development.`,
          description: `${TAG}This record exists only to exercise the catalogue UI. All terms are invented and carry no meaning.`,
          benefits: ['Digital application', 'Flexible tenure', 'No hidden charges (sample)'],
          documentsRequired: s.docs,
          sortOrder: order,
          categoryId: cats.get(s.cat)!,
          partnerId: partners.get(lender.publicId)!,
          faqs: [
            { q: 'Is this a real offer?', a: 'No. This is development sample data and not a real provider offer.' },
            { q: 'How is the cost illustration calculated?', a: 'Reducing-balance EMI on a sample amount and tenure plus fees and GST. It is indicative only.' },
            { q: 'Can I prepay?', a: v === 0 ? 'Prepayment is free in this sample.' : 'A prepayment charge applies within the first year in this sample.' },
          ],
          loan: {
            create: {
              loanType: s.type,
              minAmountMinor: minAmt,
              maxAmountMinor: maxAmt,
              minRateBps: minRate,
              maxRateBps: maxRate,
              aprBps: aprMin,
              aprMinBps: aprMin,
              aprMaxBps: aprMax,
              minTenureMonths: s.tenure[0],
              maxTenureMonths: s.tenure[1],
              processingFeeBpsMin: fee,
              processingFeeBpsMax: fee + 50,
              employmentTypes: ['SALARIED', 'SELF_EMPLOYED'],
              supportedCities: [],
              kfsUrl: kfs(slug),
              sampleAgreementUrl: `https://dev-sample.example.test/agreement/${slug}.pdf`,
              prepaymentPolicy: v === 0 ? 'FREE' : 'CHARGEABLE',
              categoryDetails: s.details as Prisma.InputJsonValue,
              ...(s.loan as Record<string, unknown>),
            } as Prisma.LoanProductDetailsCreateWithoutProductInput,
          },
          loanFees: { create: fees },
          rateSlabs: {
            create: [slab(750, 900, minRate, fee), slab(700, 749, mid, fee + 25), slab(300, 699, maxRate, fee + 50)],
          },
        },
      });
      await prisma.rateSnapshot.create({
        data: { productId: p.id, partnerId: p.partnerId, categoryId: p.categoryId, rateMinBps: minRate, rateMaxBps: maxRate, source: SOURCE },
      });
      made++;
    }
  }

  for (const [ci, s] of INS.entries()) {
    for (let v = 0; v < 3; v++) {
      const name = s.names[v]!;
      const slug = slugOf(name);
      order++;
      if (await exists(slug)) continue;
      const insurer = INSURERS[(ci + v) % INSURERS.length]!;
      const isHealthOrTerm = s.type === 'HEALTH' || s.type === 'TERM';
      await prisma.product.create({
        data: {
          ...base,
          slug,
          publicId: `prd_dev${String(order).padStart(3, '0')}`,
          name: TAG + name,
          summary: `${TAG}Illustrative ${s.type.toLowerCase().replace(/_/g, ' ')} insurance record.`,
          description: `${TAG}Invented plan data for UI development. Not a real insurance product.`,
          benefits: ['Cashless claims (sample)', 'Online policy issuance (sample)'],
          documentsRequired: s.docs,
          disclaimers: ['Sample data for development only. Insurance is the subject matter of solicitation. This is not a quote.'],
          sortOrder: order,
          categoryId: cats.get(s.cat)!,
          partnerId: partners.get(insurer.publicId)!,
          faqs: [
            { q: 'Is this a real plan?', a: 'No. This is development sample data.' },
            { q: 'Is the premium shown a quote?', a: 'No. A premium needs an insurer quote based on your details.' },
          ],
          insurance: {
            create: {
              policyType: s.type,
              minCoverMinor: BigInt(s.cover[0]) * 100n,
              maxCoverMinor: BigInt(s.cover[1]) * 100n,
              minEntryAge: s.entry[0],
              maxEntryAge: s.entry[1],
              minTermYears: s.term?.[0],
              maxTermYears: s.term?.[1],
              premiumFrequencies: ['MONTHLY', 'YEARLY'],
              premiumNote: 'Premium depends on an insurer quote (DEV SAMPLE).',
              exclusions: s.exclusions,
              claimProcess: 'Intimate the insurer, submit documents, claim assessed (DEV SAMPLE text).',
              renewalTerms: 'Renewable yearly with a grace period (DEV SAMPLE text).',
              addOns: s.riders.map(([, label]) => ({ label })),
              uin: isHealthOrTerm ? `DEVSAMPLE-UIN-${slug.slice(4, 24).toUpperCase()}` : null,
              ...(isHealthOrTerm
                ? {
                    claimSettlementRatioBps: 9000 + ci * 100 + v * 25,
                    csrYear: 2024,
                    csrSource: 'DEV SAMPLE DATA - not a real CSR',
                    incurredClaimRatioBps: 8200 + v * 100,
                  }
                : {}),
              brochureUrl: `https://dev-sample.example.test/brochure/${slug}.pdf`,
              policyWordingUrl: `https://dev-sample.example.test/wording/${slug}.pdf`,
              premiumFromMinor: BigInt(60_000 + ci * 15_000 + v * 20_000),
              premiumSource: 'DEV SAMPLE DATA - not a real premium',
              premiumAsOf: now,
              categoryDetails: s.details as Prisma.InputJsonValue,
              ...s.ins,
            } as Prisma.InsuranceProductDetailsCreateWithoutProductInput,
          },
          riders: {
            create: s.riders.map(([key, label], i) => ({
              key,
              label,
              description: `${TAG}Optional benefit (sample).`,
              optional: true,
              premiumNote: 'Extra premium applies (sample).',
              sortOrder: i,
            })),
          },
        },
      });
      made++;
    }
  }

  // Dev only: make insurance browsable so those screens can be exercised.
  await prisma.systemSetting.upsert({
    where: { key: 'compliance.insurance_distribution_enabled' },
    update: { value: true },
    create: { key: 'compliance.insurance_distribution_enabled', value: true },
  });
  console.log(`dev catalogue seeded (${made} products created${refresh ? ', refreshed' : ''})`);
  await app.close();
}
void main();
