import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { ContentService } from '../cms/content.service';
import { DiscoveryService } from '../discovery/discovery.service';
import { SettingsService } from '../settings/settings.service';
import { CODES, duplicateFindings, findingsFor, Finding, PageFacts, parseHtml } from './seo.rules';

const HUBS = ['/', '/loans', '/calculators', '/rates', '/lenders', '/glossary', '/learn'];
const UA = 'FincaploanSEO/1.0 (+site audit)';
const FETCH_TIMEOUT_MS = 10_000;
const MAX_HOPS = 5;

/** Which kind of page a path is, from its shape. */
export function entityOf(path: string): { type: string; key: string | null } {
  let m: RegExpExecArray | null;
  if ((m = /^\/products\/([^/]+)$/.exec(path))) return { type: 'product', key: m[1]! };
  if ((m = /^\/category\/([^/]+)$/.exec(path))) return { type: 'category', key: m[1]! };
  if ((m = /^\/lenders\/([^/]+)$/.exec(path))) return { type: 'lender', key: m[1]! };
  if (/^\/loans\/[^/]+\/in\/[^/]+$/.test(path)) return { type: 'city', key: null };
  if (HUBS.includes(path)) return { type: 'hub', key: null };
  if ((m = /^\/([^/]+)$/.exec(path))) return { type: 'content', key: m[1]! };
  return { type: 'other', key: null };
}

export interface JobDef {
  key: string;
  label: string;
  /** Human-readable schedule, IST. Evaluated by `lastDue()`. */
  cron: string;
  at: string; // HH:MM IST
  weekday?: number; // 0 = Sunday
}
/** One scheduler, one timezone (IST), times staggered so heavy jobs never start together. */
export const JOBS: JobDef[] = [
  { key: 'site_crawl', label: 'Site crawl', cron: 'daily 02:10 IST', at: '02:10' },
  { key: 'gsc_ingest', label: 'Search Console ingest', cron: 'daily 02:40 IST', at: '02:40' },
  {
    key: 'figures_check',
    label: 'Quoted-figure drift check',
    cron: 'daily 03:00 IST',
    at: '03:00',
  },
  { key: 'alerts', label: 'Alert checks', cron: 'daily 03:30 IST', at: '03:30' },
  {
    key: 'keyword_research',
    label: 'Keyword research',
    cron: 'Sundays 04:00 IST',
    at: '04:00',
    weekday: 0,
  },
  {
    key: 'competitor_refresh',
    label: 'Competitor refresh',
    cron: 'Sundays 04:20 IST',
    at: '04:20',
    weekday: 0,
  },
  { key: 'pagespeed', label: 'PageSpeed', cron: 'Sundays 04:40 IST', at: '04:40', weekday: 0 },
  {
    key: 'weekly_report',
    label: 'Weekly report',
    cron: 'Mondays 06:00 IST',
    at: '06:00',
    weekday: 1,
  },
  {
    key: 'recrawl_edited',
    label: 'Recrawl pages edited since their last crawl',
    cron: 'on every edit, and every 10 minutes',
    at: '00:00',
  },
];
const IST_MS = 5.5 * 3_600_000;

/** Latest scheduled instant at or before `now` for a job, as a UTC Date. */
export function lastDue(job: JobDef, now: Date): Date {
  const [h, m] = job.at.split(':').map(Number) as [number, number];
  const ist = new Date(now.getTime() + IST_MS);
  let t = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), h, m) - IST_MS;
  if (job.weekday !== undefined) {
    const back = (ist.getUTCDay() - job.weekday + 7) % 7;
    t -= back * 86_400_000;
  }
  if (t > now.getTime()) t -= (job.weekday !== undefined ? 7 : 1) * 86_400_000;
  return new Date(t);
}

export interface CrawlSummary {
  pages: number;
  ok: number;
  failed: number;
  newIssues: number;
  resolved: number;
  brokenLinks: number;
}

