import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { auth, bootApp, login, makeStaff, PASSWORD, resetData, totp } from './helpers';

describe('auth, RBAC, audit, consent (e2e, real Postgres)', () => {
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
  });

  describe('login', () => {
    it('rejects bad password and unknown user identically', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      const a = await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: u.email, password: 'wrong-wrong-12' })
        .expect(401);
      const b = await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@example.test', password: 'wrong-wrong-12' })
        .expect(401);
      expect(a.body.detail).toEqual(b.body.detail);
    });

    it('password alone never yields an access token (MFA mandatory)', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      const r = await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: u.email, password: PASSWORD })
        .expect(200);
      expect(r.body.accessToken).toBeUndefined();
      expect(r.body.mfa).toBe('ENROLL');
      await request(srv()).get('/api/v1/admin/users').set(auth(r.body.mfaToken)).expect(401); // mfa token is not an access token
    });

    it('locks account after repeated failures, even for the right password', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      for (let i = 0; i < 5; i++)
        await request(srv())
          .post('/api/v1/auth/login')
          .send({ email: u.email, password: 'wrong-wrong-12' })
          .expect(401);
      await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: u.email, password: PASSWORD })
        .expect(401);
    });

    it('rejects a wrong TOTP and a replayed TOTP', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      const l = await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: u.email, password: PASSWORD });
      const e = await request(srv())
        .post('/api/v1/auth/mfa/enroll')
        .send({ mfaToken: l.body.mfaToken })
        .expect(200);
      await request(srv())
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: l.body.mfaToken, code: '000000' })
        .expect(401);
      const code = totp(e.body.secret);
      await request(srv())
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: l.body.mfaToken, code })
        .expect(200);
      await request(srv())
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: l.body.mfaToken, code })
        .expect(401); // replay
    });

    it('stores the TOTP secret encrypted', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, u.email);
      const f = await prisma.mfaFactor.findFirstOrThrow({ where: { userId: u.id } });
      expect(f.secretEncrypted).not.toContain(s.secret);
      expect(f.secretEncrypted.startsWith('v2.k1.')).toBe(true);
    });
  });

  describe('sessions', () => {
    it('rotates refresh tokens and revokes the family on reuse', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, u.email);
      const r1 = await request(srv())
        .post('/api/v1/auth/refresh')
        .set('Cookie', s.cookie)
        .expect(200);
      const newCookie = (r1.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
      expect(newCookie).not.toBe(s.cookie);
      await request(srv()).get('/api/v1/admin/users').set(auth(r1.body.accessToken)).expect(200);
      // replay the old token => family killed, new token dead too
      await request(srv()).post('/api/v1/auth/refresh').set('Cookie', s.cookie).expect(401);
      await request(srv()).post('/api/v1/auth/refresh').set('Cookie', newCookie).expect(401);
      await request(srv()).get('/api/v1/admin/users').set(auth(r1.body.accessToken)).expect(401);
    });

    it('allows exactly one of two concurrent refreshes', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, u.email);
      const results = await Promise.all([
        request(srv()).post('/api/v1/auth/refresh').set('Cookie', s.cookie),
        request(srv()).post('/api/v1/auth/refresh').set('Cookie', s.cookie),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    });

    it('logout revokes the access token immediately; logout-all revokes every session', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      const a = await login(app, u.email);
      const b = await login(app, u.email, a.secret);
      await request(srv()).post('/api/v1/auth/logout').set(auth(a.accessToken)).expect(204);
      await request(srv()).get('/api/v1/admin/users').set(auth(a.accessToken)).expect(401);
      await request(srv()).get('/api/v1/admin/users').set(auth(b.accessToken)).expect(200);
      await request(srv()).post('/api/v1/auth/logout-all').set(auth(b.accessToken)).expect(204);
      await request(srv()).get('/api/v1/admin/users').set(auth(b.accessToken)).expect(401);
    });

    it('disabling a user kills live sessions', async () => {
      const admin = await makeStaff(prisma, ['super_admin']);
      const victim = await makeStaff(prisma, ['read_only_auditor']);
      const a = await login(app, admin.email);
      const v = await login(app, victim.email);
      const step = await request(srv())
        .post('/api/v1/auth/step-up')
        .set(auth(a.accessToken))
        .send({ code: totp(a.secret, 30) })
        .expect(200);
      await request(srv())
        .patch(`/api/v1/admin/users/${victim.id}/disable`)
        .set(auth(step.body.accessToken))
        .expect(200);
      await request(srv()).get('/api/v1/admin/users').set(auth(v.accessToken)).expect(401);
    });
  });

  describe('authorization', () => {
    it('401 without token, 403 without permission, 200 with permission', async () => {
      const auditor = await makeStaff(prisma, ['read_only_auditor']);
      const s = await login(app, auditor.email);
      await request(srv()).get('/api/v1/admin/users').expect(401);
      await request(srv()).get('/api/v1/admin/users').set(auth(s.accessToken)).expect(200);
      await request(srv())
        .post('/api/v1/admin/roles')
        .set(auth(s.accessToken))
        .send({ key: 'x_role', name: 'X', permissions: [] })
        .expect(403);
    });

    it('sensitive actions need a fresh step-up, not just a session', async () => {
      const admin = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, admin.email);
      const body = {
        email: 'new.staff@example.test',
        fullName: 'New Staff',
        password: 'Another-Strong-Pass1',
        roleIds: [],
      };
      // login verified MFA just now, so it is "fresh"; age the session's MFA to force step-up
      await prisma.userSession.updateMany({
        where: { userId: admin.id },
        data: { mfaVerifiedAt: new Date(Date.now() - 3600_000) },
      });
      const denied = await request(srv())
        .post('/api/v1/admin/users')
        .set(auth(s.accessToken))
        .send(body)
        .expect(403);
      expect(denied.body.detail.message).toMatch(/Step-up/);
      expect(denied.body.detail.code).toBe('STEP_UP_REQUIRED');
      const up = await request(srv())
        .post('/api/v1/auth/step-up')
        .set(auth(s.accessToken))
        .send({ code: totp(s.secret, 30) })
        .expect(200);
      await request(srv())
        .post('/api/v1/admin/users')
        .set(auth(up.body.accessToken))
        .send(body)
        .expect(201);
    });

    it('blocks privilege escalation via role assignment', async () => {
      const superAdmin = await prisma.role.findUniqueOrThrow({ where: { key: 'super_admin' } });
      const perm = await prisma.permission.findUniqueOrThrow({ where: { key: 'roles:assign' } });
      const urole = await prisma.permission.findUniqueOrThrow({ where: { key: 'users:view' } });
      const custom = await prisma.role.create({ data: { key: 'assigner', name: 'Assigner' } });
      await prisma.rolePermission.createMany({
        data: [
          { roleId: custom.id, permissionId: perm.id },
          { roleId: custom.id, permissionId: urole.id },
        ],
      });
      const assigner = await makeStaff(prisma, ['assigner']);
      const target = await makeStaff(prisma, []);
      const s = await login(app, assigner.email);
      const res = await request(srv())
        .post(`/api/v1/admin/users/${target.id}/roles`)
        .set(auth(s.accessToken))
        .send({ roleId: superAdmin.id });
      expect(res.status).toBe(403);
      expect(await prisma.userRole.count({ where: { userId: target.id } })).toBe(0);
    });

    it('rejects unknown fields (mass assignment)', async () => {
      const admin = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, admin.email);
      const r = await request(srv()).post('/api/v1/admin/users').set(auth(s.accessToken)).send({
        email: 'a@example.test',
        fullName: 'A',
        password: 'Another-Strong-Pass1',
        roleIds: [],
        status: 'ACTIVE',
        type: 'STAFF',
      });
      expect(r.status).toBe(400);
    });
  });

  describe('audit log', () => {
    it('records privileged actions in a verifiable hash chain', async () => {
      const admin = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, admin.email);
      await request(srv())
        .post('/api/v1/admin/users')
        .set(auth(s.accessToken))
        .send({
          email: 'n@example.test',
          fullName: 'N',
          password: 'Another-Strong-Pass1',
          roleIds: [],
        })
        .expect(201);
      const list = await request(srv())
        .get('/api/v1/admin/audit-logs?action=user.created')
        .set(auth(s.accessToken))
        .expect(200);
      expect(list.body.data).toHaveLength(1);
      const v = await request(srv())
        .get('/api/v1/admin/audit-logs/verify')
        .set(auth(s.accessToken))
        .expect(200);
      expect(v.body).toMatchObject({ ok: true, brokenAtId: null });
      expect(v.body.checked).toBeGreaterThanOrEqual(2);
    });

    it('cannot be updated or deleted, even with direct SQL', async () => {
      const admin = await makeStaff(prisma, ['super_admin']);
      await login(app, admin.email);
      await expect(prisma.$executeRawUnsafe(`UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(
        /append-only/,
      );
      await expect(prisma.$executeRawUnsafe(`DELETE FROM audit_logs`)).rejects.toThrow(
        /append-only/,
      );
    });

    it('detects tampering', async () => {
      const admin = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, admin.email);
      await request(srv()).post('/api/v1/auth/logout-all').set(auth(s.accessToken));
      const s2 = await login(app, admin.email, s.secret);
      // simulate an attacker with superuser rights disabling the trigger
      await prisma.$executeRawUnsafe(
        'ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_append_only',
      );
      await prisma.$executeRawUnsafe(
        `UPDATE audit_logs SET action = 'forged' WHERE id = (SELECT min(id) FROM audit_logs)`,
      );
      await prisma.$executeRawUnsafe(
        'ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_append_only',
      );
      const v = await request(srv())
        .get('/api/v1/admin/audit-logs/verify')
        .set(auth(s2.accessToken))
        .expect(200);
      expect(v.body.ok).toBe(false);
    });
  });

  describe('consent', () => {
    it('versions text, appends withdrawals, and treats old-version consent as void', async () => {
      const admin = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, admin.email);
      const text1 = 'I agree to share my details with the selected lender for a loan enquiry.';
      const up = await request(srv())
        .post('/api/v1/auth/step-up')
        .set(auth(s.accessToken))
        .send({ code: totp(s.secret, 30) })
        .expect(200);
      const t = up.body.accessToken as string;
      await request(srv())
        .post('/api/v1/admin/consent-versions')
        .set(auth(t))
        .send({ purpose: 'LEAD_SUBMISSION', text: text1 })
        .expect(201);
      const cur = await request(srv()).get('/api/v1/consent/LEAD_SUBMISSION/current').expect(200);
      expect(cur.body.data.version).toBe(1);

      const { ConsentService } = await import('../../src/modules/consent/consent.service');
      const consent = app.get(ConsentService);
      expect(await consent.hasConsent('LEAD', 'lead-1', 'LEAD_SUBMISSION')).toBe(false); // no record = no consent
      await consent.record('LEAD', 'lead-1', 'LEAD_SUBMISSION', true, 'WEB');
      expect(await consent.hasConsent('LEAD', 'lead-1', 'LEAD_SUBMISSION')).toBe(true);
      await consent.record('LEAD', 'lead-1', 'LEAD_SUBMISSION', false, 'WEB');
      expect(await consent.hasConsent('LEAD', 'lead-1', 'LEAD_SUBMISSION')).toBe(false);
      await consent.record('LEAD', 'lead-1', 'LEAD_SUBMISSION', true, 'WEB');
      // text changes => v2; consent given for v1 no longer counts
      await request(srv())
        .post('/api/v1/admin/consent-versions')
        .set(auth(t))
        .send({ purpose: 'LEAD_SUBMISSION', text: text1 + ' Updated terms apply.' })
        .expect(201);
      expect(await consent.hasConsent('LEAD', 'lead-1', 'LEAD_SUBMISSION')).toBe(false);
      await expect(
        prisma.$executeRawUnsafe(`UPDATE consent_records SET granted = true`),
      ).rejects.toThrow(/append-only/);
    });
  });

  describe('rate limiting', () => {
    it('throttles login attempts per IP', async () => {
      const prev = process.env.THROTTLE_LOGIN_PER_MINUTE;
      process.env.THROTTLE_LOGIN_PER_MINUTE = '3';
      try {
        const codes: number[] = [];
        for (let i = 0; i < 5; i++) {
          const r = await request(srv())
            .post('/api/v1/auth/login')
            .set('X-Forwarded-For', '203.0.113.9')
            .send({ email: 'x@example.test', password: 'wrong-wrong-12' });
          codes.push(r.status);
        }
        expect(codes).toContain(429);
      } finally {
        process.env.THROTTLE_LOGIN_PER_MINUTE = prev;
      }
    });
  });
});
