import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { parse } from 'csv-parse';
import { z } from 'zod';
import { csvRow } from '../../common/utils/csv';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { STORAGE_PORT, StoragePort } from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';
import { PartnersService } from '../partners/partners.service';
import { ProductsService } from '../products/products.service';
import { randomBytes } from 'node:crypto';
import { retireOlderSlabs, snapshotRates } from '../products/rate-slabs';
import {
  ATTR_COLUMN,
  formulaErrors,
  INSURANCE_EXAMPLE,
  INSURANCE_EXTRA_HEADERS,
  INSURANCE_HEADERS,
  insuranceExtraProblems,
  INSURANCE_REQUIRED,
  INSURANCE_SCHEMA,
  MAX_ATTR_COLUMNS,
  parseAttributes,
} from './insurance-import';
import {
  hasLoanExtras,
  loanExtraBody,
  loanExtraProblems,
  LOAN_EXTRA_HEADERS,
  LOAN_EXTRA_SHAPE,
} from './loan-import';
import {
  RATE_SLAB_EXAMPLE,
  RATE_SLAB_HEADERS,
  RATE_SLAB_REQUIRED,
  RATE_SLAB_SCHEMA,
  slabKey,
} from './rate-slabs-import';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 5000;
const BATCH = 100;

const empty = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const str = (max = 300) => z.preprocess(empty, z.string().max(max).optional());
const num = (min: number, max: number) =>
  z.preprocess(
    (v) => (empty(v) === undefined ? undefined : Number(v)),
    z.number().int().min(min).max(max).optional(),
  );
const list = z.preprocess(
  (v) =>
    typeof v === 'string' && v.trim()
      ? v
          .split(';')
          .map((x) => x.trim())
          .filter(Boolean)
      : undefined,
  z.array(z.string().max(300)).max(50).optional(),
);

const PARTNER_SCHEMA = z
  .object({
    legalName: z.string().min(2).max(200),
    displayName: z.string().min(2).max(100),
    type: z.enum([
      'LENDER',
      'INSURER',
      'DISTRIBUTOR',
      'LEAD_BUYER',
      'AFFILIATE_NETWORK',
      'SERVICE_PROVIDER',
    ]),
    contactEmail: z.preprocess(empty, z.string().email().optional()),
    contactPhone: z.preprocess(
      empty,
      z
        .string()
        .regex(/^\+?[0-9]{8,15}$/)
        .optional(),
    ),
    coverage: list,
    internalNotes: str(2000),
  })
  .strict();

const PRODUCT_SCHEMA = z
  .object({
    categoryKey: z.string().min(2),
    partnerPublicId: z.string().min(4),
    name: z.string().min(3).max(150),
    slug: z.preprocess(
      empty,
      z
        .string()
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
        .max(90)
        .optional(),
    ),
    summary: str(400),
    dataSource: z.string().min(3).max(300),
    lastVerifiedAt: z
      .string()
      .datetime({ offset: true })
      .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
    disclaimers: list,
    documentsRequired: list,
    loanType: str(60),
    minAmountMinor: num(0, 10_000_000_000_000),
    maxAmountMinor: num(0, 10_000_000_000_000),
    minRateBps: num(0, 10000),
    maxRateBps: num(0, 10000),
    minTenureMonths: num(1, 480),
    maxTenureMonths: num(1, 480),
    policyType: str(60),
    minCoverMinor: num(0, 10_000_000_000_000),
    maxCoverMinor: num(0, 10_000_000_000_000),
    waitingPeriodDays: num(0, 3650),
    exclusions: list,
    ...LOAN_EXTRA_SHAPE,
  })
  .strict();

const TEMPLATES: Record<string, { headers: string[]; example: string[] }> = {
  PARTNERS: {
    headers: [
      'legalName',
      'displayName',
      'type',
      'contactEmail',
      'contactPhone',
      'coverage',
      'internalNotes',
    ],
    example: [
      'Example Finance Pvt Ltd',
      'Example Finance',
      'LENDER',
      'ops@example.test',
      '+911234567890',
      'IN',
      '',
    ],
  },
  PRODUCTS: {
    headers: [
      'categoryKey',
      'partnerPublicId',
      'name',
      'slug',
      'summary',
      'dataSource',
      'lastVerifiedAt',
      'disclaimers',
      'documentsRequired',
      'loanType',
      'minAmountMinor',
      'maxAmountMinor',
      'minRateBps',
      'maxRateBps',
      'minTenureMonths',
      'maxTenureMonths',
      'policyType',
      'minCoverMinor',
      'maxCoverMinor',
      'waitingPeriodDays',
      'exclusions',
    ],
    example: [
      'personal_loan',
      'prt_xxxxxxxx',
      'Example Personal Loan',
      '',
      'Unsecured loan',
      'Partner rate card 2026-01',
      '2026-01-15',
      'Rates are indicative',
      'pan;salary_slip',
      'PERSONAL',
      '5000000',
      '500000000',
      '1050',
      '2400',
      '12',
      '60',
      '',
      '',
      '',
      '',
      '',
    ],
  },
};

