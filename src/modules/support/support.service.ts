import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { publicId } from '../../common/utils/ids';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

const SLA_HOURS = 24;
const MAX_NEW_PER_DAY = 10;
const STATUSES = ['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER', 'RESOLVED', 'CLOSED'] as const;
type Status = (typeof STATUSES)[number];

@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ac: AccessControlService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────── requester side (customer / publisher) ─────────────
  async create(
    user: { id: string; type: string },
    d: { subject: string; category?: string; body: string; relatedRef?: string },
  ) {
    const since = new Date(Date.now() - 86_400_000);
    if (
      (await this.prisma.supportTicket.count({
        where: { requesterUserId: user.id, createdAt: { gt: since } },
      })) >= MAX_NEW_PER_DAY
    )
      throw new HttpException('Daily ticket limit reached', HttpStatus.TOO_MANY_REQUESTS);
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.supportTicket.create({
        data: {
          publicId: publicId('tkt'),
          requesterUserId: user.id,
          requesterType: user.type,
          subject: d.subject,
          category: d.category ?? 'GENERAL',
          relatedRef: d.relatedRef,
          slaDueAt: new Date(Date.now() + SLA_HOURS * 3_600_000),
        },
      });
      await tx.supportMessage.create({
        data: { ticketId: t.id, authorType: 'REQUESTER', authorUserId: user.id, body: d.body },
      });
      await this.audit.record(
        {
          actorId: user.id,
          action: 'support.ticket_created',
          entityType: 'ticket',
          entityId: t.id,
        },
        tx,
      );
      return t;
    });
  }

  private async ownTicket(userId: string, publicIdValue: string) {
    const t = await this.prisma.supportTicket.findFirst({
      where: { publicId: publicIdValue, requesterUserId: userId },
    });
    if (!t) throw new NotFoundException();
    return t;
  }

  async listMine(userId: string) {
    const rows = await this.prisma.supportTicket.findMany({
      where: { requesterUserId: userId },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    return rows.map((t) => ({
      id: t.publicId,
      subject: t.subject,
      category: t.category,
      status: t.status,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    }));
  }

  async getMine(userId: string, publicIdValue: string) {
    const t = await this.ownTicket(userId, publicIdValue);
    const msgs = await this.prisma.supportMessage.findMany({
      where: { ticketId: t.id, internal: false },
      orderBy: { createdAt: 'asc' },
    });
    return {
      id: t.publicId,
      subject: t.subject,
      category: t.category,
      status: t.status,
      createdAt: t.createdAt,
      messages: msgs.map((m) => ({
        from: m.authorType === 'AGENT' ? 'SUPPORT' : 'YOU',
        body: m.body,
        at: m.createdAt,
      })),
    };
  }

  async replyMine(userId: string, publicIdValue: string, body: string) {
    const t = await this.ownTicket(userId, publicIdValue);
    if (t.status === 'CLOSED') throw new ConflictException('This ticket is closed; open a new one');
    await this.prisma.$transaction(async (tx) => {
      await tx.supportMessage.create({
        data: { ticketId: t.id, authorType: 'REQUESTER', authorUserId: userId, body },
      });
      await tx.supportTicket.update({
        where: { id: t.id },
        data: {
          status:
            t.status === 'PENDING_REQUESTER' || t.status === 'RESOLVED'
              ? t.assignedTo
                ? 'IN_PROGRESS'
                : 'OPEN'
              : t.status,
        },
      });
    });
  }

  // ───────────── staff side ─────────────
  async list(q: {
    status?: string;
    assignedTo?: string;
    unassigned?: boolean;
    breached?: boolean;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.SupportTicketWhereInput = {
      status: q.status,
      assignedTo: q.unassigned ? null : q.assignedTo,
      ...(q.breached
        ? {
            slaDueAt: { lt: new Date() },
            firstResponseAt: null,
            status: { in: ['OPEN', 'IN_PROGRESS'] },
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: {
          id: true,
          publicId: true,
          subject: true,
          category: true,
          priority: true,
          status: true,
          requesterType: true,
          assignedTo: true,
          slaDueAt: true,
          firstResponseAt: true,
          createdAt: true,
        },
      }),
      this.prisma.supportTicket.count({ where }),
    ]);
    return { data, meta: { page: q.page, pageSize: q.pageSize, total } };
  }

  async detail(id: string, actorId: string) {
    const t = await this.prisma.supportTicket.findUnique({
      where: { id },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!t) throw new NotFoundException();
    await this.audit.record({
      actorId,
      action: 'support.ticket_viewed',
      entityType: 'ticket',
      entityId: id,
    });
    return t;
  }

  async reply(
    id: string,
    actorId: string,
    d: { body: string; internal: boolean; resolve?: boolean },
  ) {
    const t = await this.prisma.supportTicket.findUnique({ where: { id } });
    if (!t) throw new NotFoundException();
    if (t.status === 'CLOSED') throw new ConflictException('Ticket is closed');
    await this.prisma.$transaction(async (tx) => {
      await tx.supportMessage.create({
        data: {
          ticketId: id,
          authorType: 'AGENT',
          authorUserId: actorId,
          body: d.body,
          internal: d.internal,
        },
      });
      if (!d.internal) {
        await tx.supportTicket.update({
          where: { id },
          data: {
            firstResponseAt: t.firstResponseAt ?? new Date(),
            status: d.resolve ? 'RESOLVED' : 'PENDING_REQUESTER',
            assignedTo: t.assignedTo ?? actorId,
          },
        });
      }
      await this.audit.record(
        {
          actorId,
          action: d.internal ? 'support.internal_note' : 'support.reply',
          entityType: 'ticket',
          entityId: id,
        },
        tx,
      );
    });
    if (!d.internal) {
      // the notification carries the ticket reference only, never the message content
      const u = await this.prisma.user.findUnique({
        where: { id: t.requesterUserId },
        include: { customer: true },
      });
      if (u) {
        const channel = u.email ? 'EMAIL' : 'SMS';
        await this.notifications.notifyUser(
          u.id,
          'support.reply',
          channel,
          { name: u.fullName, reference: t.publicId },
          `support.reply:${id}:${Date.now()}`,
        );
      }
    }
  }

  async assign(id: string, toUserId: string, actorId: string) {
    const perms = await this.ac.permissionsOf(toUserId);
    if (!perms.has('support:reply'))
      throw new BadRequestException('Assignee cannot handle support tickets');
    const r = await this.prisma.supportTicket.updateMany({
      where: { id, status: { not: 'CLOSED' } },
      data: { assignedTo: toUserId, status: 'IN_PROGRESS' },
    });
    if (r.count !== 1) throw new NotFoundException();
    await this.audit.record({
      actorId,
      action: 'support.assigned',
      entityType: 'ticket',
      entityId: id,
      metadata: { to: toUserId },
    });
  }

  async setStatus(id: string, status: Status, actorId: string) {
    if (!STATUSES.includes(status)) throw new BadRequestException();
    const r = await this.prisma.supportTicket.updateMany({
      where: { id },
      data: { status, closedAt: status === 'CLOSED' ? new Date() : null },
    });
    if (r.count !== 1) throw new NotFoundException();
    await this.audit.record({
      actorId,
      action: 'support.status_changed',
      entityType: 'ticket',
      entityId: id,
      metadata: { status },
    });
  }

  forbidSelf(a: string, b: string): void {
    if (a === b) throw new ForbiddenException();
  }
}
