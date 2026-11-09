import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { NoStoreInterceptor } from '../../common/utils/no-store.interceptor';
import { CO_APPLICANT_RELATIONS, INCOME_BANDS } from './co-applicant.rules';
import { CoApplicantService } from './co-applicant.service';

const perMinute = (): number => Number(process.env.THROTTLE_LOGIN_PER_MINUTE ?? 10);
const PAN = /^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/;

class AddDto {
  @IsIn(CO_APPLICANT_RELATIONS as unknown as string[]) relation!: string;
  @IsString() @Length(2, 100) fullName!: string;
  @IsString() @Length(10, 16) phone!: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @Matches(PAN, { message: 'pan must look like ABCDE1234F' }) pan?: string;
  @IsOptional() @IsIn(INCOME_BANDS as unknown as string[]) incomeBand?: string;
}
class UpdateDto {
  @IsOptional() @IsIn(CO_APPLICANT_RELATIONS as unknown as string[]) relation?: string;
  @IsOptional() @IsString() @Length(2, 100) fullName?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsEmail() email?: string | null;
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(PAN, { message: 'pan must look like ABCDE1234F' })
  pan?: string | null;
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(INCOME_BANDS as unknown as string[])
  incomeBand?: string | null;
}
class TokenDto {
  @IsString() @Length(20, 200) token!: string;
}
class RespondDto extends TokenDto {
  @IsBoolean() granted!: boolean;
  @IsInt() @Min(1) version!: number;
}

/** :id is the application publicId; not yours => 404. */
@ApiTags('co-applicant')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/applications/:id/co-applicants', version: '1' })
@UseInterceptors(NoStoreInterceptor)
export class CoApplicantController {
  constructor(private readonly svc: CoApplicantService) {}

  @Get()
  async list(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.list(u.id, id) };
  }

  @Get('income-hint')
  async hint(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.incomeHint(u.id, id) };
  }

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async add(
    @Param('id') id: string,
    @Body() dto: AddDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.add(u.id, id, dto, ci) };
  }

  @Patch(':coId')
  async update(
    @Param('id') id: string,
    @Param('coId') coId: string,
    @Body() dto: UpdateDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.update(u.id, id, coId, dto, ci) };
  }

  @Post(':coId/reinvite')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async reinvite(
    @Param('id') id: string,
    @Param('coId') coId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.reinvite(u.id, id, coId, ci) };
  }

  @Delete(':coId')
  @HttpCode(200)
  async remove(
    @Param('id') id: string,
    @Param('coId') coId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.remove(u.id, id, coId, ci);
    return { data: { ok: true } };
  }
}

/** The co-applicant answers their own invitation. The single-use invite token (sent in the body, never in a URL path) is the authorisation. */
@ApiTags('co-applicant')
@Public()
@Controller({ path: 'co-applicant-invites', version: '1' })
@UseInterceptors(NoStoreInterceptor)
export class CoApplicantInviteController {
  constructor(private readonly svc: CoApplicantService) {}

  @Post('lookup')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async lookup(@Body() dto: TokenDto) {
    return { data: await this.svc.lookupInvite(dto.token) };
  }

  @Post('respond')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async respond(@Body() dto: RespondDto, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.respondToInvite(dto.token, dto.granted, dto.version, ci) };
  }
}
