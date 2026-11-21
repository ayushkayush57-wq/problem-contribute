import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { validateCategoryDetails } from '../products/category-schemas';
import { AuditFinding, auditProduct, contradictions, RULES } from './audit-rules';
import { columnsFor, ColumnSpec, Family, provenanceKey } from './column-specs';
import {
  catalogueAverage,
  ProductScore,
  SCORE_INCLUDE,
  ScoredProduct,
  scoreProduct,
  SourceEntry,
  SourceMap,
} from './completeness';
import { formatValue, parseInput } from './field-codec';

interface Ctx {
  ip?: string;
  requestId?: string;
}

export interface SourceInput {
  url?: string;
  fact?: string;
  year?: number;
  note?: string;
}

const familyOf = (p: ScoredProduct): Family =>
  p.category.vertical === 'LOAN' ? 'loan' : 'insurance';

/** JSON-safe copy (BigInt -> string) for audit metadata. */
const jsonSafe = (v: unknown): Prisma.InputJsonValue =>
  JSON.parse(
    JSON.stringify(v ?? null, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)),
  ) as Prisma.InputJsonValue;

@Injectable()
export class CatalogDataService {
  private colCache = new Map<string, ColumnSpec[]>();
  private scoreCache: { at: number; data: ScoredEntry[] } | null = null;
  private static readonly SCORE_TTL_MS = 15_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: CatalogEvents,
  ) {
    // any catalogue write (here or in the full editor) invalidates the memoised scores
    events.onChange(() => {
      this.scoreCache = null;
    });
  }

  columns(p: ScoredProduct): ColumnSpec[] {
    const k = `${familyOf(p)}:${p.category.key}`;
    let c = this.colCache.get(k);
    if (!c) this.colCache.set(k, (c = columnsFor(familyOf(p), p.category.key)));
    return c;
  }

  // ───────────────────────────── scoring ─────────────────────────────

  /**
   * Scores every non-archived product. Memoised for a few seconds and busted on any catalogue write; the catalogue
   * is read in id-ordered pages of 200 (keyset, not OFFSET) so memory stays flat as it grows.
   */
  private async scoreAll(): Promise<ScoredEntry[]> {
    if (this.scoreCache && Date.now() - this.scoreCache.at < CatalogDataService.SCORE_TTL_MS)
      return this.scoreCache.data;
    const out: ScoredEntry[] = [];
    let after: string | undefined;
    for (;;) {
      const rows = await this.prisma.product.findMany({
        where: { status: { not: 'ARCHIVED' } },
        include: SCORE_INCLUDE,
        orderBy: { id: 'asc' },
        take: 200,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      if (!rows.length) break;
      for (const p of rows) out.push({ p, score: scoreProduct(this.columns(p), p) });
      after = rows[rows.length - 1]!.id;
      if (rows.length < 200) break;
    }
    this.scoreCache = { at: Date.now(), data: out };
    return out;
  }

  async completeness(q: {
    family?: Family;
    category?: string;
    search?: string;
    maxPct?: number;
    page: number;
    pageSize: number;
  }) {
    let all = await this.scoreAll();
    if (q.family) all = all.filter((e) => familyOf(e.p) === q.family);
    if (q.category) all = all.filter((e) => e.p.category.key === q.category);
    const base = all; // averages are over the filtered set before search/maxPct narrow the list
    let rows = all;
    if (q.search) {
      const s = q.search.toLowerCase();
      rows = rows.filter((e) => e.p.name.toLowerCase().includes(s) || e.p.slug.includes(s));
    }
    if (q.maxPct !== undefined) rows = rows.filter((e) => e.score.pct <= q.maxPct!);
    // lowest score first; id as tiebreaker so equal scores keep a stable order between pages
    rows = [...rows].sort((a, b) => a.score.pct - b.score.pct || a.p.id.localeCompare(b.p.id));
    const byCategory = new Map<string, { key: string; name: string; scores: number[] }>();
    for (const e of base) {
      const c = byCategory.get(e.p.category.key) ?? {
        key: e.p.category.key,
        name: e.p.category.name,
        scores: [],
      };
      c.scores.push(e.score.pct);
      byCategory.set(e.p.category.key, c);
    }
    const start = (q.page - 1) * q.pageSize;
    return {
      data: rows.slice(start, start + q.pageSize).map((e) => ({
        id: e.p.id,
        slug: e.p.slug,
        name: e.p.name,
        status: e.p.status,
        isSample: e.p.isSample,
        category: { key: e.p.category.key, name: e.p.category.name },
        provider: e.p.partner.displayName,
        pct: e.score.pct,
        filled: e.score.filled,
        total: e.score.total,
        byGroup: e.score.byGroup,
        unsourced: e.score.rows.filter((r) => r.sourced === false).length,
      })),
      meta: {
        total: rows.length,
        page: q.page,
        pageSize: q.pageSize,
        catalogueAveragePct: catalogueAverage(base.map((e) => e.score)),
        productCount: base.length,
        categories: [...byCategory.values()]
          .map((c) => ({
            key: c.key,
            name: c.name,
            products: c.scores.length,
            averagePct: catalogueAverage(c.scores.map((pct) => ({ pct }))),
          }))
          .sort((a, b) => a.key.localeCompare(b.key)),
      },
    };
  }

  private async loadScored(id: string): Promise<ScoredProduct> {
    const p = await this.prisma.product.findUnique({ where: { id }, include: SCORE_INCLUDE });
    if (!p) throw new NotFoundException();
    return p;
  }

  async fields(id: string) {
    const p = await this.loadScored(id);
    const cols = this.columns(p);
    const score = scoreProduct(cols, p);
    const sources = (p.fieldSources ?? {}) as SourceMap;
    return {
      product: {
        id: p.id,
        slug: p.slug,
        name: p.name,
        status: p.status,
        version: p.version,
        isSample: p.isSample,
        category: { key: p.category.key, name: p.category.name, vertical: p.category.vertical },
        provider: p.partner.displayName,
        editable: p.status === 'DRAFT' || p.status === 'IN_REVIEW',
      },
      score: { pct: score.pct, filled: score.filled, total: score.total, byGroup: score.byGroup },
      fields: score.rows.map((r, i) => {
        const c = cols[i]!;
        return {
          key: r.key,
          provenanceKey: r.provenanceKey,
          label: r.label,
          group: r.group,
          sheet: r.sheet,
          type: r.type,
          scored: r.scored,
          filled: r.filled,
          value: formatValue(c, r.value),
          regulated: r.regulated,
          needsYear: c.needsYear ?? false,
          sourced: r.sourced,
          source: sources[provenanceKey(c)] ?? null,
          example: r.example,
          unit: c.unit ?? null,
          options: c.options ?? null,
          zeroOk: c.zeroOk ?? false,
          editable: c.type !== 'rows' || c.target.model === 'InsuranceRider',
          note: c.note ?? null,
        };
      }),
    };
  }

  // ───────────────────────────── field edit ─────────────────────────────

  async setField(
    id: string,
    key: string,
    raw: unknown,
    source: SourceInput | undefined,
    expectedVersion: number | undefined,
    actor: string,
    ctx: Ctx,
  ) {
    const cur = await this.loadScored(id);
    if (cur.status !== 'DRAFT' && cur.status !== 'IN_REVIEW')
      throw new ConflictException({
        code: 'REVISE_REQUIRED',
        message: `Product is ${cur.status}. Revise it (this takes it off the public site until it is published again) before editing.`,
      });
    if (expectedVersion !== undefined && expectedVersion !== cur.version)
      throw new ConflictException({
        code: 'VERSION_CONFLICT',
        message: 'Someone else changed this product. Reload to see their change.',
        currentVersion: cur.version,
      });
    const col = this.columns(cur).find((c) => c.key === key);
    if (!col) throw new NotFoundException(`unknown column ${key}`);
    const parsed = parseInput(col, raw);
    if (!parsed.ok) throw new BadRequestException({ message: parsed.error, key });
    const value = parsed.value;

    // Regulated figure: no value without its source. A sample product may carry a note instead of a URL, because
    // its figures are invented and a URL would be a lie; real products always need the URL (and year where required).
    if (col.regulated && value !== null) {
      const hasUrl = !!source?.url && /^https?:\/\//.test(source.url);
      if (!hasUrl && !(cur.isSample && source?.note))
        throw new BadRequestException({ message: 'A regulated figure needs a source URL', key });
      if (col.needsYear && typeof source?.year !== 'number')
        throw new BadRequestException({
          message: 'This figure must carry the year it describes',
          key,
        });
    }

    await this.prisma.$transaction((tx) =>
      this.applyChanges(tx, cur, [{ col, value, source }], actor, ctx),
    );
    this.events.changed();
    return this.fields(id);
  }

  /**
   * Writes one or more parsed field changes to one product inside the caller's transaction: one version bump,
   * one provenance merge, one audit row per field (before/after). Shared by the single-field editor and the
   * workbook import so both obey identical rules.
   */
  async applyChanges(
    tx: Prisma.TransactionClient,
    cur: ScoredProduct,
    changes: { col: ColumnSpec; value: unknown; source?: SourceInput }[],
    actor: string,
    ctx: Ctx,
  ): Promise<void> {
    const version = cur.version + 1;
    const nextSources: SourceMap = { ...((cur.fieldSources ?? {}) as SourceMap) };
    const audits: { col: ColumnSpec; before: string; after: string; source?: SourceInput }[] = [];
    for (const { col, value, source } of changes) {
      const srcKey = provenanceKey(col);
      audits.push({
        col,
        before: formatValue(col, scoreProduct([col], cur).rows[0]!.value),
        after: formatValue(col, value),
        source,
      });
      if (value === null) delete nextSources[srcKey];
      else if (source && (source.url || source.note || source.fact || source.year !== undefined))
        nextSources[srcKey] = {
          ...source,
          by: actor,
          at: new Date().toISOString(),
        } satisfies SourceEntry;
      await this.write(tx, cur, col, value);
    }
    await tx.product.update({
      where: { id: cur.id },
      data: {
        updatedBy: actor,
        version,
        // same rule as the full editor: any edit sends an in-review product back to draft
        status: 'DRAFT',
        submittedBy: null,
        publishAt: null,
        fieldSources: jsonSafe(nextSources),
      },
    });
    const fresh = await tx.product.findUniqueOrThrow({
      where: { id: cur.id },
      include: SCORE_INCLUDE,
    });
    // a save must not create a contradiction (a minimum above its maximum); throwing rolls the transaction back
    const touched = new Set(
      changes.map((c) =>
        c.col.target.model === 'Product' ? '' : (c.col.target as { field: string }).field,
      ),
    );
    const bad = contradictions(fresh).filter((c) => c.fields.some((f) => touched.has(f)));
    if (bad.length)
      throw new BadRequestException({ message: bad[0]!.detail, key: changes[0]!.col.key });
    for (const a of audits)
      await this.audit.record(
        {
          actorId: actor,
          action: 'product.field_set',
          entityType: 'product',
          entityId: cur.id,
          metadata: jsonSafe({
            key: a.col.key,
            label: a.col.label,
            before: a.before,
            after: a.after,
            source: a.source ?? null,
            version,
          }),
          ...ctx,
        },
        tx,
      );
  }

  private async write(
    tx: Prisma.TransactionClient,
    p: ScoredProduct,
    col: ColumnSpec,
    value: unknown,
  ) {
    const t = col.target;
    const db = this.dbValue(col, value);
    switch (t.model) {
      case 'Product':
        await tx.product.update({
          where: { id: p.id },
          data: { [t.field]: db } as Prisma.ProductUpdateInput,
        });
        return;
      case 'LoanProductDetails':
      case 'InsuranceProductDetails': {
        const has = t.model === 'LoanProductDetails' ? p.loan : p.insurance;
        if (!has)
          throw new ConflictException(
            `This product has no ${t.model === 'LoanProductDetails' ? 'loan' : 'insurance'} details yet; save them in the full editor first.`,
          );
        let data: Record<string, unknown>;
        if ('jsonKey' in t) {
          const merged = { ...((has.categoryDetails ?? {}) as Record<string, unknown>) };
          if (value === null) delete merged[t.jsonKey];
          else merged[t.jsonKey] = value;
          const r = validateCategoryDetails(p.category.key, p.category.vertical, merged);
          if (!r.ok) throw new BadRequestException({ message: r.errors[0], key: col.key });
          data = { categoryDetails: r.value };
          // Keep the in-memory product in step: a batch (workbook row) writes several keys of this one JSON column
          // in turn, and each merge must start from the previous result, not from the original (lost update).
          (has as { categoryDetails: unknown }).categoryDetails = r.value;
        } else data = { [t.field]: db };
        if (t.model === 'LoanProductDetails')
          await tx.loanProductDetails.update({
            where: { productId: p.id },
            data: data as Prisma.LoanProductDetailsUpdateInput,
          });
        else
          await tx.insuranceProductDetails.update({
            where: { productId: p.id },
            data: data as Prisma.InsuranceProductDetailsUpdateInput,
          });
        return;
      }
      case 'ProductAttribute':
        await tx.productAttribute.deleteMany({ where: { productId: p.id, key: t.attributeKey } });
        if (value !== null)
          await tx.productAttribute.create({
            data: { productId: p.id, key: t.attributeKey, valueText: String(value) },
          });
        return;
      case 'InsuranceRider': {
        await tx.insuranceRider.deleteMany({ where: { productId: p.id } });
        const rows = (value ?? []) as { key: string; label: string; premiumNote: string | null }[];
        if (rows.length)
          await tx.insuranceRider.createMany({
            data: rows.map((r, i) => ({
              productId: p.id,
              key: r.key,
              label: r.label,
              premiumNote: r.premiumNote,
              sortOrder: i,
            })),
          });
        return;
      }
      default:
        throw new BadRequestException('the fee schedule is edited in the full product editor');
    }
  }

  /** Canonical parsed value to the Prisma column type: paise to BigInt, dates to Date, null for "not published". */
  private dbValue(col: ColumnSpec, v: unknown): unknown {
    if (v === null)
      return col.type === 'list' || col.type === 'intlist' ? [] : col.type === 'faqs' ? [] : null;
    if (col.type === 'money') return BigInt(v as number);
    if (col.type === 'date') return new Date(v as string);
    return v;
  }

  // ───────────────────────────── audit, change log, impact ─────────────────────────────

  async dataAudit(q: { rule?: string; family?: Family; page: number; pageSize: number }) {
    let all = await this.scoreAll();
    if (q.family) all = all.filter((e) => familyOf(e.p) === q.family);
    let findings: AuditFinding[] = all.flatMap((e) => auditProduct(e.p));
    // category-level rule: a category with no products at all
    const cats = await this.prisma.productCategory.findMany({
      where: { active: true },
      select: { id: true, key: true, name: true, vertical: true },
    });
    const counts = await this.prisma.product.groupBy({
      by: ['categoryId'],
      where: { status: { not: 'ARCHIVED' } },
      _count: { _all: true },
    });
    const have = new Set(counts.map((c) => c.categoryId));
    for (const c of cats)
      if (!have.has(c.id))
        findings.push({
          rule: 'category_empty',
          severity: RULES.category_empty!.severity,
          productId: '',
          productName: c.name,
          slug: c.key,
          detail: `Category "${c.name}" has no products`,
        });
    const summary = Object.entries(RULES).map(([rule, r]) => ({
      rule,
      label: r.label,
      severity: r.severity,
      count: findings.filter((f) => f.rule === rule).length,
    }));
    if (q.rule) findings = findings.filter((f) => f.rule === q.rule);
    findings.sort((a, b) =>
      a.severity === b.severity ? a.slug.localeCompare(b.slug) : a.severity === 'error' ? -1 : 1,
    );
    const start = (q.page - 1) * q.pageSize;
    return {
      data: findings.slice(start, start + q.pageSize),
      meta: { total: findings.length, page: q.page, pageSize: q.pageSize, summary },
    };
  }

  async changeLog(q: { productId?: string; page: number; pageSize: number }) {
    const where: Prisma.AuditLogWhereInput = {
      action: 'product.field_set',
      ...(q.productId ? { entityId: q.productId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    const ids = [...new Set(rows.map((r) => r.entityId).filter((x): x is string => !!x))];
    const prods = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, slug: true },
    });
    const users = await this.prisma.user.findMany({
      where: {
        id: { in: [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))] },
      },
      select: { id: true, email: true },
    });
    return {
      data: rows.map((r) => ({
        id: r.id.toString(),
        at: r.createdAt,
        by: users.find((u) => u.id === r.actorId)?.email ?? null,
        product: prods.find((x) => x.id === r.entityId) ?? null,
        change: r.metadata,
      })),
      meta: { total, page: q.page, pageSize: q.pageSize },
    };
  }

  /**
   * Which public pages an edit to this column will change. Honest about the case where it changes none:
   * a product that is not publicly visible (draft, sample, disabled) changes no public page.
   */
  async impact(id: string, key: string) {
    const p = await this.loadScored(id);
    const col = this.columns(p).find((c) => c.key === key);
    if (!col) throw new NotFoundException(`unknown column ${key}`);
    const visible =
      p.status === 'PUBLISHED' &&
      p.enabled &&
      !p.isSample &&
      p.partner.status === 'APPROVED' &&
      p.category.active;
    const pages: { url: string; reason: string }[] = [];
    const reasons: string[] = [];
    if (!visible) {
      reasons.push(
        p.isSample
          ? 'This is a sample product: it is never shown publicly.'
          : p.status !== 'PUBLISHED'
            ? `Product is ${p.status}: not shown publicly until it is published.`
            : 'Product is hidden from public pages (disabled, provider not approved or category inactive).',
      );
    } else {
      const r = col.readBy;
      if (
        col.target.model === 'Product' &&
        (col.target.field === 'metaTitle' || col.target.field === 'metaDescription')
      )
        pages.push({ url: `/products/${p.slug}`, reason: 'page title / description' });
      else if (r.includes('page') || 'jsonKey' in col.target)
        pages.push({ url: `/products/${p.slug}`, reason: 'product page' });
      if (r.includes('page'))
        pages.push({
          url: `/category/${p.category.key}`,
          reason: 'category listing card (if the field is on the card)',
        });
      if (r.includes('engine'))
        pages.push({ url: '/eligibility', reason: 'eligibility results and comparison ranking' });
      if (r.includes('chatbot'))
        pages.push({
          url: '(chatbot)',
          reason: 'chatbot answers, after the next knowledge reindex',
        });
      if (!pages.length)
        reasons.push(
          'No public page, engine or the chatbot reads this field yet: saving it changes nothing public.',
        );
    }
    return { data: { key, label: col.label, visible, pages, reasons } };
  }
}

interface ScoredEntry {
  p: ScoredProduct;
  score: ProductScore;
}
