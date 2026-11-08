import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { Response } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { memoryStorage } from 'multer';
import { Inject } from '@nestjs/common';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { ContentStatus, ContentType, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { STORAGE_PORT, StoragePort } from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';
import { ContentService } from './content.service';
import { DiscoveryService } from '../discovery/discovery.service';

class ContentDto {
  @IsEnum(ContentType) type!: ContentType;
  @IsString() @Length(2, 120) slug!: string;
  @IsString() @Length(3, 200) title!: string;
  @IsOptional() @IsString() @MaxLength(500) excerpt?: string;
  @IsString() @Length(1, 100_000) bodyMarkdown!: string;
  @IsOptional() @IsUUID() authorId?: string;
  @IsOptional() @IsString() @MaxLength(70) metaTitle?: string;
  @IsOptional() @IsString() @MaxLength(170) metaDescription?: string;
  @IsOptional() @IsString() @MaxLength(200) canonicalPath?: string;
  @IsOptional() @IsString() @MaxLength(100) ogTitle?: string;
  @IsOptional() @IsString() @MaxLength(200) ogDescription?: string;
  @IsOptional() @IsUUID() ogImageMediaId?: string;
  @IsOptional() @IsBoolean() noindex?: boolean;
  @IsOptional() @IsString() @MaxLength(120) parentSlug?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) relatedSlugs?: string[];
  @IsOptional() @IsBoolean() containsFinancialClaims?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  sources?: string[];
}
class UpdateContentDto {
  @IsOptional() @IsString() @Length(2, 120) slug?: string;
  @IsOptional() @IsString() @Length(3, 200) title?: string;
  @IsOptional() @IsString() @MaxLength(500) excerpt?: string;
  @IsOptional() @IsString() @Length(1, 100_000) bodyMarkdown?: string;
  @IsOptional() @IsUUID() authorId?: string;
  @IsOptional() @IsString() @MaxLength(70) metaTitle?: string;
  @IsOptional() @IsString() @MaxLength(170) metaDescription?: string;
  @IsOptional() @IsString() @MaxLength(200) canonicalPath?: string;
  @IsOptional() @IsString() @MaxLength(100) ogTitle?: string;
  @IsOptional() @IsString() @MaxLength(200) ogDescription?: string;
  @IsOptional() @IsBoolean() noindex?: boolean;
  @IsOptional() @IsString() @MaxLength(120) parentSlug?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) relatedSlugs?: string[];
  @IsOptional() @IsBoolean() containsFinancialClaims?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  sources?: string[];
}
class ReviewDto {
  @IsIn(['APPROVED', 'CHANGES_REQUESTED']) verdict!: 'APPROVED' | 'CHANGES_REQUESTED';
}
class PublishDto {
  @IsOptional() @Type(() => Date) @IsDate() publishAt?: Date;
}
class ListQuery {
  @IsOptional() @IsEnum(ContentStatus) status?: ContentStatus;
  @IsOptional() @IsEnum(ContentType) type?: ContentType;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class PublicContentListQuery {
  @IsOptional() @IsEnum(ContentType) type?: ContentType;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/) @MaxLength(100) author?: string;
  @IsOptional()
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*)*$/)
  @MaxLength(120)
  category?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize?: number;
}
class PublicContentPageQuery {
  @IsOptional() @Matches(/^(en|hi)$/) locale?: string;
}
class AuthorDto {
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/) slug!: string;
  @IsString() @Length(2, 100) name!: string;
  @IsOptional() @IsString() @MaxLength(1000) bio?: string;
  @IsOptional() @IsString() @MaxLength(300) credentials?: string;
}
class FaqDto {
  @IsString() @Length(5, 300) question!: string;
  @IsString() @Length(5, 5000) answer!: string;
  @IsOptional() @IsString() @MaxLength(60) category?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
  @IsOptional() @IsBoolean() published?: boolean;
}
class RedirectDto {
  @Matches(/^\/[A-Za-z0-9\-._~/%]*$/, { message: 'fromPath must be an internal path' })
  fromPath!: string;
  @Matches(/^\/[A-Za-z0-9\-._~/%?=&]*$/, { message: 'toPath must be an internal path' })
  toPath!: string;
  @IsOptional() @IsIn([301, 302, 307, 308]) statusCode?: number;
}

