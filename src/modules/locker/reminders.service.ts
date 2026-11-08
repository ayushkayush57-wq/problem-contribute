import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma, ReminderKind } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { OrchestratorService } from '../notifications/orchestrator.service';
import { SettingsService } from '../settings/settings.service';
import {
  addDays,
  DEFAULT_CHANNELS,
  DEFAULT_LEAD_DAYS,
  dateOnly,
  dedupeKey,
  emiOccurrences,
  istDate,
  isOfferKey,
  groupKey,
  muteKey,
  offerLeadDay,
  plan,
  ReminderChannel,
  ReminderKindName,
  safeVar,
  whenLabel,
} from './reminder.rules';

/**
 * Transactional vs marketing, decided once here:
 *  - A reminder about something the customer already owns or tracks (EMI date, policy end date, premium date, expiring
 *    document) is a TRANSACTIONAL service message. It contains no offer, no amounts and no policy number.
 *  - An invitation to compare or buy a renewal is MARKETING: it is generated only when the platform setting
 *    `reminders.renewal_offer_enabled` is on AND the customer has given marketing consent, it uses a MARKETING template
 *    (quiet hours, NDNC and consent are enforced again by the delivery pipeline), and it never writes an inbox entry.
 */
type Tpl = {
  key: string;
  channel: 'SMS' | 'EMAIL';
  category: 'TRANSACTIONAL' | 'MARKETING';
  subject?: string;
  body: string;
  vars: string[];
};
const TEMPLATES: Tpl[] = [
  {
    key: 'reminder.emi_due',
    channel: 'SMS',
    category: 'TRANSACTIONAL',
    body: 'Reminder from your Fincaploan tracker: your {{lender}} EMI is due on {{date}} ({{when}}). You can mute this reminder in your account.',
    vars: ['lender', 'date', 'when'],
  },
  {
    key: 'reminder.emi_due',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'EMI reminder: {{lender}} due {{date}}',
    body: 'Hello,\n\nYour {{lender}} EMI is due on {{date}} ({{when}}). This reminder comes from the loan tracker in your Fincaploan account, based on the details you entered. You can change or mute reminders in your account.',
    vars: ['lender', 'date', 'when'],
  },
  {
    key: 'reminder.policy_renewal',
    channel: 'SMS',
    category: 'TRANSACTIONAL',
    body: 'Reminder from your Fincaploan locker: your {{insurer}} {{product}} policy ends on {{date}} ({{when}}). Check your policy papers and renew with your insurer in time.',
    vars: ['insurer', 'product', 'date', 'when'],
  },
  {
    key: 'reminder.policy_renewal',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'Policy renewal reminder: {{insurer}} ends {{date}}',
    body: 'Hello,\n\nYour {{insurer}} {{product}} policy ends on {{date}} ({{when}}), based on the dates you saved in your Fincaploan policy locker. Please check your policy documents and renew with your insurer before it lapses. You can change or mute reminders in your account.',
    vars: ['insurer', 'product', 'date', 'when'],
  },
  {
    key: 'reminder.premium_due',
    channel: 'SMS',
    category: 'TRANSACTIONAL',
    body: 'Reminder from your Fincaploan locker: the premium for your {{insurer}} policy is due on {{date}} ({{when}}).',
    vars: ['insurer', 'date', 'when'],
  },
  {
    key: 'reminder.premium_due',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'Premium reminder: {{insurer}} due {{date}}',
    body: 'Hello,\n\nThe premium for your {{insurer}} policy is due on {{date}} ({{when}}), based on the date you saved in your Fincaploan locker.',
    vars: ['insurer', 'date', 'when'],
  },
  {
    key: 'reminder.doc_expiry',
    channel: 'SMS',
    category: 'TRANSACTIONAL',
    body: 'Reminder from your Fincaploan vault: a saved document ({{doc}}) expires on {{date}} ({{when}}). Upload a fresh copy if you will need it.',
    vars: ['doc', 'date', 'when'],
  },
  {
    key: 'reminder.doc_expiry',
    channel: 'EMAIL',
    category: 'TRANSACTIONAL',
    subject: 'Document expiring: {{doc}} on {{date}}',
    body: 'Hello,\n\nA document in your Fincaploan vault ({{doc}}) expires on {{date}} ({{when}}). Upload a fresh copy if you will need it for an application.',
    vars: ['doc', 'date', 'when'],
  },
  {
    key: 'reminder.policy_renewal_offer',
    channel: 'SMS',
    category: 'MARKETING',
    body: 'Your {{insurer}} policy ends on {{date}}. You can compare renewal options on Fincaploan. You are receiving this because you agreed to offers from us.',
    vars: ['insurer', 'date'],
  },
  {
    key: 'reminder.policy_renewal_offer',
    channel: 'EMAIL',
    category: 'MARKETING',
    subject: 'Compare renewal options for your {{insurer}} policy',
    body: 'Hello,\n\nYour {{insurer}} policy ends on {{date}}. You can compare renewal options on Fincaploan. You are receiving this offer because you agreed to marketing messages; you can withdraw that consent in your account at any time.',
    vars: ['insurer', 'date'],
  },
];

