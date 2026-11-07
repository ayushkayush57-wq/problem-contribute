import { Inject, Injectable, Logger } from '@nestjs/common';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PiiService } from '../../common/crypto/pii.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  PUSH_PROVIDERS,
  PushPort,
  PushSubscriptionData,
  WHATSAPP_PROVIDERS,
  WhatsAppPort,
} from '../../integrations/ports';
import { CommsPolicyService, inQuietHours, OptPurpose } from './comms-policy.service';
import { Channel, NotificationsService } from './notifications.service';

export type DeliveryChannel = Channel | 'PUSH';

export interface UserEvent {
  /** Template key; EMAIL/SMS/WHATSAPP templates with this key are used for the matching channel. */
  templateKey: string;
  vars: Record<string, string>;
  idempotencyKey: string;
  /** Always written to the in-app inbox when present (the inbox is the system of record for the customer). */
  inApp?: { kind: string; title: string; body?: string; link?: string };
  /** Overrides the default preference order. */
  channels?: DeliveryChannel[];
  /** Marketing-class events respect quiet hours/NDNC/marketing consent; default TRANSACTIONAL. */
  purpose?: OptPurpose;
}

export interface DispatchResult {
  delivered: DeliveryChannel | null;
  logId: string | null;
  attempts: { channel: DeliveryChannel; outcome: string }[];
  inAppId: string | null;
}

const DEFAULT_ORDER: DeliveryChannel[] = ['WHATSAPP', 'PUSH', 'SMS', 'EMAIL'];

/**
 * Event -> channel selection -> fallback -> delivery logging. Channel order is the customer's: channels they explicitly
 * opted in to (WhatsApp, push) first, then SMS and email. A channel is skipped (and the next tried) when its adapter is
 * unavailable, the opt-in/consent is missing, the destination is missing or no active template exists. Every attempt
 * leaves a notification_logs row; the in-app inbox entry is written regardless.
 */
@Injectable()
export class OrchestratorService {
  private readonly log = new Logger(OrchestratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly pii: PiiService,
    private readonly notifications: NotificationsService,
    private readonly policy: CommsPolicyService,
    @Inject(PUSH_PROVIDERS) private readonly push: PushPort[],
    @Inject(WHATSAPP_PROVIDERS) private readonly wa: WhatsAppPort[],
  ) {}

