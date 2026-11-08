import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { PiiService } from '../../common/crypto/pii.service';
import { ClientCtx } from '../../common/decorators/auth.decorators';
import { publicId } from '../../common/utils/ids';
import { ComplaintStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';
import { ConsentService } from '../consent/consent.service';
import { OrchestratorService } from '../notifications/orchestrator.service';
import { SettingsService } from '../settings/settings.service';

export const COMPLAINT_CATEGORIES = [
  'MIS_SELLING',
  'CHARGES',
  'SERVICE',
  'DELAY',
  'DATA_PRIVACY',
  'HARASSMENT',
  'CLAIM',
  'OTHER',
] as const;
export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];

export const COMPLAINT_CATEGORY_LABEL: Record<ComplaintCategory, string> = {
  MIS_SELLING: 'Mis-selling or misleading information',
  CHARGES: 'Fees, charges or interest',
  SERVICE: 'Service quality',
  DELAY: 'Delay in processing or disbursal',
  DATA_PRIVACY: 'Data privacy or consent',
  HARASSMENT: 'Harassment or unsolicited contact',
  CLAIM: 'Insurance claim',
  OTHER: 'Something else',
};

/** Harassment, privacy and mis-selling are triaged first. */
const SEVERITY: Record<ComplaintCategory, number> = {
  MIS_SELLING: 3,
  CHARGES: 2,
  SERVICE: 1,
  DELAY: 1,
  DATA_PRIVACY: 3,
  HARASSMENT: 3,
  CLAIM: 2,
  OTHER: 1,
};

export const COMPLAINT_CONSENT_PURPOSE = 'COMPLAINT_CONTACT';
const COMPLAINT_CONSENT_TEXT =
  'I ask Fincaploan to keep the details of my complaint and the phone number I gave, and to use them only to look into and answer this complaint.';

/** Open states (the complaint is still being worked). */
export const OPEN_STATUSES: ComplaintStatus[] = [
  'OPEN',
  'ACKNOWLEDGED',
  'IN_PROGRESS',
  'ESCALATED',
];
const FINAL_OUTCOMES: ComplaintStatus[] = ['RESOLVED', 'REJECTED'];

/** Staff transitions. ESCALATED is entered via escalate(); REOPEN is a customer action. */
const TRANSITIONS: Record<ComplaintStatus, ComplaintStatus[]> = {
  OPEN: ['ACKNOWLEDGED', 'IN_PROGRESS', 'REJECTED'],
  ACKNOWLEDGED: ['IN_PROGRESS', 'RESOLVED', 'REJECTED'],
  IN_PROGRESS: ['RESOLVED', 'REJECTED'],
  ESCALATED: ['IN_PROGRESS', 'RESOLVED', 'REJECTED'],
  RESOLVED: ['CLOSED'],
  REJECTED: ['CLOSED'],
  CLOSED: [],
};

const STATUS_COPY: Record<ComplaintStatus, { title: string; body: string }> = {
  OPEN: { title: 'Complaint received', body: 'We have received your complaint.' },
  ACKNOWLEDGED: {
    title: 'Complaint acknowledged',
    body: 'Our team has acknowledged your complaint and will look into it.',
  },
  IN_PROGRESS: {
    title: 'Complaint under investigation',
    body: 'We are investigating your complaint.',
  },
  ESCALATED: {
    title: 'Complaint escalated',
    body: 'Your complaint has been escalated to the grievance officer.',
  },
  RESOLVED: { title: 'Complaint resolved', body: 'We have resolved your complaint.' },
  REJECTED: {
    title: 'Complaint answered',
    body: 'We have reviewed your complaint and could not uphold it. See our reply.',
  },
  CLOSED: { title: 'Complaint closed', body: 'Your complaint has been closed.' },
};

const MAX_PER_DAY = 5;
const MAX_NOTE = 2000;

export interface GrievanceOfficer {
  name: string;
  email: string;
  phone: string;
  address: string;
}

export interface ComplaintInput {
  category: string;
  subject: string;
  body: string;
  productSlug?: string;
  lenderId?: string;
  applicationId?: string;
  phone?: string;
}

interface Actor {
  type: 'CUSTOMER' | 'STAFF' | 'SYSTEM';
  id?: string;
}

type Row = Prisma.ComplaintGetPayload<{
  include: {
    product: { select: { slug: true; name: true } };
    partner: { select: { displayName: true } };
    application: { select: { publicId: true; reference: true } };
  };
}>;

