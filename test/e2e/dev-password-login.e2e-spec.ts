import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { auth, bootApp, makeStaff, PASSWORD, resetData } from './helpers';

// Must be set before the app (and its validated env) is created.
process.env.DEV_STAFF_PASSWORD_ONLY = 'true';

describe('DEV_STAFF_PASSWORD_ONLY (local development convenience, refused in production)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const srv = () => app.getHttpServer();
  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
    delete process.env.DEV_STAFF_PASSWORD_ONLY;
  });

  it('issues a session from email + password alone, still rejects wrong passwords, and audits it', async () => {
    const u = await makeStaff(prisma, ['super_admin']);
    await request(srv())
      .post('/api/v1/auth/login')
      .send({ email: u.email, password: 'wrong-wrong-12' })
      .expect(401);
    const ok = await request(srv())
      .post('/api/v1/auth/login')
      .send({ email: u.email, password: PASSWORD })
      .expect(200);
    expect(ok.body.accessToken).toBeDefined();
    expect(ok.body.mfaToken).toBeUndefined();
    expect(String(ok.headers['set-cookie'])).toMatch(/refresh_token=/);
    await request(srv()).get('/api/v1/admin/me').set(auth(ok.body.accessToken)).expect(200);
    expect(await prisma.auditLog.count({ where: { action: 'auth.login_dev_password_only' } })).toBe(
      1,
    );
  });

  it('keeps permissions enforced: a limited role is still refused', async () => {
    const u = await makeStaff(prisma, ['sales_agent']);
    const ok = await request(srv())
      .post('/api/v1/auth/login')
      .send({ email: u.email, password: PASSWORD })
      .expect(200);
    await request(srv()).get('/api/v1/admin/users').set(auth(ok.body.accessToken)).expect(403);
  });
});
