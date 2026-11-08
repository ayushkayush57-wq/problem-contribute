import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z, ZodType } from 'zod';
import { Public } from '../../common/decorators/auth.decorators';
import { SettingsService } from '../settings/settings.service';
import { LIMITS } from './calculators';
import {
  debtConsolidation,
  emiVsRent,
  foreclosure,
  gstFee,
  healthCover,
  HealthModel,
  homeEligibility,
  humanLifeValue,
  loanComparison,
  motorIdv,
  MotorModel,
  prepayment,
  stepUp,
  TaxConfig,
  taxBenefit,
} from './calculators.tools';

const MONEY = LIMITS.maxPrincipalMinor;
const money = (min = 0) => z.number().int().min(min).max(MONEY);
const rate = z.number().int().min(0).max(LIMITS.maxRateBps);
const months = z.number().int().min(1).max(LIMITS.maxTenureMonths);
const flag = z.union([z.literal(0), z.literal(1)]);

// Every body schema is .strict(): unknown properties are rejected (same stance as the class-validator whitelist elsewhere).
const prepaymentS = z
  .object({
    principalMinor: money(1),
    rateBps: rate,
    tenureMonths: months,
    monthsPaid: z.number().int().min(0).max(LIMITS.maxTenureMonths),
    prepaymentMinor: money(1),
    mode: z.enum(['REDUCE_TENURE', 'REDUCE_EMI']),
    prepaymentFeeBps: z.number().int().min(0).max(1000),
  })
  .strict();
const foreclosureS = z
  .object({
    principalMinor: money(1),
    rateBps: rate,
    tenureMonths: months,
    monthsPaid: z.number().int().min(0).max(LIMITS.maxTenureMonths),
    foreclosureChargeBps: z.number().int().min(0).max(1000),
    floatingRateIndividual: flag,
    otherChargesMinor: money(),
  })
  .strict();
const loanS = z
  .object({
    label: z.string().max(40).optional(),
    principalMinor: money(1),
    rateBps: rate,
    tenureMonths: months,
    processingFeeBps: z.number().int().min(0).max(1000),
    otherFeesMinor: money(),
  })
  .strict();
const compareS = z.object({ loans: z.array(loanS).min(2).max(3) }).strict();
const homeS = z
  .object({
    age: z.number().int().min(18).max(70),
    monthlyIncomeMinor: money(1),
    coApplicantIncomeMinor: money(),
    existingEmiMinor: money(),
    foirPercent: z.number().min(10).max(80),
    rateBps: rate,
    tenureMonths: months,
    propertyValueMinor: money(1).nullable().optional(),
  })
  .strict();
const taxS = z
  .object({
    taxableIncomeBeforeMinor: money(),
    principalRepaidMinor: money(),
    other80cMinor: money(),
    homeLoanInterestMinor: money(),
    selfOccupied: flag,
    educationLoanInterestMinor: money(),
  })
  .strict();
const debtS = z.object({ balanceMinor: money(1), rateBps: rate, remainingMonths: months }).strict();
const consolidationS = z
  .object({
    debts: z.array(debtS).min(1).max(3),
    newRateBps: rate,
    newTenureMonths: months,
    processingFeeBps: z.number().int().min(0).max(1000),
  })
  .strict();
const rentS = z
  .object({
    propertyPriceMinor: money(1),
    downPaymentMinor: money(),
    loanRateBps: rate,
    tenureMonths: months,
    monthlyRentMinor: money(),
    rentIncreaseBps: z.number().int().min(0).max(3000),
    appreciationBps: z.number().int().min(0).max(3000),
    upkeepBpsOfPricePerYear: z.number().int().min(0).max(1000),
    investmentReturnBps: z.number().int().min(0).max(3000),
    horizonYears: z.number().int().min(1).max(40),
  })
  .strict();
const stepS = z
  .object({
    principalMinor: money(1),
    rateBps: rate,
    tenureMonths: months,
    stepUpBps: z.number().int().min(0).max(2500),
    interestOnlyMonths: z.number().int().min(0).max(120),
  })
  .strict();
const healthS = z
  .object({
    cityTier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    adults: z.number().int().min(1).max(6),
    children: z.number().int().min(0).max(6),
    eldestAge: z.number().int().min(18).max(90),
    employerCoverMinor: money(),
  })
  .strict();
