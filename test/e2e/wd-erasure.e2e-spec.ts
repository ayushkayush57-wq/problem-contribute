import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PiiService } from '../../src/common/crypto/pii.service';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { STORAGE_PORT, StoragePort } from '../../src/integrations/ports';
import { RetentionService } from '../../src/modules/retention/retention.service';
import {
  auth,
  bootApp,
  customerLogin,
  login,
  makeCategory,
  makePartner,
  makeStaff,
  newPhone,
  resetData,
  setSetting,
} from './helpers';

describe('wave 2 D: DPDP erasure orchestrator + retention purge (e2e)', () => {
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

  async function admins() {
    const a = await makeStaff(prisma, ['super_admin']);
    const b = await makeStaff(prisma, ['super_admin']);
    const sa = await login(app, a.email);
    const sb = await login(app, b.email);
    return { a: auth(sa.accessToken), b: auth(sb.accessToken), aId: a.id, bId: b.id };
  }

  /** A customer with data in every store the orchestrator touches. */
  async function seededCustomer() {
    const phone = newPhone();
    const c = await customerLogin(app, phone);
    const h = auth(c.token);
    const cust = await prisma.customer.findUniqueOrThrow({
      where: { publicId: c.customer.publicId },
    });
    const pii = app.get(PiiService);
    const storage = app.get<StoragePort>(STORAGE_PORT);
    const blobKey = `vault/test-${cust.id}.bin`;
    await storage.put(blobKey, Buffer.from('secret-document'));
    await prisma.customerVaultDocument.create({
      data: {
        publicId: `vd_${cust.id.slice(-8)}`,
        customerId: cust.id,
        kind: 'PAN_CARD',
        storageRefEncrypted: pii.encrypt(blobKey),
        filenameEncrypted: pii.encrypt('pan.pdf'),
        mime: 'application/pdf',
        sizeBytes: 15,
        sha256: 'a'.repeat(64),
        status: 'ACTIVE',
      },
    });
    const cat = await makeCategory(prisma, 'personal-loan');
    const partner = await makePartner(prisma);
    const product = await prisma.product.create({
      data: {
        publicId: `p_${cust.id.slice(-8)}`,
        slug: `p-${cust.id.slice(-8)}`,
        categoryId: cat.id,
        partnerId: partner.id,
        name: 'Test product',
        createdBy: cust.userId,
        updatedBy: cust.userId,
      },
    });
    await prisma.customerPolicy.create({
      data: {
        publicId: `pol_${cust.id.slice(-8)}`,
        customerId: cust.id,
        insurerName: 'Test Insurer',
        type: 'HEALTH',
        policyNumberEncrypted: pii.encrypt('POL-12345'),
        policyNumberHash: `h-${cust.id}`,
        policyNumberLast4: '2345',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2027-01-01'),
        status: 'ACTIVE',
        source: 'MANUAL',
      },
    });
    await prisma.review.create({
      data: {
        publicId: `rv_${cust.id.slice(-8)}`,
        customerId: cust.id,
        productId: product.id,
        rating: 4,
        title: 'Great',
        body: 'My phone is 9876543210',
        status: 'APPROVED',
      },
    });
    await prisma.callbackRequest.create({
      data: {
        publicId: `cb_${cust.id.slice(-8)}`,
        customerId: cust.id,
        phoneEncrypted: pii.encrypt(phone),
        phoneHash: `ph-${cust.id}`,
        phoneLast4: phone.slice(-4),
        notes: 'call after 6',
      },
    });
    await prisma.inAppNotification.create({
      data: { userId: cust.userId, kind: 'X', title: 'hello' },
    });
    const er = await prisma.eligibilityRequest.create({
      data: {
        publicId: `er_${cust.id.slice(-8)}`,
        customerId: cust.id,
        vertical: 'LOAN',
        inputsEncrypted: pii.encrypt('{}'),
        status: 'COMPLETED',
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const offer = await prisma.eligibilityOffer.create({
      data: { requestId: er.id, productId: product.id, status: 'ELIGIBLE', reasons: [] },
    });
    await prisma.loanApplicationDraft.create({
      data: {
        publicId: `dr_${cust.id.slice(-8)}`,
        customerId: cust.id,
        productId: product.id,
        offerId: offer.id,
        draftEncrypted: pii.encrypt('{}'),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    await prisma.pushSubscription.create({
      data: { customerId: cust.id, endpointHash: `e-${cust.id}`, keysEncrypted: pii.encrypt('{}') },
    });
    await prisma.analyticsEvent.create({
      data: { name: 'page_view', customerId: cust.id, props: {}, consentState: 'granted' },
    });
    await prisma.kycRecord.create({
      data: {
        customerId: cust.id,
        kind: 'PAN',
        status: 'VERIFIED',
        maskedSummary: { pan: 'ABCxxxx34F' },
        payloadEncrypted: pii.encrypt('{"pan":"ABCDE1234F"}'),
      },
    });
    const consent = await prisma.creditConsent.create({
      data: {
        customerId: cust.id,
        bureau: 'CIBIL',
        purpose: 'CREDIT_BUREAU_SOFTPULL',
        textVersion: '1',
        artefact: {},
      },
    });
    await prisma.creditReport.create({
      data: {
        publicId: `cr_${cust.id.slice(-8)}`,
        customerId: cust.id,
        consentId: consent.id,
        bureau: 'CIBIL',
        mode: 'SIMULATOR',
        score: 700,
        payloadEncrypted: pii.encrypt('{}'),
        factors: {},
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    await prisma.savedProduct.create({ data: { customerId: cust.id, productId: product.id } });
    const pr = await request(srv())
      .post('/api/v1/me/privacy-requests')
      .set(h)
      .send({ type: 'DELETION', details: 'please delete' })
      .expect(201);
    return { cust, h, blobKey, requestId: pr.body.data.id as string, storage };
  }

  const stepOf = (run: { steps: { step: string }[] }, key: string) =>
    run.steps.find((s) => s.step === key) as {
      step: string;
      status: string;
      counts: Record<string, number>;
      reason?: string;
    };

  it('dry run lists what would be erased and changes nothing', async () => {
    const ad = await admins();
    const s = await seededCustomer();
    const r = await request(srv())
      .post('/api/v1/admin/erasure-runs')
      .set(ad.a)
      .send({ privacyRequestId: s.requestId, dryRun: true })
      .expect(201);
    const run = r.body.data;
    expect(run.dryRun).toBe(true);
    expect(run.status).toBe('COMPLETED');
    expect(stepOf(run, 'vault')).toMatchObject({ status: 'WOULD_ERASE', counts: { documents: 1 } });
    expect(stepOf(run, 'eligibility').counts).toMatchObject({ drafts: 1, requests: 1, offers: 1 });
    expect(stepOf(run, 'financial_records').status).toBe('RETAINED');
    expect(JSON.stringify(run)).not.toMatch(/9876543210|POL-12345|ABCDE1234F/);
    // nothing changed
    expect(
      (await prisma.customer.findUniqueOrThrow({ where: { id: s.cust.id } })).anonymizedAt,
    ).toBeNull();
    expect(await prisma.eligibilityOffer.count()).toBe(1);
    expect(await prisma.customerVaultDocument.count({ where: { erasedAt: { not: null } } })).toBe(
      0,
    );
    expect((await s.storage.get(s.blobKey)).toString()).toBe('secret-document');
    expect(
      (await prisma.privacyRequest.findUniqueOrThrow({ where: { id: s.requestId } })).status,
    ).not.toBe('COMPLETED');
    // dry run cannot be executed
    await request(srv()).post(`/api/v1/admin/erasure-runs/${run.id}/execute`).set(ad.a).expect(400);
  });

  it('needs a second administrator; erases, keeps legal exceptions, issues a certificate; re-run is idempotent', async () => {
    const ad = await admins();
    const s = await seededCustomer();
    const created = await request(srv())
      .post('/api/v1/admin/erasure-runs')
      .set(ad.a)
      .send({ privacyRequestId: s.requestId, dryRun: false })
      .expect(201);
    const runId = created.body.data.id as string;
    expect(created.body.data.status).toBe('PLANNED');

    // not approved yet
    await request(srv()).post(`/api/v1/admin/erasure-runs/${runId}/execute`).set(ad.a).expect(409);
    // the customer sees the stage
    const st1 = await request(srv())
      .get(`/api/v1/me/privacy-requests/${s.requestId}/erasure`)
      .set(s.h)
      .expect(200);
    expect(st1.body.data.stage).toBe('AWAITING_APPROVAL');
    // another customer cannot see it
    const other = await customerLogin(app, newPhone());
    await request(srv())
      .get(`/api/v1/me/privacy-requests/${s.requestId}/erasure`)
      .set(auth(other.token))
      .expect(404);

    const ap = await request(srv())
      .post(`/api/v1/admin/erasure-runs/${runId}/request-approval`)
      .set(ad.a)
      .expect(201);
    const approvalId = ap.body.data.approvalId as string;
    // duplicate pending request refused
    await request(srv())
      .post(`/api/v1/admin/erasure-runs/${runId}/request-approval`)
      .set(ad.a)
      .expect(409);
    // requester cannot approve their own request
    await request(srv())
      .post(`/api/v1/admin/approvals/${approvalId}/approve`)
      .set(ad.a)
      .send({})
      .expect(403);
    await request(srv()).post(`/api/v1/admin/erasure-runs/${runId}/execute`).set(ad.a).expect(409);
    await request(srv())
      .post(`/api/v1/admin/approvals/${approvalId}/approve`)
      .set(ad.b)
      .send({})
      .expect(201);

    const st2 = await request(srv())
      .get(`/api/v1/me/privacy-requests/${s.requestId}/erasure`)
      .set(s.h)
      .expect(200);
    expect(st2.body.data.stage).toBe('APPROVED');

    const ex = await request(srv())
      .post(`/api/v1/admin/erasure-runs/${runId}/execute`)
      .set(ad.a)
      .expect(200);
    const run = ex.body.data;
    expect(run.status).toBe('COMPLETED');
    expect(run.certificate.id).toMatch(/^ERC-/);
    expect(run.steps.filter((x: { status: string }) => x.status === 'FAILED')).toHaveLength(0);
    expect(stepOf(run, 'vault').status).toBe('ERASED');
    expect(stepOf(run, 'financial_records')).toMatchObject({ status: 'RETAINED' });
    expect(stepOf(run, 'financial_records').reason).toMatch(/^retained: /);
    expect(stepOf(run, 'kyc').reason).toMatch(/^retained: /);

    // database truth
    const cust = await prisma.customer.findUniqueOrThrow({ where: { id: s.cust.id } });
    expect(cust.anonymizedAt).not.toBeNull();
    expect(cust.phoneEncrypted).toBe('deleted');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: s.cust.userId } })).status).toBe(
      'DISABLED',
    );
    const vd = await prisma.customerVaultDocument.findFirstOrThrow({
      where: { customerId: s.cust.id },
    });
    expect(vd).toMatchObject({
      status: 'DELETED',
      storageRefEncrypted: 'erased',
      filenameEncrypted: null,
    });
    expect(vd.erasedAt).not.toBeNull();
    await expect(s.storage.get(s.blobKey)).rejects.toBeDefined();
    expect(await prisma.eligibilityOffer.count()).toBe(0);
    expect(await prisma.eligibilityRequest.count()).toBe(0);
    expect(await prisma.loanApplicationDraft.count()).toBe(0);
    expect(await prisma.pushSubscription.count()).toBe(0);
    expect(await prisma.analyticsEvent.count()).toBe(0);
    expect(await prisma.creditReport.count()).toBe(0);
    expect(await prisma.creditConsent.count({ where: { withdrawnAt: null } })).toBe(0);
    expect(await prisma.creditConsent.count()).toBe(1); // consent artefact retained as evidence
    expect(await prisma.inAppNotification.count()).toBe(0);
    const kyc = await prisma.kycRecord.findFirstOrThrow({ where: { customerId: s.cust.id } });
    expect(kyc.payloadEncrypted).toBeNull();
    expect(kyc.status).toBe('VERIFIED'); // row kept
    const rv = await prisma.review.findFirstOrThrow({ where: { customerId: s.cust.id } });
    expect(rv).toMatchObject({ body: null, title: null, rating: 4 });
    const pol = await prisma.customerPolicy.findFirstOrThrow({ where: { customerId: s.cust.id } });
    expect(pol.policyNumberEncrypted).toBe('erased');
    expect(pol.deletedAt).not.toBeNull();
    const cb = await prisma.callbackRequest.findFirstOrThrow({ where: { customerId: s.cust.id } });
    expect(cb).toMatchObject({ phoneEncrypted: 'deleted', notes: null });
    expect(
      (await prisma.privacyRequest.findUniqueOrThrow({ where: { id: s.requestId } })).status,
    ).toBe('COMPLETED');
    expect(await prisma.auditLog.count({ where: { action: 'privacy.deletion_completed' } })).toBe(
      1,
    );
    // no PII in the run record
    expect(JSON.stringify(run)).not.toMatch(/9876543210|POL-12345|ABCDE1234F|secret-document/);

    // idempotent: same certificate, nothing re-erased
    const again = await request(srv())
      .post(`/api/v1/admin/erasure-runs/${runId}/execute`)
      .set(ad.b)
      .expect(200);
    expect(again.body.data.certificate.id).toBe(run.certificate.id);
    expect(again.body.data.status).toBe('COMPLETED');
    // the request is closed, so no second real run, and the legacy completion path is shut for DELETION
    await request(srv())
      .post('/api/v1/admin/erasure-runs')
      .set(ad.a)
      .send({ privacyRequestId: s.requestId, dryRun: false })
      .expect(409);
    // listing and detail
    const list = await request(srv())
      .get(`/api/v1/admin/erasure-runs?privacyRequestId=${s.requestId}`)
      .set(ad.a)
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0].approval.status).toBe('APPROVED');
    await request(srv()).get(`/api/v1/admin/erasure-runs/${runId}`).set(ad.a).expect(200);
  });

  it('a second pass over an already-erased customer finds nothing (step-level idempotency)', async () => {
    const ad = await admins();
    const s = await seededCustomer();
    const mk = async () => {
      const c = await request(srv())
        .post('/api/v1/admin/erasure-runs')
        .set(ad.a)
        .send({ privacyRequestId: s.requestId, dryRun: false })
        .expect(201);
      const id = c.body.data.id as string;
      const ap = await request(srv())
        .post(`/api/v1/admin/erasure-runs/${id}/request-approval`)
        .set(ad.a)
        .expect(201);
      await request(srv())
        .post(`/api/v1/admin/approvals/${ap.body.data.approvalId}/approve`)
        .set(ad.b)
        .send({})
        .expect(201);
      return id;
    };
    const id = await mk();
    // simulate an interrupted run: run once, then force the run back to PARTIAL and re-execute
    await request(srv()).post(`/api/v1/admin/erasure-runs/${id}/execute`).set(ad.a).expect(200);
    await prisma.erasureRun.update({
      where: { id },
      data: { status: 'PARTIAL', completedAt: null },
    });
    const re = await request(srv())
      .post(`/api/v1/admin/erasure-runs/${id}/execute`)
      .set(ad.a)
      .expect(200);
    expect(re.body.data.status).toBe('COMPLETED');
    expect(stepOf(re.body.data, 'vault').status).toBe('NOTHING');
    expect(stepOf(re.body.data, 'eligibility').status).toBe('NOTHING');
    expect(stepOf(re.body.data, 'profile').status).toBe('NOTHING');
  });

  it('a legal hold blocks execution and records it', async () => {
    const ad = await admins();
    const s = await seededCustomer();
    const c = await request(srv())
      .post('/api/v1/admin/erasure-runs')
      .set(ad.a)
      .send({ privacyRequestId: s.requestId, dryRun: false })
      .expect(201);
    const id = c.body.data.id as string;
    const ap = await request(srv())
      .post(`/api/v1/admin/erasure-runs/${id}/request-approval`)
      .set(ad.a)
      .expect(201);
    await request(srv())
      .post(`/api/v1/admin/approvals/${ap.body.data.approvalId}/approve`)
      .set(ad.b)
      .send({})
      .expect(201);
    await setSetting(prisma, 'retention.legal_hold', true);
    const ex = await request(srv())
      .post(`/api/v1/admin/erasure-runs/${id}/execute`)
      .set(ad.a)
      .expect(200);
    expect(ex.body.data.status).toBe('BLOCKED_LEGAL_HOLD');
    expect(stepOf(ex.body.data, 'precheck')).toMatchObject({ status: 'BLOCKED' });
    expect(
      (await prisma.customer.findUniqueOrThrow({ where: { id: s.cust.id } })).anonymizedAt,
    ).toBeNull();
    const st = await request(srv())
      .get(`/api/v1/me/privacy-requests/${s.requestId}/erasure`)
      .set(s.h)
      .expect(200);
    expect(st.body.data.stage).toBe('ON_HOLD');
    // lifting the hold lets the same run finish
    await setSetting(prisma, 'retention.legal_hold', false);
    const done = await request(srv())
      .post(`/api/v1/admin/erasure-runs/${id}/execute`)
      .set(ad.a)
      .expect(200);
    expect(done.body.data.status).toBe('COMPLETED');
  });

  it('is permission gated and the legacy direct completion of DELETION is refused', async () => {
    const ad = await admins();
    const s = await seededCustomer();
    const agent = await makeStaff(prisma, ['support_agent']);
    const sess = await login(app, agent.email);
    await request(srv()).get('/api/v1/admin/erasure-runs').set(auth(sess.accessToken)).expect(403);
    await request(srv()).get('/api/v1/admin/erasure-runs').expect(401);
    await request(srv())
      .post('/api/v1/admin/erasure-runs')
      .set(s.h)
      .send({ privacyRequestId: s.requestId, dryRun: true })
      .expect(403);
    await request(srv())
      .post(`/api/v1/admin/privacy-requests/${s.requestId}/complete`)
      .set(ad.a)
      .send({ resolution: 'deleting directly' })
      .expect(409);
  });

  it('retention purge removes expired drafts, eligibility requests/offers, quote requests and chat sessions, not live ones', async () => {
    const s = await seededCustomer();
    const pii = app.get(PiiService);
    const product = await prisma.product.findFirstOrThrow();
    const past = new Date(Date.now() - 86_400_000);
    // expired eligibility request + offer + draft (draft expired too)
    const er = await prisma.eligibilityRequest.create({
      data: {
        publicId: 'er_old',
        vertical: 'LOAN',
        inputsEncrypted: pii.encrypt('{}'),
        status: 'COMPLETED',
        expiresAt: past,
      },
    });
    const offer = await prisma.eligibilityOffer.create({
      data: { requestId: er.id, productId: product.id, status: 'ELIGIBLE', reasons: [] },
    });
    await prisma.loanApplicationDraft.create({
      data: {
        publicId: 'dr_old',
        customerId: s.cust.id,
        productId: product.id,
        offerId: offer.id,
        expiresAt: past,
      },
    });
    await prisma.insuranceQuoteRequest.create({
      data: {
        publicId: 'qr_old',
        vertical: 'INSURANCE',
        inputsEncrypted: pii.encrypt('{}'),
        expiresAt: past,
      },
    });
    await prisma.chatSession.create({ data: { publicId: 'cs_old', expiresAt: past } });
    await prisma.chatSession.create({
      data: { publicId: 'cs_live', expiresAt: new Date(Date.now() + 86_400_000) },
    });
    const res = (await app.get(RetentionService).run('SYSTEM')) as Record<string, number>;
    expect(res.application_drafts_expired).toBe(1);
    expect(res.eligibility_requests_expired).toBe(1);
    expect(res.insurance_quote_requests_expired).toBe(1);
    expect(res.chat_sessions_expired).toBe(1);
    expect(await prisma.eligibilityRequest.count()).toBe(1); // the seeded, still-valid one
    expect(await prisma.eligibilityOffer.count()).toBe(1);
    expect(await prisma.loanApplicationDraft.count()).toBe(1);
    expect(await prisma.chatSession.count()).toBe(1);
    // a legal hold stops it all
    await prisma.chatSession.create({ data: { publicId: 'cs_old2', expiresAt: past } });
    await setSetting(prisma, 'retention.legal_hold', true);
    expect(await app.get(RetentionService).run('SYSTEM')).toEqual({ skipped: 'LEGAL_HOLD' });
    expect(await prisma.chatSession.count()).toBe(2);
  });
});
