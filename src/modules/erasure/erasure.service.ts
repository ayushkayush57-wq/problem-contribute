import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { PiiService } from '../../common/crypto/pii.service';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { STORAGE_PORT, StoragePort } from '../../integrations/ports';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { CreditService } from '../credit/credit.service';
import { SettingsService } from '../settings/settings.service';
import {
  ERASURE_STEPS,
  StepContext,
  StepOutcome,
  TERMINAL_APPLICATION_STATUSES,
} from './erasure.steps';

export const ERASURE_APPROVAL = 'erasure.execute';

export interface StepRecord {
  step: string;
  status: string;
  counts?: Record<string, number>;
  reason?: string;
  at: string;
  error?: string;
  certificateId?: string;
  digest?: string;
}

class DryRollback extends Error {
  constructor(readonly outcome: StepOutcome) {
    super('dry-run rollback');
  }
}

const TX = { maxWait: 10_000, timeout: 60_000 };
const asSteps = (v: Prisma.JsonValue): StepRecord[] =>
  Array.isArray(v) ? (v as unknown as StepRecord[]) : [];
const toJson = (v: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

@Injectable()
export class ErasureService implements OnModuleInit {
  private readonly log = new Logger('Erasure');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly settings: SettingsService,
    private readonly pii: PiiService,
    private readonly credit: CreditService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  onModuleInit(): void {
    // Two-person rule: a different admin holding erasure:run (and approvals:decide, with step-up on the route) approves.
    this.approvals.register(ERASURE_APPROVAL, {
      requiredPermission: 'erasure:run',
      validate: (p) => {
        const runId = (p as { runId?: string } | null)?.runId;
        if (!runId || !/^[0-9a-f-]{36}$/i.test(runId))
          throw new BadRequestException('Invalid erasure approval');
      },
      execute: async (p, tx, ctx) => {
        const runId = (p as unknown as { runId: string }).runId;
        const run = await tx.erasureRun.findUnique({ where: { id: runId } });
        if (
          !run ||
          run.dryRun ||
          !['PLANNED', 'PARTIAL', 'FAILED', 'BLOCKED_LEGAL_HOLD'].includes(run.status)
        )
          throw new BadRequestException('This erasure run can no longer be approved');
        await tx.erasureRun.update({
          where: { id: runId },
          data: {
            steps: toJson([
              ...asSteps(run.steps).filter((s) => s.step !== 'approval'),
              { step: 'approval', status: 'APPROVED', at: new Date().toISOString() },
            ]),
          },
        });
        await this.audit.record(
          {
            actorId: ctx.decidedBy,
            action: 'erasure.approved',
            entityType: 'erasure_run',
            entityId: runId,
            metadata: { requestedBy: ctx.requestedBy },
          },
          tx,
        );
      },
    });
  }

  // ───────── planning ─────────

  async create(privacyRequestId: string, dryRun: boolean, actorId: string, requestId?: string) {
    const req = await this.prisma.privacyRequest.findUnique({ where: { id: privacyRequestId } });
    if (!req) throw new NotFoundException();
    if (req.type !== 'DELETION')
      throw new BadRequestException('Erasure runs belong to DELETION requests');
    if (req.status !== 'OPEN' && req.status !== 'IN_PROGRESS')
      throw new ConflictException('Request already closed');
    if (!dryRun) {
      const live = await this.prisma.erasureRun.count({
        where: {
          privacyRequestId,
          dryRun: false,
          status: { in: ['PLANNED', 'RUNNING', 'PARTIAL', 'FAILED', 'BLOCKED_LEGAL_HOLD'] },
        },
      });
      if (live > 0) throw new ConflictException('An erasure run for this request is already open');
    }
    const run = await this.prisma.erasureRun.create({
      data: {
        privacyRequestId,
        customerId: req.customerId,
        dryRun,
        status: dryRun ? 'RUNNING' : 'PLANNED',
        startedBy: actorId,
        startedAt: new Date(),
        steps: toJson([{ step: 'plan', status: 'PLANNED', at: new Date().toISOString() }]),
      },
    });
    if (req.status === 'OPEN')
      await this.prisma.privacyRequest.updateMany({
        where: { id: privacyRequestId, status: 'OPEN' },
        data: { status: 'IN_PROGRESS', handledBy: actorId },
      });
    await this.audit.record({
      actorId,
      action: dryRun ? 'erasure.dry_run_started' : 'erasure.planned',
      entityType: 'erasure_run',
      entityId: run.id,
      metadata: { privacyRequestId },
      requestId,
    });
    if (!dryRun) return this.view(run);
    const blockers = await this.blockers(req.customerId);
    const steps = [
      ...asSteps(run.steps),
      ...(blockers.length
        ? [
            {
              step: 'precheck',
              status: 'BLOCKED',
              reason: blockers.join('; '),
              at: new Date().toISOString(),
            },
          ]
        : []),
    ];
    const ctx = await this.context(req.customerId);
    for (const s of ERASURE_STEPS) steps.push(await this.runStep(s.key, ctx, true));
    const done = await this.prisma.erasureRun.update({
      where: { id: run.id },
      data: { status: 'COMPLETED', completedAt: new Date(), steps: toJson(steps) },
    });
    return this.view(done);
  }

  /** Anything that must stop a real erasure: a legal hold, or an application still moving. */
  async blockers(customerId: string): Promise<string[]> {
    const out: string[] = [];
    if (await this.settings.get<boolean>('retention.legal_hold'))
      out.push('legal hold is active (retention.legal_hold)');
    const live = await this.prisma.application.count({
      where: { customerId, status: { notIn: TERMINAL_APPLICATION_STATUSES as never[] } },
    });
    if (live > 0) out.push(`${live} application(s) still in progress`);
    return out;
  }

  async requestApproval(runId: string, actorId: string, requestId?: string) {
    const run = await this.prisma.erasureRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException();
    if (run.dryRun) throw new BadRequestException('A dry run cannot be executed; plan a real run');
    if (run.status === 'RUNNING' || run.status === 'COMPLETED')
      throw new ConflictException('This run has already started');
    return this.approvals.request({
      type: ERASURE_APPROVAL,
      entityType: 'erasure_run',
      entityId: runId,
      payload: { runId },
      requestedBy: actorId,
      requestId,
    });
  }

  // ───────── execution ─────────

  private async approvalOf(runId: string) {
    return this.prisma.approvalRequest.findFirst({
      where: {
        type: ERASURE_APPROVAL,
        entityType: 'erasure_run',
        entityId: runId,
        status: 'APPROVED',
      },
      orderBy: { decidedAt: 'desc' },
    });
  }

  async execute(runId: string, actorId: string, requestId?: string) {
    const run = await this.prisma.erasureRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException();
    if (run.dryRun) throw new BadRequestException('A dry run cannot be executed');
    if (run.status === 'COMPLETED') return this.view(run); // idempotent: same certificate
    const approval = await this.approvalOf(runId);
    if (!approval || !approval.decidedBy || approval.decidedBy === approval.requestedBy)
      throw new ConflictException(
        'A second administrator must approve this erasure before it runs',
      );
    const blockers = await this.blockers(run.customerId);
    if (blockers.length) {
      const steps = [
        ...asSteps(run.steps).filter((s) => s.step !== 'precheck'),
        {
          step: 'precheck',
          status: 'BLOCKED',
          reason: blockers.join('; '),
          at: new Date().toISOString(),
        },
      ];
      const r = await this.prisma.erasureRun.update({
        where: { id: runId },
        data: { status: 'BLOCKED_LEGAL_HOLD', steps: toJson(steps) },
      });
      await this.audit.record({
        actorId,
        action: 'erasure.blocked',
        entityType: 'erasure_run',
        entityId: runId,
        metadata: { blockers },
        requestId,
      });
      return this.view(r);
    }
    const claim = await this.prisma.erasureRun.updateMany({
      where: { id: runId, status: { in: ['PLANNED', 'PARTIAL', 'FAILED', 'BLOCKED_LEGAL_HOLD'] } },
      data: { status: 'RUNNING', startedBy: actorId, startedAt: new Date(), error: null },
    });
    if (claim.count !== 1) throw new ConflictException('This run is already executing');

    const ctx = await this.context(run.customerId);
    const steps: StepRecord[] = asSteps(run.steps).filter(
      (s) => s.step === 'approval' || s.step === 'plan',
    );
    let failed = 0;
    for (const s of ERASURE_STEPS) {
      const rec = await this.runStep(s.key, ctx, false);
      if (rec.status === 'FAILED') failed++;
      steps.push(rec);
      await this.prisma.erasureRun.update({ where: { id: runId }, data: { steps: toJson(steps) } });
    }
    const now = new Date();
    if (failed === 0) {
      steps.push(this.certificate(runId, steps, now));
    }
    const done = await this.prisma.$transaction(async (tx) => {
      const r = await tx.erasureRun.update({
        where: { id: runId },
        data: {
          status: failed === 0 ? 'COMPLETED' : 'PARTIAL',
          completedAt: failed === 0 ? now : null,
          steps: toJson(steps),
          error: failed ? `${failed} step(s) failed; re-run to retry` : null,
        },
      });
      if (failed === 0)
        await tx.privacyRequest.updateMany({
          where: { id: run.privacyRequestId, status: { in: ['OPEN', 'IN_PROGRESS'] } },
          data: {
            status: 'COMPLETED',
            handledBy: actorId,
            completedAt: now,
            resolution: `Erased under run ${runId}; certificate ${steps[steps.length - 1]?.certificateId ?? ''}`,
          },
        });
      await this.audit.record(
        {
          actorId,
          action: failed === 0 ? 'privacy.deletion_completed' : 'erasure.partial',
          entityType: 'erasure_run',
          entityId: runId,
          metadata: { privacyRequestId: run.privacyRequestId, failedSteps: failed },
          requestId,
        },
        tx,
      );
      return r;
    });
    return this.view(done);
  }

  private certificate(runId: string, steps: StepRecord[], at: Date): StepRecord {
    const digest = createHash('sha256').update(JSON.stringify(steps)).digest('hex');
    return {
      step: 'certificate',
      status: 'ISSUED',
      certificateId: `ERC-${randomUUID().slice(0, 8).toUpperCase()}-${runId.slice(-6).toUpperCase()}`,
      digest,
      at: at.toISOString(),
      counts: {},
      reason: `${steps.filter((s) => s.status === 'RETAINED' || s.reason).length} store(s) carry a legal-retention note`,
    };
  }

  private async context(customerId: string): Promise<StepContext> {
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    const leads = await this.prisma.lead.findMany({ where: { customerId }, select: { id: true } });
    return {
      customerId,
      userId: c.userId,
      leadIds: leads.map((l) => l.id),
      decrypt: (v) => this.pii.decrypt(v),
      creditPurge: (tx, id) => this.credit.purgeCustomerData(tx, id),
    };
  }

  private async runStep(key: string, ctx: StepContext, dry: boolean): Promise<StepRecord> {
    const step = ERASURE_STEPS.find((s) => s.key === key);
    if (!step) throw new Error(`unknown step ${key}`);
    const at = new Date().toISOString();
    try {
      let outcome: StepOutcome;
      try {
        outcome = await this.prisma.$transaction(async (tx) => {
          const o = await step.run(tx, ctx);
          if (dry) throw new DryRollback(o);
          return o;
        }, TX);
      } catch (e) {
        if (e instanceof DryRollback) outcome = e.outcome;
        else throw e;
      }
      if (!dry && outcome.blobs?.length) {
        // storage purge happens after the row scrub committed; a failed delete leaves the step FAILED so a re-run retries
        for (const b of outcome.blobs) await this.storage.delete(b);
      }
      const status = dry
        ? outcome.status === 'ERASED'
          ? 'WOULD_ERASE'
          : outcome.status
        : outcome.status;
      return {
        step: key,
        status,
        counts: outcome.counts,
        ...(outcome.reason ? { reason: outcome.reason } : {}),
        at,
      };
    } catch (e) {
      this.log.error(
        `erasure step ${key} failed: ${e instanceof Error ? e.message.slice(0, 200) : 'error'}`,
      );
      return {
        step: key,
        status: 'FAILED',
        at,
        error:
          e instanceof Error
            ? e.message.slice(0, 300).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '<id>')
            : 'error',
      };
    }
  }

  // ───────── reads ─────────

  view(run: {
    id: string;
    privacyRequestId: string;
    customerId: string;
    status: string;
    dryRun: boolean;
    steps: Prisma.JsonValue;
    startedAt: Date | null;
    completedAt: Date | null;
    error: string | null;
    createdAt: Date;
  }) {
    const steps = asSteps(run.steps);
    const cert = steps.find((s) => s.step === 'certificate');
    return {
      id: run.id,
      privacyRequestId: run.privacyRequestId,
      customerId: run.customerId,
      status: run.status,
      dryRun: run.dryRun,
      steps: steps.map((s) => ({
        ...s,
        title: ERASURE_STEPS.find((x) => x.key === s.step)?.title,
      })),
      certificate: cert ? { id: cert.certificateId, digest: cert.digest, issuedAt: cert.at } : null,
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      error: run.error,
      createdAt: run.createdAt,
    };
  }

  async list(q: { privacyRequestId?: string; status?: string; page: number; pageSize: number }) {
    const where: Prisma.ErasureRunWhereInput = {
      ...(q.privacyRequestId ? { privacyRequestId: q.privacyRequestId } : {}),
      ...(q.status ? { status: q.status as never } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.erasureRun.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { customer: { select: { publicId: true } } },
      }),
      this.prisma.erasureRun.count({ where }),
    ]);
    const approvals = rows.length
      ? await this.prisma.approvalRequest.findMany({
          where: { type: ERASURE_APPROVAL, entityId: { in: rows.map((r) => r.id) } },
          orderBy: { requestedAt: 'desc' },
        })
      : [];
    return {
      data: rows.map((r) => ({
        ...this.view(r),
        customerPublicId: r.customer.publicId,
        approval: approvals.find((a) => a.entityId === r.id)
          ? {
              id: approvals.find((a) => a.entityId === r.id)!.id,
              status: approvals.find((a) => a.entityId === r.id)!.status,
            }
          : null,
      })),
      meta: { page: q.page, pageSize: q.pageSize, total },
    };
  }

  async get(id: string) {
    const r = await this.prisma.erasureRun.findUnique({
      where: { id },
      include: { customer: { select: { publicId: true } } },
    });
    if (!r) throw new NotFoundException();
    const a = await this.prisma.approvalRequest.findFirst({
      where: { type: ERASURE_APPROVAL, entityId: id },
      orderBy: { requestedAt: 'desc' },
    });
    return {
      ...this.view(r),
      customerPublicId: r.customer.publicId,
      approval: a
        ? { id: a.id, status: a.status, requestedBy: a.requestedBy, decidedBy: a.decidedBy }
        : null,
    };
  }

  /** What the customer sees: coarse stage and the list of stores, no counts, no internal ids. */
  async statusForCustomer(customerId: string, privacyRequestId: string) {
    const req = await this.prisma.privacyRequest.findFirst({
      where: { id: privacyRequestId, customerId },
    });
    if (!req) throw new NotFoundException();
    const run = await this.prisma.erasureRun.findFirst({
      where: { privacyRequestId, dryRun: false },
      orderBy: { createdAt: 'desc' },
    });
    if (!run)
      return {
        requestStatus: req.status,
        stage: 'NOT_STARTED' as const,
        steps: [],
        certificateId: null,
      };
    const steps = asSteps(run.steps);
    const approved = steps.some((s) => s.step === 'approval');
    const stage =
      run.status === 'COMPLETED'
        ? 'COMPLETED'
        : run.status === 'RUNNING'
          ? 'IN_PROGRESS'
          : run.status === 'BLOCKED_LEGAL_HOLD'
            ? 'ON_HOLD'
            : run.status === 'PARTIAL' || run.status === 'FAILED'
              ? 'IN_PROGRESS'
              : approved
                ? 'APPROVED'
                : 'AWAITING_APPROVAL';
    return {
      requestStatus: req.status,
      stage,
      steps: steps
        .filter((s) => ERASURE_STEPS.some((x) => x.key === s.step))
        .map((s) => ({
          title: ERASURE_STEPS.find((x) => x.key === s.step)?.title,
          outcome:
            s.status === 'ERASED'
              ? 'Erased'
              : s.status === 'RETAINED'
                ? 'Kept as required by law'
                : s.status === 'FAILED'
                  ? 'Retrying'
                  : 'Nothing to erase',
          ...(s.reason ? { note: s.reason } : {}),
        })),
      certificateId: steps.find((s) => s.step === 'certificate')?.certificateId ?? null,
    };
  }

  /** Used by the legacy completion endpoint: DELETION may only complete through a finished erasure run. */
  async hasCompletedRun(privacyRequestId: string): Promise<boolean> {
    return (
      (await this.prisma.erasureRun.count({
        where: { privacyRequestId, dryRun: false, status: 'COMPLETED' },
      })) > 0
    );
  }
}
