import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SignedUrlService } from '../../common/files/signed-url.service';
import { PiiService } from '../../common/crypto/pii.service';
import { LeadStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PartnerEvent, PartnerWebhookService } from '../leads/partner-webhook.service';
import { PARTNER_RANK } from '../leads/workflow';
import { PartnerCtx } from './partner-context.service';
import { maskName, slaTimer } from './sla';

interface Ctx {
  ip?: string;
  requestId?: string;
}

const DAY = 86_400_000;
const MAX_REVEALS_PER_DAY = 200;
/** Statuses (as reached by the partner) that count as "accepted" or better. */
const ACCEPTED_OR_BETTER: LeadStatus[] = [
  'PARTNER_ACCEPTED',
  'APPLICATION_STARTED',
  'APPLICATION_COMPLETED',
  'APPROVED_BY_PARTNER',
  'DISBURSED',
  'POLICY_ISSUED',
];
const SANCTIONED: LeadStatus[] = ['APPROVED_BY_PARTNER', 'DISBURSED', 'POLICY_ISSUED'];
const DISBURSED: LeadStatus[] = ['DISBURSED', 'POLICY_ISSUED'];
const IN_PROGRESS: LeadStatus[] = [
  'PARTNER_SUBMITTED',
  'PARTNER_ACCEPTED',
  'APPLICATION_STARTED',
  'APPLICATION_COMPLETED',
];
const DECISION: LeadStatus[] = [...SANCTIONED, 'REJECTED_BY_PARTNER'];
const CLOSED: LeadStatus[] = ['LOST', 'CLOSED', 'INVALID', 'DUPLICATE'];
/** Contact details unlock from this partner rank (PARTNER_ACCEPTED) and only for fields in the consent scope. */
const REVEAL_MIN_RANK = 2;

export const range = (from?: Date, to?: Date): { from: Date; to: Date } => {
  const t = to ?? new Date();
  const f = from ?? new Date(t.getTime() - 30 * DAY);
  if (f >= t) throw new BadRequestException('from must be before to');
  if (t.getTime() - f.getTime() > 366 * DAY) throw new BadRequestException('Range too large');
  return { from: f, to: t };
};

