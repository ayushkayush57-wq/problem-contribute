import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import MarkdownIt from 'markdown-it';
import sanitizeHtml from 'sanitize-html';
import { excludeSamples } from '../../common/sample-products';
import { FigureService } from '../products/figure.service';
import { renderFigures } from '../seo/figures';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { publicId } from '../../common/utils/ids';
import { ContentStatus, ContentType, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AuditService } from '../audit/audit.service';

interface Ctx {
  ip?: string;
  requestId?: string;
}

export interface ContentInput {
  type: ContentType;
  slug: string;
  title: string;
  excerpt?: string;
  bodyMarkdown: string;
  authorId?: string;
  metaTitle?: string;
  metaDescription?: string;
  canonicalPath?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImageMediaId?: string;
  noindex?: boolean;
  parentSlug?: string;
  relatedSlugs?: string[];
  containsFinancialClaims?: boolean;
  sources?: string[];
}

const SANITIZE: sanitizeHtml.IOptions = {
  allowedTags: [
    'h1',
    'h2',
    'h3',
    'h4',
    'p',
    'ul',
    'ol',
    'li',
    'strong',
    'em',
    'b',
    'i',
    'a',
    'blockquote',
    'code',
    'pre',
    'hr',
    'br',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'img',
    'sup',
    'sub',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'rel', 'target'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    th: ['align'],
    td: ['align'],
  },
  allowedSchemes: ['https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['https'] },
  allowProtocolRelative: false,
  transformTags: {
    a: (tag, attribs) => ({
      tagName: 'a',
      attribs: { ...attribs, rel: 'noopener noreferrer nofollow' },
    }),
  },
};

/** Markdown -> safe HTML. Raw HTML in the source is escaped by sanitisation; scripts and handlers never survive. */
// html:false => raw HTML in the source is escaped, never passed through; sanitisation below is a second layer.
const md = new MarkdownIt({ html: false, linkify: true, breaks: false });

export function renderMarkdown(source: string): string {
  return sanitizeHtml(md.render(source), SANITIZE);
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*)*$/;
const RESERVED = /^(admin|api|portal|me|r|files|sitemap|robots|customer|webhooks|health)(\/|$)/;

@Injectable()
export class ContentService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    @Inject(APP_ENV) private readonly env: Env,
    private readonly figures: FigureService,
  ) {}

  onModuleInit(): void {
    this.jobs.register<{ pageId: string; approvedBy: string }>('content.publish', async (p) => {
      const page = await this.prisma.contentPage.findUnique({ where: { id: p.pageId } });
      if (!page || page.status !== 'SCHEDULED') return; // cancelled / edited since
      await this.doPublish(p.pageId, p.approvedBy, {});
    });
  }

  private checkInput(i: Partial<ContentInput>): void {
    if (i.slug !== undefined && (!SLUG.test(i.slug) || RESERVED.test(i.slug)))
      throw new BadRequestException('Invalid or reserved slug');
    if (i.canonicalPath !== undefined && !/^\/(?!\/)[A-Za-z0-9\-._~/%]*$/.test(i.canonicalPath))
      throw new BadRequestException('canonicalPath must be an internal path');
    if (i.metaTitle && i.metaTitle.length > 70)
      throw new BadRequestException('metaTitle is too long (max 70)');
    if (i.metaDescription && i.metaDescription.length > 170)
      throw new BadRequestException('metaDescription is too long (max 170)');
  }

  async create(i: ContentInput, actorId: string, ctx: Ctx) {
    this.checkInput(i);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const p = await tx.contentPage.create({
          data: {
            ...i,
            publicId: publicId('pg'),
            sources: i.sources ?? [],
            relatedSlugs: i.relatedSlugs ?? [],
            createdBy: actorId,
            updatedBy: actorId,
          },
        });
        await tx.contentRevision.create({
          data: {
            pageId: p.id,
            version: 1,
            snapshot: JSON.parse(JSON.stringify(p)),
            changedBy: actorId,
          },
        });
        await this.audit.record(
          {
            actorId,
            action: 'content.created',
            entityType: 'content',
            entityId: p.id,
            metadata: { slug: p.slug },
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
        return p;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('Slug already in use');
      throw e;
    }
  }

  async get(id: string) {
    const p = await this.prisma.contentPage.findUnique({
      where: { id },
      include: { author: true },
    });
    if (!p) throw new NotFoundException();
    return p;
  }

  async update(id: string, i: Partial<ContentInput>, actorId: string, ctx: Ctx) {
    this.checkInput(i);
    const cur = await this.get(id);
    if (cur.status === 'PUBLISHED' || cur.status === 'ARCHIVED')
      throw new ConflictException('Unpublish before editing a live page');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const version = cur.version + 1;
        // Any edit invalidates a prior review / schedule.
        const p = await tx.contentPage.update({
          where: { id },
          data: {
            ...i,
            status: 'DRAFT',
            submittedBy: null,
            reviewedBy: null,
            reviewedAt: null,
            publishAt: null,
            version,
            updatedBy: actorId,
          },
        });
        await tx.contentRevision.create({
          data: {
            pageId: id,
            version,
            snapshot: JSON.parse(JSON.stringify(p)),
            changedBy: actorId,
          },
        });
        await this.audit.record(
          {
            actorId,
            action: 'content.updated',
            entityType: 'content',
            entityId: id,
            metadata: { version },
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
        return p;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('Slug already in use');
      throw e;
    }
  }

  async submit(id: string, actorId: string) {
    const p = await this.get(id);
    if (p.status !== 'DRAFT') throw new ConflictException('Only drafts can be submitted');
    if (p.containsFinancialClaims && p.sources.length === 0)
      throw new BadRequestException(
        'Content with financial claims needs at least one verifiable source',
      );
    const r = await this.prisma.contentPage.updateMany({
      where: { id, status: 'DRAFT' },
      data: { status: 'IN_REVIEW', submittedBy: actorId },
    });
    if (r.count !== 1) throw new ConflictException('Changed concurrently');
    await this.audit.record({
      actorId,
      action: 'content.submitted',
      entityType: 'content',
      entityId: id,
    });
  }

  /** Editorial review by someone other than the author/submitter. */
  async review(id: string, verdict: 'APPROVED' | 'CHANGES_REQUESTED', actorId: string) {
    const p = await this.get(id);
    if (p.status !== 'IN_REVIEW') throw new ConflictException('Not in review');
    if (p.createdBy === actorId || p.submittedBy === actorId || p.updatedBy === actorId)
      throw new ForbiddenException('Authors cannot review their own content');
    const r =
      verdict === 'APPROVED'
        ? await this.prisma.contentPage.updateMany({
            where: { id, status: 'IN_REVIEW' },
            data: { reviewedBy: actorId, reviewedAt: new Date() },
          })
        : await this.prisma.contentPage.updateMany({
            where: { id, status: 'IN_REVIEW' },
            data: { status: 'DRAFT', submittedBy: null },
          });
    if (r.count !== 1) throw new ConflictException('Changed concurrently');
    await this.audit.record({
      actorId,
      action: `content.review_${verdict.toLowerCase()}`,
      entityType: 'content',
      entityId: id,
    });
  }

  private async assertPublishable(id: string) {
    const p = await this.get(id);
    if (!p.reviewedBy)
      throw new BadRequestException('Editorial review is required before publishing');
    if (p.containsFinancialClaims && p.sources.length === 0)
      throw new BadRequestException('Financial claims need sources');
    if (!p.metaTitle || !p.metaDescription)
      throw new BadRequestException('SEO title and description are required');
    return p;
  }

  async publish(id: string, actorId: string, publishAt: Date | undefined, ctx: Ctx) {
    const p = await this.assertPublishable(id);
    if (p.status !== 'IN_REVIEW')
      throw new ConflictException('Only reviewed content in IN_REVIEW can be published');
    if (p.reviewedBy === actorId) throw new ForbiddenException('The reviewer cannot also publish');
    if (publishAt && publishAt.getTime() > Date.now() + 1000) {
      const r = await this.prisma.contentPage.updateMany({
        where: { id, status: 'IN_REVIEW' },
        data: { status: 'SCHEDULED', publishAt },
      });
      if (r.count !== 1) throw new ConflictException('Changed concurrently');
      await this.jobs.enqueue(
        'content.publish',
        { pageId: id, approvedBy: actorId },
        { runAt: publishAt, dedupeKey: id },
      );
      await this.audit.record({
        actorId,
        action: 'content.scheduled',
        entityType: 'content',
        entityId: id,
        metadata: { publishAt: publishAt.toISOString() },
        ip: ctx.ip,
        requestId: ctx.requestId,
      });
      return this.get(id);
    }
    return this.doPublish(id, actorId, ctx, 'IN_REVIEW');
  }

  private async doPublish(
    id: string,
    actorId: string,
    ctx: Ctx,
    from: ContentStatus = 'SCHEDULED',
  ) {
    await this.assertPublishable(id);
    const r = await this.prisma.contentPage.updateMany({
      where: { id, status: from },
      data: { status: 'PUBLISHED', publishedAt: new Date(), publishAt: null },
    });
    if (r.count !== 1) throw new ConflictException('Changed concurrently');
    await this.audit.record({
      actorId,
      action: 'content.published',
      entityType: 'content',
      entityId: id,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return this.get(id);
  }

  async unpublish(id: string, actorId: string) {
    const r = await this.prisma.contentPage.updateMany({
      where: { id, status: { in: ['PUBLISHED', 'SCHEDULED'] } },
      data: {
        status: 'DRAFT',
        publishAt: null,
        reviewedBy: null,
        reviewedAt: null,
        submittedBy: null,
      },
    });
    if (r.count !== 1) throw new ConflictException('Not published or scheduled');
    await this.audit.record({
      actorId,
      action: 'content.unpublished',
      entityType: 'content',
      entityId: id,
    });
  }

  async archive(id: string, actorId: string) {
    await this.get(id);
    await this.prisma.contentPage.update({
      where: { id },
      data: { status: 'ARCHIVED', publishAt: null },
    });
    await this.audit.record({
      actorId,
      action: 'content.archived',
      entityType: 'content',
      entityId: id,
    });
  }

  // ───────────── public ─────────────
  async publicBySlug(slug: string, locale?: string) {
    const page = await this.prisma.contentPage.findFirst({
      where: { slug, status: 'PUBLISHED' },
      include: {
        author: { select: { name: true, slug: true, bio: true, credentials: true } },
        translations:
          locale && locale !== 'en' ? { where: { locale, status: 'PUBLISHED' }, take: 1 } : false,
      },
    });
    if (!page) return null;
    // A PUBLISHED translation overlays the text fields; absent -> the default-language page (served with locale 'en').
    const tr = Array.isArray(page.translations) ? page.translations[0] : undefined;
    const p = tr
      ? {
          ...page,
          title: tr.title,
          excerpt: tr.excerpt ?? page.excerpt,
          bodyMarkdown: tr.bodyMarkdown,
        }
      : page;
    const crumbs: { name: string; path: string }[] = [{ name: 'Home', path: '/' }];
    if (p.parentSlug) {
      const parent = await this.prisma.contentPage.findFirst({
        where: { slug: p.parentSlug, status: 'PUBLISHED' },
        select: { title: true, slug: true },
      });
      if (parent) crumbs.push({ name: parent.title, path: `/${parent.slug}` });
    }
    crumbs.push({ name: p.title, path: `/${p.slug}` });
    const related = p.relatedSlugs.length
      ? await this.prisma.contentPage.findMany({
          where: { slug: { in: p.relatedSlugs }, status: 'PUBLISHED' },
          select: { slug: true, title: true },
        })
      : [];
    const available = await this.prisma.contentTranslation.findMany({
      where: { contentPageId: page.id, status: 'PUBLISHED' },
      select: { locale: true },
    });
    // Quoted figures ([[fig:products.total=129]]) render as the live value in every text field readers and search
    // engines see: body, excerpt, title AND the meta title and description (separate fields, easy to forget).
    const live = await this.figures.live();
    const f = (t: string | null | undefined) => (t ? renderFigures(t, live) : t);
    return {
      slug: p.slug,
      type: p.type,
      locale: tr ? tr.locale : 'en',
      availableLocales: ['en', ...available.map((a) => a.locale)],
      title: f(p.title) ?? p.title,
      excerpt: f(p.excerpt),
      html: renderMarkdown(renderFigures(p.bodyMarkdown, live)),
      author: p.author,
      publishedAt: p.publishedAt,
      updatedAt: p.updatedAt,
      sources: p.sources,
      breadcrumbs: crumbs,
      related,
      seo: {
        title: f(p.metaTitle ?? p.title) ?? p.title,
        description: f(p.metaDescription),
        canonical: p.canonicalPath ?? `/${p.slug}`,
        robots: p.noindex ? 'noindex, nofollow' : 'index, follow',
        og: {
          title: p.ogTitle ?? p.metaTitle ?? p.title,
          description: p.ogDescription ?? p.metaDescription,
          imageMediaId: p.ogImageMediaId,
        },
      },
      structuredData: this.structuredData(p, crumbs),
    };
  }

  /** Public listing: only PUBLISHED, indexable pages; no body, no internal ids or review metadata. */
  async publicList(q: {
    type?: ContentType;
    q?: string;
    author?: string;
    category?: string;
    page?: number;
    pageSize?: number;
  }) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const where: Prisma.ContentPageWhereInput = {
      status: 'PUBLISHED',
      noindex: false,
      ...(q.type ? { type: q.type } : {}),
      ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
      ...(q.author ? { author: { slug: q.author } } : {}),
      // "Category" in the CMS is the parent page: pages whose parentSlug is that category page.
      ...(q.category ? { parentSlug: q.category } : {}),
    };
    const base: Prisma.ContentPageWhereInput = { status: 'PUBLISHED', noindex: false };
    const [rows, total, types, authors, parents] = await Promise.all([
      this.prisma.contentPage.findMany({
        where,
        orderBy: [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { slug: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          slug: true,
          title: true,
          excerpt: true,
          type: true,
          publishedAt: true,
          parentSlug: true,
          author: { select: { name: true, slug: true } },
        },
      }),
      this.prisma.contentPage.count({ where }),
      this.prisma.contentPage.groupBy({ by: ['type'], where: base, _count: { _all: true } }),
      this.prisma.author.findMany({
        where: { pages: { some: base } },
        select: { slug: true, name: true, credentials: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.contentPage.groupBy({
        by: ['parentSlug'],
        where: { ...base, parentSlug: { not: null } },
        _count: { _all: true },
      }),
    ]);
    const parentPages = parents.length
      ? await this.prisma.contentPage.findMany({
          where: { slug: { in: parents.map((x) => x.parentSlug!) }, status: 'PUBLISHED' },
          select: { slug: true, title: true },
        })
      : [];
    return {
      data: rows.map((r) => ({
        slug: r.slug,
        title: r.title,
        excerpt: r.excerpt,
        type: r.type,
        publishedAt: r.publishedAt,
        category: r.parentSlug,
        author: r.author ? { name: r.author.name, slug: r.author.slug } : null,
      })),
      meta: {
        page,
        pageSize,
        total,
        facets: {
          types: types.map((t) => ({ type: t.type, count: t._count._all })),
          authors,
          categories: parentPages.map((c) => ({
            slug: c.slug,
            title: c.title,
            count: parents.find((x) => x.parentSlug === c.slug)?._count._all ?? 0,
          })),
        },
      },
    };
  }

  private structuredData(
    p: {
      type: ContentType;
      title: string;
      publishedAt: Date | null;
      updatedAt: Date;
      author?: { name: string } | null;
    },
    crumbs: { name: string; path: string }[],
  ) {
    const out: Record<string, unknown>[] = [
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: crumbs.map((c, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: c.name,
          item: c.path,
        })),
      },
    ];
    if (p.type === 'ARTICLE')
      out.push({
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: p.title,
        datePublished: p.publishedAt,
        dateModified: p.updatedAt,
        ...(p.author ? { author: { '@type': 'Person', name: p.author.name } } : {}),
      });
    return out;
  }

  async sitemapEntries(): Promise<{ loc: string; lastmod: Date }[]> {
    const [pages, products, categories] = await Promise.all([
      this.prisma.contentPage.findMany({
        where: { status: 'PUBLISHED', noindex: false },
        select: { slug: true, updatedAt: true },
      }),
      this.prisma.product.findMany({
        where: {
          status: 'PUBLISHED',
          enabled: true,
          ...excludeSamples(this.env),
          partner: { status: 'APPROVED' },
        },
        select: { slug: true, updatedAt: true },
      }),
      this.prisma.productCategory.findMany({
        where: { active: true },
        select: { key: true, createdAt: true },
      }),
    ]);
    return [
      ...pages.map((p) => ({ loc: `/${p.slug}`, lastmod: p.updatedAt })),
      ...products.map((p) => ({ loc: `/products/${p.slug}`, lastmod: p.updatedAt })),
      ...categories.map((c) => ({ loc: `/category/${c.key}`, lastmod: c.createdAt })),
    ];
  }

  revisions(id: string) {
    return this.prisma.contentRevision.findMany({
      where: { pageId: id },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, changedBy: true, createdAt: true },
    });
  }
}
