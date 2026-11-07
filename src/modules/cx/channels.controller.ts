import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { CryptoService, sha256Hex } from '../../common/crypto/crypto.service';
import { AuthUser } from '../../common/types/auth-user';
import { cxLimit } from './limits';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  EMAIL_PROVIDERS,
  EmailPort,
  PUSH_PROVIDERS,
  PushPort,
  PushSubscriptionData,
  SMS_PROVIDERS,
  SmsPort,
  WHATSAPP_PROVIDERS,
  WhatsAppPort,
} from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';
import { CommsPolicyService, OptChannel } from '../notifications/comms-policy.service';
import { OrchestratorService } from '../notifications/orchestrator.service';

const CHANNELS = ['WHATSAPP', 'SMS', 'EMAIL', 'PUSH'] as const;
const PURPOSES = ['TRANSACTIONAL', 'MARKETING'] as const;
type Ch = (typeof CHANNELS)[number];
type Purpose = (typeof PURPOSES)[number];

const LABEL: Record<Ch, string> = {
  WHATSAPP: 'WhatsApp',
  SMS: 'SMS',
  EMAIL: 'Email',
  PUSH: 'Browser notifications',
};

/** Exact wording the customer agrees to; its hash is stored in the proof so the evidence is reproducible. */
export const OPT_IN_STATEMENT: Record<'WHATSAPP' | 'PUSH', Record<Purpose, string>> = {
  WHATSAPP: {
    TRANSACTIONAL:
      'I agree to receive service updates about my enquiries and applications from Fincaploan on WhatsApp on my registered mobile number. I can stop them at any time here or by replying STOP.',
    MARKETING:
      'I agree to receive offers and product information from Fincaploan on WhatsApp on my registered mobile number. This is separate from service updates and I can withdraw it at any time.',
  },
  PUSH: {
    TRANSACTIONAL: 'I agree to receive service notifications from Fincaploan in this browser.',
    MARKETING: 'I agree to receive offers and product information from Fincaploan in this browser.',
  },
};
const hashOf = (text: string): string => sha256Hex(text);

class PrefDto {
  @IsIn(CHANNELS as unknown as string[]) channel!: Ch;
  @IsIn(PURPOSES as unknown as string[]) purpose!: Purpose;
  @IsBoolean() optIn!: boolean;
  /** WhatsApp/push opt-in must be an explicit act: the client sets this only when the customer ticks the box. */
  @IsOptional() @IsBoolean() explicit?: boolean;
  /** Hash of the statement text the customer saw (from GET); must match the current statement. */
  @IsOptional() @IsString() @Matches(/^[0-9a-f]{64}$/) statementHash?: string;
}
class Keys {
  @IsString() @MaxLength(200) @Matches(/^[A-Za-z0-9_-]+={0,2}$/) p256dh!: string;
  @IsString() @MaxLength(100) @Matches(/^[A-Za-z0-9_-]+={0,2}$/) auth!: string;
}
class SubscribeDto {
  @IsString() @MaxLength(600) @Matches(/^https:\/\/[^\s]+$/) endpoint!: string;
  @IsObject() @ValidateNested() @Type(() => Keys) keys!: Keys;
}
class UnsubscribeDto {
  @IsString() @MaxLength(600) endpoint!: string;
}
class InboxQuery {
  @IsOptional() @IsIn(['true', 'false']) unread?: 'true' | 'false';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize?: number;
}