@Injectable()
export class PartnerPortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly pii: PiiService,
    private readonly hooks: PartnerWebhookService,
    private readonly signer: SignedUrlService,
  ) {}

  // ───────────── dashboard ─────────────
  async dashboard(c: PartnerCtx, fromIn?: Date, toIn?: Date) {
    const { from, to } = range(fromIn, toIn);
    const subs = await this.prisma.partnerSubmission.findMany({
      where: { partnerId: c.partnerId, createdAt: { gte: from, lt: to } },
      select: {
        leadId: true,
        sentAt: true,
        createdAt: true,
        lead: { select: { status: true, disqualifiedReason: true } },
      },
      take: 50_000,
    });
    const ids = subs.map((s) => s.leadId);
    const events = await this.prisma.leadEvent.findMany({
      where: { leadId: { in: ids }, provenance: 'PARTNER', toStatus: { not: null } },
      select: { leadId: true, toStatus: true, createdAt: true },
    });
    const byLead = new Map<string, { toStatus: LeadStatus; createdAt: Date }[]>();
    for (const e of events) {
      const arr = byLead.get(e.leadId) ?? [];
      arr.push({ toStatus: e.toStatus as LeadStatus, createdAt: e.createdAt });
      byLead.set(e.leadId, arr);
    }
    const policy = await this.prisma.partnerSlaPolicy.findUnique({
      where: { partnerId: c.partnerId },
    });
    const now = new Date();
    let accepted = 0;
    let sanctioned = 0;
    let disbursed = 0;
    let rejected = 0;
    let inProgress = 0;
    let breaches = 0;
    const firstResp: number[] = [];
    const tat: number[] = [];
    const reasons = new Map<string, number>();
    for (const s of subs) {
      const ev = byLead.get(s.leadId) ?? [];
      const reached = (set: LeadStatus[]) => ev.some((e) => set.includes(e.toStatus));
      const start = s.sentAt ?? s.createdAt;
      if (reached(ACCEPTED_OR_BETTER)) accepted++;
      if (reached(SANCTIONED)) sanctioned++;
      if (reached(DISBURSED)) disbursed++;
      if (s.lead.status === 'REJECTED_BY_PARTNER') {
        rejected++;
        const r = (s.lead.disqualifiedReason ?? 'Not stated').slice(0, 80);
        reasons.set(r, (reasons.get(r) ?? 0) + 1);
      }
      if (IN_PROGRESS.includes(s.lead.status)) inProgress++;
      const first = ev.length ? new Date(Math.min(...ev.map((e) => e.createdAt.getTime()))) : null;
      if (first) firstResp.push((first.getTime() - start.getTime()) / 3_600_000);
      const dec = ev.filter((e) => DECISION.includes(e.toStatus));
      const decAt = dec.length
        ? new Date(Math.min(...dec.map((e) => e.createdAt.getTime())))
        : null;
      if (decAt) tat.push((decAt.getTime() - start.getTime()) / 3_600_000);
      const closed = CLOSED.includes(s.lead.status);
      const fr = slaTimer(start, policy?.firstResponseHours, first, now, closed);
      const dc = slaTimer(start, policy?.decisionHours, decAt, now, closed);
      if (
        fr.state === 'BREACHED' ||
        fr.state === 'MET_LATE' ||
        dc.state === 'BREACHED' ||
        dc.state === 'MET_LATE'
      )
        breaches++;
    }
    const avg = (a: number[]) =>
      a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null;
    const pct = (n: number, d: number) => (d ? Math.round((n / d) * 10_000) / 100 : null);
    return {
      range: { from: from.toISOString(), to: to.toISOString() },
      received: subs.length,
      accepted,
      inProgress,
      sanctioned,
      disbursed,
      rejected,
      slaBreaches: breaches,
      rejectionReasons: [...reasons.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
      metrics: {
        acceptanceRatePct: pct(accepted, subs.length),
        sanctionRatePct: pct(sanctioned, accepted),
        disbursalRatePct: pct(disbursed, sanctioned),
        avgFirstResponseHours: avg(firstResp),
        avgDecisionTatHours: avg(tat),
      },
      definitions: {
        accepted:
          'Leads for which you reported accepted, or any later stage, in the period cohort.',
        cohort:
          'Leads routed to you in the selected period; later outcomes of those leads are included.',
      },
    };
  }

  // ───────────── lead inbox ─────────────
  async listLeads(
    c: PartnerCtx,
    q: { status?: LeadStatus; breached?: boolean; q?: string; page: number; pageSize: number },
  ) {
    const where: Prisma.PartnerSubmissionWhereInput = {
      partnerId: c.partnerId, // scope from the token, never from the request
      ...(q.status ? { lead: { status: q.status } } : {}),
      ...(q.q ? { lead: { publicId: { startsWith: q.q.trim() } } } : {}),
    };
    const [rows, total, policy] = await Promise.all([
      this.prisma.partnerSubmission.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          lead: {
            include: {
              product: { select: { slug: true, name: true } },
              category: { select: { key: true } },
              events: {
                where: { provenance: 'PARTNER', toStatus: { not: null } },
                select: { toStatus: true, createdAt: true },
              },
            },
          },
        },
      }),
      this.prisma.partnerSubmission.count({ where }),
      this.prisma.partnerSlaPolicy.findUnique({ where: { partnerId: c.partnerId } }),
    ]);
    const now = new Date();
    const items = rows.map((s) => this.leadRow(s, policy, now));
    return { items: q.breached ? items.filter((i) => i.sla.breached) : items, total };
  }

  private leadRow(
    s: Prisma.PartnerSubmissionGetPayload<{
      include: {
        lead: {
          include: {
            product: { select: { slug: true; name: true } };
            category: { select: { key: true } };
            events: { select: { toStatus: true; createdAt: true } };
          };
        };
      };
    }>,
    policy: { firstResponseHours: number | null; decisionHours: number | null } | null,
    now: Date,
  ) {
    const l = s.lead;
    const start = s.sentAt ?? s.createdAt;
    const evs = l.events;
    const first = evs.length ? new Date(Math.min(...evs.map((e) => e.createdAt.getTime()))) : null;
    const dec = evs.filter((e) => DECISION.includes(e.toStatus as LeadStatus));
    const decAt = dec.length ? new Date(Math.min(...dec.map((e) => e.createdAt.getTime()))) : null;
    const closed = CLOSED.includes(l.status);
    const firstResponse = slaTimer(start, policy?.firstResponseHours, first, now, closed);
    const decision = slaTimer(start, policy?.decisionHours, decAt, now, closed);
    const breached = [firstResponse, decision].some(
      (t) => t.state === 'BREACHED' || t.state === 'MET_LATE',
    );
    return {
      ref: l.publicId,
      status: l.status,
      vertical: l.vertical,
      category: l.category.key,
      product: l.product,
      // Masked by default: initials only and the last 4 digits. Full contact needs an explicit, audited reveal.
      name: maskName(l.name),
      phone: this.pii.mask(l.phoneLast4),
      city: l.city,
      requestedAmountMinor: l.requestedAmountMinor,
      outcomeAmountMinor: l.outcomeAmountMinor,
      submittedAt: start,
      submissionStatus: s.status,
      partnerRef: s.partnerRef,
      updatedAt: l.updatedAt,
      canReveal: this.canReveal(l.status, s.sharedFields),
      sla: { firstResponse, decision, breached },
    };
  }

  private canReveal(status: LeadStatus, shared: string[]): boolean {
    return (
      (PARTNER_RANK[status] ?? 0) >= REVEAL_MIN_RANK &&
      status !== 'REJECTED_BY_PARTNER' &&
      shared.some((f) => f === 'phone' || f === 'email')
    );
  }

  /** 404 (not 403) for any lead that was not routed to this partner: no probing for other partners' leads. */
  private async mustOwn(c: PartnerCtx, ref: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { publicId: ref, submissions: { some: { partnerId: c.partnerId } } },
      include: {
        submissions: { where: { partnerId: c.partnerId } },
        product: { select: { slug: true, name: true } },
        category: { select: { key: true } },
        application: { select: { id: true, reference: true, status: true } },
      },
    });
    if (!lead || !lead.submissions[0]) throw new NotFoundException();
    return { lead, sub: lead.submissions[0] };
  }

  async leadDetail(c: PartnerCtx, ref: string) {
    const { lead, sub } = await this.mustOwn(c, ref);
    const [events, policy] = await Promise.all([
      this.prisma.leadEvent.findMany({
        where: { leadId: lead.id, type: { in: ['STATUS_CHANGE', 'PARTNER', 'CONTACT_REVEALED'] } },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          type: true,
          toStatus: true,
          provenance: true,
          evidence: true,
          createdAt: true,
        },
      }),
      this.prisma.partnerSlaPolicy.findUnique({ where: { partnerId: c.partnerId } }),
    ]);
    const partnerEvents = events
      .filter((e) => e.provenance === 'PARTNER' && e.toStatus)
      .map((e) => ({ toStatus: e.toStatus, createdAt: e.createdAt }));
    const row = this.leadRow(
      {
        ...sub,
        lead: {
          ...lead,
          events: partnerEvents,
        },
      } as never,
      policy,
      new Date(),
    );
    return {
      ...row,
      application: lead.application
        ? { reference: lead.application.reference, status: lead.application.status }
        : null,
      sharedFields: sub.sharedFields,
      timeline: events.map((e) => ({
        id: e.id.toString(),
        type: e.type,
        status: e.toStatus,
        by: e.provenance,
        evidence: e.evidence,
        at: e.createdAt,
      })),
      allowedEvents: this.nextEvents(lead.status, lead.vertical),
    };
  }

  /** Which events the partner may report next (mirrors the monotonic partner state machine). */
  private nextEvents(status: LeadStatus, vertical: string): string[] {
    const rank = PARTNER_RANK[status] ?? 0;
    if (rank === 0 || status === 'CONVERTED') return [];
    const all: [string, LeadStatus][] = [
      ['ACCEPTED', 'PARTNER_ACCEPTED'],
      ['APPLICATION_STARTED', 'APPLICATION_STARTED'],
      ['APPLICATION_COMPLETED', 'APPLICATION_COMPLETED'],
      ['APPROVED', 'APPROVED_BY_PARTNER'],
      ['REJECTED', 'REJECTED_BY_PARTNER'],
      ['DISBURSED', 'DISBURSED'],
      ['POLICY_ISSUED', 'POLICY_ISSUED'],
    ];
    return all
      .filter(([, to]) => (PARTNER_RANK[to] ?? 0) > rank)
      .filter(([t]) => !(t === 'DISBURSED' && vertical === 'INSURANCE'))
      .filter(([t]) => !(t === 'POLICY_ISSUED' && vertical === 'LOAN'))
      .map(([t]) => t);
  }

  /**
   * Status update from the portal or the machine API. Goes through the SAME ingestion as signed webhooks
   * (unique event id => idempotent, monotonic state machine, application sync, conversions), so staff see the same truth.
   */
  async reportStatus(
    c: PartnerCtx,
    ref: string,
    ev: Omit<PartnerEvent, 'leadRef' | 'eventId'> & { idempotencyKey?: string },
    via: 'PORTAL' | 'API_KEY',
    actorRef: string,
    ctx: Ctx,
  ) {
    const { lead } = await this.mustOwn(c, ref);
    const { idempotencyKey, ...rest } = ev;
    const event: PartnerEvent = {
      ...rest,
      leadRef: lead.publicId,
      eventId: `${via.toLowerCase()}:${idempotencyKey ?? randomUUID()}`,
      via,
      actorRef,
    };
    const parsed = this.hooks.validateShape(event);
    const out = await this.hooks.handle(c.partnerId, { ...parsed, via, actorRef });
    await this.audit.record({
      actorType: via === 'PORTAL' ? 'USER' : 'SYSTEM',
      actorId: via === 'PORTAL' ? c.userId : undefined,
      action: 'partner_portal.status_reported',
      entityType: 'lead',
      entityId: lead.id,
      metadata: { partnerId: c.partnerId, type: ev.type, result: out.result, via, actorRef },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    const fresh = await this.prisma.lead.findUniqueOrThrow({
      where: { id: lead.id },
      select: { status: true },
    });
    return { result: out.result, status: fresh.status };
  }

  /** Full contact, limited to the consent scope (`sharedFields`), only after acceptance. Audited and capped per day. */
  async reveal(c: PartnerCtx, ref: string, ctx: Ctx) {
    const { lead, sub } = await this.mustOwn(c, ref);
    if (!this.canReveal(lead.status, sub.sharedFields))
      throw new ForbiddenException(
        'Contact details unlock after you accept the lead, and only for fields the customer agreed to share',
      );
    if (lead.phoneEncrypted === 'deleted') throw new NotFoundException();
    const since = new Date(Date.now() - DAY);
    const used = await this.prisma.auditLog.count({
      where: {
        actorId: c.userId,
        action: 'partner_portal.contact_revealed',
        createdAt: { gt: since },
      },
    });
    if (used >= MAX_REVEALS_PER_DAY)
      throw new HttpException('Daily contact reveal limit reached', HttpStatus.TOO_MANY_REQUESTS);
    await this.prisma.$transaction(async (tx) => {
      await tx.leadEvent.create({
        data: {
          leadId: lead.id,
          type: 'CONTACT_REVEALED',
          actorId: c.userId,
          provenance: 'PARTNER',
          metadata: { partnerId: c.partnerId, fields: sub.sharedFields },
        },
      });
      await this.audit.record(
        {
          actorId: c.userId,
          action: 'partner_portal.contact_revealed',
          entityType: 'lead',
          entityId: lead.id,
          metadata: { partnerId: c.partnerId, fields: sub.sharedFields },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
    const shared = new Set(sub.sharedFields);
    return {
      name: shared.has('name') ? lead.name : maskName(lead.name),
      phone: shared.has('phone') ? this.pii.decrypt(lead.phoneEncrypted) : null,
      email:
        shared.has('email') && lead.emailEncrypted ? this.pii.decrypt(lead.emailEncrypted) : null,
    };
  }

  // ───────────── documents (consent scoped) ─────────────
  async documents(c: PartnerCtx, ref: string) {
    const { lead, sub } = await this.mustOwn(c, ref);
    if (!sub.sharedFields.includes('documents') || !lead.application)
      return { items: [], shared: false };
    const docs = await this.prisma.applicationDocument.findMany({
      where: { applicationId: lead.application.id, status: { in: ['UPLOADED', 'VERIFIED'] } },
      select: {
        id: true,
        docType: true,
        filename: true,
        mime: true,
        sizeBytes: true,
        status: true,
      },
    });
    return { items: docs, shared: true };
  }

  async documentUrl(c: PartnerCtx, ref: string, docId: string, ctx: Ctx) {
    const { lead, sub } = await this.mustOwn(c, ref);
    if (!sub.sharedFields.includes('documents') || !lead.application)
      throw new ForbiddenException('The customer has not agreed to share documents with you');
    if ((PARTNER_RANK[lead.status] ?? 0) < REVEAL_MIN_RANK)
      throw new ForbiddenException('Documents unlock after you accept the lead');
    const doc = await this.prisma.applicationDocument.findFirst({
      where: {
        id: docId,
        applicationId: lead.application.id,
        status: { in: ['UPLOADED', 'VERIFIED'] },
      },
    });
    if (!doc?.storageKey) throw new NotFoundException();
    await this.audit.record({
      actorId: c.userId,
      action: 'partner_portal.document_url_issued',
      entityType: 'lead',
      entityId: lead.id,
      metadata: { partnerId: c.partnerId, docType: doc.docType },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return this.signer.sign({
      key: doc.storageKey,
      filename: doc.filename ?? 'document',
      mime: doc.mime ?? 'application/octet-stream',
      actorId: c.userId,
    });
  }

  // ───────────── SLA / products ─────────────
  async sla(c: PartnerCtx) {
    const p = await this.prisma.partnerSlaPolicy.findUnique({ where: { partnerId: c.partnerId } });
    const d = await this.dashboard(c);
    return {
      policy: p
        ? {
            firstResponseHours: p.firstResponseHours,
            decisionHours: p.decisionHours,
            dailyLeadCap: p.dailyLeadCap,
            monthlyLeadCap: p.monthlyLeadCap,
          }
        : null,
      last30Days: { breaches: d.slaBreaches, ...d.metrics },
    };
  }

  /** Read-only list of THIS partner's products and rates, as published on the platform. */
  async products(c: PartnerCtx) {
    const rows = await this.prisma.product.findMany({
      where: { partnerId: c.partnerId },
      orderBy: { name: 'asc' },
      include: {
        category: { select: { key: true, vertical: true } },
        loan: true,
        rateSlabs: {
          where: { status: { in: ['ACTIVE', 'DRAFT'] } },
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
      },
    });
    return rows.map((p) => ({
      id: p.id,
      publicId: p.publicId,
      name: p.name,
      category: p.category.key,
      vertical: p.category.vertical,
      status: p.status,
      lastVerifiedAt: p.lastVerifiedAt,
      dataSource: p.dataSource,
      minRateBps: p.loan?.minRateBps ?? null,
      maxRateBps: p.loan?.maxRateBps ?? null,
      slabs: p.rateSlabs.map((s) => ({
        id: s.id,
        version: s.version,
        status: s.status,
        rateBps: s.rateBps,
        feeBps: s.feeBps,
        minScore: s.minScore,
        maxScore: s.maxScore,
        minAmountMinor: s.minAmountMinor,
        maxAmountMinor: s.maxAmountMinor,
        minTenureMonths: s.minTenureMonths,
        maxTenureMonths: s.maxTenureMonths,
        effectiveFrom: s.effectiveFrom,
      })),
    }));
  }

  // ───────────── users (owner self-service) ─────────────
  listUsers(c: PartnerCtx) {
    return this.prisma.partnerUser
      .findMany({
        where: { partnerId: c.partnerId },
        include: {
          user: { select: { email: true, fullName: true, lastLoginAt: true, status: true } },
        },
        orderBy: { createdAt: 'asc' },
      })
      .then((rows) =>
        rows.map((r) => ({
          id: r.id,
          email: r.user.email,
          fullName: r.user.fullName,
          role: r.role,
          disabled: !!r.disabledAt || r.user.status !== 'ACTIVE',
          lastLoginAt: r.user.lastLoginAt,
        })),
      );
  }

  async disableUser(c: PartnerCtx, memberId: string, ctx: Ctx) {
    const m = await this.prisma.partnerUser.findFirst({
      where: { id: memberId, partnerId: c.partnerId },
    });
    if (!m) throw new NotFoundException();
    if (m.role === 'OWNER' || m.userId === c.userId)
      throw new ConflictException('Owners and your own account cannot be disabled here');
    await this.prisma.$transaction(async (tx) => {
      await tx.partnerUser.update({ where: { id: m.id }, data: { disabledAt: new Date() } });
      await tx.userSession.updateMany({
        where: { userId: m.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          actorId: c.userId,
          action: 'partner_portal.user_disabled',
          entityType: 'partner_user',
          entityId: m.id,
          metadata: { partnerId: c.partnerId },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }
}
