import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDate,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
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
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { InvoiceStatus, PartnerUserRole, ReconStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PartnerBillingService } from './partner-billing.service';
import { PartnerFeedsService } from './partner-feeds.service';
import { PartnerKeysService } from './partner-keys.service';
import { PartnerUsersService } from './partner-users.service';
import { PageQuery } from './partner-portal.controller';

const PERM = 'partners:portal_manage';

class CreateUserDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(2, 100) fullName!: string;
  @IsEnum(PartnerUserRole) role!: PartnerUserRole;
}
class SlaDto {
  @IsOptional() @IsInt() @Min(1) @Max(720) firstResponseHours?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(2160) decisionHours?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) dailyLeadCap?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(10_000_000) monthlyLeadCap?: number | null;
}
class KeysQuery {
  @IsOptional() @IsUUID() partnerId?: string;
}
class FeedQuery extends PageQuery {
  @IsOptional() @IsUUID() partnerId?: string;
}
class NoteDto {
  @IsString() @Length(5, 500) note!: string;
}
class GenerateDto {
  @IsUUID() partnerId!: string;
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) period!: string;
}
class InvoiceQuery extends PageQuery {
  @IsOptional() @IsUUID() partnerId?: string;
  @IsOptional() @IsEnum(InvoiceStatus) status?: InvoiceStatus;
}
class StatementQuery extends PageQuery {
  @IsOptional() @IsUUID() partnerId?: string;
  @IsOptional() @IsEnum(ReconStatus) status?: ReconStatus;
}
class AdminKeyDto {
  @IsUUID() partnerId!: string;
  @IsString() @Length(3, 80) name!: string;
  @IsArray() @IsString({ each: true }) scopes!: string[];
  @IsOptional() @Type(() => Date) @IsDate() expiresAt?: Date;
}
class StatusMoveDto {
  @IsIn(['PAID', 'VOID', 'DISPUTED']) to!: 'PAID' | 'VOID' | 'DISPUTED';
}

