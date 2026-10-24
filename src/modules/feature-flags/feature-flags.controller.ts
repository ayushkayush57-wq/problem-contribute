import { BadRequestException, Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';

class SetFlagDto {
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
}
const KEY = /^[a-z][a-z0-9_.-]{2,63}$/;

@ApiTags('feature-flags')
@ApiBearerAuth()
@Controller({ path: 'admin/feature-flags', version: '1' })
export class FeatureFlagsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions('flags:view')
  async list() {
    return { data: await this.prisma.featureFlag.findMany({ orderBy: { key: 'asc' } }) };
  }

  @Put(':key')
  @RequirePermissions('flags:manage')
  @RequireStepUp()
  async set(
    @Param('key') key: string,
    @Body() dto: SetFlagDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (!KEY.test(key)) throw new BadRequestException('Invalid flag key');
    const flag = await this.prisma.$transaction(async (tx) => {
      const prev = await tx.featureFlag.findUnique({ where: { key } });
      const f = await tx.featureFlag.upsert({
        where: { key },
        update: {
          enabled: dto.enabled,
          description: dto.description ?? prev?.description,
          updatedBy: u.id,
        },
        create: { key, enabled: dto.enabled, description: dto.description, updatedBy: u.id },
      });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'feature_flag.changed',
          entityType: 'feature_flag',
          entityId: key,
          metadata: { from: prev?.enabled ?? null, to: dto.enabled },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
      return f;
    });
    return { data: flag };
  }
}