const REL = {
  product: { select: { slug: true, name: true } },
  partner: { select: { displayName: true } },
  application: { select: { publicId: true, reference: true } },
} as const;

const redact = (s: string): string =>
  s.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[removed]').replace(/\b\d{12}\b/g, '[removed]');

/**
 * Complaint tracker (PRD complaints). Free text is encrypted; category/status/product/partner and timestamps stay in the
 * clear so the public transparency page can be computed without ever touching a person's data.
 */
@Injectable()
export class ComplaintsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly audit: AuditService,
    private readonly consent: ConsentService,
    private readonly settings: SettingsService,
    private readonly orchestrator: OrchestratorService,
    private readonly ac: AccessControlService,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit(): void {
    this.jobs.register('complaints.sla_scan', () => this.slaScan().then(() => undefined), {
      recurringMs: 15 * 60_000,
    });
    this.jobs.register('complaints.rollup', () => this.rollup().then(() => undefined), {
      recurringMs: 60 * 60_000,
    });
    void this.jobs
      .enqueue('complaints.sla_scan', {}, { dedupeKey: 'recurring' })
      .catch(() => undefined);
    void this.jobs
      .enqueue('complaints.rollup', {}, { dedupeKey: 'recurring' })
      .catch(() => undefined);
  }

  // ───────────── config ─────────────
  async meta() {
    const [slaHours, reopenDays, officer] = await Promise.all([
      this.settings.get<number>('complaints.sla_hours'),
      this.settings.get<number>('complaints.reopen_days'),
      this.settings.get<GrievanceOfficer>('complaints.grievance_officer'),
    ]);
    return {
      categories: COMPLAINT_CATEGORIES.map((key) => ({
        key,
        label: COMPLAINT_CATEGORY_LABEL[key],
      })),
      slaHours,
      reopenDays,
      grievanceOfficer: officer.name || officer.email || officer.phone ? officer : null,
    };
  }

  private async ensureConsentText(): Promise<void> {
    if (!(await this.consent.currentVersion(COMPLAINT_CONSENT_PURPOSE)))
      await this.consent
        .publishVersion(COMPLAINT_CONSENT_PURPOSE, COMPLAINT_CONSENT_TEXT, new Date())
        .catch(() => undefined);
  }

  private async customerOf(userId: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  // ───────────── filing ─────────────
  async create(
    input: ComplaintInput,
    customer: { id: string; userId: string } | null,
    ctx: ClientCtx,
  ) {
    if (!(COMPLAINT_CATEGORIES as readonly string[]).includes(input.category))
      throw new BadRequestException('Unknown category');
    const category = input.category as ComplaintCategory;
    const subject = redact(input.subject.trim());
    const body = redact(input.body.trim());
    if (subject.length < 5 || body.length < 20)
      throw new BadRequestException('Please describe the problem in a few sentences');

    let contact: ReturnType<PiiService['phone']> | null = null;
    if (!customer) {
      if (!input.phone) throw new BadRequestException('A phone number is required');
      contact = this.pii.phone(input.phone);
    }
    const since = new Date(Date.now() - 86_400_000);
    const recent = await this.prisma.complaint.count({
      where: customer
        ? { customerId: customer.id, createdAt: { gt: since } }
        : { contactHash: contact!.hash, createdAt: { gt: since } },
    });
    if (recent >= MAX_PER_DAY)
      throw new HttpException('Too many complaints filed today', HttpStatus.TOO_MANY_REQUESTS);

    let productId: string | null = null;
    let partnerId: string | null = null;
    let applicationId: string | null = null;
    if (input.applicationId) {
      if (!customer) throw new BadRequestException('Sign in to link an application');
      const a = await this.prisma.application.findFirst({
        where: { publicId: input.applicationId, customerId: customer.id },
        select: { id: true, productId: true, partnerId: true },
      });
      if (!a) throw new NotFoundException();
      applicationId = a.id;
      productId = a.productId;
      partnerId = a.partnerId;
    }
    if (input.productSlug) {
      const p = await this.prisma.product.findFirst({
        where: { slug: input.productSlug, status: 'PUBLISHED' },
        select: { id: true, partnerId: true },
      });
      if (!p) throw new NotFoundException('Product not found');
      if (applicationId && p.id !== productId)
        throw new BadRequestException('The product does not match the application');
      productId = p.id;
      partnerId = p.partnerId;
    }
    if (input.lenderId) {
      const l = await this.prisma.partner.findFirst({
        where: { publicId: input.lenderId, status: 'APPROVED' },
        select: { id: true },
      });
      if (!l) throw new NotFoundException('Provider not found');
      if (partnerId && partnerId !== l.id)
        throw new BadRequestException('The provider does not match the product');
      partnerId = l.id;
    }

    if (contact) {
      await this.ensureConsentText();
      await this.consent.record(
        'CONTACT_HASH',
        contact.hash,
        COMPLAINT_CONSENT_PURPOSE,
        true,
        'WEB',
        ctx,
      );
    }
    const slaHours = await this.settings.get<number>('complaints.sla_hours');
    const now = new Date();
    const row = await this.prisma.$transaction(async (tx) => {
      const c = await tx.complaint.create({
        data: {
          publicId: publicId('cmp'),
          customerId: customer?.id ?? null,
          applicationId,
          productId,
          partnerId,
          category,
          channel: 'WEB',
          subject: subject.slice(0, 160),
          bodyEncrypted: this.pii.encrypt(body.slice(0, 4000)),
          contactEncrypted: contact?.encrypted ?? null,
          contactHash: contact?.hash ?? null,
          severity: SEVERITY[category],
          openedAt: now,
          slaDueAt: new Date(now.getTime() + slaHours * 3_600_000),
        },
        include: REL,
      });
      await tx.complaintEvent.create({
        data: {
          complaintId: c.id,
          type: 'CREATED',
          toStatus: 'OPEN',
          actorType: 'CUSTOMER',
          actorId: customer?.id ?? null,
          customerVisible: true,
        },
      });
      await this.audit.record(
        {
          actorId: customer?.userId,
          actorType: customer ? 'USER' : 'SYSTEM',
          action: 'complaint.filed',
          entityType: 'complaint',
          entityId: c.id,
          metadata: { category, anonymous: !customer },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return c;
    });
    await this.notifyCustomer(row.customerId, row, 'OPEN');
    return this.mineView(row, await this.settings.get<number>('complaints.reopen_days'));
  }

  // ───────────── views ─────────────
  private async events(complaintId: string, forCustomer: boolean) {
    const rows = await this.prisma.complaintEvent.findMany({
      where: { complaintId, ...(forCustomer ? { customerVisible: true } : {}) },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((e) => ({
      id: e.id,
      type: e.type,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      actor: e.actorType,
      customerVisible: e.customerVisible,
      note: e.noteEncrypted ? this.pii.decrypt(e.noteEncrypted) : null,
      at: e.createdAt,
    }));
  }

  private base(r: Row) {
    return {
      id: r.publicId,
      category: r.category,
      categoryLabel: COMPLAINT_CATEGORY_LABEL[r.category as ComplaintCategory] ?? r.category,
      subject: r.subject,
      status: r.status,
      product: r.product,
      lender: r.partner?.displayName ?? null,
      application: r.application
        ? { id: r.application.publicId, reference: r.application.reference }
        : null,
      openedAt: r.openedAt,
      slaDueAt: r.slaDueAt,
      resolvedAt: r.resolvedAt,
      resolution:
        r.status === 'RESOLVED' || r.status === 'REJECTED' || r.status === 'CLOSED'
          ? r.resolution
          : null,
    };
  }

  private reopenOpen(r: Row, reopenDays: number): boolean {
    if (!r.resolvedAt) return false;
    if (!(FINAL_OUTCOMES.includes(r.status) || r.status === 'CLOSED')) return false;
    return Date.now() - r.resolvedAt.getTime() <= reopenDays * 86_400_000;
  }

  private mineView(r: Row, reopenDays: number) {
    const open = OPEN_STATUSES.includes(r.status);
    const canReopen = this.reopenOpen(r, reopenDays);
    return {
      ...this.base(r),
      slaBreached: r.slaBreached,
      canMessage: open,
      canReopen,
      canEscalate:
        (open && r.status !== 'ESCALATED' && (r.slaBreached || r.slaDueAt < new Date())) ||
        (canReopen && r.status !== 'CLOSED'),
      canRate: ['RESOLVED', 'CLOSED'].includes(r.status) && r.csat == null,
      csat: r.csat,
      escalated: r.escalatedAt != null,
    };
  }

  async mine(userId: string) {
    const c = await this.customerOf(userId);
    const [rows, reopenDays] = await Promise.all([
      this.prisma.complaint.findMany({
        where: { customerId: c.id },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: REL,
      }),
      this.settings.get<number>('complaints.reopen_days'),
    ]);
    return rows.map((r) => this.mineView(r, reopenDays));
  }

  private async mineRow(userId: string, id: string): Promise<Row> {
    const c = await this.customerOf(userId);
    const r = await this.prisma.complaint.findFirst({
      where: { publicId: id, customerId: c.id },
      include: REL,
    });
    if (!r) throw new NotFoundException();
    return r;
  }

  async detail(userId: string, id: string) {
    const r = await this.mineRow(userId, id);
    const [events, meta] = await Promise.all([this.events(r.id, true), this.meta()]);
    return {
      ...this.mineView(r, meta.reopenDays),
      body: this.pii.decrypt(r.bodyEncrypted),
      timeline: events.map((e) => ({
        id: e.id,
        type: e.type,
        actor: e.actor,
        toStatus: e.toStatus,
        title: this.eventTitle(e.type, e.toStatus, e.actor),
        note: e.note,
        at: e.at,
      })),
      grievanceOfficer: r.escalatedAt || r.slaBreached ? meta.grievanceOfficer : null,
    };
  }

  private eventTitle(type: string, to: ComplaintStatus | null, actor: string): string {
    if (type === 'NOTE')
      return actor === 'CUSTOMER' ? 'You added a message' : 'Message from Fincaploan';
    if (type === 'REOPENED') return 'You reopened this complaint';
    if (type === 'ESCALATED') return 'Escalated to the grievance officer';
    if (type === 'CSAT') return 'You rated the outcome';
    if (to) return STATUS_COPY[to].title;
    return 'Update';
  }

  /** Anonymous tracking: the reference AND the phone used when filing must match. Only customer-visible events. */
  async track(reference: string, phone: string) {
    const contact = this.pii.phone(phone);
    const r = await this.prisma.complaint.findFirst({
      where: { publicId: reference.trim(), contactHash: contact.hash, customerId: null },
      include: REL,
    });
    if (!r) throw new NotFoundException();
    const events = await this.events(r.id, true);
    return {
      ...this.base(r),
      slaBreached: r.slaBreached,
      timeline: events.map((e) => ({
        id: e.id,
        type: e.type,
        actor: e.actor,
        toStatus: e.toStatus,
        title: this.eventTitle(e.type, e.toStatus, e.actor),
        note: e.note,
        at: e.at,
      })),
      grievanceOfficer:
        r.slaBreached || r.escalatedAt ? (await this.meta()).grievanceOfficer : null,
    };
  }

  // ───────────── state machine ─────────────
  private async transition(
    r: Row,
    to: ComplaintStatus,
    actor: Actor,
    ctx: ClientCtx,
    o: {
      eventType: string;
      customerVisible?: boolean;
      note?: string;
      data?: Prisma.ComplaintUpdateInput;
      action: string;
      actorUserId?: string;
    },
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      // Optimistic guard: someone else may have moved it meanwhile.
      const res = await tx.complaint.updateMany({
        where: { id: r.id, status: r.status },
        data: { status: to },
      });
      if (res.count === 0) throw new ConflictException('The complaint was just updated');
      const row = await tx.complaint.update({
        where: { id: r.id },
        data: { ...(o.data ?? {}) },
        include: REL,
      });
      await tx.complaintEvent.create({
        data: {
          complaintId: r.id,
          type: o.eventType,
          fromStatus: r.status,
          toStatus: to,
          actorType: actor.type,
          actorId: actor.id ?? null,
          customerVisible: o.customerVisible ?? true,
          noteEncrypted: o.note ? this.pii.encrypt(o.note) : null,
        },
      });
      await this.audit.record(
        {
          actorId: o.actorUserId,
          action: o.action,
          entityType: 'complaint',
          entityId: r.id,
          metadata: { from: r.status, to },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return row;
    });
    await this.notifyCustomer(updated.customerId, updated, to);
    return updated;
  }

  private async notifyCustomer(
    customerId: string | null,
    r: { publicId: string; subject: string },
    status: ComplaintStatus,
    copy: { title: string; body: string } = STATUS_COPY[status],
  ) {
    if (!customerId) return;
    const c = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { userId: true },
    });
    if (!c) return;
    await this.orchestrator
      .notifyUser(c.userId, {
        templateKey: 'complaint.status',
        vars: {},
        idempotencyKey: `complaint.status:${r.publicId}:${status}:${Date.now()}:${copy.title}`,
        channels: [],
        inApp: {
          kind: 'COMPLAINT',
          title: copy.title,
          body: `${r.publicId}: ${copy.body}`,
          link: `/account/complaints/${r.publicId}`,
        },
      })
      .catch(() => undefined);
  }

  // ───────────── customer actions ─────────────
  async addMessage(userId: string, id: string, body: string, ctx: ClientCtx) {
    const r = await this.mineRow(userId, id);
    if (!OPEN_STATUSES.includes(r.status))
      throw new ConflictException('This complaint is not open. Reopen it to add a message.');
    const text = redact(body.trim()).slice(0, MAX_NOTE);
    if (text.length < 2) throw new BadRequestException('Message is empty');
    const n = await this.prisma.complaintEvent.count({
      where: {
        complaintId: r.id,
        actorType: 'CUSTOMER',
        createdAt: { gt: new Date(Date.now() - 3_600_000) },
      },
    });
    if (n >= 10) throw new HttpException('Too many messages', HttpStatus.TOO_MANY_REQUESTS);
    await this.prisma.$transaction(async (tx) => {
      await tx.complaintEvent.create({
        data: {
          complaintId: r.id,
          type: 'NOTE',
          actorType: 'CUSTOMER',
          actorId: r.customerId,
          customerVisible: true,
          noteEncrypted: this.pii.encrypt(text),
        },
      });
      await this.audit.record(
        {
          actorId: userId,
          action: 'complaint.customer_message',
          entityType: 'complaint',
          entityId: r.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  async reopen(userId: string, id: string, reason: string, ctx: ClientCtx) {
    const r = await this.mineRow(userId, id);
    const days = await this.settings.get<number>('complaints.reopen_days');
    if (!this.reopenOpen(r, days))
      throw new ConflictException(`A complaint can be reopened within ${days} days of its outcome`);
    await this.transition(r, 'OPEN', { type: 'CUSTOMER', id: r.customerId ?? undefined }, ctx, {
      eventType: 'REOPENED',
      note: redact(reason.trim()).slice(0, MAX_NOTE),
      data: {
        resolvedAt: null,
        resolution: null,
        slaDueAt: new Date(
          Date.now() + (await this.settings.get<number>('complaints.sla_hours')) * 3_600_000,
        ),
        slaBreached: false,
      },
      action: 'complaint.reopened',
      actorUserId: userId,
    });
  }

  async rate(userId: string, id: string, rating: number, ctx: ClientCtx) {
    const r = await this.mineRow(userId, id);
    if (!['RESOLVED', 'CLOSED'].includes(r.status))
      throw new ConflictException('You can rate the outcome once the complaint is resolved');
    if (r.csat != null) throw new ConflictException('Already rated');
    await this.prisma.$transaction(async (tx) => {
      await tx.complaint.update({ where: { id: r.id }, data: { csat: rating } });
      await tx.complaintEvent.create({
        data: {
          complaintId: r.id,
          type: 'CSAT',
          actorType: 'CUSTOMER',
          actorId: r.customerId,
          customerVisible: true,
        },
      });
      await this.audit.record(
        {
          actorId: userId,
          action: 'complaint.rated',
          entityType: 'complaint',
          entityId: r.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  async customerEscalate(userId: string, id: string, reason: string, ctx: ClientCtx) {
    const r = await this.mineRow(userId, id);
    const days = await this.settings.get<number>('complaints.reopen_days');
    const open = OPEN_STATUSES.includes(r.status);
    const overdue = r.slaBreached || r.slaDueAt < new Date();
    if (!(
      (open && r.status !== 'ESCALATED' && overdue) ||
      (this.reopenOpen(r, days) && r.status !== 'CLOSED')
    ))
      throw new ConflictException(
        'A complaint can be escalated when it is past its due date, or within the reopening period after an outcome you disagree with',
      );
    const wasFinal = !open;
    await this.transition(
      r,
      'ESCALATED',
      { type: 'CUSTOMER', id: r.customerId ?? undefined },
      ctx,
      {
        eventType: 'ESCALATED',
        note: redact(reason.trim()).slice(0, MAX_NOTE),
        data: {
          escalatedAt: new Date(),
          ...(wasFinal ? { resolvedAt: null, resolution: null } : {}),
        },
        action: 'complaint.escalated',
        actorUserId: userId,
      },
    );
  }

  // ───────────── staff ─────────────
  async adminList(
    q: {
      status?: ComplaintStatus;
      category?: string;
      assigned?: 'me' | 'unassigned' | 'any';
      breached?: boolean;
      page: number;
      pageSize: number;
    },
    actorId: string,
  ) {
    const where: Prisma.ComplaintWhereInput = {
      ...(q.status ? { status: q.status } : { status: { in: OPEN_STATUSES } }),
      ...(q.category ? { category: q.category } : {}),
      ...(q.assigned === 'me'
        ? { assignedUserId: actorId }
        : q.assigned === 'unassigned'
          ? { assignedUserId: null }
          : {}),
      ...(q.breached ? { OR: [{ slaBreached: true }, { slaDueAt: { lt: new Date() } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.complaint.findMany({
        where,
        orderBy: [{ slaDueAt: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: REL,
      }),
      this.prisma.complaint.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        ...this.base(r),
        severity: r.severity,
        channel: r.channel,
        assignedUserId: r.assignedUserId,
        escalatedAt: r.escalatedAt,
        slaBreached: r.slaBreached || (OPEN_STATUSES.includes(r.status) && r.slaDueAt < new Date()),
        anonymous: r.customerId == null,
      })),
      total,
    };
  }

  async queueSummary() {
    const now = new Date();
    const [open, unassigned, breached, escalated] = await Promise.all([
      this.prisma.complaint.count({ where: { status: { in: OPEN_STATUSES } } }),
      this.prisma.complaint.count({
        where: { status: { in: OPEN_STATUSES }, assignedUserId: null },
      }),
      this.prisma.complaint.count({
        where: { status: { in: OPEN_STATUSES }, slaDueAt: { lt: now } },
      }),
      this.prisma.complaint.count({ where: { status: 'ESCALATED' } }),
    ]);
    return { open, unassigned, breached, escalated };
  }

  private async adminRow(id: string): Promise<Row> {
    const r = await this.prisma.complaint.findUnique({ where: { publicId: id }, include: REL });
    if (!r) throw new NotFoundException();
    return r;
  }

  async adminDetail(id: string, actorId: string, ctx: ClientCtx) {
    const r = await this.adminRow(id);
    const events = await this.events(r.id, false);
    await this.audit.record({
      actorId,
      action: 'complaint.viewed',
      entityType: 'complaint',
      entityId: r.id,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return {
      ...this.base(r),
      resolution: r.resolution,
      body: this.pii.decrypt(r.bodyEncrypted),
      severity: r.severity,
      channel: r.channel,
      assignedUserId: r.assignedUserId,
      acknowledgedAt: r.acknowledgedAt,
      escalatedAt: r.escalatedAt,
      slaBreached: r.slaBreached || (OPEN_STATUSES.includes(r.status) && r.slaDueAt < new Date()),
      anonymous: r.customerId == null,
      hasContact: r.contactEncrypted != null,
      csat: r.csat,
      allowedTransitions: TRANSITIONS[r.status],
      timeline: events,
    };
  }

  async revealContact(id: string, actorId: string, ctx: ClientCtx) {
    const r = await this.adminRow(id);
    if (!r.contactEncrypted) throw new NotFoundException('No contact on file');
    await this.audit.record({
      actorId,
      action: 'complaint.contact_revealed',
      entityType: 'complaint',
      entityId: r.id,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return { phone: this.pii.decrypt(r.contactEncrypted) };
  }

  async assign(id: string, actorId: string, assigneeId: string | undefined, ctx: ClientCtx) {
    const r = await this.adminRow(id);
    if (!OPEN_STATUSES.includes(r.status)) throw new ConflictException('Complaint is not open');
    const target = assigneeId ?? actorId;
    if (target !== actorId) {
      const perms = await this.ac.permissionsOf(target);
      if (!perms.has('complaints:manage'))
        throw new BadRequestException('Assignee cannot work complaints');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.complaint.update({ where: { id: r.id }, data: { assignedUserId: target } });
      await tx.complaintEvent.create({
        data: {
          complaintId: r.id,
          type: 'ASSIGNED',
          actorType: 'STAFF',
          actorId,
          customerVisible: false,
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'complaint.assigned',
          entityType: 'complaint',
          entityId: r.id,
          metadata: { assignee: target },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  async setStatus(
    id: string,
    actorId: string,
    to: ComplaintStatus,
    resolution: string | undefined,
    ctx: ClientCtx,
  ) {
    const r = await this.adminRow(id);
    if (!TRANSITIONS[r.status].includes(to))
      throw new ConflictException(`Cannot move a ${r.status} complaint to ${to}`);
    const outcome = FINAL_OUTCOMES.includes(to);
    if (outcome && (!resolution || resolution.trim().length < 10))
      throw new BadRequestException('A resolution text of at least 10 characters is required');
    const now = new Date();
    const data: Prisma.ComplaintUpdateInput = {};
    if (to === 'ACKNOWLEDGED') data.acknowledgedAt = now;
    if (to === 'IN_PROGRESS' && !r.acknowledgedAt) data.acknowledgedAt = now;
    if (outcome) {
      data.resolvedAt = now;
      data.resolution = redact(resolution!.trim()).slice(0, 4000);
      if (now > r.slaDueAt) data.slaBreached = true;
    }
    await this.transition(r, to, { type: 'STAFF', id: actorId }, ctx, {
      eventType: outcome ? 'RESOLVED' : to === 'ACKNOWLEDGED' ? 'ACKNOWLEDGED' : 'STATUS_CHANGED',
      note: outcome ? (data.resolution as string) : undefined,
      data,
      action: 'complaint.status_changed',
      actorUserId: actorId,
    });
  }

  async staffEscalate(id: string, actorId: string, reason: string, ctx: ClientCtx) {
    const r = await this.adminRow(id);
    if (!OPEN_STATUSES.includes(r.status) || r.status === 'ESCALATED')
      throw new ConflictException('Only an open, not yet escalated complaint can be escalated');
    await this.transition(r, 'ESCALATED', { type: 'STAFF', id: actorId }, ctx, {
      eventType: 'ESCALATED',
      note: reason.trim(),
      customerVisible: true,
      data: { escalatedAt: new Date() },
      action: 'complaint.escalated',
      actorUserId: actorId,
    });
  }

  async addNote(
    id: string,
    actorId: string,
    body: string,
    customerVisible: boolean,
    ctx: ClientCtx,
  ) {
    const r = await this.adminRow(id);
    if (r.status === 'CLOSED') throw new ConflictException('Complaint is closed');
    const text = redact(body.trim()).slice(0, MAX_NOTE);
    await this.prisma.$transaction(async (tx) => {
      await tx.complaintEvent.create({
        data: {
          complaintId: r.id,
          type: 'NOTE',
          actorType: 'STAFF',
          actorId,
          customerVisible,
          noteEncrypted: this.pii.encrypt(text),
        },
      });
      await this.audit.record(
        {
          actorId,
          action: customerVisible ? 'complaint.reply' : 'complaint.note',
          entityType: 'complaint',
          entityId: r.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
    if (customerVisible)
      await this.notifyCustomer(r.customerId, r, r.status, {
        title: 'New reply on your complaint',
        body: 'Our team has replied to your complaint.',
      }).catch(() => undefined);
  }

  // ───────────── jobs ─────────────
  /** Flags every open complaint past its due date. Idempotent. */
  async slaScan(): Promise<number> {
    const due = await this.prisma.complaint.findMany({
      where: { status: { in: OPEN_STATUSES }, slaBreached: false, slaDueAt: { lt: new Date() } },
      select: { id: true },
      take: 500,
    });
    for (const c of due) {
      await this.prisma.$transaction(async (tx) => {
        const res = await tx.complaint.updateMany({
          where: { id: c.id, slaBreached: false },
          data: { slaBreached: true },
        });
        if (res.count === 0) return;
        await tx.complaintEvent.create({
          data: {
            complaintId: c.id,
            type: 'SLA_BREACHED',
            actorType: 'SYSTEM',
            customerVisible: false,
          },
        });
        await this.audit.record(
          { action: 'complaint.sla_breached', entityType: 'complaint', entityId: c.id },
          tx,
        );
      });
    }
    return due.length;
  }

  /**
   * Rebuilds complaint_stats_daily for the trailing window from the complaints table: one platform-wide row
   * (partner null) and one per-partner row per day and category. Only counts and sums are written. Idempotent.
   */
  async rollup(days = 400): Promise<number> {
    const since = new Date(Date.now() - days * 86_400_000);
    since.setUTCHours(0, 0, 0, 0);
    type Agg = {
      day: Date;
      partner_id: string | null;
      category: string;
      opened: number;
      resolved: number;
      sla_breached: number;
      minutes: bigint;
      csat_sum: number;
      csat_count: number;
    };
    const rows = await this.prisma.$queryRaw<Agg[]>(Prisma.sql`
      WITH ev AS (
        SELECT (opened_at AT TIME ZONE 'UTC')::date AS day, partner_id, category,
               1 AS opened, 0 AS resolved, 0 AS breached, 0::bigint AS minutes, 0 AS csat_sum, 0 AS csat_count
          FROM complaints WHERE opened_at >= ${since}
        UNION ALL
        SELECT (resolved_at AT TIME ZONE 'UTC')::date, partner_id, category,
               0, 1, CASE WHEN resolved_at > sla_due_at THEN 1 ELSE 0 END,
               (EXTRACT(EPOCH FROM (resolved_at - opened_at)) / 60)::bigint,
               COALESCE(csat, 0), CASE WHEN csat IS NULL THEN 0 ELSE 1 END
          FROM complaints WHERE resolved_at IS NOT NULL AND resolved_at >= ${since}
      ), per AS (
        SELECT day, partner_id, category, SUM(opened)::int AS opened, SUM(resolved)::int AS resolved,
               SUM(breached)::int AS sla_breached, SUM(minutes)::bigint AS minutes,
               SUM(csat_sum)::int AS csat_sum, SUM(csat_count)::int AS csat_count
          FROM ev GROUP BY day, partner_id, category
      )
      SELECT * FROM per WHERE partner_id IS NOT NULL
      UNION ALL
      SELECT day, NULL::uuid, category, SUM(opened)::int, SUM(resolved)::int, SUM(sla_breached)::int,
             SUM(minutes)::bigint, SUM(csat_sum)::int, SUM(csat_count)::int
        FROM per GROUP BY day, category
    `);
    await this.prisma.$transaction(
      async (tx) => {
        await tx.complaintStatDaily.deleteMany({ where: { day: { gte: since } } });
        if (rows.length)
          await tx.complaintStatDaily.createMany({
            data: rows.map((r) => ({
              day: r.day,
              partnerId: r.partner_id,
              category: r.category,
              opened: r.opened,
              resolved: r.resolved,
              slaBreached: r.sla_breached,
              resolutionMinutesSum: r.minutes,
              csatSum: r.csat_sum,
              csatCount: r.csat_count,
            })),
          });
      },
      { timeout: 60_000 },
    );
    return rows.length;
  }

  /** Public, PII-free: platform-wide aggregates from the rollup only. Nothing per customer or per complaint. */
  async transparency(months = 12) {
    const to = new Date();
    const from = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - (months - 1), 1));
    const rows = await this.prisma.complaintStatDaily.findMany({
      where: { partnerId: null, day: { gte: from } },
    });
    const sum = (rs: typeof rows) => {
      const t = { opened: 0, resolved: 0, slaBreached: 0, minutes: 0n, csatSum: 0, csatCount: 0 };
      for (const r of rs) {
        t.opened += r.opened;
        t.resolved += r.resolved;
        t.slaBreached += r.slaBreached;
        t.minutes += r.resolutionMinutesSum;
        t.csatSum += r.csatSum;
        t.csatCount += r.csatCount;
      }
      return {
        opened: t.opened,
        resolved: t.resolved,
        avgResolutionHours: t.resolved
          ? Number((Number(t.minutes) / t.resolved / 60).toFixed(1))
          : null,
        withinSlaPercent: t.resolved
          ? Number((((t.resolved - t.slaBreached) / t.resolved) * 100).toFixed(1))
          : null,
        avgSatisfaction: t.csatCount ? Number((t.csatSum / t.csatCount).toFixed(1)) : null,
        satisfactionResponses: t.csatCount,
      };
    };
    const byCat = new Map<string, typeof rows>();
    const byMonth = new Map<string, typeof rows>();
    for (const r of rows) {
      (byCat.get(r.category) ?? byCat.set(r.category, []).get(r.category)!).push(r);
      const m = r.day.toISOString().slice(0, 7);
      (byMonth.get(m) ?? byMonth.set(m, []).get(m)!).push(r);
    }
    const [open, overdue, meta] = await Promise.all([
      this.prisma.complaint.count({ where: { status: { in: OPEN_STATUSES } } }),
      this.prisma.complaint.count({
        where: { status: { in: OPEN_STATUSES }, slaDueAt: { lt: new Date() } },
      }),
      this.meta(),
    ]);
    const lastRow = await this.prisma.complaintStatDaily.findFirst({
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    });
    return {
      period: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) },
      updatedAt: lastRow?.updatedAt ?? null,
      slaHours: meta.slaHours,
      totals: { ...sum(rows), currentlyOpen: open, currentlyOverdue: overdue },
      byCategory: [...byCat.entries()]
        .map(([category, rs]) => ({
          category,
          label: COMPLAINT_CATEGORY_LABEL[category as ComplaintCategory] ?? category,
          ...sum(rs),
        }))
        .sort((a, b) => b.opened - a.opened),
      byMonth: [...byMonth.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, rs]) => ({ month, ...sum(rs) })),
      grievanceOfficer: meta.grievanceOfficer,
    };
  }
}
