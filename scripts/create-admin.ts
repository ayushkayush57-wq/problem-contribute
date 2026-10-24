/**
 * Bootstrap the first super admin. No default credentials exist.
 * Usage: ADMIN_EMAIL=... ADMIN_NAME=... ADMIN_PASSWORD=... pnpm create-admin
 * MFA enrolment is forced at first login.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { AccessControlService } from '../src/modules/access-control/access-control.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { AuditService } from '../src/modules/audit/audit.service';

async function main(): Promise<void> {
  const { ADMIN_EMAIL: email, ADMIN_NAME: name, ADMIN_PASSWORD: password } = process.env;
  if (!email || !name || !password) throw new Error('ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD are required');
  if (password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const ac = app.get(AccessControlService);
  const prisma = app.get(PrismaService);
  await ac.seedSystemRoles();
  const role = await prisma.role.findUniqueOrThrow({ where: { key: 'super_admin' } });
  const passwordHash = await app.get(AuthService).hashPassword(password);
  const user = await prisma.user.upsert({
    where: { email: email.toLowerCase() },
    update: {},
    create: { type: 'STAFF', email: email.toLowerCase(), fullName: name, passwordHash },
  });
  await prisma.userRole.upsert({ where: { userId_roleId: { userId: user.id, roleId: role.id } }, update: {}, create: { userId: user.id, roleId: role.id } });
  await app.get(AuditService).record({ action: 'bootstrap.super_admin_ensured', actorType: 'SYSTEM', entityType: 'user', entityId: user.id });
  console.log(`super_admin ready: ${user.email} (id ${user.id})`);
  await app.close();
}
void main();
