import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PiiService } from '../../common/crypto/pii.service';
import {
  DuplicateGroupStatus,
  FingerprintKind,
  Prisma,
  RiskReviewStatus,
  RiskSignalKind,
} from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import {
  canonicalEmail,
  coarseIp,
  coarseUserAgent,
  isDisposableEmail,
  namesConflict,
  SCORE_DISPOSABLE_EMAIL,
  SCORE_NAME_MISMATCH,
  SCORE_PAN_REUSE,
  scoreDuplicateDevice,
  scoreDuplicateEmail,
  scoreDuplicatePhone,
  scoreIpVelocity,
  scorePhoneVelocity,
  riskLevel,
} from './fraud.rules';

export interface AssessInput {
  leadId: string;
  phoneHash: string;
  name: string;
  email?: string;
  ip?: string;
  userAgent?: string;
  /** Blind index of a PAN, when one is collected on the path that created the lead (none of today's paths do). */
  panHash?: string;
}

interface Found {
  kind: RiskSignalKind;
  score: number;
  detail: Prisma.InputJsonObject;
}

const MAX_RELATED = 10;
const GROUPED: FingerprintKind[] = ['PHONE', 'EMAIL', 'PAN', 'DEVICE'];

@Injectable()
export class FraudService {
  private readonly log = new Logger(FraudService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Called once per newly created lead. Computes fingerprints, writes review signals above the flag threshold and
   * maintains duplicate groups. It never throws into the caller and never changes the lead or customer.
   */
  async assess(i: AssessInput): Promise<{ score: number; kinds: RiskSignalKind[] }> {
    try {
      return await this.doAssess(i);
    } catch (e) {
      this.log.warn(
        `risk assessment failed for lead ${i.leadId}: ${e instanceof Error ? e.message : e}`,
      );
      return { score: 0, kinds: [] };
    }
  }

  private async doAssess(i: AssessInput) {
    const [windowDays, ipPerHour, flagAt] = await Promise.all([
      this.settings.get<number>('fraud.duplicate_window_days'),
      this.settings.get<number>('fraud.ip_velocity_per_hour'),
      this.settings.get<number>('fraud.flag_threshold'),
    ]);
    const now = Date.now();
    const since = new Date(now - windowDays * 86_400_000);
    const ip = coarseIp(i.ip);
    const ua = coarseUserAgent(i.userAgent);

    const fp: { kind: FingerprintKind; hash: string }[] = [{ kind: 'PHONE', hash: i.phoneHash }];
    const email = i.email?.trim();
    if (email)
      fp.push({ kind: 'EMAIL', hash: this.pii.blindIndex(`email:${canonicalEmail(email)}`) });
    if (i.panHash) fp.push({ kind: 'PAN', hash: i.panHash });
    if (ip) fp.push({ kind: 'IP', hash: this.pii.blindIndex(`ip:${ip}`) });
    if (ip && ua) fp.push({ kind: 'DEVICE', hash: this.pii.blindIndex(`device:${ua}|${ip}`) });
    await this.prisma.leadFingerprint.createMany({
      data: fp.map((f) => ({ leadId: i.leadId, ...f })),
      skipDuplicates: true,
    });

    const others = async (kind: FingerprintKind, sinceDate: Date) => {
      const f = fp.find((x) => x.kind === kind);
      if (!f) return [] as { leadId: string }[];
      return this.prisma.leadFingerprint.findMany({
        where: { kind, hash: f.hash, leadId: { not: i.leadId }, createdAt: { gt: sinceDate } },
        select: { leadId: true },
        distinct: ['leadId'],
        take: 200,
      });
    };
    const ids = (r: { leadId: string }[]) => r.map((x) => x.leadId);
    const rel = (a: string[]) => a.slice(0, MAX_RELATED);

    const [phone, emailM, pan, device, ipHour, phoneDay] = await Promise.all([
      others('PHONE', since),
      others('EMAIL', since),
      others('PAN', since),
      others('DEVICE', new Date(now - 86_400_000)),
      others('IP', new Date(now - 3_600_000)),
      others('PHONE', new Date(now - 86_400_000)),
    ]);

    const found: Found[] = [];
    const add = (kind: RiskSignalKind, score: number, detail: Prisma.InputJsonObject) => {
      if (score > 0) found.push({ kind, score, detail });
    };
    const phoneIds = new Set(ids(phone));

    add('DUPLICATE_PHONE', scoreDuplicatePhone(phone.length), {
      count: phone.length,
      windowDays,
      relatedLeadIds: rel(ids(phone)),
    });
    // E-mail reused with other phone numbers is the interesting case; same phone + same e-mail is just a repeat.
    const emailOther = ids(emailM).filter((id) => !phoneIds.has(id));
    add('DUPLICATE_EMAIL', scoreDuplicateEmail(emailOther.length), {
      count: emailOther.length,
      windowDays,
      relatedLeadIds: rel(emailOther),
    });
    const deviceOther = ids(device).filter((id) => !phoneIds.has(id));
    add('DUPLICATE_DEVICE', scoreDuplicateDevice(deviceOther.length), {
      count: deviceOther.length,
      windowHours: 24,
      relatedLeadIds: rel(deviceOther),
    });
    const ipCount = ipHour.length + 1;
    add('IP_VELOCITY', scoreIpVelocity(ipCount, ipPerHour), {
      count: ipCount,
      threshold: ipPerHour,
      windowMinutes: 60,
    });
    add('PHONE_VELOCITY', scorePhoneVelocity(phoneDay.length + 1), {
      count: phoneDay.length + 1,
      windowHours: 24,
    });
    if (email && isDisposableEmail(email))
      add('DISPOSABLE_EMAIL', SCORE_DISPOSABLE_EMAIL, { listed: true });
    if (phone.length) {
      const prev = await this.prisma.lead.findMany({
        where: { id: { in: ids(phone) } },
        select: { name: true },
        take: 50,
      });
      const conflicting = prev.filter((p) => namesConflict(p.name, i.name)).length;
      if (conflicting)
        add('NAME_MISMATCH', SCORE_NAME_MISMATCH, {
          count: conflicting,
          comparedWith: prev.length,
        });
    }
    const panOther = ids(pan).filter((id) => !phoneIds.has(id));
    if (panOther.length)
      add('OTHER', SCORE_PAN_REUSE, {
        reason: 'PAN_REUSE',
        count: panOther.length,
        relatedLeadIds: rel(panOther),
      });

    const flagged = found.filter((f) => f.score >= flagAt);
    if (flagged.length)
      await this.prisma.leadRiskSignal.createMany({
        data: flagged.map((f) => ({
          leadId: i.leadId,
          kind: f.kind,
          score: f.score,
          detail: f.detail,
        })),
      });

    // Duplicate groups (IP is excluded: a shared network is not a shared identity).
    const matches: Record<string, string[]> = {
      PHONE: ids(phone),
      EMAIL: emailOther.length ? ids(emailM) : [],
      PAN: ids(pan),
      DEVICE: deviceOther.length >= 2 ? deviceOther : [],
    };
    for (const kind of GROUPED) {
      const m = matches[kind] ?? [];
      const f = fp.find((x) => x.kind === kind);
      if (!f || !m.length) continue;
      const g = await this.prisma.duplicateGroup.upsert({
        where: { keyKind_keyHash: { keyKind: kind, keyHash: f.hash } },
        update: {},
        create: { keyKind: kind, keyHash: f.hash },
      });
      await this.prisma.duplicateGroupMember.createMany({
        data: [i.leadId, ...m].map((leadId) => ({ groupId: g.id, leadId })),
        skipDuplicates: true,
      });
      const count = await this.prisma.duplicateGroupMember.count({ where: { groupId: g.id } });
      await this.prisma.duplicateGroup.update({
        where: { id: g.id },
        data: {
          leadCount: count,
          lastSeenAt: new Date(),
          ...(g.status === 'DISMISSED' ? { status: 'OPEN' as const } : {}),
        },
      });
    }

    const score = flagged.reduce((a, f) => Math.max(a, f.score), 0);
    return { score, kinds: flagged.map((f) => f.kind) };
  }

  /** True only when the platform setting opts in AND an unreviewed/confirmed signal reaches the configured score. */
  async shouldHold(leadId: string): Promise<boolean> {
    const cfg = await this.settings.get<{ enabled: boolean; minScore: number }>(
      'fraud.block_partner_sharing',
    );
    if (!cfg.enabled) return false;
    const n = await this.prisma.leadRiskSignal.count({
      where: {
        leadId,
        score: { gte: cfg.minScore },
        reviewStatus: { in: ['NEW', 'CONFIRMED_FRAUD'] },
      },
    });
    return n > 0;
  }

  // ───────────── review API ─────────────
  private leadBrief(l: {
    id: string;
    publicId: string;
    name: string;
    phoneLast4: string;
    status: string;
    source: string;
    createdAt: Date;
    product?: { name: string } | null;
  }) {
    return {
      id: l.id,
      publicId: l.publicId,
      name: l.name,
      phone: this.pii.mask(l.phoneLast4),
      status: l.status,
      source: l.source,
      product: l.product?.name ?? null,
      createdAt: l.createdAt,
    };
  }

  async summary() {
    const [open, high, groups, bySignal] = await Promise.all([
      this.prisma.leadRiskSignal.count({ where: { reviewStatus: 'NEW' } }),
      this.prisma.leadRiskSignal.count({ where: { reviewStatus: 'NEW', score: { gte: 70 } } }),
      this.prisma.duplicateGroup.count({ where: { status: 'OPEN' } }),
      this.prisma.leadRiskSignal.groupBy({
        by: ['reviewStatus'],
        _count: { _all: true },
      }),
    ]);
    const hold = await this.settings.get<{ enabled: boolean; minScore: number }>(
      'fraud.block_partner_sharing',
    );
    return {
      openSignals: open,
      highRiskOpen: high,
      openGroups: groups,
      byReview: Object.fromEntries(bySignal.map((b) => [b.reviewStatus, b._count._all])),
      partnerSharingBlocked: hold.enabled,
      blockMinScore: hold.minScore,
    };
  }

  async listSignals(q: {
    status?: RiskReviewStatus;
    kind?: RiskSignalKind;
    minScore?: number;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.LeadRiskSignalWhereInput = {
      reviewStatus: q.status ?? 'NEW',
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.minScore !== undefined ? { score: { gte: q.minScore } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.leadRiskSignal.findMany({
        where,
        orderBy: [{ score: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { lead: { include: { product: { select: { name: true } } } } },
      }),
      this.prisma.leadRiskSignal.count({ where }),
    ]);
    return {
      items: rows.map((s) => ({
        id: s.id,
        kind: s.kind,
        score: s.score,
        level: riskLevel(s.score),
        detail: s.detail,
        reviewStatus: s.reviewStatus,
        reviewedAt: s.reviewedAt,
        createdAt: s.createdAt,
        lead: this.leadBrief(s.lead),
      })),
      total,
    };
  }

  async leadRisk(leadId: string) {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      include: { product: { select: { name: true } } },
    });
    if (!lead) throw new NotFoundException();
    const [signals, memberships] = await Promise.all([
      this.prisma.leadRiskSignal.findMany({ where: { leadId }, orderBy: { createdAt: 'desc' } }),
      this.prisma.duplicateGroupMember.findMany({
        where: { leadId },
        include: { group: true },
      }),
    ]);
    return {
      lead: this.leadBrief(lead),
      score: signals.reduce((a, s) => Math.max(a, s.score), 0),
      signals: signals.map((s) => ({
        id: s.id,
        kind: s.kind,
        score: s.score,
        level: riskLevel(s.score),
        detail: s.detail,
        reviewStatus: s.reviewStatus,
        createdAt: s.createdAt,
      })),
      groups: memberships.map((m) => ({
        id: m.group.id,
        keyKind: m.group.keyKind,
        status: m.group.status,
        leadCount: m.group.leadCount,
      })),
    };
  }

  async review(
    signalId: string,
    actorId: string,
    decision: 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE',
    note: string | undefined,
    ctx: { ip?: string; requestId?: string },
  ) {
    const s = await this.prisma.leadRiskSignal.findUnique({ where: { id: signalId } });
    if (!s) throw new NotFoundException();
    if (s.reviewStatus !== 'NEW')
      throw new ConflictException('This signal has already been reviewed');
    await this.prisma.$transaction(async (tx) => {
      await tx.leadRiskSignal.update({
        where: { id: s.id },
        data: { reviewStatus: decision, reviewedBy: actorId, reviewedAt: new Date() },
      });
      await this.audit.record(
        {
          actorId,
          action: 'fraud.signal_reviewed',
          entityType: 'lead_risk_signal',
          entityId: s.id,
          // Decisions never reject a customer or lead automatically; humans act on them elsewhere.
          metadata: {
            decision,
            kind: s.kind,
            score: s.score,
            leadId: s.leadId,
            note: note?.slice(0, 300) ?? null,
          },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  async listGroups(q: { status?: DuplicateGroupStatus; page: number; pageSize: number }) {
    const where: Prisma.DuplicateGroupWhereInput = { status: q.status ?? 'OPEN' };
    const [rows, total] = await Promise.all([
      this.prisma.duplicateGroup.findMany({
        where,
        orderBy: [{ lastSeenAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.duplicateGroup.count({ where }),
    ]);
    return {
      items: rows.map((g) => ({
        id: g.id,
        keyKind: g.keyKind,
        status: g.status,
        leadCount: g.leadCount,
        firstSeenAt: g.firstSeenAt,
        lastSeenAt: g.lastSeenAt,
      })),
      total,
    };
  }

  async groupDetail(id: string) {
    const g = await this.prisma.duplicateGroup.findUnique({
      where: { id },
      include: {
        members: {
          include: { lead: { include: { product: { select: { name: true } } } } },
          orderBy: { lead: { createdAt: 'asc' } },
        },
      },
    });
    if (!g) throw new NotFoundException();
    return {
      id: g.id,
      keyKind: g.keyKind,
      status: g.status,
      leadCount: g.leadCount,
      note: g.note,
      reviewedAt: g.reviewedAt,
      members: g.members.map((m) => ({
        ...this.leadBrief(m.lead),
        duplicateOfId: m.lead.duplicateOfId,
      })),
    };
  }

  /**
   * CONFIRMED with a primary lead links the other members to it (`duplicate_of_id`) and nothing more: statuses,
   * assignments and customer accounts are untouched. DISMISSED just closes the group.
   */
  async resolveGroup(
    id: string,
    actorId: string,
    d: { status: 'CONFIRMED' | 'DISMISSED'; primaryLeadId?: string; note?: string },
    ctx: { ip?: string; requestId?: string },
  ) {
    const g = await this.prisma.duplicateGroup.findUnique({
      where: { id },
      include: { members: { select: { leadId: true } } },
    });
    if (!g) throw new NotFoundException();
    if (g.status !== 'OPEN') throw new ConflictException('This group has already been resolved');
    const memberIds = g.members.map((m) => m.leadId);
    if (d.status === 'CONFIRMED' && d.primaryLeadId && !memberIds.includes(d.primaryLeadId))
      throw new ConflictException('The primary lead must be a member of the group');
    await this.prisma.$transaction(async (tx) => {
      await tx.duplicateGroup.update({
        where: { id },
        data: {
          status: d.status,
          reviewedBy: actorId,
          reviewedAt: new Date(),
          note: d.note?.slice(0, 500) ?? null,
        },
      });
      let linked = 0;
      if (d.status === 'CONFIRMED' && d.primaryLeadId) {
        const r = await tx.lead.updateMany({
          where: {
            id: { in: memberIds.filter((m) => m !== d.primaryLeadId) },
            duplicateOfId: null,
          },
          data: { duplicateOfId: d.primaryLeadId },
        });
        linked = r.count;
      }
      await this.audit.record(
        {
          actorId,
          action: d.status === 'CONFIRMED' ? 'fraud.group_confirmed' : 'fraud.group_dismissed',
          entityType: 'duplicate_group',
          entityId: id,
          metadata: {
            keyKind: g.keyKind,
            leadCount: memberIds.length,
            primaryLeadId: d.primaryLeadId ?? null,
            linked,
          },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }
}
