import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsString, Matches, MaxLength } from 'class-validator';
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
import { AccessControlService } from './access-control.service';

class UpdateRoleDto {
  @IsString() @MaxLength(100) name!: string;
  @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) permissions!: string[];
}

class CreateRoleDto {
  @Matches(/^[a-z][a-z0-9_]{2,48}$/) key!: string;
  @IsString() @MaxLength(100) name!: string;
  @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) permissions!: string[];
}

@ApiTags('roles')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class RolesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ac: AccessControlService,
    private readonly audit: AuditService,
  ) {}

  @Get('roles')
  @RequirePermissions('roles:view')
  async roles() {
    const roles = await this.prisma.role.findMany({
      orderBy: { key: 'asc' },
      include: { permissions: { select: { permission: { select: { key: true } } } } },
    });
    return {
      data: roles.map((r) => ({
        id: r.id,
        key: r.key,
        name: r.name,
        isSystem: r.isSystem,
        permissions: r.permissions.map((p) => p.permission.key).sort(),
      })),
    };
  }

  @Get('permissions')
  @RequirePermissions('roles:view')
  async permissions() {
    return { data: await this.prisma.permission.findMany({ orderBy: { key: 'asc' } }) };
  }

  @Post('roles')
  @RequirePermissions('roles:manage')
  @RequireStepUp()
  async create(
    @Body() dto: CreateRoleDto,
    @CurrentUser() user: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const perms = await this.prisma.permission.findMany({
      where: { key: { in: dto.permissions } },
    });
    if (perms.length !== new Set(dto.permissions).size)
      throw new NotFoundException('Unknown permission in list');
    const mine = await this.ac.permissionsOf(user.id);
    if (perms.some((p) => !mine.has(p.key)))
      throw new ForbiddenException('Cannot grant permissions you do not hold');
    if (await this.prisma.role.findUnique({ where: { key: dto.key } }))
      throw new ConflictException('Role key exists');
    const role = await this.prisma.$transaction(async (tx) => {
      const r = await tx.role.create({ data: { key: dto.key, name: dto.name } });
      await tx.rolePermission.createMany({
        data: perms.map((p) => ({ roleId: r.id, permissionId: p.id })),
      });
      await this.audit.record(
        {
          actorId: user.id,
          action: 'role.created',
          entityType: 'role',
          entityId: r.id,
          metadata: { key: r.key, permissions: dto.permissions },
          ...ci,
        },
        tx,
      );
      return r;
    });
    return { data: { id: role.id, key: role.key } };
  }

  @Get('roles/:id')
  @RequirePermissions('roles:view')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const r = await this.prisma.role.findUnique({ where: { id } });
    if (!r) throw new NotFoundException();
    return { data: r };
  }

  /** Replace a custom role's permissions. System roles are immutable; no granting beyond your own set. */
  @Put('roles/:id')
  @RequirePermissions('roles:manage')
  @RequireStepUp()
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoleDto,
    @CurrentUser() user: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role) throw new NotFoundException();
    if (role.isSystem) throw new ForbiddenException('System roles cannot be modified');
    const perms = await this.prisma.permission.findMany({
      where: { key: { in: dto.permissions } },
    });
    if (perms.length !== new Set(dto.permissions).size)
      throw new NotFoundException('Unknown permission in list');
    const mine = await this.ac.permissionsOf(user.id);
    if (perms.some((p) => !mine.has(p.key)))
      throw new ForbiddenException('Cannot grant permissions you do not hold');
    await this.prisma.$transaction(async (tx) => {
      await tx.role.update({ where: { id }, data: { name: dto.name } });
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      await tx.rolePermission.createMany({
        data: perms.map((p) => ({ roleId: id, permissionId: p.id })),
      });
      await this.audit.record(
        {
          actorId: user.id,
          action: 'role.updated',
          entityType: 'role',
          entityId: id,
          metadata: { permissions: dto.permissions },
          ...ci,
        },
        tx,
      );
    });
    return { data: { ok: true } };
  }

  @Delete('roles/:id')
  @RequirePermissions('roles:manage')
  @RequireStepUp()
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: { _count: { select: { users: true } } },
    });
    if (!role) throw new NotFoundException();
    if (role.isSystem) throw new ForbiddenException('System roles cannot be deleted');
    if (role._count.users > 0) throw new ConflictException('Role is still assigned to users');
    await this.prisma.$transaction(async (tx) => {
      await tx.role.delete({ where: { id } });
      await this.audit.record(
        {
          actorId: user.id,
          action: 'role.deleted',
          entityType: 'role',
          entityId: id,
          metadata: { key: role.key },
          ...ci,
        },
        tx,
      );
    });
    return { data: { ok: true } };
  }
}
