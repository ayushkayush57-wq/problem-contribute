import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConversionHooks, ConversionSnapshot } from '../../common/hooks/hooks.module';
import { CommissionStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AuditService } from '../audit/audit.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { SettingsService } from '../settings/settings.service';
import { compute, RuleLite, selectRule, Tier } from './calc';
import { LedgerService } from './ledger.service';

/** Qualifying events that only trusted sources can create; commissions on them confirm automatically. */
const AUTO_CONFIRM_TRIGGERS = new Set(['APPLICATION', 'PARTNER_CONFIRMED', 'DISBURSED_OR_ISSUED']);
const HOLDABLE: CommissionStatus[] = ['CONFIRMED', 'PAYABLE'];

interface Ctx {
  ip?: string;
  requestId?: string;
}

export interface RuleInput {
  name: string;
  trigger: Prisma.CommissionRuleUncheckedCreateInput['trigger'];
  model: 'FIXED' | 'PERCENT' | 'HYBRID' | 'TIERED';
  categoryId?: string;
  productId?: string;
  campaignId?: string;
  publisherId?: string;
  fixedMinor?: number;
  percentBps?: number;
  tiers?: Tier[];
  maxPerConversionMinor?: number;
  priority?: number;
  effectiveFrom: string;
  effectiveTo?: string;
}

