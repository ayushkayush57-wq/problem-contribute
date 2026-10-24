import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { SimulatorPayments } from '../../src/integrations/simulators';
import { CommissionsService } from '../../src/modules/commissions/commissions.service';
import { LedgerService } from '../../src/modules/commissions/ledger.service';
import { bootApp, PASSWORD, resetData, setSetting } from './helpers';
import { Fixtures } from './fixtures';

const PAY_SECRET = 'pay-webhook-secret-pay-webhook-secret-123';

describe('commissions, ledger, payouts (e2e, real Postgres)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  let ledger: LedgerService;

  const payEvent = (body: object, secret = PAY_SECRET, tOffset = 0) => {
    const raw = JSON.stringify(body);
    const t = Math.floor(Date.now() / 1000) + tOffset;
    const v1 = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
    return request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/simulator')
      .set('Content-Type', 'application/json')
      .set('X-Signature', `t=${t},v1=${v1}`)
      .send(raw);
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
    ledger = app.get(LedgerService);
  });
  beforeEach(async () => {
    await resetData(prisma);
    const { LeadsService } = await import('../../src/modules/leads/leads.service');
    await app.get(LeadsService).onModuleInit();
    const pay = app.get(SimulatorPayments);
    pay.mode = 'ok';
    pay.calls = 0;
    pay.initiated.clear();
  });
  afterAll(async () => {
    await app.close();
  });

  const fixedRule = (minor = 50_000, extra: object = {}) => ({
    name: 'Fixed PC',
    trigger: 'PARTNER_CONFIRMED',
    model: 'FIXED',
    fixedMinor: minor,
    ...extra,
  });

  describe('rules (maker-checker, effective-dated)', () => {
    it('a proposed rule does nothing until a different, authorised person approves it', async () => {
      const maker = await f.staff(['finance_manager']);
      const r = await f
        .api('post', '/admin/commission-rules', maker.token, {
          effectiveFrom: new Date(Date.now() - 1000).toISOString(),
          ...fixedRule(),
        })
        .expect(201);
      expect(await prisma.commissionRule.count()).toBe(0);
      await f
        .api('post', `/admin/approvals/${r.body.data.approvalId}/approve`, maker.token)
        .expect(403);
      const weak = await f.staff(['security_admin']);
      await f
        .api('post', `/admin/approvals/${r.body.data.approvalId}/approve`, weak.token)
        .expect(403);
      expect(await prisma.commissionRule.count()).toBe(0);
      const checker = await f.staff(['finance_approver']);
      await f
        .api('post', `/admin/approvals/${r.body.data.approvalId}/approve`, checker.token)
        .expect(201);
      const rule = await prisma.commissionRule.findFirstOrThrow();
      expect(rule).toMatchObject({
        createdBy: maker.id,
        approvedBy: checker.id,
        fixedMinor: 50_000n,
      });
    });

    it('validates rule shape and rejects bad input', async () => {
      const maker = await f.staff(['finance_manager']);
      const post = (b: object) => f.api('post', '/admin/commission-rules', maker.token, b);
      await post({
        effectiveFrom: new Date().toISOString(),
        name: 'x',
        trigger: 'PARTNER_CONFIRMED',
        model: 'FIXED',
      }).expect(400); // name too short
      await post({
        effectiveFrom: new Date().toISOString(),
        ...fixedRule(),
        fixedMinor: undefined,
      }).expect(400);
      await post({
        effectiveFrom: new Date().toISOString(),
        ...fixedRule(),
        model: 'PERCENT',
        fixedMinor: undefined,
      }).expect(400);
      await post({
        effectiveFrom: new Date().toISOString(),
        ...fixedRule(),
        percentBps: 99999,
      }).expect(400);
      await post({
        effectiveFrom: new Date().toISOString(),
        ...fixedRule(),
        effectiveTo: new Date(Date.now() - 10 * 86_400_000).toISOString(),
      }).expect(400);
      const agent = await f.staff(['sales_agent']);
      await f
        .api('post', '/admin/commission-rules', agent.token, {
          effectiveFrom: new Date().toISOString(),
          ...fixedRule(),
        })
        .expect(403);
    });
  });

  describe('commission creation', () => {
    it('fixed rule: exactly one commission, auto-confirmed from a trusted partner event, with a full calculation record and a ledger credit', async () => {
      const w = await f.world();
      await f.rule(fixedRule(75_000));
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      const ref = await f.attributedLead(w, c, pub);
      await f.toPartnerPhase(ref, w);
      for (const id of ['evt-m-0001', 'evt-m-0002'])
        await f
          .partnerEvent(w.partner.publicId, { eventId: id, type: 'APPROVED', leadRef: ref })
          .expect(202);
      await f.drain();
      await f.drain();
      const cms = await prisma.commission.findMany();
      expect(cms).toHaveLength(1);
      expect(cms[0]).toMatchObject({
        amountMinor: 75_000n,
        status: 'CONFIRMED',
        publisherId: pub.p.id,
      });
      expect((cms[0]!.calc as { ruleId: string; model: string }).model).toBe('FIXED');
      expect(await ledger.balances(pub.p.id)).toEqual({ pendingMinor: 75_000n, payableMinor: 0n });
      expect(await prisma.commissionLedger.count({ where: { entryType: 'CONFIRMATION' } })).toBe(1);
    });

    it('percent rule uses the partner-reported amount; without it the commission waits (never guesses)', async () => {
      const w = await f.world();
      await f.rule({
        name: 'Pct PC',
        trigger: 'PARTNER_CONFIRMED',
        model: 'PERCENT',
        percentBps: 100,
      });
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      const a = await f.confirmedDeal(w, c, pub, { amountMinor: 20_000_000 });
      const b = await f.confirmedDeal(w, c, pub);
      const all = await prisma.commission.findMany({ orderBy: { createdAt: 'asc' } });
      expect(all.map((x) => [x.status, x.amountMinor, x.statusReason])).toEqual([
        ['CONFIRMED', 200_000n, null],
        ['UNDER_VALIDATION', 0n, 'BASIS_MISSING'],
      ]);
      void a;
      // basis arrives later (e.g. partner reconciliation file) -> recalculate -> finance validates
      await prisma.lead.update({
        where: { publicId: b },
        data: { outcomeAmountMinor: 10_000_000n },
      });
      const fin = await f.staff(['finance_manager']);
      const stuck = all[1]!;
      const re = await f
        .api('post', `/admin/commissions/${stuck.id}/recalculate`, fin.token)
        .expect(200);
      expect(re.body.data.amountMinor).toBe('100000');
      await f.api('post', `/admin/commissions/${stuck.id}/validate`, fin.token).expect(200);
      expect((await prisma.commission.findUniqueOrThrow({ where: { id: stuck.id } })).status).toBe(
        'CONFIRMED',
      );
      expect((await ledger.balances(pub.p.id)).pendingMinor).toBe(300_000n);
    });

    it('no rule => UNDER_VALIDATION (NO_RULE), nothing is credited; adding a rule lets it be recalculated', async () => {
      const w = await f.world();
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      await f.confirmedDeal(w, c, pub);
      const cm = await prisma.commission.findFirstOrThrow();
      expect(cm).toMatchObject({
        status: 'UNDER_VALIDATION',
        statusReason: 'NO_RULE',
        amountMinor: 0n,
      });
      expect(await prisma.commissionLedger.count()).toBe(0);
      await f.rule(fixedRule(40_000));
      const fin = await f.staff(['finance_manager']);
      await f.api('post', `/admin/commissions/${cm.id}/recalculate`, fin.token).expect(200);
      await f.api('post', `/admin/commissions/${cm.id}/validate`, fin.token).expect(200);
      expect((await ledger.balances(pub.p.id)).pendingMinor).toBe(40_000n);
    });

    it('conversions earn the rule in force at the event time, not the newest rule', async () => {
      const w = await f.world();
      await prisma.commissionRule.create({
        data: {
          name: 'old',
          trigger: 'PARTNER_CONFIRMED',
          model: 'FIXED',
          fixedMinor: 10_000n,
          effectiveFrom: new Date(Date.now() - 30 * 86_400_000),
          effectiveTo: new Date(Date.now() - 10 * 86_400_000),
          createdBy: w.admin.id,
        },
      });
      await prisma.commissionRule.create({
        data: {
          name: 'new',
          trigger: 'PARTNER_CONFIRMED',
          model: 'FIXED',
          fixedMinor: 99_000n,
          effectiveFrom: new Date(Date.now() - 10 * 86_400_000),
          createdBy: w.admin.id,
        },
      });
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      await f.confirmedDeal(w, c, pub);
      expect((await prisma.commission.findFirstOrThrow()).amountMinor).toBe(99_000n);
      // a conversion that happened before the change is priced with the old agreement
      const { selectRule } = await import('../../src/modules/commissions/calc');
      const rules = await prisma.commissionRule.findMany();
      const old = selectRule(rules as never, {
        type: 'PARTNER_CONFIRMED',
        categoryId: null,
        productId: null,
        campaignId: c.id,
        publisherId: pub.p.id,
        at: new Date(Date.now() - 20 * 86_400_000),
      });
      expect(old!.fixedMinor).toBe(10_000n);
    });

    it('participant contract terms override rules', async () => {
      const w = await f.world();
      await f.rule(fixedRule(10_000));
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub, { fixedPerConversionMinor: 123_000 });
      await f.confirmedDeal(w, c, pub);
      const cm = await prisma.commission.findFirstOrThrow();
      expect(cm.amountMinor).toBe(123_000n);
      expect((cm.calc as { source: string }).source).toBe('participant_terms');
    });

    it('commissions on internally-asserted events (qualified lead) wait for finance validation', async () => {
      const w = await f.world();
      await f.rule({ name: 'CPL', trigger: 'QUALIFIED_LEAD', model: 'FIXED', fixedMinor: 5_000 });
      const c = await f.campaign(w, { qualifyingEvent: 'QUALIFIED_LEAD' });
      const pub = await f.publisher();
      await f.join(c, pub);
      const ref = await f.attributedLead(w, c, pub);
      const lead = await prisma.lead.update({
        where: { publicId: ref },
        data: { status: 'CONTACTED' },
      });
      const mgr = await f.staff(['sales_manager']);
      await f
        .api('post', `/admin/leads/${lead.id}/status`, mgr.token, { to: 'INTERESTED' })
        .expect(200);
      await f.drain();
      const cm = await prisma.commission.findFirstOrThrow();
      expect(cm.status).toBe('PENDING');
      expect(await prisma.commissionLedger.count()).toBe(0);
      const fin = await f.staff(['finance_manager']);
      await f
        .api('post', `/admin/commissions/${cm.id}/reject`, fin.token, { reason: 'x' })
        .expect(400);
      await f
        .api('post', `/admin/commissions/${cm.id}/reject`, fin.token, {
          reason: 'Lead quality check failed',
        })
        .expect(200);
      await f.api('post', `/admin/commissions/${cm.id}/validate`, fin.token).expect(409); // already decided
      expect(await prisma.commissionLedger.count()).toBe(0);
    });
  });

  describe('budget', () => {
    it('never commits more than the campaign budget, even under concurrent conversions', async () => {
      const w = await f.world();
      await f.rule(fixedRule(10_000));
      const c = await f.campaign(w, { budgetMinor: 25_000n });
      const pub = await f.publisher();
      await f.join(c, pub);
      const refs: string[] = [];
      for (let i = 0; i < 5; i++) refs.push(await f.attributedLead(w, c, pub));
      for (const r of refs) await f.toPartnerPhase(r, w);
      await Promise.all(
        refs.map((r, i) =>
          f
            .partnerEvent(w.partner.publicId, {
              eventId: `evt-bud-${i}-zz`,
              type: 'APPROVED',
              leadRef: r,
            })
            .expect(202),
        ),
      );
      await f.drain();
      await f.drain();
      const cms = await prisma.commission.findMany();
      expect(cms).toHaveLength(5);
      expect(cms.filter((x) => x.status === 'CONFIRMED')).toHaveLength(2);
      expect(cms.filter((x) => x.statusReason === 'BUDGET_EXHAUSTED')).toHaveLength(3);
      expect(
        (await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).committedMinor,
      ).toBe(20_000n);
    });
  });

  describe('hold, release and reversal', () => {
    async function oneConfirmed(hold = 0) {
      const w = await f.world({ holdDays: hold });
      await f.rule(fixedRule(60_000));
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      await f.confirmedDeal(w, c, pub);
      const cm = await prisma.commission.findFirstOrThrow();
      return { w, c, pub, cm };
    }
    const release = async () => {
      await prisma.commission.updateMany({
        where: { status: 'CONFIRMED' },
        data: { holdUntil: new Date(Date.now() - 1000) },
      });
      const { JobsService } = await import('../../src/infrastructure/jobs/jobs.service');
      const jobs = app.get(JobsService);
      await jobs.enqueue('commission.release', {}, { dedupeKey: `rel${Math.random()}` });
      await f.drain();
    };

    it('money becomes payable only after the hold; release is exact and idempotent', async () => {
      const { pub, cm } = await oneConfirmed(7);
      expect(cm.holdUntil!.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
      const { JobsService } = await import('../../src/infrastructure/jobs/jobs.service');
      await app.get(JobsService).enqueue('commission.release', {}, { dedupeKey: 'early' });
      await f.drain();
      expect(await ledger.balances(pub.p.id)).toEqual({ pendingMinor: 60_000n, payableMinor: 0n }); // still held
      await release();
      await release();
      await app.get(CommissionsService).release(cm.id);
      expect(await ledger.balances(pub.p.id)).toEqual({ pendingMinor: 0n, payableMinor: 60_000n });
      expect((await prisma.commission.findUniqueOrThrow({ where: { id: cm.id } })).status).toBe(
        'PAYABLE',
      );
      expect(await prisma.commissionLedger.count({ where: { entryType: 'HOLD_RELEASE' } })).toBe(2);
    });

    it('reversal while held removes the credit by appending a debit (history untouched) and frees budget', async () => {
      const { pub, cm, c } = await oneConfirmed(7);
      const fin = await f.staff(['super_admin']);
      const conv = await prisma.conversionEvent.findFirstOrThrow({
        where: { type: 'PARTNER_CONFIRMED' },
      });
      await f
        .api('post', `/admin/conversions/${conv.id}/reverse`, fin.token, {
          reason: 'Customer withdrew application',
        })
        .expect(200);
      await f.drain();
      expect((await prisma.commission.findUniqueOrThrow({ where: { id: cm.id } })).status).toBe(
        'REVERSED',
      );
      expect(await ledger.balances(pub.p.id)).toEqual({ pendingMinor: 0n, payableMinor: 0n });
      const entries = await prisma.commissionLedger.findMany({ orderBy: { id: 'asc' } });
      expect(entries.map((e) => [e.entryType, e.amountMinor])).toEqual([
        ['CONFIRMATION', 60_000n],
        ['REVERSAL', -60_000n],
      ]);
      expect(
        (await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).committedMinor,
      ).toBe(0n);
    });

    it('reversal after payout creates a recoverable negative balance instead of rewriting the past', async () => {
      const { pub, cm } = await oneConfirmed(0);
      await release();
      expect((await ledger.balances(pub.p.id)).payableMinor).toBe(60_000n);
      await prisma.commission.update({ where: { id: cm.id }, data: { status: 'PAID' } }); // pretend it was paid out already
      await prisma.commissionLedger.create({
        data: {
          publisherId: pub.p.id,
          bucket: 'PAYABLE',
          entryType: 'PAYOUT_RESERVE',
          amountMinor: -60_000n,
          groupId: crypto.randomUUID(),
          idempotencyKey: 'test-reserve',
        },
      });
      const fin = await f.staff(['super_admin']);
      const conv = await prisma.conversionEvent.findFirstOrThrow({
        where: { type: 'PARTNER_CONFIRMED' },
      });
      await f
        .api('post', `/admin/conversions/${conv.id}/reverse`, fin.token, {
          reason: 'Loan cancelled after payout',
        })
        .expect(200);
      await f.drain();
      expect((await ledger.balances(pub.p.id)).payableMinor).toBe(-60_000n); // owed back by the publisher, netted from future earnings
      expect(await prisma.auditLog.count({ where: { action: 'commission.reversed' } })).toBe(1);
      // replays are harmless
      await app.get(CommissionsService).onReversal({ ...conv, reason: 'again' } as never);
      expect((await ledger.balances(pub.p.id)).payableMinor).toBe(-60_000n);
    });
  });

  describe('ledger integrity', () => {
    it('is immutable at the database level and idempotent by key', async () => {
      const pub = await f.publisher();
      await prisma.commissionLedger.create({
        data: {
          publisherId: pub.p.id,
          bucket: 'PAYABLE',
          entryType: 'ADJUSTMENT',
          amountMinor: 100n,
          groupId: crypto.randomUUID(),
          idempotencyKey: 'k1',
        },
      });
      await expect(
        prisma.$executeRawUnsafe(`UPDATE commission_ledger SET amount_minor = 999`),
      ).rejects.toThrow(/append-only/);
      await expect(prisma.$executeRawUnsafe(`DELETE FROM commission_ledger`)).rejects.toThrow(
        /append-only/,
      );
      await expect(
        prisma.commissionLedger.create({
          data: {
            publisherId: pub.p.id,
            bucket: 'PAYABLE',
            entryType: 'ADJUSTMENT',
            amountMinor: 100n,
            groupId: crypto.randomUUID(),
            idempotencyKey: 'k1',
          },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.commissionLedger.create({
          data: {
            publisherId: pub.p.id,
            bucket: 'PAYABLE',
            entryType: 'ADJUSTMENT',
            amountMinor: 0n,
            groupId: crypto.randomUUID(),
            idempotencyKey: 'k2',
          },
        }),
      ).rejects.toThrow(/ledger_nonzero/);
      expect((await ledger.balances(pub.p.id)).payableMinor).toBe(100n);
    });

    it('manual adjustments are requested by one person, approved by another, and appear as ledger entries', async () => {
      const pub = await f.publisher();
      const maker = await f.staff(['finance_manager']);
      const checker = await f.staff(['finance_approver']);
      const body = {
        publisherId: pub.p.id,
        amountMinor: -2500,
        bucket: 'PAYABLE',
        reason: 'Correction for duplicate payment',
      };
      await f
        .api('post', '/admin/commission-adjustments', maker.token, { ...body, reason: 'x' })
        .expect(400);
      const r = await f.api('post', '/admin/commission-adjustments', maker.token, body).expect(201);
      expect(await prisma.commissionLedger.count()).toBe(0);
      await f
        .api('post', `/admin/approvals/${r.body.data.approvalId}/approve`, maker.token)
        .expect(403);
      await f
        .api('post', `/admin/approvals/${r.body.data.approvalId}/approve`, checker.token)
        .expect(201);
      const e = await prisma.commissionLedger.findFirstOrThrow();
      expect(e).toMatchObject({
        entryType: 'ADJUSTMENT',
        amountMinor: -2500n,
        createdBy: maker.id,
      });
      const view = await f
        .api('get', `/admin/publishers/${pub.p.id}/ledger`, checker.token)
        .expect(200);
      expect(view.body.data.balances.payableMinor).toBe('-2500');
    });
  });

  describe('payouts', () => {
    /** Publisher with a confirmed+released commission and a verified profile. */
    async function funded(amount = 60_000) {
      const w = await f.world({ holdDays: 0 });
      await f.rule(fixedRule(amount));
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      await f.confirmedDeal(w, c, pub);
      await prisma.commission.updateMany({
        where: { status: 'CONFIRMED' },
        data: { holdUntil: new Date(Date.now() - 1000) },
      });
      const cm = await prisma.commission.findFirstOrThrow();
      await app.get(CommissionsService).release(cm.id);
      return { w, c, pub, cm };
    }
    const profile = (extra: object = {}) => ({
      method: 'BANK',
      beneficiaryName: 'Rahul Sharma',
      account: '123456789012',
      ifsc: 'HDFC0001234',
      password: PASSWORD,
      ...extra,
    });
    async function verified(pub: Awaited<ReturnType<Fixtures['publisher']>>) {
      await f.api('post', '/portal/payout-profile', pub.token, profile()).expect(201);
      const fin = await f.staff(['finance_manager']);
      await f
        .api('post', `/admin/payout-profiles/${pub.p.id}/verify`, fin.token, {
          verdict: 'VERIFIED',
        })
        .expect(200);
    }

    it('payout details: password required, validated, encrypted, never echoed, verification reset on change', async () => {
      const { pub } = await funded();
      await f
        .api('post', '/portal/payout-profile', pub.token, profile({ password: 'wrong-wrong-12' }))
        .expect(401);
      await f
        .api('post', '/portal/payout-profile', pub.token, profile({ ifsc: 'bad' }))
        .expect(400);
      await f
        .api('post', '/portal/payout-profile', pub.token, profile({ account: '12ab' }))
        .expect(400);
      const r = await f.api('post', '/portal/payout-profile', pub.token, profile()).expect(201);
      expect(JSON.stringify(r.body)).not.toMatch(/123456789012|HDFC0001234/);
      expect(r.body.data).toMatchObject({ last4: '9012', verification: 'UNVERIFIED', version: 1 });
      const row = await prisma.payoutProfile.findFirstOrThrow();
      expect(row.detailsEncrypted).not.toContain('123456789012');
      const fin = await f.staff(['finance_manager']);
      await f
        .api('post', `/admin/payout-profiles/${pub.p.id}/verify`, fin.token, {
          verdict: 'VERIFIED',
        })
        .expect(200);
      const changed = await f
        .api('post', '/portal/payout-profile', pub.token, profile({ account: '999988887777' }))
        .expect(201);
      expect(changed.body.data).toMatchObject({ verification: 'UNVERIFIED', version: 2 });
      expect(await prisma.auditLog.count({ where: { action: 'payout_profile.changed' } })).toBe(2);
    });

    it('cannot request without verified details or below the minimum; request reserves the money and links commissions', async () => {
      const { pub, cm } = await funded();
      await f.api('post', '/portal/payouts', pub.token).expect(409); // unverified
      await verified(pub);
      await setSetting(prisma, 'payouts.min_threshold_minor', 1_000_000);
      await f.api('post', '/portal/payouts', pub.token).expect(409); // below minimum
      await setSetting(prisma, 'payouts.min_threshold_minor', 1000);
      const r = await f.api('post', '/portal/payouts', pub.token).expect(201);
      expect(r.body.data).toMatchObject({ amountMinor: '60000', status: 'REQUESTED' });
      expect(await ledger.balances(pub.p.id)).toEqual({ pendingMinor: 0n, payableMinor: 0n });
      expect(
        (await prisma.commission.findUniqueOrThrow({ where: { id: cm.id } })).payoutId,
      ).not.toBeNull();
      await f.api('post', '/portal/payouts', pub.token).expect(409); // one at a time
    });

    it('simultaneous requests produce exactly one payout and one reservation', async () => {
      const { pub } = await funded();
      await verified(pub);
      const res = await Promise.all(
        [1, 2, 3, 4].map(() => f.api('post', '/portal/payouts', pub.token)),
      );
      expect(res.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await prisma.payoutRequest.count()).toBe(1);
      expect(await prisma.commissionLedger.count({ where: { entryType: 'PAYOUT_RESERVE' } })).toBe(
        1,
      );
      expect((await ledger.balances(pub.p.id)).payableMinor).toBe(0n);
    });

    it('cancel releases the reservation exactly once', async () => {
      const { pub, cm } = await funded();
      await verified(pub);
      const r = await f.api('post', '/portal/payouts', pub.token).expect(201);
      await f.api('post', `/portal/payouts/${r.body.data.id}/cancel`, pub.token).expect(200);
      await f.api('post', `/portal/payouts/${r.body.data.id}/cancel`, pub.token).expect(409);
      expect((await ledger.balances(pub.p.id)).payableMinor).toBe(60_000n);
      expect(
        (await prisma.commission.findUniqueOrThrow({ where: { id: cm.id } })).payoutId,
      ).toBeNull();
      await f.api('post', '/portal/payouts', pub.token).expect(201); // can re-request
    });

    it('separation of duties: reviewer != approver != executor; each step needs its own permission', async () => {
      const { pub } = await funded();
      await verified(pub);
      const r = await f.api('post', '/portal/payouts', pub.token).expect(201);
      const id = (await prisma.payoutRequest.findFirstOrThrow()).id;
      const reviewer = await f.staff(['finance_manager']);
      const approver = await f.staff(['finance_approver']);
      const executor = await f.staff(['payout_executor']);
      await f.api('post', `/admin/payouts/${id}/approve`, approver.token, {}).expect(409); // not reviewed yet
      await f.api('post', `/admin/payouts/${id}/review`, executor.token).expect(403);
      await f.api('post', `/admin/payouts/${id}/review`, reviewer.token).expect(200);
      await f.api('post', `/admin/payouts/${id}/approve`, reviewer.token, {}).expect(403); // lacks payouts:approve
      const both = await f.staff(['finance_manager', 'finance_approver']);
      await prisma.payoutRequest.update({ where: { id }, data: { reviewedBy: both.id } });
      await f.api('post', `/admin/payouts/${id}/approve`, both.token, {}).expect(403); // the reviewer cannot approve
      await prisma.payoutRequest.update({ where: { id }, data: { reviewedBy: reviewer.id } });
      await f
        .api('post', `/admin/payouts/${id}/approve`, approver.token, { invoiceRef: 'INV-2026-001' })
        .expect(200);
      await f.api('post', '/admin/payout-batches', reviewer.token, { payoutIds: [id] }).expect(403);
      const sameAsApprover = await f.staff(['payout_executor', 'finance_approver']);
      await prisma.payoutRequest.update({ where: { id }, data: { approvedBy: sameAsApprover.id } });
      const blocked = await f
        .api('post', '/admin/payout-batches', sameAsApprover.token, { payoutIds: [id] })
        .expect(201);
      expect(blocked.body.data.results[0]).toMatchObject({ ok: false });
      expect(JSON.stringify(blocked.body)).toMatch(/Executor must differ/);
      expect(app.get(SimulatorPayments).calls).toBe(0);
      await prisma.payoutRequest.update({ where: { id }, data: { approvedBy: approver.id } });
      const ok = await f
        .api('post', '/admin/payout-batches', executor.token, { payoutIds: [id] })
        .expect(201);
      expect(ok.body.data.results[0]).toMatchObject({ ok: true });
      expect(r.body.data.id).toMatch(/^pay_/);
    });

    it('changing beneficiary details after the request blocks approval and execution (anti account-swap)', async () => {
      const { pub } = await funded();
      await verified(pub);
      await f.api('post', '/portal/payouts', pub.token).expect(201);
      const id = (await prisma.payoutRequest.findFirstOrThrow()).id;
      const reviewer = await f.staff(['finance_manager']);
      const approver = await f.staff(['finance_approver']);
      await f.api('post', `/admin/payouts/${id}/review`, reviewer.token).expect(200);
      await f
        .api('post', '/portal/payout-profile', pub.token, profile({ account: '555566667777' }))
        .expect(201); // attacker swaps account
      await f.api('post', `/admin/payouts/${id}/approve`, approver.token, {}).expect(409);
      await f
        .api('post', `/admin/payouts/${id}/reject`, reviewer.token, {
          note: 'Beneficiary changed after request',
        })
        .expect(200);
      expect((await ledger.balances(pub.p.id)).payableMinor).toBe(60_000n); // money returned to payable
    });

    async function toProcessing() {
      const ctx = await funded();
      await verified(ctx.pub);
      await f.api('post', '/portal/payouts', ctx.pub.token).expect(201);
      const id = (await prisma.payoutRequest.findFirstOrThrow()).id;
      const reviewer = await f.staff(['finance_manager']);
      const approver = await f.staff(['finance_approver']);
      const executor = await f.staff(['payout_executor']);
      await f.api('post', `/admin/payouts/${id}/review`, reviewer.token).expect(200);
      await f.api('post', `/admin/payouts/${id}/approve`, approver.token, {}).expect(200);
      return { ...ctx, id, executor, reviewer, approver };
    }

    it('PAID only after a verified provider callback; duplicates, replays and bad signatures change nothing', async () => {
      const { pub, id, executor, cm } = await toProcessing();
      const run = await f
        .api('post', '/admin/payout-batches', executor.token, { payoutIds: [id] })
        .expect(201);
      const providerRef = run.body.data.results[0].providerRef as string;
      expect((await prisma.payoutRequest.findUniqueOrThrow({ where: { id } })).status).toBe(
        'PROCESSING',
      ); // not paid by merely dispatching
      expect((await prisma.commission.findUniqueOrThrow({ where: { id: cm.id } })).status).toBe(
        'PROCESSING',
      );
      const ev = {
        eventId: 'pev-0001',
        providerRef,
        status: 'PAID',
        amountMinor: 60_000,
        utr: 'UTR123456',
      };
      await payEvent(ev, 'wrong-secret-wrong-secret-wrong-secret').expect(401);
      await payEvent(ev, PAY_SECRET, -3600).expect(401);
      expect((await prisma.payoutRequest.findUniqueOrThrow({ where: { id } })).status).toBe(
        'PROCESSING',
      );
      expect((await payEvent(ev).expect(202)).body.data.result).toBe('APPLIED');
      expect((await payEvent(ev).expect(202)).body.data.result).toBe('DUPLICATE');
      expect((await payEvent({ ...ev, eventId: 'pev-0002' }).expect(202)).body.data.result).toBe(
        'STALE',
      );
      const p = await prisma.payoutRequest.findUniqueOrThrow({ where: { id } });
      expect(p.status).toBe('PAID');
      expect((await prisma.commission.findUniqueOrThrow({ where: { id: cm.id } })).status).toBe(
        'PAID',
      );
      const mine = await f.api('get', '/portal/payouts', pub.token).expect(200);
      expect(mine.body.data[0]).toMatchObject({ status: 'PAID', utr: 'UTR123456' });
      expect((await ledger.balances(pub.p.id)).payableMinor).toBe(0n);
      const fin = await f.staff(['super_admin']);
      expect(
        (await f.api('get', '/admin/finance/reconciliation', fin.token).expect(200)).body.data,
      ).toMatchObject({ ok: true, issues: [] });
    });

    it('amount mismatch is rejected and alerted; conflicting later events never flip a settled payout', async () => {
      const { id, executor } = await toProcessing();
      const run = await f
        .api('post', '/admin/payout-batches', executor.token, { payoutIds: [id] })
        .expect(201);
      const providerRef = run.body.data.results[0].providerRef as string;
      expect(
        (
          await payEvent({ eventId: 'pev-m1', providerRef, status: 'PAID', amountMinor: 1 }).expect(
            202,
          )
        ).body.data.result,
      ).toBe('REJECTED');
      expect((await prisma.payoutRequest.findUniqueOrThrow({ where: { id } })).status).toBe(
        'PROCESSING',
      );
      expect(
        await prisma.auditLog.count({ where: { action: 'payout.provider_amount_mismatch' } }),
      ).toBe(1);
      await payEvent({
        eventId: 'pev-m2',
        providerRef,
        status: 'PAID',
        amountMinor: 60_000,
      }).expect(202);
      expect(
        (await payEvent({ eventId: 'pev-m3', providerRef, status: 'FAILED' }).expect(202)).body.data
          .result,
      ).toBe('STALE');
      expect((await prisma.payoutRequest.findUniqueOrThrow({ where: { id } })).status).toBe('PAID');
      expect(
        await prisma.auditLog.count({ where: { action: 'payout.conflicting_provider_event' } }),
      ).toBe(1);
    });

    it('a failed payout returns the money and commissions to payable, once', async () => {
      const { pub, id, executor, cm } = await toProcessing();
      const run = await f
        .api('post', '/admin/payout-batches', executor.token, { payoutIds: [id] })
        .expect(201);
      const providerRef = run.body.data.results[0].providerRef as string;
      await payEvent({
        eventId: 'pev-f1',
        providerRef,
        status: 'FAILED',
        reason: 'invalid beneficiary',
      }).expect(202);
      await payEvent({
        eventId: 'pev-f2',
        providerRef,
        status: 'FAILED',
        reason: 'invalid beneficiary',
      }).expect(202);
      expect((await prisma.payoutRequest.findUniqueOrThrow({ where: { id } })).status).toBe(
        'FAILED',
      );
      expect(await ledger.balances(pub.p.id)).toEqual({ pendingMinor: 0n, payableMinor: 60_000n });
      expect(await prisma.commissionLedger.count({ where: { entryType: 'PAYOUT_RELEASE' } })).toBe(
        1,
      );
      expect(await prisma.commission.findUniqueOrThrow({ where: { id: cm.id } })).toMatchObject({
        status: 'PAYABLE',
        payoutId: null,
      });
      await f.api('post', '/portal/payouts', pub.token).expect(201); // can request again
    });

    it('provider outage during dispatch leaves an unknown-outcome payout that is retried with the same idempotency key', async () => {
      const { id, executor } = await toProcessing();
      const pay = app.get(SimulatorPayments);
      pay.mode = 'fail';
      const run = await f
        .api('post', '/admin/payout-batches', executor.token, { payoutIds: [id] })
        .expect(201);
      expect(run.body.data.results[0].providerRef).toBeUndefined();
      expect((await prisma.payoutRequest.findUniqueOrThrow({ where: { id } })).status).toBe(
        'PROCESSING',
      );
      pay.mode = 'ok';
      const r1 = await f
        .api('post', `/admin/payouts/${id}/retry-dispatch`, executor.token)
        .expect(200);
      expect(r1.body.data.providerRef).toMatch(/^SIMPAY-/);
      expect(pay.initiated.size).toBe(1);
      expect(await prisma.payoutTransaction.count({ where: { payoutId: id } })).toBe(1); // never a second transaction
    });

    it('two executors racing on the same payout dispatch it once', async () => {
      const { id } = await toProcessing();
      const e1 = await f.staff(['payout_executor']);
      const e2 = await f.staff(['payout_executor']);
      const res = await Promise.all([
        f.api('post', '/admin/payout-batches', e1.token, { payoutIds: [id] }),
        f.api('post', '/admin/payout-batches', e2.token, { payoutIds: [id] }),
      ]);
      const oks = res.map((r) => (r.body.data.results[0] as { ok: boolean }).ok);
      expect(oks.filter(Boolean)).toHaveLength(1);
      expect(await prisma.payoutTransaction.count()).toBe(1);
      expect(app.get(SimulatorPayments).calls).toBe(1);
    });

    it('racing approve and reject always leaves ledger, payout and commissions mutually consistent', async () => {
      const { pub, cm } = await funded();
      await verified(pub);
      await f.api('post', '/portal/payouts', pub.token).expect(201);
      const id = (await prisma.payoutRequest.findFirstOrThrow()).id;
      const reviewer = await f.staff(['finance_manager']);
      await f.api('post', `/admin/payouts/${id}/review`, reviewer.token).expect(200);
      const approver = await f.staff(['finance_approver']);
      const rejecter = await f.staff(['finance_manager']);
      await Promise.all([
        f.api('post', `/admin/payouts/${id}/approve`, approver.token, {}),
        f.api('post', `/admin/payouts/${id}/reject`, rejecter.token, {
          note: 'conflicting decision',
        }),
      ]);
      const p = await prisma.payoutRequest.findUniqueOrThrow({ where: { id } });
      const c = await prisma.commission.findUniqueOrThrow({ where: { id: cm.id } });
      const bal = (await ledger.balances(pub.p.id)).payableMinor;
      if (p.status === 'REJECTED') {
        expect(c).toMatchObject({ status: 'PAYABLE', payoutId: null });
        expect(bal).toBe(60_000n);
      } else {
        expect(p.status).toBe('APPROVED');
        expect(c.status).toBe('APPROVED_FOR_PAYOUT');
        expect(bal).toBe(0n);
      }
    });

    it('simultaneous approvals by two approvers: exactly one wins', async () => {
      const { pub } = await funded();
      await verified(pub);
      await f.api('post', '/portal/payouts', pub.token).expect(201);
      const id = (await prisma.payoutRequest.findFirstOrThrow()).id;
      const reviewer = await f.staff(['finance_manager']);
      await f.api('post', `/admin/payouts/${id}/review`, reviewer.token).expect(200);
      const a1 = await f.staff(['finance_approver']);
      const a2 = await f.staff(['finance_approver']);
      const res = await Promise.all([
        f.api('post', `/admin/payouts/${id}/approve`, a1.token, {}),
        f.api('post', `/admin/payouts/${id}/approve`, a2.token, {}),
      ]);
      expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('publishers see only their own money', async () => {
      const a = await funded();
      const b = await f.publisher();
      await verified(a.pub);
      const r = await f.api('post', '/portal/payouts', a.pub.token).expect(201);
      expect((await f.api('get', '/portal/payouts', b.token).expect(200)).body.data).toEqual([]);
      expect((await f.api('get', '/portal/commissions', b.token).expect(200)).body.data).toEqual(
        [],
      );
      await f.api('post', `/portal/payouts/${r.body.data.id}/cancel`, b.token).expect(404);
      const mine = await f.api('get', '/portal/commissions', a.pub.token).expect(200);
      expect(JSON.stringify(mine.body)).not.toMatch(/ruleId|calc|conversionId/);
      await f.api('get', '/admin/payouts', a.pub.token).expect(403);
    });
  });

  describe('finance reports', () => {
    it('reconciliation flags an inconsistency that bypasses the application', async () => {
      const w = await f.world();
      await f.rule(fixedRule(30_000));
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      await f.confirmedDeal(w, c, pub);
      const fin = await f.staff(['super_admin']);
      expect((await f.api('get', '/admin/finance/reconciliation', fin.token)).body.data.ok).toBe(
        true,
      );
      // someone marks a payout PAID directly in the DB with no provider confirmation
      const p = await prisma.payoutRequest.create({
        data: {
          publicId: 'pay_bogus',
          publisherId: pub.p.id,
          amountMinor: 10n,
          status: 'PAID',
          profileVersion: 1,
        },
      });
      const rec = (await f.api('get', '/admin/finance/reconciliation', fin.token)).body.data;
      expect(rec.ok).toBe(false);
      expect(rec.issues.map((i: { kind: string }) => i.kind)).toEqual(
        expect.arrayContaining(['PAID_WITHOUT_PROVIDER_CONFIRMATION', 'RESERVE_MISMATCH']),
      );
      expect(p.id).toBeDefined();
    });

    it('liability separates estimated, confirmed-held, payable and paid; needs finance:reports', async () => {
      const w = await f.world({ holdDays: 7 });
      await f.rule(fixedRule(30_000));
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      await f.confirmedDeal(w, c, pub);
      const fin = await f.staff(['finance_manager']);
      const l = (await f.api('get', '/admin/finance/liability', fin.token).expect(200)).body.data;
      expect(l).toMatchObject({
        confirmedHeldMinor: '30000',
        payableMinor: '0',
        paidMinor: '0',
        estimatedMinor: '0',
      });
      expect(Object.keys(l.definitions)).toEqual(
        expect.arrayContaining(['estimated', 'confirmedHeld', 'payable', 'paid']),
      );
      const aud = await f.staff(['read_only_auditor']);
      await f.api('get', '/admin/finance/liability', aud.token).expect(403);
    });
  });
});
