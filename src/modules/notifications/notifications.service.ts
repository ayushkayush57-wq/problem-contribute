import { BadRequestException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PiiService } from '../../common/crypto/pii.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import {
  EMAIL_PROVIDERS,
  EmailPort,
  SMS_PROVIDERS,
  SmsPort,
  WHATSAPP_PROVIDERS,
  WhatsAppPort,
} from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';
import { CommsPolicyService, endOfQuietHours, inQuietHours } from './comms-policy.service';

export type Channel = 'EMAIL' | 'SMS' | 'WHATSAPP';
export type Category = 'TRANSACTIONAL' | 'SECURITY' | 'MARKETING';

const VAR = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;
const MAX_PER_HOUR: Record<Category, number> = { TRANSACTIONAL: 5, SECURITY: 10, MARKETING: 2 };

export const placeholders = (text: string): string[] => [
  ...new Set([...text.matchAll(VAR)].map((m) => m[1]!)),
];
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200);

/** Defaults intentionally contain no amounts, balances, identity numbers or health data. */
const DEFAULTS: {
  key: string;
  channel: Channel;
  category: Category;
  subject?: string;
  body: string;
  vars: string[];
}[] = [
  {
    key: 'lead.received',
    channel: 'SMS',
    category: 'TRANSACTIONAL',
    body: 'We have received your enquiry {{reference}}. We will contact you shortly.',
    vars: ['reference'],
  },
  {
    key: 'application.info_requested',
    channel: 'SMS',
    category: 'TRANSACTIONAL',
    body: 'More information is needed for application {{reference}}. Please sign in to view the request.',
    vars: ['reference'],
  },
  {
    key: 'auth.password_reset',
    channel: 'EMAIL',
    category: 'SECURITY',
    subject: 'Reset your password',
    body: 'Hello {{name}},\n\nWe received a request to reset your password. Open this link within 30 minutes to choose a new one:\n{{link}}\n\nIf you did not ask for this, ignore this email; your password stays unchanged.',
    vars: ['name', 'link'],
  },
  {
    key: 'auth.password_changed',
    channel: 'EMAIL',
    category: 'SECURITY',
    subject: 'Your password was changed',
    body: 'Hello {{name}},\n\nYour password was just changed and all your sessions were signed out. If this was not you, contact support immediately.',
    vars: ['name'],
  },
  {
    key: 'auth.mfa_reset',
    channel: 'EMAIL',
    category: 'SECURITY',
    subject: 'Your two-step verification was reset',
    body: 'Hello {{name}},\n\nAn administrator reset your authenticator. You will be asked to enrol a new one the next time you sign in. If you did not expect this, contact your security team.',
    vars: ['name'],
  },
  {
    key: 'publisher.activated',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'Your publisher account is active',
    body: 'Hello {{name}},\n\nYour account has been approved and is now active. You can sign in to the portal to see available campaigns.',
    vars: ['name'],
  },
  {
    key: 'payout.paid',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'Payout {{reference}} completed',
    body: 'Hello {{name}},\n\nYour payout {{reference}} has been completed. Sign in to the portal for details.',
    vars: ['name', 'reference'],
  },
  {
    key: 'payout.failed',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'Payout {{reference}} could not be completed',
    body: 'Hello {{name}},\n\nYour payout {{reference}} could not be completed. The amount has been returned to your balance. Please check your payout details in the portal.',
    vars: ['name', 'reference'],
  },
  {
    key: 'support.reply',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'Update on support ticket {{reference}}',
    body: 'Hello {{name}},\n\nThere is a new reply on your support ticket {{reference}}. Please sign in to read it.',
    vars: ['name', 'reference'],
  },
  {
    key: 'support.reply',
    channel: 'SMS',
    category: 'TRANSACTIONAL',
    body: 'There is a new reply on your support ticket {{reference}}. Please sign in to read it.',
    vars: ['reference'],
  },
];

