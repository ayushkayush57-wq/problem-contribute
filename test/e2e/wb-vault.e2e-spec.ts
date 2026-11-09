import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { CryptoService } from '../../src/common/crypto/crypto.service';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { STORAGE_PORT, StoragePort } from '../../src/integrations/ports';
import { VaultService } from '../../src/modules/vault/vault.service';
import {
  auth,
  bootApp,
  customerLogin,
  login,
  makeCategory,
  makePartner,
  makeStaff,
  newPhone,
} from './helpers';

/** Unique, valid-looking PDF bytes (the content is never parsed). */
const pdf = (tag = randomBytes(8).toString('hex')): Buffer =>
  Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<<>>endobj\n%%EOF`);
const png = (tag = randomBytes(8).toString('hex')): Buffer =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(tag)]);

/** Lighter than helpers.resetData (which truncates every table and exceeds Prisma's 5 s default on a loaded machine). */
async function slowSafeReset(prisma: PrismaService): Promise<void> {
  // Truncate only the root tables this suite touches (CASCADE reaches their dependants): far cheaper than all 250+ tables.
  const roots = [
    'users',
    'customers',
    'partners',
    'product_categories',
    'consent_versions',
    'audit_logs',
  ];
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL statement_timeout = 0');
      await tx.$executeRawUnsafe(
        `TRUNCATE ${roots.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
      );
    },
    { timeout: 180_000, maxWait: 60_000 },
  );
  await prisma.role.deleteMany({ where: { isSystem: false } });
}