@ApiTags('cms-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class CmsAdminController {
  constructor(
    private readonly content: ContentService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('content')
  @RequirePermissions('cms:view')
  async list(@Query() q: ListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where: Prisma.ContentPageWhereInput = {
      status: q.status,
      type: q.type,
      ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.contentPage.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          publicId: true,
          type: true,
          slug: true,
          title: true,
          status: true,
          publishAt: true,
          updatedAt: true,
          noindex: true,
        },
      }),
      this.prisma.contentPage.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }
  @Post('content')
  @RequirePermissions('cms:edit')
  async create(@Body() dto: ContentDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.content.create(dto, u.id, ci) };
  }
  @Get('content/:id')
  @RequirePermissions('cms:view')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.content.get(id) };
  }
  @Get('content/:id/revisions')
  @RequirePermissions('cms:view')
  async revisions(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.content.revisions(id) };
  }
  @Patch('content/:id')
  @RequirePermissions('cms:edit')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateContentDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.content.update(id, dto, u.id, ci) };
  }
  @Post('content/:id/submit')
  @HttpCode(200)
  @RequirePermissions('cms:edit')
  async submit(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.content.submit(id, u.id);
    return { data: { ok: true } };
  }
  @Post('content/:id/review')
  @HttpCode(200)
  @RequirePermissions('cms:review')
  async review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.content.review(id, dto.verdict, u.id);
    return { data: { ok: true } };
  }
  @Post('content/:id/publish')
  @HttpCode(200)
  @RequirePermissions('cms:publish')
  @RequireStepUp()
  async publish(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.content.publish(id, u.id, dto.publishAt, ci) };
  }
  @Post('content/:id/unpublish')
  @HttpCode(200)
  @RequirePermissions('cms:publish')
  async unpublish(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.content.unpublish(id, u.id);
    return { data: { ok: true } };
  }
  @Post('content/:id/archive')
  @HttpCode(200)
  @RequirePermissions('cms:publish')
  async archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.content.archive(id, u.id);
    return { data: { ok: true } };
  }

  // authors
  @Get('authors')
  @RequirePermissions('cms:view')
  async authors() {
    return { data: await this.prisma.author.findMany({ orderBy: { name: 'asc' } }) };
  }
  @Post('authors')
  @RequirePermissions('cms:edit')
  async createAuthor(@Body() dto: AuthorDto) {
    try {
      return { data: await this.prisma.author.create({ data: dto }) };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('Author slug exists');
      throw e;
    }
  }

  // FAQs
  @Get('faqs')
  @RequirePermissions('cms:view')
  async faqs() {
    return {
      data: await this.prisma.faq.findMany({
        orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }],
      }),
    };
  }
  @Post('faqs')
  @RequirePermissions('cms:edit')
  async createFaq(@Body() dto: FaqDto, @CurrentUser() u: AuthUser) {
    return {
      data: await this.prisma.faq.create({ data: { ...dto, published: false, updatedBy: u.id } }),
    };
  }
  @Put('faqs/:id')
  @RequirePermissions('cms:edit')
  async updateFaq(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FaqDto,
    @CurrentUser() u: AuthUser,
  ) {
    return {
      data: await this.prisma.faq.update({
        where: { id },
        data: {
          question: dto.question,
          answer: dto.answer,
          category: dto.category,
          sortOrder: dto.sortOrder,
          updatedBy: u.id,
        },
      }),
    };
  }
  /** Publishing an FAQ is a content decision: needs cms:publish. */
  @Post('faqs/:id/publish')
  @HttpCode(200)
  @RequirePermissions('cms:publish')
  async publishFaq(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: { published?: boolean },
    @CurrentUser() u: AuthUser,
  ) {
    await this.prisma.faq.update({
      where: { id },
      data: { published: b.published !== false, updatedBy: u.id },
    });
    await this.audit.record({
      actorId: u.id,
      action: 'faq.publication_changed',
      entityType: 'faq',
      entityId: id,
      metadata: { published: b.published !== false },
    });
    return { data: { ok: true } };
  }

  // redirects
  @Get('redirects')
  @RequirePermissions('seo:manage')
  async redirects() {
    return { data: await this.prisma.redirect.findMany({ orderBy: { fromPath: 'asc' } }) };
  }
  @Post('redirects')
  @RequirePermissions('seo:manage')
  async createRedirect(@Body() dto: RedirectDto, @CurrentUser() u: AuthUser) {
    const from = dto.fromPath.replace(/\/+$/, '') || '/';
    const toPath = dto.toPath.split('?')[0]!.replace(/\/+$/, '') || '/';
    if (from === '/' || toPath === from) throw new BadRequestException('Invalid redirect');
    if (/^\/(admin|api|portal|me|r|customer|webhooks|files)(\/|$)/.test(from))
      throw new BadRequestException('Cannot redirect reserved paths');
    if (dto.toPath.includes('//') || dto.fromPath.includes('..') || dto.toPath.includes('..'))
      throw new BadRequestException('Invalid path');
    // never shadow live content
    if (
      await this.prisma.contentPage.findFirst({
        where: { slug: from.slice(1), status: 'PUBLISHED' },
      })
    )
      throw new ConflictException('A published page lives at that path; unpublish it first');
    // loop detection: follow the chain from the target
    const all = await this.prisma.redirect.findMany({ where: { active: true } });
    const map = new Map(all.map((r) => [r.fromPath, r.toPath.split('?')[0]!]));
    let cur = toPath;
    for (let hops = 0; hops < 10; hops++) {
      if (cur === from) throw new ConflictException('This redirect would create a loop');
      const next = map.get(cur);
      if (!next) break;
      cur = next;
    }
    if (cur === from) throw new ConflictException('This redirect would create a loop');
    try {
      const r = await this.prisma.redirect.create({
        data: {
          fromPath: from,
          toPath: dto.toPath,
          statusCode: dto.statusCode ?? 301,
          createdBy: u.id,
        },
      });
      await this.audit.record({
        actorId: u.id,
        action: 'redirect.created',
        entityType: 'redirect',
        entityId: r.id,
        metadata: { from, to: dto.toPath },
      });
      return { data: r };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('A redirect from that path exists');
      throw e;
    }
  }
  @Delete('redirects/:id')
  @HttpCode(200)
  @RequirePermissions('seo:manage')
  async deleteRedirect(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.prisma.redirect.update({ where: { id }, data: { active: false } });
    await this.audit.record({
      actorId: u.id,
      action: 'redirect.deactivated',
      entityType: 'redirect',
      entityId: id,
    });
    return { data: { ok: true } };
  }
}

