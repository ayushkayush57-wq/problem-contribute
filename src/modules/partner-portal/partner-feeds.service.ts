import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { STORAGE_PORT, StoragePort } from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';

const MAX_BYTES = 1024 * 1024;
const MAX_ROWS = 2000;

export const RATE_HEADERS = [
  'productPublicId',
  'rateBps',
  'feeBps',
  'minAmountMinor',
  'maxAmountMinor',
  'minTenureMonths',
  'maxTenureMonths',
  'minScore',
  'maxScore',
  'effectiveFrom',
] as const;

const opt = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === '' || v === undefined ? undefined : Number(v)),
    z.number().int().min(min).max(max).optional(),
  );
const ROW = z
  .object({
    productPublicId: z.string().min(4).max(60),
    rateBps: z.preprocess((v) => Number(v), z.number().int().min(1).max(10_000)),
    feeBps: opt(0, 10_000),
    minAmountMinor: opt(0, 10_000_000_000_000),
    maxAmountMinor: opt(0, 10_000_000_000_000),
    minTenureMonths: opt(1, 480),
    maxTenureMonths: opt(1, 480),
    minScore: opt(300, 900),
    maxScore: opt(300, 900),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD'),
  })
  .strict()
  .refine(
    (r) =>
      r.minAmountMinor === undefined ||
      r.maxAmountMinor === undefined ||
      r.minAmountMinor <= r.maxAmountMinor,
    {
      message: 'minAmountMinor must be <= maxAmountMinor',
    },
  )
  .refine(
    (r) =>
      r.minTenureMonths === undefined ||
      r.maxTenureMonths === undefined ||
      r.minTenureMonths <= r.maxTenureMonths,
    {
      message: 'minTenureMonths must be <= maxTenureMonths',
    },
  )
  .refine((r) => r.minScore === undefined || r.maxScore === undefined || r.minScore <= r.maxScore, {
    message: 'minScore must be <= maxScore',
  });
type Row = z.infer<typeof ROW>;

interface RowError {
  row: number;
  messages: string[];
}
interface RunDoc {
  rowErrors: RowError[];
  preview: (Row & { row: number; productName: string })[];
  decision: 'PENDING' | 'APPLIED' | 'REJECTED';
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
  slabsCreated?: number;
}
interface Ctx {
  ip?: string;
  requestId?: string;
}

/**
 * Partner rate-slab feeds. The partner uploads a CSV for ITS OWN products only; rows are validated and previewed, nothing
 * touches the live catalogue. A staff member with feeds:manage then applies the run (step-up), which creates DRAFT slabs
 * that still go through the normal catalogue review and publish flow.
 */
