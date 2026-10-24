import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { PERMISSIONS_CATALOG, SYSTEM_ROLES } from './permissions';

@Injectable()
export class AccessControlService {
  constructor(private readonly prisma: PrismaService) {}

  async permissionsOf(userId: string): Promise<Set<string>> {
    const rows = await this.prisma.rolePermission.findMany({
      where: { role: { users: { some: { userId } } } },
      select: { permission: { select: { key: true } } },
    });
    return new Set(rows.map((r) => r.permission.key));
  }

  /** Idempotent: safe to run on every deploy. Never removes custom roles. */
  async seedSystemRoles(): Promise<void> {
    for (const [key, description] of Object.entries(PERMISSIONS_CATALOG)) {
      await this.prisma.permission.upsert({
        where: { key },
        update: { description },
        create: { key, description },
      });
    }
    const all = await this.prisma.permission.findMany();
    for (const [key, def] of Object.entries(SYSTEM_ROLES)) {
      const role = await this.prisma.role.upsert({
        where: { key },
        update: { name: def.name, isSystem: true },
        create: { key, name: def.name, isSystem: true },
      });
      const wanted =
        def.permissions === '*' ? all : all.filter((p) => def.permissions.includes(p.key));
      await this.prisma.$transaction([
        this.prisma.rolePermission.deleteMany({ where: { roleId: role.id } }),
        this.prisma.rolePermission.createMany({
          data: wanted.map((p) => ({ roleId: role.id, permissionId: p.id })),
        }),
      ]);
    }
  }

  /**
   * Prevents privilege escalation: an actor may only grant a role whose permissions
   * are a subset of the actor's own.
   */
  async assertCanGrant(actorId: string, roleId: string): Promise<void> {
    const [actorPerms, rolePerms] = await Promise.all([
      this.permissionsOf(actorId),
      this.prisma.rolePermission.findMany({
        where: { roleId },
        select: { permission: { select: { key: true } } },
      }),
    ]);
    const missing = rolePerms.map((r) => r.permission.key).filter((k) => !actorPerms.has(k));
    if (missing.length > 0)
      throw new ForbiddenException('Cannot grant a role exceeding your own permissions');
  }
}
