import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleInit,
} from '@nestjs/common';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { GLOSSARY_SEED } from '../glossary/glossary.seed';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AuditService } from '../audit/audit.service';
import { DiscoveryService } from '../discovery/discovery.service';
import { CatalogQueries } from '../products/catalog.public';
import { activeSlabWhere } from '../products/rate-slabs';
import {
  ChunkDraft,
  chunkHash,
  contentChunks,
  faqRowChunk,
  glossaryChunk,
  lenderChunk,
  POLICY_CHUNKS,
  productChunks,
  ProductSource,
  SourceKind,
} from './chunk-builders';
import { Bm25Index, EmbeddingPort, Hit, IndexedChunk } from './retrieval';
import { sanitizeUntrusted } from './text';

export const ALL_KINDS: SourceKind[] = [
  'PRODUCT',
  'GLOSSARY',
  'CONTENT',
  'FAQ',
  'LENDER',
  'POLICY',
];
const INDEX_TTL_MS = 60_000;
/** Without a worker, the API process itself re-checks freshness at most this often (on retrieval). */
const STALE_CHECK_MS = 60_000;
/** Chunks created by staff in the admin FAQ editor carry this source-id prefix and are never touched by the indexer. */
export const ADMIN_PREFIX = 'admin:';

export interface ReindexResult {
  created: number;
  updated: number;
  unchanged: number;
  deleted: number;
  byKind: Record<string, number>;
  tookMs: number;
}

/**
 * Knowledge base: builds `knowledge_chunks` from PUBLIC sources and serves lexical retrieval over the active chunks.
 * Never reads customers, leads, applications, documents or any PII table.
 */
@Injectable()
export class KnowledgeService implements OnModuleInit, OnApplicationBootstrap {
  private readonly log = new Logger(KnowledgeService.name);
  private cache: { at: number; index: Bm25Index } | null = null;
  /** Optional vector provider. Not configured today; the retrieval layer blends cosine when present. */
  private embedder: EmbeddingPort | null = null;
  private running: Promise<ReindexResult> | null = null;
  private lastStaleCheck = 0;
  /** Newest public-source change already covered by a rebuild in this process (unchanged text keeps old chunk dates). */
  private indexedUpTo: Date | null = null;
  private debounce?: NodeJS.Timeout;
  /** Called after every rebuild (the chat tools drop their catalogue snapshot). */
  private readonly listeners: (() => void)[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogQueries,
    private readonly discovery: DiscoveryService,
    private readonly jobs: JobsService,
    private readonly events: CatalogEvents,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onRebuilt(fn: () => void): void {
    this.listeners.push(fn);
  }

  /**
   * Builds the index on start when it is empty or older than the public sources. Without this, a fresh database (or a
   * dev setup with no worker) has an empty knowledge base and every question is answered "I don't know".
   * Skipped in unit/e2e tests, which reindex explicitly.
   */
  onApplicationBootstrap(): void {
    if (this.env.NODE_ENV === 'test') return;
    void this.refreshIfStale(true).catch((e) =>
      this.log.warn(`initial reindex failed: ${e instanceof Error ? e.message : e}`),
    );
  }

  /** True when there are no chunks, or a public source changed after the newest chunk was written. */
  async isStale(): Promise<boolean> {
    const [newest, sources] = await Promise.all([
      this.prisma.knowledgeChunk.aggregate({
        where: { NOT: { sourceId: { startsWith: ADMIN_PREFIX } } },
        _max: { updatedAt: true },
      }),
      this.sourcesChangedAt(),
    ]);
    const chunkAt = newest._max.updatedAt;
    if (!chunkAt) return true;
    const at = this.indexedUpTo && this.indexedUpTo > chunkAt ? this.indexedUpTo : chunkAt;
    return !!sources && sources > at;
  }

  private async sourcesChangedAt(): Promise<Date | null> {
    const [product, glossary, faq, content] = await Promise.all([
      this.prisma.product.aggregate({ _max: { updatedAt: true } }),
      this.prisma.glossaryTerm.aggregate({ _max: { updatedAt: true } }),
      this.prisma.faq.aggregate({ _max: { updatedAt: true } }),
      this.prisma.contentPage.aggregate({ _max: { updatedAt: true } }),
    ]);
    const dates = [product, glossary, faq, content]
      .map((a) => a._max.updatedAt)
      .filter((d): d is Date => !!d);
    return dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null;
  }

  /** Reindexes (once at a time) when stale. `force` skips the rate limit on the freshness check. */
  async refreshIfStale(force = false): Promise<ReindexResult | null> {
    if (!force && Date.now() - this.lastStaleCheck < STALE_CHECK_MS) return null;
    this.lastStaleCheck = Date.now();
    if (this.running) return this.running;
    if (!(await this.isStale())) return null;
    return this.reindex();
  }

  onModuleInit(): void {
    this.jobs.register('chatbot.reindex', () => this.reindex().then(() => undefined), {
      recurringMs: 6 * 3_600_000,
    });
    // Catalogue publish/unpublish and compliance switches change what is public: refresh shortly after, debounced by the dedupe key.
    this.events.onChange(() => {
      this.invalidate();
      if (!this.env.WORKER_ENABLED) {
        // no worker in this process (typical local dev): rebuild here, debounced
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => {
          void this.reindex().catch((e) =>
            this.log.warn(
              `reindex after catalogue change failed: ${e instanceof Error ? e.message : e}`,
            ),
          );
        }, 5_000);
        this.debounce.unref?.();
        return;
      }
      void this.jobs
        .enqueue(
          'chatbot.reindex',
          {},
          { runAt: new Date(Date.now() + 20_000), dedupeKey: 'catalog-change' },
        )
        .catch(() => undefined);
    });
  }