TEMPLATES.PRODUCTS!.headers.push(...LOAN_EXTRA_HEADERS);
TEMPLATES.PRODUCTS!.example.push(...LOAN_EXTRA_HEADERS.map(() => ''));
TEMPLATES.RATE_SLABS = { headers: [...RATE_SLAB_HEADERS], example: RATE_SLAB_EXAMPLE };

TEMPLATES.INSURANCE_PRODUCTS = {
  headers: [...INSURANCE_HEADERS],
  example: INSURANCE_EXAMPLE,
};

const REQUIRED: Record<string, string[]> = {
  PARTNERS: ['legalName', 'displayName', 'type'],
  PRODUCTS: ['categoryKey', 'partnerPublicId', 'name', 'dataSource', 'lastVerifiedAt'],
  INSURANCE_PRODUCTS: INSURANCE_REQUIRED,
  RATE_SLABS: RATE_SLAB_REQUIRED,
};

function headerProblem(kind: string, got: string[]): string | null {
  const expected = TEMPLATES[kind]!.headers;
  const missing = REQUIRED[kind]!.filter((h) => !got.includes(h));
  const isAttr = (h: string) => kind === 'INSURANCE_PRODUCTS' && ATTR_COLUMN.test(h);
  const unknown = got.filter((h) => !expected.includes(h) && !isAttr(h));
  const dupes = got.filter((h, i) => got.indexOf(h) !== i);
  if (kind === 'INSURANCE_PRODUCTS' && got.filter(isAttr).length > MAX_ATTR_COLUMNS)
    return `Header mismatch. Too many attr_ columns (max ${MAX_ATTR_COLUMNS})`;
  if (missing.length || unknown.length || dupes.length)
    return `Header mismatch. Missing: [${missing.join(', ')}] Unexpected: [${unknown.join(', ')}]${dupes.length ? ` Duplicated: [${[...new Set(dupes)].join(', ')}]` : ''}`;
  return null;
}

interface Row {
  rowNumber: number;
  raw: Record<string, string>;
}

