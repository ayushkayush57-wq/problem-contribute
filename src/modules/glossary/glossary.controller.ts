import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { Prisma, TranslationStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { GLOSSARY_SEED } from './glossary.seed';

export const LOCALES = ['en', 'hi'] as const;
const LOCALE = /^(en|hi)$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

class PublicGlossaryQuery {
  @IsOptional() @Matches(LOCALE) locale?: string;
  @IsOptional() @IsString() @MaxLength(60) q?: string;
}
class PublicTermQuery {
  @IsOptional() @Matches(LOCALE) locale?: string;
}
class AdminGlossaryQuery {
  @IsOptional() @Matches(LOCALE) locale?: string;
  @IsOptional() @IsEnum(TranslationStatus) status?: TranslationStatus;
  @IsOptional() @IsString() @MaxLength(60) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class GlossaryDto {
  @Matches(SLUG) @MaxLength(80) slug!: string;
  @Matches(LOCALE) locale!: string;
  @IsString() @Length(2, 120) term!: string;
  @IsString() @Length(10, 2000) definition!: string;
  @IsOptional() @IsEnum(TranslationStatus) status?: TranslationStatus;
}
class UpdateGlossaryDto {
  @IsOptional() @IsString() @Length(2, 120) term?: string;
  @IsOptional() @IsString() @Length(10, 2000) definition?: string;
  @IsOptional() @IsEnum(TranslationStatus) status?: TranslationStatus;
}

@Injectable()
export class GlossaryService {
  constructor(private readonly prisma: PrismaService) {}

  /** Idempotent: inserts missing English seed terms as PUBLISHED, never touches terms that already exist. */
  async seedDefaults(): Promise<{ created: number; total: number }> {
    const r = await this.prisma.glossaryTerm.createMany({
      data: GLOSSARY_SEED.map((t) => ({ ...t, locale: 'en', status: 'PUBLISHED' as const })),
      skipDuplicates: true,
    });
    return { created: r.count, total: GLOSSARY_SEED.length };
  }
}

@ApiTags('glossary')
@Public()
@Controller({ path: 'glossary', version: '1' })
export class GlossaryPublicController {
  constructor(private readonly prisma: PrismaService) {}

  /** Published terms in the requested locale, English filling any gaps (never mixes drafts in). */
  @Get()
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  async list(@Query() q: PublicGlossaryQuery) {
    const locale = q.locale ?? 'en';
    const where: Prisma.GlossaryTermWhereInput = {
      status: 'PUBLISHED',
      locale: { in: locale === 'en' ? ['en'] : ['en', locale] },
      ...(q.q
        ? {
            OR: [
              { term: { contains: q.q, mode: 'insensitive' } },
              { definition: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const rows = await this.prisma.glossaryTerm.findMany({
      where,
      select: { slug: true, locale: true, term: true, definition: true, updatedAt: true },
    });
    const bySlug = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (!bySlug.has(r.slug) || r.locale === locale) bySlug.set(r.slug, r);
    const data = [...bySlug.values()]
      .sort((a, b) => a.term.localeCompare(b.term))
      .map((r) => ({
        slug: r.slug,
        term: r.term,
        definition: r.definition,
        locale: r.locale,
        updatedAt: r.updatedAt,
      }));
    return { data, meta: { total: data.length, locale } };
  }

  @Get(':slug')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  async one(@Param('slug') slug: string, @Query() q: PublicTermQuery) {
    if (!SLUG.test(slug)) throw new NotFoundException();
    const locale = q.locale ?? 'en';
    const rows = await this.prisma.glossaryTerm.findMany({
      where: { slug, status: 'PUBLISHED', locale: { in: ['en', locale] } },
    });
    const row = rows.find((r) => r.locale === locale) ?? rows.find((r) => r.locale === 'en');
    if (!row) throw new NotFoundException();
    const others = await this.prisma.glossaryTerm.findMany({
      where: { status: 'PUBLISHED', locale: 'en', NOT: { slug } },
      select: { slug: true, term: true },
      orderBy: { term: 'asc' },
      take: 200,
    });
    // Related = terms whose name appears in this definition (cheap, deterministic, no editorial claims).
    const related = others
      .filter((o) => row.definition.toLowerCase().includes(o.term.split(' (')[0]!.toLowerCase()))
      .slice(0, 6);
    return {
      data: {
        slug: row.slug,
        term: row.term,
        definition: row.definition,
        locale: row.locale,
        fallback: row.locale !== locale,
        availableLocales: rows.map((r) => r.locale),
        updatedAt: row.updatedAt,
        related,
      },
    };
  }
}

@ApiTags('glossary-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/glossary', version: '1' })
export class GlossaryAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly svc: GlossaryService,
  ) {}

  @Get()
  @RequirePermissions('glossary:manage')
  async list(@Query() q: AdminGlossaryQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where: Prisma.GlossaryTermWhereInput = {
      ...(q.locale ? { locale: q.locale } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.q
        ? {
            OR: [
              { term: { contains: q.q, mode: 'insensitive' } },
              { slug: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.glossaryTerm.findMany({
        where,
        orderBy: [{ slug: 'asc' }, { locale: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.glossaryTerm.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  @Post()
  @RequirePermissions('glossary:manage')
  async create(@Body() dto: GlossaryDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const dup = await this.prisma.glossaryTerm.findUnique({
      where: { slug_locale: { slug: dto.slug, locale: dto.locale } },
    });
    if (dup) throw new ConflictException('A term with this slug and locale already exists');
    const t = await this.prisma.$transaction(async (tx) => {
      const r = await tx.glossaryTerm.create({
        data: { ...dto, createdBy: u.id, updatedBy: u.id },
      });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'glossary.created',
          entityType: 'glossary_term',
          entityId: r.id,
          metadata: { slug: r.slug, locale: r.locale },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
      return r;
    });
    return { data: t };
  }

  @Put(':id')
  @RequirePermissions('glossary:manage')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGlossaryDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const cur = await this.prisma.glossaryTerm.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException();
    const t = await this.prisma.$transaction(async (tx) => {
      const r = await tx.glossaryTerm.update({ where: { id }, data: { ...dto, updatedBy: u.id } });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'glossary.updated',
          entityType: 'glossary_term',
          entityId: id,
          metadata: { fields: Object.keys(dto) },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
      return r;
    });
    return { data: t };
  }

  @Delete(':id')
  @HttpCode(200)
  @RequirePermissions('glossary:manage')
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const cur = await this.prisma.glossaryTerm.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await tx.glossaryTerm.delete({ where: { id } });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'glossary.deleted',
          entityType: 'glossary_term',
          entityId: id,
          metadata: { slug: cur.slug, locale: cur.locale },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
    });
    return { data: { ok: true } };
  }

  /** Loads the built-in English starter terms that are missing; existing (possibly edited) terms are left alone. */
  @Post('seed-defaults')
  @HttpCode(200)
  @RequirePermissions('glossary:manage')
  async seed(@CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const r = await this.svc.seedDefaults();
    await this.audit.record({
      actorId: u.id,
      action: 'glossary.seeded',
      entityType: 'glossary_term',
      entityId: 'seed',
      metadata: r,
      ip: ci.ip,
      requestId: ci.requestId,
    });
    return { data: r };
  }
}