  async notifyUser(userId: string, ev: UserEvent): Promise<DispatchResult> {
    const result: DispatchResult = { delivered: null, logId: null, attempts: [], inAppId: null };
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { customer: true },
    });
    if (!user) return result;

    if (ev.inApp) {
      const row = await this.prisma.inAppNotification.create({
        data: {
          userId,
          kind: ev.inApp.kind,
          title: ev.inApp.title.slice(0, 160),
          body: ev.inApp.body?.slice(0, 500),
          link: ev.inApp.link,
        },
      });
      result.inAppId = row.id;
    }

    const c = user.customer && !user.customer.anonymizedAt ? user.customer : null;
    const phone = c ? this.pii.decrypt(c.phoneEncrypted) : undefined;
    const email = user.email ?? undefined;
    const purpose = ev.purpose ?? 'TRANSACTIONAL';
    const marketing = purpose === 'MARKETING';

    for (const ch of ev.channels ?? DEFAULT_ORDER) {
      const out = (outcome: string) => result.attempts.push({ channel: ch, outcome });
      try {
        if (ch === 'PUSH') {
          const id = await this.tryPush(userId, c?.id, ev, marketing);
          if (typeof id === 'string' && id.startsWith('ok:')) {
            result.delivered = 'PUSH';
            result.logId = id.slice(3);
            out('SENT');
            break;
          }
          out(id ?? 'unavailable');
          continue;
        }
        if (ch === 'WHATSAPP' && (this.wa[0]?.provider ?? '') === 'whatsapp-disabled') {
          out('channel not configured');
          continue;
        }
        if ((ch === 'WHATSAPP' || ch === 'SMS') && !phone) {
          out('no phone');
          continue;
        }
        if (ch === 'EMAIL' && !email) {
          out('no email');
          continue;
        }
        const logId = await this.notifications.notify({
          templateKey: ev.templateKey,
          channel: ch,
          to: { userId, phone, email },
          vars: ev.vars,
          idempotencyKey: `${ev.idempotencyKey}:${ch}`,
        });
        if (!logId) {
          out('no active template');
          continue;
        }
        const row = await this.prisma.notificationLog.findUnique({
          where: { id: logId },
          select: { status: true, skipReason: true },
        });
        if (row?.status === 'SKIPPED') {
          out(`skipped: ${row.skipReason ?? 'policy'}`);
          continue;
        }
        result.delivered = ch;
        result.logId = logId;
        out('QUEUED');
        break;
      } catch (e) {
        out(`error: ${e instanceof Error ? e.message : 'unknown'}`.slice(0, 120));
        this.log.warn(
          `orchestrated ${ev.templateKey}/${ch} failed: ${e instanceof Error ? e.message : e}`,
        );
      }
    }
    return result;
  }

  /** Returns `ok:<logId>` on success, otherwise a short reason. */
  private async tryPush(
    userId: string,
    customerId: string | undefined,
    ev: UserEvent,
    marketing: boolean,
  ): Promise<string> {
    const adapter = this.push[0];
    if (!adapter || adapter.provider === 'push-disabled') return 'channel not configured';
    if (!customerId) return 'no push subscription';
    const purpose = marketing ? 'MARKETING' : 'TRANSACTIONAL';
    if (!(await this.policy.hasActiveOptIn(userId, 'PUSH', purpose))) return 'no push opt-in';
    if (marketing && inQuietHours(await this.policy.quietHours(), new Date())) return 'quiet hours';
    const subs = await this.prisma.pushSubscription.findMany({
      where: { customerId, revokedAt: null },
    });
    if (!subs.length) return 'no push subscription';
    const key = `${ev.idempotencyKey}:PUSH`;
    const existing = await this.prisma.notificationLog.findUnique({
      where: { idempotencyKey: key },
    });
    if (existing) return `ok:${existing.id}`;
    let sent = 0;
    let lastError = '';
    let provider = adapter.provider;
    let providerRef = '';
    for (const s of subs) {
      const data = JSON.parse(this.crypto.decrypt(s.keysEncrypted)) as PushSubscriptionData;
      try {
        const r = await adapter.send(data, { idempotencyKey: `${key}:${s.id}` });
        if (r.gone) {
          await this.prisma.pushSubscription.update({
            where: { id: s.id },
            data: { revokedAt: new Date() },
          });
          continue;
        }
        await this.prisma.pushSubscription.update({
          where: { id: s.id },
          data: { lastUsedAt: new Date() },
        });
        sent++;
        providerRef = r.providerRef;
        provider = adapter.provider;
      } catch (e) {
        lastError = e instanceof Error ? e.message : 'push failed';
      }
    }
    const row = await this.prisma.notificationLog.create({
      data: {
        userId,
        channel: 'PUSH',
        templateKey: ev.templateKey,
        toEncrypted: this.crypto.encrypt(`push:${subs.length}`),
        toMasked: `push x${subs.length}`,
        toHash: this.pii.blindIndex(`PUSH:${userId}`),
        varsEncrypted: this.crypto.encrypt('{}'),
        status: sent ? 'SENT' : 'FAILED',
        provider,
        providerRef: providerRef || null,
        attempts: 1,
        error: sent ? null : (lastError || 'all subscriptions gone').slice(0, 300),
        sentAt: sent ? new Date() : null,
        idempotencyKey: key,
      },
    });
    return sent ? `ok:${row.id}` : `failed: ${lastError || 'subscription expired'}`.slice(0, 120);
  }
}
