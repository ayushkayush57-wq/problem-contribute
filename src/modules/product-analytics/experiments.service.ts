import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PiiService } from '../../common/crypto/pii.service';
import { ExperimentStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EVENT_NAMES } from './taxonomy';

export interface Variant {
  key: string;
  weightBps: number;
}
const KEY = /^[a-z][a-z0-9_-]{2,39}$/;
const VARIANT_KEY = /^[a-z][a-z0-9_-]{0,29}$/;
const MAX_RUNNING = 10;
/** Chi-square critical values at p = 0.001 for df 1..6 (sample-ratio-mismatch alarm). */
const CHI_CRIT = [10.83, 13.82, 16.27, 18.47, 20.52, 22.46];

/** Pure and deterministic: the same subject always lands in the same variant for the same experiment. */
export function pickVariant(bucket: number, variants: Variant[]): string {
  let acc = 0;
  for (const v of variants) {
    acc += v.weightBps;
    if (bucket < acc) return v.key;
  }
  return variants[variants.length - 1]!.key;
}

export function validateVariants(variants: Variant[]): void {
  if (variants.length < 2 || variants.length > 6)
    throw new BadRequestException('An experiment needs 2 to 6 variants');
  const keys = new Set(variants.map((v) => v.key));
  if (keys.size !== variants.length || variants.some((v) => !VARIANT_KEY.test(v.key)))
    throw new BadRequestException('Variant keys must be unique lowercase slugs');
  if (variants.some((v) => !Number.isInteger(v.weightBps) || v.weightBps < 0))
    throw new BadRequestException('weightBps must be non-negative integers');
  if (variants.reduce((s, v) => s + v.weightBps, 0) !== 10_000)
    throw new BadRequestException('Variant weights must total 10000 bps');
}

interface Ctx {
  ip?: string;
  requestId?: string;
}