describe('wave 2 B: document vault, OCR, co-applicant, employer verification (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const srv = () => app.getHttpServer();

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await slowSafeReset(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  async function newCustomer() {
    const c = await customerLogin(app, newPhone());
    return { ...c, h: auth(c.token) };
  }

  async function makeApplication(customerPublicId: string, docTypes: string[] = ['SALARY_SLIP']) {
    const cust = await prisma.customer.findUniqueOrThrow({ where: { publicId: customerPublicId } });
    const cat = await makeCategory(prisma, 'personal_loan');
    const partner = await makePartner(prisma);
    const admin = await makeStaff(prisma, ['super_admin']);
    const n = `${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const product = await prisma.product.create({
      data: {
        publicId: `prd_${n}`,
        slug: `p-${n}`,
        name: 'P',
        categoryId: cat.id,
        partnerId: partner.id,
        createdBy: admin.id,
        updatedBy: admin.id,
        documentsRequired: docTypes,
      },
    });
    const ver = await prisma.consentVersion.create({
      data: {
        purpose: `SEED_${n}`,
        version: 1,
        text: 'seed',
        textHash: n,
        effectiveAt: new Date(),
      },
    });
    const rec = await prisma.consentRecord.create({
      data: {
        subjectType: 'LEAD',
        subjectId: 'x',
        consentVersionId: ver.id,
        granted: true,
        channel: 'WEB',
      },
    });
    const lead = await prisma.lead.create({
      data: {
        publicId: `lead_${n}`,
        customerId: cust.id,
        categoryId: cat.id,
        vertical: 'LOAN',
        source: 'WEB',
        name: 'N',
        phoneEncrypted: 'e',
        phoneHash: `h${n}`,
        phoneLast4: '1',
        consentRecordId: rec.id,
      },
    });
    return prisma.application.create({
      data: {
        publicId: `app_${n}`,
        reference: `APP-${n}`,
        leadId: lead.id,
        customerId: cust.id,
        productId: product.id,
        partnerId: partner.id,
        documents: { create: docTypes.map((docType) => ({ docType })) },
      },
    });
  }

  const upload = (
    h: { Authorization: string },
    buf: Buffer,
    fields: Record<string, string> = { kind: 'SALARY_SLIP' },
    filename = 'slip.pdf',
  ) => {
    let r = request(srv()).post('/api/v1/me/vault/documents').set(h);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return r.attach('file', buf, { filename, contentType: 'application/pdf' });
  };

  async function shareConsentVersion(h: { Authorization: string }, appId: string): Promise<number> {
    const r = await request(srv())
      .get(`/api/v1/me/applications/${appId}/vault-shares/consent`)
      .set(h)
      .expect(200);
    return r.body.data.version as number;
  }
  async function doShare(h: { Authorization: string }, appId: string, documentId: string) {
    const consentVersion = await shareConsentVersion(h, appId);
    return request(srv())
      .post(`/api/v1/me/applications/${appId}/vault-shares`)
      .set(h)
      .send({ documentId, consent: true, consentVersion });
  }

  async function shareOk(h: { Authorization: string }, appId: string, documentId: string) {
    const r = await doShare(h, appId, documentId);
    expect(r.status).toBe(201);
    return r;
  }

  describe('upload, validation, dedupe, ownership, download', () => {
    it('requires auth and a customer principal', async () => {
      await request(srv()).get('/api/v1/me/vault/documents').expect(401);
      const staff = await makeStaff(prisma, ['super_admin']);
      const s = await login(app, staff.email);
      await request(srv()).get('/api/v1/me/vault/documents').set(auth(s.accessToken)).expect(403);
    });

    it('validates kind, magic bytes, Aadhaar attestation, full Aadhaar numbers and malware', async () => {
      const c = await newCustomer();
      await upload(c.h, pdf(), { kind: 'DRIVING_LICENCE' }).expect(400);
      await upload(c.h, Buffer.from('MZ not a document at all'), { kind: 'OTHER' }).expect(400);
      await upload(c.h, pdf(), { kind: 'PHOTO' }).expect(400); // photo must be an image
      await upload(c.h, pdf(), { kind: 'SALARY_SLIP', unknown: 'x' }).expect(400); // forbidNonWhitelisted
      await upload(c.h, pdf(), { kind: 'AADHAAR_MASKED' }).expect(400); // no attestation
      // full Aadhaar-like numbers (Verhoeff valid) in the PDF text layer, the filename and the label are refused
      const { verhoeffValid } = await import('../../src/modules/vault/vault.validators');
      let num = '';
      for (let d = 0; d < 10; d++) if (verhoeffValid(`23456789012${d}`)) num = `23456789012${d}`;
      await upload(c.h, Buffer.from(`%PDF-1.4 (${num})`), {
        kind: 'AADHAAR_MASKED',
        attestMasked: 'true',
      }).expect(400);
      await upload(c.h, pdf(), { kind: 'OTHER', label: `aadhaar ${num}` }).expect(400);
      await upload(c.h, pdf(), { kind: 'OTHER' }, `${num}.pdf`).expect(400);
      const inf = await upload(c.h, Buffer.from('%PDF-1.4 EICAR-STANDARD-ANTIVIRUS-TEST-FILE'), {
        kind: 'OTHER',
      });
      expect(inf.status).toBe(400);
      expect(JSON.stringify(inf.body)).toMatch(/security scan/);
      const ok = await upload(c.h, png(), { kind: 'AADHAAR_MASKED', attestMasked: 'true' }).expect(
        201,
      );
      expect(ok.body.data.warnings.join(' ')).toMatch(/masked Aadhaar/);
      expect(await prisma.customerVaultDocument.count()).toBe(1);
      expect(await prisma.auditLog.count({ where: { action: 'vault.infected' } })).toBe(1);
    });

    it('stores the blob reference and filename encrypted, exposes neither the key nor the hash, and audits', async () => {
      const c = await newCustomer();
      const res = await upload(
        c.h,
        pdf(),
        { kind: 'SALARY_SLIP', label: 'Sep slip' },
        'asha-kumar-slip.pdf',
      ).expect(201);
      const d = res.body.data.document;
      expect(d).toMatchObject({
        kind: 'SALARY_SLIP',
        label: 'Sep slip',
        mime: 'application/pdf',
        status: 'ACTIVE',
        extractable: true,
      });
      expect(d.filename).toBe('asha-kumar-slip.pdf');
      const body = JSON.stringify(res.body);
      expect(body).not.toContain('vault/');
      expect(body).not.toMatch(/sha256|storageRef/i);
      const row = await prisma.customerVaultDocument.findFirstOrThrow();
      expect(row.storageRefEncrypted).not.toContain('vault/');
      expect(app.get(CryptoService).decrypt(row.storageRefEncrypted)).toMatch(/^vault\//);
      expect(row.filenameEncrypted).not.toContain('asha');
      expect(await prisma.auditLog.count({ where: { action: 'vault.uploaded' } })).toBe(1);
      const list = await request(srv()).get('/api/v1/me/vault/documents').set(c.h).expect(200);
      expect(list.headers['cache-control']).toContain('no-store');
      expect(list.body.data).toHaveLength(1);
    });

    it('dedupes by sha256 per customer and allows re-upload after a soft delete', async () => {
      const c = await newCustomer();
      const other = await newCustomer();
      const buf = pdf('same-bytes');
      const first = await upload(c.h, buf).expect(201);
      expect(first.body.data.duplicate).toBe(false);
      const second = await upload(c.h, buf, { kind: 'ITR' }).expect(201);
      expect(second.body.data.duplicate).toBe(true);
      expect(second.body.data.document.id).toBe(first.body.data.document.id);
      expect(await prisma.customerVaultDocument.count()).toBe(1);
      // another customer may hold identical bytes
      expect((await upload(other.h, buf).expect(201)).body.data.duplicate).toBe(false);
      // concurrent identical uploads end up with one row
      const racers = await Promise.all([
        upload(other.h, pdf('race')),
        upload(other.h, pdf('race')),
      ]);
      expect(racers.every((r) => r.status === 201)).toBe(true);
      expect(await prisma.customerVaultDocument.count({ where: { sha256: { not: '' } } })).toBe(3);
      // soft delete frees the hash
      await request(srv())
        .delete(`/api/v1/me/vault/documents/${first.body.data.document.id}`)
        .set(c.h)
        .expect(200);
      const again = await upload(c.h, buf).expect(201);
      expect(again.body.data.duplicate).toBe(false);
      expect(again.body.data.document.id).not.toBe(first.body.data.document.id);
    });

    it("returns 404 for another customer's document on every route and never lists it", async () => {
      const a = await newCustomer();
      const b = await newCustomer();
      const id = (await upload(a.h, pdf()).expect(201)).body.data.document.id as string;
      const aApp = await makeApplication(a.customer.publicId);
      const bApp = await makeApplication(b.customer.publicId);
      await request(srv()).get(`/api/v1/me/vault/documents/${id}`).set(b.h).expect(404);
      await request(srv())
        .patch(`/api/v1/me/vault/documents/${id}`)
        .set(b.h)
        .send({ label: 'x' })
        .expect(404);
      await request(srv()).delete(`/api/v1/me/vault/documents/${id}`).set(b.h).expect(404);
      await request(srv())
        .get(`/api/v1/me/vault/documents/${id}/download-url`)
        .set(b.h)
        .expect(404);
      await request(srv()).post(`/api/v1/me/vault/documents/${id}/extract`).set(b.h).expect(404);
      await request(srv()).get(`/api/v1/me/vault/documents/${id}/extractions`).set(b.h).expect(404);
      // sharing someone else's document into my own application
      expect((await doShare(b.h, bApp.publicId, id)).status).toBe(404);
      // sharing my document into someone else's application
      expect((await doShare(b.h, aApp.publicId, id)).status).toBe(404);
      const list = await request(srv()).get('/api/v1/me/vault/documents').set(b.h).expect(200);
      expect(list.body.data).toHaveLength(0);
      await request(srv()).get('/api/v1/me/vault/documents/vdoc_doesnotexist').set(a.h).expect(404);
    });

    it('issues a signed download link, and soft-deleted, erased or quarantined documents are not downloadable', async () => {
      const c = await newCustomer();
      const buf = pdf('downloadme');
      const id = (await upload(c.h, buf).expect(201)).body.data.document.id as string;
      const url = await request(srv())
        .get(`/api/v1/me/vault/documents/${id}/download-url`)
        .set(c.h)
        .expect(200);
      const path = new URL(url.body.data.url as string).pathname;
      const file = await request(srv()).get(path).expect(200);
      expect(file.headers['content-disposition']).toContain('attachment');
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.from(file.body as Buffer).equals(buf)).toBe(true);
      expect(await prisma.auditLog.count({ where: { action: 'vault.download_url_issued' } })).toBe(
        1,
      );
      await request(srv()).get(`${path}x`).expect(404); // tampered token

      // erased (blob removed by the erasure job): not downloadable, not listed, not readable
      const erasedId = (await upload(c.h, pdf('erased')).expect(201)).body.data.document
        .id as string;
      await prisma.customerVaultDocument.updateMany({
        where: { publicId: erasedId },
        data: { erasedAt: new Date() },
      });
      await request(srv())
        .get(`/api/v1/me/vault/documents/${erasedId}/download-url`)
        .set(c.h)
        .expect(404);
      await request(srv()).get(`/api/v1/me/vault/documents/${erasedId}`).set(c.h).expect(404);
      const list = await request(srv()).get('/api/v1/me/vault/documents').set(c.h).expect(200);
      expect(list.body.data.map((d: { id: string }) => d.id)).toEqual([id]);

      // soft deleted
      await request(srv()).delete(`/api/v1/me/vault/documents/${id}`).set(c.h).expect(200);
      await request(srv())
        .get(`/api/v1/me/vault/documents/${id}/download-url`)
        .set(c.h)
        .expect(404);
      const row = await prisma.customerVaultDocument.findFirstOrThrow({ where: { publicId: id } });
      expect(row.deletedAt).not.toBeNull();
      expect(row.status).toBe('DELETED');

      // quarantined while the scanner was unavailable
      const qId = (await upload(c.h, pdf('quarantine')).expect(201)).body.data.document
        .id as string;
      await prisma.customerVaultDocument.updateMany({
        where: { publicId: qId },
        data: { status: 'PENDING_SCAN' },
      });
      await request(srv())
        .get(`/api/v1/me/vault/documents/${qId}/download-url`)
        .set(c.h)
        .expect(409);
    });

    it('tracks expiry: sweep marks documents EXPIRED, which cannot be shared; extending revives them', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      const soon = new Date(Date.now() + 10 * 86_400_000).toISOString();
      const res = await upload(c.h, pdf(), { kind: 'SALARY_SLIP', expiresAt: soon }).expect(201);
      expect(res.body.data.document.expiry).toBe('EXPIRING_SOON');
      const id = res.body.data.document.id as string;
      await prisma.customerVaultDocument.updateMany({
        where: { publicId: id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const view = await request(srv())
        .get(`/api/v1/me/vault/documents/${id}`)
        .set(c.h)
        .expect(200);
      expect(view.body.data.status).toBe('EXPIRED'); // effective status even before the sweep runs
      expect((await doShare(c.h, a.publicId, id)).status).toBe(409);
      const swept = await app.get(VaultService).maintain();
      expect(swept.expired).toBe(1);
      const back = await request(srv())
        .patch(`/api/v1/me/vault/documents/${id}`)
        .set(c.h)
        .send({ expiresAt: new Date(Date.now() + 200 * 86_400_000).toISOString() })
        .expect(200);
      expect(back.body.data.status).toBe('ACTIVE');
      expect(back.body.data.expiry).toBe('VALID');
      await request(srv())
        .patch(`/api/v1/me/vault/documents/${id}`)
        .set(c.h)
        .send({ expiresAt: 'tomorrow-ish' })
        .expect(400);
    });
  });

  describe('sharing into an application: consent, staff view, revoke', () => {
    it('requires explicit, versioned consent for every share and records a consent artefact', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      const id = (await upload(c.h, pdf()).expect(201)).body.data.document.id as string;
      const v = await shareConsentVersion(c.h, a.publicId);
      const no = await request(srv())
        .post(`/api/v1/me/applications/${a.publicId}/vault-shares`)
        .set(c.h)
        .send({ documentId: id, consent: false, consentVersion: v });
      expect(no.status).toBe(403);
      expect(JSON.stringify(no.body)).toContain('CONSENT_REQUIRED');
      await request(srv())
        .post(`/api/v1/me/applications/${a.publicId}/vault-shares`)
        .set(c.h)
        .send({ documentId: id, consentVersion: v })
        .expect(400);
      const stale = await request(srv())
        .post(`/api/v1/me/applications/${a.publicId}/vault-shares`)
        .set(c.h)
        .send({ documentId: id, consent: true, consentVersion: v + 3 });
      expect(stale.status).toBe(409);
      expect(await prisma.vaultDocumentShare.count()).toBe(0);
      expect(await prisma.applicationDocument.count({ where: { status: 'UPLOADED' } })).toBe(0);

      const ok = await shareOk(c.h, a.publicId, id);
      expect(ok.body.data).toMatchObject({ documentId: id, kind: 'SALARY_SLIP', status: 'SHARED' });
      const share = await prisma.vaultDocumentShare.findFirstOrThrow();
      const rec = await prisma.consentRecord.findUniqueOrThrow({
        where: { id: share.consentRecordId },
        include: { version: true },
      });
      expect(rec).toMatchObject({ granted: true, subjectType: 'USER' });
      expect(rec.version.purpose).toBe('VAULT_DOCUMENT_SHARE');
      const slot = await prisma.applicationDocument.findFirstOrThrow({
        where: { applicationId: a.id, docType: 'SALARY_SLIP' },
      });
      expect(slot).toMatchObject({ status: 'UPLOADED', mime: 'application/pdf' });
      expect(slot.filename).toBe('salary_slip-from-vault.pdf'); // not the customer's own filename
      expect(share.applicationDocumentId).toBe(slot.id);
      // the application has its own copy of the blob
      const storage = app.get<StoragePort>(STORAGE_PORT);
      expect((await storage.get(slot.storageKey!)).length).toBeGreaterThan(0);
      expect(slot.storageKey).not.toContain('vault/');
      // one live share per document + application
      expect((await doShare(c.h, a.publicId, id)).status).toBe(409);
      const audit = await prisma.auditLog.findMany({ where: { action: 'vault.shared' } });
      expect(audit).toHaveLength(1);
      expect(JSON.stringify(audit[0]!.metadata)).not.toContain('slip.pdf');
      // the document shows where it is used
      const doc = await request(srv()).get(`/api/v1/me/vault/documents/${id}`).set(c.h).expect(200);
      expect(doc.body.data.shares).toHaveLength(1);
      expect(doc.body.data.lastUsedAt).not.toBeNull();
    });

    it('lets support see shared documents (metadata only) and download through the audited document route', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      const buf = pdf('shared-content');
      const id = (
        await upload(
          c.h,
          buf,
          { kind: 'SALARY_SLIP', label: 'Private label' },
          'secret-name.pdf',
        ).expect(201)
      ).body.data.document.id as string;
      await shareOk(c.h, a.publicId, id);

      const support = await makeStaff(prisma, ['support_agent']);
      const sup = await login(app, support.email);
      const meta = await request(srv())
        .get(`/api/v1/admin/applications/${a.id}/vault-shares`)
        .set(auth(sup.accessToken))
        .expect(200);
      expect(meta.body.data).toHaveLength(1);
      expect(meta.body.data[0]).toMatchObject({
        kind: 'SALARY_SLIP',
        mime: 'application/pdf',
        revokedAt: null,
      });
      const flat = JSON.stringify(meta.body);
      expect(flat).not.toMatch(/secret-name|Private label|storage|vault\//);
      expect(await prisma.auditLog.count({ where: { action: 'vault.admin_shares_viewed' } })).toBe(
        1,
      );
      // support has vault:view_meta but not the document permission: no content access
      await request(srv())
        .get(
          `/api/v1/admin/applications/${a.id}/documents/${meta.body.data[0].applicationDocumentId}/download-url`,
        )
        .set(auth(sup.accessToken))
        .expect(403);
      // the shared doc is in the normal documents list
      const admin = await makeStaff(prisma, ['super_admin']);
      const adm = await login(app, admin.email);
      const one = await request(srv())
        .get(`/api/v1/admin/applications/${a.id}`)
        .set(auth(adm.accessToken))
        .expect(200);
      expect(
        one.body.data.documents.find((d: { docType: string }) => d.docType === 'SALARY_SLIP'),
      ).toMatchObject({ status: 'UPLOADED', mime: 'application/pdf' });
      const dl = await request(srv())
        .get(
          `/api/v1/admin/applications/${a.id}/documents/${meta.body.data[0].applicationDocumentId}/download-url`,
        )
        .set(auth(adm.accessToken))
        .expect(200);
      const file = await request(srv())
        .get(new URL(dl.body.data.url as string).pathname)
        .expect(200);
      expect(Buffer.from(file.body as Buffer).equals(buf)).toBe(true);
      expect(
        await prisma.auditLog.count({ where: { action: 'document.download_url_issued' } }),
      ).toBe(1);

      // a customer cannot use the admin routes, and a role without the permission is refused
      await request(srv())
        .get(`/api/v1/admin/applications/${a.id}/vault-shares`)
        .set(c.h)
        .expect(403);
      const sales = await makeStaff(prisma, ['sales_agent']);
      const sl = await login(app, sales.email);
      await request(srv())
        .get(`/api/v1/admin/applications/${a.id}/vault-shares`)
        .set(auth(sl.accessToken))
        .expect(403);
      await request(srv())
        .get('/api/v1/admin/vault/documents')
        .set(auth(sl.accessToken))
        .expect(403);
    });

    it('revokes a share: copy removed, slot reopened, withdrawal recorded, audited, and the document can be shared again', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      const id = (await upload(c.h, pdf()).expect(201)).body.data.document.id as string;
      const shared = await shareOk(c.h, a.publicId, id);
      const shareId = shared.body.data.id as string;
      const slot = await prisma.applicationDocument.findFirstOrThrow({
        where: { applicationId: a.id },
      });
      const copyKey = slot.storageKey!;
      const other = await newCustomer();
      await request(srv())
        .delete(`/api/v1/me/applications/${a.publicId}/vault-shares/${shareId}`)
        .set(other.h)
        .expect(404);

      await request(srv())
        .delete(`/api/v1/me/applications/${a.publicId}/vault-shares/${shareId}`)
        .set(c.h)
        .expect(200);
      const share = await prisma.vaultDocumentShare.findUniqueOrThrow({ where: { id: shareId } });
      expect(share.revokedAt).not.toBeNull();
      const after = await prisma.applicationDocument.findFirstOrThrow({
        where: { applicationId: a.id },
      });
      expect(after).toMatchObject({ status: 'REQUESTED', storageKey: null, filename: null });
      await expect(app.get<StoragePort>(STORAGE_PORT).get(copyKey)).rejects.toBeDefined();
      // consent trail: a grant then a withdrawal for the same version
      const recs = await prisma.consentRecord.findMany({
        where: {
          subjectId:
            c.customer.publicId === ''
              ? ''
              : (
                  await prisma.user.findFirstOrThrow({
                    where: { customer: { publicId: c.customer.publicId } },
                  })
                ).id,
          version: { purpose: 'VAULT_DOCUMENT_SHARE' },
        },
        orderBy: { createdAt: 'asc' },
      });
      expect(recs.map((r) => r.granted)).toEqual([true, false]);
      expect(await prisma.auditLog.count({ where: { action: 'vault.share_revoked' } })).toBe(1);
      await request(srv())
        .delete(`/api/v1/me/applications/${a.publicId}/vault-shares/${shareId}`)
        .set(c.h)
        .expect(409);
      // staff no longer get a document id for it
      const admin = await makeStaff(prisma, ['super_admin']);
      const adm = await login(app, admin.email);
      const meta = await request(srv())
        .get(`/api/v1/admin/applications/${a.id}/vault-shares`)
        .set(auth(adm.accessToken))
        .expect(200);
      expect(meta.body.data[0].applicationDocumentId).toBeNull();
      // re-share creates a second share row
      await shareOk(c.h, a.publicId, id);
      expect(await prisma.vaultDocumentShare.count()).toBe(2);
    });

    it('deleting a vault document withdraws its live shares; a slot already filled by a direct upload blocks a share', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId, ['SALARY_SLIP', 'PAN']);
      const slip = (await upload(c.h, pdf('s1')).expect(201)).body.data.document.id as string;
      await shareOk(c.h, a.publicId, slip);
      await request(srv()).delete(`/api/v1/me/vault/documents/${slip}`).set(c.h).expect(200);
      expect((await prisma.vaultDocumentShare.findFirstOrThrow()).revokedAt).not.toBeNull();
      expect(
        (await prisma.applicationDocument.findFirstOrThrow({ where: { docType: 'SALARY_SLIP' } }))
          .status,
      ).toBe('REQUESTED');

      await prisma.applicationDocument.updateMany({
        where: { applicationId: a.id, docType: 'PAN' },
        data: { status: 'VERIFIED', storageKey: 'apps/x' },
      });
      const pan = (await upload(c.h, png('pan'), { kind: 'PAN' }).expect(201)).body.data.document
        .id as string;
      expect((await doShare(c.h, a.publicId, pan)).status).toBe(409);
    });

    it('creates a slot for a kind the product did not list, and removes it again on revoke', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId, ['SALARY_SLIP']);
      const itr = (await upload(c.h, pdf('itr'), { kind: 'ITR' }).expect(201)).body.data.document
        .id as string;
      const s = await shareOk(c.h, a.publicId, itr);
      expect(
        await prisma.applicationDocument.count({ where: { applicationId: a.id, docType: 'ITR' } }),
      ).toBe(1);
      await request(srv())
        .delete(`/api/v1/me/applications/${a.publicId}/vault-shares/${s.body.data.id}`)
        .set(c.h)
        .expect(200);
      expect(
        await prisma.applicationDocument.count({ where: { applicationId: a.id, docType: 'ITR' } }),
      ).toBe(0);
    });

    it('refuses sharing into a closed application', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      await prisma.application.update({ where: { id: a.id }, data: { status: 'REJECTED' } });
      const id = (await upload(c.h, pdf()).expect(201)).body.data.document.id as string;
      expect((await doShare(c.h, a.publicId, id)).status).toBe(409);
    });
  });

  describe('extraction (simulated OCR): consent, confirm/edit, opt-in prefill', () => {
    it('needs consent, returns a simulated, masked suggestion, and never prefills before the customer confirms', async () => {
      const c = await newCustomer();
      const id = (
        await upload(c.h, pdf('ocr1'), { kind: 'PAN', label: 'my pan' }, 'pan.pdf').expect(201)
      ).body.data.document.id as string;
      const denied = await request(srv()).post(`/api/v1/me/vault/documents/${id}/extract`).set(c.h);
      expect(denied.status).toBe(403);
      expect(JSON.stringify(denied.body)).toContain('CONSENT_REQUIRED');
      const cons = await request(srv()).get('/api/v1/me/vault/consents').set(c.h).expect(200);
      const ex = cons.body.data.find(
        (x: { purpose: string }) => x.purpose === 'DOCUMENT_EXTRACTION',
      );
      expect(ex.granted).toBe(false);
      await request(srv())
        .post('/api/v1/me/vault/consents')
        .set(c.h)
        .send({ granted: true, version: ex.version + 2 })
        .expect(409);
      await request(srv())
        .post('/api/v1/me/vault/consents')
        .set(c.h)
        .send({ granted: true, version: ex.version })
        .expect(200);

      const res = await request(srv())
        .post(`/api/v1/me/vault/documents/${id}/extract`)
        .set(c.h)
        .expect(201);
      const e = res.body.data;
      expect(e).toMatchObject({
        status: 'COMPLETED',
        simulated: true,
        provider: 'simulator',
        reviewStatus: 'UNREVIEWED',
        kind: 'PAN',
      });
      const panField = e.fields.find((f: { name: string }) => f.name === 'panNumber');
      expect(panField.masked).toBe(true);
      expect(panField.value).toMatch(/^[A-Z]{3}xxxx\d{2}[A-Z]$/);
      expect(
        e.fields.every(
          (f: { confidenceBps: number }) => f.confidenceBps >= 0 && f.confidenceBps <= 10000,
        ),
      ).toBe(true);
      const row = await prisma.documentExtraction.findFirstOrThrow();
      expect(row.simulated).toBe(true);
      expect(row.fieldsEncrypted).not.toContain('panNumber');
      expect(app.get(CryptoService).decrypt(row.fieldsEncrypted!)).toContain('panNumber');
      // never auto-trusted
      const pre = await request(srv())
        .post(`/api/v1/me/vault/extractions/${e.id}/prefill`)
        .set(c.h);
      expect(pre.status).toBe(409);
      // other customers cannot touch it
      const other = await newCustomer();
      await request(srv())
        .post(`/api/v1/me/vault/extractions/${e.id}/review`)
        .set(other.h)
        .send({ action: 'CONFIRM' })
        .expect(404);
      await request(srv())
        .post(`/api/v1/me/vault/extractions/${e.id}/prefill`)
        .set(other.h)
        .expect(404);
    });

    it('confirm leads to a prefill patch; correct validates and records user-sourced values; reject wipes', async () => {
      const c = await newCustomer();
      const cv = (await request(srv()).get('/api/v1/me/vault/consents').set(c.h)).body.data[0]
        .version as number;
      await request(srv())
        .post('/api/v1/me/vault/consents')
        .set(c.h)
        .send({ granted: true, version: cv })
        .expect(200);
      const slip = (await upload(c.h, pdf('slip-ocr')).expect(201)).body.data.document.id as string;
      const e1 = (
        await request(srv()).post(`/api/v1/me/vault/documents/${slip}/extract`).set(c.h).expect(201)
      ).body.data;
      await request(srv())
        .post(`/api/v1/me/vault/extractions/${e1.id}/review`)
        .set(c.h)
        .send({ action: 'CORRECT', fields: { bogus: '1' } })
        .expect(400);
      await request(srv())
        .post(`/api/v1/me/vault/extractions/${e1.id}/review`)
        .set(c.h)
        .send({ action: 'CORRECT', fields: { netMonthlyMinor: '12.5' } })
        .expect(400);
      await request(srv())
        .post(`/api/v1/me/vault/extractions/${e1.id}/review`)
        .set(c.h)
        .send({ action: 'CORRECT' })
        .expect(400);
      const fixed = await request(srv())
        .post(`/api/v1/me/vault/extractions/${e1.id}/review`)
        .set(c.h)
        .send({
          action: 'CORRECT',
          fields: { netMonthlyMinor: '6000000', employerName: 'Acme Real Pvt Ltd' },
        })
        .expect(200);
      expect(fixed.body.data.reviewStatus).toBe('CORRECTED');
      const net = fixed.body.data.fields.find(
        (f: { name: string }) => f.name === 'netMonthlyMinor',
      );
      expect(net).toMatchObject({ value: '6000000', source: 'USER', confidenceBps: 10000 });
      await request(srv())
        .post(`/api/v1/me/vault/extractions/${e1.id}/review`)
        .set(c.h)
        .send({ action: 'CONFIRM' })
        .expect(409);
      const pre = await request(srv())
        .post(`/api/v1/me/vault/extractions/${e1.id}/prefill`)
        .set(c.h)
        .expect(200);
      expect(pre.body.data).toMatchObject({
        target: 'ELIGIBILITY_PROFILE',
        applied: false,
        simulated: true,
        patch: { employerName: 'Acme Real Pvt Ltd', netMonthlyIncomeMinor: 6000000 },
      });
      const audits = await prisma.auditLog.findMany({
        where: {
          action: { in: ['vault.extracted', 'vault.extraction_reviewed', 'vault.prefill_issued'] },
        },
      });
      expect(audits).toHaveLength(3);
      expect(JSON.stringify(audits)).not.toContain('Acme Real');

      const pdf2 = (await upload(c.h, pdf('addr'), { kind: 'ADDRESS_PROOF' }).expect(201)).body.data
        .document.id as string;
      const e2 = (
        await request(srv()).post(`/api/v1/me/vault/documents/${pdf2}/extract`).set(c.h).expect(201)
      ).body.data;
      const conf = await request(srv())
        .post(`/api/v1/me/vault/extractions/${e2.id}/review`)
        .set(c.h)
        .send({ action: 'CONFIRM' })
        .expect(200);
      expect(conf.body.data.reviewStatus).toBe('CONFIRMED');
      const p2 = await request(srv())
        .post(`/api/v1/me/vault/extractions/${e2.id}/prefill`)
        .set(c.h)
        .expect(200);
      expect(p2.body.data.patch.pincode).toMatch(/^\d{6}$/);

      const photo = (await upload(c.h, png('photo'), { kind: 'PHOTO' }).expect(201)).body.data
        .document.id as string;
      await request(srv()).post(`/api/v1/me/vault/documents/${photo}/extract`).set(c.h).expect(400); // not extractable

      const bank = (await upload(c.h, pdf('bank'), { kind: 'BANK_STATEMENT' }).expect(201)).body
        .data.document.id as string;
      const e3 = (
        await request(srv()).post(`/api/v1/me/vault/documents/${bank}/extract`).set(c.h).expect(201)
      ).body.data;
      await request(srv())
        .post(`/api/v1/me/vault/extractions/${e3.id}/review`)
        .set(c.h)
        .send({ action: 'REJECT' })
        .expect(200);
      const rejected = await prisma.documentExtraction.findUniqueOrThrow({ where: { id: e3.id } });
      expect(rejected).toMatchObject({ reviewStatus: 'REJECTED', fieldsEncrypted: null });
      await request(srv())
        .post(`/api/v1/me/vault/extractions/${e3.id}/prefill`)
        .set(c.h)
        .expect(409);
      const history = await request(srv())
        .get(`/api/v1/me/vault/documents/${slip}/extractions`)
        .set(c.h)
        .expect(200);
      expect(history.body.data).toHaveLength(1);
    });
  });

  describe('admin vault metadata', () => {
    it('lists metadata only, with filters, pagination and an audit entry', async () => {
      const c = await newCustomer();
      await upload(
        c.h,
        pdf('a1'),
        { kind: 'SALARY_SLIP', label: 'secret label' },
        'secret.pdf',
      ).expect(201);
      await upload(c.h, pdf('a2'), { kind: 'ITR' }).expect(201);
      const comp = await makeStaff(prisma, ['compliance_officer']);
      const s = await login(app, comp.email);
      const all = await request(srv())
        .get('/api/v1/admin/vault/documents?pageSize=1')
        .set(auth(s.accessToken))
        .expect(200);
      expect(all.body.meta).toMatchObject({ page: 1, pageSize: 1, total: 2 });
      expect(all.body.data).toHaveLength(1);
      const itr = await request(srv())
        .get('/api/v1/admin/vault/documents?kind=ITR')
        .set(auth(s.accessToken))
        .expect(200);
      expect(itr.body.data).toHaveLength(1);
      expect(itr.body.data[0]).toMatchObject({
        kind: 'ITR',
        status: 'ACTIVE',
        liveShares: 0,
        erased: false,
        customerId: c.customer.publicId,
      });
      const both = await request(srv())
        .get('/api/v1/admin/vault/documents')
        .set(auth(s.accessToken))
        .expect(200);
      expect(JSON.stringify(both.body)).not.toMatch(/secret|filename|storage|sha256|vault\//);
      await request(srv())
        .get('/api/v1/admin/vault/documents?status=BOGUS')
        .set(auth(s.accessToken))
        .expect(400);
      expect(await prisma.auditLog.count({ where: { action: 'vault.admin_viewed' } })).toBe(3);
    });
  });

  describe('co-applicant', () => {
    const body = {
      relation: 'SPOUSE',
      fullName: 'Meera Sharma',
      phone: '9811100001',
      email: 'meera@example.test',
      pan: 'abcde1234f',
      incomeBand: '50K_1L',
    };
    const base = (appId: string) => `/api/v1/me/applications/${appId}/co-applicants`;

    it('adds with encrypted PII and blind indexes, masks every view, and enforces ownership and uniqueness', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      const res = await request(srv()).post(base(a.publicId)).set(c.h).send(body).expect(201);
      const d = res.body.data;
      expect(d).toMatchObject({
        relation: 'SPOUSE',
        status: 'INVITED',
        phoneMasked: '******0001',
        panMasked: 'ABCxxxx34F',
        consented: false,
        inviteDelivery: 'MANUAL',
      });
      expect(d.name).toBe('M**** S*****');
      expect(d.inviteUrl).toMatch(/\/co-applicant\/respond#t=[\w-]{20,}/);
      const flat = JSON.stringify(res.body.data);
      expect(flat).not.toContain('9811100001');
      expect(flat).not.toContain('ABCDE1234F');
      expect(flat).not.toContain('meera@');
      const row = await prisma.coApplicant.findFirstOrThrow();
      const crypto = app.get(CryptoService);
      expect(row.fullNameEncrypted).not.toContain('Meera');
      expect(crypto.decrypt(row.fullNameEncrypted)).toBe('Meera Sharma');
      expect(crypto.decrypt(row.phoneEncrypted)).toBe('9811100001');
      expect(crypto.decrypt(row.panEncrypted!)).toBe('ABCDE1234F');
      expect(row.phoneLast4).toBe('0001');
      expect(row.phoneHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.panHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.inviteTokenHash).toMatch(/^[0-9a-f]{64}$/);
      const token = (d.inviteUrl as string).split('#t=')[1]!;
      expect(JSON.stringify(row)).not.toContain(token); // only the hash is stored

      await request(srv()).post(base(a.publicId)).set(c.h).send(body).expect(409);
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ ...body, phone: '9811100002', pan: 'BAD' })
        .expect(400);
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ ...body, phone: '9811100002', relation: 'NEIGHBOUR' })
        .expect(400);
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ ...body, phone: '9811100002', extra: 1 })
        .expect(400);
      const own = await prisma.customer.findFirstOrThrow({
        where: { publicId: c.customer.publicId },
      });
      void own;

      const other = await newCustomer();
      await request(srv()).get(base(a.publicId)).set(other.h).expect(404);
      await request(srv())
        .post(base(a.publicId))
        .set(other.h)
        .send({ ...body, phone: '9811100003' })
        .expect(404);
      await request(srv())
        .patch(`${base(a.publicId)}/${d.id}`)
        .set(other.h)
        .send({ relation: 'PARENT' })
        .expect(404);
      await request(srv())
        .delete(`${base(a.publicId)}/${d.id}`)
        .set(other.h)
        .expect(404);
      const list = await request(srv()).get(base(a.publicId)).set(c.h).expect(200);
      expect(list.body.data).toHaveLength(1);
      expect(JSON.stringify(list.body)).not.toContain('inviteUrl');
    });

    it('limits co-applicants per application and refuses the applicant as their own co-applicant', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      for (let i = 0; i < 3; i++)
        await request(srv())
          .post(base(a.publicId))
          .set(c.h)
          .send({ ...body, phone: `98111000${10 + i}`, pan: undefined })
          .expect(201);
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ ...body, phone: '9811100099' })
        .expect(409);
    });

    it('needs the co-applicant’s own consent before their income feeds eligibility (single-use invite)', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      const created = (await request(srv()).post(base(a.publicId)).set(c.h).send(body).expect(201))
        .body.data;
      const token = (created.inviteUrl as string).split('#t=')[1]!;
      const hint0 = await request(srv())
        .get(`${base(a.publicId)}/income-hint`)
        .set(c.h)
        .expect(200);
      expect(hint0.body.data.coApplicantMonthlyIncomeMinor).toBeNull();

      await request(srv())
        .post('/api/v1/co-applicant-invites/lookup')
        .send({ token: 'x'.repeat(30) })
        .expect(404);
      const look = await request(srv())
        .post('/api/v1/co-applicant-invites/lookup')
        .send({ token })
        .expect(200);
      expect(look.body.data).toMatchObject({
        relation: 'SPOUSE',
        consent: { purpose: 'CO_APPLICANT_CONSENT' },
      });
      expect(JSON.stringify(look.body)).not.toMatch(/Meera|9811|ABCDE/);
      const version = look.body.data.consent.version as number;
      await request(srv())
        .post('/api/v1/co-applicant-invites/respond')
        .send({ token, granted: true, version: version + 1 })
        .expect(409);
      await request(srv())
        .post('/api/v1/co-applicant-invites/respond')
        .send({ token, granted: true })
        .expect(400);
      await request(srv())
        .post('/api/v1/co-applicant-invites/respond')
        .send({ token, granted: true, version })
        .expect(200);
      await request(srv())
        .post('/api/v1/co-applicant-invites/respond')
        .send({ token, granted: true, version })
        .expect(404); // single use
      const row = await prisma.coApplicant.findFirstOrThrow();
      expect(row).toMatchObject({ status: 'CONSENTED', inviteTokenHash: null });
      expect(row.consentRecordId).not.toBeNull();

      // lower bound of the 50K-1L band, in paise
      const hint = await request(srv())
        .get(`${base(a.publicId)}/income-hint`)
        .set(c.h)
        .expect(200);
      expect(hint.body.data.coApplicantMonthlyIncomeMinor).toBe(5_000_000);
      const { CoApplicantService } =
        await import('../../src/modules/co-applicant/co-applicant.service');
      expect(await app.get(CoApplicantService).incomeForApplication(a.id)).toBe(5_000_000);

      // removal withdraws consent and stops the income counting
      await request(srv())
        .delete(`${base(a.publicId)}/${created.id}`)
        .set(c.h)
        .expect(200);
      expect(
        (
          await request(srv())
            .get(`${base(a.publicId)}/income-hint`)
            .set(c.h)
        ).body.data.coApplicantMonthlyIncomeMinor,
      ).toBeNull();
      const recs = await prisma.consentRecord.findMany({
        where: { subjectType: 'CO_APPLICANT' },
        orderBy: { createdAt: 'asc' },
      });
      expect(recs.map((r) => r.granted)).toEqual([true, false]);
      expect((await request(srv()).get(base(a.publicId)).set(c.h)).body.data).toHaveLength(0);
      // the same person can be invited again after removal
      await request(srv()).post(base(a.publicId)).set(c.h).send(body).expect(201);
      expect(await prisma.coApplicant.count()).toBe(1);
      expect(
        await prisma.auditLog.count({ where: { action: { startsWith: 'coapplicant.' } } }),
      ).toBeGreaterThanOrEqual(4);
    });

    it('supports a decline, edits and re-invite; expired invites stop working', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      const created = (await request(srv()).post(base(a.publicId)).set(c.h).send(body).expect(201))
        .body.data;
      const token = (created.inviteUrl as string).split('#t=')[1]!;
      const v = (
        await request(srv()).post('/api/v1/co-applicant-invites/lookup').send({ token }).expect(200)
      ).body.data.consent.version as number;
      await request(srv())
        .post('/api/v1/co-applicant-invites/respond')
        .send({ token, granted: false, version: v })
        .expect(200);
      expect((await prisma.coApplicant.findFirstOrThrow()).status).toBe('DECLINED');
      const upd = await request(srv())
        .patch(`${base(a.publicId)}/${created.id}`)
        .set(c.h)
        .send({ incomeBand: 'GT_2L', fullName: 'Meera S Sharma', email: null, pan: null })
        .expect(200);
      expect(upd.body.data).toMatchObject({
        incomeBand: 'GT_2L',
        hasEmail: false,
        panMasked: null,
      });
      const re = await request(srv())
        .post(`${base(a.publicId)}/${created.id}/reinvite`)
        .set(c.h)
        .expect(200);
      expect(re.body.data.status).toBe('INVITED');
      const t2 = (re.body.data.inviteUrl as string).split('#t=')[1]!;
      expect(t2).not.toBe(token);
      await prisma.coApplicant.updateMany({
        data: { inviteExpiresAt: new Date(Date.now() - 1000) },
      });
      await request(srv())
        .post('/api/v1/co-applicant-invites/lookup')
        .send({ token: t2 })
        .expect(404);
      await request(srv())
        .post('/api/v1/co-applicant-invites/respond')
        .send({ token: t2, granted: true, version: v })
        .expect(404);
    });
  });

  describe('employer verification', () => {
    const base = (appId: string) => `/api/v1/me/applications/${appId}/employer-verification`;

    it('lets a customer submit, staff decide with evidence, and shows the outcome to the customer; audited', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ employerName: 'Acme Pvt Ltd', method: 'MANUAL_CALL' })
        .expect(400); // staff-only method
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ employerName: 'Acme Pvt Ltd', method: 'HR_EMAIL' })
        .expect(400); // needs email
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ employerName: 'Acme Pvt Ltd', method: 'PAYSLIP', hrEmail: 'hr@acme.test' })
        .expect(400);
      const sub = await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ employerName: 'Acme Pvt Ltd', method: 'HR_EMAIL', hrEmail: 'hr.person@acme.test' })
        .expect(201);
      expect(sub.body.data).toMatchObject({
        status: 'PENDING',
        method: 'HR_EMAIL',
        employerName: 'Acme Pvt Ltd',
        message: null,
      });
      const row = await prisma.employerVerification.findFirstOrThrow();
      expect(row.contactEncrypted).not.toContain('acme');
      expect(row.contactHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.employerNameNorm).toBe('acme pvt ltd');
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ employerName: 'Acme 2', method: 'PAYSLIP' })
        .expect(409); // one open at a time

      const other = await newCustomer();
      await request(srv()).get(base(a.publicId)).set(other.h).expect(404);
      await request(srv())
        .post(base(a.publicId))
        .set(other.h)
        .send({ employerName: 'X Corp', method: 'PAYSLIP' })
        .expect(404);

      // staff
      const sales = await makeStaff(prisma, ['sales_agent']);
      const sl = await login(app, sales.email);
      await request(srv())
        .get('/api/v1/admin/employer-verifications')
        .set(auth(sl.accessToken))
        .expect(403);
      await request(srv()).get('/api/v1/admin/employer-verifications').set(c.h).expect(403);
      const staff = await makeStaff(prisma, ['support_agent']);
      const s = await login(app, staff.email);
      const q = await request(srv())
        .get('/api/v1/admin/employer-verifications')
        .set(auth(s.accessToken))
        .expect(200);
      expect(q.body.meta.total).toBe(1);
      expect(q.body.data[0]).toMatchObject({
        employerName: 'Acme Pvt Ltd',
        status: 'PENDING',
        contactMasked: 'h***@acme.test',
        applicationReference: a.reference,
      });
      expect(JSON.stringify(q.body)).not.toContain('hr.person');
      const id = q.body.data[0].id as string;
      const decide = (b: object) =>
        request(srv())
          .post(`/api/v1/admin/employer-verifications/${id}/decision`)
          .set(auth(s.accessToken))
          .send(b);
      await decide({ status: 'VERIFIED' }).expect(400); // evidence required
      await decide({ status: 'VERIFIED', evidenceRef: 'call me on 98111 00001' }).expect(400); // opaque ids only
      await decide({
        status: 'VERIFIED',
        evidenceRef: '123e4567-e89b-42d3-a456-426614174000',
      }).expect(400); // id-shaped but not this application's
      await decide({ status: 'FAILED' }).expect(400); // note required
      await decide({ status: 'BOGUS' }).expect(400);
      await decide({ status: 'IN_PROGRESS' }).expect(200);
      const slot = await prisma.applicationDocument.findFirstOrThrow({
        where: { applicationId: a.id },
      });
      const done = await decide({
        status: 'VERIFIED',
        method: 'MANUAL_CALL',
        evidenceRef: slot.id,
        note: 'Confirmed with HR',
      }).expect(200);
      expect(done.body.data).toMatchObject({
        status: 'VERIFIED',
        method: 'MANUAL_CALL',
        verifiedBy: staff.id,
      });
      await decide({ status: 'FAILED', note: 'changed my mind' }).expect(409); // terminal
      expect(
        (await request(srv()).get('/api/v1/admin/employer-verifications').set(auth(s.accessToken)))
          .body.meta.total,
      ).toBe(0); // queue shows open items
      expect(
        (
          await request(srv())
            .get('/api/v1/admin/employer-verifications?status=VERIFIED')
            .set(auth(s.accessToken))
        ).body.meta.total,
      ).toBe(1);

      const mine = await request(srv()).get(base(a.publicId)).set(c.h).expect(200);
      expect(mine.body.data[0]).toMatchObject({ status: 'VERIFIED', message: 'Confirmed with HR' });
      expect(JSON.stringify(mine.body)).not.toMatch(/evidence|verifiedBy|contact/i);
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ employerName: 'Acme again', method: 'PAYSLIP' })
        .expect(409); // already verified
      const actions = (
        await prisma.auditLog.findMany({
          where: { action: { startsWith: 'employer.' } },
          orderBy: { id: 'asc' },
        })
      ).map((x) => x.action);
      expect(actions).toEqual([
        'employer.verification_requested',
        'employer.verification_in_progress',
        'employer.verification_verified',
      ]);
    });

    it('records a failure with a customer-visible reason and lets the customer try again', async () => {
      const c = await newCustomer();
      const a = await makeApplication(c.customer.publicId);
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ employerName: 'Globex', method: 'PAYSLIP' })
        .expect(201);
      const staff = await makeStaff(prisma, ['support_manager']);
      const s = await login(app, staff.email);
      const id = (await prisma.employerVerification.findFirstOrThrow()).id;
      await request(srv())
        .post(`/api/v1/admin/employer-verifications/${id}/decision`)
        .set(auth(s.accessToken))
        .send({ status: 'FAILED', note: 'Employer name does not match the payslip' })
        .expect(200);
      const mine = await request(srv()).get(base(a.publicId)).set(c.h).expect(200);
      expect(mine.body.data[0]).toMatchObject({
        status: 'FAILED',
        message: 'Employer name does not match the payslip',
      });
      await request(srv())
        .post(base(a.publicId))
        .set(c.h)
        .send({ employerName: 'Globex Corporation', method: 'PAYSLIP' })
        .expect(201);
      expect((await request(srv()).get(base(a.publicId)).set(c.h)).body.data).toHaveLength(2);
    });
  });
});
