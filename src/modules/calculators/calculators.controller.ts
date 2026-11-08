import { BadRequestException, Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsNumber, Max, Min } from 'class-validator';
import { omit } from '../../common/utils/ids';
import { Public } from '../../common/decorators/auth.decorators';
import {
  affordability,
  balanceTransfer,
  LIMITS,
  schedule,
  termCoverNeed,
  DISCLAIMER,
  CALC_VERSION,
} from './calculators';
import { TOOLS_VERSION } from './calculators.tools';

const MONEY = LIMITS.maxPrincipalMinor;
class LoanDto {
  /** Minor units (paise) */
  @IsInt() @Min(1) @Max(MONEY) principalMinor!: number;
  @IsInt() @Min(0) @Max(LIMITS.maxRateBps) rateBps!: number;
  @IsInt() @Min(1) @Max(LIMITS.maxTenureMonths) tenureMonths!: number;
}
class AffordabilityDto {
  @IsInt() @Min(1) @Max(MONEY) monthlyIncomeMinor!: number;
  @IsInt() @Min(0) @Max(MONEY) existingEmiMinor!: number;
  @IsNumber() @Min(1) @Max(80) foirPercent!: number;
  @IsInt() @Min(0) @Max(LIMITS.maxRateBps) rateBps!: number;
  @IsInt() @Min(1) @Max(LIMITS.maxTenureMonths) tenureMonths!: number;
}
class BalanceTransferDto {
  @IsInt() @Min(1) @Max(MONEY) outstandingMinor!: number;
  @IsInt() @Min(1) @Max(LIMITS.maxTenureMonths) remainingMonths!: number;
  @IsInt() @Min(0) @Max(LIMITS.maxRateBps) currentRateBps!: number;
  @IsInt() @Min(0) @Max(LIMITS.maxRateBps) newRateBps!: number;
  @IsOptional() @IsInt() @Min(1) @Max(LIMITS.maxTenureMonths) newTenureMonths?: number;
  @IsInt() @Min(0) @Max(1000) processingFeeBps!: number;
  @IsInt() @Min(0) @Max(MONEY) otherChargesMinor!: number;
}
class TermCoverDto {
  @IsInt() @Min(18) @Max(80) age!: number;
  @IsInt() @Min(19) @Max(75) retirementAge!: number;
  @IsInt() @Min(1) @Max(MONEY) annualIncomeMinor!: number;
  @IsInt() @Min(0) @Max(MONEY) liabilitiesMinor!: number;
  @IsInt() @Min(0) @Max(MONEY) existingCoverMinor!: number;
  @IsInt() @Min(0) @Max(MONEY) savingsMinor!: number;
  @IsInt() @Min(1) @Max(30) incomeMultiple!: number;
}

const guard = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (e) {
    if (e instanceof RangeError) throw new BadRequestException(e.message);
    throw e;
  }
};

@ApiTags('calculators')
@Public()
@Controller({ path: 'calculators', version: '1' })
export class CalculatorsController {
  @Post('emi')
  @HttpCode(200)
  emi(@Body() d: LoanDto) {
    return {
      data: guard(() => {
        const s = schedule(d.principalMinor, d.rateBps, d.tenureMonths);
        return omit(s, 'rows');
      }),
    };
  }

  @Post('schedule')
  @HttpCode(200)
  sched(@Body() d: LoanDto) {
    return { data: guard(() => schedule(d.principalMinor, d.rateBps, d.tenureMonths)) };
  }

  @Post('affordability')
  @HttpCode(200)
  afford(@Body() d: AffordabilityDto) {
    return { data: guard(() => affordability(d)) };
  }

  @Post('balance-transfer')
  @HttpCode(200)
  bt(@Body() d: BalanceTransferDto) {
    return { data: guard(() => balanceTransfer(d)) };
  }

  @Post('term-cover')
  @HttpCode(200)
  term(@Body() d: TermCoverDto) {
    return { data: guard(() => termCoverNeed(d)) };
  }

  /** Premium estimation is intentionally unavailable: no valid public model exists; only insurer quotes count. */
  @Post('premium')
  @HttpCode(501)
  premium() {
    return {
      type: 'about:blank',
      title: 'Not available',
      status: 501,
      code: 'NOT_IMPLEMENTED',
      detail:
        'Premium estimates require an insurer-issued quote. Request a quote through a partner integration.',
    };
  }

  @Get('meta')
  meta() {
    return {
      data: {
        versions: { ...CALC_VERSION, ...TOOLS_VERSION },
        limits: LIMITS,
        disclaimer: DISCLAIMER,
        rounding: 'ROUND_HALF_UP to whole paise; the last instalment absorbs the residue',
      },
    };
  }
}