@Injectable()
export class ExperimentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly audit: AuditService,
  ) {}

  bucketOf(key: string, anonId: string): number {
    const hex = this.pii.blindIndex(`exp:${key}:${anonId}`).slice(0, 12);
    return Number(BigInt(`0x${hex}`) % 10_000n);
  }

  async assign(key: string, anonId: string, persist: boolean) {
    const exp = await this.prisma.experiment.findUnique({ where: { key } });
    if (!exp) throw new NotFoundException();
    const variants = exp.variants as unknown as Variant[];
    const control = variants[0]?.key ?? 'control';
    if (exp.status !== 'RUNNING') return { key, variant: control, running: false };
    const variant = pickVariant(this.bucketOf(key, anonId), variants);
    if (persist)
      await this.prisma.experimentAssignment.createMany({
        data: [{ experimentKey: key, subjectHash: this.pii.blindIndex(`subj:${anonId}`), variant }],
        skipDuplicates: true,
      });
    return { key, variant, running: true };
  }

  list() {
    return this.prisma.experiment.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  }

  async get(key: string) {
    const e = await this.prisma.experiment.findUnique({ where: { key } });
    if (!e) throw new NotFoundException();
    return e;
  }

  async create(d: { key: string; name?: string; variants: Variant[] }, actorId: string, ctx: Ctx) {
    if (!KEY.test(d.key))
      throw new BadRequestException('key must be a lowercase slug (3-40 chars)');
    validateVariants(d.variants);
    try {
      const e = await this.prisma.experiment.create({
        data: { key: d.key, name: d.name, variants: d.variants as never, createdBy: actorId },
      });
      await this.audit.record({
        actorId,
        action: 'experiment.created',
        entityType: 'experiment',
        entityId: e.id,
        metadata: { key: d.key },
        ip: ctx.ip,
        requestId: ctx.requestId,
      });
      return e;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('An experiment with that key exists');
      throw e;
    }
  }

  async update(key: string, d: { name?: string; variants?: Variant[] }, actorId: string, ctx: Ctx) {
    const e = await this.get(key);
    if (d.variants) {
      if (e.status !== 'DRAFT')
        throw new ConflictException('Variants can only change while the experiment is a draft');
      validateVariants(d.variants);
    }
    const out = await this.prisma.experiment.update({
      where: { key },
      data: { name: d.name, ...(d.variants ? { variants: d.variants as never } : {}) },
    });
    await this.audit.record({
      actorId,
      action: 'experiment.updated',
      entityType: 'experiment',
      entityId: e.id,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return out;
  }

  private static readonly NEXT: Record<ExperimentStatus, ExperimentStatus[]> = {
    DRAFT: ['RUNNING'],
    RUNNING: ['PAUSED', 'COMPLETED'],
    PAUSED: ['RUNNING', 'COMPLETED'],
    COMPLETED: [],
  };

  async setStatus(key: string, to: ExperimentStatus, actorId: string, ctx: Ctx) {
    const e = await this.get(key);
    if (!ExperimentsService.NEXT[e.status].includes(to))
      throw new ConflictException(`Cannot move ${e.status} to ${to}`);
    if (
      to === 'RUNNING' &&
      (await this.prisma.experiment.count({ where: { status: 'RUNNING' } })) >= MAX_RUNNING
    )
      throw new ConflictException(`At most ${MAX_RUNNING} experiments may run at once`);
    const out = await this.prisma.experiment.update({ where: { key }, data: { status: to } });
    await this.audit.record({
      actorId,
      action: 'experiment.status_changed',
      entityType: 'experiment',
      entityId: e.id,
      metadata: { from: e.status, to },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return out;
  }

  /** Guardrails: sample-ratio check on assignments, plus exposure -> goal conversion per variant. */
  async results(key: string, goal: string) {
    const e = await this.get(key);
    if (!(EVENT_NAMES as readonly string[]).includes(goal))
      throw new BadRequestException('Unknown goal event');
    const variants = e.variants as unknown as Variant[];
    const [assigned, funnel] = await Promise.all([
      this.prisma.experimentAssignment.groupBy({
        by: ['variant'],
        where: { experimentKey: key },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ v: string; exposed: bigint; converted: bigint }[]>`
        WITH ex AS (
          SELECT session_hash, props->>'variant' AS v, min(at) AS t
          FROM analytics_events
          WHERE name = 'experiment_exposure' AND props->>'experiment' = ${key} AND session_hash IS NOT NULL
          GROUP BY 1, 2)
        SELECT ex.v, count(DISTINCT ex.session_hash) AS exposed,
               count(DISTINCT g.session_hash) AS converted
        FROM ex LEFT JOIN analytics_events g
          ON g.session_hash = ex.session_hash AND g.name = ${goal} AND g.at >= ex.t
        GROUP BY ex.v`,
    ]);
    const total = assigned.reduce((s, r) => s + r._count._all, 0);
    let chi = 0;
    const rows = variants.map((v) => {
      const n = assigned.find((a) => a.variant === v.key)?._count._all ?? 0;
      const expected = (total * v.weightBps) / 10_000;
      if (expected > 0) chi += (n - expected) ** 2 / expected;
      const f = funnel.find((x) => x.v === v.key);
      const exposed = Number(f?.exposed ?? 0);
      const converted = Number(f?.converted ?? 0);
      return {
        variant: v.key,
        weightBps: v.weightBps,
        assigned: n,
        expected: Math.round(expected * 10) / 10,
        exposed,
        converted,
        conversionPct: exposed ? Math.round((converted / exposed) * 1000) / 10 : null,
      };
    });
    const crit = CHI_CRIT[Math.min(variants.length - 2, CHI_CRIT.length - 1)]!;
    return {
      key,
      status: e.status,
      goal,
      totalAssigned: total,
      variants: rows,
      sampleRatioMismatch: total >= 100 && chi > crit,
      chiSquare: Math.round(chi * 100) / 100,
      guardrails: [
        'Sample-ratio check at p<0.001: if flagged, stop reading results and fix assignment/exposure.',
        'Never run an experiment on pricing, eligibility decisions or consent wording.',
        'Assignments are stored only for visitors who opted in to analytics.',
        'At most 10 experiments run at once; variants are frozen once running.',
      ],
    };
  }
}
