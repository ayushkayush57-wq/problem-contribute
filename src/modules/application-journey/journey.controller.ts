import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { NoStoreInterceptor } from '../../common/utils/no-store.interceptor';
import { KycKind, KycStatus } from '../../generated/prisma/client';
import { JOURNEY_PURPOSES, JourneyPurpose, JourneyService } from './journey.service';

const perMinute = (): number => Number(process.env.THROTTLE_LOGIN_PER_MINUTE ?? 10);

class ConsentDto {
  @IsIn(JOURNEY_PURPOSES as unknown as string[]) purpose!: JourneyPurpose;
  @IsBoolean() granted!: boolean;
  @IsInt() @Min(1) version!: number;
}
class PanDto {
  @Matches(/^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/, { message: 'pan must look like ABCDE1234F' })
  pan!: string;
  @IsOptional() @IsString() @Length(2, 100) name?: string;
}
class DigiLockerReturnDto {
  @IsString() @Length(1, 200) code!: string;
}
class HintDto {
  @IsOptional() @IsIn(['approve', 'decline', 'pending']) hint?: 'approve' | 'decline' | 'pending';
}
class BankDto {
  @Matches(/^\d{9,18}$/, { message: 'accountNumber must be 9 to 18 digits' })
  accountNumber!: string;
  @Matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, { message: 'ifsc is not valid' }) ifsc!: string;
  @IsOptional() @IsString() @Length(2, 100) name?: string;
}
class AaConsentDto {
  @Matches(/^[a-zA-Z0-9._-]{3,64}@[a-zA-Z0-9]{2,30}$/, {
    message: 'handle must look like name@provider',
  })
  handle!: string;
}
class MandateDto {
  @IsEnum(['ENACH', 'UPI_AUTOPAY']) kind!: 'ENACH' | 'UPI_AUTOPAY';
  /** Paise as a string (money is never a float). */
  @Matches(/^[1-9]\d{3,11}$/, { message: 'maxAmountMinor must be paise, 1000 to 999999999999' })
  maxAmountMinor!: string;
  @IsOptional() @IsString() @Length(2, 40) bankName?: string;
  @IsOptional() @Matches(/^\d{4}$/) accountLast4?: string;
}
class KycListQuery {
  @IsOptional() @IsEnum(KycStatus) status?: KycStatus;
  @IsOptional() @IsEnum(KycKind) kind?: KycKind;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@ApiTags('application-journey')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/journey-consents', version: '1' })
export class JourneyConsentController {
  constructor(private readonly journey: JourneyService) {}

  @Get()
  async list(@CurrentUser() u: AuthUser) {
    return { data: await this.journey.consents(u.id) };
  }

  @Post()
  @HttpCode(200)
  async set(@Body() dto: ConsentDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.journey.setConsent(u.id, dto.purpose, dto.granted, dto.version, ci) };
  }
}

/** Step endpoints for one of the caller's applications (:id is the application publicId; not yours => 404). */
@ApiTags('application-journey')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/applications/:id', version: '1' })
@UseInterceptors(NoStoreInterceptor)
export class JourneyController {
  constructor(private readonly svc: JourneyService) {}

  @Get('journey')
  async journey(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const { app } = await this.svc.mine(u.id, id);
    return { data: await this.svc.journey(app) };
  }

  // KYC
  @Post('kyc/pan')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async pan(
    @Param('id') id: string,
    @Body() dto: PanDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.verifyPan(u.id, id, dto, ci) };
  }

  @Post('kyc/digilocker')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async dlStart(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.startDigiLocker(u.id, id, ci) };
  }

  @Post('kyc/digilocker/:kycId/return')
  @HttpCode(200)
  async dlReturn(
    @Param('id') id: string,
    @Param('kycId', ParseUUIDPipe) kycId: string,
    @Body() dto: DigiLockerReturnDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.returnDigiLocker(u.id, id, kycId, dto.code, ci) };
  }

  @Post('kyc/video')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async vkStart(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.startVideoKyc(u.id, id, ci) };
  }

  @Post('kyc/video/:kycId/return')
  @HttpCode(200)
  async vkReturn(
    @Param('id') id: string,
    @Param('kycId', ParseUUIDPipe) kycId: string,
    @Body() dto: HintDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.refreshVideoKyc(u.id, id, kycId, dto.hint, ci) };
  }

  @Post('kyc/bank')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async bank(
    @Param('id') id: string,
    @Body() dto: BankDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.verifyBank(u.id, id, dto, ci) };
  }

  // Account Aggregator
  @Post('aa/consent')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async aaStart(
    @Param('id') id: string,
    @Body() dto: AaConsentDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.startAaConsent(u.id, id, dto, ci) };
  }

  @Post('aa/consent/:aaId/return')
  @HttpCode(200)
  async aaReturn(
    @Param('id') id: string,
    @Param('aaId', ParseUUIDPipe) aaId: string,
    @Body() dto: HintDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.returnAa(u.id, id, aaId, dto.hint, ci) };
  }

  @Post('aa/consent/:aaId/fetch')
  @HttpCode(200)
  async aaFetch(
    @Param('id') id: string,
    @Param('aaId', ParseUUIDPipe) aaId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.refetchAa(u.id, id, aaId, ci) };
  }

  @Delete('aa/consent/:aaId')
  async aaRevoke(
    @Param('id') id: string,
    @Param('aaId', ParseUUIDPipe) aaId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.revokeAa(u.id, id, aaId, ci) };
  }

  // e-Sign
  @Post('esign')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async esignStart(
    @Param('id') id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.startEsign(u.id, id, ci) };
  }

  @Post('esign/:rid/return')
  @HttpCode(200)
  async esignReturn(
    @Param('id') id: string,
    @Param('rid', ParseUUIDPipe) rid: string,
    @Body() dto: HintDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.returnEsign(u.id, id, rid, dto.hint, ci) };
  }

  // e-Mandate
  @Post('mandate')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async mandateStart(
    @Param('id') id: string,
    @Body() dto: MandateDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.startMandate(u.id, id, dto, ci) };
  }

  @Post('mandate/:mid/return')
  @HttpCode(200)
  async mandateReturn(
    @Param('id') id: string,
    @Param('mid', ParseUUIDPipe) mid: string,
    @Body() dto: HintDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.returnMandate(u.id, id, mid, dto.hint, ci) };
  }

  @Delete('mandate/:mid')
  async mandateCancel(
    @Param('id') id: string,
    @Param('mid', ParseUUIDPipe) mid: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.cancelMandate(u.id, id, mid, ci) };
  }
}

@ApiTags('application-journey-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class JourneyAdminController {
  constructor(private readonly svc: JourneyService) {}

  /** MASKED data only. There is no reveal endpoint: raw identifiers stay inside the encrypted payload. */
  @Get('kyc')
  @RequirePermissions('kyc:view')
  async list(@Query() q: KycListQuery) {
    return this.svc.adminKycList({
      status: q.status,
      kind: q.kind,
      page: q.page ?? 1,
      pageSize: q.pageSize ?? 25,
    });
  }

  @Get('applications/:id/journey')
  @RequirePermissions('kyc:view')
  async journey(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.adminJourney(id, u.id, ci) };
  }
}
