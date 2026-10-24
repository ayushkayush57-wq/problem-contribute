import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { Response } from 'express';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
  RequireStepUp,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PublisherStatus, PublisherType } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuthService } from '../auth/auth.service';
import { CURRENT_TERMS_VERSION, PublishersService } from './publishers.service';

const limit = (): number => Number(process.env.THROTTLE_LOGIN_PER_MINUTE ?? 10);

class SocialDto {
  @IsString() @Length(2, 40) platform!: string;
  @IsUrl({ protocols: ['https'], require_protocol: true }) url!: string;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000) followers?: number;
}
class RegisterDto {
  @IsEnum(PublisherType) type!: PublisherType;
  @IsEmail() @MaxLength(254) email!: string;
  @IsString()
  @Length(12, 128)
  @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, { message: 'Password needs upper, lower and a digit' })
  password!: string;
  @IsString() @Length(2, 120) displayName!: string;
  @IsOptional() @IsString() @Length(2, 200) legalName?: string;
  @Matches(/^[+0-9][0-9 ()-]{7,17}$/) phone!: string;
  @IsOptional() @IsString() @MaxLength(60) orgType?: string;
  @IsOptional() @IsUrl({ protocols: ['https', 'http'], require_protocol: true }) website?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => SocialDto)
  socialProfiles?: SocialDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  trafficSources?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  promoMethods?: string[];
  @IsOptional() @IsString() @MaxLength(60) contentCategory?: string;
  @IsBoolean() acceptTerms!: boolean;
  @IsString() @MaxLength(20) termsVersion!: string;
}
class LoginDto {
  @IsEmail() email!: string;
  @IsString() @Length(1, 200) password!: string;
}
class ListQuery {
  @IsOptional() @IsEnum(PublisherType) type?: PublisherType;
  @IsOptional() @IsEnum(PublisherStatus) status?: PublisherStatus;
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class VerificationDto {
  @IsIn(['IDENTITY', 'BUSINESS', 'SOCIAL', 'BANK']) kind!: string;
  @IsIn(['PENDING', 'VERIFIED', 'REJECTED']) status!: 'PENDING' | 'VERIFIED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(200) reference?: string;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
class ReasonDto {
  @IsOptional() @IsString() @Length(5, 500) reason?: string;
}

const COOKIE = 'refresh_token';

@ApiTags('portal-auth')
@Controller({ path: 'portal', version: '1' })
export class PortalAuthController {
  constructor(
    private readonly pubs: PublishersService,
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Get('terms')
  terms() {
    return {
      data: {
        version: CURRENT_TERMS_VERSION,
        note: 'Publisher terms and compliance guidelines are maintained by the business and must be reviewed by counsel before launch.',
      },
    };
  }

  @Public()
  @Post('register')
  @Throttle({ default: { limit, ttl: 60_000 } })
  async register(@Body() dto: RegisterDto, @ClientInfo() ci: ClientCtx) {
    return { data: await this.pubs.register(dto, ci) };
  }

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  @Throttle({ default: { limit, ttl: 60_000 } })
  async login(
    @Body() dto: LoginDto,
    @ClientInfo() ci: ClientCtx,
    @Res({ passthrough: true }) res: Response,
  ) {
    const t = await this.auth.portalLogin(dto.email, dto.password, ci);
    res.cookie(COOKIE, t.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/api/v1/auth',
      expires: t.refreshExpiresAt,
    });
    return { data: { accessToken: t.accessToken, expiresIn: t.expiresIn } };
  }

  @ApiBearerAuth()
  @UserTypes('AFFILIATE', 'INFLUENCER')
  @Get('me')
  async me(@CurrentUser() u: AuthUser) {
    const p = await this.prisma.publisher.findUnique({
      where: { userId: u.id },
      include: { verifications: { select: { kind: true, status: true } } },
    });
    if (!p) throw new NotFoundException();
    return {
      data: {
        ...this.pubs.view(p),
        verifications: p.verifications,
        canGenerateLinks: p.status === 'ACTIVE',
      },
    };
  }
}

@ApiTags('publishers-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/publishers', version: '1' })
export class PublishersAdminController {
  constructor(
    private readonly pubs: PublishersService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @RequirePermissions('publishers:view')
  async list(@Query() q: ListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where = {
      type: q.type,
      status: q.status,
      ...(q.q ? { displayName: { contains: q.q, mode: 'insensitive' as const } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.publisher.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.publisher.count({ where }),
    ]);
    return { data: rows.map((r) => this.pubs.view(r)), meta: { page, pageSize, total } };
  }

  @Get(':id')
  @RequirePermissions('publishers:view')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const p = await this.prisma.publisher.findUnique({
      where: { id },
      include: { verifications: true, user: { select: { email: true } } },
    });
    if (!p) throw new NotFoundException();
    return {
      data: {
        ...this.pubs.view(p),
        email: p.user.email,
        socialProfiles: p.socialProfiles,
        verifications: p.verifications,
        statusReason: p.statusReason,
      },
    };
  }

  @Post(':id/verifications')
  @RequirePermissions('publishers:review')
  async verify(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VerificationDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.pubs.addVerification(id, dto, u.id, ci) };
  }

  @Post(':id/start-review')
  @HttpCode(200)
  @RequirePermissions('publishers:review')
  async startReview(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return {
      data: this.pubs.view(await this.pubs.transition(id, 'UNDER_REVIEW', u.id, undefined, ci)),
    };
  }
  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('publishers:approve')
  @RequireStepUp()
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return {
      data: this.pubs.view(await this.pubs.transition(id, 'APPROVED', u.id, undefined, ci)),
    };
  }
  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermissions('publishers:approve')
  @RequireStepUp()
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return {
      data: this.pubs.view(await this.pubs.transition(id, 'REJECTED', u.id, dto.reason, ci)),
    };
  }
  /** APPROVED -> ACTIVE (and SUSPENDED -> ACTIVE): the moment production tracking links may be generated. */
  @Post(':id/activate')
  @HttpCode(200)
  @RequirePermissions('publishers:approve')
  @RequireStepUp()
  async activate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: this.pubs.view(await this.pubs.transition(id, 'ACTIVE', u.id, undefined, ci)) };
  }
  @Post(':id/suspend')
  @HttpCode(200)
  @RequirePermissions('publishers:suspend')
  @RequireStepUp()
  async suspend(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return {
      data: this.pubs.view(await this.pubs.transition(id, 'SUSPENDED', u.id, dto.reason, ci)),
    };
  }
  @Post(':id/terminate')
  @HttpCode(200)
  @RequirePermissions('publishers:suspend')
  @RequireStepUp()
  async terminate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return {
      data: this.pubs.view(await this.pubs.transition(id, 'TERMINATED', u.id, dto.reason, ci)),
    };
  }
}