@Injectable()
export class PartnerFeedsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  template(): string {
    return `${RATE_HEADERS.join(',')}\nprd_example,1450,100,5000000,500000000,12,60,700,900,2026-12-01\n`;
  }

  private async validate(partnerId: string, csv: string) {
    if (Buffer.byteLength(csv) > MAX_BYTES) throw new BadRequestException('File larger than 1 MB');
    let records: Record<string, string>[];
    try {
      records = parse(csv, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        bom: true,
        relax_column_count: false,
      }) as Record<string, string>[];
    } catch (e) {
      throw new BadRequestException(
        `Not a valid CSV: ${e instanceof Error ? e.message : 'parse error'}`,
      );
    }
    if (records.length === 0) throw new BadRequestException('The file has no data rows');
    if (records.length > MAX_ROWS)
      throw new BadRequestException(`At most ${MAX_ROWS} rows per file`);
    const headers = Object.keys(records[0]!);
    const missing = ['productPublicId', 'rateBps', 'effectiveFrom'].filter(
      (h) => !headers.includes(h),
    );
    if (missing.length) throw new BadRequestException(`Missing columns: ${missing.join(', ')}`);

    // Only THIS partner's products can be addressed; anything else is reported exactly like an unknown product.
    const products = await this.prisma.product.findMany({
      where: { partnerId, category: { vertical: 'LOAN' } },
      select: { id: true, publicId: true, name: true },
    });
    const byPublic = new Map(products.map((p) => [p.publicId, p]));
    const valid: { row: number; data: Row; productId: string; productName: string }[] = [];
    const rowErrors: RowError[] = [];
    records.forEach((rec, i) => {
      const row = i + 2; // header is line 1
      const r = ROW.safeParse(rec);
      if (!r.success) {
        rowErrors.push({
          row,
          messages: r.error.issues.map((x) => `${x.path.join('.') || 'row'}: ${x.message}`),
        });
        return;
      }
      const p = byPublic.get(r.data.productPublicId);
      if (!p) {
        rowErrors.push({ row, messages: ['productPublicId: unknown product for your account'] });
        return;
      }
      valid.push({ row, data: r.data, productId: p.id, productName: p.name });
    });
    return { valid, rowErrors, total: records.length };
  }

  async upload(partnerId: string, csv: string, actorId: string, ctx: Ctx) {
    const v = await this.validate(partnerId, csv);
    const run = await this.prisma.rateFeedRun.create({
      data: { partnerId, kind: 'RATES', status: 'RUNNING', createdBy: actorId },
    });
    const fileRef = `partner-feeds/${partnerId}/${run.id}.csv`;
    await this.storage.put(fileRef, Buffer.from(csv, 'utf8'));
    const doc: RunDoc = {
      rowErrors: v.rowErrors.slice(0, 200),
      preview: v.valid
        .slice(0, 25)
        .map((x) => ({ ...x.data, row: x.row, productName: x.productName })),
      decision: 'PENDING',
    };
    const status = v.valid.length === 0 ? 'FAILED' : v.rowErrors.length ? 'PARTIAL' : 'SUCCEEDED';
    const done = await this.prisma.rateFeedRun.update({
      where: { id: run.id },
      data: {
        status,
        rowsOk: v.valid.length,
        rowsFailed: v.rowErrors.length,
        fileRef,
        errors: doc as unknown as Prisma.InputJsonValue,
        finishedAt: new Date(),
      },
    });
    await this.audit.record({
      actorId,
      action: 'partner_portal.feed_uploaded',
      entityType: 'rate_feed_run',
      entityId: run.id,
      metadata: { partnerId, rowsOk: v.valid.length, rowsFailed: v.rowErrors.length },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return this.view(done);
  }

  private view(r: Prisma.RateFeedRunGetPayload<object> & { partner?: { displayName: string } }) {
    const doc = r.errors as unknown as RunDoc;
    return {
      id: r.id,
      kind: r.kind,
      status: r.status,
      rowsOk: r.rowsOk,
      rowsFailed: r.rowsFailed,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
      decision: doc?.decision ?? 'PENDING',
      decisionNote: doc?.decisionNote ?? null,
      slabsCreated: doc?.slabsCreated ?? null,
      rowErrors: doc?.rowErrors ?? [],
      preview: doc?.preview ?? [],
      partner: r.partner?.displayName,
      partnerId: r.partnerId,
    };
  }

  async list(partnerId: string | undefined, page: number, pageSize: number) {
    const where = { partnerId };
    const [rows, total] = await Promise.all([
      this.prisma.rateFeedRun.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { partner: { select: { displayName: true } } },
      }),
      this.prisma.rateFeedRun.count({ where }),
    ]);
    return { items: rows.map((r) => this.view(r)), total };
  }

  async get(id: string, partnerId?: string) {
    const r = await this.prisma.rateFeedRun.findFirst({
      where: { id, ...(partnerId ? { partnerId } : {}) },
      include: { partner: { select: { displayName: true } } },
    });
    if (!r) throw new NotFoundException();
    return this.view(r);
  }

  /** Staff: create DRAFT slabs from the valid rows. Idempotent: a run can be applied once. */
  async apply(id: string, actorId: string, ctx: Ctx) {
    const run = await this.prisma.rateFeedRun.findUnique({ where: { id } });
    if (!run?.fileRef) throw new NotFoundException();
    const doc = run.errors as unknown as RunDoc;
    if (doc.decision !== 'PENDING' || !['SUCCEEDED', 'PARTIAL'].includes(run.status))
      throw new ConflictException('This run cannot be applied');
    const csv = (await this.storage.get(run.fileRef)).toString('utf8');
    const v = await this.validate(run.partnerId, csv);
    const created = await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.rateFeedRun.findUniqueOrThrow({ where: { id } });
      if ((fresh.errors as unknown as RunDoc).decision !== 'PENDING')
        throw new ConflictException('Already decided');
      const versions = new Map<string, number>();
      let n = 0;
      for (const x of v.valid) {
        let next = versions.get(x.productId);
        if (next === undefined) {
          const max = await tx.loanRateSlab.aggregate({
            where: { productId: x.productId },
            _max: { version: true },
          });
          next = (max._max.version ?? 0) + 1;
        }
        versions.set(x.productId, next + 1);
        await tx.loanRateSlab.create({
          data: {
            productId: x.productId,
            version: next,
            status: 'DRAFT',
            effectiveFrom: new Date(`${x.data.effectiveFrom}T00:00:00.000Z`),
            rateBps: x.data.rateBps,
            feeBps: x.data.feeBps,
            minAmountMinor:
              x.data.minAmountMinor === undefined ? null : BigInt(x.data.minAmountMinor),
            maxAmountMinor:
              x.data.maxAmountMinor === undefined ? null : BigInt(x.data.maxAmountMinor),
            minTenureMonths: x.data.minTenureMonths,
            maxTenureMonths: x.data.maxTenureMonths,
            minScore: x.data.minScore,
            maxScore: x.data.maxScore,
            createdBy: actorId,
          },
        });
        n++;
      }
      await tx.rateFeedRun.update({
        where: { id },
        data: {
          errors: {
            ...doc,
            decision: 'APPLIED',
            decidedBy: actorId,
            decidedAt: new Date().toISOString(),
            slabsCreated: n,
          } as unknown as Prisma.InputJsonValue,
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'partner_portal.feed_applied',
          entityType: 'rate_feed_run',
          entityId: id,
          metadata: { partnerId: run.partnerId, slabsCreated: n },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return n;
    });
    return { slabsCreated: created };
  }

  async reject(id: string, note: string, actorId: string, ctx: Ctx) {
    const run = await this.prisma.rateFeedRun.findUnique({ where: { id } });
    if (!run) throw new NotFoundException();
    const doc = run.errors as unknown as RunDoc;
    if (doc.decision !== 'PENDING') throw new ConflictException('Already decided');
    await this.prisma.$transaction(async (tx) => {
      await tx.rateFeedRun.update({
        where: { id },
        data: {
          errors: {
            ...doc,
            decision: 'REJECTED',
            decisionNote: note,
            decidedBy: actorId,
            decidedAt: new Date().toISOString(),
          } as unknown as Prisma.InputJsonValue,
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'partner_portal.feed_rejected',
          entityType: 'rate_feed_run',
          entityId: id,
          metadata: { partnerId: run.partnerId },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }
}