interface SendInput {
  templateKey: string;
  channel: Channel;
  to: { userId?: string; phone?: string; email?: string };
  vars: Record<string, string>;
  idempotencyKey: string;
  locale?: string;
}

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly log = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly pii: PiiService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
    @Inject(EMAIL_PROVIDERS) private readonly email: EmailPort[],
    @Inject(SMS_PROVIDERS) private readonly sms: SmsPort[],
    @Inject(WHATSAPP_PROVIDERS) private readonly wa: WhatsAppPort[],
    private readonly policy: CommsPolicyService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.jobs.register<{ logId: string }>(
      'notification.send',
      (p, ctx) => this.deliver(p.logId, ctx.attempt >= ctx.maxAttempts),
      { baseBackoffMs: 15_000 },
    );
    try {
      await this.ensureDefaults();
    } catch {
      /* seeded lazily on first admin access */
    }
  }

  async ensureDefaults(): Promise<void> {
    for (const d of DEFAULTS) {
      await this.prisma.notificationTemplate.upsert({
        where: { key_channel_locale: { key: d.key, channel: d.channel, locale: 'en' } },
        update: {},
        create: {
          key: d.key,
          channel: d.channel,
          category: d.category,
          subject: d.subject,
          body: d.body,
          allowedVariables: d.vars,
        },
      });
    }
  }

  /** Templates may only use declared variables. Checked on every save so a typo can never ship. */
  validateTemplate(t: {
    subject?: string | null;
    body: string;
    allowedVariables: string[];
    channel: string;
  }): void {
    const used = placeholders(`${t.subject ?? ''}\n${t.body}`);
    const bad = used.filter((v) => !t.allowedVariables.includes(v));
    if (bad.length)
      throw new BadRequestException(`Template uses undeclared variables: ${bad.join(', ')}`);
    if (t.channel === 'SMS' && t.body.length > 480)
      throw new BadRequestException('SMS body too long (max 480 characters)');
    if (t.channel === 'EMAIL' && !t.subject)
      throw new BadRequestException('Email templates need a subject');
    // WhatsApp business-initiated messages must be pre-approved templates; `subject` carries the approved template name.
    if (t.channel === 'WHATSAPP' && !/^[a-z0-9_]{1,512}$/.test(t.subject ?? ''))
      throw new BadRequestException(
        'WhatsApp templates need the approved template id (lowercase letters, digits, underscores) in the subject field',
      );
    if (/[<>]/.test(t.body) && t.channel !== 'EMAIL')
      throw new BadRequestException('Markup is not allowed in SMS/WhatsApp bodies');
  }

  private render(text: string, vars: Record<string, string>, escape: boolean): string {
    return text.replace(VAR, (_m, name: string) => {
      const v = vars[name];
      if (v === undefined || v === '')
        throw new BadRequestException(`Missing template variable: ${name}`);
      return escape ? esc(clean(v)) : clean(v);
    });
  }

  /** Never throws into business flows; failures are logged. Returns the log id (or null if skipped before logging). */
  async notify(input: SendInput): Promise<string | null> {
    try {
      return await this.send(input);
    } catch (e) {
      this.log.warn(
        `notification ${input.templateKey}/${input.channel} not queued: ${e instanceof Error ? e.message : e}`,
      );
      return null;
    }
  }

  async send(i: SendInput): Promise<string | null> {
    const existing = await this.prisma.notificationLog.findUnique({
      where: { idempotencyKey: i.idempotencyKey },
    });
    if (existing) return existing.id;
    const t = await this.prisma.notificationTemplate.findUnique({
      where: {
        key_channel_locale: { key: i.templateKey, channel: i.channel, locale: i.locale ?? 'en' },
      },
    });
    const dest = i.channel === 'EMAIL' ? i.to.email : i.to.phone;
    if (!t || !t.active) return null;
    if (!dest)
      throw new BadRequestException(`No ${i.channel === 'EMAIL' ? 'email' : 'phone'} destination`);
    // validate variables up-front: a broken call fails loudly instead of sending half a message
    this.render(`${t.subject ?? ''} ${t.body}`, i.vars, false);

    const category = t.category as Category;
    const masked =
      i.channel === 'EMAIL' ? dest.replace(/^(.).*(@.*)$/, '$1***$2') : `******${dest.slice(-4)}`;
    const base = {
      userId: i.to.userId,
      channel: i.channel,
      templateKey: i.templateKey,
      toEncrypted: this.crypto.encrypt(dest),
      toMasked: masked,
      toHash: this.pii.blindIndex(`${i.channel}:${dest}`),
      varsEncrypted: this.crypto.encrypt(JSON.stringify(i.vars)),
      idempotencyKey: i.idempotencyKey,
    };
    const skip = async (reason: string) => {
      const l = await this.prisma.notificationLog.create({
        data: { ...base, status: 'SKIPPED', skipReason: reason },
      });
      return l.id;
    };

    if (category !== 'SECURITY' && i.to.userId) {
      const pref = await this.prisma.notificationPreference.findUnique({
        where: { userId_channel_category: { userId: i.to.userId, channel: i.channel, category } },
      });
      if (pref && !pref.enabled) return skip('recipient opted out');
    }
    const purpose = category === 'MARKETING' ? 'MARKETING' : 'TRANSACTIONAL';
    if (i.channel === 'WHATSAPP') {
      // WhatsApp needs an explicit, evidenced opt-in for every purpose; there is no implicit default.
      if (!i.to.userId || !(await this.policy.hasActiveOptIn(i.to.userId, 'WHATSAPP', purpose)))
        return skip('no whatsapp opt-in');
    } else if (category !== 'SECURITY' && i.to.userId) {
      if (await this.policy.hasExplicitOptOut(i.to.userId, i.channel, purpose))
        return skip('recipient opted out');
    }
    if (
      category === 'MARKETING' &&
      i.channel !== 'EMAIL' &&
      (await this.policy.isOnNdnc(this.pii.blindIndex(dest)))
    )
      return skip('number on NDNC registry');
    if (category === 'MARKETING') {
      const c = i.to.userId
        ? await this.prisma.customer.findUnique({
            where: { userId: i.to.userId },
            select: { marketingOptIn: true },
          })
        : null;
      if (!c?.marketingOptIn) return skip('no marketing consent');
    }
    const recent = await this.prisma.notificationLog.count({
      where: {
        templateKey: i.templateKey,
        channel: i.channel,
        createdAt: { gt: new Date(Date.now() - 3_600_000) },
        toHash: base.toHash,
        status: { in: ['QUEUED', 'SENT', 'FAILED'] },
      },
    });
    if (recent >= MAX_PER_HOUR[category]) return skip('rate limited');

    // Marketing is held (not dropped) during quiet hours and released when they end.
    const qh = category === 'MARKETING' ? await this.policy.quietHours() : null;
    const now = new Date();
    const runAt = qh && inQuietHours(qh, now) ? endOfQuietHours(qh, now) : undefined;
    const log = await this.prisma.$transaction(async (tx) => {
      const l = await tx.notificationLog.create({ data: base });
      await this.jobs.enqueue(
        'notification.send',
        { logId: l.id },
        { dedupeKey: `n:${l.id}`, maxAttempts: 5, runAt },
        tx,
      );
      return l;
    });
    return log.id;
  }

  /** Job body. Idempotent; tries providers in order (fallback), retries via the job layer, dead-letters with an alert. */
  async deliver(logId: string, lastAttempt: boolean): Promise<void> {
    const l = await this.prisma.notificationLog.findUnique({ where: { id: logId } });
    if (!l || (l.status !== 'QUEUED' && l.status !== 'FAILED')) return;
    const t = await this.prisma.notificationTemplate.findFirst({
      where: { key: l.templateKey, channel: l.channel, active: true },
    });
    if (!t) {
      await this.prisma.notificationLog.update({
        where: { id: l.id },
        data: { status: 'SKIPPED', skipReason: 'template disabled before delivery' },
      });
      return;
    }
    const to = this.crypto.decrypt(l.toEncrypted);
    const vars = JSON.parse(this.crypto.decrypt(l.varsEncrypted)) as Record<string, string>;
    const errors: string[] = [];
    const chain: { provider: string; run: () => Promise<{ providerRef: string }> }[] =
      l.channel === 'EMAIL'
        ? this.email.map((p) => ({
            provider: p.provider,
            run: () =>
              p.send(
                to,
                this.render(t.subject ?? '', vars, false),
                `<p>${this.render(t.body, vars, true).replace(/\n/g, '<br>')}</p>`,
                this.render(t.body, vars, false),
                { idempotencyKey: l.id },
              ),
          }))
        : l.channel === 'SMS'
          ? this.sms.map((p) => ({
              provider: p.provider,
              run: () => p.send(to, this.render(t.body, vars, false), { idempotencyKey: l.id }),
            }))
          : this.wa.map((p) => ({
              provider: p.provider,
              run: () =>
                t.subject
                  ? p.sendTemplate(
                      to,
                      {
                        templateName: t.subject,
                        language: t.locale,
                        variables: t.allowedVariables.map((v) => clean(vars[v] ?? '')),
                      },
                      { idempotencyKey: l.id },
                    )
                  : p.send(to, this.render(t.body, vars, false), { idempotencyKey: l.id }),
            }));
    for (const c of chain) {
      try {
        const r = await c.run();
        await this.prisma.notificationLog.update({
          where: { id: l.id },
          data: {
            ...(t.category === 'SECURITY' ? { varsEncrypted: this.crypto.encrypt('{}') } : {}), // one-time links/codes must not linger
            status: 'SENT',
            provider: c.provider,
            providerRef: r.providerRef,
            sentAt: new Date(),
            attempts: { increment: 1 },
            error: errors.length ? `fallback after: ${errors.join('; ')}`.slice(0, 500) : null,
          },
        });
        return;
      } catch (e) {
        errors.push(`${c.provider}: ${e instanceof Error ? e.message : e}`);
      }
    }
    const msg = errors.join('; ').slice(0, 500);
    await this.prisma.notificationLog.update({
      where: { id: l.id },
      data: { status: lastAttempt ? 'DEAD' : 'FAILED', error: msg, attempts: { increment: 1 } },
    });
    if (lastAttempt)
      await this.audit.record({
        actorType: 'SYSTEM',
        action: 'notification.dead_lettered',
        entityType: 'notification',
        entityId: l.id,
        metadata: { template: l.templateKey, channel: l.channel, error: msg.slice(0, 200) },
      });
    throw new Error(msg);
  }

  // ───────────── convenience for domain events ─────────────
  async notifyUser(
    userId: string,
    templateKey: string,
    channel: Channel,
    vars: Record<string, string>,
    idempotencyKey: string,
  ): Promise<void> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { customer: true },
    });
    if (!u) return;
    const phone =
      u.customer && !u.customer.anonymizedAt
        ? this.pii.decrypt(u.customer.phoneEncrypted)
        : undefined;
    await this.notify({
      templateKey,
      channel,
      to: { userId, email: u.email ?? undefined, phone },
      vars,
      idempotencyKey,
    });
  }
}
