import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { TranslationStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';

class TranslationDto {
  @IsString() @Length(3, 200) title!: string;
  @IsOptional() @IsString() @MaxLength(500) excerpt?: string;
  @IsString() @Length(1, 100_000) bodyMarkdown!: string;
  @IsOptional() @IsEnum(TranslationStatus) status?: TranslationStatus;
}
const LOCALE = /^(hi)$/; // 'en' is the page itself; extend this list when more locales ship

/** Per-page translations. A translation overlays title/excerpt/body on the public page only while PUBLISHED. */
@ApiTags('cms-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/content/:id/translations', version: '1' })
export class TranslationsAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions('glossary:manage')
  async list(@Param('id', ParseUUIDPipe) id: string) {
    const page = await this.prisma.contentPage.findUnique({ where: { id }, select: { id: true } });
    if (!page) throw new NotFoundException();
    return {
      data: await this.prisma.contentTranslation.findMany({
        where: { contentPageId: id },
        orderBy: { locale: 'asc' },
      }),
    };
  }

  @Put(':locale')
  @RequirePermissions('glossary:manage')
  async upsert(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('locale') locale: string,
    @Body() dto: TranslationDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (!LOCALE.test(locale)) throw new NotFoundException('Unsupported locale');
    const page = await this.prisma.contentPage.findUnique({ where: { id }, select: { id: true } });
    if (!page) throw new NotFoundException();
    const t = await this.prisma.$transaction(async (tx) => {
      const r = await tx.contentTranslation.upsert({
        where: { contentPageId_locale: { contentPageId: id, locale } },
        update: { ...dto, updatedBy: u.id },
        create: { ...dto, contentPageId: id, locale, createdBy: u.id, updatedBy: u.id },
      });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'content.translation_saved',
          entityType: 'content',
          entityId: id,
          metadata: { locale, status: r.status },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
      return r;
    });
    return { data: t };
  }

  @Delete(':locale')
  @HttpCode(200)
  @RequirePermissions('glossary:manage')
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('locale') locale: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const cur = await this.prisma.contentTranslation.findUnique({
      where: { contentPageId_locale: { contentPageId: id, locale } },
    });
    if (!cur) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await tx.contentTranslation.delete({ where: { id: cur.id } });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'content.translation_deleted',
          entityType: 'content',
          entityId: id,
          metadata: { locale },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
    });
    return { data: { ok: true } };
  }
}
