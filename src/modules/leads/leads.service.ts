import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { LeadStatus, Prisma, Provenance, Vertical } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';
import { ConsentService } from '../consent/consent.service';
import { FraudService } from '../fraud/fraud.service';
import { CatalogQueries } from '../products/catalog.public';
import { SettingsService } from '../settings/settings.service';
import {
  defaultTransitions,
  OPEN_STATUSES,
  PRE_ASSIGNMENT,
  REASON_REQUIRED,
  SYSTEM_ONLY_STATUSES,
  TRUSTED_STATUSES,
} from './workflow';

export interface Ctx {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export interface CreateLeadInput {
  productSlug?: string;
  categoryKey?: string;
  name: string;
  phone: string;
  email?: string;
  city?: string;
  requestedAmountMinor?: number;
  consents: { purpose: string; version: number; granted: boolean }[];
  source?: string;
  landingPage?: string;
  clickId?: string;
  promoCode?: string;
  customerId?: string;
  idempotencyKey?: string;
}

export interface Actor {
  id: string;
  perms: Set<string>;
}

const MAX_REVEALS_PER_DAY = 300;

@Injectable()
export class LeadsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly consent: ConsentService,
    private readonly settings: SettingsService,
    private readonly catalog: CatalogQueries,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
    private readonly ac: AccessControlService,
    private readonly fraud: FraudService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Best effort at boot; transition() also seeds lazily, so a DB that is briefly down never blocks startup.
    try {
      for (const v of ['LOAN', 'INSURANCE', 'OTHER'] as Vertical[]) await this.ensureWorkflow(v);
    } catch {
      /* seeded on first use */
    }
  }

  /** Seeds the default transition table for a vertical once; afterwards the DB copy is authoritative (admin-editable). */
  async ensureWorkflow(vertical: Vertical): Promise<void> {
    if ((await this.prisma.leadWorkflowTransition.count({ where: { vertical } })) === 0) {
      await this.prisma.leadWorkflowTransition.createMany({
        data: defaultTransitions(vertical).map(([fromStatus, toStatus]) => ({
          vertical,
          fromStatus,
          toStatus,
        })),
        skipDuplicates: true,
      });
    }
  }

  async actor(userId: string): Promise<Actor> {
    return { id: userId, perms: await this.ac.permissionsOf(userId) };
  }

  /** Row-level scope: agents only see leads assigned to them. */
  scope(a: Actor): Prisma.LeadWhereInput {
    if (a.perms.has('leads:view_all')) return {};
    if (a.perms.has('leads:view_assigned')) return { assignedUserId: a.id };
    throw new ForbiddenException();
  }

  // ───────────── creation ─────────────
  async create(
    input: CreateLeadInput,
    ctx: Ctx,
  ): Promise<{ leadId: string; publicId: string; replayed: boolean }> {
    const requestHash = createHash('sha256')
      .update(JSON.stringify({ ...input, idempotencyKey: undefined }))
      .digest('hex');
    if (input.idempotencyKey) {
      const prior = await this.prisma.idempotencyKey.findUnique({
        where: { key: `lead:${input.idempotencyKey}` },
      });
      if (prior) return this.replay(prior, requestHash);
    }

    let product: Awaited<ReturnType<CatalogQueries['bySlugs']>>[number] | undefined;
    let categoryId: string;
    let vertical: Vertical;
    if (input.productSlug) {
      [product] = await this.catalog.bySlugs([input.productSlug]);
      if (!product) throw new NotFoundException('Product not available');
      categoryId = product.categoryId;
      vertical = product.category.vertical;
    } else if (input.categoryKey) {
      const cat = await this.prisma.productCategory.findFirst({
        where: { key: input.categoryKey, active: true },
      });
      if (!cat) throw new NotFoundException('Category not available');
      if (
        cat.vertical === 'INSURANCE' &&
        !(await this.settings.get<boolean>('compliance.insurance_distribution_enabled'))
      )
        throw new NotFoundException('Category not available');
      categoryId = cat.id;
      vertical = cat.vertical;
    } else throw new BadRequestException('productSlug or categoryKey is required');

    // Consent: fail closed. The customer must have accepted the CURRENT text for the lead-processing purpose.
    const current = await this.consent.currentVersion('LEAD_SUBMISSION');
    if (!current) throw new ServiceUnavailableException('Consent text is not configured');
    const lead = input.consents.find((c) => c.purpose === 'LEAD_SUBMISSION');
    if (!lead?.granted)
      throw new BadRequestException('Consent to process your enquiry is required');
    if (lead.version !== current.version)
      throw new ConflictException({
        message: 'Consent text has changed; please review and accept again',
        currentVersion: current.version,
      });
    const extra: { purpose: string; granted: boolean; versionId: string }[] = [];
    for (const c of input.consents.filter((x) => x.purpose !== 'LEAD_SUBMISSION')) {
      const v = await this.consent.currentVersion(c.purpose);
      if (!v || v.version !== c.version)
        throw new ConflictException({
          message: `Consent text for ${c.purpose} is unavailable or has changed`,
          purpose: c.purpose,
        });
      extra.push({ purpose: c.purpose, granted: c.granted, versionId: v.id });
    }

    const phone = this.pii.phone(input.phone);
    const windowDays = await this.settings.get<number>('leads.dedupe_window_days');
    const slaMinutes = await this.settings.get<number>('leads.first_contact_sla_minutes');
    const dup = await this.prisma.lead.findFirst({
      where: {
        phoneHash: phone.hash,
        categoryId,
        status: { notIn: ['INVALID', 'DUPLICATE', 'CLOSED', 'LOST'] },
        createdAt: { gt: new Date(Date.now() - windowDays * 86_400_000) },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });

    // The same verified phone number means the same person: link the lead to their customer account so
    // applications that result from it show up in "My applications".
    const customerId =
      input.customerId ??
      (
        await this.prisma.customer.findFirst({
          where: { phoneHash: phone.hash, anonymizedAt: null },
          select: { id: true },
        })
      )?.id;

    const id = randomUUID();
    const now = new Date();
    try {
      await this.prisma.$transaction(async (tx) => {
        const rec = await tx.consentRecord.create({
          data: {
            subjectType: 'LEAD',
            subjectId: id,
            consentVersionId: current.id,
            granted: true,
            channel: 'WEB',
            ip: ctx.ip,
            userAgent: ctx.userAgent,
          },
        });
        for (const e of extra)
          await tx.consentRecord.create({
            data: {
              subjectType: 'LEAD',
              subjectId: id,
              consentVersionId: e.versionId,
              granted: e.granted,
              channel: 'WEB',
              ip: ctx.ip,
              userAgent: ctx.userAgent,
            },
          });
        const status: LeadStatus = dup ? 'DUPLICATE' : 'CONSENT_VERIFIED';
        const l = await tx.lead.create({
          data: {
            id,
            publicId: publicId('lead'),
            customerId,
            productId: product?.id,
            categoryId,
            vertical,
            source: input.source ?? 'WEB',
            clickId: input.clickId,
            promoCode: input.promoCode,
            landingPage: input.landingPage,
            name: input.name,
            phoneEncrypted: phone.encrypted,
            phoneHash: phone.hash,
            phoneLast4: phone.last4,
            emailEncrypted: input.email ? this.pii.encrypt(input.email) : null,
            city: input.city,
            requestedAmountMinor:
              input.requestedAmountMinor !== undefined ? BigInt(input.requestedAmountMinor) : null,
            status,
            consentRecordId: rec.id,
            slaDueAt: dup ? null : new Date(now.getTime() + slaMinutes * 60_000),
            duplicateOfId: dup?.id,
            disqualifiedReason: dup ? 'Duplicate of an open enquiry' : null,
          },
        });
        await tx.leadEvent.create({
          data: {
            leadId: id,
            type: 'STATUS_CHANGE',
            toStatus: status,
            provenance: 'CUSTOMER',
            metadata: { source: l.source },
          },
        });
        if (input.idempotencyKey)
          await tx.idempotencyKey.create({
            data: {
              key: `lead:${input.idempotencyKey}`,
              scope: 'lead.create',
              requestHash,
              responseCode: 201,
              responseBody: { leadId: id, publicId: l.publicId },
            },
          });
        await this.jobs.enqueue('lead.created', { leadId: id }, { dedupeKey: `created:${id}` }, tx);
        if (!dup)
          await this.jobs.enqueue('lead.assign', { leadId: id }, { dedupeKey: `assign:${id}` }, tx);
        // No audit-chain entry on purpose: that chain is globally serialised and reserved for privileged actions.
        // The lead_events row created above is the evidence for public lead capture.
        return l;
      });
    } catch (e) {
      if (
        input.idempotencyKey &&
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const prior = await this.prisma.idempotencyKey.findUnique({
          where: { key: `lead:${input.idempotencyKey}` },
        });
        if (prior) return this.replay(prior, requestHash);
      }
      throw e;
    }
    // Wave 2: fingerprints + review signals. Flag-only, never throws, never alters the lead.
    await this.fraud.assess({
      leadId: id,
      phoneHash: phone.hash,
      name: input.name,
      email: input.email,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });
    const created = await this.prisma.lead.findUniqueOrThrow({
      where: { id },
      select: { publicId: true },
    });
    return { leadId: id, publicId: created.publicId, replayed: false };
  }

  private replay(
    prior: { requestHash: string; responseBody: Prisma.JsonValue },
    requestHash: string,
  ) {
    if (prior.requestHash !== requestHash)
      throw new HttpException(
        'Idempotency-Key reused with a different request',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    const b = prior.responseBody as { leadId: string; publicId: string };
    return { ...b, replayed: true };
  }

  // ───────────── queries ─────────────
  view(
    l: Prisma.LeadGetPayload<{
      include: {
        product: { select: { slug: true; name: true } };
        category: { select: { key: true } };
      };
    }>,
  ) {
    return {
      id: l.id,
      publicId: l.publicId,
      status: l.status,
      vertical: l.vertical,
      category: l.category.key,
      product: l.product,
      source: l.source,
      name: l.name,
      phone: this.pii.mask(l.phoneLast4),
      city: l.city,
      requestedAmountMinor: l.requestedAmountMinor,
      priority: l.priority,
      teamId: l.teamId,
      assignedUserId: l.assignedUserId,
      assignedAt: l.assignedAt,
      nextFollowUpAt: l.nextFollowUpAt,
      slaDueAt: l.slaDueAt,
      slaBreachedAt: l.slaBreachedAt,
      firstContactAt: l.firstContactAt,
      disqualifiedReason: l.disqualifiedReason,
      duplicateOfId: l.duplicateOfId,
      publisherId: l.publisherId,
      campaignId: l.campaignId,
      createdAt: l.createdAt,
      updatedAt: l.updatedAt,
    };
  }

  async list(
    a: Actor,
    q: {
      status?: LeadStatus[];
      vertical?: Vertical;
      category?: string;
      source?: string;
      publisherId?: string;
      assignedUserId?: string;
      unassigned?: boolean;
      from?: Date;
      to?: Date;
      q?: string;
      slaBreached?: boolean;
      sort?: string;
      page?: number;
      pageSize?: number;
    },
  ) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const and: Prisma.LeadWhereInput[] = [this.scope(a)];
    if (q.status?.length) and.push({ status: { in: q.status } });
    if (q.vertical) and.push({ vertical: q.vertical });
    if (q.category) and.push({ category: { key: q.category } });
    if (q.source) and.push({ source: q.source });
    if (q.publisherId) and.push({ publisherId: q.publisherId });
    if (q.assignedUserId) and.push({ assignedUserId: q.assignedUserId });
    if (q.unassigned)
      and.push({ assignedUserId: null, status: { in: ['NEW', 'CONSENT_VERIFIED', 'QUALIFIED'] } });
    if (q.from || q.to) and.push({ createdAt: { gte: q.from, lt: q.to } });
    if (q.slaBreached) and.push({ slaBreachedAt: { not: null } });
    if (q.q) {
      const t = q.q.trim();
      if (/^lead_/.test(t)) and.push({ publicId: t });
      else if (/^[+0-9][0-9 ()-]{7,}$/.test(t)) {
        try {
          and.push({ phoneHash: this.pii.phone(t).hash });
        } catch {
          and.push({ id: randomUUID() });
        }
      } else and.push({ name: { contains: t, mode: 'insensitive' } });
    }
    const orderBy: Prisma.LeadOrderByWithRelationInput =
      q.sort === 'oldest'
        ? { createdAt: 'asc' }
        : q.sort === 'followup'
          ? { nextFollowUpAt: { sort: 'asc', nulls: 'last' } }
          : q.sort === 'priority'
            ? { priority: 'asc' }
            : { createdAt: 'desc' };
    const where = { AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.lead.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          product: { select: { slug: true, name: true } },
          category: { select: { key: true } },
        },
      }),
      this.prisma.lead.count({ where }),
    ]);
    return { data: rows.map((r) => this.view(r)), meta: { page, pageSize, total } };
  }

  async detail(a: Actor, id: string) {
    const l = await this.prisma.lead.findFirst({
      where: { id, ...this.scope(a) },
      include: {
        product: { select: { slug: true, name: true } },
        category: { select: { key: true } },
        events: { orderBy: { id: 'asc' } },
        notes: { orderBy: { createdAt: 'desc' } },
        followups: { orderBy: { dueAt: 'asc' } },
        contacts: { orderBy: { createdAt: 'desc' } },
        assignments: { orderBy: { createdAt: 'desc' } },
        submissions: {
          select: {
            id: true,
            partnerId: true,
            status: true,
            attempts: true,
            sentAt: true,
            partnerRef: true,
            lastError: true,
          },
        },
        application: { select: { id: true, publicId: true, reference: true, status: true } },
      },
    });
    if (!l) throw new NotFoundException(); // same answer for "missing" and "not yours": no existence leak
    const { events, notes, followups, contacts, assignments, submissions, application, ...rest } =
      l;
    return {
      ...this.view(rest),
      events: events.map((e) => ({ ...e, id: e.id.toString() })),
      notes,
      followups,
      contacts,
      assignments,
      submissions,
      application,
    };
  }

  /** Full contact details. Audited, capped per user per day. */
  async revealContact(a: Actor, id: string, ctx: Ctx) {
    const l = await this.prisma.lead.findFirst({ where: { id, ...this.scope(a) } });
    if (!l) throw new NotFoundException();
    if (l.phoneEncrypted === 'deleted') throw new NotFoundException();
    const since = new Date(Date.now() - 86_400_000);
    const used = await this.prisma.auditLog.count({
      where: { actorId: a.id, action: 'pii.contact_revealed', createdAt: { gt: since } },
    });
    if (used >= MAX_REVEALS_PER_DAY)
      throw new HttpException('Daily contact reveal limit reached', HttpStatus.TOO_MANY_REQUESTS);
    await this.prisma.$transaction(async (tx) => {
      await tx.leadEvent.create({
        data: { leadId: id, type: 'CONTACT_REVEALED', actorId: a.id, provenance: 'STAFF' },
      });
      await this.audit.record(
        {
          actorId: a.id,
          action: 'pii.contact_revealed',
          entityType: 'lead',
          entityId: id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
    return {
      phone: this.pii.decrypt(l.phoneEncrypted),
      email: l.emailEncrypted ? this.pii.decrypt(l.emailEncrypted) : null,
    };
  }

  // ───────────── transitions ─────────────
  async allowed(vertical: Vertical, from: LeadStatus, to: LeadStatus): Promise<boolean> {
    return (
      (await this.prisma.leadWorkflowTransition.count({
        where: { vertical, fromStatus: from, toStatus: to },
      })) > 0
    );
  }

  /**
   * The single choke point for status changes. Enforces workflow, provenance and optimistic locking,
   * writes the evidence event and queues the downstream event (conversions etc.) in the same transaction.
   */
  async transition(
    args: {
      leadId: string;
      to: LeadStatus;
      provenance: Provenance;
      actorId?: string;
      reason?: string;
      evidence?: string;
      actor?: Actor;
      viaPartner?: boolean;
      metadata?: Prisma.InputJsonValue;
      tx?: Prisma.TransactionClient;
      skipWorkflow?: boolean;
    },
    ctx: Ctx = {},
  ) {
    const run = async (tx: Prisma.TransactionClient) => {
      const lead = await tx.lead.findFirst({
        where: { id: args.leadId, ...(args.actor ? this.scope(args.actor) : {}) },
      });
      if (!lead) throw new NotFoundException();
      if (lead.status === args.to) throw new ConflictException('Lead is already in that status');
      if (!args.skipWorkflow) await this.ensureWorkflow(lead.vertical);
      if (
        !args.skipWorkflow &&
        !(await tx.leadWorkflowTransition.count({
          where: { vertical: lead.vertical, fromStatus: lead.status, toStatus: args.to },
        }))
      ) {
        throw new ConflictException(
          `Transition ${lead.status} -> ${args.to} is not allowed for ${lead.vertical} leads`,
        );
      }
      if (REASON_REQUIRED.has(args.to) && !args.reason)
        throw new BadRequestException('A reason is required for this status');
      const data: Prisma.LeadUpdateManyMutationInput = { status: args.to };
      if (args.reason && REASON_REQUIRED.has(args.to)) data.disqualifiedReason = args.reason;
      if (['CONTACT_ATTEMPTED', 'CONTACTED'].includes(args.to) && !lead.firstContactAt)
        data.firstContactAt = new Date();
      const claimed = await tx.lead.updateMany({
        where: { id: lead.id, status: lead.status },
        data,
      });
      if (claimed.count !== 1)
        throw new ConflictException('Lead changed concurrently; reload and retry');
      await tx.leadEvent.create({
        data: {
          leadId: lead.id,
          type: 'STATUS_CHANGE',
          fromStatus: lead.status,
          toStatus: args.to,
          actorId: args.actorId,
          provenance: args.provenance,
          evidence: args.evidence,
          metadata: args.metadata,
        },
      });
      await this.jobs.enqueue(
        'lead.status_changed',
        { leadId: lead.id, from: lead.status, to: args.to, provenance: args.provenance },
        {},
        tx,
      );
      await this.audit.record(
        {
          actorId: args.actorId,
          actorType: args.actorId ? 'USER' : 'SYSTEM',
          action: 'lead.status_changed',
          entityType: 'lead',
          entityId: lead.id,
          metadata: { from: lead.status, to: args.to, provenance: args.provenance },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return { from: lead.status, to: args.to };
    };
    return args.tx ? run(args.tx) : this.prisma.$transaction(run);
  }

  /** Staff-facing change. Trusted/partner-sourced statuses need an explicit, evidenced override. */
  async staffTransition(
    a: Actor,
    leadId: string,
    to: LeadStatus,
    body: { reason?: string; evidence?: string },
    ctx: Ctx,
  ) {
    if (!a.perms.has('leads:work')) throw new ForbiddenException();
    if (SYSTEM_ONLY_STATUSES.has(to))
      throw new ForbiddenException(
        'This status is set only by the platform after a partner confirms delivery',
      );
    let provenance: Provenance = 'STAFF';
    if (TRUSTED_STATUSES.has(to)) {
      if (!a.perms.has('leads:override_partner_status'))
        throw new ForbiddenException(
          'This status must come from the partner; manual override requires special permission',
        );
      if (!body.evidence || body.evidence.trim().length < 10)
        throw new BadRequestException(
          'Evidence (e.g. partner email reference) is required for a manual override',
        );
      provenance = 'ADMIN_EVIDENCE';
    }
    return this.transition(
      {
        leadId,
        to,
        provenance,
        actorId: a.id,
        reason: body.reason,
        evidence: body.evidence,
        actor: a,
      },
      ctx,
    );
  }

  // ───────────── notes / follow-ups / contact log ─────────────
  private async mustAccess(a: Actor, leadId: string) {
    const l = await this.prisma.lead.findFirst({
      where: { id: leadId, ...this.scope(a) },
      select: { id: true, firstContactAt: true },
    });
    if (!l) throw new NotFoundException();
    return l;
  }

  async addNote(a: Actor, leadId: string, body: string) {
    await this.mustAccess(a, leadId);
    return this.prisma.leadNote.create({ data: { leadId, authorId: a.id, body } });
  }

  async logContact(
    a: Actor,
    leadId: string,
    d: { channel: string; outcome: string; note?: string },
  ) {
    const l = await this.mustAccess(a, leadId);
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.leadContact.create({ data: { leadId, actorId: a.id, ...d } });
      if (!l.firstContactAt)
        await tx.lead.update({ where: { id: leadId }, data: { firstContactAt: c.createdAt } });
      return c;
    });
  }

  private async refreshNextFollowUp(tx: Prisma.TransactionClient, leadId: string) {
    const next = await tx.leadFollowup.findFirst({
      where: { leadId, completedAt: null },
      orderBy: { dueAt: 'asc' },
      select: { dueAt: true },
    });
    await tx.lead.update({ where: { id: leadId }, data: { nextFollowUpAt: next?.dueAt ?? null } });
  }

  async addFollowup(
    a: Actor,
    leadId: string,
    d: { dueAt: Date; note?: string; assignedTo?: string },
  ) {
    await this.mustAccess(a, leadId);
    if (d.dueAt.getTime() < Date.now() - 60_000)
      throw new BadRequestException('dueAt must be in the future');
    return this.prisma.$transaction(async (tx) => {
      const f = await tx.leadFollowup.create({
        data: { leadId, assignedTo: d.assignedTo ?? a.id, dueAt: d.dueAt, note: d.note },
      });
      await this.refreshNextFollowUp(tx, leadId);
      return f;
    });
  }

  async completeFollowup(a: Actor, followupId: string) {
    const f = await this.prisma.leadFollowup.findUnique({ where: { id: followupId } });
    if (!f) throw new NotFoundException();
    await this.mustAccess(a, f.leadId);
    await this.prisma.$transaction(async (tx) => {
      await tx.leadFollowup.updateMany({
        where: { id: followupId, completedAt: null },
        data: { completedAt: new Date() },
      });
      await this.refreshNextFollowUp(tx, f.leadId);
    });
  }

  myFollowups(a: Actor, dueOnly: boolean) {
    return this.prisma.leadFollowup.findMany({
      where: {
        assignedTo: a.id,
        completedAt: null,
        ...(dueOnly ? { dueAt: { lte: new Date() } } : {}),
      },
      orderBy: { dueAt: 'asc' },
      take: 200,
      include: { lead: { select: { publicId: true, name: true, status: true } } },
    });
  }

  // ───────────── workflow admin ─────────────
  async getWorkflow(vertical: Vertical) {
    const rows = await this.prisma.leadWorkflowTransition.findMany({
      where: { vertical },
      orderBy: [{ fromStatus: 'asc' }, { toStatus: 'asc' }],
    });
    return rows.map((r) => ({ from: r.fromStatus, to: r.toStatus }));
  }

  async setWorkflow(
    vertical: Vertical,
    transitions: { from: LeadStatus; to: LeadStatus }[],
    actorId: string,
    ctx: Ctx,
  ) {
    const uniq = new Map(transitions.map((t) => [`${t.from}>${t.to}`, t]));
    for (const t of uniq.values())
      if (t.from === t.to) throw new BadRequestException('A status cannot transition to itself');
    await this.prisma.$transaction(async (tx) => {
      await tx.leadWorkflowTransition.deleteMany({ where: { vertical } });
      await tx.leadWorkflowTransition.createMany({
        data: [...uniq.values()].map((t) => ({ vertical, fromStatus: t.from, toStatus: t.to })),
      });
      await this.audit.record(
        {
          actorId,
          action: 'lead_workflow.replaced',
          entityType: 'workflow',
          entityId: vertical,
          metadata: { count: uniq.size },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  openStatuses = OPEN_STATUSES;
  preAssignment = PRE_ASSIGNMENT;
}
