import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { columnsFor, ColumnSpec, Family, provenanceKey } from './column-specs';
import { SCORE_INCLUDE, ScoredProduct, scoreProduct, SourceMap } from './completeness';
import { CatalogDataService, SourceInput } from './catalog-data.service';
import { formatValue, parseInput } from './field-codec';

interface Ctx {
  ip?: string;
  requestId?: string;
}
export interface RowError {
  sheet: string;
  row: number;
  column: string;
  slug: string;
  problem: string;
}
export interface ChangePreview {
  slug: string;
  key: string;
  label: string;
  before: string;
  after: string;
}
export interface ImportReport {
  dryRun: boolean;
  applied: boolean;
  rowsRead: number;
  products: number;
  changes: number;
  errors: RowError[];
  preview: ChangePreview[];
}

/** Thrown to roll a transaction back after a dry run or a failed validation. Never escapes this service. */
class Rollback extends Error {}

const CLEAR = '[clear]';
const SHEETS = ['Copy', 'Structured'] as const;
const HEADER_ROWS = 3; // labels, keys, format examples; data starts on row 4

/** One cell's value as plain text, whatever ExcelJS hands back (rich text, hyperlinks, formulas, dates). */
function cellText(v: ExcelJS.CellValue): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as unknown as Record<string, unknown>;
    if (Array.isArray(o.richText))
      return (o.richText as { text: string }[]).map((r) => r.text).join('');
    if ('result' in o) return cellText(o.result as ExcelJS.CellValue);
    if (typeof o.text === 'string') return o.text;
    return null;
  }
  const s = String(v);
  return s.trim() === '' ? null : s;
}