const IMG_MAGIC: [string, Buffer][] = [
  ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47])],
  ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff])],
  ['image/webp', Buffer.from('RIFF')],
];

@ApiTags('media')
@Controller({ version: '1' })
export class MediaController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {}

  @ApiBearerAuth()
  @Post('admin/media')
  @RequirePermissions('media:manage')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 2 * 1024 * 1024, files: 1 },
    }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { altText?: string },
    @CurrentUser() u: AuthUser,
  ) {
    if (!file) throw new BadRequestException('file is required');
    if (!body.altText || body.altText.trim().length < 3)
      throw new BadRequestException('altText is required (accessibility)');
    const mime = IMG_MAGIC.find(([, sig]) => file.buffer.subarray(0, sig.length).equals(sig))?.[0];
    if (!mime || (mime === 'image/webp' && file.buffer.subarray(8, 12).toString() !== 'WEBP'))
      throw new BadRequestException('Only PNG, JPEG and WebP images are accepted (SVG is refused)');
    const key = `media/${randomBytes(12).toString('hex')}`;
    await this.storage.put(key, file.buffer);
    const m = await this.prisma.mediaAsset.create({
      data: {
        storageKey: key,
        filename: file.originalname.replace(/[^\w.\- ]/g, '_').slice(0, 100),
        mime,
        sizeBytes: file.buffer.length,
        altText: body.altText.slice(0, 200),
        sha256: createHash('sha256').update(file.buffer).digest('hex'),
        uploadedBy: u.id,
      },
    });
    await this.audit.record({
      actorId: u.id,
      action: 'media.uploaded',
      entityType: 'media',
      entityId: m.id,
    });
    return { data: { id: m.id, url: `/api/v1/media/${m.id}`, mime: m.mime, altText: m.altText } };
  }

  /** Public, immutable per id: safe for CDN caching. Served inline with nosniff. */
  @Public()
  @Get('media/:id')
  async serve(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const m = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!m) throw new NotFoundException();
    res.setHeader('Content-Type', m.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(await this.storage.get(m.storageKey));
  }
}

