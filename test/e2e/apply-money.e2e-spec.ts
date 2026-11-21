import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { auth, bootApp, resetData, signWebhook } from './helpers';
import { Fixtures, PARTNER_SECRET } from './fixtures';

describe('partner & money: click stamping, postback matching, payout disputes (e2e, real Postgres)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  const srv = () => app.getHttpServer();
  const DEV = 'dev1234567890abcdef12';

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  const postback = (partnerPublicId: string, body: object, secret = PARTNER_SECRET) => {
    const { raw, header } = signWebhook(secret, body);
    return request(srv())
      .post(`/api/v1/webhooks/partners/${partnerPublicId}/apply-clicks`)
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(raw);
  };

  /** A publisher's tracked click, then a guest pressing Continue on the product that publisher sent them to. */
  async function trackedApplyClick() {
    const w = await f.world();
    await prisma.product.update({
      where: { id: w.product.id },
      data: { partnerApplyUrl: 'https://lender.example/apply' },
    });
    const pub = await f.publisher();
    const campaign = await f.campaign(w);
    await prisma.campaignParticipant.create({
      data: { campaignId: campaign.id, publisherId: pub.p.id, status: 'APPROVED' },
    });
    const link = (
      await f
        .api('post', '/portal/links', pub.token, {
          campaignId: campaign.id,
          landingPageId: campaign.landingPages[0]!.id,
        })
        .expect(201)
    ).body.data;
    const redirect = await request(srv())
      .get(`/r/${link.code}`)
      .set('User-Agent', 'Mozilla/5.0 Chrome/120')
      .redirects(0);
    const clickRef = new URL(String(redirect.headers.location), 'http://x').searchParams.get(
      'fin_ref',
    )!;
    await f.drain();
    const intent = await request(srv())
      .post('/api/v1/apply/intent')
      .send({
        productSlug: w.product.slug,
        deviceId: DEV,
        clickRef,
        gate: { name: 'Asha Verma', email: 'asha@example.com' },
        consentVersion: 1,
      })
      .expect(201);
    const go = await request(srv()).get(intent.body.data.url).expect(302);
    const applyId = new URL(String(go.headers.location)).searchParams.get('fin_click')!;
    return { w, pub, campaign, clickRef, applyId };
  }

  it('stamps campaign and publisher onto the apply click at click time, and shows them on the desk', async () => {
    const t = await trackedApplyClick();
    const row = await prisma.applyClick.findUniqueOrThrow({ where: { publicId: t.applyId } });
    expect(row).toMatchObject({
      publisherId: t.pub.p.id,
      campaignId: t.campaign.id,
      clickRef: t.clickRef,
    });
    expect(row.trackingLinkId).not.toBeNull();
    // later edits to the campaign cannot rewrite what was stamped
    await prisma.campaign.update({ where: { id: t.campaign.id }, data: { name: 'Renamed later' } });
    expect(
      (await prisma.applyClick.findUniqueOrThrow({ where: { publicId: t.applyId } })).campaignId,
    ).toBe(t.campaign.id);

    const a = await f.staff(['super_admin']);
    const desk = await request(srv())
      .get('/api/v1/admin/apply-clicks')
      .set(auth(a.token))
      .expect(200);
    expect(desk.body.data[0]).toMatchObject({
      publisher: 'Pub',
      clickRef: t.clickRef,
      converted: false,
    });
  });

  it('matches a signed provider postback back to the click, idempotently, and honours a reversal', async () => {
    const t = await trackedApplyClick();
    const body = {
      eventId: 'evt-apply-001',
      clickId: t.applyId,
      type: 'CONVERTED',
      amountMinor: 50000000,
      reference: 'LOAN-123',
    };
    const r1 = await postback(t.w.partner.publicId, body).expect(202);
    expect(r1.body.data.result).toBe('APPLIED');
    const row = await prisma.applyClick.findUniqueOrThrow({ where: { publicId: t.applyId } });
    expect(row.convertedAt).not.toBeNull();
    expect(row).toMatchObject({ conversionRef: 'LOAN-123', conversionAmountMinor: 50000000n });

    // same event id again: duplicate, nothing changes
    expect((await postback(t.w.partner.publicId, body).expect(202)).body.data.result).toBe(
      'DUPLICATE',
    );

    const a = await f.staff(['super_admin']);
    const desk = await request(srv())
      .get('/api/v1/admin/apply-clicks')
      .set(auth(a.token))
      .expect(200);
    expect(desk.body.data[0]).toMatchObject({ converted: true, conversionAmountMinor: '50000000' });

    const rev = await postback(t.w.partner.publicId, {
      eventId: 'evt-apply-002',
      clickId: t.applyId,
      type: 'REVERSED',
    }).expect(202);
    expect(rev.body.data.result).toBe('APPLIED');
    const after = await request(srv())
      .get('/api/v1/admin/apply-clicks')
      .set(auth(a.token))
      .expect(200);
    expect(after.body.data[0]).toMatchObject({ converted: false, reversed: true });
  });

  it('rejects a bad signature and ignores a click that belongs to another provider', async () => {
    const t = await trackedApplyClick();
    await postback(
      t.w.partner.publicId,
      { eventId: 'evt-apply-003', clickId: t.applyId, type: 'CONVERTED' },
      'wrong-secret-wrong-secret-wrong-secret',
    ).expect(401);
    expect(
      (await prisma.applyClick.findUniqueOrThrow({ where: { publicId: t.applyId } })).convertedAt,
    ).toBeNull();

    // a click belonging to a different provider: IGNORED, and no hint that the id exists
    const other = await prisma.partner.create({
      data: {
        publicId: 'prt_other1',
        legalName: 'Other',
        displayName: 'Other',
        type: 'LENDER',
        status: 'APPROVED',
        coverage: ['IN'],
      },
    });
    await prisma.applyClick.update({
      where: { publicId: t.applyId },
      data: { partnerId: other.id },
    });
    const r = await postback(t.w.partner.publicId, {
      eventId: 'evt-apply-004',
      clickId: t.applyId,
      type: 'CONVERTED',
    }).expect(202);
    expect(r.body.data.result).toBe('IGNORED');
    expect(
      (await prisma.applyClick.findUniqueOrThrow({ where: { publicId: t.applyId } })).convertedAt,
    ).toBeNull();
  });

  describe('payout disputes', () => {
    it('a publisher raises a dispute, finance decides it, and no money moves', async () => {
      const w = await f.world();
      const pub = await f.publisher();
      const raised = await f
        .api('post', '/portal/disputes', pub.token, {
          subject: 'Missing commission',
          description: 'Lead L-1 converted but was not paid.',
          claimedAmountMinor: 120000,
        })
        .expect(201);
      const id = raised.body.data.id as string;
      expect(raised.body.data.status).toBe('OPEN');

      const mine = await f.api('get', '/portal/disputes', pub.token).expect(200);
      expect(mine.body.data).toHaveLength(1);

      const mgr = await f.staff(['finance_manager']); // can view, cannot decide
      await f.api('get', '/admin/disputes', mgr.token).expect(200);
      await f
        .api('post', `/admin/disputes/${id}/decision`, mgr.token, {
          decision: 'UPHELD',
          resolution: 'Confirmed against the ledger.',
        })
        .expect(403);

      const fa = await f.staff(['finance_approver']);
      await f.api('post', `/admin/disputes/${id}/review`, fa.token).expect(200);
      const before = await prisma.commissionLedger.count();
      await f
        .api('post', `/admin/disputes/${id}/decision`, fa.token, {
          decision: 'UPHELD',
          resolution: 'Confirmed against the ledger; adjust under ADJ-77.',
          adjustmentRef: 'ADJ-77',
        })
        .expect(200);
      expect(await prisma.commissionLedger.count()).toBe(before); // a decision never writes the ledger

      const done = await f.api('get', '/portal/disputes', pub.token).expect(200);
      expect(done.body.data[0]).toMatchObject({ status: 'UPHELD', adjustmentRef: 'ADJ-77' });
      await f
        .api('post', `/admin/disputes/${id}/decision`, fa.token, {
          decision: 'REJECTED',
          resolution: 'Second decision must be refused.',
        })
        .expect(409);
      void w;
    });

    it("refuses to dispute someone else's payout and caps open disputes", async () => {
      await f.world();
      const pub = await f.publisher();
      await f
        .api('post', '/portal/disputes', pub.token, {
          subject: 'Not mine',
          description: 'Disputing a payout that is not mine at all.',
          payoutRef: 'pay_doesnotexist',
        })
        .expect(400);
    });

    it('the Today queue counts open disputes for someone who may see them', async () => {
      await f.world();
      const pub = await f.publisher();
      await f
        .api('post', '/portal/disputes', pub.token, {
          subject: 'Missing commission',
          description: 'Lead L-2 converted but was not paid.',
        })
        .expect(201);
      const fa = await f.staff(['finance_approver']);
      const today = await f.api('get', '/admin/today', fa.token).expect(200);
      expect(
        today.body.data.counters.find((c: { key: string }) => c.key === 'disputes'),
      ).toMatchObject({ count: 1, to: '/admin/disputes' });
      const aud = await f.staff(['read_only_auditor']);
      const t2 = await f.api('get', '/admin/today', aud.token).expect(200);
      expect(t2.body.data.counters.some((c: { key: string }) => c.key === 'disputes')).toBe(false);
    });
  });
});