@Injectable()
export class WorkbookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: CatalogDataService,
  ) {}

  private family(vertical: string): Family {
    return vertical === 'LOAN' ? 'loan' : 'insurance';
  }

  /** Template for one category; with `withData` it is also a full export of today's values (round-trips on import). */
  async template(categoryKey: string, withData: boolean): Promise<Buffer> {
    const cat = await this.prisma.productCategory.findUnique({ where: { key: categoryKey } });
    if (!cat) throw new NotFoundException(`unknown category ${categoryKey}`);
    const family = this.family(cat.vertical);
    const products: ScoredProduct[] = withData
      ? await this.prisma.product.findMany({
          where: { categoryId: cat.id, status: { not: 'ARCHIVED' } },
          include: SCORE_INCLUDE,
          orderBy: { slug: 'asc' },
        })
      : [];

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Fincaploan admin';
    const readme = wb.addWorksheet('Read me');
    [
      `Product data workbook: ${cat.name}`,
      'One row per product, matched by the slug in column A. Row 1 is the label, row 2 the column key, row 3 a FORMAT example (not a real figure).',
      'Money is whole paise (INR x 100). Percentages are whole basis points (10.5% = 1050). Lists: one item per line inside the cell.',
      'FAQs: one "question | answer" pair per line.',
      'An empty cell leaves the field unchanged. To record "not published", type [clear]. Never type 0 to mean unknown.',
      'Regulated figures (anything numeric) need a source URL on the Sources sheet: slug, key, url (and year for claim-settlement, solvency, incurred-claim).',
      'Upload with "dry run" first: it validates every cell and writes nothing. An upload with any error is refused as a whole.',
    ].forEach((t) => readme.addRow([t]));
    readme.getColumn(1).width = 140;

    for (const sheet of SHEETS) {
      const cols = columnsFor(family, categoryKey, sheet === 'Copy' ? 'copy' : 'structured').filter(
        (c) => c.type !== 'rows',
      );
      const ws = wb.addWorksheet(sheet, {
        views: [{ state: 'frozen', xSplit: 1, ySplit: HEADER_ROWS }],
      });
      ws.addRow(['Slug', ...cols.map((c) => c.label)]);
      ws.addRow(['slug', ...cols.map((c) => c.key)]);
      ws.addRow(['(format example, not a real figure)', ...cols.map((c) => c.example)]);
      ws.getRow(1).font = { bold: true };
      ws.getRow(2).font = { color: { argb: 'FF8896AB' }, size: 9 };
      ws.getRow(3).font = { italic: true, color: { argb: 'FF8896AB' } };
      ws.getColumn(1).width = 34;
      cols.forEach((_, i) => (ws.getColumn(i + 2).width = 26));
      for (const p of products) {
        const rows = scoreProduct(cols, p).rows;
        ws.addRow([
          p.slug,
          ...rows.map((r, i) => (r.filled ? formatValue(cols[i]!, r.value) : '')),
        ]);
      }
      ws.eachRow((row) => row.eachCell((c) => (c.alignment = { wrapText: true, vertical: 'top' })));
    }

    const src = wb.addWorksheet('Sources');
    src.addRow(['slug', 'key', 'url', 'fact', 'year', 'note']);
    src.getRow(1).font = { bold: true };
    for (const p of products)
      for (const [k, v] of Object.entries((p.fieldSources ?? {}) as SourceMap))
        src.addRow([p.slug, k, v.url ?? '', v.fact ?? '', v.year ?? '', v.note ?? '']);
    [34, 40, 50, 30, 8, 40].forEach((w, i) => (src.getColumn(i + 1).width = w));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  async importWorkbook(
    buf: Buffer,
    dryRun: boolean,
    actor: string,
    ctx: Ctx,
  ): Promise<ImportReport> {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    } catch {
      throw new BadRequestException('not a readable .xlsx workbook');
    }
    const errors: RowError[] = [];
    const err = (sheet: string, row: number, column: string, slug: string, problem: string) =>
      errors.push({ sheet, row, column, slug, problem });

    // 1. Sources sheet: (slug,key) -> source
    const sources = new Map<string, SourceInput>();
    const srcWs = wb.getWorksheet('Sources');
    srcWs?.eachRow((row, n) => {
      if (n === 1) return;
      const slug = cellText(row.getCell(1).value);
      const key = cellText(row.getCell(2).value);
      if (!slug || !key) return;
      const yearRaw = cellText(row.getCell(5).value);
      const year = yearRaw ? Number(yearRaw) : undefined;
      if (yearRaw && !Number.isInteger(year))
        return err('Sources', n, 'year', slug, 'year must be a whole number');
      sources.set(`${slug}\u0000${key}`, {
        url: cellText(row.getCell(3).value) ?? undefined,
        fact: cellText(row.getCell(4).value) ?? undefined,
        year,
        note: cellText(row.getCell(6).value) ?? undefined,
      });
    });

    // 2. Data sheets: slug -> raw cells, remembering where each came from for the error report
    type Cell = { sheet: string; row: number; colLetter: string; key: string; raw: string };
    const bySlug = new Map<string, Cell[]>();
    let rowsRead = 0;
    for (const sheet of SHEETS) {
      const ws = wb.getWorksheet(sheet);
      if (!ws) {
        err(sheet, 0, '', '', `sheet "${sheet}" is missing`);
        continue;
      }
      const keys: string[] = [];
      ws.getRow(2).eachCell({ includeEmpty: false }, (c, i) => (keys[i] = cellText(c.value) ?? ''));
      if (keys[1] !== 'slug') {
        err(sheet, 2, 'A', '', 'row 2 must hold the column keys, starting with "slug"');
        continue;
      }
      ws.eachRow((row, n) => {
        if (n <= HEADER_ROWS) return;
        const slug = cellText(row.getCell(1).value);
        if (!slug) return;
        rowsRead += 1;
        row.eachCell({ includeEmpty: false }, (c, i) => {
          if (i === 1 || !keys[i]) return;
          const raw = cellText(c.value);
          if (raw === null) return; // empty cell = unchanged
          const list = bySlug.get(slug) ?? [];
          list.push({
            sheet,
            row: n,
            colLetter: c.address.replace(/\d+/g, ''),
            key: keys[i]!,
            raw,
          });
          bySlug.set(slug, list);
        });
      });
    }

    const preview: ChangePreview[] = [];
    let changes = 0;
    const touchedProducts = new Set<string>();

    const run = async (tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0]) => {
      for (const [slug, cells] of bySlug) {
        const cur = await tx.product.findUnique({ where: { slug }, include: SCORE_INCLUDE });
        if (!cur) {
          for (const c of cells)
            err(c.sheet, c.row, c.colLetter, slug, 'no product with this slug');
          continue;
        }
        const cols = this.data.columns(cur);
        const planned: { col: ColumnSpec; value: unknown; source?: SourceInput }[] = [];
        for (const c of cells) {
          const col = cols.find((x) => x.key === c.key);
          if (!col) {
            err(
              c.sheet,
              c.row,
              c.colLetter,
              slug,
              `column ${c.key} does not apply to ${cur.category.key}`,
            );
            continue;
          }
          const parsed =
            c.raw.trim() === CLEAR ? ({ ok: true, value: null } as const) : parseInput(col, c.raw);
          if (!parsed.ok) {
            err(c.sheet, c.row, c.colLetter, slug, `${col.label}: ${parsed.error}`);
            continue;
          }
          const before = scoreProduct([col], cur).rows[0]!.value;
          if (formatValue(col, before) === formatValue(col, parsed.value)) continue; // unchanged
          const source = sources.get(`${slug}\u0000${provenanceKey(col)}`);
          if (col.regulated && parsed.value !== null) {
            const hasUrl = !!source?.url && /^https?:\/\//.test(source.url);
            const existing = ((cur.fieldSources ?? {}) as SourceMap)[provenanceKey(col)];
            if (!hasUrl && !existing?.url && !(cur.isSample && (source?.note || existing?.note)))
              err(
                c.sheet,
                c.row,
                c.colLetter,
                slug,
                `${col.label}: a regulated figure needs a source URL on the Sources sheet (key ${provenanceKey(col)})`,
              );
            else if (col.needsYear && typeof (source?.year ?? existing?.year) !== 'number')
              err(
                c.sheet,
                c.row,
                c.colLetter,
                slug,
                `${col.label}: must carry the year it describes (Sources sheet)`,
              );
          }
          planned.push({ col, value: parsed.value, source });
          if (preview.length < 300)
            preview.push({
              slug,
              key: col.key,
              label: col.label,
              before: formatValue(col, before),
              after: formatValue(col, parsed.value),
            });
        }
        if (!planned.length) continue; // nothing differs: an untouched, un-revised product is not an error
        if (cur.status !== 'DRAFT' && cur.status !== 'IN_REVIEW') {
          err(
            cells[0]!.sheet,
            cells[0]!.row,
            'A',
            slug,
            `product is ${cur.status}; revise it before importing changes`,
          );
          continue;
        }
        try {
          await this.data.applyChanges(tx, cur, planned, actor, ctx);
          changes += planned.length;
          touchedProducts.add(slug);
        } catch (e) {
          const msg =
            e instanceof BadRequestException
              ? ((e.getResponse() as { message?: string }).message ?? e.message)
              : e instanceof Error
                ? e.message
                : String(e);
          err(cells[0]!.sheet, cells[0]!.row, 'A', slug, String(msg));
        }
      }
      // All-or-nothing: a dry run, or any error at all, rolls the whole import back so the catalogue is never half changed.
      if (dryRun || errors.length) throw new Rollback();
    };

    try {
      await this.prisma.$transaction(run, { timeout: 120_000, maxWait: 10_000 });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    }
    const applied = !dryRun && errors.length === 0;
    return { dryRun, applied, rowsRead, products: touchedProducts.size, changes, errors, preview };
  }
}
