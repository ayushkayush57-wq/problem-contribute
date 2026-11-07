import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDate,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { LeadStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuthService } from '../auth/auth.service';
import {
  PARTNER_EVENT_TYPES,
  PartnerEventType,
  PartnerWebhookService,
} from '../leads/partner-webhook.service';
import { PartnerBillingService } from './partner-billing.service';
import { PartnerContextService } from './partner-context.service';
import { PartnerFeedsService } from './partner-feeds.service';
import { PartnerKeysService } from './partner-keys.service';
import { PartnerPortalService } from './partner-portal.service';
import { PartnerUsersService } from './partner-users.service';

const authLimit = (): number => Number(process.env.THROTTLE_LOGIN_PER_MINUTE ?? 10);

class LoginDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(1, 200) password!: string;
}
export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class RangeQuery {
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
}
class LeadsQuery extends PageQuery {
  @IsOptional() @IsEnum(LeadStatus) status?: LeadStatus;
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  breached?: boolean;
  @IsOptional() @IsString() @MaxLength(40) q?: string;
}
export class StatusDto {
  @IsIn(PARTNER_EVENT_TYPES as unknown as string[]) type!: PartnerEventType;
  @IsOptional() @IsString() @Length(6, 80) @Matches(/^[A-Za-z0-9_.:-]+$/) idempotencyKey?: string;
  @IsOptional() @IsString() @Length(3, 300) reason?: string;
  @IsOptional() @IsString() @MaxLength(100) partnerRef?: string;
  @IsOptional() @IsString() @MaxLength(500) evidence?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000_000_000) amountMinor?: number;
}
class FeedDto {
  @IsString() @Length(10, 1_100_000) csv!: string;
}
class KeyDto {
  @IsString() @Length(3, 80) name!: string;
  @IsArray() @IsString({ each: true }) scopes!: string[];
  @IsOptional() @Type(() => Date) @IsDate() expiresAt?: Date;
}
class InviteDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(2, 100) fullName!: string;
  @IsIn(['OPS', 'VIEWER']) role!: 'OPS' | 'VIEWER';
}
class StatementDto {
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) period!: string;
  @IsString() @Length(10, 2_100_000) csv!: string;
}

/** Partner portal login (step 1). MFA continues on the shared /auth/mfa/enroll and /auth/mfa/verify routes. */
@ApiTags('partner-portal')
@Controller({ path: 'partner/auth', version: '1' })
export class PartnerAuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: authLimit, ttl: 60_000 } })
  login(@Body() dto: LoginDto, @ClientInfo() ci: ClientCtx) {
    return this.auth.partnerLogin(dto.email, dto.password, ci);
  }
}

/**
 * Everything here is scoped by the partner derived from the TOKEN. No partner id is accepted from the client in any
 * path, query or body.
 */