const hlvS = z
  .object({
    age: z.number().int().min(18).max(70),
    retirementAge: z.number().int().min(19).max(75),
    annualIncomeMinor: money(1),
    personalExpensePercent: z.number().min(0).max(90),
    incomeGrowthBps: z.number().int().min(0).max(2000),
    discountRateBps: z.number().int().min(0).max(2000),
    liabilitiesMinor: money(),
    goalsMinor: money(),
    existingCoverMinor: money(),
    savingsMinor: money(),
  })
  .strict();
const motorS = z
  .object({
    listedPriceMinor: money(1),
    vehicleAgeMonths: z.number().int().min(0).max(600),
    accessoriesMinor: money(),
    claimFreeYears: z.number().int().min(0).max(20),
    ownDamagePremiumMinor: money(),
  })
  .strict();
const gstS = z
  .object({
    loanAmountMinor: money(1),
    processingFeeBps: z.number().int().min(0).max(1000),
    flatFeeMinor: money(),
    otherFeesMinor: money(),
    feesIncludeGst: flag,
  })
  .strict();

function parse<S extends ZodType>(s: S, body: unknown): z.infer<S> {
  const r = s.safeParse(body);
  if (!r.success)
    throw new BadRequestException(
      r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
    );
  return r.data;
}
const guard = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (e) {
    if (e instanceof RangeError) throw new BadRequestException(e.message);
    throw e;
  }
};

/** E10 calculators. Public, stateless, no PII; config (tax caps, GST, depreciation) is read from admin settings. */
@ApiTags('calculators')
@Public()
@Controller({ path: 'calculators', version: '1' })
export class CalculatorsToolsController {
  constructor(private readonly settings: SettingsService) {}

  @Post('prepayment')
  @HttpCode(200)
  prepay(@Body() b: unknown) {
    return { data: guard(() => prepayment(parse(prepaymentS, b))) };
  }

  @Post('foreclosure')
  @HttpCode(200)
  async fore(@Body() b: unknown) {
    const d = parse(foreclosureS, b);
    const gst = await this.settings.get<number>('calc.gst_on_fees_bps');
    return { data: guard(() => foreclosure(d, gst)) };
  }

  @Post('loan-comparison')
  @HttpCode(200)
  async compare(@Body() b: unknown) {
    const d = parse(compareS, b);
    const gst = await this.settings.get<number>('calc.gst_on_fees_bps');
    return { data: guard(() => loanComparison(d.loans, gst)) };
  }

  @Post('home-loan-eligibility')
  @HttpCode(200)
  home(@Body() b: unknown) {
    const d = parse(homeS, b);
    return {
      data: guard(() =>
        homeEligibility({ ...d, propertyValueMinor: d.propertyValueMinor ?? null }),
      ),
    };
  }

  @Post('tax-benefit')
  @HttpCode(200)
  async tax(@Body() b: unknown) {
    const d = parse(taxS, b);
    const cfg = await this.settings.get<TaxConfig>('calc.tax_old_regime');
    return { data: guard(() => taxBenefit(d, cfg)) };
  }

  @Post('debt-consolidation')
  @HttpCode(200)
  async debt(@Body() b: unknown) {
    const d = parse(consolidationS, b);
    const gst = await this.settings.get<number>('calc.gst_on_fees_bps');
    return { data: guard(() => debtConsolidation(d, gst)) };
  }

  @Post('emi-vs-rent')
  @HttpCode(200)
  rent(@Body() b: unknown) {
    return { data: guard(() => emiVsRent(parse(rentS, b))) };
  }

  @Post('step-up-emi')
  @HttpCode(200)
  step(@Body() b: unknown) {
    return { data: guard(() => stepUp(parse(stepS, b))) };
  }

  @Post('health-cover')
  @HttpCode(200)
  async health(@Body() b: unknown) {
    const d = parse(healthS, b);
    const m = await this.settings.get<HealthModel>('calc.health_cover_model');
    return { data: guard(() => healthCover(d, m)) };
  }

  @Post('hlv')
  @HttpCode(200)
  hlv(@Body() b: unknown) {
    return { data: guard(() => humanLifeValue(parse(hlvS, b))) };
  }

  @Post('motor-idv')
  @HttpCode(200)
  async motor(@Body() b: unknown) {
    const d = parse(motorS, b);
    const m = await this.settings.get<MotorModel>('calc.motor_depreciation');
    return { data: guard(() => motorIdv(d, m)) };
  }

  @Post('gst-fee')
  @HttpCode(200)
  async gst(@Body() b: unknown) {
    const d = parse(gstS, b);
    const gst = await this.settings.get<number>('calc.gst_on_fees_bps');
    return { data: guard(() => gstFee(d, gst)) };
  }
}
