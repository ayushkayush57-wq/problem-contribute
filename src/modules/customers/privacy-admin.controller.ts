import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { PiiService } from '../../common/crypto/pii.service';
import { AuthUser } from '../../common/types/auth-user';
import { PrivacyRequestStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';

class ListQuery {
  @IsOptional() @IsEnum(PrivacyRequestStatus) status?: PrivacyRequestStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class ResolveDto {
  @IsString() @Length(5, 1000) resolution!: string;
}

const TERMINAL_APP = [
  'APPROVED',
  'REJECTED',
  'DISBURSED',
  'POLICY_ISSUED',
  'CANCELLED',
  'EXPIRED',
  'COMPLETED',
];

@ApiTags('privacy-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class PrivacyAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly audit: AuditService,
  ) {}

  @Get('privacy-requests')
  @RequirePermissions('privacy:view')
  async list(@Query() q: ListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where = { status: q.status };
    const [data, total] = await Promise.all([
      this.prisma.privacyRequest.findMany({
        where,
        orderBy: { dueAt: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { customer: { select: { publicId: true } } },
      }),
      this.prisma.privacyRequest.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  @Get('customers')
  @RequirePermissions('customers:view')
  async customers(@Query() q: ListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const [rows, total] = await Promise.all([
      this.prisma.customer.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.customer.count(),
    ]);
    return {
      data: rows.map((c) => ({
        id: c.publicId,
        fullName: c.fullName,
        phone: this.pii.mask(c.phoneLast4),
        city: c.city,
        createdAt: c.createdAt,
        anonymized: !!c.anonymizedAt,
      })),
      meta: { page, pageSize, total },
    };
  }

  @Post('privacy-requests/:id/start')
  @HttpCode(200)
  @RequirePermissions('privacy:handle')
  async start(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const r = await this.prisma.privacyRequest.updateMany({
      where: { id, status: 'OPEN' },
      data: { status: 'IN_PROGRESS', handledBy: u.id },
    });
    if (r.count !== 1) throw new ConflictException('Request is not open');
    return { data: { ok: true } };
  }

  /** ACCESS: returns the customer's data as a decrypted package. Every call is audited. */
  @Get('privacy-requests/:id/export')
  @RequirePermissions('privacy:handle', 'sensitive:view')
  @RequireStepUp()
  async exportData(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const req = await this.prisma.privacyRequest.findUnique({
      where: { id },
      include: { customer: true },
    });
    if (!req) throw new NotFoundException();
    if (req.type !== 'ACCESS')
      throw new BadRequestException('Only ACCESS requests can be exported');
    const c = req.customer;
    const [leads, consents, apps] = await Promise.all([
      this.prisma.lead.findMany({
        where: { customerId: c.id },
        select: {
          publicId: true,
          status: true,
          createdAt: true,
          product: { select: { name: true } },
        },
      }),
      this.prisma.consentRecord.findMany({
        where: { subjectType: 'USER', subjectId: c.userId },
        include: { version: { select: { purpose: true, version: true } } },
      }),
      this.prisma.application.findMany({
        where: { customerId: c.id },
        select: { reference: true, status: true, createdAt: true },
      }),
    ]);
    await this.audit.record({
      actorId: u.id,
      action: 'pii.exported',
      entityType: 'customer',
      entityId: c.id,
      metadata: { privacyRequestId: id },
      ip: ci.ip,
      requestId: ci.requestId,
    });
    return {
      data: {
        profile: {
          fullName: c.fullName,
          phone: this.pii.decrypt(c.phoneEncrypted),
          email: c.emailEncrypted ? this.pii.decrypt(c.emailEncrypted) : null,
          city: c.city,
        },
        leads,
        applications: apps,
        consents: consents.map((x) => ({
          purpose: x.version.purpose,
          version: x.version.version,
          granted: x.granted,
          at: x.createdAt,
        })),
      },
    };
  }

  @Post('privacy-requests/:id/reject')
  @HttpCode(200)
  @RequirePermissions('privacy:handle')
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const r = await this.prisma.privacyRequest.updateMany({
      where: { id, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      data: {
        status: 'REJECTED',
        handledBy: u.id,
        resolution: dto.resolution,
        completedAt: new Date(),
      },
    });
    if (r.count !== 1) throw new ConflictException('Request already closed');
    await this.audit.record({
      actorId: u.id,
      action: 'privacy.rejected',
      entityType: 'privacy_request',
      entityId: id,
      ip: ci.ip,
      requestId: ci.requestId,
    });
    return { data: { ok: true } };
  }

  /**
   * Completes a request. DELETION anonymises the customer and their leads, unless a live application
   * exists (legal hold) - then it must be rejected or retried later with a reason.
   */
  @Post('privacy-requests/:id/complete')
  @HttpCode(200)
  @RequirePermissions('privacy:handle')
  @RequireStepUp()
  async complete(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const req = await this.prisma.privacyRequest.findUnique({
      where: { id },
      include: { customer: true },
    });
    if (!req) throw new NotFoundException();
    if (req.status !== 'OPEN' && req.status !== 'IN_PROGRESS')
      throw new ConflictException('Request already closed');
    if (req.type === 'DELETION')
      throw new ConflictException(
        'Deletion is completed through an approved erasure run (POST /admin/erasure-runs), not directly',
      );
    await this.prisma.$transaction(async (tx) => {
      if (req.type === 'DELETION') {
        const live = await tx.application.count({
          where: { customerId: req.customerId, status: { notIn: TERMINAL_APP as never[] } },
        });
        if (live > 0)
          throw new ConflictException('Legal hold: customer has applications in progress');
        const tomb = `deleted:${req.customerId}`;
        await tx.customer.update({
          where: { id: req.customerId },
          data: {
            fullName: null,
            phoneEncrypted: 'deleted',
            phoneHash: tomb,
            phoneLast4: '0000',
            emailEncrypted: null,
            emailHash: null,
            city: null,
            marketingOptIn: false,
            anonymizedAt: new Date(),
          },
        });
        await tx.lead.updateMany({
          where: { customerId: req.customerId },
          data: {
            name: 'Deleted',
            phoneEncrypted: 'deleted',
            phoneLast4: '0000',
            emailEncrypted: null,
            city: null,
          },
        });
        await tx.user.update({
          where: { id: req.customer.userId },
          data: { status: 'DISABLED', fullName: 'Deleted' },
        });
        await tx.userSession.updateMany({
          where: { userId: req.customer.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      const closed = await tx.privacyRequest.updateMany({
        where: { id, status: { in: ['OPEN', 'IN_PROGRESS'] } },
        data: {
          status: 'COMPLETED',
          handledBy: u.id,
          resolution: dto.resolution,
          completedAt: new Date(),
        },
      });
      if (closed.count !== 1) throw new ConflictException('Request already closed');
      await this.audit.record(
        {
          actorId: u.id,
          action: `privacy.${req.type.toLowerCase()}_completed`,
          entityType: 'privacy_request',
          entityId: id,
          metadata: { customerId: req.customerId },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
    });
    return { data: { ok: true } };
  }
}
