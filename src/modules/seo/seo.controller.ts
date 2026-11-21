import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { memoryStorage } from 'multer';
import { Readable } from 'node:stream';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SeoContentService } from './seo-content.service';
import { CODES } from './seo.rules';
import { JOBS, SeoService } from './seo.service';

class PageQ {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}
class IssuesQ extends PageQ {
  @IsOptional() @IsIn(['critical', 'warning', 'info']) severity?: string;
  @IsOptional() @IsString() @MaxLength(40) code?: string;
  @IsOptional() @IsIn(['open', 'resolved', 'dismissed']) state?: string;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
}
class PagesQ extends PageQ {
  @IsOptional() @IsString() @MaxLength(40) entityType?: string;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
}
class DismissDto {
  @IsString() @MinLength(5) @MaxLength(300) reason!: string;
}
class AddPageDto {
  @Matches(/^\/[A-Za-z0-9\-._~/%]*$/) url!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5) priority?: number;
}
class CrawlDto {
  @IsOptional() @IsString({ each: true }) urls?: string[];
}
class RedirectDto {
  @Matches(/^\/[A-Za-z0-9\-._~/%]*$/) from!: string;
  @Matches(/^\/[A-Za-z0-9\-._~/%]*$/) to!: string;
}
class AnnotDto {
  @IsString() @MinLength(3) @MaxLength(500) note!: string;
  @IsOptional() @Type(() => Date) at?: Date;
}
class DecideDto {
  @IsIn(['apply', 'reject']) decision!: 'apply' | 'reject';
}
class SuggestQ extends PageQ {
  @IsOptional() @IsIn(['PENDING', 'APPLIED', 'REJECTED']) status?: string;
}
class KeywordDto {
  @IsString() @MinLength(2) @MaxLength(120) term!: string;
  @IsOptional() @Matches(/^\/[A-Za-z0-9\-._~/%]*$/) pageUrl?: string;
  @IsOptional() @IsBoolean() isFocus?: boolean;
  @IsOptional() @IsString() @MaxLength(300) notes?: string;
}
class CompetitorDto {
  @IsString() @MinLength(2) @MaxLength(120) topic!: string;
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] }) @MaxLength(500) url!: string;
  @IsOptional() @Matches(/^\/[A-Za-z0-9\-._~/%]*$/) ourUrl?: string;
}
class ApplyFiguresDto {
  @IsOptional() @IsBoolean() apply?: boolean;
}

@ApiTags('seo')
@ApiBearerAuth()
@Controller({ path: 'admin/seo', version: '1' })
export class SeoController {
  constructor(
    private readonly seo: SeoService,
    private readonly content: SeoContentService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── overview / progress / report ──
  @Get('overview')
  @RequirePermissions('seo:view')
  async overview() {
    return { data: await this.content.overview() };
  }

  @Get('report.csv')
  @RequirePermissions('seo:view')
  report() {
    return new StreamableFile(Readable.from(this.content.issuesCsv()), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="seo-open-issues.csv"',
    });
  }

