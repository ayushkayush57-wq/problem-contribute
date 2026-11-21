import { Controller, Get, Query, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { Readable } from 'node:stream';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';
import { ApplyService } from './apply.service';

class DeskQuery {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn(['LOAN', 'INSURANCE']) vertical?: string;
  @IsOptional() @IsIn(['REDIRECTED', 'DIRECT', 'NO_DESTINATION']) outcome?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsUUID() publisherId?: string;
  @IsOptional() @Type(() => Date) from?: Date;
  @IsOptional() @Type(() => Date) to?: Date;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}

@ApiTags('apply-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/apply-clicks', version: '1' })
export class ApplyAdminController {
  constructor(
    private readonly svc: ApplyService,
    private readonly ac: AccessControlService,
    private readonly audit: AuditService,
  ) {}

  /** Applicant name and email are masked unless the viewer also holds apply:reveal (and then the view is audited). */
  @Get()
  @RequirePermissions('apply:view')
  async list(@Query() q: DeskQuery, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const reveal = (await this.ac.permissionsOf(u.id)).has('apply:reveal');
    const r = await this.svc.desk({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 50 }, reveal);
    if (reveal && r.data.length)
      await this.audit.record({
        actorId: u.id,
        action: 'apply.desk_viewed_unmasked',
        entityType: 'apply_click',
        metadata: { rows: r.data.length, search: q.search ? 'yes' : 'no' },
        ...ci,
      });
    return r;
  }

  /** Always contains full names and emails, so it needs the reveal permission and is audited. */
  @Get('export.csv')
  @RequirePermissions('apply:view', 'apply:reveal')
  async export(@Query() q: DeskQuery, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    await this.audit.record({
      actorId: u.id,
      action: 'apply.desk_exported',
      entityType: 'apply_click',
      metadata: { vertical: q.vertical ?? null, outcome: q.outcome ?? null },
      ...ci,
    });
    return new StreamableFile(Readable.from(this.svc.csv(q)), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="apply-clicks.csv"',
    });
  }
}
