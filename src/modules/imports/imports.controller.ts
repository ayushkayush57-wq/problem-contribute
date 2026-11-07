import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { memoryStorage } from 'multer';
import {
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { ImportsService } from './imports.service';

class CommitDto {
  @IsOptional() @IsBoolean() skipInvalid?: boolean;
}
class ListQuery {
  @IsOptional() @IsIn(['PARTNERS', 'PRODUCTS', 'INSURANCE_PRODUCTS', 'RATE_SLABS']) kind?: string;
  @IsOptional()
  @IsIn([
    'UPLOADED',
    'VALIDATING',
    'PREVIEW_READY',
    'COMMITTING',
    'COMPLETED',
    'FAILED',
    'CANCELLED',
    'ROLLED_BACK',
  ])
  status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class RowsQuery {
  @IsOptional() @IsIn(['VALID', 'INVALID', 'DUPLICATE', 'APPLIED', 'FAILED']) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}

@ApiTags('imports')
@ApiBearerAuth()
@Controller({ path: 'admin/imports', version: '1' })
export class ImportsController {
  constructor(
    private readonly svc: ImportsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('templates/:kind')
  @RequirePermissions('imports:manage')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  template(@Param('kind') kind: string, @Res({ passthrough: true }) res: Response) {
    const k = kind.toUpperCase();
    const body = this.svc.template(k);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${k.toLowerCase().replace(/_/g, '-')}-import-template.csv"`,
    );
    return body;
  }

  /** Always a dry run first: uploading validates and previews; nothing is created until a second person commits. */
  @Post()
  @RequirePermissions('imports:manage')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { kind?: string },
    @CurrentUser() u: AuthUser,
  ) {
    if (!file) throw new BadRequestException('file is required');
    const j = await this.svc.upload((body.kind ?? '').toUpperCase(), file, u.id);
    return { data: { id: j.id, status: j.status } };
  }

  /** Newest first. Default page size 50 (the previous fixed window). */
  @Get()
  @RequirePermissions('imports:manage')
  async list(@Query() q: ListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 50;
    const where = { kind: q.kind, status: q.status };
    const [jobs, total] = await Promise.all([
      this.prisma.importJob.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.importJob.count({ where }),
    ]);
    return { data: await this.svc.present(jobs), meta: { page, pageSize, total } };
  }

  @Get(':id')
  @RequirePermissions('imports:manage')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const j = await this.prisma.importJob.findUnique({ where: { id } });
    if (!j) throw new NotFoundException();
    return { data: (await this.svc.present([j]))[0] };
  }

  @Get(':id/history')
  @RequirePermissions('imports:manage')
  async history(@Param('id', ParseUUIDPipe) id: string) {
    if (!(await this.prisma.importJob.findUnique({ where: { id }, select: { id: true } })))
      throw new NotFoundException();
    return { data: await this.svc.history(id) };
  }

  @Get(':id/rows')
  @RequirePermissions('imports:manage')
  async rows(@Param('id', ParseUUIDPipe) id: string, @Query() q: RowsQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 50;
    const where = { jobId: id, status: q.status };
    const [data, total] = await Promise.all([
      this.prisma.importRow.findMany({
        where,
        orderBy: { rowNumber: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.importRow.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  @Get(':id/errors.csv')
  @RequirePermissions('imports:manage')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="errors.csv"')
  errors(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.errorsCsv(id);
  }

  @Post(':id/commit')
  @HttpCode(200)
  @RequirePermissions('imports:commit')
  @RequireStepUp()
  async commit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CommitDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.svc.commit(id, u.id, dto.skipInvalid === true);
    return { data: { ok: true } };
  }

  @Post(':id/retry-failed')
  @HttpCode(200)
  @RequirePermissions('imports:commit')
  async retry(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.svc.retryFailed(id, u.id);
    return { data: { ok: true } };
  }

  @Post(':id/rollback')
  @HttpCode(200)
  @RequirePermissions('imports:commit')
  @RequireStepUp()
  async rollback(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.rollback(id, u.id) };
  }
}
