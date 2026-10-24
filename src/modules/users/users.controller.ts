import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AccessControlService } from '../access-control/access-control.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthService } from '../auth/auth.service';

const userView = {
  id: true,
  email: true,
  fullName: true,
  status: true,
  type: true,
  lastLoginAt: true,
  createdAt: true,
} as const;

class CreateStaffDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(1, 120) fullName!: string;
  /** Initial password; staff must still enrol MFA at first login. */
  @IsString()
  @Length(12, 128)
  @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, { message: 'Password needs upper, lower and a digit' })
  password!: string;
  @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) roleIds!: string[];
}
class ListQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class AssignRoleDto {
  @IsUUID() roleId!: string;
}

@ApiTags('users')
@ApiBearerAuth()
@Controller({ path: 'admin/users', version: '1' })
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ac: AccessControlService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  @RequirePermissions('users:view')
  async list(@Query() q: ListQuery) {
    const pageSize = q.pageSize ?? 25;
    const page = q.page ?? 1;
    const where = { type: 'STAFF' as const };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: { ...userView, roles: { select: { role: { select: { key: true } } } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return {
      data: rows.map(({ roles, ...u }) => ({ ...u, roles: roles.map((r) => r.role.key) })),
      meta: { page, pageSize, total },
    };
  }

  @Post()
  @RequirePermissions('users:create')
  @RequireStepUp()
  async create(
    @Body() dto: CreateStaffDto,
    @CurrentUser() actor: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const email = dto.email.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } }))
      throw new ConflictException('Email already registered');
    for (const roleId of new Set(dto.roleIds)) await this.ac.assertCanGrant(actor.id, roleId);
    const passwordHash = await this.auth.hashPassword(dto.password);
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: { type: 'STAFF', email, fullName: dto.fullName, passwordHash },
        select: userView,
      });
      await tx.userRole.createMany({
        data: [...new Set(dto.roleIds)].map((roleId) => ({
          userId: u.id,
          roleId,
          assignedBy: actor.id,
        })),
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'user.created',
          entityType: 'user',
          entityId: u.id,
          metadata: { roleIds: dto.roleIds },
          ...ci,
        },
        tx,
      );
      return u;
    });
    return { data: user };
  }

  @Post(':id/roles')
  @RequirePermissions('roles:assign')
  @RequireStepUp()
  async assignRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignRoleDto,
    @CurrentUser() actor: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (id === actor.id) throw new ForbiddenException('Cannot change your own roles');
    const target = await this.prisma.user.findFirst({ where: { id, type: 'STAFF' } });
    if (!target || !(await this.prisma.role.findUnique({ where: { id: dto.roleId } })))
      throw new NotFoundException();
    await this.ac.assertCanGrant(actor.id, dto.roleId);
    await this.prisma.$transaction(async (tx) => {
      await tx.userRole.upsert({
        where: { userId_roleId: { userId: id, roleId: dto.roleId } },
        update: {},
        create: { userId: id, roleId: dto.roleId, assignedBy: actor.id },
      });
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'user.role_assigned',
          entityType: 'user',
          entityId: id,
          metadata: { roleId: dto.roleId },
          ...ci,
        },
        tx,
      );
    });
    return { data: { ok: true } };
  }

  /**
   * Account recovery for a staff member who lost their authenticator. Requires fresh MFA from the actor, may not target
   * yourself, and may not touch someone holding permissions you lack. The user must re-enrol at next sign-in.
   */
  @Post(':id/reset-mfa')
  @HttpCode(200)
  @RequirePermissions('users:reset_mfa')
  @RequireStepUp()
  async resetMfa(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (id === actor.id) throw new ForbiddenException('Cannot reset your own MFA');
    const target = await this.prisma.user.findFirst({ where: { id, type: 'STAFF' } });
    if (!target) throw new NotFoundException();
    const [mine, theirs] = await Promise.all([
      this.ac.permissionsOf(actor.id),
      this.ac.permissionsOf(id),
    ]);
    if ([...theirs].some((p) => !mine.has(p)))
      throw new ForbiddenException('Target holds permissions you do not have');
    await this.prisma.$transaction(async (tx) => {
      await tx.mfaFactor.deleteMany({ where: { userId: id } });
      await tx.userSession.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        { actorId: actor.id, action: 'user.mfa_reset', entityType: 'user', entityId: id, ...ci },
        tx,
      );
    });
    if (target.email)
      await this.notifications.notify({
        templateKey: 'auth.mfa_reset',
        channel: 'EMAIL',
        to: { userId: id, email: target.email },
        vars: { name: target.fullName },
        idempotencyKey: `mfareset:${id}:${Date.now()}`,
      });
    return { data: { ok: true } };
  }

  @Patch(':id/disable')
  @RequirePermissions('users:disable')
  @RequireStepUp()
  async disable(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (id === actor.id) throw new ForbiddenException('Cannot disable yourself');
    const target = await this.prisma.user.findFirst({ where: { id, type: 'STAFF' } });
    if (!target) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { status: 'DISABLED' } });
      await tx.userSession.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        { actorId: actor.id, action: 'user.disabled', entityType: 'user', entityId: id, ...ci },
        tx,
      );
    });
    return { data: { ok: true } };
  }
}

/** Who am I + what may I do: the staff UI gates navigation and actions from this. Authoritative checks stay on the server. */
@ApiTags('users')
@ApiBearerAuth()
@Controller({ path: 'admin/me', version: '1' })
export class AdminMeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ac: AccessControlService,
  ) {}

  @Get()
  async me(@CurrentUser() actor: AuthUser) {
    const [user, permissions] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: actor.id },
        select: {
          id: true,
          email: true,
          fullName: true,
          roles: { select: { role: { select: { key: true } } } },
        },
      }),
      this.ac.permissionsOf(actor.id),
    ]);
    if (!user) throw new NotFoundException();
    return {
      data: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        roles: user.roles.map((r) => r.role.key),
        permissions: [...permissions].sort(),
        mfaAt: actor.mfaAt,
      },
    };
  }
}
