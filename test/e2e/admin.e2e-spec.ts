import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { auth, bootApp, login, makeStaff, PASSWORD, resetData } from './helpers';

describe('admin foundation (e2e, real Postgres)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const srv = () => app.getHttpServer();
  const put = (path: string, token: string, body: object) =>
    request(srv()).put(`/api/v1${path}`).set(auth(token)).send(body);
  const get = (path: string, token: string) =>
    request(srv()).get(`/api/v1${path}`).set(auth(token));
  const post = (path: string, token: string, body: object = {}) =>
    request(srv()).post(`/api/v1${path}`).set(auth(token)).send(body);

  async function admin(roles = ['super_admin']) {
    const u = await makeStaff(prisma, roles);
    const s = await login(app, u.email);
    return { ...u, token: s.accessToken, session: s };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  describe('settings', () => {
    it('applies a non-sensitive setting immediately and audits before/after', async () => {
      const a = await admin();
      const r = await put('/admin/settings/leads.dedupe_window_days', a.token, {
        value: 45,
      }).expect(200);
      expect(r.body.data.applied).toBe(true);
      const list = await get('/admin/settings', a.token).expect(200);
      const s = list.body.data.find((x: { key: string }) => x.key === 'leads.dedupe_window_days');
      expect(s).toMatchObject({ value: 45, isDefault: false });
      const log = await get('/admin/audit-logs?action=setting.changed', a.token).expect(200);
      expect(log.body.data[0].metadata).toEqual({ from: 30, to: 45 });
    });

    it('rejects unknown keys, wrong types and out-of-range values', async () => {
      const a = await admin();
      await put('/admin/settings/not.a.setting', a.token, { value: 1 }).expect(404);
      await put('/admin/settings/leads.dedupe_window_days', a.token, { value: 'x' }).expect(400);
      await put('/admin/settings/leads.dedupe_window_days', a.token, { value: 100000 }).expect(400);
    });

    it('needs settings:manage', async () => {
      const aud = await admin(['read_only_auditor']);
      await put('/admin/settings/platform.maintenance_mode', aud.token, { value: true }).expect(
        403,
      );
    });
  });

  describe('maker-checker approvals', () => {
    const KEY = 'compliance.insurance_distribution_enabled';

    it('sensitive setting is NOT applied until a different person approves', async () => {
      const maker = await admin();
      const checker = await admin();
      const r = await put(`/admin/settings/${KEY}`, maker.token, { value: true }).expect(202);
      expect(r.body.data.applied).toBe(false);
      const id = r.body.data.approvalId as string;
      const before = await get('/admin/settings', maker.token);
      const row = before.body.data.find((x: { key: string }) => x.key === KEY);
      expect(row.value).toBe(false);
      expect(row.pendingApproval.id).toBe(id);

      await post(`/admin/approvals/${id}/approve`, maker.token).expect(403); // self-approval
      await post(`/admin/approvals/${id}/approve`, checker.token, {
        note: 'licence verified',
      }).expect(201);

      const after = await get('/admin/settings', checker.token);
      expect(after.body.data.find((x: { key: string }) => x.key === KEY).value).toBe(true);
      const log = await get('/admin/audit-logs?entityType=approval', checker.token);
      expect(log.body.data.map((l: { action: string }) => l.action).sort()).toEqual([
        'approval.approved',
        'approval.requested',
      ]);
    });

    it('checker without the underlying permission cannot approve', async () => {
      const maker = await admin();
      const weak = await admin(['security_admin']); // no approvals:decide
      const r = await put(`/admin/settings/${KEY}`, maker.token, { value: true });
      await post(`/admin/approvals/${r.body.data.approvalId}/approve`, weak.token).expect(403);
      expect((await prisma.approvalRequest.findFirstOrThrow()).status).toBe('PENDING');
    });

    it('reject leaves the setting untouched; request cannot be decided twice', async () => {
      const maker = await admin();
      const checker = await admin();
      const r = await put(`/admin/settings/${KEY}`, maker.token, { value: true });
      const id = r.body.data.approvalId;
      await post(`/admin/approvals/${id}/reject`, checker.token, { note: 'no' }).expect(400); // note too short
      await post(`/admin/approvals/${id}/reject`, checker.token, {
        note: 'licence not on file',
      }).expect(201);
      await post(`/admin/approvals/${id}/approve`, checker.token).expect(409);
      expect(await prisma.systemSetting.count({ where: { key: KEY } })).toBe(0);
    });

    it('concurrent approve + reject: exactly one decision wins and effects match it', async () => {
      const maker = await admin();
      const c1 = await admin();
      const c2 = await admin();
      const r = await put(`/admin/settings/${KEY}`, maker.token, { value: true });
      const id = r.body.data.approvalId;
      const res = await Promise.all([
        post(`/admin/approvals/${id}/approve`, c1.token),
        post(`/admin/approvals/${id}/reject`, c2.token, { note: 'conflicting decision' }),
      ]);
      expect(res.map((x) => x.status).sort()).toEqual([201, 409]);
      const final = await prisma.approvalRequest.findUniqueOrThrow({ where: { id } });
      const applied = (await prisma.systemSetting.count({ where: { key: KEY } })) === 1;
      expect(applied).toBe(final.status === 'APPROVED');
    });

    it('only one pending request per setting; only the requester can cancel', async () => {
      const maker = await admin();
      const other = await admin();
      const r = await put(`/admin/settings/${KEY}`, maker.token, { value: true }).expect(202);
      await put(`/admin/settings/${KEY}`, maker.token, { value: false }).expect(409);
      await post(`/admin/approvals/${r.body.data.approvalId}/cancel`, other.token).expect(404);
      await post(`/admin/approvals/${r.body.data.approvalId}/cancel`, maker.token).expect(201);
      await put(`/admin/settings/${KEY}`, maker.token, { value: false }).expect(202); // allowed again
    });

    it('database itself refuses a self-decided row', async () => {
      const maker = await admin();
      await put(`/admin/settings/${KEY}`, maker.token, { value: true });
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE approval_requests SET status='APPROVED', decided_by = requested_by, decided_at = now()`,
        ),
      ).rejects.toThrow(/approval_maker_checker/);
    });
  });

  describe('feature flags', () => {
    it('missing flag is disabled; set, list, audit', async () => {
      const a = await admin();
      const { FeatureFlagsService } =
        await import('../../src/modules/feature-flags/feature-flags.service');
      const flags = app.get(FeatureFlagsService);
      expect(await flags.isEnabled('affiliate.portal')).toBe(false);
      await put('/admin/feature-flags/affiliate.portal', a.token, {
        enabled: true,
        description: 'Affiliate portal',
      }).expect(200);
      expect(await flags.isEnabled('affiliate.portal')).toBe(true);
      await put('/admin/feature-flags/affiliate.portal', a.token, { enabled: false }).expect(200);
      expect(await flags.isEnabled('affiliate.portal')).toBe(false);
      const log = await get('/admin/audit-logs?action=feature_flag.changed', a.token);
      expect(log.body.data).toHaveLength(2);
      expect(log.body.data[0].metadata).toEqual({ from: true, to: false });
    });

    it('validates key, needs flags:manage', async () => {
      const a = await admin();
      const aud = await admin(['read_only_auditor']);
      await put('/admin/feature-flags/BAD%20KEY', a.token, { enabled: true }).expect(400);
      await put('/admin/feature-flags/ok.flag', aud.token, { enabled: true }).expect(403);
      await get('/admin/feature-flags', aud.token).expect(200);
    });
  });

  describe('dashboard', () => {
    it('reports real counts and lists unavailable metrics instead of inventing them', async () => {
      const a = await admin();
      await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: a.email, password: 'wrong-wrong-12' })
        .expect(401);
      await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: a.email, password: 'wrong-wrong-12' })
        .expect(401);
      await admin(['read_only_auditor']);
      const maker = await put(
        '/admin/settings/compliance.insurance_distribution_enabled',
        a.token,
        { value: true },
      );
      expect(maker.status).toBe(202);

      const r = await get('/admin/dashboard/summary', a.token).expect(200);
      const d = r.body.data;
      expect(d.staff.total).toBe(2);
      expect(d.staff.activeSessions).toBe(2);
      expect(d.governance.pendingApprovals).toBe(1);
      expect(d.security.loginFailed).toBe(2);
      expect(d.security.loginSuccess).toBe(2);
      expect(d.system.database).toBe('ok');
      expect(d.notYetAvailable.join(' ')).toMatch(/revenue/);
      expect(d.notYetAvailable.join(' ')).not.toMatch(/leads|commissions/); // now backed by data
      expect(d.leads.total).toBe(0); // a real zero from a real query
      expect(d.leads.leadToApplicationRate).toBeNull(); // undefined ratios are null, never 0%
    });

    it('omits security section without audit:view; validates range', async () => {
      const admin1 = await admin();
      const perm = await prisma.permission.findUniqueOrThrow({ where: { key: 'dashboard:view' } });
      const role = await prisma.role.create({ data: { key: 'dash_only', name: 'Dash only' } });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: perm.id } });
      const u = await makeStaff(prisma, ['dash_only']);
      const s = await login(app, u.email);
      const r = await get('/admin/dashboard/summary', s.accessToken).expect(200);
      expect(r.body.data.security).toBeUndefined();
      await get('/admin/dashboard/summary?from=2026-02-01&to=2026-01-01', admin1.token).expect(400);
      await get('/admin/dashboard/summary?from=2020-01-01&to=2026-01-01', admin1.token).expect(400);
      await get('/admin/dashboard/summary?from=garbage', admin1.token).expect(400);
    });
  });

  describe('roles', () => {
    it('custom roles can be edited and deleted; system roles cannot; assigned roles cannot be deleted', async () => {
      const a = await admin();
      const created = await post('/admin/roles', a.token, {
        key: 'ops_viewer',
        name: 'Ops viewer',
        permissions: ['users:view'],
      }).expect(201);
      const id = created.body.data.id as string;
      await put(`/admin/roles/${id}`, a.token, {
        name: 'Ops viewer 2',
        permissions: ['users:view', 'audit:view'],
      }).expect(200);
      const roles = await get('/admin/roles', a.token);
      expect(
        roles.body.data.find((r: { key: string }) => r.key === 'ops_viewer').permissions,
      ).toEqual(['audit:view', 'users:view']);

      const sys = await prisma.role.findUniqueOrThrow({ where: { key: 'super_admin' } });
      await put(`/admin/roles/${sys.id}`, a.token, { name: 'x', permissions: [] }).expect(403);
      await request(srv()).delete(`/api/v1/admin/roles/${sys.id}`).set(auth(a.token)).expect(403);

      const member = await makeStaff(prisma, ['ops_viewer']);
      await request(srv()).delete(`/api/v1/admin/roles/${id}`).set(auth(a.token)).expect(409);
      await prisma.userRole.deleteMany({ where: { userId: member.id } });
      await request(srv()).delete(`/api/v1/admin/roles/${id}`).set(auth(a.token)).expect(200);
    });

    it('cannot put permissions you do not hold into a role', async () => {
      const sec = await admin(['security_admin']);
      const perm = await prisma.permission.findUniqueOrThrow({ where: { key: 'roles:manage' } });
      const r = await prisma.role.create({ data: { key: 'mgr', name: 'Mgr' } });
      await prisma.rolePermission.create({ data: { roleId: r.id, permissionId: perm.id } });
      const m = await makeStaff(prisma, ['mgr']);
      const s = await login(app, m.email);
      // mgr holds only roles:manage, not users:disable -> cannot create a role containing it
      await post('/admin/roles', s.accessToken, {
        key: 'sneaky',
        name: 'Sneaky',
        permissions: ['users:disable'],
      }).expect(403);
      expect(sec.id).toBeDefined();
    });
  });

  describe('password change', () => {
    it('requires current password, revokes other sessions, new password works', async () => {
      const u = await makeStaff(prisma, ['super_admin']);
      const s1 = await login(app, u.email);
      const s2 = await login(app, u.email, s1.secret);
      const NEW = 'Brand-New-Passw0rd!';
      await post('/auth/change-password', s2.accessToken, {
        currentPassword: 'wrong-wrong-12',
        newPassword: NEW,
      }).expect(401);
      await post('/auth/change-password', s2.accessToken, {
        currentPassword: PASSWORD,
        newPassword: 'weak',
      }).expect(400);
      await post('/auth/change-password', s2.accessToken, {
        currentPassword: PASSWORD,
        newPassword: NEW,
      }).expect(204);
      await get('/admin/users', s1.accessToken).expect(401); // other session revoked
      await get('/admin/users', s2.accessToken).expect(200); // current session kept
      await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: u.email, password: PASSWORD })
        .expect(401);
      await request(srv())
        .post('/api/v1/auth/login')
        .send({ email: u.email, password: NEW })
        .expect(200);
    });
  });
});
