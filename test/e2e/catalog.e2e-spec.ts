import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { JobsService } from '../../src/infrastructure/jobs/jobs.service';
import {
  auth,
  bootApp,
  login,
  loanBody,
  makeCategory,
  makePartner,
  makeStaff,
  resetData,
} from './helpers';

describe('partners, catalog, comparison, jobs (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jobs: JobsService;
  const srv = () => app.getHttpServer();
  const call = (
    m: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token?: string,
    body?: object,
  ) => {
    let r = request(srv())[m](`/api/v1${path}`);
    if (token) r = r.set(auth(token));
    return body ? r.send(body) : r;
  };
  async function who(roles: string[]) {
    const u = await makeStaff(prisma, roles);
    const s = await login(app, u.email);
    return { id: u.id, token: s.accessToken };
  }
  async function superAdmin() {
    return who(['super_admin']);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    jobs = app.get(JobsService);
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  describe('jobs', () => {
    it('retries with backoff, dead-letters after max attempts, dedupes live jobs', async () => {
      let calls = 0;
      jobs.register(
        'test.flaky',
        async () => {
          calls++;
          throw new Error('boom');
        },
        { baseBackoffMs: 1 },
      );
      expect(await jobs.enqueue('test.flaky', {}, { maxAttempts: 2, dedupeKey: 'k' })).toBe(true);
      expect(await jobs.enqueue('test.flaky', {}, { dedupeKey: 'k' })).toBe(false); // deduped
      await jobs.runDue();
      await new Promise((r) => setTimeout(r, 30));
      await jobs.runDue();
      const j = await prisma.job.findFirstOrThrow({ where: { queue: 'test.flaky' } });
      expect(calls).toBe(2);
      expect(j.status).toBe('DEAD');
      expect(j.lastError).toContain('boom');
      expect(await jobs.enqueue('test.flaky', {}, { dedupeKey: 'k' })).toBe(true); // key freed after death
    });

    it('two concurrent runners never execute the same job twice', async () => {
      let ran = 0;
      jobs.register('test.once', async () => {
        ran++;
        await new Promise((r) => setTimeout(r, 50));
      });
      for (let i = 0; i < 10; i++) await jobs.enqueue('test.once', { i });
      await Promise.all([jobs.runDue(5), jobs.runDue(5), jobs.runDue(10)]);
      expect(ran).toBe(10);
      expect(await prisma.job.count({ where: { queue: 'test.once', status: 'SUCCEEDED' } })).toBe(
        10,
      );
    });
  });

  describe('partners', () => {
    const body = {
      legalName: 'Acme Finance Pvt Ltd',
      displayName: 'Acme Finance',
      type: 'LENDER',
      contactEmail: 'ops@acme.test',
      coverage: ['IN'],
    };

    it('maker-checker lifecycle: submitter cannot approve; second person can; audit written', async () => {
      const mgr = await who(['partner_manager']);
      const apr = await who(['partner_approver']);
      const created = await call('post', '/admin/partners', mgr.token, body).expect(201);
      const id = created.body.data.id as string;
      await call('post', `/admin/partners/${id}/submit-review`, mgr.token).expect(400); // no contract yet
      await call('post', `/admin/partners/${id}/contracts`, mgr.token, {
        reference: 'C-1',
        effectiveFrom: '2026-01-01T00:00:00Z',
      }).expect(201);
      await call('post', `/admin/partners/${id}/submit-review`, mgr.token).expect(200);
      await call('post', `/admin/partners/${id}/approve`, mgr.token).expect(403); // manager lacks partners:approve
      const both = await who(['partner_manager', 'partner_approver']);
      await prisma.partner.update({ where: { id }, data: { submittedBy: both.id } });
      await call('post', `/admin/partners/${id}/approve`, both.token).expect(403); // submitter cannot self-approve
      const ok = await call('post', `/admin/partners/${id}/approve`, apr.token).expect(200);
      expect(ok.body.data.status).toBe('APPROVED');
      await call('post', `/admin/partners/${id}/reject`, apr.token, {
        reason: 'too late to reject',
      }).expect(409); // illegal transition
      expect(
        await prisma.auditLog.count({
          where: { entityId: id, action: { startsWith: 'partner.' } },
        }),
      ).toBeGreaterThanOrEqual(4);
    });

    it('concurrent approve/reject resolves to one winner', async () => {
      const sa = await superAdmin();
      const sub = await who(['partner_manager']);
      const p = await makePartner(prisma, 'LENDER', 'DRAFT');
      await prisma.partnerContract.create({
        data: { partnerId: p.id, reference: 'C', effectiveFrom: new Date() },
      });
      await call('post', `/admin/partners/${p.id}/submit-review`, sub.token).expect(200);
      const a2 = await who(['partner_approver']);
      const res = await Promise.all([
        call('post', `/admin/partners/${p.id}/approve`, sa.token),
        call('post', `/admin/partners/${p.id}/reject`, a2.token, { reason: 'conflicting' }),
      ]);
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('integration secrets are write-only; activation needs approved partner; simulator never LIVE', async () => {
      const sa = await superAdmin();
      const approved = await makePartner(prisma);
      const draft = await makePartner(prisma, 'LENDER', 'DRAFT');
      const cfg = {
        adapter: 'simulator',
        mode: 'SIMULATOR',
        webhookSecret: 'whsec_' + 'x'.repeat(30),
        secretRef: 'aws-sm:partner/acme',
      };
      const r = await call(
        'put',
        `/admin/partners/${approved.id}/integrations/lead_submission`,
        sa.token,
        cfg,
      ).expect(200);
      expect(JSON.stringify(r.body)).not.toContain('whsec_');
      expect(r.body.data.enabled).toBe(false);
      const stored = await prisma.partnerIntegration.findFirstOrThrow({
        where: { partnerId: approved.id },
      });
      expect(stored.webhookSecretEncrypted).not.toContain('whsec_');
      const detail = await call('get', `/admin/partners/${approved.id}`, sa.token).expect(200);
      expect(JSON.stringify(detail.body)).not.toMatch(/whsec_|webhookSecretEncrypted|secretRef/);
      await call(
        'put',
        `/admin/partners/${draft.id}/integrations/lead_submission`,
        sa.token,
        cfg,
      ).expect(200);
      await call(
        'post',
        `/admin/partners/${draft.id}/integrations/lead_submission/activate`,
        sa.token,
      ).expect(409);
      await call(
        'post',
        `/admin/partners/${approved.id}/integrations/lead_submission/activate`,
        sa.token,
      ).expect(200);
      // any reconfiguration switches it off again
      const re = await call(
        'put',
        `/admin/partners/${approved.id}/integrations/lead_submission`,
        sa.token,
        { adapter: 'simulator', mode: 'SIMULATOR' },
      ).expect(200);
      expect(re.body.data.enabled).toBe(false);
      // suspending disables integrations
      await call(
        'post',
        `/admin/partners/${approved.id}/integrations/lead_submission/activate`,
        sa.token,
      ).expect(200);
      await call('post', `/admin/partners/${approved.id}/suspend`, sa.token, {
        reason: 'compliance review',
      }).expect(200);
      expect(
        (await prisma.partnerIntegration.findFirstOrThrow({ where: { partnerId: approved.id } }))
          .enabled,
      ).toBe(false);
    });

    it('LIVE activation needs its own permission and a secretRef', async () => {
      const apr = await who(['partner_approver']); // has integrations:activate but not _live
      const sa = await superAdmin();
      const p = await makePartner(prisma);
      await call('put', `/admin/partners/${p.id}/integrations/lead_submission`, sa.token, {
        adapter: 'bank-x',
        mode: 'LIVE',
      }).expect(200);
      await call(
        'post',
        `/admin/partners/${p.id}/integrations/lead_submission/activate`,
        apr.token,
      ).expect(403);
      await call(
        'post',
        `/admin/partners/${p.id}/integrations/lead_submission/activate`,
        sa.token,
      ).expect(400); // no secretRef
    });

    it('unauthorised roles are blocked; no auth is 401', async () => {
      const aud = await who(['read_only_auditor']);
      await call('get', '/admin/partners').expect(401);
      await call('get', '/admin/partners', aud.token).expect(403);
      await call('post', '/admin/partners', aud.token, body).expect(403);
    });
  });

  describe('products', () => {
    async function setup() {
      const pm = await who(['product_manager']);
      const pub = await who(['product_publisher']);
      const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
      const partner = await makePartner(prisma);
      return { pm, pub, cat, partner };
    }

    it('full lifecycle: draft -> review -> publish (different person) -> public -> revise hides it', async () => {
      const { pm, pub, cat, partner } = await setup();
      const created = await call(
        'post',
        '/admin/products',
        pm.token,
        loanBody(cat.id, partner.id),
      ).expect(201);
      const { id, slug } = created.body.data;
      await call('get', `/products/${slug}`).expect(404); // drafts are invisible
      await call('post', `/admin/products/${id}/publish`, pub.token, {}).expect(409); // not submitted
      await call('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      await call('post', `/admin/products/${id}/publish`, pm.token, {}).expect(403); // pm lacks publish
      const pubd = await call('post', `/admin/products/${id}/publish`, pub.token, {}).expect(200);
      expect(pubd.body.data.status).toBe('PUBLISHED');
      const pubView = await call('get', `/products/${slug}`).expect(200);
      expect(pubView.headers['cache-control']).toContain('public');
      const serialized = JSON.stringify(pubView.body);
      expect(serialized).not.toMatch(
        /createdBy|updatedBy|submittedBy|internalNotes|contactEmail|partnerId|categoryId|[0-9a-f]{8}-[0-9a-f]{4}-/,
      );
      expect(pubView.body.data.loan.minAmountMinor).toBe('5000000'); // money as string
      expect(pubView.body.data.dataSource).toBeTruthy();
      await call('patch', `/admin/products/${id}`, pm.token, { name: 'Renamed Loan' }).expect(409); // published => immutable
      await call('post', `/admin/products/${id}/revise`, pub.token).expect(200);
      await call('get', `/products/${slug}`).expect(404);
      const rev = await call('get', `/admin/products/${id}/revisions`, pm.token).expect(200);
      expect(rev.body.data.length).toBeGreaterThanOrEqual(1);
    });

    it('editing a product in review sends it back to draft (must be re-reviewed)', async () => {
      const { pm, cat, partner } = await setup();
      const { id } = (
        await call('post', '/admin/products', pm.token, loanBody(cat.id, partner.id)).expect(201)
      ).body.data;
      await call('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      const e = await call('patch', `/admin/products/${id}`, pm.token, {
        summary: 'changed',
      }).expect(200);
      expect(e.body.data.status).toBe('DRAFT');
    });

    it('publish gates: stale data, missing source, unapproved partner, disclaimers', async () => {
      const { pm, pub, cat, partner } = await setup();
      const stale = new Date(Date.now() - 200 * 86_400_000).toISOString();
      const mk = async (extra: object, p = partner) => {
        const { id } = (
          await call('post', '/admin/products', pm.token, loanBody(cat.id, p.id, extra)).expect(201)
        ).body.data;
        await call('post', `/admin/products/${id}/submit`, pm.token).expect(200);
        return id as string;
      };
      const staleId = await mk({ lastVerifiedAt: stale });
      const r1 = await call('post', `/admin/products/${staleId}/publish`, pub.token, {}).expect(
        400,
      );
      expect(JSON.stringify(r1.body)).toMatch(/older than/);
      const noDisc = await mk({ disclaimers: [] });
      await call('post', `/admin/products/${noDisc}/publish`, pub.token, {}).expect(400);
      const draftPartner = await makePartner(prisma, 'LENDER', 'DRAFT');
      const dp = await mk({}, draftPartner);
      const r2 = await call('post', `/admin/products/${dp}/publish`, pub.token, {}).expect(400);
      expect(JSON.stringify(r2.body)).toMatch(/partner is not APPROVED/);
    });

    it('insurance cannot be published or shown until the compliance switch is on', async () => {
      const pm = await who(['product_manager']);
      const pub = await who(['product_publisher']);
      const sa = await superAdmin();
      const cat = await makeCategory(prisma, 'term_life', 'INSURANCE');
      const insurer = await makePartner(prisma, 'INSURER');
      const body = {
        categoryId: cat.id,
        partnerId: insurer.id,
        name: 'Term Plan X',
        dataSource: 'Brochure 2026',
        lastVerifiedAt: new Date().toISOString(),
        disclaimers: ['Insurance is the subject matter of solicitation.'],
        insurance: {
          policyType: 'TERM',
          minCoverMinor: 10_000_000_00,
          exclusions: ['Suicide within 1 year'],
        },
      };
      const { id, slug } = (await call('post', '/admin/products', pm.token, body).expect(201)).body
        .data;
      await call('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      const blocked = await call('post', `/admin/products/${id}/publish`, pub.token, {}).expect(
        400,
      );
      expect(JSON.stringify(blocked.body)).toMatch(/insurance distribution is not enabled/);
      // flip the switch through maker-checker
      const maker = await superAdmin();
      const checker = await superAdmin();
      const req = await call(
        'put',
        '/admin/settings/compliance.insurance_distribution_enabled',
        maker.token,
        { value: true },
      ).expect(202);
      await call(
        'post',
        `/admin/approvals/${req.body.data.approvalId}/approve`,
        checker.token,
      ).expect(201);
      await call('post', `/admin/products/${id}/publish`, pub.token, {}).expect(200);
      await call('get', `/products/${slug}`).expect(200);
      // switch back off => disappears from the public catalog immediately
      const off = await call(
        'put',
        '/admin/settings/compliance.insurance_distribution_enabled',
        maker.token,
        { value: false },
      ).expect(202);
      await call(
        'post',
        `/admin/approvals/${off.body.data.approvalId}/approve`,
        checker.token,
      ).expect(201);
      await call('get', `/products/${slug}`).expect(404);
      expect(sa.id).toBeDefined();
    });

    it('rejects category/detail mismatches and bad numbers; DB constraints back them up', async () => {
      const { pm, cat, partner } = await setup();
      await call('post', '/admin/products', pm.token, {
        ...loanBody(cat.id, partner.id),
        loan: undefined,
        insurance: { policyType: 'TERM' },
      }).expect(400);
      const insurer = await makePartner(prisma, 'INSURER');
      await call('post', '/admin/products', pm.token, loanBody(cat.id, insurer.id)).expect(400); // wrong partner type
      await call(
        'post',
        '/admin/products',
        pm.token,
        loanBody(cat.id, partner.id, { loan: { loanType: 'PERSONAL', minRateBps: 99999 } }),
      ).expect(400);
      const { id } = (
        await call('post', '/admin/products', pm.token, loanBody(cat.id, partner.id)).expect(201)
      ).body.data;
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE loan_product_details SET min_amount_minor = 10, max_amount_minor = 5 WHERE product_id = '${id}'`,
        ),
      ).rejects.toThrow(/loan_amount_range/);
    });

    it('scheduled publication runs through the job queue and re-checks the rules', async () => {
      const { pm, pub, cat, partner } = await setup();
      const { id, slug } = (
        await call('post', '/admin/products', pm.token, loanBody(cat.id, partner.id)).expect(201)
      ).body.data;
      await call('post', `/admin/products/${id}/submit`, pm.token).expect(200);
      const at = new Date(Date.now() + 3000).toISOString();
      const s = await call('post', `/admin/products/${id}/publish`, pub.token, {
        publishAt: at,
      }).expect(200);
      expect(s.body.data.status).toBe('IN_REVIEW');
      await call('get', `/products/${slug}`).expect(404);
      await jobs.runDue(); // not due yet
      await call('get', `/products/${slug}`).expect(404);
      await new Promise((r) => setTimeout(r, 3200));
      await jobs.runDue();
      await call('get', `/products/${slug}`).expect(200);
    });

    it('public listing: filters, sorting by known rate, hides disabled products', async () => {
      const { pm, pub, cat, partner } = await setup();
      const mk = async (name: string, minRate: number | undefined, maxAmt: number) => {
        const { id, slug } = (
          await call(
            'post',
            '/admin/products',
            pm.token,
            loanBody(cat.id, partner.id, {
              name,
              loan: {
                loanType: 'PERSONAL',
                minRateBps: minRate,
                maxAmountMinor: maxAmt,
                kfsUrl: 'https://lender.example.test/kfs.pdf', // loans without a rate need a KFS link to publish
              },
            }),
          ).expect(201)
        ).body.data;
        await call('post', `/admin/products/${id}/submit`, pm.token).expect(200);
        await call('post', `/admin/products/${id}/publish`, pub.token, {}).expect(200);
        return { id, slug };
      };
      const a = await mk('Alpha Loan', 1200, 100_000_000);
      const b = await mk('Beta Loan', 1000, 50_000_000);
      const c = await mk('Gamma Loan', undefined, 900_000_000);
      const byRate = await call('get', '/products?sort=rate_asc').expect(200);
      expect(byRate.body.data.map((p: { slug: string }) => p.slug)).toEqual([
        b.slug,
        a.slug,
        c.slug,
      ]); // unknown rate sorted last, not treated as 0
      const big = await call('get', '/products?amountMinor=600000000').expect(200);
      expect(big.body.data.map((p: { slug: string }) => p.slug)).toEqual([c.slug]);
      await call('post', `/admin/products/${b.id}/disable`, pub.token).expect(200);
      expect((await call('get', '/products').expect(200)).body.meta.total).toBe(2);
      await call('get', '/products?sort=hacker').expect(400);
      await call('get', `/products?pageSize=9999`).expect(400);
    });

    it('duplicate creates an independent draft', async () => {
      const { pm, cat, partner } = await setup();
      const { id } = (
        await call('post', '/admin/products', pm.token, loanBody(cat.id, partner.id)).expect(201)
      ).body.data;
      const d = await call('post', `/admin/products/${id}/duplicate`, pm.token).expect(201);
      expect(d.body.data.status).toBe('DRAFT');
      expect(d.body.data.id).not.toBe(id);
      expect(d.body.data.loan.maxAmountMinor).toBe('500000000');
    });
  });

  describe('comparison', () => {
    it('is like-for-like, shows missing as unavailable (never zero), and never ranks', async () => {
      const pm = await who(['product_manager']);
      const pub = await who(['product_publisher']);
      const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
      const cat2 = await makeCategory(prisma, 'home_loan', 'LOAN');
      const partner = await makePartner(prisma);
      const mk = async (categoryId: string, name: string, loan: object, attributes?: object[]) => {
        const { id, slug } = (
          await call(
            'post',
            '/admin/products',
            pm.token,
            loanBody(categoryId, partner.id, {
              name,
              loan: {
                loanType: 'PERSONAL',
                kfsUrl: 'https://lender.example.test/kfs.pdf',
                // home loans must declare the property types they finance (required category detail)
                ...(categoryId === cat2.id
                  ? { categoryDetails: { propertyTypes: ['READY'] } }
                  : {}),
                ...loan,
              },
              attributes,
            }),
          ).expect(201)
        ).body.data;
        await call('post', `/admin/products/${id}/submit`, pm.token).expect(200);
        await call('post', `/admin/products/${id}/publish`, pub.token, {}).expect(200);
        return slug as string;
      };
      const a = await mk(cat.id, 'Compare A', { minRateBps: 1100, maxAmountMinor: 100 }, [
        { key: 'cashback', valueNum: 500, unit: 'INR' },
      ]);
      const b = await mk(cat.id, 'Compare B', { maxAmountMinor: 200 });
      const other = await mk(cat2.id, 'Compare Home', { minRateBps: 800 });
      const r = await call('post', '/comparisons', undefined, { slugs: [a, b] }).expect(200);
      const rate = r.body.data.rows.find((x: { key: string }) => x.key === 'rate_min');
      expect(rate.cells[0]).toMatchObject({ slug: a, available: true, value: 1100 });
      expect(rate.cells[1]).toMatchObject({ slug: b, available: false, value: null });
      const extra = r.body.data.rows.find((x: { key: string }) => x.key === 'attr_cashback');
      expect(extra.cells[1].available).toBe(false);
      expect(r.body.data.ranking).toMatch(/Not applied/);
      expect(JSON.stringify(r.body)).not.toMatch(/"best"|recommended/i);
      await call('post', '/comparisons', undefined, { slugs: [a, other] }).expect(400); // different categories
      await call('post', '/comparisons', undefined, { slugs: [a] }).expect(400);
      await call('post', '/comparisons', undefined, { slugs: [a, 'nope'] }).expect(404);
    });
  });

  describe('calculators API', () => {
    it('validates input and exposes disclaimers; premium endpoint refuses to invent numbers', async () => {
      const ok = await call('post', '/calculators/emi', undefined, {
        principalMinor: 100_000_000,
        rateBps: 1000,
        tenureMonths: 12,
      }).expect(200);
      expect(ok.body.data.emiMinor).toBe(8_791_589);
      expect(ok.body.data.disclaimer).toMatch(/not a loan offer/);
      expect(ok.body.data.rows).toBeUndefined();
      const sch = await call('post', '/calculators/schedule', undefined, {
        principalMinor: 100_000_000,
        rateBps: 1000,
        tenureMonths: 12,
      }).expect(200);
      expect(sch.body.data.rows).toHaveLength(12);
      await call('post', '/calculators/emi', undefined, {
        principalMinor: -5,
        rateBps: 1000,
        tenureMonths: 12,
      }).expect(400);
      await call('post', '/calculators/emi', undefined, {
        principalMinor: 1e15,
        rateBps: 1000,
        tenureMonths: 12,
      }).expect(400);
      await call('post', '/calculators/premium', undefined, {}).expect(501);
    });
  });
});
