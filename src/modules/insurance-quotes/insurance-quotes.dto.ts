import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { QUOTE_VERTICALS } from '../../integrations/insurance-quotes/request-schemas';

const PHONE = /^[+0-9][0-9 ()-]{7,17}$/;

export class QuoteConsentDto {
  @Matches(/^[A-Z][A-Z0-9_]{2,60}$/) purpose!: string;
  @IsInt() @Min(1) version!: number;
  @IsBoolean() granted!: boolean;
}

export class QuoteContactDto {
  @IsOptional() @IsString() @Length(2, 100) name?: string;
  @IsOptional() @Matches(PHONE) mobile?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
}

export class CreateQuoteDto {
  @IsIn(QUOTE_VERTICALS as unknown as string[]) vertical!: string;
  /** Validated per vertical (strict zod schema) in the service. */
  @IsObject() inputs!: Record<string, unknown>;
  @IsOptional() @ValidateNested() @Type(() => QuoteContactDto) contact?: QuoteContactDto;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => QuoteConsentDto)
  consents!: QuoteConsentDto[];
}

const csv = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : value;

export class QuoteResultsQuery {
  @IsOptional()
  @Transform(csv)
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  insurer?: string[];
  @IsOptional() @Matches(/^\d{1,15}$/) minCover?: string;
  @IsOptional() @Matches(/^\d{1,15}$/) maxCover?: string;
  @IsOptional() @Matches(/^\d{1,15}$/) minPremium?: string;
  @IsOptional() @Matches(/^\d{1,15}$/) maxPremium?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minCsrBps?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minNetwork?: number;
  @IsOptional()
  @Transform(csv)
  @IsArray()
  @ArrayMaxSize(10)
  @IsIn(
    [
      'cashless',
      'restoration',
      'opd',
      'maternity',
      'ayush',
      'zero_dep',
      'lifelong_renewal',
      'no_copay',
    ],
    { each: true },
  )
  features?: string[];
  @IsOptional() @IsIn(['premium_asc', 'premium_desc', 'csr', 'popularity', 'cover']) sort?: string;
}

export class SelectQuoteDto {
  /** Omit with `advisor: true` to ask for an advisor call without choosing a plan. */
  @IsOptional() @IsUUID() quoteId?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  addOnKeys?: string[];
  @IsOptional() @IsBoolean() advisor?: boolean;
  @IsOptional() @IsString() @Length(2, 100) name?: string;
  @IsOptional() @Matches(PHONE) phone?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsString() @Length(2, 80) city?: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => QuoteConsentDto)
  consents!: QuoteConsentDto[];
}

export class VehicleLookupDto {
  @IsIn(['car', 'two_wheeler']) vertical!: 'car' | 'two_wheeler';
  @IsString() @Length(6, 14) registrationNumber!: string;
}
