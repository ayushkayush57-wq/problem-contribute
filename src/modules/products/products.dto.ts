import { PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ProductStatus, Vertical } from '../../generated/prisma/client';

const MONEY_MAX = 10_000_000_000_000;
const strArr = (max = 50) => [
  IsArray(),
  ArrayMaxSize(max),
  IsString({ each: true }),
  MaxLength(300, { each: true }),
];
const apply =
  (...d: PropertyDecorator[]): PropertyDecorator =>
  (t, k) =>
    d.forEach((x) => x(t, k));

export class LoanDetailsDto {
  @IsString() @Length(2, 60) loanType!: string;
  @IsOptional() @IsInt() @Min(0) @Max(MONEY_MAX) minAmountMinor?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MONEY_MAX) maxAmountMinor?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) minRateBps?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) maxRateBps?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) aprBps?: number;
  @IsOptional() @IsInt() @Min(1) @Max(480) minTenureMonths?: number;
  @IsOptional() @IsInt() @Min(1) @Max(480) maxTenureMonths?: number;
  @IsOptional() @IsInt() @Min(0) @Max(2000) processingFeeBpsMin?: number;
  @IsOptional() @IsInt() @Min(0) @Max(2000) processingFeeBpsMax?: number;
  @IsOptional() @IsString() @MaxLength(1000) otherCharges?: string;
  @IsOptional() @IsInt() @Min(18) @Max(100) minAge?: number;
  @IsOptional() @IsInt() @Min(18) @Max(100) maxAge?: number;
  @IsOptional() @apply(...strArr()) employmentTypes?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(MONEY_MAX) minMonthlyIncomeMinor?: number;
  @IsOptional() @apply(...strArr(200)) supportedCities?: string[];
  @IsOptional() @IsString() @MaxLength(100) repaymentFrequency?: string;
  @IsOptional() @IsString() @MaxLength(2000) prepaymentTerms?: string;
  @IsOptional() @IsString() @MaxLength(2000) foreclosureTerms?: string;
  @IsOptional() @IsString() @MaxLength(2000) eligibilityNotes?: string;
  @IsOptional() @IsObject() extra?: Record<string, unknown>;
}

export class InsuranceDetailsDto {
  @IsString() @Length(2, 60) policyType!: string;
  @IsOptional() @IsInt() @Min(0) @Max(MONEY_MAX) minCoverMinor?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MONEY_MAX) maxCoverMinor?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) minEntryAge?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) maxEntryAge?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) minTermYears?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) maxTermYears?: number;
  @IsOptional() @apply(...strArr(12)) premiumFrequencies?: string[];
  @IsOptional() @IsString() @MaxLength(1000) premiumNote?: string;
  @IsOptional() @IsInt() @Min(0) @Max(3650) waitingPeriodDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) copayPercent?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MONEY_MAX) deductibleMinor?: number;
  @IsOptional() @IsString() @MaxLength(500) roomRentLimit?: string;
  @IsOptional() @apply(...strArr(100)) exclusions?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) addOns?: Record<string, unknown>[];
  @IsOptional() @IsString() @MaxLength(3000) claimProcess?: string;
  @IsOptional() @IsString() @MaxLength(2000) renewalTerms?: string;
  @IsOptional() @IsObject() extra?: Record<string, unknown>;
}

export class AttributeDto {
  @Matches(/^[a-z][a-z0-9_]{1,50}$/) key!: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 4 }) valueNum?: number;
  @IsOptional() @IsString() @MaxLength(500) valueText?: string;
  @IsOptional() @IsBoolean() valueBool?: boolean;
  @IsOptional() @IsString() @MaxLength(30) unit?: string;
  @IsOptional() @IsString() @MaxLength(300) source?: string;
  @IsOptional() @Type(() => Date) @IsDate() verifiedAt?: Date;
}

class FaqDto {
  @IsString() @Length(3, 300) q!: string;
  @IsString() @Length(3, 3000) a!: string;
}

export class ProductBaseDto {
  @IsOptional() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) @MaxLength(90) slug?: string;
  @IsString() @Length(3, 150) name!: string;
  @IsOptional() @IsString() @MaxLength(400) summary?: string;
  @IsOptional() @IsString() @MaxLength(10000) description?: string;
  @IsOptional() @apply(...strArr(30)) benefits?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(100000) sortOrder?: number;
  @IsOptional() @IsString() @MaxLength(300) dataSource?: string;
  @IsOptional() @Type(() => Date) @IsDate() lastVerifiedAt?: Date;
  @IsOptional() @IsString() @MaxLength(70) metaTitle?: string;
  @IsOptional() @IsString() @MaxLength(170) metaDescription?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => FaqDto)
  faqs?: FaqDto[];
  @IsOptional() @apply(...strArr(20)) disclaimers?: string[];
  @IsOptional() @apply(...strArr(40)) documentsRequired?: string[];
  @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true }) partnerApplyUrl?: string;
  @IsOptional() @ValidateNested() @Type(() => LoanDetailsDto) loan?: LoanDetailsDto;
  @IsOptional() @ValidateNested() @Type(() => InsuranceDetailsDto) insurance?: InsuranceDetailsDto;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => AttributeDto)
  attributes?: AttributeDto[];
}

export class CreateProductDto extends ProductBaseDto {
  @IsUUID() categoryId!: string;
  @IsUUID() partnerId!: string;
}

export class UpdateProductDto extends PartialType(ProductBaseDto) {}

export class PublishDto {
  /** Future timestamp schedules publication; omit to publish now. */
  @IsOptional() @Type(() => Date) @IsDate() publishAt?: Date;
}

export class ProductListQuery {
  @IsOptional() @IsEnum(ProductStatus) status?: ProductStatus;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() partnerId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class CategoryDto {
  @Matches(/^[a-z][a-z0-9_]{1,50}$/) key!: string;
  @IsString() @Length(2, 100) name!: string;
  @IsEnum(Vertical) vertical!: Vertical;
  @IsOptional() @IsUUID() parentId?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(60) attributeSchema?: {
    key: string;
    label: string;
    type: 'number' | 'text' | 'bool';
    unit?: string;
    comparable?: boolean;
  }[];
}

export class PublicListQuery {
  @IsOptional() @Matches(/^[a-z][a-z0-9_]{1,50}$/) category?: string;
  @IsOptional() @IsEnum(Vertical) vertical?: Vertical;
  @IsOptional() @IsString() @MaxLength(60) partner?: string;
  @IsOptional() @IsString() @MaxLength(60) city?: string;
  /** Loan: products whose max amount >= this (minor units). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) amountMinor?: number;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Matches(/^(name|rate_asc|updated)$/) sort?: 'name' | 'rate_asc' | 'updated';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize?: number;
}