@Injectable()
export class ImportsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
    private readonly partners: PartnersService,
    private readonly products: ProductsService,
    private readonly catalogEvents: CatalogEvents,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  onModuleInit(): void {
    this.jobs.register<{ jobId: string }>('import.validate', (p) => this.validateJob(p.jobId), {
      baseBackoffMs: 5000,
    });
    this.jobs.register<{ jobId: string }>('import.apply', (p) => this.applyJob(p.jobId), {
      baseBackoffMs: 5000,
    });
  }

  /** Public shape of a job: no storage key; uploader/committer resolved to email and name. */
  async present<T extends { storageKey: string; createdBy: string; committedBy: string | null }>(
    jobs: T[],
  ) {
    const ids = [...new Set(jobs.flatMap((j) => [j.createdBy, j.committedBy]).filter(Boolean))];
    const users = ids.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ids as string[] } },
          select: { id: true, email: true, fullName: true },
        })
      : [];
    const byId = new Map(users.map((u) => [u.id, u]));
    return jobs.map(({ storageKey: _omit, ...j }) => {
      void _omit;
      const c = byId.get(j.createdBy);
      const m = j.committedBy ? byId.get(j.committedBy) : undefined;
      return {
        ...j,
        createdByEmail: c?.email ?? null,
        createdByName: c?.fullName ?? null,
        committedByEmail: m?.email ?? null,
        committedByName: m?.fullName ?? null,
      };
    });
  }

  /** Audit trail for one import (uploaded, validated, committed, retried, completed, rolled back). */
  async history(jobId: string) {
    const rows = await this.prisma.auditLog.findMany({
      where: { entityType: 'import', entityId: jobId },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        actorId: true,
        actorType: true,
        action: true,
        metadata: true,
        createdAt: true,
      },
    });
    const ids = [...new Set(rows.map((r) => r.actorId).filter(Boolean))] as string[];
    const users = ids.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, email: true, fullName: true },
        })
      : [];
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.map((r) => ({
      id: r.id.toString(),
      action: r.action,
      actorType: r.actorType,
      actorId: r.actorId,
      actorEmail: (r.actorId && byId.get(r.actorId)?.email) || null,
      actorName: (r.actorId && byId.get(r.actorId)?.fullName) || null,
      metadata: r.metadata,
      createdAt: r.createdAt,
    }));
  }

  template(kind: string): string {
    const t = TEMPLATES[kind];
    if (!t) throw new NotFoundException();
    return csvRow(t.headers) + csvRow(t.example);
  }

  async upload(kind: string, file: { buffer: Buffer; originalname: string }, actorId: string) {
    if (!TEMPLATES[kind]) throw new BadRequestException('Unsupported import kind');
    if (file.buffer.length === 0 || file.buffer.length > MAX_BYTES)
      throw new BadRequestException('File must be between 1 byte and 5 MB');
    if (file.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])))
      throw new BadRequestException(
        'This looks like an Excel/zip file. Export it as CSV (UTF-8) from Excel or LibreOffice and upload that',
      );
    if (file.buffer.includes(0))
      throw new BadRequestException(
        'Binary files are not accepted; upload a CSV (XLSX is not supported)',
      );
    if (!/\.csv$/i.test(file.originalname))
      throw new BadRequestException('Only .csv files are accepted');
    const id = randomBytes(8).toString('hex');
    const key = `imports/${id}`;
    await this.storage.put(key, file.buffer);
    const job = await this.prisma.importJob.create({
      data: {
        kind,
        filename: file.originalname.replace(/[^\w.\- ]/g, '_').slice(0, 100),
        storageKey: key,
        createdBy: actorId,
      },
    });
    await this.jobs.enqueue('import.validate', { jobId: job.id }, { dedupeKey: `iv:${job.id}` });
    await this.audit.record({
      actorId,
      action: 'import.uploaded',
      entityType: 'import',
      entityId: job.id,
      metadata: { kind, bytes: file.buffer.length },
    });
    return job;
  }

  // ───────────── validation (dry run; nothing is created) ─────────────
  private async *rows(buf: Buffer, onHeader?: (h: string[]) => void): AsyncGenerator<Row> {
    const parser = parse(buf, {
      columns: (h: string[]) => {
        onHeader?.(h);
        return h;
      },
      bom: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: false,
      max_record_size: 50_000,
      to: MAX_ROWS + 1,
    });
    let n = 1;
    for await (const rec of parser) {
      n++;
      yield { rowNumber: n, raw: rec as Record<string, string> };
    }
  }

  async validateJob(jobId: string): Promise<void> {
    const job = await this.prisma.importJob.findUnique({ where: { id: jobId } });
    if (!job || !['UPLOADED', 'VALIDATING'].includes(job.status)) return;
    await this.prisma.importJob.update({
      where: { id: jobId },
      data: { status: 'VALIDATING', error: null },
    });
    await this.prisma.importRow.deleteMany({ where: { jobId } }); // idempotent re-run
    const buf = await this.storage.get(job.storageKey);
    let total = 0,
      valid = 0,
      invalid = 0;
    const seen = new Set<string>();
    let batch: Prisma.ImportRowCreateManyInput[] = [];
    const flush = async () => {
      if (batch.length) await this.prisma.importRow.createMany({ data: batch });
      batch = [];
    };
    try {
      let header: string[] | null = null;
      let headerChecked = false;
      const checkHeader = () => {
        if (headerChecked || !header) return;
        headerChecked = true;
        const problem = headerProblem(job.kind, header);
        if (problem) throw new BadRequestException(problem);
      };
      for await (const r of this.rows(buf, (h) => (header = h))) {
        checkHeader();
        if (++total > MAX_ROWS) throw new BadRequestException(`Too many rows (max ${MAX_ROWS})`);
        const { errors, data, keys } = await this.validateRow(job.kind, r.raw);
        let status = errors.length ? 'INVALID' : 'VALID';
        if (!errors.length && keys?.length) {
          if (keys.some((k) => seen.has(k))) {
            status = 'DUPLICATE';
            errors.push('duplicate of an earlier row in this file');
          }
          keys.forEach((k) => seen.add(k));
        }
        if (status === 'VALID') valid++;
        else invalid++;
        batch.push({
          jobId,
          rowNumber: r.rowNumber,
          status,
          errors,
          data: data as Prisma.InputJsonValue,
        });
        if (batch.length >= BATCH) await flush();
      }
      checkHeader(); // header-only files are checked too
      await flush();
      await this.prisma.importJob.update({
        where: { id: jobId },
        data: { status: 'PREVIEW_READY', totalRows: total, validRows: valid, invalidRows: invalid },
      });
      await this.audit.record({
        actorType: 'SYSTEM',
        action: 'import.validated',
        entityType: 'import',
        entityId: jobId,
        metadata: { kind: job.kind, total, valid, invalid },
      });
    } catch (e) {
      await this.prisma.importJob.update({
        where: { id: jobId },
        data: {
          status: 'FAILED',
          error: (e instanceof Error ? e.message : String(e)).slice(0, 500),
        },
      });
    }
  }

  private async validateRow(
    kind: string,
    raw: Record<string, string>,
  ): Promise<{ errors: string[]; data: unknown; keys?: string[] }> {
    if (kind === 'INSURANCE_PRODUCTS') return this.validateInsuranceRow(raw);
    if (kind === 'RATE_SLABS') return this.validateSlabRow(raw);
    const schema = kind === 'PARTNERS' ? PARTNER_SCHEMA : PRODUCT_SCHEMA;
    const parsed = schema.safeParse(raw);
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'row'}: ${i.message}`),
        data: raw,
      };
    const d = parsed.data as Record<string, unknown>;
    const errors: string[] = [];
    if (kind === 'PARTNERS') {
      const exists = await this.prisma.partner.findFirst({
        where: {
          legalName: { equals: d.legalName as string, mode: 'insensitive' },
          type: d.type as never,
        },
      });
      if (exists) errors.push('a partner with this legal name and type already exists');
      return { errors, data: d, keys: [`${String(d.legalName).toLowerCase()}|${d.type}`] };
    }
    const [cat, partner] = await Promise.all([
      this.prisma.productCategory.findUnique({ where: { key: d.categoryKey as string } }),
      this.prisma.partner.findUnique({ where: { publicId: d.partnerPublicId as string } }),
    ]);
    if (!cat) errors.push(`unknown categoryKey "${d.categoryKey}"`);
    if (!partner) errors.push(`unknown partnerPublicId "${d.partnerPublicId}"`);
    if (cat?.vertical === 'LOAN' && !d.loanType)
      errors.push('loanType is required for loan categories');
    if (cat?.vertical === 'INSURANCE' && !d.policyType)
      errors.push('policyType is required for insurance categories');
    if (cat?.vertical === 'LOAN' && (d.policyType || d.minCoverMinor || d.maxCoverMinor))
      errors.push('insurance columns must be empty for loan categories');
    if (
      cat?.vertical === 'INSURANCE' &&
      (d.loanType || d.minRateBps || d.maxRateBps || hasLoanExtras(d))
    )
      errors.push('loan columns must be empty for insurance categories');
    if (cat?.vertical === 'LOAN') errors.push(...loanExtraProblems(d));
    if (d.slug && (await this.prisma.product.findUnique({ where: { slug: d.slug as string } })))
      errors.push('slug already in use');
    if (
      typeof d.minAmountMinor === 'number' &&
      typeof d.maxAmountMinor === 'number' &&
      d.minAmountMinor > d.maxAmountMinor
    )
      errors.push('minAmountMinor > maxAmountMinor');
    if (
      typeof d.minRateBps === 'number' &&
      typeof d.maxRateBps === 'number' &&
      d.minRateBps > d.maxRateBps
    )
      errors.push('minRateBps > maxRateBps');
    return {
      errors,
      data: d,
      keys: [`${d.partnerPublicId}|${String(d.name).toLowerCase()}`],
    };
  }

  private async validateInsuranceRow(
    raw: Record<string, string>,
  ): Promise<{ errors: string[]; data: unknown; keys?: string[] }> {
    const errors = formulaErrors(raw);
    const core: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) if (!ATTR_COLUMN.test(k)) core[k] = v;
    const parsed = INSURANCE_SCHEMA.safeParse(core);
    if (!parsed.success)
      errors.push(...parsed.error.issues.map((i) => `${i.path.join('.') || 'row'}: ${i.message}`));
    if (!parsed.success || errors.length) return { errors, data: raw };
    const d = parsed.data;
    errors.push(...insuranceExtraProblems(d));
    const [cat, partner] = await Promise.all([
      this.prisma.productCategory.findUnique({ where: { key: d.categoryKey } }),
      this.prisma.partner.findUnique({ where: { publicId: d.partnerPublicId } }),
    ]);
    if (!cat) errors.push(`categoryKey: unknown category "${d.categoryKey}"`);
    else if (cat.vertical !== 'INSURANCE')
      errors.push(`categoryKey: "${d.categoryKey}" is a ${cat.vertical} category, not INSURANCE`);
    else if (!cat.active) errors.push(`categoryKey: category "${d.categoryKey}" is inactive`);
    if (!partner) errors.push(`partnerPublicId: unknown partner "${d.partnerPublicId}"`);
    else if (!['INSURER', 'DISTRIBUTOR'].includes(partner.type))
      errors.push(
        `partnerPublicId: partner type ${partner.type} cannot offer insurance (needs INSURER or DISTRIBUTOR)`,
      );
    let attributes: unknown[] = [];
    if (cat) {
      const a = parseAttributes(raw, cat.attributeSchema);
      errors.push(...a.errors);
      attributes = a.attributes;
    }
    if (d.slug && (await this.prisma.product.findUnique({ where: { slug: d.slug } })))
      errors.push('slug: already in use');
    if (partner) {
      const dup = await this.prisma.product.findFirst({
        where: {
          partnerId: partner.id,
          name: { equals: d.name, mode: 'insensitive' },
          status: { not: 'ARCHIVED' },
        },
        select: { id: true },
      });
      if (dup) errors.push('name: this partner already has a product with this name');
    }
    const keys = [`${d.partnerPublicId}|${d.name.toLowerCase()}`];
    if (d.slug) keys.push(`slug|${d.slug}`);
    return { errors, data: { ...d, attributes }, keys };
  }

  private async validateSlabRow(
    raw: Record<string, string>,
  ): Promise<{ errors: string[]; data: unknown; keys?: string[] }> {
    const errors = formulaErrors(raw);
    const parsed = RATE_SLAB_SCHEMA.safeParse(raw);
    if (!parsed.success)
      errors.push(...parsed.error.issues.map((i) => `${i.path.join('.') || 'row'}: ${i.message}`));
    if (!parsed.success || errors.length) return { errors, data: raw };
    const d = parsed.data;
    const product = await this.prisma.product.findUnique({
      where: { slug: d.productSlug },
      include: { category: { select: { vertical: true } } },
    });
    if (!product) errors.push(`productSlug: unknown product "${d.productSlug}"`);
    else {
      if (product.category.vertical !== 'LOAN')
        errors.push('productSlug: rate slabs apply to loan products only');
      if (product.status === 'ARCHIVED') errors.push('productSlug: product is archived');
      const latest = await this.prisma.loanRateSlab.aggregate({
        where: { productId: product.id },
        _max: { version: true },
      });
      if (latest._max.version !== null && d.version <= latest._max.version)
        errors.push(
          `version: ${d.version} is not higher than the product's latest slab version (${latest._max.version})`,
        );
    }
    return { errors, data: d, keys: [slabKey(d)] };
  }

  // ───────────── commit ─────────────
  async commit(jobId: string, actorId: string, skipInvalid: boolean) {
    const job = await this.prisma.importJob.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException();
    if (job.status !== 'PREVIEW_READY')
      throw new ConflictException('Import is not ready to commit');
    if (job.createdBy === actorId)
      throw new ForbiddenException('The uploader cannot commit their own import');
    if (job.invalidRows > 0 && !skipInvalid)
      throw new BadRequestException(
        `${job.invalidRows} rows are invalid; fix the file or commit with skipInvalid=true`,
      );
    if (job.validRows === 0) throw new BadRequestException('No valid rows to import');
    const r = await this.prisma.importJob.updateMany({
      where: { id: jobId, status: 'PREVIEW_READY' },
      data: { status: 'COMMITTING', committedBy: actorId },
    });
    if (r.count !== 1) throw new ConflictException('Changed concurrently');
    await this.jobs.enqueue('import.apply', { jobId }, { dedupeKey: `ia:${jobId}` });
    await this.audit.record({
      actorId,
      action: 'import.committed',
      entityType: 'import',
      entityId: jobId,
      metadata: { valid: job.validRows, skippedInvalid: job.invalidRows },
    });
  }

  async applyJob(jobId: string): Promise<void> {
    const job = await this.prisma.importJob.findUnique({ where: { id: jobId } });
    if (!job || job.status !== 'COMMITTING') return;
    for (;;) {
      const rows = await this.prisma.importRow.findMany({
        where: { jobId, status: 'VALID' },
        orderBy: { rowNumber: 'asc' },
        take: 50,
      });
      if (rows.length === 0) break;
      for (const row of rows) {
        try {
          const id = await this.applyRow(
            job.kind,
            row.data as Record<string, unknown>,
            job.createdBy,
            job.committedBy ?? job.createdBy,
          );
          await this.prisma.importRow.update({
            where: { id: row.id },
            data: { status: 'APPLIED', entityId: id },
          });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          await this.prisma.importRow.update({
            where: { id: row.id },
            data: { status: 'FAILED', errors: [msg.slice(0, 300)] },
          });
        }
      }
      const [applied, failed] = await Promise.all([
        this.prisma.importRow.count({ where: { jobId, status: 'APPLIED' } }),
        this.prisma.importRow.count({ where: { jobId, status: 'FAILED' } }),
      ]);
      await this.prisma.importJob.update({
        where: { id: jobId },
        data: { appliedRows: applied, failedRows: failed },
      }); // progress
    }
    if (job.kind === 'RATE_SLABS') await this.snapshotSlabProducts(jobId);
    await this.prisma.importJob.update({ where: { id: jobId }, data: { status: 'COMPLETED' } });
    const done = await this.prisma.importJob.findUnique({ where: { id: jobId } });
    await this.audit.record({
      actorType: 'SYSTEM',
      action: 'import.completed',
      entityType: 'import',
      entityId: jobId,
      metadata: { applied: done?.appliedRows ?? 0, failed: done?.failedRows ?? 0 },
    });
  }

  /** One immutable rate_snapshots row per product touched by a rate-card import (not one per slab row). */
  private async snapshotSlabProducts(jobId: string): Promise<void> {
    const rows = await this.prisma.importRow.findMany({
      where: { jobId, status: 'APPLIED', entityId: { not: null } },
      select: { entityId: true },
    });
    const slabs = await this.prisma.loanRateSlab.findMany({
      where: { id: { in: rows.map((r) => r.entityId!) } },
      select: { productId: true },
    });
    for (const productId of new Set(slabs.map((s) => s.productId)))
      await this.prisma.$transaction((tx) =>
        snapshotRates(tx, productId, `rate_slabs_import:${jobId}`),
      );
    this.catalogEvents.changed();
  }

  private async applySlabRow(d: Record<string, unknown>, actorId: string, approverId: string) {
    const product = await this.prisma.product.findUniqueOrThrow({
      where: { slug: d.productSlug as string },
    });
    const from = new Date(d.effectiveFrom as string);
    const rupees = (v: unknown): bigint | null => (typeof v === 'number' ? BigInt(v) * 100n : null);
    return this.prisma.$transaction(async (tx) => {
      const slab = await tx.loanRateSlab.create({
        data: {
          productId: product.id,
          version: d.version as number,
          status: 'ACTIVE',
          effectiveFrom: from,
          minScore: (d.minScore as number | undefined) ?? null,
          maxScore: (d.maxScore as number | undefined) ?? null,
          minIncomeMinor: rupees(d.minIncome),
          employerCategory: (d.employerCategory as string | undefined) ?? null,
          minAmountMinor: rupees(d.minAmount),
          maxAmountMinor: rupees(d.maxAmount),
          minTenureMonths: (d.minTenure as number | undefined) ?? null,
          maxTenureMonths: (d.maxTenure as number | undefined) ?? null,
          rateBps: d.rateBps as number,
          feeBps: (d.feeBps as number | undefined) ?? null,
          createdBy: actorId,
          approvedBy: approverId,
        },
      });
      await retireOlderSlabs(tx, product.id, d.version as number, from);
      return slab.id;
    });
  }

  private async applyRow(
    kind: string,
    d: Record<string, unknown>,
    actorId: string,
    approverId: string = actorId,
  ): Promise<string> {
    if (kind === 'RATE_SLABS') return this.applySlabRow(d, actorId, approverId);
    if (kind === 'PARTNERS') {
      const p = await this.partners.create(
        {
          legalName: d.legalName as string,
          displayName: d.displayName as string,
          type: d.type as never,
          contactEmail: d.contactEmail as string | undefined,
          contactPhone: d.contactPhone as string | undefined,
          coverage: d.coverage as string[] | undefined,
          internalNotes: d.internalNotes as string | undefined,
        },
        actorId,
        {},
      );
      return p.id;
    }
    const [cat, partner] = await Promise.all([
      this.prisma.productCategory.findUniqueOrThrow({ where: { key: d.categoryKey as string } }),
      this.prisma.partner.findUniqueOrThrow({ where: { publicId: d.partnerPublicId as string } }),
    ]);
    if (kind === 'INSURANCE_PRODUCTS') {
      const { categoryKey, partnerPublicId, attributes, lastVerifiedAt, ...rest } = d;
      void categoryKey;
      void partnerPublicId;
      const insuranceKeys = [
        'policyType',
        'minCoverMinor',
        'maxCoverMinor',
        'minEntryAge',
        'maxEntryAge',
        'minTermYears',
        'maxTermYears',
        'premiumFrequencies',
        'premiumNote',
        'waitingPeriodDays',
        'copayPercent',
        'deductibleMinor',
        'roomRentLimit',
        'exclusions',
        'claimProcess',
        'renewalTerms',
        ...INSURANCE_EXTRA_HEADERS.filter((h) => h !== 'riders'),
      ];
      const insurance: Record<string, unknown> = {};
      const base: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rest))
        (insuranceKeys.includes(k) ? insurance : base)[k] = v;
      const verified = new Date(lastVerifiedAt as string);
      if (typeof insurance.premiumAsOf === 'string')
        insurance.premiumAsOf = new Date(insurance.premiumAsOf);
      const riderLabels = (base.riders as string[] | undefined) ?? [];
      delete base.riders;
      const p = await this.products.create(
        {
          ...base,
          categoryId: cat.id,
          partnerId: partner.id,
          lastVerifiedAt: verified,
          insurance,
          ...(riderLabels.length
            ? {
                riders: riderLabels.map((label, i) => ({
                  key:
                    label
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '_')
                      .replace(/^_+|_+$/g, '')
                      .slice(0, 50) || `rider_${i + 1}`,
                  label,
                })),
              }
            : {}),
          attributes: ((attributes as Record<string, unknown>[]) ?? []).map((a) => ({
            ...a,
            source: String(d.dataSource).slice(0, 300),
            verifiedAt: verified,
          })),
        } as never,
        actorId,
        {},
      );
      return p.id;
    }
    const extras = cat.vertical === 'LOAN' ? loanExtraBody(d) : { loan: {}, fees: [] };
    const body = {
      categoryId: cat.id,
      partnerId: partner.id,
      name: d.name as string,
      slug: d.slug as string | undefined,
      summary: d.summary as string | undefined,
      dataSource: d.dataSource as string,
      lastVerifiedAt: new Date(d.lastVerifiedAt as string),
      disclaimers: d.disclaimers as string[] | undefined,
      documentsRequired: d.documentsRequired as string[] | undefined,
      ...(cat.vertical === 'LOAN'
        ? {
            loan: {
              loanType: d.loanType as string,
              minAmountMinor: d.minAmountMinor as number | undefined,
              maxAmountMinor: d.maxAmountMinor as number | undefined,
              minRateBps: d.minRateBps as number | undefined,
              maxRateBps: d.maxRateBps as number | undefined,
              minTenureMonths: d.minTenureMonths as number | undefined,
              maxTenureMonths: d.maxTenureMonths as number | undefined,
              ...extras.loan,
            },
            ...(extras.fees.length ? { fees: extras.fees } : {}),
          }
        : {
            insurance: {
              policyType: d.policyType as string,
              minCoverMinor: d.minCoverMinor as number | undefined,
              maxCoverMinor: d.maxCoverMinor as number | undefined,
              waitingPeriodDays: d.waitingPeriodDays as number | undefined,
              exclusions: d.exclusions as string[] | undefined,
            },
          }),
    };
    // goes through the normal product service: same validation, revisions and audit as a hand-made product. Always DRAFT.
    const p = await this.products.create(body as never, actorId, {});
    return p.id;
  }

  async retryFailed(jobId: string, actorId: string) {
    const job = await this.prisma.importJob.findUnique({ where: { id: jobId } });
    if (!job || job.status !== 'COMPLETED')
      throw new ConflictException('Only completed imports can be retried');
    const n = await this.prisma.importRow.updateMany({
      where: { jobId, status: 'FAILED' },
      data: { status: 'VALID', errors: [] },
    });
    if (n.count === 0) throw new BadRequestException('No failed rows');
    await this.prisma.importJob.update({ where: { id: jobId }, data: { status: 'COMMITTING' } });
    await this.jobs.enqueue('import.apply', { jobId }, { dedupeKey: `ia:${jobId}:${Date.now()}` });
    await this.audit.record({
      actorId,
      action: 'import.retry_failed',
      entityType: 'import',
      entityId: jobId,
      metadata: { rows: n.count },
    });
  }

  /** Compensating action: archives what the import created, but only if nobody has moved it past DRAFT. */
  async rollback(jobId: string, actorId: string) {
    const job = await this.prisma.importJob.findUnique({ where: { id: jobId } });
    if (!job || job.status !== 'COMPLETED')
      throw new ConflictException('Only completed imports can be rolled back');
    const rows = await this.prisma.importRow.findMany({
      where: { jobId, status: 'APPLIED', entityId: { not: null } },
    });
    let archived = 0,
      kept = 0;
    if (job.kind === 'RATE_SLABS') return this.rollbackSlabs(job.id, actorId, rows);
    for (const r of rows) {
      if (job.kind !== 'PARTNERS') {
        const p = await this.prisma.product.findUnique({ where: { id: r.entityId! } });
        if (p && p.status === 'DRAFT') {
          await this.products.archive(p.id, actorId, {});
          archived++;
        } else kept++;
      } else {
        const p = await this.prisma.partner.findUnique({ where: { id: r.entityId! } });
        if (p && p.status === 'DRAFT') {
          await this.partners.transition(p.id, 'ARCHIVED', actorId, {});
          archived++;
        } else kept++;
      }
    }
    await this.prisma.importJob.update({ where: { id: jobId }, data: { status: 'ROLLED_BACK' } });
    await this.audit.record({
      actorId,
      action: 'import.rolled_back',
      entityType: 'import',
      entityId: jobId,
      metadata: { archived, keptBecauseProgressed: kept },
    });
    return { archived, keptBecauseProgressed: kept };
  }

  /**
   * Rate-card rollback: deletes the slabs this import created and re-opens the version they replaced
   * (only where the replaced slab ended exactly when the rolled-back slab started). Already-written
   * rate_snapshots are immutable history and stay.
   */
  private async rollbackSlabs(jobId: string, actorId: string, rows: { entityId: string | null }[]) {
    const slabs = await this.prisma.loanRateSlab.findMany({
      where: { id: { in: rows.map((r) => r.entityId!) } },
    });
    let removed = 0;
    let reopened = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const s of slabs) {
        await tx.loanRateSlab.delete({ where: { id: s.id } });
        removed++;
        const prev = await tx.loanRateSlab.updateMany({
          where: {
            productId: s.productId,
            version: { lt: s.version },
            status: { in: ['ACTIVE', 'RETIRED'] },
            effectiveTo: s.effectiveFrom,
          },
          data: { status: 'ACTIVE', effectiveTo: null },
        });
        reopened += prev.count;
      }
    });
    await this.prisma.importJob.update({ where: { id: jobId }, data: { status: 'ROLLED_BACK' } });
    this.catalogEvents.changed();
    await this.audit.record({
      actorId,
      action: 'import.rolled_back',
      entityType: 'import',
      entityId: jobId,
      metadata: { slabsRemoved: removed, previousSlabsReopened: reopened },
    });
    return { archived: removed, keptBecauseProgressed: 0, reopened };
  }

  /** row,status,errors first (stable for existing consumers), then the original cells so the file can be fixed and re-uploaded. */
  async errorsCsv(jobId: string): Promise<string> {
    const job = await this.prisma.importJob.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException();
    const rows = await this.prisma.importRow.findMany({
      where: { jobId, status: { in: ['INVALID', 'DUPLICATE', 'FAILED'] } },
      orderBy: { rowNumber: 'asc' },
      take: MAX_ROWS,
    });
    const wanted = new Set(rows.map((r) => r.rowNumber));
    let header: string[] = [];
    const cells = new Map<number, string[]>();
    if (wanted.size) {
      try {
        const buf = await this.storage.get(job.storageKey);
        const parser = parse(buf, {
          bom: true,
          skip_empty_lines: true,
          trim: true,
          relax_column_count: false,
          max_record_size: 50_000,
          to: MAX_ROWS + 2,
        });
        let n = 0;
        for await (const rec of parser) {
          n++;
          if (n === 1) header = rec as string[];
          else if (wanted.has(n)) cells.set(n, rec as string[]);
        }
      } catch {
        // original file unreadable: fall back to the three summary columns
        header = [];
      }
    }
    return (
      csvRow(['row', 'status', 'errors', ...header]) +
      rows
        .map((r) =>
          csvRow([
            r.rowNumber,
            r.status,
            (r.errors as string[]).join(' | '),
            ...(header.length ? (cells.get(r.rowNumber) ?? []) : []),
          ]),
        )
        .join('')
    );
  }
}