  useEmbedder(e: EmbeddingPort | null): void {
    this.embedder = e;
  }

  invalidate(): void {
    this.cache = null;
  }

  // ───────────────────────────── build ─────────────────────────────

  private async productDrafts(): Promise<ChunkDraft[]> {
    const rows = await this.prisma.product.findMany({
      where: await this.catalog.visibleWhere(),
      include: {
        category: true,
        partner: true,
        loan: true,
        insurance: true,
        loanFees: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
        rateSlabs: {
          where: activeSlabWhere(new Date()),
          orderBy: [{ minScore: 'asc' }, { rateBps: 'asc' }],
        },
        riders: { orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }] },
      },
      orderBy: { slug: 'asc' },
    });
    return rows.flatMap((r) => productChunks(r as unknown as ProductSource));
  }

  private async glossaryDrafts(): Promise<ChunkDraft[]> {
    const rows = await this.prisma.glossaryTerm.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: [{ slug: 'asc' }, { locale: 'asc' }],
    });
    if (rows.length) return rows.map(glossaryChunk);
    // A database whose glossary was never seeded still gets the built-in definitions (the same text `seedDefaults`
    // publishes), linked to the glossary index rather than to term pages that do not exist yet.
    if ((await this.prisma.glossaryTerm.count()) > 0) return [];
    return GLOSSARY_SEED.map((g) => ({
      ...glossaryChunk({ ...g, locale: 'en' }),
      url: '/glossary',
    }));
  }

  private async faqDrafts(): Promise<ChunkDraft[]> {
    const rows = await this.prisma.faq.findMany({
      where: { published: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => faqRowChunk({ id: r.id, question: r.question, answer: r.answer }));
  }

  private async contentDrafts(): Promise<ChunkDraft[]> {
    const now = new Date();
    const pages = await this.prisma.contentPage.findMany({
      where: {
        status: 'PUBLISHED',
        noindex: false,
        type: { in: ['ARTICLE', 'PAGE', 'GLOSSARY', 'COMPARISON', 'CATEGORY', 'LANDING'] },
        OR: [{ publishAt: null }, { publishAt: { lte: now } }],
      },
      include: { translations: { where: { status: 'PUBLISHED' } } },
      orderBy: { slug: 'asc' },
    });
    const out: ChunkDraft[] = [];
    for (const p of pages) {
      out.push(
        ...contentChunks({
          slug: p.slug,
          locale: 'en',
          title: p.title,
          excerpt: p.excerpt,
          bodyMarkdown: p.bodyMarkdown,
          sources: p.sources,
          updatedAt: p.updatedAt,
        }),
      );
      for (const t of p.translations)
        out.push(
          ...contentChunks({
            slug: p.slug,
            locale: t.locale,
            title: t.title,
            excerpt: t.excerpt,
            bodyMarkdown: t.bodyMarkdown,
            sources: p.sources,
            updatedAt: t.updatedAt,
          }),
        );
    }
    return out;
  }

  private async lenderDrafts(): Promise<ChunkDraft[]> {
    const { data } = await this.discovery.lenders();
    return data.map((l) =>
      lenderChunk({
        slug: l.slug,
        name: l.name,
        kind: l.kind,
        description: l.description,
        productCount: l.productCount,
        categories: l.categories,
      }),
    );
  }

  private async drafts(kinds: SourceKind[]): Promise<ChunkDraft[]> {
    const out: ChunkDraft[] = [];
    if (kinds.includes('PRODUCT')) out.push(...(await this.productDrafts()));
    if (kinds.includes('GLOSSARY')) out.push(...(await this.glossaryDrafts()));
    if (kinds.includes('FAQ')) out.push(...(await this.faqDrafts()));
    if (kinds.includes('CONTENT')) out.push(...(await this.contentDrafts()));
    if (kinds.includes('LENDER')) out.push(...(await this.lenderDrafts()));
    if (kinds.includes('POLICY')) out.push(...POLICY_CHUNKS);
    return out;
  }

  /**
   * Rebuilds the chunks for the given kinds (default all). Idempotent: unchanged text keeps its row (and an admin's
   * "disabled" switch); changed text replaces the row but inherits "disabled"; vanished sources are deleted.
   */
  async reindex(kinds: SourceKind[] = ALL_KINDS): Promise<ReindexResult> {
    // one rebuild at a time: a second caller waits for the running one, then runs its own
    while (this.running) await this.running.catch(() => undefined);
    const run = this.reindexNow(kinds);
    this.running = run;
    try {
      return await run;
    } finally {
      if (this.running === run) this.running = null;
      for (const fn of this.listeners) fn();
    }
  }

  private async reindexNow(kinds: SourceKind[]): Promise<ReindexResult> {
    const started = Date.now();
    const upTo = await this.sourcesChangedAt();
    const desired = await this.drafts(kinds);
    const existing = await this.prisma.knowledgeChunk.findMany({
      where: { sourceKind: { in: kinds }, NOT: { sourceId: { startsWith: ADMIN_PREFIX } } },
      select: {
        id: true,
        sourceKind: true,
        sourceId: true,
        locale: true,
        contentHash: true,
        active: true,
      },
    });
    const key = (k: string, s: string, l: string) => `${k}|${s}|${l}`;
    const byKey = new Map<string, typeof existing>();
    for (const e of existing) {
      const k = key(e.sourceKind, e.sourceId, e.locale);
      byKey.set(k, [...(byKey.get(k) ?? []), e]);
    }
    const seen = new Set<string>();
    const toDelete: string[] = [];
    const toCreate: Prisma.KnowledgeChunkCreateManyInput[] = [];
    let unchanged = 0;
    let updated = 0;
    const byKind: Record<string, number> = {};
    for (const d of desired) {
      const k = key(d.sourceKind, d.sourceId, d.locale);
      if (seen.has(k)) continue; // defensive: duplicate draft keys
      seen.add(k);
      byKind[d.sourceKind] = (byKind[d.sourceKind] ?? 0) + 1;
      const hash = chunkHash(d);
      const rows = byKey.get(k) ?? [];
      const same = rows.find((r) => r.contentHash === hash);
      if (same) {
        unchanged++;
        for (const r of rows) if (r.id !== same.id) toDelete.push(r.id);
        continue;
      }
      if (rows.length) {
        updated++;
        for (const r of rows) toDelete.push(r.id);
      }
      toCreate.push({
        sourceKind: d.sourceKind,
        sourceId: d.sourceId,
        locale: d.locale,
        title: d.title,
        url: d.url,
        text: d.text,
        contentHash: hash,
        active: rows.length ? rows.every((r) => r.active) : true,
      });
    }
    for (const e of existing)
      if (!seen.has(key(e.sourceKind, e.sourceId, e.locale))) toDelete.push(e.id);
    const stale = [...new Set(toDelete)];
    await this.prisma.$transaction(async (tx) => {
      if (stale.length) await tx.knowledgeChunk.deleteMany({ where: { id: { in: stale } } });
      if (toCreate.length)
        await tx.knowledgeChunk.createMany({ data: toCreate, skipDuplicates: true });
    });
    await this.embedNew();
    if (kinds.length === ALL_KINDS.length) this.indexedUpTo = upTo;
    this.invalidate();
    const created = toCreate.length - updated;
    const deleted = stale.length - updated;
    this.log.log(
      `reindex: ${desired.length} chunks (+${created} ~${updated} -${deleted} =${unchanged}) in ${Date.now() - started}ms`,
    );
    return { created, updated, unchanged, deleted, byKind, tookMs: Date.now() - started };
  }

  /** Vector hook: embeds chunks that lack an embedding when a provider is configured. No-op by default. */
  private async embedNew(): Promise<void> {
    if (!this.embedder) return;
    const rows = await this.prisma.knowledgeChunk.findMany({
      where: { active: true, embeddingModel: null },
      select: { id: true, title: true, text: true },
      take: 200,
    });
    if (!rows.length) return;
    const vecs = await this.embedder.embed(rows.map((r) => `${r.title ?? ''}\n${r.text}`));
    for (const [i, r] of rows.entries())
      await this.prisma.knowledgeChunk.update({
        where: { id: r.id },
        data: { embedding: vecs[i] ?? [], embeddingModel: this.embedder.model },
      });
  }

  // ───────────────────────────── retrieval ─────────────────────────────

  private async index(): Promise<Bm25Index> {
    if (!this.env.WORKER_ENABLED && this.env.NODE_ENV !== 'test')
      void this.refreshIfStale().catch(() => undefined);
    if (this.cache && Date.now() - this.cache.at < INDEX_TTL_MS) return this.cache.index;
    const rows = await this.prisma.knowledgeChunk.findMany({
      where: { active: true },
      select: {
        id: true,
        sourceKind: true,
        sourceId: true,
        locale: true,
        title: true,
        url: true,
        text: true,
        embedding: true,
      },
      orderBy: { id: 'asc' },
    });
    const index = new Bm25Index(rows.map((r): IndexedChunk => ({ ...r, embedding: r.embedding })));
    this.cache = { at: Date.now(), index };
    return index;
  }

  /** Top chunks for a query, preferring the caller's locale and returning one chunk per source and locale-pair. */
  async search(query: string, locale: string, limit = 4): Promise<Hit[]> {
    const idx = await this.index();
    const hits = idx.search(query, { limit: 40 }).map((h) => ({
      ...h,
      score: h.chunk.locale === locale ? h.score * 1.2 : h.score,
    }));
    hits.sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id));
    const seen = new Set<string>();
    const out: Hit[] = [];
    for (const h of hits) {
      const k = `${h.chunk.sourceKind}|${h.chunk.sourceId}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(h);
      if (out.length >= limit) break;
    }
    return out;
  }

  // ───────────────────────────── admin ─────────────────────────────

  async overview() {
    const [groups, newest, total] = await Promise.all([
      this.prisma.knowledgeChunk.groupBy({
        by: ['sourceKind', 'active'],
        _count: { _all: true },
      }),
      this.prisma.knowledgeChunk.aggregate({ _max: { updatedAt: true } }),
      this.prisma.knowledgeChunk.count(),
    ]);
    const kinds = ALL_KINDS.map((k) => ({
      kind: k,
      active: groups.find((g) => g.sourceKind === k && g.active)?._count._all ?? 0,
      disabled: groups.find((g) => g.sourceKind === k && !g.active)?._count._all ?? 0,
    }));
    return { total, kinds, lastIndexedAt: newest._max.updatedAt, vectorSearch: !!this.embedder };
  }

  async listChunks(q: {
    kind?: SourceKind;
    active?: boolean;
    q?: string;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.KnowledgeChunkWhereInput = {
      ...(q.kind ? { sourceKind: q.kind } : {}),
      ...(q.active !== undefined ? { active: q.active } : {}),
      ...(q.q
        ? {
            OR: [
              { title: { contains: q.q, mode: 'insensitive' } },
              { text: { contains: q.q, mode: 'insensitive' } },
              { sourceId: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.knowledgeChunk.findMany({
        where,
        orderBy: [{ sourceKind: 'asc' }, { sourceId: 'asc' }, { locale: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: {
          id: true,
          sourceKind: true,
          sourceId: true,
          locale: true,
          title: true,
          url: true,
          text: true,
          active: true,
          updatedAt: true,
        },
      }),
      this.prisma.knowledgeChunk.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({ ...r, admin: r.sourceId.startsWith(ADMIN_PREFIX) })),
      total,
    };
  }

  async setActive(id: string, active: boolean, actorId: string, ip?: string) {
    const c = await this.prisma.knowledgeChunk.findUnique({ where: { id } });
    if (!c) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.update({ where: { id }, data: { active } });
      await this.audit.record(
        {
          actorId,
          action: active ? 'chatbot.chunk_enabled' : 'chatbot.chunk_disabled',
          entityType: 'knowledge_chunk',
          entityId: id,
          metadata: { sourceKind: c.sourceKind, sourceId: c.sourceId },
          ip,
        },
        tx,
      );
    });
    this.invalidate();
    return { id, active };
  }

  private faqText(question: string, answer: string) {
    const text = sanitizeUntrusted(`Q: ${question} A: ${answer}`);
    return { text, sanitized: text !== `Q: ${question} A: ${answer}` };
  }

  async createFaq(
    input: { question: string; answer: string; locale: string; url?: string | null },
    actorId: string,
    ip?: string,
  ) {
    const { text, sanitized } = this.faqText(input.question, input.answer);
    const draft = {
      title: sanitizeUntrusted(input.question),
      url: input.url ?? '/faqs',
      text,
    };
    if (draft.url && !/^\/[A-Za-z0-9/_\-#?=&.]*$/.test(draft.url))
      throw new BadRequestException('url must be a site-relative path such as /faqs');
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.knowledgeChunk.create({
        data: {
          sourceKind: 'FAQ',
          sourceId: `${ADMIN_PREFIX}${randomUUID()}`,
          locale: input.locale,
          ...draft,
          contentHash: chunkHash(draft),
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'chatbot.faq_created',
          entityType: 'knowledge_chunk',
          entityId: r.id,
          ip,
        },
        tx,
      );
      return r;
    });
    this.invalidate();
    return { id: row.id, sanitized };
  }

  async updateFaq(
    id: string,
    input: { question: string; answer: string; locale: string; url?: string | null },
    actorId: string,
    ip?: string,
  ) {
    const c = await this.prisma.knowledgeChunk.findUnique({ where: { id } });
    if (!c || !c.sourceId.startsWith(ADMIN_PREFIX)) throw new NotFoundException();
    const { text, sanitized } = this.faqText(input.question, input.answer);
    const draft = { title: sanitizeUntrusted(input.question), url: input.url ?? '/faqs', text };
    if (!/^\/[A-Za-z0-9/_\-#?=&.]*$/.test(draft.url))
      throw new BadRequestException('url must be a site-relative path such as /faqs');
    await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.update({
        where: { id },
        data: {
          ...draft,
          locale: input.locale,
          contentHash: chunkHash(draft),
          embedding: [],
          embeddingModel: null,
        },
      });
      await this.audit.record(
        { actorId, action: 'chatbot.faq_updated', entityType: 'knowledge_chunk', entityId: id, ip },
        tx,
      );
    });
    this.invalidate();
    return { id, sanitized };
  }

  async deleteFaq(id: string, actorId: string, ip?: string) {
    const c = await this.prisma.knowledgeChunk.findUnique({ where: { id } });
    if (!c || !c.sourceId.startsWith(ADMIN_PREFIX)) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.delete({ where: { id } });
      await this.audit.record(
        { actorId, action: 'chatbot.faq_deleted', entityType: 'knowledge_chunk', entityId: id, ip },
        tx,
      );
    });
    this.invalidate();
  }
}