  // ── register & pages ──
  @Get('pages')
  @RequirePermissions('seo:view')
  async pages(@Query() q: PagesQ) {
    const where = {
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.search ? { url: { contains: q.search } } : {}),
    };
    const page = q.page ?? 1;
    const size = q.pageSize ?? 50;
    const [rows, total] = await Promise.all([
      this.prisma.seoPage.findMany({
        where,
        orderBy: [{ priority: 'asc' }, { url: 'asc' }],
        skip: (page - 1) * size,
        take: size,
        include: {
          crawls: { orderBy: { crawledAt: 'desc' }, take: 1 },
          issues: { where: { resolvedAt: null, dismissedAt: null }, select: { severity: true } },
        },
      }),
      this.prisma.seoPage.count({ where }),
    ]);
    return {
      data: rows.map((p) => ({
        id: p.id,
        url: p.url,
        entityType: p.entityType,
        priority: p.priority,
        active: p.active,
        source: p.source,
        lastCrawledAt: p.lastCrawledAt,
        status: p.crawls[0]?.statusCode ?? null,
        title: p.crawls[0]?.title ?? null,
        words: p.crawls[0]?.wordCount ?? null,
        emptyShell: p.crawls[0]?.emptyShell ?? false,
        ms: p.crawls[0]?.ms ?? null,
        fetchError: p.crawls[0]?.error ?? null,
        issues: {
          critical: p.issues.filter((i) => i.severity === 'critical').length,
          warning: p.issues.filter((i) => i.severity === 'warning').length,
        },
      })),
      meta: { total, page, pageSize: size },
    };
  }

  @Post('pages/sync')
  @HttpCode(200)
  @RequirePermissions('seo:run')
  async sync() {
    return { data: await this.seo.syncRegister() };
  }

  @Post('pages')
  @HttpCode(201)
  @RequirePermissions('seo:manage')
  async add(@Body() dto: AddPageDto) {
    const url = dto.url.replace(/\/$/, '') || '/';
    return {
      data: await this.prisma.seoPage.upsert({
        where: { url },
        update: { active: true },
        create: { url, entityType: 'other', source: 'manual', priority: dto.priority ?? 3 },
      }),
    };
  }

  @Post('crawl')
  @HttpCode(200)
  @RequirePermissions('seo:run')
  async crawl(@Body() dto: CrawlDto) {
    return { data: await this.seo.crawl({ urls: dto.urls }) };
  }

  // ── issues ──
  @Get('issues')
  @RequirePermissions('seo:view')
  async issues(@Query() q: IssuesQ) {
    const state = q.state ?? 'open';
    const where = {
      ...(q.severity ? { severity: q.severity } : {}),
      ...(q.code ? { code: q.code } : {}),
      ...(state === 'open'
        ? { resolvedAt: null, dismissedAt: null }
        : state === 'resolved'
          ? { resolvedAt: { not: null } }
          : { dismissedAt: { not: null } }),
      ...(q.search ? { page: { url: { contains: q.search } } } : {}),
    };
    const page = q.page ?? 1;
    const size = q.pageSize ?? 50;
    const [rows, total, summary] = await Promise.all([
      this.prisma.seoIssue.findMany({
        where,
        orderBy: [{ severity: 'asc' }, { firstSeenAt: 'desc' }],
        skip: (page - 1) * size,
        take: size,
        include: { page: { select: { url: true } } },
      }),
      this.prisma.seoIssue.count({ where }),
      this.prisma.seoIssue.groupBy({
        by: ['code', 'severity'],
        where: { resolvedAt: null, dismissedAt: null },
        _count: { _all: true },
      }),
    ]);
    return {
      data: rows.map((r) => ({
        id: r.id,
        url: r.page.url,
        code: r.code,
        label: CODES[r.code]?.label ?? r.code,
        severity: r.severity,
        detail: r.detail,
        firstSeenAt: r.firstSeenAt,
        resolvedAt: r.resolvedAt,
        dismissedAt: r.dismissedAt,
        dismissedReason: r.dismissedReason,
      })),
      meta: {
        total,
        page,
        pageSize: size,
        summary: summary.map((s) => ({
          code: s.code,
          label: CODES[s.code]?.label ?? s.code,
          severity: s.severity,
          count: s._count._all,
        })),
      },
    };
  }

  @Post('issues/:id/dismiss')
  @HttpCode(200)
  @RequirePermissions('seo:manage')
  async dismiss(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DismissDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const r = await this.prisma.seoIssue.updateMany({
      where: { id, dismissedAt: null },
      data: { dismissedAt: new Date(), dismissedBy: u.id, dismissedReason: dto.reason },
    });
    if (!r.count) throw new NotFoundException();
    await this.audit.record({
      actorId: u.id,
      action: 'seo.issue_dismissed',
      entityType: 'seo_issue',
      entityId: id,
      metadata: { reason: dto.reason },
      ...ci,
    });
    return { data: { ok: true } };
  }

  // ── broken links ──
  @Get('broken-links')
  @RequirePermissions('seo:view')
  async broken() {
    const bad = await this.prisma.seoLinkCheck.findMany({
      where: { OR: [{ status: { in: [404, 410] } }, { status: { gte: 500 } }] },
      orderBy: { checkedAt: 'desc' },
    });
    const crawls = await this.prisma.seoPage.findMany({
      select: {
        url: true,
        crawls: { orderBy: { crawledAt: 'desc' }, take: 1, select: { links: true } },
      },
    });
    const redirects = await this.prisma.redirect.findMany({
      where: { fromPath: { in: bad.map((b) => b.url) } },
      select: { fromPath: true, toPath: true },
    });
    return {
      data: bad.map((b) => ({
        url: b.url,
        status: b.status,
        checkedAt: b.checkedAt,
        linkedFrom: crawls
          .filter((p) => ((p.crawls[0]?.links ?? []) as string[]).includes(b.url))
          .map((p) => p.url),
        redirectedTo: redirects.find((r) => r.fromPath === b.url)?.toPath ?? null,
      })),
    };
  }

  /** One click: creates a permanent redirect for a broken URL. Refuses loops and an existing redirect. */
  @Post('broken-links/redirect')
  @HttpCode(201)
  @RequirePermissions('seo:manage')
  async redirect(
    @Body() dto: RedirectDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const from = dto.from.replace(/\/$/, '') || '/';
    const to = dto.to.replace(/\/$/, '') || '/';
    if (from === to) throw new BadRequestException('A redirect cannot point at itself');
    if (await this.prisma.redirect.findUnique({ where: { fromPath: from } }))
      throw new BadRequestException('A redirect from that path already exists');
    const r = await this.prisma.redirect.create({
      data: { fromPath: from, toPath: to, statusCode: 301, createdBy: u.id },
    });
    await this.audit.record({
      actorId: u.id,
      action: 'seo.redirect_created',
      entityType: 'redirect',
      entityId: r.id,
      metadata: { from, to },
      ...ci,
    });
    return { data: r };
  }

  // ── alerts & annotations ──
  @Get('alerts')
  @RequirePermissions('seo:view')
  async alerts(@Query('state') state?: string) {
    return {
      data: await this.prisma.seoAlert.findMany({
        where: state === 'dismissed' ? { dismissedAt: { not: null } } : { dismissedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    };
  }

  @Post('alerts/:id/dismiss')
  @HttpCode(200)
  @RequirePermissions('seo:manage')
  async dismissAlert(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DismissDto,
    @CurrentUser() u: AuthUser,
  ) {
    const r = await this.prisma.seoAlert.updateMany({
      where: { id, dismissedAt: null },
      data: { dismissedAt: new Date(), dismissedBy: u.id, dismissedReason: dto.reason },
    });
    if (!r.count) throw new NotFoundException();
    return { data: { ok: true } };
  }

  @Get('annotations')
  @RequirePermissions('seo:view')
  async annotations() {
    return {
      data: await this.prisma.seoAnnotation.findMany({ orderBy: { at: 'desc' }, take: 200 }),
    };
  }

  @Post('annotations')
  @HttpCode(201)
  @RequirePermissions('seo:manage')
  async annotate(@Body() dto: AnnotDto, @CurrentUser() u: AuthUser) {
    return {
      data: await this.prisma.seoAnnotation.create({
        data: { at: dto.at ?? new Date(), note: dto.note, createdBy: u.id },
      }),
    };
  }

  // ── jobs ──
  @Get('jobs')
  @RequirePermissions('seo:view')
  async jobs() {
    return {
      data: await this.content.jobsStatus(),
      meta: {
        runs: await this.prisma.seoJobRun.findMany({ orderBy: { startedAt: 'desc' }, take: 50 }),
      },
    };
  }

  /** Runs now, inline, and returns the outcome. A job that is already running is refused, never doubled. */
  @Post('jobs/:job/run')
  @HttpCode(200)
  @RequirePermissions('seo:run')
  async run(@Param('job') job: string, @CurrentUser() u: AuthUser) {
    if (!JOBS.some((j) => j.key === job)) throw new NotFoundException('unknown job');
    return { data: await this.seo.runJob(job, 'manual', u.id) };
  }

  // ── suggestions ──
  @Get('suggestions')
  @RequirePermissions('seo:view')
  suggestions(@Query() q: SuggestQ) {
    return this.content.listSuggestions(q.status ?? 'PENDING', q.page ?? 1, q.pageSize ?? 50);
  }

  @Post('suggestions/meta')
  @HttpCode(200)
  @RequirePermissions('seo:run')
  async proposeMeta() {
    return { data: await this.content.proposeMeta() };
  }

  @Post('suggestions/links')
  @HttpCode(200)
  @RequirePermissions('seo:run')
  async proposeLinks() {
    return { data: await this.content.proposeLinks() };
  }

  @Post('suggestions/:id/decision')
  @HttpCode(200)
  @RequirePermissions('seo:manage')
  async decide(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.content.decideSuggestion(id, dto.decision, u.id, ci) };
  }

  // ── gaps ──
  @Get('gaps')
  @RequirePermissions('seo:view')
  async gaps() {
    return { data: await this.content.gaps() };
  }

  @Get('gaps/sheet')
  @RequirePermissions('seo:view')
  async gapSheet() {
    return new StreamableFile(await this.content.gapSheet(), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="seo-gaps.xlsx"',
    });
  }

  // ── content sheet ──
  @Get('content-sheet')
  @RequirePermissions('seo:view')
  async sheet() {
    return new StreamableFile(await this.content.exportSheet(), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="seo-content.xlsx"',
    });
  }

  @Post('content-sheet/import')
  @HttpCode(200)
  @RequirePermissions('seo:manage')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024, files: 1 },
    }),
  )
  async importSheet(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { accept?: string },
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (!file) throw new BadRequestException('file is required');
    const accept = (body.accept ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return { data: await this.content.importSheet(file.buffer, accept, u.id, ci) };
  }

  // ── keywords ──
  @Get('keywords')
  @RequirePermissions('seo:view')
  async keywords() {
    return {
      data: await this.content.keywordAlignment(),
      meta: {
        research: {
          configured: false,
          note: 'Keyword research and rank history need Search Console data, which is not connected. Terms and page assignments below are entered by hand.',
        },
      },
    };
  }

  @Post('keywords')
  @HttpCode(201)
  @RequirePermissions('seo:manage')
  async addKeyword(@Body() dto: KeywordDto) {
    return {
      data: await this.prisma.seoKeyword.upsert({
        where: {
          term_pageUrl: { term: dto.term.trim().toLowerCase(), pageUrl: dto.pageUrl ?? '' },
        },
        update: { isFocus: dto.isFocus ?? false, notes: dto.notes },
        create: {
          term: dto.term.trim().toLowerCase(),
          pageUrl: dto.pageUrl ?? '',
          isFocus: dto.isFocus ?? false,
          notes: dto.notes,
        },
      }),
    };
  }

  @Delete('keywords/:id')
  @HttpCode(200)
  @RequirePermissions('seo:manage')
  async delKeyword(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.seoKeyword.delete({ where: { id } }).catch(() => undefined);
    return { data: { ok: true } };
  }

  // ── competitors ──
  @Get('competitors')
  @RequirePermissions('seo:view')
  async competitors() {
    return { data: await this.content.competitorGaps() };
  }

  @Post('competitors')
  @HttpCode(201)
  @RequirePermissions('seo:manage')
  async addCompetitor(@Body() dto: CompetitorDto) {
    return {
      data: await this.prisma.seoCompetitor.upsert({
        where: { url: dto.url },
        update: { topic: dto.topic, ourUrl: dto.ourUrl },
        create: { topic: dto.topic, url: dto.url, ourUrl: dto.ourUrl },
      }),
    };
  }

  @Delete('competitors/:id')
  @HttpCode(200)
  @RequirePermissions('seo:manage')
  async delCompetitor(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.seoCompetitor.delete({ where: { id } }).catch(() => undefined);
    return { data: { ok: true } };
  }

  // ── PageSpeed ──
  @Get('pagespeed')
  @RequirePermissions('seo:view')
  async pagespeed() {
    const rows = await this.prisma.seoPageSpeed.findMany({
      orderBy: { fetchedAt: 'desc' },
      take: 100,
    });
    return { data: rows.map((r) => ({ ...r, id: r.id.toString() })) };
  }

  // ── quoted figures ──
  @Get('figures')
  @RequirePermissions('seo:view')
  async figures() {
    return { data: await this.content.figuresStats() };
  }

  /** Dry run unless `apply: true`. Idempotent; reports every figure that matched nothing. */
  @Post('figures/correct')
  @HttpCode(200)
  @RequirePermissions('seo:manage')
  async correct(
    @Body() dto: ApplyFiguresDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.content.figuresCorrect(dto.apply === true, u.id, ci) };
  }
}