@ApiTags('channel-preferences')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'account/channel-preferences', version: '1' })
export class ChannelPreferencesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: CommsPolicyService,
    private readonly audit: AuditService,
    @Inject(WHATSAPP_PROVIDERS) private readonly wa: WhatsAppPort[],
    @Inject(PUSH_PROVIDERS) private readonly push: PushPort[],
  ) {}

  private async customer(u: AuthUser) {
    const c = await this.prisma.customer.findUnique({ where: { userId: u.id } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  private available(ch: Ch): { available: boolean; simulated: boolean } {
    if (ch === 'WHATSAPP') {
      const p = this.wa[0];
      return { available: !!p && p.provider !== 'whatsapp-disabled', simulated: !!p?.isSimulator };
    }
    if (ch === 'PUSH') {
      const p = this.push[0];
      return { available: !!p && p.provider !== 'push-disabled', simulated: !!p?.isSimulator };
    }
    return { available: true, simulated: false };
  }

  @Get()
  async mine(@CurrentUser() u: AuthUser) {
    const c = await this.customer(u);
    const channels = [];
    for (const ch of CHANNELS) {
      const purposes = [];
      for (const purpose of PURPOSES) {
        const row = await this.policy.latestOptIn(u.id, ch, purpose);
        const explicitChannel = ch === 'WHATSAPP' || ch === 'PUSH';
        const optedIn = explicitChannel
          ? !!row && row.optedOutAt === null
          : !(row && row.optedOutAt);
        const needsMarketingConsent = purpose === 'MARKETING' && !explicitChannel;
        purposes.push({
          purpose,
          optedIn: needsMarketingConsent ? optedIn && c.marketingOptIn : optedIn,
          since: row?.optedInAt ?? null,
          requiresExplicitOptIn: explicitChannel,
          requiresMarketingConsent: needsMarketingConsent && !c.marketingOptIn,
        });
      }
      channels.push({ channel: ch, label: LABEL[ch], ...this.available(ch), purposes });
    }
    const statements = Object.fromEntries(
      (['WHATSAPP', 'PUSH'] as const).map((ch) => [
        ch,
        Object.fromEntries(
          PURPOSES.map((p) => [
            p,
            { text: OPT_IN_STATEMENT[ch][p], hash: hashOf(OPT_IN_STATEMENT[ch][p]) },
          ]),
        ),
      ]),
    );
    return {
      data: {
        channels,
        statements,
        quietHours: await this.policy.quietHours(),
        marketingConsent: c.marketingOptIn,
        notes: [
          'Security messages are always delivered and cannot be switched off.',
          'Marketing is held during quiet hours (IST) and is never sent to numbers on the NDNC/DND registry.',
        ],
      },
    };
  }

  @Put()
  async set(@Body() dto: PrefDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const c = await this.customer(u);
    const channel = dto.channel as OptChannel;
    const explicitChannel = dto.channel === 'WHATSAPP' || dto.channel === 'PUSH';
    if (dto.optIn) {
      if (explicitChannel) {
        const statement = OPT_IN_STATEMENT[dto.channel as 'WHATSAPP' | 'PUSH'][dto.purpose];
        if (dto.explicit !== true || dto.statementHash !== hashOf(statement))
          throw new BadRequestException(
            `${LABEL[dto.channel]} needs your explicit opt-in: confirm the displayed statement`,
          );
        if (!this.available(dto.channel).available)
          throw new ConflictException(`${LABEL[dto.channel]} is not available right now`);
      }
      if (dto.purpose === 'MARKETING' && !explicitChannel && !c.marketingOptIn)
        throw new ConflictException('Grant marketing consent under Consents & privacy first');
    }
    await this.prisma.$transaction(async (tx) => {
      const active = await tx.channelOptIn.findFirst({
        where: { userId: u.id, channel, purpose: dto.purpose, optedOutAt: null },
        orderBy: { optedInAt: 'desc' },
      });
      if (dto.optIn) {
        if (!active)
          await tx.channelOptIn.create({
            data: {
              userId: u.id,
              customerId: c.id,
              channel,
              purpose: dto.purpose,
              source: 'WEB_ACCOUNT',
              proof: {
                method: 'web-checkbox',
                explicit: !!dto.explicit,
                statementHash: dto.statementHash ?? null,
                statement: explicitChannel
                  ? OPT_IN_STATEMENT[dto.channel as 'WHATSAPP' | 'PUSH'][dto.purpose]
                  : null,
                ip: ci.ip ?? null,
                userAgent: ci.userAgent ?? null,
                at: new Date().toISOString(),
              },
            },
          });
      } else if (active) {
        await tx.channelOptIn.update({
          where: { id: active.id },
          data: { optedOutAt: new Date() },
        });
      } else {
        // Record the explicit opt-out so SMS/email (default-on) honour it.
        await tx.channelOptIn.create({
          data: {
            userId: u.id,
            customerId: c.id,
            channel,
            purpose: dto.purpose,
            optedOutAt: new Date(),
            source: 'WEB_ACCOUNT',
            proof: { method: 'web-toggle', ip: ci.ip ?? null, at: new Date().toISOString() },
          },
        });
      }
      if (dto.channel === 'SMS' || dto.channel === 'EMAIL')
        await tx.notificationPreference.upsert({
          where: {
            userId_channel_category: { userId: u.id, channel: dto.channel, category: dto.purpose },
          },
          update: { enabled: dto.optIn },
          create: { userId: u.id, channel: dto.channel, category: dto.purpose, enabled: dto.optIn },
        });
      await this.audit.record(
        {
          actorId: u.id,
          action: dto.optIn ? 'channel.opt_in' : 'channel.opt_out',
          entityType: 'customer',
          entityId: c.id,
          metadata: { channel: dto.channel, purpose: dto.purpose },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
    });
    return { data: { ok: true } };
  }
}

@ApiTags('push')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/push-subscription', version: '1' })
export class PushSubscriptionController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly orchestrator: OrchestratorService,
    @Inject(PUSH_PROVIDERS) private readonly push: PushPort[],
  ) {}

  private async customerId(u: AuthUser): Promise<string> {
    const c = await this.prisma.customer.findUnique({
      where: { userId: u.id },
      select: { id: true },
    });
    if (!c) throw new NotFoundException();
    return c.id;
  }

  /** Public VAPID key and channel state, so the client knows whether to offer push at all. */
  @Get()
  async config(@CurrentUser() u: AuthUser) {
    const customerId = await this.customerId(u);
    const p = this.push[0];
    return {
      data: {
        available: !!p && p.provider !== 'push-disabled',
        simulated: !!p?.isSimulator,
        publicKey: p?.publicKey ?? null,
        subscriptions: await this.prisma.pushSubscription.count({
          where: { customerId, revokedAt: null },
        }),
      },
    };
  }

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: cxLimit(10), ttl: 60_000 } })
  async subscribe(
    @Body() dto: SubscribeDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const customerId = await this.customerId(u);
    const p = this.push[0];
    if (!p || p.provider === 'push-disabled') throw new ConflictException('Push is not available');
    const hash = sha256Hex(dto.endpoint);
    const data: PushSubscriptionData = { endpoint: dto.endpoint, keys: dto.keys };
    const owned = await this.prisma.pushSubscription.findUnique({ where: { endpointHash: hash } });
    if (owned && owned.customerId !== customerId) {
      // A browser profile that changed hands: the endpoint now belongs to the new signed-in customer.
      await this.prisma.pushSubscription.delete({ where: { id: owned.id } });
    }
    const count = await this.prisma.pushSubscription.count({
      where: { customerId, revokedAt: null },
    });
    if (count >= 10 && !(owned && owned.customerId === customerId))
      throw new ConflictException('Too many devices; remove one first');
    await this.prisma.pushSubscription.upsert({
      where: { endpointHash: hash },
      update: {
        keysEncrypted: this.crypto.encrypt(JSON.stringify(data)),
        revokedAt: null,
        customerId,
        userAgent: ci.userAgent,
      },
      create: {
        customerId,
        endpointHash: hash,
        keysEncrypted: this.crypto.encrypt(JSON.stringify(data)),
        userAgent: ci.userAgent,
      },
    });
    return { data: { ok: true } };
  }

  @Delete()
  async unsubscribe(@Body() dto: UnsubscribeDto, @CurrentUser() u: AuthUser) {
    const customerId = await this.customerId(u);
    await this.prisma.pushSubscription.deleteMany({
      where: { customerId, endpointHash: sha256Hex(dto.endpoint) },
    });
    return { data: { ok: true } };
  }

  /** Sends a test wake-up to the caller's own devices (respects opt-in; uses the same pipeline as real events). */
  @Post('test')
  @HttpCode(200)
  @Throttle({ default: { limit: cxLimit(3), ttl: 60_000 } })
  async test(@CurrentUser() u: AuthUser) {
    const r = await this.orchestrator.notifyUser(u.id, {
      templateKey: 'push.test',
      vars: {},
      idempotencyKey: `push.test:${u.id}:${Math.floor(Date.now() / 10_000)}`,
      channels: ['PUSH'],
    });
    return { data: { delivered: r.delivered === 'PUSH', attempts: r.attempts } };
  }
}

