import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ClientCtx } from '../../common/decorators/auth.decorators';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { CallbackStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';
import { ConsentService } from '../consent/consent.service';
import { istClock } from '../notifications/comms-policy.service';
import { SettingsService } from '../settings/settings.service';

export const CALLBACK_CONSENT_PURPOSE = 'CALLBACK_CONTACT';
const CALLBACK_CONSENT_TEXT =
  'I ask Fincaploan to call me on this number about my enquiry. This is a service call I requested; I understand it will not be used for marketing unless I separately agree.';
export const CALLBACK_NDNC_NOTE =
  'You asked us to call you, so this is a service call that is not blocked by NDNC/DND registration. We will not use this request for marketing.';
export const CALLBACK_LANGUAGES = [
  'en',
  'hi',
  'ta',
  'te',
  'kn',
  'ml',
  'mr',
  'gu',
  'bn',
  'pa',
  'or',
];
export const CALLBACK_TOPICS = [
  'LOAN_ENQUIRY',
  'INSURANCE_ENQUIRY',
  'APPLICATION_HELP',
  'ELIGIBILITY_HELP',
  'OTHER',
];
export const OPEN: CallbackStatus[] = ['QUEUED', 'SCHEDULED', 'ATTEMPTED'];
const MAX_PER_PHONE_PER_DAY = 3;
const MIN_WINDOW_MIN = 15;
const MAX_WINDOW_MIN = 240;

export interface CreateCallback {
  phone: string;
  language?: string;
  windowStart?: Date;
  windowEnd?: Date;
  topic: string;
  productSlug?: string;
  note?: string;
}
interface AllowedHours {
  startHour: number;
  endHour: number;
  maxDaysAhead: number;
}

@Injectable()
export class CallbacksService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly consent: ConsentService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly ac: AccessControlService,
  ) {}

  onModuleInit(): void {
    this.jobs.register('callbacks.expire_stale', () => this.expireStale().then(() => undefined), {
      recurringMs: 15 * 60_000,
    });
    void this.jobs
      .enqueue('callbacks.expire_stale', {}, { dedupeKey: 'recurring' })
      .catch(() => undefined);
  }

  /** Validates the window against allowed hours (IST) and bounds. Returns normalised dates or nulls (ASAP). */
  async validateWindow(start?: Date, end?: Date, now = new Date()) {
    if (!start && !end) return { start: null, end: null };
    if (!start || !end)
      throw new BadRequestException('Provide both windowStart and windowEnd, or neither');
    const hours = await this.settings.get<AllowedHours>('callbacks.allowed_hours');
    const mins = (end.getTime() - start.getTime()) / 60_000;
    if (mins < MIN_WINDOW_MIN || mins > MAX_WINDOW_MIN)
      throw new BadRequestException(
        `Window must be between ${MIN_WINDOW_MIN} and ${MAX_WINDOW_MIN} minutes`,
      );
    if (start.getTime() < now.getTime() - 5 * 60_000)
      throw new BadRequestException('Window must be in the future');
    if (start.getTime() > now.getTime() + hours.maxDaysAhead * 86_400_000)
      throw new BadRequestException(`Window must be within ${hours.maxDaysAhead} days`);
    const s = istClock(start);
    const e = istClock(end);
    const sameDay =
      Math.floor((start.getTime() + 330 * 60_000) / 86_400_000) ===
      Math.floor((end.getTime() + 330 * 60_000) / 86_400_000);
    if (!sameDay || s.minuteOfDay < hours.startHour * 60 || e.minuteOfDay > hours.endHour * 60)
      throw new BadRequestException(
        `Callbacks are available between ${String(hours.startHour).padStart(2, '0')}:00 and ${String(hours.endHour).padStart(2, '0')}:00 IST`,
      );
    return { start, end };
  }

  private async ensureConsentText(): Promise<void> {
    if (!(await this.consent.currentVersion(CALLBACK_CONSENT_PURPOSE)))
      await this.consent
        .publishVersion(CALLBACK_CONSENT_PURPOSE, CALLBACK_CONSENT_TEXT, new Date())
        .catch(() => undefined); // lost a race with another instance: the version now exists
  }

  async create(input: CreateCallback, customerId: string | null, ctx: ClientCtx) {
    if (input.language && !CALLBACK_LANGUAGES.includes(input.language))
      throw new BadRequestException('Unsupported language');
    if (!CALLBACK_TOPICS.includes(input.topic)) throw new BadRequestException('Unknown topic');
    const phone = this.pii.phone(input.phone);
    const win = await this.validateWindow(input.windowStart, input.windowEnd);
    const since = new Date(Date.now() - 86_400_000);
    const recent = await this.prisma.callbackRequest.count({
      where: { phoneHash: phone.hash, createdAt: { gt: since } },
    });
    if (recent >= MAX_PER_PHONE_PER_DAY)
      throw new HttpException(
        'Too many callback requests for this number today',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const dup = await this.prisma.callbackRequest.findFirst({
      where: { phoneHash: phone.hash, topic: input.topic, status: { in: OPEN } },
    });
    if (dup) return this.publicView(dup);
    let productNote: string | undefined;
    if (input.productSlug) {
      const p = await this.prisma.product.findFirst({
        where: { slug: input.productSlug, status: 'PUBLISHED' },
        select: { slug: true },
      });
      if (p) productNote = `product:${p.slug}`;
    }
    await this.ensureConsentText();
    const rec = await this.consent.record(
      'CONTACT_HASH',
      phone.hash,
      CALLBACK_CONSENT_PURPOSE,
      true,
      'WEB',
      ctx,
    );
    const row = await this.prisma.callbackRequest.create({
      data: {
        publicId: publicId('cbk'),
        customerId,
        phoneEncrypted: phone.encrypted,
        phoneHash: phone.hash,
        phoneLast4: phone.last4,
        preferredLanguage: input.language,
        windowStart: win.start,
        windowEnd: win.end,
        topic: input.topic,
        consentRecordId: rec.id,
        notes:
          [productNote, input.note ? `customer: ${input.note.slice(0, 300)}` : null]
            .filter(Boolean)
            .join('\n') || null,
      },
    });
    return this.publicView(row);
  }

  publicView(r: {
    publicId: string;
    status: CallbackStatus;
    windowStart: Date | null;
    windowEnd: Date | null;
    topic: string | null;
    preferredLanguage: string | null;
    phoneLast4: string;
    createdAt: Date;
  }) {
    return {
      id: r.publicId,
      status: r.status,
      topic: r.topic,
      language: r.preferredLanguage,
      phone: this.pii.mask(r.phoneLast4),
      windowStart: r.windowStart,
      windowEnd: r.windowEnd,
      createdAt: r.createdAt,
      note: CALLBACK_NDNC_NOTE,
    };
  }

  async listMine(customerId: string) {
    const rows = await this.prisma.callbackRequest.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => this.publicView(r));
  }

  async cancelMine(customerId: string, id: string, ctx: ClientCtx, actorId: string) {
    const r = await this.prisma.callbackRequest.findFirst({ where: { publicId: id, customerId } });
    if (!r) throw new NotFoundException();
    if (!OPEN.includes(r.status)) throw new ConflictException('This callback is already closed');
    await this.prisma.$transaction(async (tx) => {
      await tx.callbackRequest.update({ where: { id: r.id }, data: { status: 'CANCELLED' } });
      await this.audit.record(
        {
          actorId,
          action: 'callback.cancelled_by_customer',
          entityType: 'callback_request',
          entityId: r.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  // ───────────── staff ─────────────
  async slaDue(r: { windowEnd: Date | null; createdAt: Date }): Promise<Date> {
    if (r.windowEnd) return r.windowEnd;
    const mins = await this.settings.get<number>('callbacks.sla_minutes');
    return new Date(r.createdAt.getTime() + mins * 60_000);
  }

  slaState(
    due: Date,
    status: CallbackStatus,
    now = new Date(),
  ): 'CLOSED' | 'BREACHED' | 'DUE_SOON' | 'ON_TRACK' {
    if (!OPEN.includes(status)) return 'CLOSED';
    const left = due.getTime() - now.getTime();
    return left < 0 ? 'BREACHED' : left < 30 * 60_000 ? 'DUE_SOON' : 'ON_TRACK';
  }

  async staffList(
    actorId: string,
    q: {
      status?: CallbackStatus | 'OPEN';
      assigned?: 'me' | 'unassigned' | 'any';
      page: number;
      pageSize: number;
    },
  ) {
    const where: Prisma.CallbackRequestWhereInput = {
      status: !q.status || q.status === 'OPEN' ? { in: OPEN } : q.status,
      ...(q.assigned === 'me' ? { assignedUserId: actorId } : {}),
      ...(q.assigned === 'unassigned' ? { assignedUserId: null } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.callbackRequest.findMany({
        where,
        orderBy: [{ windowEnd: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.callbackRequest.count({ where }),
    ]);
    const assignees = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.assignedUserId).filter((x): x is string => !!x) } },
      select: { id: true, fullName: true },
    });
    const name = new Map(assignees.map((a) => [a.id, a.fullName]));
    const items = await Promise.all(
      rows.map((r) => this.staffView(r, name.get(r.assignedUserId ?? '') ?? null)),
    );
    return { items, total };
  }

  private async staffView(
    r: Prisma.CallbackRequestGetPayload<object>,
    assigneeName: string | null,
  ) {
    const due = await this.slaDue(r);
    return {
      id: r.publicId,
      status: r.status,
      topic: r.topic,
      language: r.preferredLanguage,
      phone: this.pii.mask(r.phoneLast4),
      windowStart: r.windowStart,
      windowEnd: r.windowEnd,
      attempts: r.attempts,
      assignedUserId: r.assignedUserId,
      assignedTo: assigneeName,
      notes: r.notes,
      isCustomer: !!r.customerId,
      slaDueAt: due,
      slaState: this.slaState(due, r.status),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  private async load(id: string) {
    const r = await this.prisma.callbackRequest.findUnique({ where: { publicId: id } });
    if (!r) throw new NotFoundException();
    return r;
  }

  async staffDetail(id: string) {
    const r = await this.load(id);
    const attempts = await this.prisma.auditLog.findMany({
      where: {
        entityType: 'callback_request',
        entityId: r.id,
        action: { startsWith: 'callback.' },
      },
      orderBy: { id: 'asc' },
      select: { action: true, metadata: true, createdAt: true, actorId: true },
    });
    return {
      ...(await this.staffView(r, null)),
      history: attempts.map((a) => ({
        action: a.action,
        at: a.createdAt,
        actorId: a.actorId,
        detail: a.metadata,
      })),
    };
  }

  async revealPhone(id: string, actorId: string, ctx: ClientCtx) {
    const r = await this.load(id);
    await this.audit.record({
      actorId,
      action: 'callback.phone_revealed',
      entityType: 'callback_request',
      entityId: r.id,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return { phone: this.pii.decrypt(r.phoneEncrypted) };
  }

  async assign(id: string, actorId: string, assigneeId: string | undefined, ctx: ClientCtx) {
    const r = await this.load(id);
    if (!OPEN.includes(r.status)) throw new ConflictException('Callback is closed');
    const target = assigneeId ?? actorId;
    if (target !== actorId) {
      const perms = await this.ac.permissionsOf(target);
      if (!perms.has('callbacks:work'))
        throw new BadRequestException('Assignee cannot work callbacks');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.callbackRequest.update({
        where: { id: r.id },
        data: {
          assignedUserId: target,
          status: r.status === 'QUEUED' && r.windowStart ? 'SCHEDULED' : r.status,
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'callback.assigned',
          entityType: 'callback_request',
          entityId: r.id,
          metadata: { assignee: target },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  async logAttempt(
    id: string,
    actorId: string,
    outcome: string,
    note: string | undefined,
    ctx: ClientCtx,
  ) {
    const r = await this.load(id);
    if (!OPEN.includes(r.status)) throw new ConflictException('Callback is closed');
    await this.prisma.$transaction(async (tx) => {
      await tx.callbackRequest.update({
        where: { id: r.id },
        data: {
          attempts: { increment: 1 },
          status: 'ATTEMPTED',
          assignedUserId: r.assignedUserId ?? actorId,
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'callback.attempt',
          entityType: 'callback_request',
          entityId: r.id,
          metadata: { n: r.attempts + 1, outcome, note: note?.slice(0, 300) ?? null },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  async disposition(
    id: string,
    actorId: string,
    d: {
      disposition: 'DONE' | 'CANCELLED' | 'RESCHEDULE';
      note?: string;
      windowStart?: Date;
      windowEnd?: Date;
    },
    ctx: ClientCtx,
  ) {
    const r = await this.load(id);
    if (!OPEN.includes(r.status)) throw new ConflictException('Callback is closed');
    let data: Prisma.CallbackRequestUpdateInput;
    if (d.disposition === 'RESCHEDULE') {
      const w = await this.validateWindow(d.windowStart, d.windowEnd);
      if (!w.start) throw new BadRequestException('A new window is required to reschedule');
      data = { status: 'SCHEDULED', windowStart: w.start, windowEnd: w.end };
    } else {
      data = { status: d.disposition };
    }
    if (d.note) data.notes = [r.notes, `staff: ${d.note.slice(0, 300)}`].filter(Boolean).join('\n');
    await this.prisma.$transaction(async (tx) => {
      await tx.callbackRequest.update({ where: { id: r.id }, data });
      await this.audit.record(
        {
          actorId,
          action: `callback.${d.disposition.toLowerCase()}`,
          entityType: 'callback_request',
          entityId: r.id,
          metadata: { note: d.note?.slice(0, 300) ?? null },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  /** Marks callbacks nobody reached in time as cancelled so the queue reflects reality. */
  async expireStale(now = new Date()): Promise<number> {
    const stale = await this.prisma.callbackRequest.findMany({
      where: {
        status: { in: OPEN },
        OR: [
          { windowEnd: { lt: new Date(now.getTime() - 24 * 3_600_000) } },
          { windowEnd: null, createdAt: { lt: new Date(now.getTime() - 72 * 3_600_000) } },
        ],
      },
      select: { id: true, notes: true },
      take: 200,
    });
    for (const s of stale) {
      await this.prisma.$transaction(async (tx) => {
        await tx.callbackRequest.update({
          where: { id: s.id },
          data: {
            status: 'CANCELLED',
            notes: [s.notes, 'system: expired without contact'].filter(Boolean).join('\n'),
          },
        });
        await this.audit.record(
          { action: 'callback.expired', entityType: 'callback_request', entityId: s.id },
          tx,
        );
      });
    }
    return stale.length;
  }
}
