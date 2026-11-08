import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { ErasureRunStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { ErasureService } from './erasure.service';

class CreateRunDto {
  @IsUUID() privacyRequestId!: string;
  @IsBoolean() dryRun!: boolean;
}
class ListQuery {
  @IsOptional() @IsUUID() privacyRequestId?: string;
  @IsOptional() @IsEnum(ErasureRunStatus) status?: ErasureRunStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@ApiTags('erasure')
@ApiBearerAuth()
@Controller({ path: 'admin/erasure-runs', version: '1' })
export class ErasureAdminController {
  constructor(private readonly svc: ErasureService) {}

  @Get()
  @RequirePermissions('erasure:run')
  list(@Query() q: ListQuery) {
    return this.svc.list({
      privacyRequestId: q.privacyRequestId,
      status: q.status,
      page: q.page ?? 1,
      pageSize: q.pageSize ?? 25,
    });
  }

  @Get(':id')
  @RequirePermissions('erasure:run')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.get(id) };
  }

  /** dryRun=true executes every step and rolls it back: exact counts, nothing changes. */
  @Post()
  @HttpCode(201)
  @RequirePermissions('erasure:run')
  async create(
    @Body() dto: CreateRunDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.create(dto.privacyRequestId, dto.dryRun, u.id, ci.requestId) };
  }

  /** Opens the maker-checker approval; a different administrator decides it at /admin/approvals. */
  @Post(':id/request-approval')
  @HttpCode(201)
  @RequirePermissions('erasure:run')
  @RequireStepUp()
  async requestApproval(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const a = await this.svc.requestApproval(id, u.id, ci.requestId);
    return { data: { approvalId: a.id, status: a.status } };
  }

  /** Irreversible. Needs an approved request from a second administrator and a fresh step-up. Idempotent. */
  @Post(':id/execute')
  @HttpCode(200)
  @RequirePermissions('erasure:run')
  @RequireStepUp()
  async execute(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.execute(id, u.id, ci.requestId) };
  }
}

@ApiTags('erasure')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/privacy-requests', version: '1' })
export class ErasureCustomerController {
  constructor(
    private readonly svc: ErasureService,
    private readonly prisma: PrismaService,
  ) {}

  @Get(':id/erasure')
  async status(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const c = await this.prisma.customer.findUnique({ where: { userId: u.id } });
    if (!c) throw new NotFoundException();
    return { data: await this.svc.statusForCustomer(c.id, id) };
  }
}