@ApiTags('inbox')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/notifications', version: '1' })
export class InboxController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Query() q: InboxQuery, @CurrentUser() u: AuthUser) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const where = { userId: u.id, ...(q.unread === 'true' ? { readAt: null } : {}) };
    const [items, total, unread] = await Promise.all([
      this.prisma.inAppNotification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          kind: true,
          title: true,
          body: true,
          link: true,
          readAt: true,
          createdAt: true,
        },
      }),
      this.prisma.inAppNotification.count({ where }),
      this.prisma.inAppNotification.count({ where: { userId: u.id, readAt: null } }),
    ]);
    return { data: items, meta: { page, pageSize, total, unread } };
  }

  @Get('unread-count')
  async unread(@CurrentUser() u: AuthUser) {
    return {
      data: {
        unread: await this.prisma.inAppNotification.count({
          where: { userId: u.id, readAt: null },
        }),
      },
    };
  }

  @Post('read-all')
  @HttpCode(200)
  async readAll(@CurrentUser() u: AuthUser) {
    const r = await this.prisma.inAppNotification.updateMany({
      where: { userId: u.id, readAt: null },
      data: { readAt: new Date() },
    });
    return { data: { updated: r.count } };
  }

  @Post(':id/read')
  @HttpCode(200)
  async read(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const r = await this.prisma.inAppNotification.updateMany({
      where: { id, userId: u.id, readAt: null },
      data: { readAt: new Date() },
    });
    if (!r.count) {
      const exists = await this.prisma.inAppNotification.findFirst({
        where: { id, userId: u.id },
        select: { id: true },
      });
      if (!exists) throw new NotFoundException();
    }
    return { data: { ok: true } };
  }
}

