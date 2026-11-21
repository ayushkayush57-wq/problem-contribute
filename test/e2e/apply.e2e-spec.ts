import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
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
} from './helpers';

describe('apply / quote gate (e2e, real Postgres)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const srv = () => app.getHttpServer();
  const DEV = 'dev1234567890abcdef12';

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  async function staff(role: string) {
    const u = await makeStaff(prisma, [role]);
    const s = await login(app, u.email);
    return { id: u.id, token: s.accessToken };
  }

  async function product(over: Record<string, unknown> = {}) {
    const owner = await makeStaff(prisma, ['super_admin']);
    const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
    const partner = await makePartner(prisma, 'LENDER');
    const n = Math.random().toString(36).slice(2, 8);
    return prisma.product.create({
      data: {
        publicId: `prd_${n}`,
        slug: `apply-test-${n}`,
        categoryId: cat.id,
        partnerId: partner.id,
        name: `Apply test ${n}`,
        status: 'PUBLISHED',
        enabled: true,
        partnerApplyUrl: 'https://lender.example/apply?src=fin',
        createdBy: owner.id,
        updatedBy: owner.id,
        ...over,
      },
    });
  }

  const intent = (slug: string, extra: object = {}) =>
    request(srv())
      .post('/api/v1/apply/intent')
      .send({ productSlug: slug, deviceId: DEV, ...extra });
  const gate = { gate: { name: 'Asha Verma', email: 'asha@example.com' }, consentVersion: 1 };

  it('a guest is asked once per device, is redirected with a click id, and lands on the desk with identity and consent', async () => {
    const p = await product();
    const cfg = await request(srv())
      .get(`/api/v1/apply/config?product=${p.slug}&deviceId=${DEV}`)
      .expect(200);
    expect(cfg.body.data).toMatchObject({
      available: true,
      needsGate: true,
      buttonLabel: 'Continue to the lender',
    });

    await intent(p.slug).expect(409); // no name and email yet
    const r = await intent(p.slug, gate)
      .set('User-Agent', 'Mozilla/5.0 (iPhone) Mobile')
      .expect(201);
    expect(r.body.data.url).toMatch(/^\/api\/v1\/go\/[\w-]{40,}$/);

    // device is read from the request that actually clicked, not the one that registered the intent
    const go = await request(srv())
      .get(r.body.data.url)
      .set('User-Agent', 'Mozilla/5.0 (iPhone) Mobile')
      .expect(302);
    expect(go.headers.location).toMatch(
      /^https:\/\/lender\.example\/apply\?src=fin&fin_click=apc_/,
    );
    expect(decodeURIComponent(String(go.headers.location))).not.toMatch(/asha|verma/i); // no identity in a URL

    const cfg2 = await request(srv())
      .get(`/api/v1/apply/config?product=${p.slug}&deviceId=${DEV}`)
      .expect(200);
    expect(cfg2.body.data.needsGate).toBe(false);
    await intent(p.slug).expect(201); // known device, nothing asked

    const a = await staff('super_admin');
    const desk = await request(srv())
      .get('/api/v1/admin/apply-clicks')
      .set(auth(a.token))
      .expect(200);
    expect(desk.body.data).toHaveLength(1);
    expect(desk.body.data[0]).toMatchObject({
      applicantKind: 'form',
      applicant: { name: 'Asha Verma', email: 'asha@example.com' },
      consent: { version: 1 },
      device: 'MOBILE',
      outcome: 'REDIRECTED',
    });
    expect(desk.body.data[0].consent.text).toContain(
      'use your name and email to progress this enquiry',
    );
  });

  it('a signed-in customer is never asked and lands on the desk as an account', async () => {
    const p = await product();
    const c = await customerLogin(app, newPhone());
    const r = await request(srv())
      .post('/api/v1/me/apply/intent')
      .set(auth(c.token))
      .send({ productSlug: p.slug })
      .expect(201);
    // a plain navigation carries no Authorization header: identity must come from the server-side row
    await request(srv()).get(r.body.data.url).expect(302);
    const a = await staff('super_admin');
    const desk = await request(srv())
      .get('/api/v1/admin/apply-clicks')
      .set(auth(a.token))
      .expect(200);
    expect(desk.body.data[0]).toMatchObject({
      applicantKind: 'account',
      applicant: { name: 'Test Customer' },
    });
    expect(desk.body.data[0].consent).toBeNull();
  });

  it('refuses stale consent wording, samples, and products with no hand-off', async () => {
    const p = await product();
    await intent(p.slug, { ...gate, consentVersion: 99 }).expect(409);
    const sample = await product({ isSample: true });
    await intent(sample.slug, gate).expect(404);
    const none = await product({ partnerApplyUrl: null });
    await intent(none.slug, gate).expect(409);
    const cfg = await request(srv())
      .get(`/api/v1/apply/config?product=${none.slug}&deviceId=${DEV}`)
      .expect(200);
    expect(cfg.body.data.available).toBe(false);
  });

  it('an unknown or garbage token still redirects (to the site) and never errors', async () => {
    const r = await request(srv())
      .get('/api/v1/go/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')
      .expect(302);
    expect(r.headers.location).toBeTruthy();
    await request(srv()).get('/api/v1/go/not-a-token').expect(302);
  });

  it('the no-saving path still redirects and is logged as direct', async () => {
    const p = await product();
    const r = await request(srv()).get(`/api/v1/go/direct/${p.slug}`).expect(302);
    expect(r.headers.location).toContain('fin_click=apc_');
    const row = await prisma.applyClick.findFirst({ where: { productId: p.id } });
    expect(row).toMatchObject({ outcome: 'DIRECT', identityId: null });
  });

  it('withdrawal erases name and email, keeps the consent record, and the device is asked again', async () => {
    const p = await product();
    await intent(p.slug, gate).expect(201);
    await request(srv())
      .post('/api/v1/apply/withdraw')
      .send({ email: 'ASHA@example.com' })
      .expect(200);
    const rec = await prisma.applyIdentity.findFirstOrThrow({ where: { deviceId: DEV } });
    expect(rec).toMatchObject({ nameEncrypted: null, emailEncrypted: null, emailHash: null });
    expect(rec.withdrawnAt).not.toBeNull();
    expect(rec.consentText).toContain('withdraw this at any time'); // proof kept
    expect(await prisma.applyIntent.count()).toBe(0); // pending tokens deleted
    await intent(p.slug).expect(409); // gate required again
    // unknown address: same uniform answer
    await request(srv())
      .post('/api/v1/apply/withdraw')
      .send({ email: 'nobody@example.com' })
      .expect(200);
  });

  it('masks applicant details without apply:reveal, and refuses the CSV', async () => {
    const p = await product();
    const r = await intent(p.slug, gate).expect(201);
    await request(srv()).get(r.body.data.url).expect(302);
    const lm = await staff('lead_manager');
    const desk = await request(srv())
      .get('/api/v1/admin/apply-clicks')
      .set(auth(lm.token))
      .expect(200);
    expect(desk.body.data[0].applicant).toMatchObject({
      name: 'A. V***',
      email: 'a***@example.com',
    });
    await request(srv())
      .get('/api/v1/admin/apply-clicks/export.csv')
      .set(auth(lm.token))
      .expect(403);
    const a = await staff('super_admin');
    const csv = await request(srv())
      .get('/api/v1/admin/apply-clicks/export.csv')
      .set(auth(a.token))
      .expect(200);
    expect(csv.text).toContain('asha@example.com');
    const none = await staff('read_only_auditor');
    await request(srv()).get('/api/v1/admin/apply-clicks').set(auth(none.token)).expect(403);
  });
});
