import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { JobsService } from '../../src/infrastructure/jobs/jobs.service';
import { SimulatorLeadAdapter } from '../../src/integrations/simulators';
import { CryptoService } from '../../src/common/crypto/crypto.service';
import { ConsentService } from '../../src/modules/consent/consent.service';
import {
  auth,
  bootApp,
  consentsAll,
  customerLogin,
  login,
  makeStaff,
  newPhone,
  resetData,
  seedConsent,
  setSetting,
  signWebhook,
} from './helpers';

describe('leads CRM, assignment, partner routing, webhooks, applications (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jobs: JobsService;
  let adapter: SimulatorLeadAdapter;
  const srv = () => app.getHttpServer();
  const SECRET = 'whsec_' + 'k'.repeat(32);

  const api = (m: 'get' | 'post' | 'put', path: string, token?: string, body?: object) => {
    let r = request(srv())[m](`/api/v1${path}`);
    if (token) r = r.set(auth(token));
    return body ? r.send(body) : r;
  };
  async function staff(roles: string[]) {
    const u = await makeStaff(prisma, roles);
    const s = await login(app, u.email);
    return { id: u.id, token: s.accessToken };
  }
  const drain = async () => {
    for (let i = 0; i < 5; i++) if ((await jobs.runDue(50)) === 0) break;
  };

  /** Published loan product + approved partner wired for lead delivery. */
  async function world(opts: { simulate?: string } = {}) {
    await seedConsent(app);
    await setSetting(prisma, 'compliance.regulated_lending_referrals_enabled', true);
    const cat = await prisma.productCategory.upsert({
      where: { key: 'personal_loan' },
      update: {},
      create: { key: 'personal_loan', name: 'Personal Loan', vertical: 'LOAN' },
    });
    const partner = await prisma.partner.create({
      data: {
        publicId: `prt_${Date.now()}${Math.floor(Math.random() * 1e6)}`,
        legalName: 'Bank A',
        displayName: 'Bank A',
        type: 'LENDER',
        status: 'APPROVED',
        coverage: ['IN'],
        contactEmail: 'a@b.test',
      },
    });
    await prisma.partnerContract.create({
      data: {
        partnerId: partner.id,
        reference: 'C1',
        effectiveFrom: new Date(Date.now() - 86_400_000),
        terms: {},
      },
    });
    const crypto = app.get(CryptoService);
    await prisma.partnerIntegration.create({
      data: {
        partnerId: partner.id,
        kind: 'LEAD_SUBMISSION',
        adapter: 'simulator',
        mode: 'SIMULATOR',
        enabled: true,
        config: { simulate: opts.simulate ?? 'ok', fields: ['name', 'phone', 'city'] },
        webhookSecretEncrypted: crypto.encrypt(SECRET),
      },
    });
    const admin = await makeStaff(prisma, ['super_admin']);
    const product = await prisma.product.create({
      data: {
        publicId: `prd_${Date.now()}${Math.floor(Math.random() * 1e6)}`,
        slug: `pl-${Date.now()}${Math.floor(Math.random() * 1e6)}`,
        name: 'PL',
        categoryId: cat.id,
        partnerId: partner.id,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        dataSource: 'x',
        lastVerifiedAt: new Date(),
        disclaimers: ['d'],
        documentsRequired: ['pan', 'salary_slip'],
        createdBy: admin.id,
        updatedBy: admin.id,
        loan: { create: { loanType: 'PERSONAL', maxAmountMinor: 500_000_000n } },
      },
    });
    await prisma.partnerProduct.create({
      data: { partnerId: partner.id, productId: product.id, approved: true },
    });
    return { cat, partner, product };
  }

  const leadBody = (slug: string, extra: object = {}) => ({
    productSlug: slug,
    name: 'Asha Verma',
    phone: newPhone(),
    email: 'asha@example.test',
    city: 'Pune',
    requestedAmountMinor: 20_000_000,
    consents: consentsAll(),
    ...extra,
  });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    jobs = app.get(JobsService);
    adapter = app.get(SimulatorLeadAdapter);
  });
  beforeEach(async () => {
    await resetData(prisma);
    adapter.received.clear();
    adapter.calls = 0;
  });
  afterAll(async () => {
    await app.close();
  });

  // The workflow table is reseeded on boot only; reseed after truncation.
  beforeEach(async () => {
    const { LeadsService } = await import('../../src/modules/leads/leads.service');
    await app.get(LeadsService).onModuleInit();
  });

  describe('public lead capture', () => {
    it('requires consent, rejects stale consent text, and fails closed if no text exists', async () => {
      const w = await world();
      await api('post', '/leads', undefined, leadBody(w.product.slug, { consents: [] })).expect(
        400,
      );
      await api(
        'post',
        '/leads',
        undefined,
        leadBody(w.product.slug, {
          consents: [{ purpose: 'LEAD_SUBMISSION', version: 1, granted: false }],
        }),
      ).expect(400);
      await api(
        'post',
        '/leads',
        undefined,
        leadBody(w.product.slug, {
          consents: [{ purpose: 'LEAD_SUBMISSION', version: 7, granted: true }],
        }),
      ).expect(409);
      await prisma.consentRecord.deleteMany({});
      await prisma.consentVersion.deleteMany({});
      await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(503); // no consent text configured
    });

    it('stores PII encrypted, records consent evidence, queues assignment, and is not an oracle for duplicates', async () => {
      const w = await world();
      const body = leadBody(w.product.slug);
      const r1 = await api('post', '/leads', undefined, body).expect(202);
      const r2 = await api('post', '/leads', undefined, { ...body, name: 'Asha V' }).expect(202); // duplicate
      expect(Object.keys(r1.body.data)).toEqual(Object.keys(r2.body.data));
      const leads = await prisma.lead.findMany({ orderBy: { createdAt: 'asc' } });
      expect(leads.map((l) => l.status)).toEqual(['CONSENT_VERIFIED', 'DUPLICATE']);
      expect(leads[1]!.duplicateOfId).toBe(leads[0]!.id);
      expect(JSON.stringify(leads)).not.toContain(body.phone);
      expect(JSON.stringify(leads)).not.toContain('asha@example.test');
      const consent = await prisma.consentRecord.findMany({
        where: { subjectType: 'LEAD', subjectId: leads[0]!.id },
      });
      expect(consent.map((c) => c.granted).sort()).toEqual([false, true, true]);
      expect(await prisma.job.count({ where: { queue: 'lead.assign' } })).toBe(1); // duplicates are not assigned
    });

    it('phone formats normalise to one identity for dedupe', async () => {
      const w = await world();
      const p = newPhone();
      await api('post', '/leads', undefined, leadBody(w.product.slug, { phone: p })).expect(202);
      await api(
        'post',
        '/leads',
        undefined,
        leadBody(w.product.slug, { phone: `+91 ${p.slice(0, 5)} ${p.slice(5)}` }),
      ).expect(202);
      expect((await prisma.lead.findMany()).filter((l) => l.status === 'DUPLICATE')).toHaveLength(
        1,
      );
    });

    it('Idempotency-Key: replay returns the same lead; reuse with another body is 422', async () => {
      const w = await world();
      const body = leadBody(w.product.slug);
      const a = await request(srv())
        .post('/api/v1/leads')
        .set('Idempotency-Key', 'key-12345678')
        .send(body)
        .expect(202);
      const b = await request(srv())
        .post('/api/v1/leads')
        .set('Idempotency-Key', 'key-12345678')
        .send(body)
        .expect(202);
      expect(a.body.data.reference).toBe(b.body.data.reference);
      expect(await prisma.lead.count()).toBe(1);
      await request(srv())
        .post('/api/v1/leads')
        .set('Idempotency-Key', 'key-12345678')
        .send({ ...body, name: 'Someone Else' })
        .expect(422);
      await request(srv()).post('/api/v1/leads').set('Idempotency-Key', 'x').send(body).expect(400);
    });

    it('concurrent identical idempotent requests create exactly one lead', async () => {
      const w = await world();
      const body = leadBody(w.product.slug);
      const res = await Promise.all(
        [1, 2, 3, 4].map(() =>
          request(srv()).post('/api/v1/leads').set('Idempotency-Key', 'race-key-1234').send(body),
        ),
      );
      expect(res.every((r) => r.status === 202)).toBe(true);
      expect(await prisma.lead.count()).toBe(1);
    });

    it('rejects unknown/unpublished products, mass-assignment fields and bad phone numbers', async () => {
      const w = await world();
      await api('post', '/leads', undefined, leadBody('no-such-product')).expect(404);
      await api('post', '/leads', undefined, leadBody(w.product.slug, { phone: '123' })).expect(
        400,
      );
      await api(
        'post',
        '/leads',
        undefined,
        leadBody(w.product.slug, { status: 'CONVERTED', assignedUserId: 'x' }),
      ).expect(400);
      await prisma.product.update({ where: { id: w.product.id }, data: { status: 'DRAFT' } });
      await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(404);
    });
  });

  describe('assignment & access scope', () => {
    async function team(w: Awaited<ReturnType<typeof world>>, caps: number[]) {
      const mgr = await staff(['sales_manager']);
      const agents = [];
      for (let i = 0; i < caps.length; i++) agents.push(await staff(['sales_agent']));
      const t = await prisma.team.create({ data: { name: `T${Date.now()}${Math.random()}` } });
      for (const [i, a] of agents.entries())
        await prisma.teamMember.create({
          data: { teamId: t.id, userId: a.id, maxOpenLeads: caps[i]! },
        });
      await prisma.routingRule.create({
        data: { name: 'all loans', priority: 10, teamId: t.id, conditions: { vertical: 'LOAN' } },
      });
      expect(w).toBeDefined();
      return { mgr, agents, team: t };
    }

    it('round-robins under equal load and respects per-agent capacity', async () => {
      const w = await world();
      const { agents } = await team(w, [2, 1]);
      for (let i = 0; i < 4; i++)
        await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(202);
      await drain();
      const got = await prisma.lead.groupBy({
        by: ['assignedUserId'],
        _count: { _all: true },
        where: { assignedUserId: { not: null } },
      });
      const byAgent = Object.fromEntries(got.map((g) => [g.assignedUserId, g._count._all]));
      expect(byAgent[agents[0]!.id]).toBe(2);
      expect(byAgent[agents[1]!.id]).toBe(1);
      expect(
        await prisma.lead.count({ where: { assignedUserId: null, status: 'CONSENT_VERIFIED' } }),
      ).toBe(1); // no capacity left
      expect(
        (await prisma.lead.findMany({ where: { assignedUserId: { not: null } } })).every(
          (l) => l.status === 'ASSIGNED',
        ),
      ).toBe(true);
    });

    it('agents see only their own leads (IDOR-safe 404); managers see all; reveal is audited', async () => {
      const w = await world();
      const { agents, mgr } = await team(w, [5, 5]);
      for (let i = 0; i < 2; i++)
        await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(202);
      await drain();
      const [a0, a1] = agents as [(typeof agents)[0], (typeof agents)[0]];
      const mine = await api('get', '/admin/leads', a0!.token).expect(200);
      expect(mine.body.meta.total).toBe(1);
      const other = await prisma.lead.findFirstOrThrow({ where: { assignedUserId: a1!.id } });
      await api('get', `/admin/leads/${other.id}`, a0!.token).expect(404);
      await api('post', `/admin/leads/${other.id}/reveal-contact`, a0!.token).expect(404);
      await api('post', `/admin/leads/${other.id}/notes`, a0!.token, { body: 'sneaky' }).expect(
        404,
      );
      expect((await api('get', '/admin/leads', mgr.token).expect(200)).body.meta.total).toBe(2);
      const rev = await api('post', `/admin/leads/${other.id}/reveal-contact`, a1!.token).expect(
        200,
      );
      expect(rev.body.data.phone).toMatch(/^\d{10}$/);
      const list = await api('get', '/admin/leads', mgr.token);
      expect(JSON.stringify(list.body)).not.toContain(rev.body.data.phone); // lists never carry full numbers
      expect(
        await prisma.auditLog.count({ where: { action: 'pii.contact_revealed', actorId: a1!.id } }),
      ).toBe(1);
    });

    it('manual reassignment is permission-gated, validated and audited', async () => {
      const w = await world();
      const { agents, mgr } = await team(w, [5, 5]);
      await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(202);
      await drain();
      const lead = await prisma.lead.findFirstOrThrow();
      const other = agents.find((a) => a.id !== lead.assignedUserId)!;
      await api('post', `/admin/leads/${lead.id}/assign`, other.token, { userId: other.id }).expect(
        403,
      ); // agent lacks leads:assign
      const noWork = await staff(['security_admin']);
      await api('post', `/admin/leads/${lead.id}/assign`, mgr.token, { userId: noWork.id }).expect(
        400,
      ); // target cannot work leads
      await api('post', `/admin/leads/${lead.id}/assign`, mgr.token, {
        userId: other.id,
        reason: 'workload',
      }).expect(200);
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).assignedUserId).toBe(
        other.id,
      );
      expect(await prisma.leadAssignment.count({ where: { leadId: lead.id } })).toBe(2);
      expect(await prisma.auditLog.count({ where: { action: 'lead.reassigned' } })).toBe(1);
    });
  });

  describe('status workflow & provenance', () => {
    async function oneLead(statusAfter?: string) {
      const w = await world();
      const mgr = await staff(['sales_manager']);
      const lead = (await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(202))
        .body.data.reference as string;
      const row = await prisma.lead.findUniqueOrThrow({ where: { publicId: lead } });
      if (statusAfter)
        await prisma.lead.update({ where: { id: row.id }, data: { status: statusAfter as never } });
      return { w, mgr, id: row.id };
    }

    it('enforces allowed transitions, requires reasons, and writes evidence events', async () => {
      const { mgr, id } = await oneLead('ASSIGNED');
      await api('post', `/admin/leads/${id}/status`, mgr.token, { to: 'INTERESTED' }).expect(409); // skipping contact
      await api('post', `/admin/leads/${id}/status`, mgr.token, { to: 'LOST' }).expect(400); // reason missing
      await api('post', `/admin/leads/${id}/status`, mgr.token, { to: 'CONTACTED' }).expect(200);
      await api('post', `/admin/leads/${id}/status`, mgr.token, { to: 'CONTACTED' }).expect(409);
      const events = await prisma.leadEvent.findMany({
        where: { leadId: id, type: 'STATUS_CHANGE' },
        orderBy: { id: 'asc' },
      });
      expect(events.at(-1)).toMatchObject({
        fromStatus: 'ASSIGNED',
        toStatus: 'CONTACTED',
        provenance: 'STAFF',
        actorId: mgr.id,
      });
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { id } })).firstContactAt,
      ).not.toBeNull();
      await expect(prisma.$executeRawUnsafe(`UPDATE lead_events SET type = 'x'`)).rejects.toThrow(
        /append-only/,
      );
    });

    it('partner-decided and system-only statuses cannot be set by ordinary staff', async () => {
      const { mgr, id } = await oneLead('INTERESTED');
      await api('post', `/admin/leads/${id}/status`, mgr.token, { to: 'PARTNER_SUBMITTED' }).expect(
        403,
      );
      await prisma.lead.update({ where: { id }, data: { status: 'APPLICATION_COMPLETED' } });
      await api('post', `/admin/leads/${id}/status`, mgr.token, {
        to: 'APPROVED_BY_PARTNER',
      }).expect(403);
      const sa = await staff(['super_admin']);
      await prisma.userRole.deleteMany({ where: { userId: sa.id } });
      const lm = await prisma.role.create({ data: { key: 'overrider', name: 'Overrider' } });
      const perms = await prisma.permission.findMany({
        where: { key: { in: ['leads:view_all', 'leads:work', 'leads:override_partner_status'] } },
      });
      await prisma.rolePermission.createMany({
        data: perms.map((p) => ({ roleId: lm.id, permissionId: p.id })),
      });
      await prisma.userRole.create({ data: { userId: sa.id, roleId: lm.id } });
      await api('post', `/admin/leads/${id}/status`, sa.token, {
        to: 'APPROVED_BY_PARTNER',
      }).expect(400); // evidence required
      await api('post', `/admin/leads/${id}/status`, sa.token, {
        to: 'APPROVED_BY_PARTNER',
        evidence: 'Partner email ref #8841 dated today',
      }).expect(200);
      const ev = await prisma.leadEvent.findFirstOrThrow({
        where: { leadId: id, toStatus: 'APPROVED_BY_PARTNER' },
      });
      expect(ev).toMatchObject({
        provenance: 'ADMIN_EVIDENCE',
        evidence: 'Partner email ref #8841 dated today',
      });
    });

    it('vertical-specific: loan leads cannot reach POLICY_ISSUED; workflow is admin-editable', async () => {
      const { mgr, id } = await oneLead('APPROVED_BY_PARTNER');
      const sa = await staff(['super_admin']);
      await prisma.lead.update({ where: { id }, data: { status: 'APPROVED_BY_PARTNER' } });
      expect(
        (await api('get', '/admin/lead-workflow/LOAN', sa.token).expect(200)).body.data.some(
          (t: { to: string; from: string }) =>
            t.from === 'APPROVED_BY_PARTNER' && t.to === 'POLICY_ISSUED',
        ),
      ).toBe(false);
      await api('put', '/admin/lead-workflow/LOAN', mgr.token, { transitions: [] }).expect(403);
      await api('put', '/admin/lead-workflow/LOAN', sa.token, {
        transitions: [{ from: 'ASSIGNED', to: 'ASSIGNED' }],
      }).expect(400);
      const cur = (await api('get', '/admin/lead-workflow/LOAN', sa.token)).body.data as {
        from: string;
        to: string;
      }[];
      await api('put', '/admin/lead-workflow/LOAN', sa.token, {
        transitions: cur.filter((t) => !(t.from === 'ASSIGNED' && t.to === 'CONTACTED')),
      }).expect(200);
      await prisma.lead.update({ where: { id }, data: { status: 'ASSIGNED' } });
      await api('post', `/admin/leads/${id}/status`, mgr.token, { to: 'CONTACTED' }).expect(409);
    });

    it('two simultaneous transitions: exactly one wins', async () => {
      const { mgr, id } = await oneLead('ASSIGNED');
      const res = await Promise.all([
        api('post', `/admin/leads/${id}/status`, mgr.token, { to: 'CONTACTED' }),
        api('post', `/admin/leads/${id}/status`, mgr.token, { to: 'CONTACT_ATTEMPTED' }),
      ]);
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('bulk actions report per-item results and re-check authorization', async () => {
      const w = await world();
      const mgr = await staff(['sales_manager']);
      const agent = await staff(['sales_agent']);
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const ref = (await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(202))
          .body.data.reference;
        ids.push((await prisma.lead.findUniqueOrThrow({ where: { publicId: ref } })).id);
      }
      await api('post', '/admin/leads/bulk', agent.token, {
        action: 'assign',
        leadIds: ids,
        userId: agent.id,
      }).expect(403);
      await prisma.lead.update({ where: { id: ids[2]! }, data: { status: 'CLOSED' } });
      const r = await api('post', '/admin/leads/bulk', mgr.token, {
        action: 'assign',
        leadIds: ids,
        userId: agent.id,
      }).expect(200);
      expect(r.body.data.map((x: { ok: boolean }) => x.ok)).toEqual([true, true, false]);
      await api('post', '/admin/leads/bulk', mgr.token, {
        action: 'assign',
        leadIds: Array(201).fill(ids[0]),
        userId: agent.id,
      }).expect(400);
    });
  });

  describe('follow-ups, contact log, SLA', () => {
    it('keeps nextFollowUpAt in sync, marks first contact, and flags SLA breaches', async () => {
      const w = await world();
      const mgr = await staff(['sales_manager']);
      const ref = (await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(202))
        .body.data.reference;
      const lead = await prisma.lead.findUniqueOrThrow({ where: { publicId: ref } });
      await prisma.lead.update({
        where: { id: lead.id },
        data: { slaDueAt: new Date(Date.now() - 1000) },
      });
      await jobs.enqueue('lead.sla_scan', {});
      await drain();
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).slaBreachedAt,
      ).not.toBeNull();

      const due = new Date(Date.now() + 3_600_000).toISOString();
      const f = await api('post', `/admin/leads/${lead.id}/followups`, mgr.token, {
        dueAt: due,
        note: 'call back',
      }).expect(201);
      expect(
        (
          await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })
        ).nextFollowUpAt?.toISOString(),
      ).toBe(due);
      await api('post', `/admin/leads/${lead.id}/followups`, mgr.token, {
        dueAt: '2020-01-01T00:00:00Z',
      }).expect(400);
      await api('post', `/admin/followups/${f.body.data.id}/complete`, mgr.token).expect(200);
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).nextFollowUpAt,
      ).toBeNull();
      await api('post', `/admin/leads/${lead.id}/contacts`, mgr.token, {
        channel: 'CALL',
        outcome: 'NO_ANSWER',
      }).expect(201);
      expect(
        (await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).firstContactAt,
      ).not.toBeNull();
    });

    it('due follow-ups are reminded exactly once', async () => {
      const w = await world();
      const mgr = await staff(['sales_manager']);
      const ref = (await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(202))
        .body.data.reference;
      const lead = await prisma.lead.findUniqueOrThrow({ where: { publicId: ref } });
      await prisma.leadFollowup.create({
        data: { leadId: lead.id, assignedTo: mgr.id, dueAt: new Date(Date.now() - 1000) },
      });
      for (let i = 0; i < 3; i++) {
        await jobs.enqueue('lead.followup_scan', {});
        await drain();
      }
      expect(
        await prisma.leadEvent.count({ where: { leadId: lead.id, type: 'FOLLOWUP_DUE' } }),
      ).toBe(1);
    });
  });

  describe('partner submission', () => {
    async function ready(opts: { simulate?: string; consent?: boolean } = {}) {
      const w = await world({ simulate: opts.simulate });
      const mgr = await staff(['super_admin']);
      const body = leadBody(w.product.slug, {
        consents: consentsAll({ partner: opts.consent ?? true, marketing: false }),
      });
      const ref = (await api('post', '/leads', undefined, body).expect(202)).body.data.reference;
      const lead = await prisma.lead.findUniqueOrThrow({ where: { publicId: ref } });
      await prisma.lead.update({ where: { id: lead.id }, data: { status: 'INTERESTED' } });
      return { w, mgr, lead, body };
    }

    it('delivers only the allowed fields, once, and advances the lead with SYSTEM/PARTNER provenance', async () => {
      const { w, mgr, lead, body } = await ready();
      const opts = await api('get', `/admin/leads/${lead.id}/partner-options`, mgr.token).expect(
        200,
      );
      expect(opts.body.data[0]).toMatchObject({ eligible: true, reasons: [] });
      const sub = await api('post', `/admin/leads/${lead.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(201);
      expect(sub.body.data.sharedFields).toEqual(['name', 'phone', 'city']);
      await drain();
      expect(adapter.calls).toBe(1);
      const sent = [...adapter.received.keys()];
      expect(sent).toEqual([`${lead.id}:${w.partner.id}`]);
      const row = await prisma.partnerSubmission.findFirstOrThrow();
      expect(row.status).toBe('ACCEPTED');
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe(
        'PARTNER_ACCEPTED',
      );
      await api('post', `/admin/leads/${lead.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(409); // never twice
      expect(body.email).toBeDefined();
      expect(JSON.stringify([...adapter.received.values()])).not.toContain('asha@example.test');
    });

    it('blocks (with reasons) when the customer did not consent to sharing, the partner is not approved, or switches are off', async () => {
      const { w, mgr, lead } = await ready({ consent: false });
      let r = await api('post', `/admin/leads/${lead.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(409);
      expect(JSON.stringify(r.body)).toMatch(/not consented to share/);
      await prisma.consentRecord.create({
        data: {
          subjectType: 'LEAD',
          subjectId: lead.id,
          consentVersionId: (await app.get(ConsentService).currentVersion('PARTNER_SHARING'))!.id,
          granted: true,
          channel: 'ADMIN',
        },
      });
      await setSetting(prisma, 'compliance.regulated_lending_referrals_enabled', false);
      r = await api('post', `/admin/leads/${lead.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(409);
      expect(JSON.stringify(r.body)).toMatch(/platform switch/);
      await setSetting(prisma, 'compliance.regulated_lending_referrals_enabled', true);
      await prisma.partner.update({ where: { id: w.partner.id }, data: { status: 'SUSPENDED' } });
      r = await api('post', `/admin/leads/${lead.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(409);
      expect(JSON.stringify(r.body)).toMatch(/partner is not approved/);
      expect(adapter.calls).toBe(0);
    });

    it('withdrawal of consent between queueing and sending stops the transfer', async () => {
      const { w, mgr, lead } = await ready();
      await api('post', `/admin/leads/${lead.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(201);
      await prisma.consentRecord.create({
        data: {
          subjectType: 'LEAD',
          subjectId: lead.id,
          consentVersionId: (await app.get(ConsentService).currentVersion('PARTNER_SHARING'))!.id,
          granted: false,
          channel: 'WEB',
        },
      });
      await drain();
      expect(adapter.calls).toBe(0);
      expect((await prisma.partnerSubmission.findFirstOrThrow()).status).toBe('DEAD');
      expect(await prisma.auditLog.count({ where: { action: 'partner_submission.blocked' } })).toBe(
        1,
      );
    });

    it('partner outage: retries with the same idempotency key, recovers, never duplicates', async () => {
      const { w, mgr, lead } = await ready({ simulate: 'fail' });
      await api('post', `/admin/leads/${lead.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(201);
      await jobs.runDue();
      expect((await prisma.partnerSubmission.findFirstOrThrow()).status).toBe('FAILED');
      await prisma.partnerIntegration.updateMany({
        where: { partnerId: w.partner.id },
        data: { config: { simulate: 'ok', fields: ['name', 'phone', 'city'] } },
      });
      await prisma.job.updateMany({
        where: { queue: 'partner.submit' },
        data: { runAt: new Date() },
      });
      await jobs.runDue();
      expect((await prisma.partnerSubmission.findFirstOrThrow()).status).toBe('ACCEPTED');
      expect(adapter.received.size).toBe(1);
      await prisma.job.updateMany({
        where: { queue: 'partner.submit' },
        data: { status: 'PENDING', runAt: new Date() },
      });
      await jobs.runDue(); // a spurious re-run is a no-op
      expect(await prisma.partnerSubmission.count()).toBe(1);
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe(
        'PARTNER_ACCEPTED',
      );
    });

    it('permanent outage ends in the dead-letter state with an audit alert', async () => {
      const { w, mgr, lead } = await ready({ simulate: 'fail' });
      await api('post', `/admin/leads/${lead.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(201);
      await prisma.job.updateMany({ where: { queue: 'partner.submit' }, data: { maxAttempts: 2 } });
      await jobs.runDue();
      await prisma.job.updateMany({
        where: { queue: 'partner.submit' },
        data: { runAt: new Date() },
      });
      await jobs.runDue();
      expect((await prisma.partnerSubmission.findFirstOrThrow()).status).toBe('DEAD');
      expect(
        (await prisma.job.findFirstOrThrow({ where: { queue: 'partner.submit' } })).status,
      ).toBe('DEAD');
      expect(
        await prisma.auditLog.count({ where: { action: 'partner_submission.dead_lettered' } }),
      ).toBe(1);
    });

    it('daily capacity is enforced', async () => {
      const { w, mgr, lead } = await ready();
      await prisma.partnerProduct.updateMany({
        where: { partnerId: w.partner.id },
        data: { dailyCap: 1 },
      });
      await api('post', `/admin/leads/${lead.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(201);
      const ref2 = (await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(202))
        .body.data.reference;
      const l2 = await prisma.lead.findUniqueOrThrow({ where: { publicId: ref2 } });
      await prisma.lead.update({ where: { id: l2.id }, data: { status: 'INTERESTED' } });
      const r = await api('post', `/admin/leads/${l2.id}/submit-to-partner`, mgr.token, {
        partnerId: w.partner.id,
      }).expect(409);
      expect(JSON.stringify(r.body)).toMatch(/capacity/);
    });
  });

  describe('partner webhooks', () => {
    async function submitted() {
      const w = await world();
      const sa = await staff(['super_admin']);
      const ref = (await api('post', '/leads', undefined, leadBody(w.product.slug)).expect(202))
        .body.data.reference;
      const lead = await prisma.lead.findUniqueOrThrow({ where: { publicId: ref } });
      await prisma.lead.update({ where: { id: lead.id }, data: { status: 'INTERESTED' } });
      await api('post', `/admin/leads/${lead.id}/submit-to-partner`, sa.token, {
        partnerId: w.partner.id,
      }).expect(201);
      await drain();
      return { w, lead, sa, ref };
    }
    const post = (partnerPublicId: string, body: object, secret = SECRET, tOffset = 0) => {
      const { raw, header } = signWebhook(secret, body, tOffset);
      return request(srv())
        .post(`/api/v1/webhooks/partners/${partnerPublicId}/events`)
        .set('Content-Type', 'application/json')
        .set('X-Signature', header)
        .send(raw);
    };

    it('rejects bad signatures, stale timestamps and unknown partners identically', async () => {
      const { w, ref } = await submitted();
      const ev = { eventId: 'evt-000001', type: 'APPLICATION_STARTED', leadRef: ref };
      await post(w.partner.publicId, ev, 'wrong-secret-wrong-secret-wrong').expect(401);
      await post(w.partner.publicId, ev, SECRET, -3600).expect(401);
      await post('prt_doesnotexist', ev).expect(401);
      await request(srv())
        .post(`/api/v1/webhooks/partners/${w.partner.publicId}/events`)
        .send(ev)
        .expect(401);
      expect(await prisma.webhookEvent.count()).toBe(0);
    });

    it('applies verified events: creates the application with its checklist, advances status, is idempotent', async () => {
      const { w, lead, ref } = await submitted();
      const ev = {
        eventId: 'evt-000002',
        type: 'APPLICATION_STARTED',
        leadRef: ref,
        partnerRef: 'BANK-77',
      };
      const r1 = await post(w.partner.publicId, ev).expect(202);
      expect(r1.body.data.result).toBe('APPLIED');
      const r2 = await post(w.partner.publicId, ev).expect(202);
      expect(r2.body.data.result).toBe('DUPLICATE');
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe(
        'APPLICATION_STARTED',
      );
      const a = await prisma.application.findFirstOrThrow({
        include: { documents: true, events: true },
      });
      expect(a.reference).toMatch(/^APP-\d{4}-[0-9A-F]{10}$/);
      expect(a.documents.map((d) => d.docType).sort()).toEqual(['pan', 'salary_slip']);
      expect(a.events[0]!.provenance).toBe('PARTNER');
      expect(await prisma.application.count()).toBe(1);
    });

    it('out-of-order and replayed progress never moves a lead backwards', async () => {
      const { w, lead, ref } = await submitted();
      await post(w.partner.publicId, {
        eventId: 'evt-a00001',
        type: 'DISBURSED',
        leadRef: ref,
      }).expect(202);
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe(
        'DISBURSED',
      );
      const late = await post(w.partner.publicId, {
        eventId: 'evt-a00002',
        type: 'APPROVED',
        leadRef: ref,
      }).expect(202);
      expect(late.body.data.result).toBe('STALE');
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe(
        'DISBURSED',
      );
      const wrongVertical = await post(w.partner.publicId, {
        eventId: 'evt-a00003',
        type: 'POLICY_ISSUED',
        leadRef: ref,
      }).expect(202);
      expect(['IGNORED', 'STALE']).toContain(wrongVertical.body.data.result);
    });

    it('a partner cannot touch leads it was never sent', async () => {
      const { w } = await submitted();
      const w2 = await world();
      const ref2 = (await api('post', '/leads', undefined, leadBody(w2.product.slug)).expect(202))
        .body.data.reference;
      const r = await post(w.partner.publicId, {
        eventId: 'evt-b00001',
        type: 'APPROVED',
        leadRef: ref2,
      }).expect(202);
      expect(r.body.data.result).toBe('IGNORED');
      expect((await prisma.lead.findUniqueOrThrow({ where: { publicId: ref2 } })).status).not.toBe(
        'APPROVED_BY_PARTNER',
      );
    });

    it('suspending the partner disables its webhook', async () => {
      const { w, ref } = await submitted();
      await prisma.partner.update({ where: { id: w.partner.id }, data: { status: 'SUSPENDED' } });
      await post(w.partner.publicId, {
        eventId: 'evt-c00001',
        type: 'APPROVED',
        leadRef: ref,
      }).expect(401);
    });
  });

  describe('applications & documents', () => {
    async function started() {
      const w = await world();
      const sa = await staff(['super_admin']);
      const phone = newPhone();
      const cust = await customerLogin(app, phone);
      const customer = await prisma.customer.findFirstOrThrow({
        where: { phoneHash: (await prisma.customer.findFirstOrThrow()).phoneHash },
      });
      const ref = (
        await api('post', '/leads', undefined, leadBody(w.product.slug, { phone })).expect(202)
      ).body.data.reference;
      const lead = await prisma.lead.update({
        where: { publicId: ref },
        data: { customerId: customer.id, status: 'PARTNER_ACCEPTED' },
      });
      await prisma.partnerSubmission.create({
        data: { leadId: lead.id, partnerId: w.partner.id, idempotencyKey: 'k', status: 'ACCEPTED' },
      });
      const { raw, header } = signWebhook(SECRET, {
        eventId: 'evt-app001',
        type: 'APPLICATION_STARTED',
        leadRef: ref,
      });
      await request(srv())
        .post(`/api/v1/webhooks/partners/${w.partner.publicId}/events`)
        .set('Content-Type', 'application/json')
        .set('X-Signature', header)
        .send(raw)
        .expect(202);
      const application = await prisma.application.findFirstOrThrow({
        include: { documents: true },
      });
      return { w, sa, cust, application };
    }
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

    it('accepts real PDFs/images only, by content not by name; quarantines infected files', async () => {
      const { cust, application } = await started();
      const url = `/api/v1/me/applications/${application.publicId}/documents/pan`;
      await request(srv())
        .post(url)
        .set(auth(cust.token))
        .attach('file', Buffer.from('MZ\x90\x00 evil exe'), { filename: 'pan.pdf' })
        .expect(400);
      await request(srv())
        .post(url)
        .set(auth(cust.token))
        .attach('file', Buffer.from('#!/bin/sh\necho hi'), { filename: 'pan.png' })
        .expect(400);
      await request(srv())
        .post(url)
        .set(auth(cust.token))
        .attach('file', Buffer.concat([pdf, Buffer.from('EICAR-STANDARD-ANTIVIRUS-TEST-FILE')]), {
          filename: 'pan.pdf',
        })
        .expect(400);
      expect(
        (await prisma.applicationDocument.findFirstOrThrow({ where: { docType: 'pan' } })).status,
      ).toBe('INFECTED');
      const big = Buffer.concat([pdf, Buffer.alloc(6 * 1024 * 1024)]);
      await request(srv())
        .post(url)
        .set(auth(cust.token))
        .attach('file', big, { filename: 'big.pdf' })
        .expect(413);
      await request(srv())
        .post(`/api/v1/me/applications/${application.publicId}/documents/unknown_type`)
        .set(auth(cust.token))
        .attach('file', pdf, { filename: 'x.pdf' })
        .expect(404);
      const ok = await request(srv())
        .post(url)
        .set(auth(cust.token))
        .attach('file', pdf, { filename: '../../etc/pan.pdf' })
        .expect(201);
      expect(ok.body.data.status).toBe('UPLOADED');
      const doc = await prisma.applicationDocument.findFirstOrThrow({ where: { docType: 'pan' } });
      expect(doc.filename).not.toContain('/');
      expect(doc.storageKey).toMatch(/^apps\//);
    });

    it("customers cannot touch someone else's application", async () => {
      const { application } = await started();
      const other = await customerLogin(app, newPhone());
      await request(srv())
        .post(`/api/v1/me/applications/${application.publicId}/documents/pan`)
        .set(auth(other.token))
        .attach('file', pdf, { filename: 'a.pdf' })
        .expect(404);
      await request(srv())
        .post(`/api/v1/me/applications/${application.publicId}/cancel`)
        .set(auth(other.token))
        .expect(404);
      const mine = await request(srv())
        .get('/api/v1/me/applications')
        .set(auth(other.token))
        .expect(200);
      expect(mine.body.data).toEqual([]);
    });

    it('staff download uses short-lived signed URLs; tampered or expired links fail; every issue is audited', async () => {
      const { cust, sa, application } = await started();
      await request(srv())
        .post(`/api/v1/me/applications/${application.publicId}/documents/pan`)
        .set(auth(cust.token))
        .attach('file', pdf, { filename: 'pan.pdf' })
        .expect(201);
      const doc = await prisma.applicationDocument.findFirstOrThrow({ where: { docType: 'pan' } });
      const agent = await staff(['sales_agent']);
      await api(
        'get',
        `/admin/applications/${application.id}/documents/${doc.id}/download-url`,
        agent.token,
      ).expect(403); // agent lacks applications:documents
      const r = await api(
        'get',
        `/admin/applications/${application.id}/documents/${doc.id}/download-url`,
        sa.token,
      ).expect(200);
      const path = new URL(r.body.data.url).pathname;
      const file = await request(srv()).get(path).expect(200);
      expect(file.headers['content-disposition']).toContain('attachment');
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      expect(file.headers['cache-control']).toContain('no-store');
      expect(Buffer.from(file.body).subarray(0, 4).toString()).toBe('%PDF');
      await request(srv())
        .get(path.slice(0, -3) + 'abc')
        .expect(404);
      const { ApplicationsService } =
        await import('../../src/modules/applications/applications.service');
      const svc = app.get(ApplicationsService);
      const realNow = Date.now;
      Date.now = () => realNow() + 3_600_000;
      try {
        await request(srv()).get(path).expect(404);
      } finally {
        Date.now = realNow;
      }
      expect(svc).toBeDefined();
      expect(
        await prisma.auditLog.count({ where: { action: 'document.download_url_issued' } }),
      ).toBe(1);
    });

    it('trusted application statuses cannot be set by staff without evidence + override permission', async () => {
      const { sa, application } = await started();
      const mgr = await staff(['sales_manager']);
      await api('post', `/admin/applications/${application.id}/status`, mgr.token, {
        to: 'APPROVED',
      }).expect(403);
      await api('post', `/admin/applications/${application.id}/status`, mgr.token, {
        to: 'APPROVED',
        evidence: 'long enough evidence text',
      }).expect(403); // no override perm
      await api('post', `/admin/applications/${application.id}/status`, sa.token, {
        to: 'APPROVED',
        evidence: 'short',
      }).expect(400);
      await api('post', `/admin/applications/${application.id}/status`, sa.token, {
        to: 'DOCUMENTS_PENDING',
      }).expect(200); // untrusted status is fine
      await api('post', `/admin/applications/${application.id}/status`, sa.token, {
        to: 'SUBMITTED',
        evidence: 'partner portal screenshot ref 12',
      }).expect(200);
      const ev = await prisma.applicationEvent.findFirstOrThrow({
        where: { toStatus: 'SUBMITTED' },
      });
      expect(ev.provenance).toBe('ADMIN_EVIDENCE');
    });

    it('info requests: staff ask, customer sees and fulfils', async () => {
      const { cust, sa, application } = await started();
      const ir = await api(
        'post',
        `/admin/applications/${application.id}/info-requests`,
        sa.token,
        { message: 'Please upload a clearer PAN' },
      ).expect(201);
      const mine = await request(srv())
        .get('/api/v1/me/applications')
        .set(auth(cust.token))
        .expect(200);
      expect(mine.body.data[0].openRequests).toHaveLength(1);
      await request(srv())
        .post(
          `/api/v1/me/applications/${application.publicId}/info-requests/${ir.body.data.id}/fulfil`,
        )
        .set(auth(cust.token))
        .expect(200);
      await request(srv())
        .post(
          `/api/v1/me/applications/${application.publicId}/info-requests/${ir.body.data.id}/fulfil`,
        )
        .set(auth(cust.token))
        .expect(404);
    });
  });
});
