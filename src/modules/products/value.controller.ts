import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { Public } from '../../common/decorators/auth.decorators';
import { CatalogQueries } from './catalog.public';
import { insuranceValue, loanValue } from './value';

class ValueDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { each: true })
  slugs!: string[];
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(100_000)
  @Max(1_000_000_000_000)
  amountMinor?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(480) months?: number;
}

const n = (v: unknown): number | null =>
  typeof v === 'number'
    ? v
    : typeof v === 'bigint'
      ? Number(v)
      : typeof v === 'string' && v !== ''
        ? Number(v)
        : null;

@ApiTags('catalog')
@Public()
@Controller({ path: 'compare', version: '1' })
export class ValueController {
  constructor(private readonly catalog: CatalogQueries) {}

  /**
   * What each product would cost (loans: interest and fee for a stated amount and tenure) or give (insurance: cover per
   * rupee of premium, waiting period counted). Figures only: no ranking and no "best" label, and a missing input is
   * returned as a reason, never as zero.
   */
  @Post('value')
  @HttpCode(200)
  async value(@Body() dto: ValueDto) {
    const rows = await this.catalog.bySlugs(dto.slugs);
    return {
      data: rows.map((p) => {
        const l = p.loan as Record<string, unknown> | null;
        const i = p.insurance as Record<string, unknown> | null;
        if (l) {
          if (dto.amountMinor === undefined || dto.months === undefined)
            return {
              slug: p.slug,
              name: p.name,
              kind: 'loan',
              value: { available: false, reason: 'Give an amount and a tenure to compare cost' },
            };
          return {
            slug: p.slug,
            name: p.name,
            kind: 'loan',
            value: loanValue(
              {
                minRateBps: n(l.minRateBps),
                maxRateBps: n(l.maxRateBps),
                processingFeeBpsMin: n(l.processingFeeBpsMin),
                processingFeeBpsMax: n(l.processingFeeBpsMax),
                minAmountMinor: n(l.minAmountMinor),
                maxAmountMinor: n(l.maxAmountMinor),
                minTenureMonths: n(l.minTenureMonths),
                maxTenureMonths: n(l.maxTenureMonths),
              },
              dto.amountMinor,
              dto.months,
            ),
          };
        }
        return {
          slug: p.slug,
          name: p.name,
          kind: 'insurance',
          value: i
            ? insuranceValue({
                minCoverMinor: n(i.minCoverMinor),
                premiumFromMinor: n(i.premiumFromMinor),
                waitingPeriodDays: n(i.waitingPeriodDays),
              })
            : { available: false, reason: 'No insurance details' },
        };
      }),
      meta: {
        note: 'Illustrative figures from published terms. They are not offers and are not ranked.',
      },
    };
  }
}