@ApiTags('content-public')
@Public()
@Controller({ version: '1' })
export class ContentPublicController {
  constructor(
    private readonly content: ContentService,
    private readonly prisma: PrismaService,
  ) {}

  /** Listing of published, indexable pages. `content/*slug` needs 1+ segments, so there is no overlap. */
  @Get('content')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  async list(@Query() q: PublicContentListQuery) {
    return this.content.publicList(q);
  }

  @Get('content/*slug')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  async page(@Param('slug') slugParts: string | string[], @Query() q: PublicContentPageQuery) {
    const slug = Array.isArray(slugParts) ? slugParts.join('/') : slugParts;
    const p = await this.content.publicBySlug(slug, q.locale);
    if (!p) throw new NotFoundException();
    return { data: p };
  }

  @Get('faqs')
  @Header('Cache-Control', 'public, max-age=300')
  async faqs(@Query('category') category?: string) {
    return {
      data: await this.prisma.faq.findMany({
        where: { published: true, category },
        orderBy: [{ sortOrder: 'asc' }],
        select: { question: true, answer: true, category: true },
      }),
    };
  }

  /** For the frontend / edge: resolve a path to its redirect target, if any. */
  @Get('redirects/resolve')
  @Header('Cache-Control', 'public, max-age=60')
  async resolve(@Query('path') path: string | undefined) {
    if (!path || !/^\/[A-Za-z0-9\-._~/%]*$/.test(path)) return { data: null };
    const r = await this.prisma.redirect.findFirst({
      where: { fromPath: path.replace(/\/+$/, '') || '/', active: true },
    });
    return { data: r ? { to: r.toPath, status: r.statusCode } : null };
  }
}

const xml = (s: string) =>
  s.replace(
    /[<>&'"]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!,
  );

@ApiTags('seo')
@Public()
@Controller({ version: VERSION_NEUTRAL })
export class SeoController {
  constructor(
    private readonly content: ContentService,
    private readonly discovery: DiscoveryService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  @Get('sitemap.xml')
  @Header('Content-Type', 'application/xml; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=3600')
  async sitemap() {
    const entries = [
      ...(await this.content.sitemapEntries()),
      ...(await this.discovery.sitemapEntries()),
    ];
    const seen = new Set<string>();
    const urls = entries
      .filter((e) => (seen.has(e.loc) ? false : (seen.add(e.loc), true)))
      .map(
        (e) =>
          `  <url><loc>${xml(this.env.PUBLIC_BASE_URL + e.loc)}</loc><lastmod>${e.lastmod.toISOString().slice(0, 10)}</lastmod></url>`,
      )
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${xml(this.env.PUBLIC_BASE_URL)}/</loc></url>\n${urls}\n</urlset>\n`;
  }

  /** Private areas are disallowed by default. Indexing is opt-out per page via noindex. */
  @Get('robots.txt')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=3600')
  robots() {
    return [
      'User-agent: *',
      'Disallow: /admin',
      'Disallow: /portal',
      'Disallow: /me',
      'Disallow: /customer',
      'Disallow: /account',
      'Disallow: /login',
      'Disallow: /search',
      'Disallow: /enquire',
      'Disallow: /calculators/*?',
      'Disallow: /api/',
      'Disallow: /r/',
      'Disallow: /files',
      'Disallow: /*?*fin_ref=',
      'Disallow: /*?*utm_',
      'Allow: /',
      `Sitemap: ${this.env.PUBLIC_BASE_URL}/sitemap.xml`,
      '',
    ].join('\n');
  }
}
