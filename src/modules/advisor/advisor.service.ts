import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PiiService } from '../../common/crypto/pii.service';
import { CallOutcome, LeadStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CallbacksService, OPEN as CALLBACK_OPEN } from '../cx/callbacks.service';
import { Actor, Ctx, LeadsService } from '../leads/leads.service';
import { SettingsService } from '../settings/settings.service';
import { compareWork, DISPOSITIONS, redactSensitive, SlaState, slaState } from './advisor.rules';

export type QueueKind = 'ALL' | 'NEW_LEAD' | 'CALLBACK' | 'NEXT_ACTION';

export interface WorkItem {
  key: string;
  kind: 'NEW_LEAD' | 'CALLBACK' | 'NEXT_ACTION';
  title: string;
  subtitle: string | null;
  leadId: string | null;
  leadPublicId: string | null;
  callbackId: string | null;
  nextActionId: string | null;
  phone: string | null;
  status: string;
  assignedUserId: string | null;
  dueAt: Date | null;
  sla: SlaState;
  overdueMinutes: number | null;
  createdAt: Date;
}

export interface CallInput {
  outcome: CallOutcome;
  body?: string;
  nextAction?: string;
  nextActionAt?: Date;
  durationSec?: number;
  callbackId?: string;
}

const NEW_STATUSES: LeadStatus[] = ['CONSENT_VERIFIED', 'QUALIFIED', 'ASSIGNED'];
const CAP = 100;

