import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import ExcelJS from 'exceljs';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FigureService } from '../products/figure.service';
import { CatalogQueries } from '../products/catalog.public';
import { SettingsService } from '../settings/settings.service';
import { figuresIn, rewriteFigures } from './figures';
import { insertInternalLink, internalLinkCount } from './seo.links';
import { CODES, parseHtml } from './seo.rules';
import { JOBS, SeoService } from './seo.service';

interface Ctx {
  ip?: string;
  requestId?: string;
}

/** Cut at a word boundary so a proposal never ends mid-word. Shorter text is returned unchanged. */
export function fit(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 20)).replace(/[\s,;:|-]+$/, '')}…`;
}

const CONTENT_FIELDS = [
  'title',
  'excerpt',
  'bodyMarkdown',
  'metaTitle',
  'metaDescription',
] as const;
const PRODUCT_FIELDS = ['summary', 'description', 'metaTitle', 'metaDescription'] as const;

@Injectable()
export class SeoContentService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seo: SeoService,
    private readonly figures: FigureService,
    private readonly catalog: CatalogQueries,
    private readonly audit: AuditService,
    private readonly events: CatalogEvents,
    private readonly settings: SettingsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.seo.handlers.figures_check = () => this.figuresCheck();
    this.seo.handlers.competitor_refresh = () => this.refreshCompetitors();
    this.seo.handlers.pagespeed = () => this.runPageSpeed();
    this.seo.handlers.weekly_report = () => this.overview();
  }

  // ───────────────────────────── quoted figures ─────────────────────────────

  private async storeRows() {
    const has = (f: string) => ({ [f]: { contains: '[[fig:' } });
    const [content, products] = await Promise.all([
      this.prisma.contentPage.findMany({
        where: { OR: CONTENT_FIELDS.map(has) as Prisma.ContentPageWhereInput[] },
        select: {
          id: true,
          slug: true,
          title: true,
          excerpt: true,
          bodyMarkdown: true,
          metaTitle: true,
          metaDescription: true,
        },
      }),
      this.prisma.product.findMany({
        where: { OR: PRODUCT_FIELDS.map(has) as Prisma.ProductWhereInput[] },
        select: {
          id: true,
          slug: true,
          summary: true,
          description: true,
          metaTitle: true,
          metaDescription: true,
        },
      }),
    ]);
    return { content, products };
  }

  /** Every place a quoted figure lives, with its stored value against the live one. */
  async figuresStats() {
    const live = await this.figures.live();
    const { content, products } = await this.storeRows();
    const rows: {
      store: string;
      id: string;
      label: string;
      field: string;
      name: string;
      stored: string;
      live: string | null;
      stale: boolean;
      unknown: boolean;
    }[] = [];
    const scan = (
      store: string,
      id: string,
      label: string,
      rec: Record<string, string | null>,
      fields: readonly string[],
    ) => {
      for (const field of fields)
        for (const f of figuresIn(rec[field] ?? ''))
          rows.push({
            store,
            id,
            label,
            field,
            name: f.name,
            stored: f.stored,
            live: live[f.name] ?? null,
            stale: live[f.name] !== undefined && live[f.name] !== f.stored,
            unknown: live[f.name] === undefined,
          });
    };
    for (const c of content) scan('content', c.id, `/${c.slug}`, c, CONTENT_FIELDS);
    for (const p of products) scan('product', p.id, `/products/${p.slug}`, p, PRODUCT_FIELDS);
    return {
      live,
      quoted: rows.length,
      stale: rows.filter((r) => r.stale).length,
      unknown: rows.filter((r) => r.unknown).length,
      rows,
    };
  }

  /**
   * The correction pass over EVERY store that holds copy: body, excerpt, title and the meta title/description of both
   * content pages and products. Dry run by default. Idempotent, and it reports every token that matched nothing.
   */
  async figuresCorrect(apply: boolean, actor: string | null, ctx: Ctx) {
    const live = await this.figures.live();
    const { content, products } = await this.storeRows();
    let changed = 0;
    const unknown: { store: string; id: string; field: string; name: string }[] = [];
    const writes: (() => Promise<unknown>)[] = [];
    const pass = (
      store: 'content' | 'product',
      id: string,
      rec: Record<string, string | null>,
      fields: readonly string[],
    ) => {
      const data: Record<string, string> = {};
      for (const field of fields) {
        const v = rec[field];
        if (!v) continue;
        const r = rewriteFigures(v, live);
        for (const name of r.unknown) unknown.push({ store, id, field, name });
        if (r.changed) {
          changed += r.changed;
          data[field] = r.text;
        }
      }
      if (Object.keys(data).length)
        writes.push(() =>
          store === 'content'
            ? this.prisma.contentPage.update({
                where: { id },
                data: { ...data, ...(actor ? { updatedBy: actor } : {}) },
              })
            : this.prisma.product.update({
                where: { id },
                data: { ...data, ...(actor ? { updatedBy: actor } : {}) },
              }),
        );
    };
    for (const c of content) pass('content', c.id, c, CONTENT_FIELDS);
    for (const p of products) pass('product', p.id, p, PRODUCT_FIELDS);
    if (apply && writes.length) {
      await this.prisma.$transaction(async () => {
        for (const w of writes) await w();
      });
      await this.audit.record({
        actorId: actor,
        action: 'seo.figures_corrected',
        entityType: 'seo',
        metadata: { changed, records: writes.length },
        ...ctx,
      });
      this.figures.bust();
      this.events.changed();
    }
    return { applied: apply, changed, records: writes.length, unknown };
  }

  /** Daily job: raises an alert when stored figures have drifted or name a figure that does not exist. */
  async figuresCheck() {
    const s = await this.figuresStats();
    for (const [code, n, detail] of [
      [
        'figure_drift',
        s.stale,
        `${s.stale} quoted figure(s) in stored copy no longer match the live data (readers still see the live value; stored text and exports are out of date)`,
      ],
      [
        'figure_unknown',
        s.unknown,
        `${s.unknown} quoted figure(s) name a figure that does not exist`,
      ],
    ] as const) {
      if (!n) continue;
      if (!(await this.prisma.seoAlert.findFirst({ where: { code, dismissedAt: null } })))
        await this.prisma.seoAlert.create({ data: { code, detail } });
    }
    return { quoted: s.quoted, stale: s.stale, unknown: s.unknown };
  }

  // ───────────────────────────── suggestions: meta writer + internal links ─────────────────────────────

  /**
   * Proposes titles and descriptions drawn ONLY from text already on the entity (its name, summary, excerpt). Nothing is
   * invented, and nothing is applied: every proposal waits for a person.
   */
  async proposeMeta(): Promise<{ created: number }> {
    const site = this.env.SITE_NAME;
    let created = 0;
    const add = async (
      kind: string,
      targetType: 'product' | 'content',
      targetId: string,
      targetUrl: string,
      current: string | null,
      proposed: string,
      reason: string,
    ) => {
      if (current === proposed) return;
      const dupe = await this.prisma.seoSuggestion.findFirst({
        where: { kind, targetId, status: 'PENDING' },
      });
      if (dupe) return;
      await this.prisma.seoSuggestion.create({
        data: { kind, targetType, targetId, targetUrl, current, proposed, reason },
      });
      created += 1;
    };
    const products = await this.prisma.product.findMany({
      where: await this.catalog.visibleWhere(),
      select: {
        id: true,
        slug: true,
        name: true,
        summary: true,
        metaTitle: true,
        metaDescription: true,
      },
    });
    for (const p of products) {
      const url = `/products/${p.slug}`;
      if (!p.metaTitle || p.metaTitle.length > 60)
        await add(
          'meta_title',
          'product',
          p.id,
          url,
          p.metaTitle,
          fit(`${p.name} | ${site}`, 60),
          p.metaTitle ? 'Current title is over 60 characters' : 'No SEO title is set',
        );
      if ((!p.metaDescription || p.metaDescription.length > 160) && p.summary)
        await add(
          'meta_description',
          'product',
          p.id,
          url,
          p.metaDescription,
          fit(p.summary, 155),
          p.metaDescription
            ? 'Current description is over 160 characters'
            : 'No SEO description is set',
        );
    }
    const pages = await this.prisma.contentPage.findMany({
      where: { status: 'PUBLISHED', noindex: false },
      select: {
        id: true,
        slug: true,
        title: true,
        excerpt: true,
        metaTitle: true,
        metaDescription: true,
      },
    });
    for (const c of pages) {
      const url = `/${c.slug}`;
      if (!c.metaTitle || c.metaTitle.length > 60)
        await add(
          'meta_title',
          'content',
          c.id,
          url,
          c.metaTitle,
          fit(`${c.title} | ${site}`, 60),
          c.metaTitle ? 'Current title is over 60 characters' : 'No SEO title is set',
        );
      if ((!c.metaDescription || c.metaDescription.length > 160) && c.excerpt)
        await add(
          'meta_description',
          'content',
          c.id,
          url,
          c.metaDescription,
          fit(c.excerpt, 155),
          c.metaDescription
            ? 'Current description is over 160 characters'
            : 'No SEO description is set',
        );
    }
    return { created };
  }

  /** Suggests links from article text to products and categories it already mentions in plain text. */
  async proposeLinks(): Promise<{ created: number }> {
    const cap = (await this.settings.get<number>('seo.max_internal_links_per_page')) ?? 8;
    const where = await this.catalog.visibleWhere();
    const targets: { anchor: string; dest: string }[] = [
      ...(await this.prisma.product.findMany({ where, select: { name: true, slug: true } }))
        .filter((p) => p.name.length >= 8)
        .map((p) => ({ anchor: p.name, dest: `/products/${p.slug}` })),
      ...(
        await this.prisma.productCategory.findMany({
          where: { active: true },
          select: { name: true, key: true },
        })
      )
        .filter((c) => c.name.length >= 6)
        .map((c) => ({ anchor: c.name, dest: `/category/${c.key}` })),
    ];
    let created = 0;
    const pages = await this.prisma.contentPage.findMany({
      where: { status: 'PUBLISHED', noindex: false },
      select: { id: true, slug: true, bodyMarkdown: true },
    });
    for (const page of pages) {
      let md = page.bodyMarkdown;
      let perPage = 0;
      for (const t of targets) {
        if (perPage >= 3) break;
        const r = insertInternalLink(md, t.anchor, t.dest, cap);
        if (!r.inserted) continue;
        const dupe = await this.prisma.seoSuggestion.findFirst({
          where: {
            kind: 'internal_link',
            targetId: page.id,
            destination: t.dest,
            status: 'PENDING',
          },
        });
        md = r.text; // later proposals on this page assume the earlier ones were accepted, so the cap and duplicates hold
        perPage += 1;
        if (dupe) continue;
        await this.prisma.seoSuggestion.create({
          data: {
            kind: 'internal_link',
            targetType: 'content',
            targetId: page.id,
            targetUrl: `/${page.slug}`,
            current: null,
            proposed: `[${t.anchor}](${t.dest})`,
            anchor: t.anchor,
            destination: t.dest,
            reason: `Mentions "${t.anchor}" in plain text without linking to it`,
          },
        });
        created += 1;
      }
    }
    return { created };
  }

  listSuggestions(status: string | undefined, page: number, pageSize: number) {
    const where: Prisma.SeoSuggestionWhereInput = status ? { status } : {};
    return Promise.all([
      this.prisma.seoSuggestion.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.seoSuggestion.count({ where }),
    ]).then(([data, total]) => ({
      data,
      meta: { total, page, pageSize },
    }));
  }

  /** A human accepts or rejects. Accepting re-checks that the text has not changed since it was proposed. */
  async decideSuggestion(id: string, decision: 'apply' | 'reject', actor: string, ctx: Ctx) {
    const s = await this.prisma.seoSuggestion.findUnique({ where: { id } });
    if (!s) throw new NotFoundException();
    if (s.status !== 'PENDING') throw new ConflictException('Already decided');
    let change: { field: string; before: string | null; after: string } | null = null;
    if (decision === 'apply') {
      if (s.kind === 'internal_link') {
        const page = await this.prisma.contentPage.findUnique({ where: { id: s.targetId } });
        if (!page) throw new NotFoundException('page no longer exists');
        const cap = (await this.settings.get<number>('seo.max_internal_links_per_page')) ?? 8;
        const r = insertInternalLink(page.bodyMarkdown, s.anchor!, s.destination!, cap);
        if (!r.inserted) throw new ConflictException(`Cannot insert the link now: ${r.reason}`);
        if (page.status !== 'DRAFT' && page.status !== 'IN_REVIEW' && page.status !== 'PUBLISHED')
          throw new ConflictException('page is not editable');
        await this.prisma.contentPage.update({
          where: { id: page.id },
          data: { bodyMarkdown: r.text, updatedBy: actor, version: { increment: 1 } },
        });
        change = { field: 'bodyMarkdown', before: null, after: s.proposed };
      } else {
        const field = s.kind === 'meta_title' ? 'metaTitle' : 'metaDescription';
        const cur =
          s.targetType === 'product'
            ? await this.prisma.product.findUnique({
                where: { id: s.targetId },
                select: { metaTitle: true, metaDescription: true },
              })
            : await this.prisma.contentPage.findUnique({
                where: { id: s.targetId },
                select: { metaTitle: true, metaDescription: true },
              });
        if (!cur) throw new NotFoundException('target no longer exists');
        if ((cur[field] ?? null) !== (s.current ?? null))
          throw new ConflictException(
            'This text changed after the proposal was made; regenerate it',
          );
        const data = { [field]: s.proposed, updatedBy: actor };
        // Meta text carries no regulated figure, so it may change on a live product without sending it back to draft.
        if (s.targetType === 'product')
          await this.prisma.product.update({ where: { id: s.targetId }, data });
        else
          await this.prisma.contentPage.update({
            where: { id: s.targetId },
            data: { ...data, version: { increment: 1 } },
          });
        change = { field, before: s.current, after: s.proposed };
        if (s.targetType === 'product') this.events.changed();
      }
    }
    await this.prisma.seoSuggestion.update({
      where: { id },
      data: {
        status: decision === 'apply' ? 'APPLIED' : 'REJECTED',
        decidedBy: actor,
        decidedAt: new Date(),
      },
    });
    await this.audit.record({
      actorId: actor,
      action: `seo.suggestion_${decision === 'apply' ? 'applied' : 'rejected'}`,
      entityType: 'seo_suggestion',
      entityId: id,
      metadata: { kind: s.kind, url: s.targetUrl, change } as Prisma.InputJsonValue,
      ...ctx,
    });
    return { ok: true, change };
  }

  // ───────────────────────────── content sheet ─────────────────────────────

  async exportSheet(): Promise<Buffer> {
    const pages = await this.prisma.contentPage.findMany({ orderBy: { slug: 'asc' } });
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Content', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
    ws.addRow([
      'slug',
      'status',
      'title',
      'excerpt',
      'metaTitle',
      'metaDescription',
      'bodyMarkdown',
    ]);
    ws.getRow(1).font = { bold: true };
    for (const p of pages)
      ws.addRow([
        p.slug,
        p.status,
        p.title,
        p.excerpt ?? '',
        p.metaTitle ?? '',
        p.metaDescription ?? '',
        p.bodyMarkdown,
      ]);
    ws.columns.forEach((c, i) => (c.width = [30, 12, 40, 40, 40, 50, 80][i]!));
    const help = wb.addWorksheet('Read me');
    [
      'Edit the cells you want to change and import the file back. Nothing is applied until you accept each row.',
      'Slug and status are read-only. Body, title and excerpt can only change on DRAFT or IN_REVIEW pages; the meta fields can change on any page.',
      'An empty cell means "leave unchanged".',
    ].forEach((t) => help.addRow([t]));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** Diffs an uploaded sheet against the database. With `accept` it applies exactly those slugs; without, it writes nothing. */
  async importSheet(buf: Buffer, accept: string[], actor: string, ctx: Ctx) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    } catch {
      throw new BadRequestException('not a readable .xlsx workbook');
    }
    const ws = wb.getWorksheet('Content');
    if (!ws) throw new BadRequestException('sheet "Content" is missing');
    const head: string[] = [];
    ws.getRow(1).eachCell((c, i) => (head[i] = String(c.value ?? '')));
    const text = (v: ExcelJS.CellValue): string | null =>
      v === null || v === undefined || (typeof v === 'string' && v === '')
        ? null
        : typeof v === 'object'
          ? String((v as { text?: string }).text ?? '')
          : String(v);
    const diffs: {
      slug: string;
      field: string;
      before: string | null;
      after: string;
      allowed: boolean;
      reason?: string;
    }[] = [];
    const errors: { row: number; slug: string; problem: string }[] = [];
    const rows: Map<string, Record<string, string | null>> = new Map();
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const rec: Record<string, string | null> = {};
      row.eachCell({ includeEmpty: true }, (c, i) => (rec[head[i]!] = text(c.value)));
      if (rec.slug) rows.set(rec.slug, rec);
      void n;
    });
    const pages = await this.prisma.contentPage.findMany({
      where: { slug: { in: [...rows.keys()] } },
    });
    for (const [slug, rec] of rows) {
      const p = pages.find((x) => x.slug === slug);
      if (!p) {
        errors.push({ row: 0, slug, problem: 'no page with this slug' });
        continue;
      }
      for (const f of CONTENT_FIELDS) {
        const after = rec[f];
        if (after === null || after === undefined) continue;
        const before = (p as unknown as Record<string, string | null>)[f] ?? null;
        if ((before ?? '') === after) continue;
        const metaOnly = f === 'metaTitle' || f === 'metaDescription';
        const editable = metaOnly || p.status === 'DRAFT' || p.status === 'IN_REVIEW';
        diffs.push({
          slug,
          field: f,
          before,
          after,
          allowed: editable,
          reason: editable ? undefined : `page is ${p.status}; only meta fields can change`,
        });
      }
    }
    let applied = 0;
    if (accept.length) {
      for (const slug of accept) {
        const mine = diffs.filter((d) => d.slug === slug && d.allowed);
        if (!mine.length) continue;
        const data: Record<string, string> = {};
        for (const d of mine) data[d.field] = d.after;
        await this.prisma.contentPage.update({
          where: { slug },
          data: { ...data, updatedBy: actor, version: { increment: 1 } },
        });
        await this.audit.record({
          actorId: actor,
          action: 'seo.sheet_row_applied',
          entityType: 'content_page',
          entityId: slug,
          metadata: { fields: mine.map((d) => d.field) },
          ...ctx,
        });
        applied += 1;
      }
    }
    return { diffs, errors, applied, rows: rows.size };
  }

  // ───────────────────────────── gaps ─────────────────────────────

  async gaps() {
    const out: { url: string; entity: string; gap: string; fixable: boolean }[] = [];
    const add = (url: string, entity: string, gap: string, fixable: boolean) =>
      out.push({ url, entity, gap, fixable });
    const products = await this.prisma.product.findMany({
      where: await this.catalog.visibleWhere(),
      select: {
        slug: true,
        summary: true,
        description: true,
        metaTitle: true,
        metaDescription: true,
        benefits: true,
        faqs: true,
      },
    });
    for (const p of products) {
      const u = `/products/${p.slug}`;
      if (!p.metaTitle) add(u, 'product', 'No SEO title', !!p.slug);
      if (!p.metaDescription) add(u, 'product', 'No SEO description', !!p.summary);
      if (!p.description) add(u, 'product', 'No page body (description)', false);
      if (!p.benefits.length) add(u, 'product', 'No key benefits', false);
      if (!Array.isArray(p.faqs) || !p.faqs.length)
        add(u, 'product', 'No FAQs (no FAQ structured data)', false);
    }
    const pages = await this.prisma.contentPage.findMany({
      where: { status: 'PUBLISHED', noindex: false },
      select: {
        slug: true,
        excerpt: true,
        metaTitle: true,
        metaDescription: true,
        bodyMarkdown: true,
      },
    });
    for (const c of pages) {
      const u = `/${c.slug}`;
      if (!c.metaTitle) add(u, 'content', 'No SEO title', true);
      if (!c.metaDescription) add(u, 'content', 'No SEO description', !!c.excerpt);
      if (!c.excerpt) add(u, 'content', 'No excerpt', false);
      if (internalLinkCount(c.bodyMarkdown) === 0)
        add(u, 'content', 'No internal links in the body', false);
    }
    // pages nothing links to (from the latest crawl of every registered page)
    const crawled = await this.prisma.seoPage.findMany({
      select: {
        url: true,
        crawls: { orderBy: { crawledAt: 'desc' }, take: 1, select: { links: true } },
      },
    });
    const inbound = new Set<string>();
    for (const p of crawled) for (const l of (p.crawls[0]?.links ?? []) as string[]) inbound.add(l);
    for (const p of crawled)
      if (p.crawls[0] && p.url !== '/' && !inbound.has(p.url))
        add(p.url, 'page', 'No other crawled page links here (orphan)', false);
    return out;
  }

  async gapSheet(): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Gaps');
    ws.addRow(['url', 'entity', 'gap', 'a proposal can be generated']);
    ws.getRow(1).font = { bold: true };
    for (const g of await this.gaps())
      ws.addRow([g.url, g.entity, g.gap, g.fixable ? 'yes' : 'no']);
    ws.columns.forEach((c, i) => (c.width = [50, 12, 50, 26][i]!));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ───────────────────────────── keywords ─────────────────────────────

  /** Does the assigned page actually contain the keyword where search engines look: title, H1, description. */
  async keywordAlignment() {
    const kws = await this.prisma.seoKeyword.findMany({ orderBy: { term: 'asc' } });
    const pages = await this.prisma.seoPage.findMany({
      where: { url: { in: kws.map((k) => k.pageUrl).filter((x): x is string => !!x) } },
      include: { crawls: { orderBy: { crawledAt: 'desc' }, take: 1 } },
    });
    return kws.map((k) => {
      const c = pages.find((p) => p.url === k.pageUrl)?.crawls[0];
      const has = (t: string | null | undefined) =>
        !!t && t.toLowerCase().includes(k.term.toLowerCase());
      return {
        id: k.id,
        term: k.term,
        pageUrl: k.pageUrl,
        isFocus: k.isFocus,
        notes: k.notes,
        crawled: !!c,
        inTitle: c ? has(c.title) : null,
        inH1: c ? has(c.h1) : null,
        inDescription: c ? has(c.metaDescription) : null,
      };
    });
  }

  // ───────────────────────────── competitors ─────────────────────────────

  async refreshCompetitors() {
    const all = await this.prisma.seoCompetitor.findMany();
    let ok = 0;
    for (const c of all) {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 15_000);
        const r = await fetch(c.url, {
          headers: { 'user-agent': 'FincaploanSEO/1.0 (+site audit)', accept: 'text/html' },
          signal: ctrl.signal,
        }).finally(() => clearTimeout(t));
        const html = await r.text();
        const p = parseHtml(html);
        await this.prisma.seoCompetitor.update({
          where: { id: c.id },
          data: {
            lastFetchedAt: new Date(),
            title: p.titles[0] ?? null,
            h1: p.h1s[0] ?? null,
            wordCount: p.wordCount,
            error: r.ok ? null : `status ${r.status}`,
          },
        });
        ok += 1;
      } catch (e) {
        await this.prisma.seoCompetitor.update({
          where: { id: c.id },
          data: { lastFetchedAt: new Date(), error: (e as Error).message },
        });
      }
    }
    return { competitors: all.length, fetched: ok };
  }

  async competitorGaps() {
    const comps = await this.prisma.seoCompetitor.findMany({ orderBy: { topic: 'asc' } });
    const ours = await this.prisma.seoCrawl.findMany({
      where: { page: { url: { in: comps.map((c) => c.ourUrl).filter((x): x is string => !!x) } } },
      orderBy: { crawledAt: 'desc' },
      include: { page: { select: { url: true } } },
    });
    return comps.map((c) => {
      const mine = ours.find((o) => o.page.url === c.ourUrl);
      return {
        ...c,
        ourWords: mine?.wordCount ?? null,
        wordGap:
          c.wordCount !== null && mine?.wordCount != null ? c.wordCount - mine.wordCount : null,
      };
    });
  }

  // ───────────────────────────── PageSpeed ─────────────────────────────

  async runPageSpeed() {
    const base = this.seo.crawlBase();
    const pick = async (type: string) =>
      (
        await this.prisma.seoPage.findFirst({
          where: { entityType: type, active: true },
          orderBy: { priority: 'asc' },
        })
      )?.url;
    const templates: [string, string | undefined][] = [
      ['home', '/'],
      ['product', await pick('product')],
      ['category', await pick('category')],
      ['lender', await pick('lender')],
      ['city', await pick('city')],
    ];
    let done = 0;
    let failed = 0;
    for (const [template, path] of templates) {
      if (!path) continue;
      const url = `${base}${path}`;
      const res = await this.pageSpeed(url, 'mobile');
      await this.prisma.seoPageSpeed.create({
        data: { url: path, template, strategy: 'mobile', ...res },
      });
      if (res.error) failed += 1;
      else done += 1;
    }
    return { measured: done, failed, keyConfigured: !!this.env.PAGESPEED_API_KEY };
  }

  /** Google PageSpeed Insights. Lab data only; a failure is recorded, never papered over with numbers. */
  async pageSpeed(
    url: string,
    strategy: 'mobile' | 'desktop',
  ): Promise<{
    perfScore: number | null;
    lcpMs: number | null;
    cls: number | null;
    tbtMs: number | null;
    error: string | null;
  }> {
    const q = new URLSearchParams({ url, strategy, category: 'performance' });
    if (this.env.PAGESPEED_API_KEY) q.set('key', this.env.PAGESPEED_API_KEY);
    try {
      const r = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, {
        signal: AbortSignal.timeout(60_000),
      });
      if (!r.ok)
        return {
          perfScore: null,
          lcpMs: null,
          cls: null,
          tbtMs: null,
          error: `PageSpeed API answered ${r.status}`,
        };
      const j = (await r.json()) as {
        lighthouseResult?: {
          categories?: { performance?: { score?: number } };
          audits?: Record<string, { numericValue?: number }>;
        };
      };
      const a = j.lighthouseResult?.audits ?? {};
      const score = j.lighthouseResult?.categories?.performance?.score;
      return {
        perfScore: score === undefined ? null : Math.round(score * 100),
        lcpMs:
          a['largest-contentful-paint']?.numericValue === undefined
            ? null
            : Math.round(a['largest-contentful-paint'].numericValue),
        cls: a['cumulative-layout-shift']?.numericValue ?? null,
        tbtMs:
          a['total-blocking-time']?.numericValue === undefined
            ? null
            : Math.round(a['total-blocking-time'].numericValue),
        error: null,
      };
    } catch (e) {
      return { perfScore: null, lcpMs: null, cls: null, tbtMs: null, error: (e as Error).message };
    }
  }

  // ───────────────────────────── overview / report ─────────────────────────────

  async overview() {
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const [pages, crawled, open, newThisWeek, resolvedThisWeek, alerts, runs, shell] =
      await Promise.all([
        this.prisma.seoPage.count({ where: { active: true } }),
        this.prisma.seoPage.count({ where: { active: true, lastCrawledAt: { not: null } } }),
        this.prisma.seoIssue.groupBy({
          by: ['severity'],
          where: { resolvedAt: null, dismissedAt: null },
          _count: { _all: true },
        }),
        this.prisma.seoIssue.count({ where: { firstSeenAt: { gte: weekAgo } } }),
        this.prisma.seoIssue.count({ where: { resolvedAt: { gte: weekAgo } } }),
        this.prisma.seoAlert.count({ where: { dismissedAt: null } }),
        this.prisma.seoJobRun.findMany({ orderBy: { startedAt: 'desc' }, take: 20 }),
        this.prisma.seoIssue.count({
          where: { code: 'empty_shell', resolvedAt: null, dismissedAt: null },
        }),
      ]);
    const sev = Object.fromEntries(open.map((o) => [o.severity, o._count._all]));
    return {
      pages,
      crawled,
      openIssues: { critical: sev.critical ?? 0, warning: sev.warning ?? 0, info: sev.info ?? 0 },
      movedThisWeek: { newIssues: newThisWeek, resolved: resolvedThisWeek },
      openAlerts: alerts,
      pagesServedAsEmptyShell: shell,
      scheduler: this.env.SEO_SCHEDULER,
      crawlBase: this.seo.crawlBase(),
      integrations: {
        searchConsole: {
          configured: false,
          note: 'Needs OAuth credentials. No index-coverage or query data is available until it is connected.',
        },
        pageSpeed: {
          configured: !!this.env.PAGESPEED_API_KEY,
          note: this.env.PAGESPEED_API_KEY
            ? 'Key set'
            : 'No key: the public API still answers at a low quota',
        },
      },
      lastRuns: runs,
    };
  }

  /** Open issues as CSV, for the report. */
  async *issuesCsv(): AsyncGenerator<string> {
    const esc = (v: unknown) => {
      let s = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    yield 'url,severity,code,issue,detail,first_seen\n';
    const rows = await this.prisma.seoIssue.findMany({
      where: { resolvedAt: null, dismissedAt: null },
      include: { page: { select: { url: true } } },
      orderBy: [{ severity: 'asc' }, { firstSeenAt: 'desc' }],
    });
    for (const r of rows)
      yield [
        r.page.url,
        r.severity,
        r.code,
        CODES[r.code]?.label ?? r.code,
        r.detail,
        r.firstSeenAt.toISOString(),
      ]
        .map(esc)
        .join(',') + '\n';
  }

  jobsStatus() {
    return Promise.all(
      JOBS.map(async (j) => {
        const last = await this.prisma.seoJobRun.findFirst({
          where: { job: j.key },
          orderBy: { startedAt: 'desc' },
        });
        return {
          key: j.key,
          label: j.label,
          cron: j.cron,
          schedulerOn: this.env.SEO_SCHEDULER === 'on',
          lastRun: last
            ? {
                status: last.status,
                trigger: last.trigger,
                startedAt: last.startedAt,
                finishedAt: last.finishedAt,
                durationMs: last.finishedAt
                  ? last.finishedAt.getTime() - last.startedAt.getTime()
                  : null,
                result: last.result,
              }
            : null,
        };
      }),
    );
  }
}