@Injectable()
export class CommissionsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
    private readonly hooks: ConversionHooks,
    private readonly approvals: ApprovalsService,
  ) {}

  onModuleInit(): void {
    this.hooks.onValidated((c) => this.onConversion(c));
    this.hooks.onReversed((c) => this.onReversal(c));
    this.jobs.register(
      'commission.release',
      async () => {
        const due = await this.prisma.commission.findMany({
          where: { status: 'CONFIRMED', holdUntil: { lte: new Date() } },
          select: { id: true },
          take: 500,
        });
        for (const d of due) await this.release(d.id).catch(() => undefined);
      },
      { recurringMs: 60_000 },
    );

    // Commercial changes and money adjustments are maker-checker via the approvals framework.
    this.approvals.register('commission_rule.create', {
      requiredPermission: 'commissions:manage_rules',
      validate: (p) => this.validateRule(p as unknown as RuleInput),
      execute: async (p, tx, ctx) => {
        const i = p as unknown as RuleInput;
        const rule = await tx.commissionRule.create({
          data: this.ruleData(i, ctx.requestedBy, ctx.decidedBy),
        });
        await this.audit.record(
          {
            actorId: ctx.decidedBy,
            action: 'commission_rule.created',
            entityType: 'commission_rule',
            entityId: rule.id,
            metadata: { requestedBy: ctx.requestedBy },
          },
          tx,
        );
      },
    });
    this.approvals.register('commission.adjustment', {
      requiredPermission: 'commissions:adjust',
      validate: (p) => {
        const a = p as { amountMinor?: string; reason?: string; publisherId?: string };
        if (
          !a.publisherId ||
          !a.reason ||
          a.reason.length < 5 ||
          !a.amountMinor ||
          !/^-?\d{1,15}$/.test(a.amountMinor) ||
          BigInt(a.amountMinor) === 0n
        )
          throw new BadRequestException('Invalid adjustment');
      },
      execute: async (p, tx, ctx) => {
        const a = p as unknown as {
          publisherId: string;
          amountMinor: string;
          reason: string;
          bucket: 'PENDING' | 'PAYABLE';
          approvalKey: string;
        };
        await this.ledger.post(tx, [
          {
            publisherId: a.publisherId,
            bucket: a.bucket,
            entryType: 'ADJUSTMENT',
            amountMinor: BigInt(a.amountMinor),
            idempotencyKey: `adj:${a.approvalKey}`,
            reason: a.reason,
            createdBy: ctx.requestedBy,
          },
        ]);
        await this.audit.record(
          {
            actorId: ctx.decidedBy,
            action: 'commission.adjusted',
            entityType: 'publisher',
            entityId: a.publisherId,
            metadata: {
              amountMinor: a.amountMinor,
              bucket: a.bucket,
              reason: a.reason,
              requestedBy: ctx.requestedBy,
            },
          },
          tx,
        );
      },
    });
  }

  // ───────────── rules ─────────────
  private validateRule(i: RuleInput): void {
    if (!i.name || !i.trigger || !i.model || !i.effectiveFrom)
      throw new BadRequestException('name, trigger, model, effectiveFrom required');
    if (['FIXED', 'HYBRID'].includes(i.model) && i.fixedMinor === undefined)
      throw new BadRequestException('fixedMinor required');
    if (['PERCENT', 'HYBRID'].includes(i.model) && i.percentBps === undefined)
      throw new BadRequestException('percentBps required');
    if (i.model === 'TIERED' && (!i.tiers || i.tiers.length === 0))
      throw new BadRequestException('tiers required');
    if (i.effectiveTo && new Date(i.effectiveTo) <= new Date(i.effectiveFrom))
      throw new BadRequestException('effectiveTo must be after effectiveFrom');
  }

  private ruleData(
    i: RuleInput,
    createdBy: string,
    approvedBy?: string,
  ): Prisma.CommissionRuleUncheckedCreateInput {
    return {
      name: i.name,
      trigger: i.trigger,
      model: i.model,
      categoryId: i.categoryId,
      productId: i.productId,
      campaignId: i.campaignId,
      publisherId: i.publisherId,
      fixedMinor: i.fixedMinor !== undefined ? BigInt(i.fixedMinor) : null,
      percentBps: i.percentBps ?? null,
      tiers: (i.tiers ?? []) as unknown as Prisma.InputJsonValue,
      maxPerConversionMinor:
        i.maxPerConversionMinor !== undefined ? BigInt(i.maxPerConversionMinor) : null,
      priority: i.priority ?? 100,
      effectiveFrom: new Date(i.effectiveFrom),
      effectiveTo: i.effectiveTo ? new Date(i.effectiveTo) : null,
      createdBy,
      approvedBy,
    };
  }

  requestRule(i: RuleInput, actorId: string, ctx: Ctx) {
    this.validateRule(i);
    return this.approvals.request({
      type: 'commission_rule.create',
      entityType: 'commission_rule',
      entityId: `${i.trigger}:${i.name}`.slice(0, 200),
      payload: i as unknown as Prisma.InputJsonValue,
      requestedBy: actorId,
      ...ctx,
    });
  }

  /** Ends a rule's validity going forward. History is untouched; past conversions keep the rule they were priced with. */
  async endRule(id: string, at: Date, actorId: string) {
    const r = await this.prisma.commissionRule.findUnique({ where: { id } });
    if (!r) throw new NotFoundException();
    if (at <= r.effectiveFrom) throw new BadRequestException('End must be after the rule starts');
    await this.prisma.$transaction(async (tx) => {
      await tx.commissionRule.update({ where: { id }, data: { effectiveTo: at } });
      await this.audit.record(
        {
          actorId,
          action: 'commission_rule.ended',
          entityType: 'commission_rule',
          entityId: id,
          metadata: { at: at.toISOString() },
        },
        tx,
      );
    });
  }

  requestAdjustment(
    d: { publisherId: string; amountMinor: number; bucket: 'PENDING' | 'PAYABLE'; reason: string },
    actorId: string,
    ctx: Ctx,
  ) {
    const key = `${d.publisherId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    return this.approvals.request({
      type: 'commission.adjustment',
      entityType: 'adjustment',
      entityId: key,
      payload: { ...d, amountMinor: String(d.amountMinor), approvalKey: key },
      requestedBy: actorId,
      ...ctx,
    });
  }

  // ───────────── from conversions ─────────────
  async onConversion(c: ConversionSnapshot): Promise<void> {
    if (!c.isQualifying) return;
    if (await this.prisma.commission.findUnique({ where: { conversionId: c.id } })) return; // idempotent
    const [conv, lead, rules] = await Promise.all([
      this.prisma.conversionEvent.findUniqueOrThrow({ where: { id: c.id } }),
      this.prisma.lead.findUniqueOrThrow({ where: { id: c.leadId } }),
      this.prisma.commissionRule.findMany({ where: { active: true, trigger: c.type as never } }),
    ]);
    if (conv.status !== 'VALID') return;
    const part = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_publisherId: { campaignId: c.campaignId, publisherId: c.publisherId } },
    });

    const monthStart = new Date(
      Date.UTC(c.occurredAt.getUTCFullYear(), c.occurredAt.getUTCMonth(), 1),
    );
    const monthCount =
      (await this.prisma.commission.count({
        where: {
          publisherId: c.publisherId,
          createdAt: { gte: monthStart },
          status: { notIn: ['REJECTED', 'REVERSED'] },
        },
      })) + 1;
    const basis = conv.amountMinor ?? lead.outcomeAmountMinor ?? null;

    let amount = 0n;
    let status: CommissionStatus = 'PENDING';
    let reason: string | null = null;
    let ruleId: string | null = null;
    let calc: Prisma.InputJsonValue = {};
    const terms = (part?.terms ?? {}) as { fixedPerConversionMinor?: number };

    if (typeof terms.fixedPerConversionMinor === 'number' && terms.fixedPerConversionMinor >= 0) {
      amount = BigInt(terms.fixedPerConversionMinor);
      calc = {
        source: 'participant_terms',
        fixedPerConversionMinor: terms.fixedPerConversionMinor,
      };
    } else {
      const rule = selectRule(rules as RuleLite[], {
        type: c.type as never,
        categoryId: lead.categoryId,
        productId: lead.productId,
        campaignId: c.campaignId,
        publisherId: c.publisherId,
        at: c.occurredAt,
      });
      if (!rule) {
        status = 'UNDER_VALIDATION';
        reason = 'NO_RULE';
        calc = { source: 'none' };
      } else {
        ruleId = rule.id;
        const r = compute(rule, { basisMinor: basis, monthCount });
        if (!r.ok) {
          status = 'UNDER_VALIDATION';
          reason = r.reason;
          calc = { source: 'rule', ruleId: rule.id, error: r.reason };
        } else {
          amount = r.amountMinor;
          calc = {
            source: 'rule',
            ruleId: rule.id,
            ruleCreatedAt: rule.createdAt.toISOString(),
            ...r.inputs,
          } as Prisma.InputJsonValue;
        }
      }
    }

    await this.prisma.$transaction(async (tx) => {
      // Budget is reserved atomically; a concurrent burst cannot overspend the campaign.
      if (status === 'PENDING' && amount > 0n) {
        const ok =
          await tx.$executeRaw`UPDATE campaigns SET committed_minor = committed_minor + ${amount} WHERE id = ${c.campaignId}::uuid AND (budget_minor IS NULL OR committed_minor + ${amount} <= budget_minor)`;
        if (ok !== 1) {
          status = 'REJECTED';
          reason = 'BUDGET_EXHAUSTED';
        }
      }
      let commission;
      try {
        commission = await tx.commission.create({
          data: {
            publisherId: c.publisherId,
            campaignId: c.campaignId,
            conversionId: c.id,
            ruleId,
            amountMinor: amount,
            status,
            statusReason: reason,
            calc,
          },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // concurrent duplicate
        throw e;
      }
      await this.audit.record(
        {
          actorType: 'SYSTEM',
          action: 'commission.created',
          entityType: 'commission',
          entityId: commission.id,
          metadata: { status, amountMinor: amount.toString(), reason },
        },
        tx,
      );
      if (status === 'PENDING' && AUTO_CONFIRM_TRIGGERS.has(c.type))
        await this.confirmTx(tx, commission.id, undefined);
    });
  }

  private async confirmTx(
    tx: Prisma.TransactionClient,
    id: string,
    actorId: string | undefined,
  ): Promise<void> {
    const holdDays = await this.settings.get<number>('commissions.hold_days');
    const cm = await tx.commission.findUniqueOrThrow({ where: { id } });
    const claimed = await tx.commission.updateMany({
      where: { id, status: { in: ['PENDING', 'UNDER_VALIDATION'] } },
      data: {
        status: 'CONFIRMED',
        confirmedAt: new Date(),
        holdUntil: new Date(Date.now() + holdDays * 86_400_000),
        statusReason: null,
      },
    });
    if (claimed.count !== 1) throw new ConflictException('Commission is not awaiting confirmation');
    if (cm.status === 'UNDER_VALIDATION' && cm.amountMinor > 0n) {
      const ok =
        await tx.$executeRaw`UPDATE campaigns SET committed_minor = committed_minor + ${cm.amountMinor} WHERE id = ${cm.campaignId}::uuid AND (budget_minor IS NULL OR committed_minor + ${cm.amountMinor} <= budget_minor)`;
      if (ok !== 1) throw new ConflictException('Campaign budget exhausted');
    }
    await this.ledger.post(tx, [
      {
        publisherId: cm.publisherId,
        bucket: 'PENDING',
        entryType: 'CONFIRMATION',
        amountMinor: cm.amountMinor,
        commissionId: id,
        idempotencyKey: `conf:${id}`,
        createdBy: actorId,
      },
    ]);
    await this.audit.record(
      {
        actorId,
        actorType: actorId ? 'USER' : 'SYSTEM',
        action: 'commission.confirmed',
        entityType: 'commission',
        entityId: id,
      },
      tx,
    );
  }

  async confirm(id: string, actorId: string) {
    await this.prisma.$transaction((tx) => this.confirmTx(tx, id, actorId));
    return this.prisma.commission.findUniqueOrThrow({ where: { id } });
  }

  async reject(id: string, reason: string, actorId: string) {
    await this.prisma.$transaction(async (tx) => {
      const cm = await tx.commission.findUniqueOrThrow({ where: { id } });
      const r = await tx.commission.updateMany({
        where: { id, status: { in: ['PENDING', 'UNDER_VALIDATION'] } },
        data: { status: 'REJECTED', statusReason: reason },
      });
      if (r.count !== 1)
        throw new ConflictException(
          'Only unconfirmed commissions can be rejected; reverse confirmed ones',
        );
      if (cm.status === 'PENDING' && cm.amountMinor > 0n)
        await tx.$executeRaw`UPDATE campaigns SET committed_minor = committed_minor - ${cm.amountMinor} WHERE id = ${cm.campaignId}::uuid`;
      await this.audit.record(
        {
          actorId,
          action: 'commission.rejected',
          entityType: 'commission',
          entityId: id,
          metadata: { reason },
        },
        tx,
      );
    });
  }

  /** UNDER_VALIDATION -> recomputed once a missing rule/basis exists. */
  async recalculate(id: string, actorId: string) {
    const cm = await this.prisma.commission.findUnique({ where: { id } });
    if (!cm) throw new NotFoundException();
    if (cm.status !== 'UNDER_VALIDATION')
      throw new ConflictException('Only UNDER_VALIDATION commissions can be recalculated');
    const conv = await this.prisma.conversionEvent.findUniqueOrThrow({
      where: { id: cm.conversionId },
    });
    const lead = await this.prisma.lead.findUniqueOrThrow({ where: { id: conv.leadId } });
    const rules = await this.prisma.commissionRule.findMany({
      where: { active: true, trigger: conv.type },
    });
    const rule = selectRule(rules as RuleLite[], {
      type: conv.type,
      categoryId: lead.categoryId,
      productId: lead.productId,
      campaignId: conv.campaignId,
      publisherId: conv.publisherId,
      at: conv.occurredAt,
    });
    if (!rule) throw new BadRequestException('No rule applies yet');
    const monthStart = new Date(
      Date.UTC(conv.occurredAt.getUTCFullYear(), conv.occurredAt.getUTCMonth(), 1),
    );
    const monthCount =
      (await this.prisma.commission.count({
        where: {
          publisherId: conv.publisherId,
          createdAt: { gte: monthStart },
          status: { notIn: ['REJECTED', 'REVERSED'] },
        },
      })) + 0;
    const r = compute(rule, {
      basisMinor: conv.amountMinor ?? lead.outcomeAmountMinor ?? null,
      monthCount: Math.max(monthCount, 1),
    });
    if (!r.ok) throw new BadRequestException(`Cannot compute: ${r.reason}`);
    await this.prisma.commission.update({
      where: { id },
      data: {
        amountMinor: r.amountMinor,
        ruleId: rule.id,
        calc: {
          source: 'rule',
          ruleId: rule.id,
          recalculatedBy: actorId,
          ...r.inputs,
        } as Prisma.InputJsonValue,
        statusReason: null,
      },
    });
    await this.audit.record({
      actorId,
      action: 'commission.recalculated',
      entityType: 'commission',
      entityId: id,
      metadata: { amountMinor: r.amountMinor.toString() },
    });
    return this.prisma.commission.findUniqueOrThrow({ where: { id } });
  }

  /** CONFIRMED -> PAYABLE once the hold period (cooling-off / partner clawback window) has passed. */
  async release(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.commission.updateMany({
        where: { id, status: 'CONFIRMED', holdUntil: { lte: new Date() } },
        data: { status: 'PAYABLE', payableAt: new Date() },
      });
      if (r.count !== 1) return;
      const cm = await tx.commission.findUniqueOrThrow({ where: { id } });
      const g = crypto.randomUUID();
      await this.ledger.post(tx, [
        {
          publisherId: cm.publisherId,
          bucket: 'PENDING',
          entryType: 'HOLD_RELEASE',
          amountMinor: -cm.amountMinor,
          commissionId: id,
          groupId: g,
          idempotencyKey: `rel:${id}:out`,
        },
        {
          publisherId: cm.publisherId,
          bucket: 'PAYABLE',
          entryType: 'HOLD_RELEASE',
          amountMinor: cm.amountMinor,
          commissionId: id,
          groupId: g,
          idempotencyKey: `rel:${id}:in`,
        },
      ]);
    });
  }

  /** Reversal never edits history: it appends a negative entry in whichever bucket currently holds the money. */
  async onReversal(c: ConversionSnapshot & { reason: string }): Promise<void> {
    const cm = await this.prisma.commission.findUnique({ where: { conversionId: c.id } });
    if (!cm || cm.status === 'REVERSED' || cm.status === 'REJECTED') return;
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.commission.updateMany({
        where: { id: cm.id, status: cm.status },
        data: { status: 'REVERSED', statusReason: c.reason },
      });
      if (claimed.count !== 1)
        throw new ConflictException('Commission changed concurrently; will retry');
      if (
        cm.amountMinor > 0n &&
        ['PENDING', 'CONFIRMED', 'PAYABLE', 'APPROVED_FOR_PAYOUT', 'PROCESSING', 'PAID'].includes(
          cm.status,
        )
      ) {
        await tx.$executeRaw`UPDATE campaigns SET committed_minor = committed_minor - ${cm.amountMinor} WHERE id = ${cm.campaignId}::uuid`;
      }
      // Money only exists in the ledger once confirmed. CONFIRMED sits in PENDING; everything later has moved to PAYABLE
      // (payout reserves/paid amounts are already debited there, so a reversal after that becomes a recoverable negative balance).
      if (cm.status === 'CONFIRMED')
        await this.ledger.post(tx, [
          {
            publisherId: cm.publisherId,
            bucket: 'PENDING',
            entryType: 'REVERSAL',
            amountMinor: -cm.amountMinor,
            commissionId: cm.id,
            idempotencyKey: `rev:${cm.id}`,
            reason: c.reason,
          },
        ]);
      else if (['PAYABLE', 'APPROVED_FOR_PAYOUT', 'PROCESSING', 'PAID'].includes(cm.status)) {
        await this.ledger.post(tx, [
          {
            publisherId: cm.publisherId,
            bucket: 'PAYABLE',
            entryType: 'REVERSAL',
            amountMinor: -cm.amountMinor,
            commissionId: cm.id,
            idempotencyKey: `rev:${cm.id}`,
            reason: c.reason,
          },
        ]);
      }
      await this.audit.record(
        {
          actorType: 'SYSTEM',
          action: 'commission.reversed',
          entityType: 'commission',
          entityId: cm.id,
          metadata: {
            from: cm.status,
            reason: c.reason,
            clawback: ['APPROVED_FOR_PAYOUT', 'PROCESSING', 'PAID'].includes(cm.status),
          },
        },
        tx,
      );
    });
  }

  // ───────────── queries ─────────────
  async list(q: {
    publisherId?: string;
    campaignId?: string;
    status?: CommissionStatus;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.CommissionWhereInput = {
      publisherId: q.publisherId,
      campaignId: q.campaignId,
      status: q.status,
    };
    const [data, total] = await Promise.all([
      this.prisma.commission.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.commission.count({ where }),
    ]);
    return { data, meta: { page: q.page, pageSize: q.pageSize, total } };
  }

  holdable = HOLDABLE;
}