@Injectable()
export class SeoService implements OnModuleInit {
  private readonly log = new Logger(SeoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly settings: SettingsService,
    private readonly content: ContentService,
    private readonly discovery: DiscoveryService,
    private readonly events: CatalogEvents,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    // One recurring tick evaluates every job's schedule. Jobs are claimed from the database, so running the
    // scheduler in several processes still runs each job once; a RUNNING row blocks overlap.
    this.jobs.register('seo.tick', () => this.tick().then(() => undefined), {
      recurringMs: 10 * 60_000,
    });
    this.jobs.register<{ job: string; trigger: string; by?: string }>('seo.run', (p) =>
      this.runJob(p.job, p.trigger, p.by).then(() => undefined),
    );
    // Recrawl after an edit: debounced so a burst of saves is one recrawl.
    this.events.onChange(() => {
      if (this.env.SEO_SCHEDULER !== 'on') return;
      void this.jobs
        .enqueue(
          'seo.run',
          { job: 'recrawl_edited', trigger: 'edit' },
          { dedupeKey: 'seo-edit', runAt: new Date(Date.now() + 60_000) },
        )
        .catch(() => undefined);
    });
    void this.markInterrupted().catch(() => undefined);
  }

  /** A run left RUNNING by a process that died is marked INTERRUPTED on boot, so it can never block the next run. */
  async markInterrupted(): Promise<number> {
    const r = await this.prisma.seoJobRun.updateMany({
      where: { status: 'RUNNING' },
      data: {
        status: 'INTERRUPTED',
        finishedAt: new Date(),
        result: { reason: 'process stopped while this job was running' },
      },
    });
    if (r.count) this.log.warn(`${r.count} SEO job run(s) marked INTERRUPTED on boot`);
    return r.count;
  }

  async tick(now = new Date()): Promise<string[]> {
    if (this.env.SEO_SCHEDULER !== 'on') return [];
    const ran: string[] = [];
    for (const j of JOBS) {
      if (j.key === 'recrawl_edited') continue; // event driven, and swept below
      const due = lastDue(j, now);
      const last = await this.prisma.seoJobRun.findFirst({
        where: { job: j.key, trigger: 'cron', startedAt: { gte: due } },
        select: { id: true },
      });
      if (last) continue; // already ran for this slot (OK, FAILED or SKIPPED all count)
      await this.runJob(j.key, 'cron');
      ran.push(j.key);
    }
    return ran;
  }

  /** Runs one job, recording the run. Never overlaps itself: a RUNNING row younger than 2 hours blocks a second run. */
  async runJob(
    job: string,
    trigger: string,
    by?: string,
  ): Promise<{ status: string; result: unknown }> {
    if (!JOBS.some((j) => j.key === job)) throw new Error(`unknown job ${job}`);
    const busy = await this.prisma.seoJobRun.findFirst({
      where: { job, status: 'RUNNING', startedAt: { gte: new Date(Date.now() - 2 * 3_600_000) } },
    });
    if (busy) return { status: 'SKIPPED', result: { reason: 'already running' } };
    const run = await this.prisma.seoJobRun.create({
      data: { job, trigger, status: 'RUNNING', startedBy: by },
    });
    let status = 'OK';
    let result: unknown;
    try {
      result = await this.execute(job);
      if (result && typeof result === 'object' && 'skipped' in result) status = 'SKIPPED';
    } catch (e) {
      status = 'FAILED';
      result = { error: (e as Error).message };
      this.log.error(`SEO job ${job} failed: ${(e as Error).message}`);
    }
    await this.prisma.seoJobRun.update({
      where: { id: run.id },
      data: { status, finishedAt: new Date(), result: result as Prisma.InputJsonValue },
    });
    return { status, result };
  }

  /** Handlers for jobs implemented in the content service (figures, competitors, PageSpeed, weekly report). */
  handlers: Record<string, () => Promise<unknown>> = {};

  private async execute(job: string): Promise<unknown> {
    switch (job) {
      case 'site_crawl':
        await this.syncRegister();
        return this.crawl({});
      case 'recrawl_edited':
        return this.recrawlEdited();
      case 'alerts':
        return this.checkAlerts();
      case 'gsc_ingest':
        return {
          skipped: true,
          reason:
            'Search Console is not configured (needs OAuth credentials); nothing was ingested',
        };
      case 'keyword_research':
        return {
          skipped: true,
          reason:
            'No keyword data source is configured (needs Search Console); nothing was researched',
        };
      default: {
        const h = this.handlers[job];
        if (!h) return { skipped: true, reason: `no handler for ${job}` };
        return h();
      }
    }
  }

  // ───────────────────────────── register ─────────────────────────────

  crawlBase(): string {
    return (this.env.SEO_CRAWL_BASE_URL ?? this.env.PUBLIC_BASE_URL).replace(/\/$/, '');
  }

