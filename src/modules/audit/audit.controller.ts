import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from './audit.service';

class AuditQuery {
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsString() actorId?: string;
  @IsOptional() @IsString() entityType?: string;
  @IsOptional() @IsString() entityId?: string;
  /** cursor = last seen id (descending feed) */
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @IsIn(['desc']) order?: 'desc';
}

@ApiTags('audit')
@ApiBearerAuth()
@Controller({ path: 'admin/audit-logs', version: '1' })
export class AuditController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions('audit:view')
  async list(@Query() q: AuditQuery) {
    const limit = q.limit ?? 50;
    const rows = await this.prisma.auditLog.findMany({
      where: {
        action: q.action,
        actorId: q.actorId,
        entityType: q.entityType,
        entityId: q.entityId,
        ...(q.cursor && /^\d+$/.test(q.cursor) ? { id: { lt: BigInt(q.cursor) } } : {}),
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      data: page.map((r) => ({ ...r, id: r.id.toString() })),
      meta: { nextCursor: rows.length > limit ? page[page.length - 1]?.id.toString() : null },
    };
  }

  @Get('verify')
  @RequirePermissions('audit:verify')
  verify() {
    return this.audit.verifyChain();
  }
}
