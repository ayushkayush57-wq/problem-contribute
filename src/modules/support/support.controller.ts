import {
  Body,
  Controller,
  Injectable,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  CurrentUser,
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { SupportService } from './support.service';

class CreateDto {
  @IsString() @Length(5, 150) subject!: string;
  @IsOptional()
  @IsIn(['GENERAL', 'APPLICATION', 'PAYOUT', 'ACCOUNT', 'TECHNICAL', 'PRIVACY'])
  category?: string;
  @IsString() @Length(5, 5000) body!: string;
  @IsOptional() @Matches(/^[A-Za-z0-9_-]{3,40}$/) relatedRef?: string;
}
class ReplyDto {
  @IsString() @Length(1, 5000) body!: string;
}
class AgentReplyDto {
  @IsString() @Length(1, 5000) body!: string;
  @IsOptional() @IsBoolean() internal?: boolean;
  @IsOptional() @IsBoolean() resolve?: boolean;
}
class ListQuery {
  @IsOptional()
  @IsIn(['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER', 'RESOLVED', 'CLOSED'])
  status?: string;
  @IsOptional() @IsUUID() assignedTo?: string;
  @IsOptional() @Transform(({ value }) => value === 'true') @IsBoolean() unassigned?: boolean;
  @IsOptional() @Transform(({ value }) => value === 'true') @IsBoolean() breached?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class AssignDto {
  @IsUUID() userId!: string;
}
class StatusDto {
  @IsIn(['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER', 'RESOLVED', 'CLOSED']) status!:
    'OPEN' | 'IN_PROGRESS' | 'PENDING_REQUESTER' | 'RESOLVED' | 'CLOSED';
}

/** Shared behaviour; ownership is always the authenticated user. Subclasses only differ in path and allowed principal. */
@Injectable()
abstract class RequesterBase {
  constructor(protected readonly svc: SupportService) {}

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async create(@Body() dto: CreateDto, @CurrentUser() u: AuthUser) {
    const t = await this.svc.create(u, dto);
    return { data: { id: t.publicId, status: t.status } };
  }
  @Get() async mine(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.listMine(u.id) };
  }
  @Get(':id') async one(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.getMine(u.id, id) };
  }
  @Post(':id/messages') @HttpCode(201) async reply(
    @Param('id') id: string,
    @Body() dto: ReplyDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.svc.replyMine(u.id, id, dto.body);
    return { data: { ok: true } };
  }
}

@ApiTags('support')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/tickets', version: '1' })
export class SupportCustomerController extends RequesterBase {}

@ApiTags('support')
@ApiBearerAuth()
@UserTypes('AFFILIATE', 'INFLUENCER')
@Controller({ path: 'portal/tickets', version: '1' })
export class SupportPublisherController extends RequesterBase {}

@ApiTags('support-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/tickets', version: '1' })
export class SupportAdminController {
  constructor(private readonly svc: SupportService) {}

  @Get()
  @RequirePermissions('support:view')
  list(@Query() q: ListQuery) {
    return this.svc.list({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 25 });
  }
  @Get(':id')
  @RequirePermissions('support:view')
  async one(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.detail(id, u.id) };
  }
  @Post(':id/messages')
  @RequirePermissions('support:reply')
  async reply(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AgentReplyDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.svc.reply(id, u.id, {
      body: dto.body,
      internal: dto.internal ?? false,
      resolve: dto.resolve,
    });
    return { data: { ok: true } };
  }
  @Post(':id/assign')
  @HttpCode(200)
  @RequirePermissions('support:assign')
  async assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.svc.assign(id, dto.userId, u.id);
    return { data: { ok: true } };
  }
  @Post(':id/status')
  @HttpCode(200)
  @RequirePermissions('support:reply')
  async status(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.svc.setStatus(id, dto.status, u.id);
    return { data: { ok: true } };
  }
}