const KIND_TEMPLATE: Record<ReminderKindName, string> = {
  EMI_DUE: 'reminder.emi_due',
  POLICY_RENEWAL: 'reminder.policy_renewal',
  PREMIUM_DUE: 'reminder.premium_due',
  DOC_EXPIRY: 'reminder.doc_expiry',
};
const PRODUCT_LABEL: Record<string, string> = {
  HEALTH: 'health',
  TERM_LIFE: 'term life',
  LIFE_SAVINGS: 'life savings',
  MOTOR_CAR: 'car',
  MOTOR_TWO_WHEELER: 'two-wheeler',
  TRAVEL: 'travel',
  HOME: 'home',
  PERSONAL_ACCIDENT: 'personal accident',
  OTHER: 'insurance',
};
const MAX_ATTEMPTS = 3;
const HORIZON_DAYS = 2;
const fmt = (day: string) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return `${String(d).padStart(2, '0')} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
};

interface Subject {
  rowWhere: { policyId?: string; loanId?: string; vaultDocumentId?: string };
  kind: ReminderKindName;
  id: string;
  customerId: string;
  dueDays: string[];
  label: string;
  vars: Record<string, string>;
  marketingOffer?: boolean;
}

@Injectable()
export class RemindersService implements OnModuleInit {
  private readonly log = new Logger(RemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly settings: SettingsService,
    private readonly orchestrator: OrchestratorService,
  ) {}

  onModuleInit(): void {
    this.jobs.register('reminders.generate', () => this.generate().then(() => undefined), {
      recurringMs: 6 * 3_600_000,
    });
    this.jobs.register('reminders.dispatch', () => this.dispatch().then(() => undefined), {
      recurringMs: 15 * 60_000,
    });
  }

  async ensureTemplates(): Promise<void> {
    for (const d of TEMPLATES)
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

  // ───────────── generation ─────────────
  private async ruleFor(customerIds: string[]) {
    const rows = await this.prisma.reminderRule.findMany({
      where: { customerId: { in: customerIds } },
    });
    const m = new Map(rows.map((r) => [`${r.customerId}:${r.kind}`, r]));
    return (customerId: string, kind: ReminderKindName) => {
      const r = m.get(`${customerId}:${kind}`);
      return {
        active: r ? r.active : true,
        leadDays: r ? r.leadDays : DEFAULT_LEAD_DAYS[kind],
        channels: (r && r.channels.length ? r.channels : DEFAULT_CHANNELS).filter(
          (c): c is ReminderChannel => c !== 'VOICE',
        ),
      };
    };
  }

  private async mutedKeys(customerIds: string[]): Promise<Set<string>> {
    const rows = await this.prisma.reminder.findMany({
      where: { customerId: { in: customerIds }, dedupeKey: { startsWith: 'MUTE:' } },
      select: { dedupeKey: true },
    });
    return new Set(rows.map((r) => r.dedupeKey));
  }

  private async subjects(now: Date): Promise<Subject[][]> {
    // Yields batches so memory stays flat with many customers.
    const today = istDate(now);
    const from = addDays(today, -1);
    const to = addDays(today, 40);
    const out: Subject[][] = [];
    const live = { deletedAt: null, status: 'ACTIVE' as const };
    const cust = { customer: { anonymizedAt: null } };

    let cursor: string | undefined;
    for (;;) {
      const loans: Prisma.CustomerLoanGetPayload<object>[] =
        await this.prisma.customerLoan.findMany({
          where: { ...live, ...cust },
          orderBy: { id: 'asc' },
          take: 500,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
      if (!loans.length) break;
      cursor = loans[loans.length - 1]!.id;
      out.push(
        loans.map((l) => ({
          kind: 'EMI_DUE' as const,
          id: l.id,
          customerId: l.customerId,
          rowWhere: { loanId: l.id },
          dueDays: emiOccurrences(
            l.emiDay,
            from,
            to,
            l.tenureEndDate ? dateOnly(l.tenureEndDate) : null,
          ),
          label: l.lenderName,
          vars: { lender: safeVar(l.lenderName) },
        })),
      );
    }
    cursor = undefined;
    for (;;) {
      const pols: Prisma.CustomerPolicyGetPayload<object>[] =
        await this.prisma.customerPolicy.findMany({
          where: { ...live, ...cust },
          orderBy: { id: 'asc' },
          take: 500,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
      if (!pols.length) break;
      cursor = pols[pols.length - 1]!.id;
      const batch: Subject[] = [];
      for (const p of pols) {
        const base = {
          id: p.id,
          customerId: p.customerId,
          rowWhere: { policyId: p.id },
          label: p.insurerName,
        };
        const vars = {
          insurer: safeVar(p.insurerName),
          product: PRODUCT_LABEL[p.type] ?? 'insurance',
        };
        const end = dateOnly(p.endDate);
        if (end >= from) batch.push({ ...base, kind: 'POLICY_RENEWAL', dueDays: [end], vars });
        const np = p.nextPremiumDue ? dateOnly(p.nextPremiumDue) : null;
        if (np && np >= from && p.premiumFrequency !== 'SINGLE')
          batch.push({ ...base, kind: 'PREMIUM_DUE', dueDays: [np], vars });
      }
      out.push(batch);
    }
    cursor = undefined;
    for (;;) {
      const docs: Prisma.CustomerVaultDocumentGetPayload<object>[] =
        await this.prisma.customerVaultDocument.findMany({
          where: {
            status: 'ACTIVE',
            deletedAt: null,
            erasedAt: null,
            expiresAt: { not: null },
            ...cust,
          },
          orderBy: { id: 'asc' },
          take: 500,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
      if (!docs.length) break;
      cursor = docs[docs.length - 1]!.id;
      out.push(
        docs
          .filter((d) => istDate(d.expiresAt!) >= from)
          .map((d) => ({
            kind: 'DOC_EXPIRY' as const,
            id: d.id,
            customerId: d.customerId,
            rowWhere: { vaultDocumentId: d.id },
            dueDays: [istDate(d.expiresAt!)],
            label: d.label ?? d.kind,
            vars: { doc: safeVar(d.label ?? d.kind.replace(/_/g, ' ').toLowerCase()) },
          })),
      );
    }
    return out;
  }

  /** Idempotent: every row has a unique dedupe key, so a re-run (or two overlapping runs) creates nothing new. */
  async generate(now = new Date()): Promise<{ created: number }> {
    if (!(await this.settings.get<boolean>('reminders.enabled'))) return { created: 0 };
    await this.ensureTemplates();
    const offers = await this.settings.get<boolean>('reminders.renewal_offer_enabled');
    let created = 0;
    for (const batch of await this.subjects(now)) {
      if (!batch.length) continue;
      const ids = [...new Set(batch.map((s) => s.customerId))];
      const rule = await this.ruleFor(ids);
      const muted = await this.mutedKeys(ids);
      const marketing = offers
        ? new Set(
            (
              await this.prisma.customer.findMany({
                where: { id: { in: ids }, marketingOptIn: true },
                select: { id: true },
              })
            ).map((c) => c.id),
          )
        : new Set<string>();
      const data: Prisma.ReminderCreateManyInput[] = [];
      for (const s of batch) {
        const r = rule(s.customerId, s.kind);
        if (!r.active || muted.has(muteKey(s.kind, s.id))) continue;
        const offerDay =
          s.kind === 'POLICY_RENEWAL' && marketing.has(s.customerId)
            ? offerLeadDay(r.leadDays)
            : null;
        for (const p of plan(s.dueDays, r.leadDays, now, HORIZON_DAYS))
          for (const channel of r.channels)
            for (const offer of offerDay === p.leadDays ? [false, true] : [false]) {
              if (offer && channel !== 'SMS' && channel !== 'EMAIL') continue;
              data.push({
                customerId: s.customerId,
                kind: s.kind as ReminderKind,
                ...s.rowWhere,
                channel,
                dueAt: new Date(`${p.dueDay}T00:00:00+05:30`),
                notifyAt: p.notifyAt,
                dedupeKey: dedupeKey(s.kind, s.id, p.dueDay, p.leadDays, channel, offer),
              });
            }
      }
      if (data.length) {
        const r = await this.prisma.reminder.createMany({ data, skipDuplicates: true });
        created += r.count;
      }
    }
    return { created };
  }

  // ───────────── dispatch ─────────────
  async dispatch(now = new Date()): Promise<{ processed: number; sent: number }> {
    if (!(await this.settings.get<boolean>('reminders.enabled'))) return { processed: 0, sent: 0 };
    await this.ensureTemplates();
    const rows = await this.prisma.reminder.findMany({
      where: {
        status: 'PENDING',
        notifyAt: { lte: now },
        NOT: { dedupeKey: { startsWith: 'MUTE:' } },
      },
      orderBy: { notifyAt: 'asc' },
      take: 200,
    });
    let sent = 0;
    for (const r of rows) {
      try {
        if (await this.dispatchOne(r, now)) sent++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'dispatch failed';
        this.log.warn(`reminder ${r.id} failed: ${msg}`);
        await this.prisma.reminder.updateMany({
          where: { id: r.id, status: 'PENDING' },
          data: {
            lastError: msg.slice(0, 300),
            ...(r.attempts + 1 >= MAX_ATTEMPTS ? { status: 'FAILED' as const } : {}),
          },
        });
      }
    }
    return { processed: rows.length, sent };
  }

  private async finish(
    id: string,
    status: 'CANCELLED' | 'SKIPPED' | 'SENT',
    note?: string,
  ): Promise<boolean> {
    await this.prisma.reminder.update({
      where: { id },
      data: {
        status,
        lastError: note?.slice(0, 300) ?? null,
        sentAt: status === 'SENT' ? new Date() : undefined,
      },
    });
    return status === 'SENT';
  }

  /** Returns true when the message was handed to a delivery channel. */
  private async dispatchOne(r: Prisma.ReminderGetPayload<object>, now: Date): Promise<boolean> {
    const kind = r.kind as ReminderKindName;
    const offer = isOfferKey(r.dedupeKey);
    const [, , dueDay, leadStr] = r.dedupeKey.split(':') as [string, string, string, string];
    const leadDays = Number(leadStr);
    const customer = await this.prisma.customer.findUnique({
      where: { id: r.customerId },
      include: { user: true },
    });
    if (!customer || customer.anonymizedAt)
      return this.finish(r.id, 'CANCELLED', 'customer unavailable');

    const subjectId = r.policyId ?? r.loanId ?? r.vaultDocumentId;
    if (!subjectId) return this.finish(r.id, 'CANCELLED', 'no subject');
    if (await this.prisma.reminder.count({ where: { dedupeKey: muteKey(kind, subjectId) } }))
      return this.finish(r.id, 'CANCELLED', 'muted by customer');

    // Re-validate against the live subject: edits after generation must never produce a stale message.
    let vars: Record<string, string>;
    let inApp: { title: string; body: string; link: string };
    const date = fmt(dueDay);
    const when = whenLabel(leadDays);
    if (kind === 'EMI_DUE') {
      const l = r.loanId
        ? await this.prisma.customerLoan.findUnique({ where: { id: r.loanId } })
        : null;
      if (!l || l.deletedAt || l.status !== 'ACTIVE')
        return this.finish(r.id, 'CANCELLED', 'loan no longer tracked');
      if (
        !emiOccurrences(
          l.emiDay,
          dueDay,
          dueDay,
          l.tenureEndDate ? dateOnly(l.tenureEndDate) : null,
        ).length
      )
        return this.finish(r.id, 'CANCELLED', 'EMI date changed');
      vars = { lender: safeVar(l.lenderName), date, when };
      inApp = {
        title: `EMI due ${when}`,
        body: `${l.lenderName} EMI is due on ${date}.`,
        link: '/account/loans',
      };
    } else if (kind === 'POLICY_RENEWAL' || kind === 'PREMIUM_DUE') {
      const p = r.policyId
        ? await this.prisma.customerPolicy.findUnique({ where: { id: r.policyId } })
        : null;
      if (!p || p.deletedAt || p.status !== 'ACTIVE')
        return this.finish(r.id, 'CANCELLED', 'policy no longer tracked');
      const current =
        kind === 'POLICY_RENEWAL'
          ? dateOnly(p.endDate)
          : p.nextPremiumDue
            ? dateOnly(p.nextPremiumDue)
            : '';
      if (current !== dueDay) return this.finish(r.id, 'CANCELLED', 'policy date changed');
      vars = {
        insurer: safeVar(p.insurerName),
        product: PRODUCT_LABEL[p.type] ?? 'insurance',
        date,
        when,
      };
      inApp =
        kind === 'POLICY_RENEWAL'
          ? {
              title: `Policy ends ${when}`,
              body: `Your ${p.insurerName} policy ends on ${date}.`,
              link: '/account/policies',
            }
          : {
              title: `Premium due ${when}`,
              body: `Premium for your ${p.insurerName} policy is due on ${date}.`,
              link: '/account/policies',
            };
    } else {
      const d = r.vaultDocumentId
        ? await this.prisma.customerVaultDocument.findUnique({ where: { id: r.vaultDocumentId } })
        : null;
      if (!d || d.deletedAt || d.status !== 'ACTIVE' || !d.expiresAt)
        return this.finish(r.id, 'CANCELLED', 'document no longer available');
      if (istDate(d.expiresAt) !== dueDay)
        return this.finish(r.id, 'CANCELLED', 'document expiry changed');
      const name = d.label ?? d.kind.replace(/_/g, ' ').toLowerCase();
      vars = { doc: safeVar(name), date, when };
      inApp = {
        title: `Document expires ${when}`,
        body: `${name} expires on ${date}.`,
        link: '/account/vault',
      };
    }

    // Preferences may have changed since generation.
    const rule = await this.prisma.reminderRule.findUnique({
      where: { customerId_kind: { customerId: r.customerId, kind: r.kind } },
    });
    const channels = rule && rule.channels.length ? rule.channels : DEFAULT_CHANNELS;
    if (
      (rule && !rule.active) ||
      !(rule ? rule.leadDays : DEFAULT_LEAD_DAYS[kind]).includes(leadDays) ||
      !channels.includes(r.channel)
    )
      return this.finish(r.id, 'CANCELLED', 'preferences changed');
    if (istDate(now) > dueDay) return this.finish(r.id, 'SKIPPED', 'due date already passed');

    if (offer) {
      if (
        !(await this.settings.get<boolean>('reminders.renewal_offer_enabled')) ||
        !customer.marketingOptIn
      )
        return this.finish(r.id, 'SKIPPED', 'no marketing consent');
    }

    // Claim (optimistic): a concurrent dispatcher that lost the race does nothing.
    const claimed = await this.prisma.reminder.updateMany({
      where: { id: r.id, status: 'PENDING', attempts: r.attempts },
      data: { attempts: { increment: 1 } },
    });
    if (claimed.count !== 1) return false;

    // One inbox entry per (subject, due date, lead time), however many channels the customer chose; never for offers.
    let writeInApp = !offer;
    if (writeInApp) {
      const prefix = groupKey(r.dedupeKey);
      const sibling = await this.prisma.reminder.count({
        where: {
          dedupeKey: { startsWith: `${prefix}:` },
          id: { not: r.id },
          status: { in: ['SENT', 'SKIPPED'] },
          NOT: { dedupeKey: { endsWith: ':OFFER' } },
        },
      });
      writeInApp = sibling === 0;
    }
    const res = await this.orchestrator.notifyUser(customer.userId, {
      templateKey: offer ? 'reminder.policy_renewal_offer' : KIND_TEMPLATE[kind],
      vars: offer ? { insurer: vars.insurer ?? '-', date } : vars,
      idempotencyKey: r.dedupeKey,
      channels: [r.channel as 'SMS' | 'EMAIL' | 'PUSH' | 'WHATSAPP'],
      purpose: offer ? 'MARKETING' : 'TRANSACTIONAL',
      ...(writeInApp ? { inApp: { kind: 'reminder', ...inApp } } : {}),
    });
    if (res.delivered) return this.finish(r.id, 'SENT');
    const why =
      res.attempts.map((a) => `${a.channel}: ${a.outcome}`).join('; ') || 'no channel available';
    await this.finish(r.id, 'SKIPPED', writeInApp ? `${why} (shown in your app inbox only)` : why);
    return false;
  }
}