@Injectable()
export class AdvisorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly leads: LeadsService,
    private readonly callbacks: CallbacksService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  // ───────────── queue ─────────────
  private leadAccess(a: Actor, scope: 'mine' | 'all'): Prisma.LeadWhereInput {
    if (scope === 'all' && a.perms.has('leads:view_all')) return {};
    return { OR: [{ assignedUserId: a.id }, { assignedUserId: null }] };
  }

  async queue(
    a: Actor,
    q: { kind?: QueueKind; scope?: 'mine' | 'all'; page: number; pageSize: number },
  ) {
    const now = new Date();
    const kind = q.kind ?? 'ALL';
    const scope = q.scope ?? 'mine';
    const items: WorkItem[] = [];
    const overdue = (due: Date | null) =>
      due && due < now ? Math.round((now.getTime() - due.getTime()) / 60_000) : null;

    if (kind === 'ALL' || kind === 'NEW_LEAD') {
      const rows = await this.prisma.lead.findMany({
        where: { status: { in: NEW_STATUSES }, firstContactAt: null, ...this.leadAccess(a, scope) },
        orderBy: [{ slaDueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
        take: CAP,
        include: { product: { select: { name: true } } },
      });
      for (const l of rows) {
        const due = l.slaDueAt;
        items.push({
          key: `lead:${l.id}`,
          kind: 'NEW_LEAD',
          title: `New lead ${l.publicId}`,
          subtitle: [l.name, l.product?.name].filter(Boolean).join(' · '),
          leadId: l.id,
          leadPublicId: l.publicId,
          callbackId: null,
          nextActionId: null,
          phone: this.pii.mask(l.phoneLast4),
          status: l.status,
          assignedUserId: l.assignedUserId,
          dueAt: due,
          sla: l.slaBreachedAt ? 'BREACHED' : slaState(due, now),
          overdueMinutes: overdue(due),
          createdAt: l.createdAt,
        });
      }
    }

    if ((kind === 'ALL' || kind === 'CALLBACK') && a.perms.has('callbacks:work')) {
      const rows = await this.prisma.callbackRequest.findMany({
        where: {
          status: { in: CALLBACK_OPEN },
          ...(scope === 'all' && a.perms.has('leads:view_all')
            ? {}
            : { OR: [{ assignedUserId: a.id }, { assignedUserId: null }] }),
        },
        orderBy: [{ windowEnd: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
        take: CAP,
      });
      // A callback is tied to a lead when the row says so; otherwise to the customer's latest lead with the same phone.
      const unlinked = rows.filter((r) => !r.leadId).map((r) => r.phoneHash);
      const byPhone = new Map<string, { id: string; publicId: string }>();
      if (unlinked.length) {
        const cands = await this.prisma.lead.findMany({
          where: { phoneHash: { in: unlinked } },
          orderBy: { createdAt: 'desc' },
          select: { id: true, publicId: true, phoneHash: true },
          take: 500,
        });
        for (const c of cands) if (!byPhone.has(c.phoneHash)) byPhone.set(c.phoneHash, c);
      }
      const linkedIds = rows.filter((r) => r.leadId).map((r) => r.leadId!);
      const linked = linkedIds.length
        ? await this.prisma.lead.findMany({
            where: { id: { in: linkedIds } },
            select: { id: true, publicId: true },
          })
        : [];
      const lm = new Map(linked.map((l) => [l.id, l]));
      for (const r of rows) {
        const due = await this.callbacks.slaDue(r);
        const lead = r.leadId ? lm.get(r.leadId) : byPhone.get(r.phoneHash);
        items.push({
          key: `cb:${r.id}`,
          kind: 'CALLBACK',
          title: `Callback ${r.publicId}`,
          subtitle: r.topic ? r.topic.replace(/_/g, ' ').toLowerCase() : null,
          leadId: lead?.id ?? null,
          leadPublicId: lead?.publicId ?? null,
          callbackId: r.publicId,
          nextActionId: null,
          phone: this.pii.mask(r.phoneLast4),
          status: r.status,
          assignedUserId: r.assignedUserId,
          dueAt: due,
          sla: slaState(due, now),
          overdueMinutes: overdue(due),
          createdAt: r.createdAt,
        });
      }
    }

    if (kind === 'ALL' || kind === 'NEXT_ACTION') {
      const rows = await this.prisma.leadNextAction.findMany({
        where: {
          status: 'OPEN',
          ...(scope === 'all' && a.perms.has('leads:view_all') ? {} : { assignedUserId: a.id }),
        },
        orderBy: { dueAt: 'asc' },
        take: 2 * CAP,
        include: {
          lead: {
            select: { id: true, publicId: true, name: true, phoneLast4: true, status: true },
          },
        },
      });
      for (const n of rows)
        items.push({
          key: `act:${n.id}`,
          kind: 'NEXT_ACTION',
          title: n.action,
          subtitle: `${n.lead.name} · ${n.lead.publicId}`,
          leadId: n.lead.id,
          leadPublicId: n.lead.publicId,
          callbackId: null,
          nextActionId: n.id,
          phone: this.pii.mask(n.lead.phoneLast4),
          status: n.lead.status,
          assignedUserId: n.assignedUserId,
          dueAt: n.dueAt,
          sla: slaState(n.dueAt, now),
          overdueMinutes: overdue(n.dueAt),
          createdAt: n.createdAt,
        });
    }

    items.sort(compareWork);
    const total = items.length;
    const start = (q.page - 1) * q.pageSize;
    return {
      items: items.slice(start, start + q.pageSize),
      total,
      counts: {
        breached: items.filter((i) => i.sla === 'BREACHED').length,
        dueSoon: items.filter((i) => i.sla === 'DUE_SOON').length,
        newLeads: items.filter((i) => i.kind === 'NEW_LEAD').length,
        callbacks: items.filter((i) => i.kind === 'CALLBACK').length,
        nextActions: items.filter((i) => i.kind === 'NEXT_ACTION').length,
      },
      capped: { perSource: CAP },
    };
  }

  // ───────────── lead workspace ─────────────
  private async accessible(a: Actor, leadId: string) {
    const lead = await this.prisma.lead.findFirst({
      where: {
        id: leadId,
        ...(a.perms.has('leads:view_all')
          ? {}
          : { OR: [{ assignedUserId: a.id }, { assignedUserId: null }] }),
      },
    });
    if (!lead) throw new NotFoundException();
    return lead;
  }

  async workspace(a: Actor, leadId: string) {
    const l = await this.accessible(a, leadId);
    const [product, events, notes, actions, callbacks, risk] = await Promise.all([
      l.productId
        ? this.prisma.product.findUnique({ where: { id: l.productId }, select: { name: true } })
        : null,
      this.prisma.leadEvent.findMany({ where: { leadId }, orderBy: { id: 'desc' }, take: 100 }),
      this.prisma.advisorCallNote.findMany({
        where: { leadId },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      this.prisma.leadNextAction.findMany({
        where: { leadId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.callbackRequest.findMany({
        where: { OR: [{ leadId }, { phoneHash: l.phoneHash }] },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      a.perms.has('fraud:review')
        ? this.prisma.leadRiskSignal.count({ where: { leadId, reviewStatus: 'NEW' } })
        : Promise.resolve(null),
    ]);
    const staffIds = [
      ...new Set(
        [
          ...events.map((e) => e.actorId),
          ...notes.map((n) => n.staffUserId),
          ...actions.map((n) => n.assignedUserId),
        ].filter((x): x is string => !!x),
      ),
    ];
    const users = await this.prisma.user.findMany({
      where: { id: { in: staffIds } },
      select: { id: true, fullName: true },
    });
    const name = new Map(users.map((u) => [u.id, u.fullName]));
    type T = { at: Date; type: string; title: string; detail: string | null; by: string | null };
    const timeline: T[] = [
      ...events.map((e) => ({
        at: e.createdAt,
        type: e.type,
        title:
          e.type === 'STATUS_CHANGE'
            ? `Status ${e.fromStatus ? `${e.fromStatus} to ` : 'set to '}${e.toStatus}`
            : e.type === 'CONTACT_REVEALED'
              ? 'Contact details revealed (audited)'
              : e.type.replace(/_/g, ' ').toLowerCase(),
        detail: null,
        by: e.actorId ? (name.get(e.actorId) ?? null) : e.provenance === 'SYSTEM' ? 'System' : null,
      })),
      ...notes.map((n) => ({
        at: n.createdAt,
        type: 'CALL_NOTE',
        title: `Call: ${n.outcome.replace(/_/g, ' ').toLowerCase()}`,
        detail: n.body,
        by: name.get(n.staffUserId) ?? null,
      })),
      ...actions.map((n) => ({
        at: n.createdAt,
        type: 'NEXT_ACTION',
        title: `Next action (${n.status.toLowerCase()}): ${n.action}`,
        detail: `Due ${n.dueAt.toISOString()}`,
        by: name.get(n.assignedUserId) ?? null,
      })),
    ].sort((x, y) => y.at.getTime() - x.at.getTime());
    const due = l.slaDueAt;
    return {
      lead: {
        id: l.id,
        publicId: l.publicId,
        name: l.name,
        phone: this.pii.mask(l.phoneLast4),
        city: l.city,
        status: l.status,
        vertical: l.vertical,
        product: product?.name ?? null,
        requestedAmountMinor: l.requestedAmountMinor?.toString() ?? null,
        assignedUserId: l.assignedUserId,
        createdAt: l.createdAt,
        firstContactAt: l.firstContactAt,
        sla: l.firstContactAt
          ? ('NONE' as SlaState)
          : l.slaBreachedAt
            ? ('BREACHED' as SlaState)
            : slaState(due),
        slaDueAt: due,
      },
      canRevealContact: a.perms.has('leads:reveal_contact'),
      canChangeStatus: a.perms.has('leads:work'),
      openRiskSignals: risk,
      nextActions: actions
        .filter((n) => n.status === 'OPEN')
        .map((n) => ({
          id: n.id,
          action: n.action,
          dueAt: n.dueAt,
          sla: slaState(n.dueAt),
          assignedUserId: n.assignedUserId,
        })),
      callbacks: callbacks.map((c) => ({
        id: c.publicId,
        status: c.status,
        topic: c.topic,
        windowEnd: c.windowEnd,
        createdAt: c.createdAt,
        open: CALLBACK_OPEN.includes(c.status),
      })),
      dispositions: Object.keys(DISPOSITIONS),
      timeline,
    };
  }

  // ───────────── call logging + disposition ─────────────
  async logCall(a: Actor, leadId: string, i: CallInput, ctx: Ctx) {
    const lead = await this.accessible(a, leadId);
    if (i.nextActionAt && i.nextActionAt.getTime() < Date.now() - 5 * 60_000)
      throw new BadRequestException('The next action must be in the future');
    if (i.nextActionAt && !i.nextAction?.trim())
      throw new BadRequestException('Describe the next action');
    const spec = DISPOSITIONS[i.outcome];
    const red = i.body ? redactSensitive(i.body) : { text: '', redacted: false };
    const redNext = i.nextAction ? redactSensitive(i.nextAction) : { text: '', redacted: false };

    let callbackInternalId: string | null = null;
    let callbackPublicId: string | null = null;
    if (i.callbackId) {
      const cb = await this.prisma.callbackRequest.findUnique({
        where: { publicId: i.callbackId },
      });
      if (!cb) throw new NotFoundException('Callback not found');
      callbackInternalId = cb.id;
      callbackPublicId = cb.publicId;
    }

    // Claim an unassigned lead the advisor is working, so it leaves the shared pool.
    if (!lead.assignedUserId && ['CONSENT_VERIFIED', 'QUALIFIED'].includes(lead.status)) {
      const claimed = await this.prisma.lead.updateMany({
        where: { id: lead.id, assignedUserId: null },
        data: { assignedUserId: a.id, assignedAt: new Date() },
      });
      if (claimed.count === 1) {
        await this.prisma.leadEvent.create({
          data: {
            leadId: lead.id,
            type: 'ASSIGNED',
            actorId: a.id,
            provenance: 'STAFF',
            metadata: { via: 'advisor_workbench' },
          },
        });
        await this.leads
          .transition({ leadId: lead.id, to: 'ASSIGNED', provenance: 'STAFF', actorId: a.id }, ctx)
          .catch(() => undefined);
      }
    }

    const closeActions = !!spec.closeActions;
    const result = await this.prisma.$transaction(async (tx) => {
      const note = await tx.advisorCallNote.create({
        data: {
          leadId: lead.id,
          callbackId: callbackInternalId,
          staffUserId: a.id,
          outcome: i.outcome,
          body: red.text || null,
          nextAction: redNext.text || null,
          nextActionAt: i.nextActionAt ?? null,
          durationSec: i.durationSec ?? null,
        },
      });
      if (closeActions)
        await tx.leadNextAction.updateMany({
          where: { leadId: lead.id, status: 'OPEN' },
          data: { status: 'CANCELLED', completedAt: new Date() },
        });
      let nextActionId: string | null = null;
      if (!closeActions && redNext.text && i.nextActionAt) {
        const na = await tx.leadNextAction.create({
          data: {
            leadId: lead.id,
            assignedUserId: lead.assignedUserId ?? a.id,
            callNoteId: note.id,
            action: redNext.text.slice(0, 200),
            dueAt: i.nextActionAt,
          },
        });
        nextActionId = na.id;
        await tx.lead.update({ where: { id: lead.id }, data: { nextFollowUpAt: i.nextActionAt } });
      }
      await tx.leadEvent.create({
        data: {
          leadId: lead.id,
          type: 'CALL_NOTE',
          actorId: a.id,
          provenance: 'STAFF',
          metadata: { outcome: i.outcome, noteId: note.id },
        },
      });
      if (spec.suppressMarketing && lead.customerId) {
        await tx.customer.update({
          where: { id: lead.customerId },
          data: { marketingOptIn: false },
        });
        await this.audit.record(
          {
            actorId: a.id,
            action: 'advisor.do_not_contact',
            entityType: 'lead',
            entityId: lead.id,
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
      }
      return { noteId: note.id, nextActionId };
    });

    // Status: best effort, step by step, only through the existing workflow (no partner-asserted statuses).
    let statusAfter: LeadStatus = lead.status;
    let statusChanged = false;
    if (a.perms.has('leads:work') && spec.steps.length) {
      const cur = await this.prisma.lead.findUnique({
        where: { id: lead.id },
        select: { status: true },
      });
      statusAfter = cur?.status ?? lead.status;
      for (const step of spec.steps) {
        if (statusAfter === step) continue;
        try {
          await this.leads.staffTransition(a, lead.id, step, { reason: spec.reason }, ctx);
          statusAfter = step;
          statusChanged = true;
        } catch (e) {
          if (e instanceof ConflictException || e instanceof ForbiddenException) break;
          throw e;
        }
      }
    }

    // Callback: reuse the existing callback workflow (and its audit trail).
    let callback: 'ATTEMPT_LOGGED' | 'CLOSED' | null = null;
    if (callbackPublicId && a.perms.has('callbacks:work')) {
      try {
        if (spec.callback === 'ATTEMPT') {
          await this.callbacks.logAttempt(
            callbackPublicId,
            a.id,
            i.outcome === 'NO_ANSWER'
              ? 'NO_ANSWER'
              : i.outcome === 'CALL_BACK_LATER'
                ? 'CALL_BACK_LATER'
                : 'SPOKE',
            red.text.slice(0, 300) || undefined,
            ctx,
          );
          callback = 'ATTEMPT_LOGGED';
        } else {
          await this.callbacks.disposition(
            callbackPublicId,
            a.id,
            {
              disposition: spec.callback === 'DONE' ? 'DONE' : 'CANCELLED',
              note: red.text.slice(0, 300) || undefined,
            },
            ctx,
          );
          callback = 'CLOSED';
        }
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e; // already closed by someone else
      }
    }

    return {
      noteId: result.noteId,
      nextActionId: result.nextActionId,
      redacted: red.redacted || redNext.redacted,
      status: statusAfter,
      statusChanged,
      callback,
    };
  }

  async setNextActionStatus(a: Actor, id: string, status: 'DONE' | 'CANCELLED') {
    const n = await this.prisma.leadNextAction.findUnique({ where: { id } });
    if (!n || (n.assignedUserId !== a.id && !a.perms.has('leads:view_all')))
      throw new NotFoundException();
    if (n.status !== 'OPEN') throw new ConflictException('This action is already closed');
    await this.prisma.leadNextAction.update({
      where: { id },
      data: { status, completedAt: new Date() },
    });
  }
}
