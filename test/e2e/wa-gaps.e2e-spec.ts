import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { ComplaintsService } from '../../src/modules/cx/complaints.service';
import { Fixtures } from './fixtures';
import {
  auth,
  bootApp,
  consentsAll,
  customerLogin,
  newPhone,
  PASSWORD,
  resetData,
  seedConsent,
  totp,
} from './helpers';

process.env.THROTTLE_CX_PER_MINUTE = '100000';
jest.setTimeout(600_000);

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const rid = () => Math.random().toString(36).slice(2, 12);

describe('wave 2 agent A: documents, complaints, helpful votes, partner replies (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  const srv = () => app.getHttpServer();
  const api = (
    m: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token?: string,
    body?: object,
  ) => f.api(m, path, token, body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
  }, 600_000);
  beforeEach(async () => {
    await resetData(prisma);
    await seedConsent(app);
  }, 600_000);
  afterAll(async () => {
    await app.close();
  });

  async function scenario(
    status: 'STARTED' | 'COMPLETED' | 'DOCUMENTS_PENDING' | 'UNDER_REVIEW' | 'SUBMITTED',
  ) {
    const w = await f.world();
    const phone = newPhone();
    const cust = await customerLogin(app, phone);
    const customer = await prisma.customer.findFirstOrThrow({
      where: { publicId: cust.customer.publicId },
    });
    const ref = (
      await api('post', '/leads', undefined, {
        productSlug: w.product.slug,
        name: 'Asha Verma',
        phone,
        city: 'Pune',
        consents: consentsAll(),
      }).expect(202)
    ).body.data.reference as string;
    const lead = await prisma.lead.update({
      where: { publicId: ref },
      data: { customerId: customer.id, status: 'PARTNER_ACCEPTED' },
    });
    const application = await prisma.application.create({
      data: {
        publicId: `app_${rid()}`,
        reference: `APP${rid().toUpperCase()}`,
        leadId: lead.id,
        customerId: customer.id,
        productId: w.product.id,
        partnerId: w.partner.id,
        status,
      },
    });
    return { w, cust, customer, phone, application };
  }

  async function otherCustomer() {
    const c = await customerLogin(app, newPhone());
    const customer = await prisma.customer.findFirstOrThrow({
      where: { publicId: c.customer.publicId },
    });
    return { ...c, row: customer };
  }

  // ───────────────────────── 1. documents ─────────────────────────
  describe('customer document download and delete', () => {
    async function withDocs(status: 'DOCUMENTS_PENDING' | 'UNDER_REVIEW' = 'DOCUMENTS_PENDING') {
      const s = await scenario(status);
      await prisma.applicationDocument.createMany({
        data: [
          { applicationId: s.application.id, docType: 'pan', status: 'REQUESTED' },
          { applicationId: s.application.id, docType: 'salary_slip', status: 'REQUESTED' },
        ],
      });
      return s;
    }
    const upload = (token: string, appId: string, docType: string) =>
      request(srv())
        .post(`/api/v1/me/applications/${appId}/documents/${docType}`)
        .set(auth(token))
        .attach('file', PDF, 'pan.pdf');

    it('lists, downloads through a signed URL, deletes an unverified document, and audits both', async () => {
      const { cust, application } = await withDocs();
      await upload(cust.token, application.publicId, 'pan').expect(201);
      const list = await api(
        'get',
        `/me/applications/${application.publicId}/documents`,
        cust.token,
      ).expect(200);
      const pan = list.body.data.find((d: { docType: string }) => d.docType === 'pan');
      expect(pan).toMatchObject({ status: 'UPLOADED', canDownload: true, canDelete: true });
      expect(JSON.stringify(list.body)).not.toContain('apps/');

      const dl = await api(
        'get',
        `/me/applications/${application.publicId}/documents/${pan.id}/download-url`,
        cust.token,
      ).expect(200);
      const url = new URL(dl.body.data.url);
      const file = await request(srv()).get(url.pathname).expect(200);
      expect(file.headers['content-disposition']).toMatch(/attachment/);
      expect(Buffer.from(file.body).subarray(0, 4).toString()).toBe('%PDF');

      await api(
        'delete',
        `/me/applications/${application.publicId}/documents/${pan.id}`,
        cust.token,
      ).expect(200);
      const row = await prisma.applicationDocument.findUniqueOrThrow({ where: { id: pan.id } });
      expect(row).toMatchObject({ status: 'REQUESTED', storageKey: null, filename: null });
      await api(
        'get',
        `/me/applications/${application.publicId}/documents/${pan.id}/download-url`,
        cust.token,
      ).expect(404);
      const actions = (
        await prisma.auditLog.findMany({ where: { entityType: 'application' } })
      ).map((a) => a.action);
      expect(actions).toEqual(
        expect.arrayContaining(['document.download_url_issued', 'document.deleted_by_customer']),
      );
      // the slot is reusable
      await upload(cust.token, application.publicId, 'pan').expect(201);
    });

    it('refuses to delete verified documents or once the provider is reviewing; 404 for other customers', async () => {
      const { cust, application } = await withDocs();
      await upload(cust.token, application.publicId, 'pan').expect(201);
      await upload(cust.token, application.publicId, 'salary_slip').expect(201);
      const docs = await prisma.applicationDocument.findMany({
        where: { applicationId: application.id },
      });
      const pan = docs.find((d) => d.docType === 'pan')!;
      const slip = docs.find((d) => d.docType === 'salary_slip')!;
      await prisma.applicationDocument.update({
        where: { id: pan.id },
        data: { status: 'VERIFIED' },
      });
      const del = await api(
        'delete',
        `/me/applications/${application.publicId}/documents/${pan.id}`,
        cust.token,
      ).expect(409);
      expect(JSON.stringify(del.body)).toMatch(/Verified documents cannot be deleted/);
      expect(
        (
          await api('get', `/me/applications/${application.publicId}/documents`, cust.token)
        ).body.data.find((d: { id: string }) => d.id === pan.id),
      ).toMatchObject({ canDelete: false, canDownload: true });

      const other = await otherCustomer();
      await api(
        'delete',
        `/me/applications/${application.publicId}/documents/${slip.id}`,
        other.token,
      ).expect(404);
      await api(
        'get',
        `/me/applications/${application.publicId}/documents/${slip.id}/download-url`,
        other.token,
      ).expect(404);
      await api('get', `/me/applications/${application.publicId}/documents`, other.token).expect(
        404,
      );
      expect(
        await prisma.applicationDocument.count({ where: { id: slip.id, status: 'UPLOADED' } }),
      ).toBe(1);

      await prisma.application.update({
        where: { id: application.id },
        data: { status: 'UNDER_REVIEW' },
      });
      await api(
        'delete',
        `/me/applications/${application.publicId}/documents/${slip.id}`,
        cust.token,
      ).expect(409);
      // staff principals are refused outright
      const staff = await f.staff(['super_admin']);
      await api('get', `/me/applications/${application.publicId}/documents`, staff.token).expect(
        403,
      );
    });
  });

  // ───────────────────────── 2. complaints ─────────────────────────
  describe('complaint tracker', () => {
    const body = {
      category: 'CHARGES',
      subject: 'Unexpected processing fee',
      body: 'I was charged a processing fee that was never explained before I applied for the loan.',
    };

    it('logged-in customer files, sees a timeline, messages, and gets notified on status changes', async () => {
      const { w, cust, application } = await scenario('SUBMITTED');
      const staff = await f.staff(['support_agent']);
      const created = await api('post', '/me/complaints', cust.token, {
        ...body,
        applicationId: application.publicId,
      }).expect(201);
      const id = created.body.data.id as string;
      expect(id).toMatch(/^cmp_/);
      expect(created.body.data.lender).toBe(w.partner.displayName);
      const row = await prisma.complaint.findUniqueOrThrow({ where: { publicId: id } });
      expect(row.bodyEncrypted).not.toContain('processing fee');
      expect(row.slaDueAt.getTime() - row.openedAt.getTime()).toBe(168 * 3_600_000);

      await api('post', `/admin/complaints/${id}/status`, staff.token, {
        to: 'ACKNOWLEDGED',
      }).expect(200);
      await api('post', `/admin/complaints/${id}/assign`, staff.token, {}).expect(200);
      await api('post', `/admin/complaints/${id}/notes`, staff.token, {
        body: 'INTERNAL: check with lender ops',
      }).expect(201);
      await api('post', `/admin/complaints/${id}/status`, staff.token, {
        to: 'IN_PROGRESS',
      }).expect(200);
      await api('post', `/admin/complaints/${id}/notes`, staff.token, {
        body: 'We have asked the lender for the fee schedule.',
        customerVisible: true,
      }).expect(201);
      await api('post', `/me/complaints/${id}/messages`, cust.token, {
        body: 'Here is more detail: fee was Rs 2000.',
      }).expect(201);
      // resolution needs text
      await api('post', `/admin/complaints/${id}/status`, staff.token, { to: 'RESOLVED' }).expect(
        400,
      );
      await api('post', `/admin/complaints/${id}/status`, staff.token, {
        to: 'RESOLVED',
        resolution: 'The fee was refunded to your account.',
      }).expect(200);
      // illegal transition
      await api('post', `/admin/complaints/${id}/status`, staff.token, {
        to: 'IN_PROGRESS',
      }).expect(409);

      const d = await api('get', `/me/complaints/${id}`, cust.token).expect(200);
      expect(d.body.data.status).toBe('RESOLVED');
      expect(d.body.data.resolution).toMatch(/refunded/);
      const titles = d.body.data.timeline.map((t: { title: string }) => t.title);
      expect(titles).toEqual(
        expect.arrayContaining([
          'Complaint received',
          'Complaint acknowledged',
          'Complaint under investigation',
          'Message from Fincaploan',
          'You added a message',
          'Complaint resolved',
        ]),
      );
      expect(JSON.stringify(d.body)).not.toContain('INTERNAL');
      expect(d.body.data.canReopen).toBe(true);
      expect(d.body.data.canRate).toBe(true);

      const inbox = await prisma.inAppNotification.findMany({ where: { kind: 'COMPLAINT' } });
      expect(inbox.map((n) => n.title)).toEqual(
        expect.arrayContaining([
          'Complaint received',
          'Complaint acknowledged',
          'Complaint resolved',
        ]),
      );

      // staff view keeps the internal note; events are append-only
      const adm = await api('get', `/admin/complaints/${id}`, staff.token).expect(200);
      expect(JSON.stringify(adm.body)).toContain('INTERNAL');
      await expect(
        prisma.complaintEvent.updateMany({ where: { complaintId: row.id }, data: { type: 'X' } }),
      ).rejects.toThrow();
      const acts = (await prisma.auditLog.findMany({ where: { entityId: row.id } })).map(
        (a) => a.action,
      );
      expect(acts).toEqual(
        expect.arrayContaining([
          'complaint.filed',
          'complaint.status_changed',
          'complaint.assigned',
          'complaint.note',
        ]),
      );

      // reopen, rate, escalate
      await api('post', `/me/complaints/${id}/rating`, cust.token, { rating: 4 }).expect(200);
      await api('post', `/me/complaints/${id}/rating`, cust.token, { rating: 5 }).expect(409);
      await api('post', `/me/complaints/${id}/reopen`, cust.token, {
        reason: 'The refund never arrived.',
      }).expect(200);
      expect((await api('get', `/me/complaints/${id}`, cust.token)).body.data.status).toBe('OPEN');
      await api('post', `/me/complaints/${id}/escalate`, cust.token, {
        reason: 'Please escalate.',
      }).expect(409); // not overdue
      await prisma.complaint.update({
        where: { id: row.id },
        data: {
          openedAt: new Date(Date.now() - 10 * 86_400_000),
          slaDueAt: new Date(Date.now() - 86_400_000),
        },
      });
      await api('post', `/me/complaints/${id}/escalate`, cust.token, {
        reason: 'Past due, please escalate.',
      }).expect(200);
      expect((await api('get', `/me/complaints/${id}`, cust.token)).body.data.status).toBe(
        'ESCALATED',
      );
    });

    it('reopening is limited to the configured window; other customers get 404', async () => {
      const { cust } = await scenario('STARTED');
      const staff = await f.staff(['support_agent']);
      const id = (await api('post', '/me/complaints', cust.token, body).expect(201)).body.data
        .id as string;
      await api('post', `/admin/complaints/${id}/status`, staff.token, {
        to: 'REJECTED',
        resolution: 'The charge is in your signed sanction letter.',
      }).expect(200);
      await prisma.complaint.update({
        where: { publicId: id },
        data: {
          resolvedAt: new Date(Date.now() - 30 * 86_400_000),
          openedAt: new Date(Date.now() - 40 * 86_400_000),
          slaDueAt: new Date(Date.now() - 35 * 86_400_000),
        },
      });
      await api('post', `/me/complaints/${id}/reopen`, cust.token, {
        reason: 'I disagree with this.',
      }).expect(409);
      const other = await otherCustomer();
      await api('get', `/me/complaints/${id}`, other.token).expect(404);
      await api('post', `/me/complaints/${id}/messages`, other.token, { body: 'hi there' }).expect(
        404,
      );
      expect((await api('get', '/me/complaints', other.token).expect(200)).body.data).toEqual([]);
    });

    it('public filing needs phone and consent; tracking needs reference AND phone; no staff notes leak', async () => {
      const phone = newPhone();
      await request(srv())
        .post('/api/v1/complaints')
        .send({ ...body, phone })
        .expect(400); // consent missing
      await request(srv())
        .post('/api/v1/complaints')
        .send({ ...body, phone, consent: false })
        .expect(400);
      const ok = await request(srv())
        .post('/api/v1/complaints')
        .send({ ...body, phone, consent: true })
        .expect(201);
      const id = ok.body.data.id as string;
      const row = await prisma.complaint.findUniqueOrThrow({ where: { publicId: id } });
      expect(row.customerId).toBeNull();
      expect(row.contactEncrypted).not.toContain(phone);
      expect(
        await prisma.consentRecord.count({
          where: { granted: true, version: { purpose: 'COMPLAINT_CONTACT' } },
        }),
      ).toBe(1);

      const staff = await f.staff(['compliance_officer']);
      await api('post', `/admin/complaints/${id}/notes`, staff.token, {
        body: 'INTERNAL triage note',
      }).expect(201);
      await api('post', `/admin/complaints/${id}/notes`, staff.token, {
        body: 'We are looking into this.',
        customerVisible: true,
      }).expect(201);

      await request(srv())
        .post('/api/v1/complaints/track')
        .send({ reference: id, phone: newPhone() })
        .expect(404);
      const t = await request(srv())
        .post('/api/v1/complaints/track')
        .send({ reference: id, phone })
        .expect(200);
      expect(t.body.data.status).toBe('OPEN');
      expect(JSON.stringify(t.body)).not.toContain('INTERNAL');
      expect(JSON.stringify(t.body)).toContain('looking into this');
      expect(JSON.stringify(t.body)).not.toContain(phone);

      const rev = await api('post', `/admin/complaints/${id}/reveal-contact`, staff.token).expect(
        200,
      );
      expect(rev.body.data.phone).toBe(phone);
      expect(await prisma.auditLog.count({ where: { action: 'complaint.contact_revealed' } })).toBe(
        1,
      );
      const list = await api('get', '/admin/complaints', staff.token).expect(200);
      expect(JSON.stringify(list.body)).not.toContain(phone);
    });

    it('complaints:manage is required for the queue; the SLA scan flags breaches', async () => {
      const { cust } = await scenario('STARTED');
      const id = (await api('post', '/me/complaints', cust.token, body).expect(201)).body.data
        .id as string;
      await api('get', '/admin/complaints', cust.token).expect(403);
      const noPerm = await f.staff(['content_editor']).catch(() => null);
      if (noPerm) await api('get', '/admin/complaints', noPerm.token).expect(403);
      const staff = await f.staff(['support_agent']);
      await prisma.complaint.update({
        where: { publicId: id },
        data: {
          openedAt: new Date(Date.now() - 10 * 86_400_000),
          slaDueAt: new Date(Date.now() - 3_600_000),
        },
      });
      expect(await app.get(ComplaintsService).slaScan()).toBe(1);
      expect(await app.get(ComplaintsService).slaScan()).toBe(0);
      const q = await api('get', '/admin/complaints?breached=true', staff.token).expect(200);
      expect(q.body.data).toHaveLength(1);
      expect(q.body.data[0].slaBreached).toBe(true);
      const sum = await api('get', '/admin/complaints/summary', staff.token).expect(200);
      expect(sum.body.data).toMatchObject({ open: 1, unassigned: 1, breached: 1 });
    });

    it('transparency page is built from the rollup and contains no per-customer data', async () => {
      const staff = await f.staff(['support_agent']);
      const phones: string[] = [];
      const ids: string[] = [];
      for (const cat of ['CHARGES', 'CHARGES', 'DELAY']) {
        const phone = newPhone();
        phones.push(phone);
        const r = await request(srv())
          .post('/api/v1/complaints')
          .send({ ...body, category: cat, phone, consent: true })
          .expect(201);
        ids.push(r.body.data.id);
      }
      await api('post', `/admin/complaints/${ids[0]}/status`, staff.token, {
        to: 'RESOLVED',
        resolution: 'Refunded in full.',
      }).expect(409); // OPEN cannot jump to RESOLVED
      await api('post', `/admin/complaints/${ids[0]}/status`, staff.token, {
        to: 'ACKNOWLEDGED',
      }).expect(200);
      await api('post', `/admin/complaints/${ids[0]}/status`, staff.token, {
        to: 'RESOLVED',
        resolution: 'Refunded in full.',
      }).expect(200);
      await prisma.complaint.update({ where: { publicId: ids[0]! }, data: { csat: 5 } });
      await app.get(ComplaintsService).rollup();
      const t = await request(srv()).get('/api/v1/complaints/transparency').expect(200);
      const d = t.body.data;
      expect(d.totals.opened).toBe(3);
      expect(d.totals.resolved).toBe(1);
      expect(d.totals.withinSlaPercent).toBe(100);
      expect(d.totals.avgSatisfaction).toBe(5);
      expect(d.totals.currentlyOpen).toBe(2);
      expect(d.byCategory.find((c: { category: string }) => c.category === 'CHARGES').opened).toBe(
        2,
      );
      const raw = JSON.stringify(t.body);
      for (const x of [...phones, ...ids]) expect(raw).not.toContain(x);
      // idempotent
      await app.get(ComplaintsService).rollup();
      const again = await request(srv()).get('/api/v1/complaints/transparency').expect(200);
      expect(again.body.data.totals.opened).toBe(3);
      // the rollup table itself holds no identifying columns
      const rows = await prisma.complaintStatDaily.findMany();
      expect(Object.keys(rows[0]!)).not.toEqual(expect.arrayContaining(['customerId']));
      const meta = await request(srv()).get('/api/v1/complaints/meta').expect(200);
      expect(meta.body.data.categories.length).toBeGreaterThan(5);
      expect(meta.body.data.grievanceOfficer).toBeNull();
    });
  });

  // ───────────────────────── 3. helpful votes ─────────────────────────
  describe('review helpful votes', () => {
    async function reviewBy(
      customerId: string,
      w: { product: { id: string }; partner: { id: string } },
      rating = 5,
    ) {
      return prisma.review.create({
        data: {
          publicId: `rev_${rid()}`,
          customerId,
          productId: w.product.id,
          partnerId: w.partner.id,
          rating,
          title: 'Fine',
          body: 'The process was smooth and the support team was responsive.',
          status: 'APPROVED',
          verifiedPurchase: true,
        },
      });
    }

    it('one vote per customer, toggle, not on own review, counter consistent, sortable', async () => {
      const { w, customer, cust } = await scenario('COMPLETED');
      const b = await otherCustomer();
      const c = await otherCustomer();
      const mine = await reviewBy(customer.id, w, 5);
      const theirs = await reviewBy(b.row.id, w, 3);
      const third = await reviewBy(c.row.id, w, 4);

      await api('post', `/me/reviews/${mine.publicId}/helpful`, cust.token).expect(403); // own review
      const v1 = await api('post', `/me/reviews/${theirs.publicId}/helpful`, cust.token).expect(
        200,
      );
      expect(v1.body.data).toMatchObject({ helpfulCount: 1, voted: true });
      const v2 = await api('post', `/me/reviews/${theirs.publicId}/helpful`, cust.token).expect(
        200,
      ); // idempotent
      expect(v2.body.data.helpfulCount).toBe(1);
      await api('post', `/me/reviews/${theirs.publicId}/helpful`, c.token).expect(200);
      expect(
        (await prisma.review.findUniqueOrThrow({ where: { id: theirs.id } })).helpfulCount,
      ).toBe(2);
      expect(await prisma.reviewHelpfulVote.count({ where: { reviewId: theirs.id } })).toBe(2);

      const voted = await api(
        'get',
        `/me/reviews/helpful-votes?ids=${theirs.publicId},${third.publicId}`,
        cust.token,
      ).expect(200);
      expect(voted.body.data).toEqual([theirs.publicId]);

      const list = await request(srv())
        .get(`/api/v1/products/${w.product.slug}/reviews?sort=helpful`)
        .expect(200);
      expect(list.body.data.items[0]).toMatchObject({ id: theirs.publicId, helpfulCount: 2 });

      const del = await api('delete', `/me/reviews/${theirs.publicId}/helpful`, cust.token).expect(
        200,
      );
      expect(del.body.data).toMatchObject({ helpfulCount: 1, voted: false });
      await api('delete', `/me/reviews/${theirs.publicId}/helpful`, cust.token).expect(200);
      expect(
        (await prisma.review.findUniqueOrThrow({ where: { id: theirs.id } })).helpfulCount,
      ).toBe(1);

      // concurrent votes from many customers keep the counter equal to the rows
      const many = [
        await otherCustomer(),
        await otherCustomer(),
        await otherCustomer(),
        await otherCustomer(),
      ];
      await Promise.all(
        many.map((m) => api('post', `/me/reviews/${third.publicId}/helpful`, m.token)),
      );
      expect(
        (await prisma.review.findUniqueOrThrow({ where: { id: third.id } })).helpfulCount,
      ).toBe(await prisma.reviewHelpfulVote.count({ where: { reviewId: third.id } }));
      expect(
        (await prisma.review.findUniqueOrThrow({ where: { id: third.id } })).helpfulCount,
      ).toBe(4);

      // unauthenticated and unpublished
      await request(srv()).post(`/api/v1/me/reviews/${theirs.publicId}/helpful`).expect(401);
      const pending = await prisma.review.update({
        where: { id: third.id },
        data: { status: 'PENDING' },
      });
      await api('post', `/me/reviews/${pending.publicId}/helpful`, cust.token).expect(404);
    });
  });

  // ───────────────────────── 4. partner replies ─────────────────────────
  describe('partner replies and answers', () => {
    let seq = 0;
    async function partnerUser(partnerId: string, role: 'OWNER' | 'VIEWER' = 'OPS' as 'OWNER') {
      const email = `pu${Date.now()}${seq++}@partner.test`;
      const user = await prisma.user.create({
        data: { type: 'PARTNER', email, fullName: 'Partner', passwordHash: await hash(PASSWORD) },
      });
      await prisma.partnerUser.create({ data: { userId: user.id, partnerId, role } });
      const l = await request(srv())
        .post('/api/v1/partner/auth/login')
        .send({ email, password: PASSWORD });
      expect(l.status).toBe(200);
      const e = await request(srv())
        .post('/api/v1/auth/mfa/enroll')
        .send({ mfaToken: l.body.mfaToken })
        .expect(200);
      const v = await request(srv())
        .post('/api/v1/auth/mfa/verify')
        .send({ mfaToken: l.body.mfaToken, code: totp(e.body.secret as string) })
        .expect(200);
      return v.body.accessToken as string;
    }

    it('partner replies once, only to own reviews; invisible until moderated; labelled with the lender', async () => {
      const { w, customer, cust } = await scenario('COMPLETED');
      const owner = await partnerUser(w.partner.id, 'OWNER');
      const viewer = await partnerUser(w.partner.id, 'VIEWER');
      const review = await prisma.review.create({
        data: {
          publicId: `rev_${rid()}`,
          customerId: customer.id,
          productId: w.product.id,
          partnerId: w.partner.id,
          rating: 2,
          body: 'Disbursal took much longer than they promised me initially.',
          status: 'APPROVED',
          verifiedPurchase: true,
        },
      });
      // another partner cannot see or reply
      const otherPartner = await prisma.partner.create({
        data: {
          publicId: `prt_${rid()}`,
          legalName: 'Other',
          displayName: 'Other Bank',
          type: 'LENDER',
          status: 'APPROVED',
          coverage: ['IN'],
        },
      });
      const stranger = await partnerUser(otherPartner.id, 'OWNER');
      await api('post', `/partner/reviews/${review.publicId}/reply`, stranger, {
        body: 'We apologise for the delay.',
      }).expect(404);
      expect((await api('get', '/partner/reviews', stranger).expect(200)).body.data).toEqual([]);

      await api('post', `/partner/reviews/${review.publicId}/reply`, viewer, {
        body: 'We apologise for the delay.',
      }).expect(403);
      await api('post', `/partner/reviews/${review.publicId}/reply`, cust.token, {
        body: 'We apologise for the delay.',
      }).expect(403);
      await api('post', `/partner/reviews/${review.publicId}/reply`, owner, {
        body: 'Visit www.spam.example now',
      }).expect(400);
      const ok = await api('post', `/partner/reviews/${review.publicId}/reply`, owner, {
        body: 'We apologise for the delay and have improved our process.',
      }).expect(201);
      expect(ok.body.data.status).toBe('PENDING');
      await api('post', `/partner/reviews/${review.publicId}/reply`, owner, {
        body: 'A second reply should not be accepted.',
      }).expect(409);

      const pub = () =>
        request(srv()).get(`/api/v1/products/${w.product.slug}/reviews`).expect(200);
      expect((await pub()).body.data.items[0].reply).toBeNull(); // pending is invisible
      expect(JSON.stringify((await api('get', '/me/reviews', cust.token)).body)).not.toContain(
        'apologise',
      );

      const staff = await f.staff(['support_manager']);
      const adm = await api('get', '/admin/reviews?status=APPROVED', staff.token).expect(200);
      expect(adm.body.data[0]).toMatchObject({ replyStatus: 'PENDING' });
      await api('post', `/admin/reviews/${review.publicId}/reply/approve`, owner).expect(403);
      await api('post', `/admin/reviews/${review.publicId}/reply/approve`, staff.token).expect(200);
      const item = (await pub()).body.data.items[0];
      expect(item.reply).toMatchObject({ by: w.partner.displayName });
      expect(item.reply.body).toMatch(/improved/);
      await api('post', `/admin/reviews/${review.publicId}/reply/approve`, staff.token).expect(409);
      expect(
        await prisma.auditLog.count({ where: { action: { startsWith: 'review.partner_reply' } } }),
      ).toBe(2);
    });

    it('rejected reply is removed and the partner may write a new one', async () => {
      const { w, customer } = await scenario('COMPLETED');
      const owner = await partnerUser(w.partner.id, 'OWNER');
      const review = await prisma.review.create({
        data: {
          publicId: `rev_${rid()}`,
          customerId: customer.id,
          productId: w.product.id,
          partnerId: w.partner.id,
          rating: 1,
          body: 'Terrible experience from start to end honestly speaking.',
          status: 'APPROVED',
        },
      });
      const staff = await f.staff(['super_admin']);
      await api('post', `/partner/reviews/${review.publicId}/reply`, owner, {
        body: 'Your claim is baseless and wrong.',
      }).expect(201);
      await api('post', `/admin/reviews/${review.publicId}/reply/reject`, staff.token, {
        reason: 'Tone is not acceptable',
      }).expect(200);
      await api('post', `/partner/reviews/${review.publicId}/reply`, owner, {
        body: 'We are sorry to hear this; please contact care.',
      }).expect(201);
    });

    it('partner answers questions of own products; the answer needs moderation and is labelled', async () => {
      const { w, customer } = await scenario('COMPLETED');
      const owner = await partnerUser(w.partner.id, 'OWNER');
      const otherPartner = await prisma.partner.create({
        data: {
          publicId: `prt_${rid()}`,
          legalName: 'Other',
          displayName: 'Other Bank',
          type: 'LENDER',
          status: 'APPROVED',
          coverage: ['IN'],
        },
      });
      const stranger = await partnerUser(otherPartner.id, 'OWNER');
      const q = await prisma.productQuestion.create({
        data: {
          publicId: `qst_${rid()}`,
          productId: w.product.id,
          askedBy: customer.id,
          body: 'What is the minimum tenure offered?',
          status: 'APPROVED',
        },
      });
      await api('post', `/partner/questions/${q.publicId}/answers`, stranger, {
        body: 'Minimum tenure is 12 months.',
      }).expect(404);
      const list = await api('get', '/partner/questions', owner).expect(200);
      expect(list.body.data[0]).toMatchObject({ id: q.publicId, answered: false });
      const a = await api('post', `/partner/questions/${q.publicId}/answers`, owner, {
        body: 'Minimum tenure is 12 months.',
      }).expect(201);
      expect(a.body.data.status).toBe('PENDING');
      await api('post', `/partner/questions/${q.publicId}/answers`, owner, {
        body: 'Another answer attempt here.',
      }).expect(409);
      const row = await prisma.productAnswer.findUniqueOrThrow({ where: { id: a.body.data.id } });
      expect(row).toMatchObject({
        answeredByType: 'PARTNER',
        status: 'PENDING',
        partnerId: w.partner.id,
      });

      const pubQ = () =>
        request(srv()).get(`/api/v1/products/${w.product.slug}/questions`).expect(200);
      expect((await pubQ()).body.data[0].answers).toEqual([]);
      const staff = await f.staff(['support_manager']);
      await api('post', `/admin/answers/${row.id}/approve`, staff.token).expect(200);
      const ans = (await pubQ()).body.data[0].answers[0];
      expect(ans).toMatchObject({ by: 'Provider', byName: w.partner.displayName });
    });
  });
});
