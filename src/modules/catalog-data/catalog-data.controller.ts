import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { CatalogDataService } from './catalog-data.service';
import { WorkbookService } from './workbook.service';

class SourceDto {
  @IsOptional() @IsUrl({ require_protocol: true }) @MaxLength(500) url?: string;
  @IsOptional() @IsString() @MaxLength(200) fact?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1990) @Max(2100) year?: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
class SetFieldDto {
  @Matches(/^[A-Za-z][A-Za-z0-9_.:]{1,80}$/) key!: string;
  /** Raw operator input; parsed per column type by the field codec. null or blank = "not published". */
  @IsOptional() value?: unknown;
  @IsOptional() @ValidateNested() @Type(() => SourceDto) source?: SourceDto;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) expectedVersion?: number;
}
class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}
class CompletenessQuery extends PageQuery {
  @IsOptional() @IsIn(['loan', 'insurance']) family?: 'loan' | 'insurance';
  @IsOptional() @Matches(/^[a-z][a-z0-9_]{1,60}$/) category?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) maxPct?: number;
}
class AuditQuery extends PageQuery {
  @IsOptional() @Matches(/^[a-z_]{3,40}$/) rule?: string;
  @IsOptional() @IsIn(['loan', 'insurance']) family?: 'loan' | 'insurance';
}
class ChangeLogQuery extends PageQuery {
  @IsOptional() @IsString() @MaxLength(40) productId?: string;
}
class TemplateQuery {
  @Matches(/^[a-z][a-z0-9_]{1,60}$/) category!: string;
  @IsOptional() @IsIn(['true', 'false']) withData?: string;
}
class ImpactQuery {
  @Matches(/^[A-Za-z][A-Za-z0-9_.:]{1,80}$/) key!: string;
}

@ApiTags('product-data')
@ApiBearerAuth()
@Controller({ path: 'admin/product-data', version: '1' })
export class CatalogDataController {
  constructor(
    private readonly svc: CatalogDataService,
    private readonly workbook: WorkbookService,
  ) {}

  @Get('completeness')
  @RequirePermissions('products:view')
  completeness(@Query() q: CompletenessQuery) {
    return this.svc.completeness({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 50 });
  }

  @Get('products/:id/fields')
  @RequirePermissions('products:view')
  async fields(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.fields(id) };
  }

  @Patch('products/:id/field')
  @RequirePermissions('products:edit')
  async setField(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetFieldDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return {
      data: await this.svc.setField(
        id,
        dto.key,
        dto.value,
        dto.source,
        dto.expectedVersion,
        u.id,
        ci,
      ),
    };
  }

  @Get('products/:id/impact')
  @RequirePermissions('products:view')
  impact(@Param('id', ParseUUIDPipe) id: string, @Query() q: ImpactQuery) {
    return this.svc.impact(id, q.key);
  }

  @Get('audit')
  @RequirePermissions('products:view')
  audit(@Query() q: AuditQuery) {
    return this.svc.dataAudit({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 50 });
  }

  @Get('changes')
  @RequirePermissions('products:view')
  changes(@Query() q: ChangeLogQuery) {
    return this.svc.changeLog({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 50 });
  }

  /** Blank template for one category, or (withData=true) an export of today's values that re-imports cleanly. */
  @Get('workbook/template')
  @RequirePermissions('products:view')
  async template(@Query() q: TemplateQuery) {
    const buf = await this.workbook.template(q.category, q.withData === 'true');
    return new StreamableFile(buf, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="product-data-${q.category}.xlsx"`,
    });
  }

  /** dryRun defaults to true: validate every cell and write nothing. Any error refuses the whole upload. */
  @Post('workbook/import')
  @RequirePermissions('products:edit')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  async importWorkbook(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { dryRun?: string },
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (!file) throw new BadRequestException('file is required');
    return {
      data: await this.workbook.importWorkbook(file.buffer, body.dryRun !== 'false', u.id, ci),
    };
  }
}