@ApiTags('partner-portal')
@ApiBearerAuth()
@UserTypes('PARTNER')
@Controller({ path: 'partner', version: '1' })
export class PartnerPortalController {
  constructor(
    private readonly ctxSvc: PartnerContextService,
    private readonly svc: PartnerPortalService,
    private readonly feeds: PartnerFeedsService,
    private readonly keys: PartnerKeysService,
    private readonly billing: PartnerBillingService,
    private readonly users: PartnerUsersService,
    private readonly hooks: PartnerWebhookService,
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  private c(u: AuthUser) {
    return this.ctxSvc.resolve(u.id);
  }

  @Get('me')
  async me(@CurrentUser() u: AuthUser) {
    const c = await this.c(u);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: u.id },
      select: { email: true, fullName: true },
    });
    return {
      data: {
        ...user,
        role: c.role,
        partner: { publicId: c.partnerPublicId, name: c.partnerName },
      },
    };
  }

  @Get('dashboard')
  async dashboard(@CurrentUser() u: AuthUser, @Query() q: RangeQuery) {
    return { data: await this.svc.dashboard(await this.c(u), q.from, q.to) };
  }

  @Get('leads')
  async leads(@CurrentUser() u: AuthUser, @Query() q: LeadsQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.svc.listLeads(await this.c(u), { ...q, page, pageSize });
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Get('leads/:ref')
  async lead(@CurrentUser() u: AuthUser, @Param('ref') ref: string) {
    return { data: await this.svc.leadDetail(await this.c(u), ref) };
  }

  @Post('leads/:ref/status')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async status(
    @CurrentUser() u: AuthUser,
    @Param('ref') ref: string,
    @Body() dto: StatusDto,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.c(u);
    this.ctxSvc.requireWrite(c);
    if (dto.type === 'CHARGEBACK') this.ctxSvc.requireAdmin(c);
    return { data: await this.svc.reportStatus(c, ref, dto, 'PORTAL', u.id, ci) };
  }

  @Post('leads/:ref/reveal')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async reveal(@CurrentUser() u: AuthUser, @Param('ref') ref: string, @ClientInfo() ci: ClientCtx) {
    const c = await this.c(u);
    this.ctxSvc.requireWrite(c);
    return { data: await this.svc.reveal(c, ref, ci) };
  }

  @Get('leads/:ref/documents')
  async docs(@CurrentUser() u: AuthUser, @Param('ref') ref: string) {
    return { data: await this.svc.documents(await this.c(u), ref) };
  }

  @Post('leads/:ref/documents/:docId/url')
  @HttpCode(200)
  async docUrl(
    @CurrentUser() u: AuthUser,
    @Param('ref') ref: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.c(u);
    this.ctxSvc.requireWrite(c);
    return { data: await this.svc.documentUrl(c, ref, docId, ci) };
  }

  @Get('sla')
  async sla(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.sla(await this.c(u)) };
  }

  @Get('products')
  async products(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.products(await this.c(u)) };
  }

  // ───── rate feeds ─────
  @Get('feeds/template')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  template() {
    return this.feeds.template();
  }

  @Get('feeds')
  async feedList(@CurrentUser() u: AuthUser, @Query() q: PageQuery) {
    const c = await this.c(u);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.feeds.list(c.partnerId, page, pageSize);
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Get('feeds/:id')
  async feed(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const c = await this.c(u);
    return { data: await this.feeds.get(id, c.partnerId) };
  }

  @Post('feeds')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async feedUpload(@CurrentUser() u: AuthUser, @Body() dto: FeedDto, @ClientInfo() ci: ClientCtx) {
    const c = await this.c(u);
    this.ctxSvc.requireAdmin(c);
    return { data: await this.feeds.upload(c.partnerId, dto.csv, u.id, ci) };
  }

  // ───── API keys ─────
  @Get('api-keys')
  async keyList(@CurrentUser() u: AuthUser) {
    const c = await this.c(u);
    this.ctxSvc.requireAdmin(c);
    return { data: await this.keys.list(c.partnerId) };
  }

  @Post('api-keys')
  async keyCreate(@CurrentUser() u: AuthUser, @Body() dto: KeyDto, @ClientInfo() ci: ClientCtx) {
    const c = await this.c(u);
    this.ctxSvc.requireOwner(c);
    return { data: await this.keys.create(c.partnerId, dto, u.id, ci) };
  }

  @Post('api-keys/:id/revoke')
  @HttpCode(200)
  async keyRevoke(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.c(u);
    this.ctxSvc.requireAdmin(c);
    await this.keys.revoke(id, c.partnerId, u.id, ci);
    return { data: { ok: true } };
  }

  // ───── webhook console ─────
  @Get('webhook')
  async webhook(@CurrentUser() u: AuthUser) {
    const c = await this.c(u);
    const integ = await this.prisma.partnerIntegration.findFirst({
      where: { partnerId: c.partnerId, enabled: true, webhookSecretEncrypted: { not: null } },
      select: { kind: true, mode: true },
    });
    return {
      data: {
        endpoint: `${this.env.PUBLIC_BASE_URL}/api/v1/webhooks/partners/${c.partnerPublicId}/events`,
        signingConfigured: !!integ,
        mode: integ?.mode ?? null,
        eventTypes: PARTNER_EVENT_TYPES,
        signature: 'X-Signature: t=<unix seconds>,v1=<hex hmac-sha256 of "t.rawBody">',
        note: 'The signing secret is configured by Fincaploan staff and is never shown.',
      },
    };
  }

  @Get('webhook/deliveries')
  async deliveries(@CurrentUser() u: AuthUser, @Query() q: PageQuery) {
    const c = await this.c(u);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where = { source: `partner:${c.partnerId}` };
    const [rows, total] = await Promise.all([
      this.prisma.webhookEvent.findMany({
        where,
        orderBy: { receivedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.webhookEvent.count({ where }),
    ]);
    return {
      data: rows.map((r) => ({
        id: r.id,
        eventId: r.eventId,
        type: r.type,
        result: r.result,
        signatureOk: r.signatureOk,
        receivedAt: r.receivedAt,
        leadRef: (r.payload as { leadRef?: string } | null)?.leadRef ?? null,
        via: (r.payload as { via?: string } | null)?.via ?? 'WEBHOOK',
      })),
      meta: { page, pageSize, total },
    };
  }

  @Post('webhook/deliveries/:id/replay')
  @HttpCode(200)
  async replay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const c = await this.c(u);
    this.ctxSvc.requireWrite(c);
    const row = await this.prisma.webhookEvent.findFirst({
      where: { id, source: `partner:${c.partnerId}` },
    });
    if (!row) return { data: { result: 'NOT_FOUND' } };
    return { data: await this.hooks.replay(c.partnerId, row.eventId) };
  }

  // ───── invoices / statements ─────
  @Get('invoices')
  async invoices(@CurrentUser() u: AuthUser, @Query() q: PageQuery) {
    const c = await this.c(u);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.billing.list({ partnerId: c.partnerId, page, pageSize, hideDrafts: true });
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Get('invoices/:publicId')
  async invoice(@CurrentUser() u: AuthUser, @Param('publicId') publicId: string) {
    const c = await this.c(u);
    return { data: await this.billing.get(publicId, c.partnerId) };
  }

  @Get('invoices/:publicId/print')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'private, no-store')
  async print(@CurrentUser() u: AuthUser, @Param('publicId') publicId: string) {
    const c = await this.c(u);
    return this.billing.printHtml(publicId, c.partnerId);
  }

  @Post('invoices/:publicId/dispute')
  @HttpCode(200)
  async dispute(
    @CurrentUser() u: AuthUser,
    @Param('publicId') publicId: string,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.c(u);
    this.ctxSvc.requireAdmin(c);
    await this.billing.partnerDispute(c.partnerId, publicId, u.id, ci);
    return { data: { ok: true } };
  }

  @Get('statements')
  async statements(@CurrentUser() u: AuthUser, @Query() q: PageQuery) {
    const c = await this.c(u);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.billing.listStatements({ partnerId: c.partnerId, page, pageSize });
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Post('statements')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async statementUpload(
    @CurrentUser() u: AuthUser,
    @Body() dto: StatementDto,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.c(u);
    this.ctxSvc.requireAdmin(c);
    return { data: await this.billing.uploadStatement(c.partnerId, dto.period, dto.csv, u.id, ci) };
  }

  @Get('statements/:id')
  async statement(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const c = await this.c(u);
    return { data: await this.billing.reconcile(id, c.partnerId) };
  }

  // ───── users ─────
  @Get('users')
  async userList(@CurrentUser() u: AuthUser) {
    const c = await this.c(u);
    this.ctxSvc.requireAdmin(c);
    return { data: await this.users.list(c.partnerId) };
  }

  @Post('users')
  async invite(@CurrentUser() u: AuthUser, @Body() dto: InviteDto, @ClientInfo() ci: ClientCtx) {
    const c = await this.c(u);
    this.ctxSvc.requireOwner(c);
    return { data: await this.users.create(c.partnerId, dto, u.id, ci) };
  }

  @Post('users/:id/disable')
  @HttpCode(200)
  async disable(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.c(u);
    this.ctxSvc.requireOwner(c);
    await this.svc.disableUser(c, id, ci);
    return { data: { ok: true } };
  }
}