@ApiTags('notifications-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/channel-health', version: '1' })
export class ChannelHealthController {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: Env,
    @Inject(SMS_PROVIDERS) private readonly sms: SmsPort[],
    @Inject(EMAIL_PROVIDERS) private readonly email: EmailPort[],
    @Inject(WHATSAPP_PROVIDERS) private readonly wa: WhatsAppPort[],
    @Inject(PUSH_PROVIDERS) private readonly push: PushPort[],
  ) {}

  @Get()
  @RequirePermissions('notifications:view')
  async health() {
    const since = new Date(Date.now() - 86_400_000);
    const [grouped, optIns, subs, held] = await Promise.all([
      this.prisma.notificationLog.groupBy({
        by: ['channel', 'status'],
        where: { createdAt: { gt: since } },
        _count: { _all: true },
      }),
      this.prisma.channelOptIn.groupBy({
        by: ['channel', 'purpose'],
        where: { optedOutAt: null },
        _count: { _all: true },
      }),
      this.prisma.pushSubscription.count({ where: { revokedAt: null } }),
      this.prisma.notificationLog.count({ where: { status: 'QUEUED' } }),
    ]);
    const adapters = [
      ...this.sms.map((p) => ({ channel: 'SMS', provider: p.provider, simulator: p.isSimulator })),
      ...this.email.map((p) => ({
        channel: 'EMAIL',
        provider: p.provider,
        simulator: p.provider.startsWith('sim'),
      })),
      ...this.wa.map((p) => ({
        channel: 'WHATSAPP',
        provider: p.provider,
        simulator: p.isSimulator,
      })),
      ...this.push.map((p) => ({
        channel: 'PUSH',
        provider: p.provider,
        simulator: p.isSimulator,
      })),
    ].map((a) => ({
      ...a,
      configured: a.provider !== 'whatsapp-disabled' && a.provider !== 'push-disabled',
    }));
    const channels = ['SMS', 'EMAIL', 'WHATSAPP', 'PUSH'].map((channel) => {
      const rows = grouped.filter((g) => g.channel === channel);
      const n = (s: string) =>
        rows.filter((r) => r.status === s).reduce((a, r) => a + r._count._all, 0);
      const sent = n('SENT');
      const failed = n('FAILED') + n('DEAD');
      return {
        channel,
        sent,
        failed,
        skipped: n('SKIPPED'),
        queued: n('QUEUED'),
        failureRate: sent + failed ? Number((failed / (sent + failed)).toFixed(3)) : null,
      };
    });
    return {
      data: {
        windowHours: 24,
        production: this.env.NODE_ENV === 'production',
        adapters,
        channels,
        optIns: optIns.map((o) => ({
          channel: o.channel,
          purpose: o.purpose,
          active: o._count._all,
        })),
        activePushSubscriptions: subs,
        queuedTotal: held,
      },
    };
  }
}
