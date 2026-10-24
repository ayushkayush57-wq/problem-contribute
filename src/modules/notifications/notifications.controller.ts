import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  OnModuleInit,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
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
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { LeadHooks } from '../../common/hooks/lead-hooks';
import { AuthUser } from '../../common/types/auth-user';
import { PiiService } from '../../common/crypto/pii.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { Category, Channel, NotificationsService } from './notifications.service';

class TemplateDto {
  @IsIn(['TRANSACTIONAL', 'SECURITY', 'MARKETING']) category!: Category;
  @IsOptional() @IsString() @MaxLength(200) subject?: string;
  @IsString() @Length(3, 5000) body!: string;
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(/^[a-zA-Z][a-zA-Z0-9_]*$/, { each: true })
  allowedVariables!: string[];
  @IsBoolean() active!: boolean;
}
class LogQuery {
  @IsOptional() @IsIn(['QUEUED', 'SENT', 'FAILED', 'SKIPPED', 'DEAD']) status?: string;
  @IsOptional() @IsString() @MaxLength(80) templateKey?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class PrefDto {
  @IsIn(['EMAIL', 'SMS', 'WHATSAPP']) channel!: Channel;
  @IsIn(['TRANSACTIONAL', 'MARKETING']) category!: 'TRANSACTIONAL' | 'MARKETING';
  @IsBoolean() enabled!: boolean;
}

@ApiTags('notifications-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class NotificationsAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly svc: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  @Get('notification-templates')
  @RequirePermissions('notifications:view')
  async templates() {
    return {
      data: await this.prisma.notificationTemplate.findMany({
        orderBy: [{ key: 'asc' }, { channel: 'asc' }],
      }),
    };
  }

  @Put('notification-templates/:key/:channel')
  @RequirePermissions('notifications:manage')
  async upsert(
    @Param('key') key: string,
    @Param('channel') channel: string,
    @Body() dto: TemplateDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (!/^[a-z][a-z0-9._]{2,60}$/.test(key) || !['EMAIL', 'SMS', 'WHATSAPP'].includes(channel))
      throw new BadRequestException('Invalid key or channel');
    this.svc.validateTemplate({ ...dto, channel });
    const where = { key_channel_locale: { key, channel, locale: 'en' } };
    const t = await this.prisma.$transaction(async (tx) => {
      const cur = await tx.notificationTemplate.findUnique({ where });
      const row = cur
        ? await tx.notificationTemplate.update({
            where,
            data: { ...dto, version: { increment: 1 }, updatedBy: u.id },
          })
        : await tx.notificationTemplate.create({
            data: { key, channel, locale: 'en', ...dto, updatedBy: u.id },
          });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'notification_template.changed',
          entityType: 'notification_template',
          entityId: row.id,
          metadata: { key, channel, version: row.version, active: dto.active },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
      return row;
    });
    return { data: t };
  }

  /** Delivery log. Recipients are masked; message bodies are never stored. */
  @Get('notification-logs')
  @RequirePermissions('notifications:view')
  async logs(@Query() q: LogQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where = { status: q.status, templateKey: q.templateKey };
    const [data, total] = await Promise.all([
      this.prisma.notificationLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          channel: true,
          templateKey: true,
          toMasked: true,
          status: true,
          skipReason: true,
          attempts: true,
          provider: true,
          error: true,
          createdAt: true,
          sentAt: true,
        },
      }),
      this.prisma.notificationLog.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }
}

@ApiTags('notification-preferences')
@ApiBearerAuth()
@UserTypes('CUSTOMER', 'AFFILIATE', 'INFLUENCER')
@Controller({ path: 'account/notification-preferences', version: '1' })
export class NotificationPreferencesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async mine(@CurrentUser() u: AuthUser) {
    return {
      data: await this.prisma.notificationPreference.findMany({ where: { userId: u.id } }),
      note: 'Security messages are always delivered and cannot be switched off.',
    };
  }

  @Put()
  async set(@Body() dto: PrefDto, @CurrentUser() u: AuthUser) {
    await this.prisma.notificationPreference.upsert({
      where: {
        userId_channel_category: { userId: u.id, channel: dto.channel, category: dto.category },
      },
      update: { enabled: dto.enabled },
      create: { userId: u.id, channel: dto.channel, category: dto.category, enabled: dto.enabled },
    });
    return { data: { ok: true } };
  }
}

/** Domain event -> notification wiring that does not belong to any one business module. */
@Injectable()
export class NotificationEvents implements OnModuleInit {
  constructor(
    private readonly hooks: LeadHooks,
    private readonly prisma: PrismaService,
    private readonly svc: NotificationsService,
    private readonly pii: PiiService,
  ) {}

  onModuleInit(): void {
    this.hooks.onCreated(async (leadId) => {
      const l = await this.prisma.lead.findUnique({ where: { id: leadId } });
      if (!l || l.status === 'DUPLICATE') return; // never confirm (or reveal) duplicates
      await this.svc.notify({
        templateKey: 'lead.received',
        channel: 'SMS',
        to: { userId: l.customerId ?? undefined, phone: this.pii.decrypt(l.phoneEncrypted) },
        vars: { reference: l.publicId },
        idempotencyKey: `lead.received:${l.id}`,
      });
    });
  }
}
