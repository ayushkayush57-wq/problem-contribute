import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma, RuleStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { diffRules } from './engine/diff';
import { parseRule, ruleJsonSchema } from './engine/rule.schema';
import { canonical } from './eligibility.service';

interface Ctx {
  ip?: string;
  requestId?: string;
}

export const APPROVAL_ACTIVATE = 'eligibility_rule.activate';
export const APPROVAL_RETIRE = 'eligibility_rule.retire';

export const hashRule = (rule: unknown): string =>
  createHash('sha256')
    .update(JSON.stringify(canonical(rule)))
    .digest('hex');

/**
 * Versioned, maker-checker-governed eligibility rules.
 * DRAFT (editable, deletable) -> submit -> approval (different person, rules_approve) -> ACTIVE (frozen by a DB trigger)
 * -> RETIRED (frozen). At most one ACTIVE version per product; activating a new one retires the previous one in the same
 * transaction. Rules are never edited in place: a change is a new version, so every past decision stays replayable.
 */
@Injectable()
export class RulesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
  ) {}

  onModuleInit(): void {
    this.approvals.register(APPROVAL_ACTIVATE, {
      requiredPermission: 'eligibility:rules_approve',
      validate: (p) => {
        const x = (p ?? {}) as { ruleId?: string; ruleHash?: string };
        if (!x.ruleId || !x.ruleHash)
          throw new BadRequestException('Invalid rule activation request');
      },
      execute: async (p, tx, ctx) => {
        const { ruleId, ruleHash } = p as { ruleId: string; ruleHash: string };
        const r = await tx.productEligibilityRule.findUnique({ where: { id: ruleId } });
        if (!r || r.status !== 'DRAFT')
          throw new ConflictException('Rule version is no longer a draft');
        if (r.createdBy === ctx.decidedBy)
          throw new ForbiddenException('You cannot activate a rule version you created');
        if (hashRule(r.rule) !== ruleHash)
          throw new ConflictException('The draft changed after it was submitted; submit it again');
        const parsed = parseRule(r.rule);
        if (!parsed.ok) throw new BadRequestException(parsed.errors);
        await tx.productEligibilityRule.updateMany({
          where: { productId: r.productId, status: 'ACTIVE' },
          data: { status: 'RETIRED' },
        });
        await tx.productEligibilityRule.update({
          where: { id: r.id },
          data: {
            status: 'ACTIVE',
            approvedBy: ctx.decidedBy,
            approvedAt: new Date(),
            effectiveFrom: new Date(),
          },
        });
        await this.audit.record(
          {
            actorId: ctx.decidedBy,
            action: 'eligibility_rule.activated',
            entityType: 'eligibility_rule',
            entityId: r.id,
            metadata: { productId: r.productId, version: r.version, requestedBy: ctx.requestedBy },
          },
          tx,
        );
      },
    });
    this.approvals.register(APPROVAL_RETIRE, {
      requiredPermission: 'eligibility:rules_approve',
      validate: (p) => {
        if (!(p as { ruleId?: string } | null)?.ruleId)
          throw new BadRequestException('Invalid request');
      },
      execute: async (p, tx, ctx) => {
        const { ruleId } = p as { ruleId: string };
        const res = await tx.productEligibilityRule.updateMany({
          where: { id: ruleId, status: 'ACTIVE' },
          data: { status: 'RETIRED' },
        });
        if (res.count !== 1) throw new ConflictException('Rule version is not active');
        await this.audit.record(
          {
            actorId: ctx.decidedBy,
            action: 'eligibility_rule.retired',
            entityType: 'eligibility_rule',
            entityId: ruleId,
            metadata: { requestedBy: ctx.requestedBy },
          },
          tx,
        );
      },
    });
  }

  schema() {
    return ruleJsonSchema();
  }

  private validRule(raw: unknown) {
    const p = parseRule(raw);
    if (!p.ok) throw new BadRequestException(p.errors);
    return p.rule;
  }

  private view(
    r: Prisma.ProductEligibilityRuleGetPayload<{
      include: {
        product: {
          select: { id: true; name: true; slug: true; category: { select: { key: true } } };
        };
      };
    }>,
    pending: Map<string, { id: string; type: string }>,
  ) {
    return {
      id: r.id,
      productId: r.productId,
      product: {
        id: r.product.id,
        name: r.product.name,
        slug: r.product.slug,
        category: r.product.category.key,
      },
      version: r.version,
      status: r.status,
      note: r.note,
      rule: r.rule,
      createdBy: r.createdBy,
      approvedBy: r.approvedBy,
      approvedAt: r.approvedAt,
      effectiveFrom: r.effectiveFrom,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      pendingApproval: pending.get(r.id) ?? null,
    };
  }

  private async pendingFor(ids: string[]) {
    const rows = await this.prisma.approvalRequest.findMany({
      where: {
        type: { in: [APPROVAL_ACTIVATE, APPROVAL_RETIRE] },
        status: 'PENDING',
        entityId: { in: ids },
      },
      select: { id: true, type: true, entityId: true },
    });
    return new Map(rows.map((x) => [x.entityId, { id: x.id, type: x.type }]));
  }

  async list(q: { productId?: string; status?: RuleStatus; page?: number; pageSize?: number }) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where: Prisma.ProductEligibilityRuleWhereInput = {
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.productEligibilityRule.findMany({
        where,
        include: {
          product: {
            select: { id: true, name: true, slug: true, category: { select: { key: true } } },
          },
        },
        orderBy: [{ updatedAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.productEligibilityRule.count({ where }),
    ]);
    const pending = await this.pendingFor(rows.map((r) => r.id));
    return { data: rows.map((r) => this.view(r, pending)), meta: { page, pageSize, total } };
  }

  async get(id: string) {
    const r = await this.prisma.productEligibilityRule.findUnique({
      where: { id },
      include: {
        product: {
          select: { id: true, name: true, slug: true, category: { select: { key: true } } },
        },
      },
    });
    if (!r) throw new NotFoundException();
    return this.view(r, await this.pendingFor([r.id]));
  }

  async create(
    productId: string,
    rawRule: unknown,
    note: string | undefined,
    actorId: string,
    ctx: Ctx,
    cloneFromId?: string,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Product not found');
    let source = rawRule;
    if (cloneFromId) {
      const from = await this.prisma.productEligibilityRule.findFirst({
        where: { id: cloneFromId, productId },
      });
      if (!from) throw new NotFoundException('Version to copy not found');
      source = rawRule ?? from.rule;
    }
    const rule = this.validRule(source ?? { schemaVersion: 1 });
    const created = await this.prisma.$transaction(async (tx) => {
      // serialise version numbering per product
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'elig-rule:' + productId}))`;
      const last = await tx.productEligibilityRule.findFirst({
        where: { productId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const drafts = await tx.productEligibilityRule.count({
        where: { productId, status: 'DRAFT' },
      });
      if (drafts >= 5)
        throw new ConflictException(
          'Too many open drafts for this product; delete or submit one first',
        );
      const r = await tx.productEligibilityRule.create({
        data: {
          productId,
          version: (last?.version ?? 0) + 1,
          status: 'DRAFT',
          rule: rule as Prisma.InputJsonValue,
          note,
          createdBy: actorId,
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'eligibility_rule.drafted',
          entityType: 'eligibility_rule',
          entityId: r.id,
          metadata: { productId, version: r.version },
          ...ctx,
        },
        tx,
      );
      return r;
    });
    return this.get(created.id);
  }

  private async draftOrThrow(id: string) {
    const r = await this.prisma.productEligibilityRule.findUnique({ where: { id } });
    if (!r) throw new NotFoundException();
    if (r.status !== 'DRAFT')
      throw new ConflictException(
        'Only draft versions can be changed; create a new version instead',
      );
    if ((await this.pendingFor([id])).has(id))
      throw new ConflictException(
        'This draft is awaiting approval; cancel the approval request to edit it',
      );
    return r;
  }

  async update(id: string, rawRule: unknown, note: string | undefined, actorId: string, ctx: Ctx) {
    const existing = await this.draftOrThrow(id);
    const rule = this.validRule(rawRule);
    await this.prisma.$transaction(async (tx) => {
      await tx.productEligibilityRule.update({
        where: { id },
        data: { rule: rule as Prisma.InputJsonValue, ...(note !== undefined ? { note } : {}) },
      });
      await this.audit.record(
        {
          actorId,
          action: 'eligibility_rule.edited',
          entityType: 'eligibility_rule',
          entityId: id,
          metadata: { productId: existing.productId, version: existing.version },
          ...ctx,
        },
        tx,
      );
    });
    return this.get(id);
  }

  async remove(id: string, actorId: string, ctx: Ctx) {
    const existing = await this.draftOrThrow(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.productEligibilityRule.delete({ where: { id } });
      await this.audit.record(
        {
          actorId,
          action: 'eligibility_rule.draft_deleted',
          entityType: 'eligibility_rule',
          entityId: id,
          metadata: { productId: existing.productId, version: existing.version },
          ...ctx,
        },
        tx,
      );
    });
  }

  /** Opens the activation approval. The checker must be a different person who holds rules_approve. */
  async submit(id: string, actorId: string, ctx: Ctx) {
    const r = await this.draftOrThrow(id);
    this.validRule(r.rule);
    const a = await this.approvals.request({
      type: APPROVAL_ACTIVATE,
      entityType: 'eligibility_rule',
      entityId: id,
      payload: {
        ruleId: id,
        ruleHash: hashRule(r.rule),
        productId: r.productId,
        version: r.version,
      },
      requestedBy: actorId,
      ...ctx,
    });
    return { approvalId: a.id };
  }

  async requestRetire(id: string, actorId: string, ctx: Ctx) {
    const r = await this.prisma.productEligibilityRule.findUnique({ where: { id } });
    if (!r) throw new NotFoundException();
    if (r.status !== 'ACTIVE')
      throw new ConflictException('Only the active version can be retired');
    const a = await this.approvals.request({
      type: APPROVAL_RETIRE,
      entityType: 'eligibility_rule',
      entityId: id,
      payload: { ruleId: id, productId: r.productId, version: r.version },
      requestedBy: actorId,
      ...ctx,
    });
    return { approvalId: a.id };
  }

  async diff(id: string, againstId: string) {
    const [a, b] = await Promise.all([
      this.prisma.productEligibilityRule.findUnique({ where: { id: againstId } }),
      this.prisma.productEligibilityRule.findUnique({ where: { id } }),
    ]);
    if (!a || !b) throw new NotFoundException();
    return {
      from: { id: a.id, version: a.version, status: a.status },
      to: { id: b.id, version: b.version, status: b.status },
      changes: diffRules(a.rule, b.rule),
    };
  }
}
