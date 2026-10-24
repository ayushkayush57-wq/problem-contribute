import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { Ctx } from './leads.service';
import { OPEN_STATUSES, PRE_ASSIGNMENT } from './workflow';

export interface RuleConditions {
  categoryKey?: string;
  vertical?: string;
  city?: string;
  source?: string;
  minAmountMinor?: number;
  maxAmountMinor?: number;
}

@Injectable()
export class AssignmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ac: AccessControlService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  matches(
    c: RuleConditions,
    lead: {
      vertical: string;
      city: string | null;
      source: string;
      requestedAmountMinor: bigint | null;
      category: { key: string };
    },
  ): boolean {
    if (c.categoryKey && c.categoryKey !== lead.category.key) return false;
    if (c.vertical && c.vertical !== lead.vertical) return false;
    if (c.source && c.source !== lead.source) return false;
    if (c.city && c.city.toLowerCase() !== (lead.city ?? '').toLowerCase()) return false;
    if (
      c.minAmountMinor !== undefined &&
      (lead.requestedAmountMinor === null || lead.requestedAmountMinor < BigInt(c.minAmountMinor))
    )
      return false;
    if (
      c.maxAmountMinor !== undefined &&
      (lead.requestedAmountMinor === null || lead.requestedAmountMinor > BigInt(c.maxAmountMinor))
    )
      return false;
    return true;
  }

  /** Rule-based team choice, then least-loaded / least-recently-assigned member (round robin under equal load). */
  async autoAssign(
    leadId: string,
  ): Promise<{ assigned: boolean; userId?: string; reason?: string }> {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      include: { category: { select: { key: true } } },
    });
    if (!lead) return { assigned: false, reason: 'not found' };
    if (lead.assignedUserId || !PRE_ASSIGNMENT.includes(lead.status))
      return { assigned: false, reason: 'not assignable' };

    const rules = await this.prisma.routingRule.findMany({
      where: { active: true, team: { active: true } },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
    const rule = rules.find((r) => this.matches(r.conditions as RuleConditions, lead));
    if (!rule) return { assigned: false, reason: 'no matching routing rule' };
    const defaultCap = await this.settings.get<number>('leads.max_open_per_agent');

    return this.prisma.$transaction(async (tx) => {
      // serialise selection per team so two leads cannot both pick the same "least loaded" agent
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${rule.teamId}))`;
      const fresh = await tx.lead.findUnique({
        where: { id: leadId },
        select: { assignedUserId: true, status: true },
      });
      if (!fresh || fresh.assignedUserId) return { assigned: false, reason: 'already assigned' };

      const members = await tx.teamMember.findMany({
        where: { teamId: rule.teamId, active: true },
      });
      const eligible: { userId: string; load: number; last: number; cap: number }[] = [];
      for (const m of members) {
        const user = await tx.user.findFirst({
          where: { id: m.userId, status: 'ACTIVE', type: 'STAFF' },
          select: { id: true },
        });
        if (!user || !(await this.ac.permissionsOf(m.userId)).has('leads:work')) continue;
        const load = await tx.lead.count({
          where: { assignedUserId: m.userId, status: { in: OPEN_STATUSES } },
        });
        const cap = m.maxOpenLeads ?? defaultCap;
        if (load >= cap) continue;
        eligible.push({ userId: m.userId, load, last: m.lastAssignedAt?.getTime() ?? 0, cap });
      }
      if (eligible.length === 0) return { assigned: false, reason: 'no agent with capacity' };
      eligible.sort((x, y) => x.load - y.load || x.last - y.last);
      const pick = eligible[0]!;

      const ok = await tx.lead.updateMany({
        where: { id: leadId, assignedUserId: null },
        data: { assignedUserId: pick.userId, teamId: rule.teamId, assignedAt: new Date() },
      });
      if (ok.count !== 1) return { assigned: false, reason: 'already assigned' };
      await tx.teamMember.update({
        where: { teamId_userId: { teamId: rule.teamId, userId: pick.userId } },
        data: { lastAssignedAt: new Date() },
      });
      await tx.leadAssignment.create({
        data: {
          leadId,
          toUserId: pick.userId,
          teamId: rule.teamId,
          method: eligible.length > 1 ? 'ROUND_ROBIN' : 'RULE',
          reason: `rule: ${rule.name}`,
        },
      });
      if (['NEW', 'CONSENT_VERIFIED', 'QUALIFIED'].includes(fresh.status)) {
        await tx.lead.update({ where: { id: leadId }, data: { status: 'ASSIGNED' } });
        await tx.leadEvent.create({
          data: {
            leadId,
            type: 'STATUS_CHANGE',
            fromStatus: fresh.status,
            toStatus: 'ASSIGNED',
            provenance: 'SYSTEM',
            metadata: { method: 'auto', ruleId: rule.id },
          },
        });
      }
      await this.audit.record(
        {
          actorType: 'SYSTEM',
          action: 'lead.assigned',
          entityType: 'lead',
          entityId: leadId,
          metadata: { to: pick.userId, ruleId: rule.id },
        },
        tx,
      );
      return { assigned: true, userId: pick.userId };
    });
  }

  async manualAssign(
    actorId: string,
    leadId: string,
    toUserId: string,
    reason: string | undefined,
    method: 'MANUAL' | 'BULK',
    ctx: Ctx,
  ) {
    const target = await this.prisma.user.findFirst({
      where: { id: toUserId, type: 'STAFF', status: 'ACTIVE' },
      select: { id: true },
    });
    if (!target) throw new BadRequestException('Target user is not an active staff member');
    if (!(await this.ac.permissionsOf(toUserId)).has('leads:work'))
      throw new BadRequestException('Target user cannot work leads');
    return this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.findUnique({ where: { id: leadId } });
      if (!lead) throw new NotFoundException();
      if (['CLOSED', 'INVALID', 'DUPLICATE'].includes(lead.status))
        throw new ConflictException('Lead is closed');
      if (lead.assignedUserId === toUserId)
        throw new ConflictException('Lead already assigned to this user');
      const upd = await tx.lead.updateMany({
        where: { id: leadId, assignedUserId: lead.assignedUserId },
        data: {
          assignedUserId: toUserId,
          assignedAt: new Date(),
          ...(PRE_ASSIGNMENT.includes(lead.status) ? { status: 'ASSIGNED' as const } : {}),
        },
      });
      if (upd.count !== 1) throw new ConflictException('Lead changed concurrently');
      await tx.leadAssignment.create({
        data: { leadId, fromUserId: lead.assignedUserId, toUserId, actorId, method, reason },
      });
      if (PRE_ASSIGNMENT.includes(lead.status))
        await tx.leadEvent.create({
          data: {
            leadId,
            type: 'STATUS_CHANGE',
            fromStatus: lead.status,
            toStatus: 'ASSIGNED',
            actorId,
            provenance: 'STAFF',
          },
        });
      await this.audit.record(
        {
          actorId,
          action: lead.assignedUserId ? 'lead.reassigned' : 'lead.assigned',
          entityType: 'lead',
          entityId: leadId,
          metadata: { from: lead.assignedUserId, to: toUserId, reason: reason ?? null },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  // ───────────── teams & rules ─────────────
  async createTeam(name: string, actorId: string) {
    try {
      const t = await this.prisma.team.create({ data: { name } });
      await this.audit.record({
        actorId,
        action: 'team.created',
        entityType: 'team',
        entityId: t.id,
      });
      return t;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('Team name already exists');
      throw e;
    }
  }

  async setMember(
    teamId: string,
    userId: string,
    d: { active: boolean; maxOpenLeads?: number },
    actorId: string,
  ) {
    if (!(await this.prisma.team.findUnique({ where: { id: teamId } })))
      throw new NotFoundException();
    const u = await this.prisma.user.findFirst({ where: { id: userId, type: 'STAFF' } });
    if (!u) throw new BadRequestException('Not a staff user');
    const m = await this.prisma.teamMember.upsert({
      where: { teamId_userId: { teamId, userId } },
      update: { active: d.active, ...(d.maxOpenLeads ? { maxOpenLeads: d.maxOpenLeads } : {}) },
      create: { teamId, userId, active: d.active, maxOpenLeads: d.maxOpenLeads ?? 50 },
    });
    await this.audit.record({
      actorId,
      action: 'team.member_set',
      entityType: 'team',
      entityId: teamId,
      metadata: { userId, active: d.active },
    });
    return m;
  }

  async upsertRule(
    d: {
      id?: string;
      name: string;
      priority: number;
      active: boolean;
      conditions: RuleConditions;
      teamId: string;
    },
    actorId: string,
  ) {
    if (!(await this.prisma.team.findUnique({ where: { id: d.teamId } })))
      throw new BadRequestException('Unknown team');
    const data = {
      name: d.name,
      priority: d.priority,
      active: d.active,
      conditions: d.conditions as Prisma.InputJsonValue,
      teamId: d.teamId,
    };
    const r = d.id
      ? await this.prisma.routingRule.update({ where: { id: d.id }, data })
      : await this.prisma.routingRule.create({ data });
    await this.audit.record({
      actorId,
      action: d.id ? 'routing_rule.updated' : 'routing_rule.created',
      entityType: 'routing_rule',
      entityId: r.id,
    });
    return r;
  }

  assertManager(perms: Set<string>): void {
    if (!perms.has('leads:assign')) throw new ForbiddenException();
  }
}