  /** Adds every URL the public sitemap lists (and the static hubs) to the register. Never removes a manual page. */
  async syncRegister(): Promise<{ added: number; total: number }> {
    const entries = [
      ...(await this.content.sitemapEntries()),
      ...(await this.discovery.sitemapEntries()),
    ];
    const paths = new Set<string>(HUBS);
    for (const e of entries) {
      try {
        const u = new URL(e.loc, 'http://x.invalid');
        if (!u.search) paths.add(u.pathname.replace(/\/$/, '') || '/');
      } catch {
        /* skip */
      }
    }
    const before = await this.prisma.seoPage.count();
    for (const p of paths) {
      const e = entityOf(p);
      await this.prisma.seoPage.upsert({
        where: { url: p },
        update: {},
        create: {
          url: p,
          entityType: e.type,
          entityKey: e.key,
          priority: e.type === 'hub' ? 1 : e.type === 'product' ? 2 : 3,
        },
      });
    }
    const total = await this.prisma.seoPage.count();
    return { added: total - before, total };
  }

  // ───────────────────────────── crawl ─────────────────────────────

  /** Fetches one URL the way a crawler would: raw response, manual redirects, a hard timeout. */
  async fetchPage(path: string): Promise<PageFacts & { redirectTo: string | null }> {
    const base = this.crawlBase();
    let url = base + path;
    let hops = 0;
    let redirectTo: string | null = null;
    const t0 = Date.now();
    try {
      for (;;) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
        const res = await fetch(url, {
          redirect: 'manual',
          signal: ctrl.signal,
          headers: { 'user-agent': UA, accept: 'text/html' },
        }).finally(() => clearTimeout(timer));
        const ms = Date.now() - t0;
        const loc = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && loc) {
          hops += 1;
          redirectTo = new URL(loc, url).toString();
          if (hops >= MAX_HOPS)
            return {
              url: path,
              statusCode: res.status,
              error: null,
              ms,
              redirectHops: hops,
              parsed: null,
              redirectTo,
            };
          url = redirectTo;
          continue;
        }
        // The first hop's status is the page's own status: a redirecting URL is reported as a redirect, and the chain
        // length is what the redirect_chain rule looks at.
        const html = (res.headers.get('content-type') ?? '').includes('text/html')
          ? await res.text()
          : null;
        const own = hops > 0 ? (res.status >= 400 ? res.status : 301) : res.status;
        return {
          url: path,
          statusCode: own,
          error: null,
          ms,
          redirectHops: hops,
          parsed: html && hops === 0 && res.status < 300 ? parseHtml(html, base) : null,
          redirectTo,
        };
      }
    } catch (e) {
      const msg =
        e instanceof Error
          ? e.name === 'AbortError'
            ? `timed out after ${FETCH_TIMEOUT_MS / 1000}s`
            : e.message
          : String(e);
      return {
        url: path,
        statusCode: null,
        error: msg,
        ms: Date.now() - t0,
        redirectHops: hops,
        parsed: null,
        redirectTo,
      };
    }
  }

  async crawl(opts: { urls?: string[]; limit?: number }): Promise<CrawlSummary> {
    const conc = (await this.settings.get<number>('seo.crawl_concurrency')) ?? 4;
    const max = opts.limit ?? (await this.settings.get<number>('seo.max_pages_per_crawl')) ?? 1000;
    const pages = await this.prisma.seoPage.findMany({
      where: { active: true, ...(opts.urls ? { url: { in: opts.urls } } : {}) },
      orderBy: [{ priority: 'asc' }, { url: 'asc' }],
      take: max,
    });
    const facts = new Map<string, PageFacts>();
    let i = 0;
    const worker = async () => {
      for (;;) {
        const p = pages[i++];
        if (!p) return;
        const f = await this.fetchPage(p.url);
        facts.set(p.url, f);
        const { parsed } = f;
        await this.prisma.seoCrawl.create({
          data: {
            pageId: p.id,
            statusCode: f.statusCode,
            redirectTo: f.redirectTo,
            redirectHops: f.redirectHops,
            ms: f.ms,
            title: parsed?.titles[0] ?? null,
            metaDescription: parsed?.metaDescription ?? null,
            h1Count: parsed ? parsed.h1s.length : null,
            h1: parsed?.h1s[0] ?? null,
            wordCount: parsed?.wordCount ?? null,
            canonical: parsed?.canonical ?? null,
            robots: parsed?.robots ?? null,
            links: (parsed?.links ?? []) as Prisma.InputJsonValue,
            emptyShell: parsed?.emptyShell ?? false,
            error: f.error,
          },
        });
        await this.prisma.seoPage.update({
          where: { id: p.id },
          data: { lastCrawledAt: new Date() },
        });
      }
    };
    await Promise.all(Array.from({ length: Math.min(conc, Math.max(1, pages.length)) }, worker));

    // cross-page findings, then reconcile each page's issue set
    const dups = duplicateFindings(
      [...facts.values()]
        .filter((f) => f.parsed && !f.parsed.emptyShell)
        .map((f) => ({
          url: f.url,
          title: f.parsed!.titles[0] ?? null,
          meta: f.parsed!.metaDescription,
        })),
    );
    const broken = await this.checkLinks(facts);
    let newIssues = 0;
    let resolved = 0;
    let ok = 0;
    for (const p of pages) {
      const f = facts.get(p.url)!;
      if (!f.error) ok += 1;
      const all: Finding[] = [
        ...findingsFor(f),
        ...(dups.get(p.url) ?? []),
        ...(broken.get(p.url) ?? []),
      ];
      const r = await this.reconcile(p.id, all);
      newIssues += r.created;
      resolved += r.resolved;
    }
    await this.prune();
    return {
      pages: pages.length,
      ok,
      failed: pages.length - ok,
      newIssues,
      resolved,
      brokenLinks: [...broken.values()].reduce((a, b) => a + b.length, 0),
    };
  }

  /** Checks internal link targets that are not themselves registered pages; returns broken_link findings per source page. */
  private async checkLinks(facts: Map<string, PageFacts>): Promise<Map<string, Finding[]>> {
    const registered = new Set(
      (await this.prisma.seoPage.findMany({ select: { url: true } })).map((p) => p.url),
    );
    const bySource = new Map<string, Set<string>>();
    for (const [url, f] of facts)
      for (const l of f.parsed?.links ?? [])
        if (l !== url) bySource.set(url, (bySource.get(url) ?? new Set()).add(l));
    const targets = new Set<string>();
    for (const s of bySource.values())
      for (const t of s) if (!registered.has(t) && !/^\/(api|r|go)\//.test(t)) targets.add(t);
    const stale = Date.now() - 6 * 3_600_000;
    const known = new Map(
      (await this.prisma.seoLinkCheck.findMany({ where: { url: { in: [...targets] } } })).map(
        (c) => [c.url, c],
      ),
    );
    const toCheck = [...targets]
      .filter((t) => !known.has(t) || known.get(t)!.checkedAt.getTime() < stale)
      .slice(0, 400);
    const base = this.crawlBase();
    for (const t of toCheck) {
      let status: number | null = null;
      let error: string | null = null;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
        const r = await fetch(base + t, {
          redirect: 'manual',
          signal: ctrl.signal,
          headers: { 'user-agent': UA },
        }).finally(() => clearTimeout(timer));
        status = r.status;
      } catch (e) {
        error = (e as Error).message;
      }
      known.set(
        t,
        await this.prisma.seoLinkCheck.upsert({
          where: { url: t },
          update: { status, error, checkedAt: new Date() },
          create: { url: t, status, error },
        }),
      );
    }
    const out = new Map<string, Finding[]>();
    for (const [src, set] of bySource)
      for (const t of set) {
        const c = known.get(t);
        if (c && c.status !== null && (c.status === 404 || c.status === 410 || c.status >= 500))
          out.set(src, [
            ...(out.get(src) ?? []),
            {
              code: 'broken_link',
              severity: CODES.broken_link!.severity,
              detail: `${t} answers ${c.status}`,
            },
          ]);
      }
    return out;
  }

  /** Brings a page's stored issues in line with what was just found: new ones created, vanished ones resolved. */
  async reconcile(
    pageId: string,
    found: Finding[],
  ): Promise<{ created: number; resolved: number }> {
    const existing = await this.prisma.seoIssue.findMany({ where: { pageId } });
    let created = 0;
    let resolved = 0;
    const now = new Date();
    const seen = new Set<string>();
    for (const f of found) {
      if (seen.has(f.code)) continue;
      seen.add(f.code);
      // a page can show the same code more than once (several broken links): one row, details joined
      const detail = found
        .filter((x) => x.code === f.code)
        .map((x) => x.detail)
        .join('; ')
        .slice(0, 500);
      const cur = existing.find((e) => e.code === f.code);
      if (!cur) {
        await this.prisma.seoIssue.create({
          data: { pageId, code: f.code, severity: f.severity, detail },
        });
        created += 1;
      } else
        await this.prisma.seoIssue.update({
          where: { id: cur.id },
          data: { detail, severity: f.severity, lastSeenAt: now, resolvedAt: null },
        });
    }
    for (const e of existing)
      if (!seen.has(e.code) && !e.resolvedAt) {
        await this.prisma.seoIssue.update({ where: { id: e.id }, data: { resolvedAt: now } });
        resolved += 1;
      }
    return { created, resolved };
  }

  private async prune(): Promise<void> {
    // keep the latest 30 crawls per page
    await this.prisma
      .$executeRaw`DELETE FROM seo_crawls WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY page_id ORDER BY crawled_at DESC) AS rn FROM seo_crawls) t WHERE rn > 30)`;
  }

  /** Pages whose product or content was edited after their last crawl. Cheap enough to run on every edit. */
  async recrawlEdited(): Promise<CrawlSummary | { skipped: true; reason: string }> {
    const pages = await this.prisma.seoPage.findMany({
      where: { active: true, entityType: { in: ['product', 'content'] }, entityKey: { not: null } },
    });
    const prods = await this.prisma.product.findMany({
      where: {
        slug: { in: pages.filter((p) => p.entityType === 'product').map((p) => p.entityKey!) },
      },
      select: { slug: true, updatedAt: true },
    });
    const conts = await this.prisma.contentPage.findMany({
      where: {
        slug: { in: pages.filter((p) => p.entityType === 'content').map((p) => p.entityKey!) },
      },
      select: { slug: true, updatedAt: true },
    });
    const upd = new Map<string, Date>([
      ...prods.map((p) => [`product:${p.slug}`, p.updatedAt] as const),
      ...conts.map((c) => [`content:${c.slug}`, c.updatedAt] as const),
    ]);
    const stale = pages.filter((p) => {
      const u = upd.get(`${p.entityType}:${p.entityKey}`);
      return u && (!p.lastCrawledAt || u > p.lastCrawledAt);
    });
    if (!stale.length) return { skipped: true, reason: 'no page was edited since its last crawl' };
    return this.crawl({ urls: stale.map((p) => p.url) });
  }

  // ───────────────────────────── alerts ─────────────────────────────

  /** Compares each page's latest crawl with the one before it and raises an alert for each regression. */
  async checkAlerts(): Promise<{ raised: number }> {
    const pages = await this.prisma.seoPage.findMany({
      where: { active: true },
      select: { id: true, url: true },
    });
    let raised = 0;
    for (const p of pages) {
      const [cur, prev] = await this.prisma.seoCrawl.findMany({
        where: { pageId: p.id },
        orderBy: { crawledAt: 'desc' },
        take: 2,
      });
      if (!cur || !prev || cur.error || prev.error) continue; // a failed fetch is not a regression
      const found: { code: string; detail: string }[] = [];
      if ((prev.h1Count ?? 0) > 0 && cur.h1Count === 0)
        found.push({
          code: 'lost_h1',
          detail: 'The page had an H1 on the previous crawl and has none now',
        });
      if (prev.title && cur.title && prev.title.length <= 60 && cur.title.length > 60)
        found.push({
          code: 'title_truncated',
          detail: `Title grew to ${cur.title.length} characters and will be cut off`,
        });
      if ((prev.statusCode ?? 0) < 400 && (cur.statusCode ?? 0) >= 400)
        found.push({
          code: 'status_regressed',
          detail: `Status went from ${prev.statusCode} to ${cur.statusCode}`,
        });
      if (!/noindex/i.test(prev.robots ?? '') && /noindex/i.test(cur.robots ?? ''))
        found.push({ code: 'newly_noindex', detail: 'The page became noindex' });
      for (const a of found) {
        const open = await this.prisma.seoAlert.findFirst({
          where: { pageId: p.id, code: a.code, dismissedAt: null },
        });
        if (open) continue;
        await this.prisma.seoAlert.create({
          data: { pageId: p.id, code: a.code, detail: `${p.url}: ${a.detail}` },
        });
        raised += 1;
      }
    }
    return { raised };
  }
}