@ApiTags('partner-ops')
@ApiBearerAuth()
@Controller({ version: '1' })
export class PartnerOpsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly users: PartnerUsersService,
    private readonly keys: PartnerKeysService,
    private readonly feeds: PartnerFeedsService,
    private readonly billing: PartnerBillingService,
  ) {}

  // ───── overview ─────
  @Get('admin/partner-ops/partners')
  @RequirePermissions(PERM)
  async partners() {
    const rows = await this.prisma.partner.findMany({
      where: { status: 'APPROVED' },
      orderBy: { displayName: 'asc' },
      take: 200,
      include: {
        slaPolicy: true,
        _count: {
          select: {
            partnerUsers: { where: { disabledAt: null } },
            apiKeys: { where: { revokedAt: null } },
          },
        },
      },
    });
    return {
      data: rows.map((p) => ({
        id: p.id,
        publicId: p.publicId,
        name: p.displayName,
        type: p.type,
        users: p._count.partnerUsers,
        activeKeys: p._count.apiKeys,
        sla: p.slaPolicy
          ? {
              firstResponseHours: p.slaPolicy.firstResponseHours,
              decisionHours: p.slaPolicy.decisionHours,
            }
          : null,
      })),
    };
  }

  // ───── partner users ─────
  @Get('admin/partners/:id/users')
  @RequirePermissions(PERM)
  async userList(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.users.list(id) };
  }

  @Post('admin/partners/:id/users')
  @RequirePermissions(PERM)
  @RequireStepUp()
  async userCreate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateUserDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.users.create(id, dto, u.id, ci) };
  }

  @Post('admin/partners/:id/users/:memberId/disable')
  @HttpCode(200)
  @RequirePermissions(PERM)
  @RequireStepUp()
  async userDisable(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.users.setDisabled(id, memberId, true, u.id, ci);
    return { data: { ok: true } };
  }

  @Post('admin/partners/:id/users/:memberId/enable')
  @HttpCode(200)
  @RequirePermissions(PERM)
  @RequireStepUp()
  async userEnable(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.users.setDisabled(id, memberId, false, u.id, ci);
    return { data: { ok: true } };
  }

  @Post('admin/partners/:id/users/:memberId/resend-invite')
  @HttpCode(200)
  @RequirePermissions(PERM)
  async resend(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.users.resendInvite(id, memberId, ci);
    return { data: { ok: true } };
  }

  // ───── SLA policy ─────
  @Get('admin/partner-ops/partners/:id/sla')
  @RequirePermissions(PERM)
  async slaGet(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.prisma.partnerSlaPolicy.findUnique({ where: { partnerId: id } }) };
  }

  @Put('admin/partner-ops/partners/:id/sla')
  @RequirePermissions(PERM)
  async slaPut(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SlaDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (!(await this.prisma.partner.count({ where: { id } }))) throw new NotFoundException();
    const data = {
      firstResponseHours: dto.firstResponseHours ?? null,
      decisionHours: dto.decisionHours ?? null,
      dailyLeadCap: dto.dailyLeadCap ?? null,
      monthlyLeadCap: dto.monthlyLeadCap ?? null,
      updatedBy: u.id,
    };
    const row = await this.prisma.partnerSlaPolicy.upsert({
      where: { partnerId: id },
      update: data,
      create: { partnerId: id, ...data },
    });
    await this.audit.record({
      actorId: u.id,
      action: 'partner_portal.sla_updated',
      entityType: 'partner',
      entityId: id,
      metadata: data,
      ip: ci.ip,
      requestId: ci.requestId,
    });
    return { data: row };
  }

  // ───── API keys ─────
  @Get('admin/partner-ops/api-keys')
  @RequirePermissions(PERM)
  async keyList(@Query() q: KeysQuery) {
    return { data: await this.keys.list(q.partnerId) };
  }

  @Post('admin/partner-ops/api-keys')
  @RequirePermissions(PERM)
  @RequireStepUp()
  async keyCreate(
    @Body() dto: AdminKeyDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const { partnerId, ...rest } = dto;
    return { data: await this.keys.create(partnerId, rest, u.id, ci) };
  }

  @Post('admin/partner-ops/api-keys/:id/revoke')
  @HttpCode(200)
  @RequirePermissions(PERM)
  @RequireStepUp()
  async keyRevoke(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.keys.revoke(id, undefined, u.id, ci);
    return { data: { ok: true } };
  }

  // ───── feed runs ─────
  @Get('admin/partner-ops/feeds')
  @RequirePermissions('feeds:manage')
  async feedList(@Query() q: FeedQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.feeds.list(q.partnerId, page, pageSize);
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Get('admin/partner-ops/feeds/:id')
  @RequirePermissions('feeds:manage')
  async feedGet(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.feeds.get(id) };
  }

  @Post('admin/partner-ops/feeds/:id/apply')
  @HttpCode(200)
  @RequirePermissions('feeds:manage')
  @RequireStepUp()
  async feedApply(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.feeds.apply(id, u.id, ci) };
  }

  @Post('admin/partner-ops/feeds/:id/reject')
  @HttpCode(200)
  @RequirePermissions('feeds:manage')
  async feedReject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.feeds.reject(id, dto.note, u.id, ci);
    return { data: { ok: true } };
  }

  // ───── invoices ─────
  @Get('admin/partner-ops/invoices')
  @RequirePermissions(PERM)
  async invoices(@Query() q: InvoiceQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.billing.list({ partnerId: q.partnerId, status: q.status, page, pageSize });
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Post('admin/partner-ops/invoices/generate')
  @HttpCode(200)
  @RequirePermissions(PERM)
  async generate(
    @Body() dto: GenerateDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.billing.generateDraft(dto.partnerId, dto.period, u.id, ci) };
  }

  @Get('admin/partner-ops/invoices/:id')
  @RequirePermissions(PERM)
  async invoice(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.billing.get(id) };
  }

  @Get('admin/partner-ops/invoices/:id/print')
  @RequirePermissions(PERM)
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'private, no-store')
  print(@Param('id', ParseUUIDPipe) id: string) {
    return this.billing.printHtml(id);
  }

  /** Maker step: creates an approval request. A DIFFERENT staff member approves it on /admin/approvals (step-up). */
  @Post('admin/partner-ops/invoices/:id/request-issue')
  @HttpCode(200)
  @RequirePermissions(PERM)
  @RequireStepUp()
  async requestIssue(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const r = await this.billing.requestIssue(id, u.id, ci);
    return { data: { approvalId: r.id, status: r.status } };
  }

  @Post('admin/partner-ops/invoices/:id/status')
  @HttpCode(200)
  @RequirePermissions(PERM)
  @RequireStepUp()
  async move(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusMoveDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.billing.setStatus(id, dto.to, u.id, ci);
    return { data: { ok: true } };
  }

  // ───── statements / reconciliation ─────
  @Get('admin/partner-ops/statements')
  @RequirePermissions(PERM)
  async statements(@Query() q: StatementQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.billing.listStatements({
      partnerId: q.partnerId,
      status: q.status,
      page,
      pageSize,
    });
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Get('admin/partner-ops/statements/:id')
  @RequirePermissions(PERM)
  async statement(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.billing.reconcile(id) };
  }

  @Post('admin/partner-ops/statements/:id/resolve')
  @HttpCode(200)
  @RequirePermissions(PERM)
  async resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.billing.resolveStatement(id, dto.note, u.id, ci);
    return { data: { ok: true } };
  }
}
