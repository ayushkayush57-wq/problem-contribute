import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { ApprovalStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { ApprovalsService } from './approvals.service';

class ListQuery {
  @IsOptional() @IsEnum(ApprovalStatus) status?: ApprovalStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class ApproveDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
class RejectDto {
  @IsString() @MinLength(5) @MaxLength(500) note!: string;
}

@ApiTags('approvals')
@ApiBearerAuth()
@Controller({ path: 'admin/approvals', version: '1' })
export class ApprovalsController {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @RequirePermissions('approvals:view')
  async list(@Query() q: ListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where = { status: q.status };
    const [data, total] = await Promise.all([
      this.prisma.approvalRequest.findMany({
        where,
        orderBy: { requestedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.approvalRequest.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  @Get(':id')
  @RequirePermissions('approvals:view')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const r = await this.prisma.approvalRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException();
    return { data: r };
  }

  @Post(':id/approve')
  @RequirePermissions('approvals:decide')
  @RequireStepUp()
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.approvals.decide(id, u.id, 'APPROVED', dto.note, ci) };
  }

  @Post(':id/reject')
  @RequirePermissions('approvals:decide')
  @RequireStepUp()
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.approvals.decide(id, u.id, 'REJECTED', dto.note, ci) };
  }

  @Post(':id/cancel')
  @RequirePermissions('approvals:view')
  async cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.approvals.cancel(id, u.id, ci);
    return { data: { ok: true } };
  }
}
