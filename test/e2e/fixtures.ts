import { INestApplication } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import request from 'supertest';
import { CryptoService } from '../../src/common/crypto/crypto.service';
import { PiiService } from '../../src/common/crypto/pii.service';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { JobsService } from '../../src/infrastructure/jobs/jobs.service';
import { ClickBuffer } from '../../src/modules/tracking/click-buffer.service';
import {
  auth,
  consentsAll,
  login,
  makeStaff,
  newPhone,
  PASSWORD,
  seedConsent,
  setSetting,
  signWebhook,
} from './helpers';

export const PARTNER_SECRET = 'whsec_' + 'm'.repeat(32);
let n = 0;
const rid = () =>
  `${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Reusable world builder for money-path tests. Everything goes through real services, with direct DB writes only for setup state. */
export class Fixtures {
  constructor(
    readonly app: INestApplication,
    readonly prisma: PrismaService,
  ) {}

  get srv() {
    return this.app.getHttpServer();
  }
  api = (
    m: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token?: string,
    body?: object,
  ) => {
    let r = request(this.srv)[m](`/api/v1${path}`);
    if (token) r = r.set(auth(token));
    return body ? r.send(body) : r;
  };
  drain = async () => {
    await this.app.get(ClickBuffer).flush();
    const jobs = this.app.get(JobsService);
    for (let i = 0; i < 10; i++) if ((await jobs.runDue(50)) === 0) break;
  };
  async staff(roles: string[]) {
    const u = await makeStaff(this.prisma, roles);
    const s = await login(this.app, u.email);
    return { id: u.id, token: s.accessToken };
  }

  async world(opts: { holdDays?: number } = {}) {
    const { prisma, app } = this;
    await seedConsent(app);
    await setSetting(prisma, 'compliance.regulated_lending_referrals_enabled', true);
    await setSetting(prisma, 'commissions.hold_days', opts.holdDays ?? 0);
    await setSetting(prisma, 'payouts.min_threshold_minor', 1000);
    const cat = await prisma.productCategory.upsert({
      where: { key: 'personal_loan' },
      update: {},
      create: { key: 'personal_loan', name: 'PL', vertical: 'LOAN' },
    });
    const partner = await prisma.partner.create({
      data: {
        publicId: `prt_${rid()}`,
        legalName: 'Bank',
        displayName: 'Bank',
        type: 'LENDER',
        status: 'APPROVED',
        coverage: ['IN'],
      },
    });
    await prisma.partnerContract.create({
      data: {
        partnerId: partner.id,
        reference: 'C',
        effectiveFrom: new Date(Date.now() - 86_400_000),
      },
    });
    await prisma.partnerIntegration.create({
      data: {
        partnerId: partner.id,
        kind: 'LEAD_SUBMISSION',
        adapter: 'simulator',
        mode: 'SIMULATOR',
        enabled: true,
        config: {},
        webhookSecretEncrypted: app.get(CryptoService).encrypt(PARTNER_SECRET),
      },
    });
    const admin = await makeStaff(prisma, ['super_admin']);
    const product = await prisma.product.create({
      data: {
        publicId: `prd_${rid()}`,
        slug: `pl-${rid()}`,
        name: 'PL',
        categoryId: cat.id,
        partnerId: partner.id,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        dataSource: 'x',
        lastVerifiedAt: new Date(),
        disclaimers: ['d'],
        createdBy: admin.id,
        updatedBy: admin.id,
        loan: { create: { loanType: 'PERSONAL' } },
      },
    });
    await prisma.partnerProduct.create({
      data: { partnerId: partner.id, productId: product.id, approved: true },
    });
    return { cat, partner, product, admin };
  }

  async publisher(type: 'AFFILIATE' | 'INFLUENCER' = 'AFFILIATE') {
    const { prisma, app } = this;
    const email = `pub${rid()}@example.test`;
    const user = await prisma.user.create({
      data: { type, email, fullName: 'Pub', passwordHash: await hash(PASSWORD) },
    });
    const p = await prisma.publisher.create({
      data: {
        publicId: `aff_${rid()}`,
        userId: user.id,
        type,
        status: 'ACTIVE',
        displayName: 'Pub',
        phoneHash: app.get(PiiService).phone(newPhone()).hash,
        termsVersion: '2026-01',
        termsAcceptedAt: new Date(),
      },
    });
    const l = await request(this.srv)
      .post('/api/v1/portal/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return { p, token: l.body.data.accessToken as string, email };
  }

  async campaign(w: Awaited<ReturnType<Fixtures['world']>>, extra: Record<string, unknown> = {}) {
    return this.prisma.campaign.create({
      data: {
        publicId: `cmp_${rid()}`,
        code: `C${rid().toUpperCase().slice(0, 12)}`,
        name: 'Camp',
        ownerId: w.admin.id,
        status: 'ACTIVE',
        startsAt: new Date(Date.now() - 3_600_000),
        endsAt: new Date(Date.now() + 30 * 86_400_000),
        qualifyingEvent: 'PARTNER_CONFIRMED',
        complianceNotes: 'ok',
        products: { create: [{ productId: w.product.id }] },
        landingPages: { create: [{ path: '/personal-loan', label: 'PL page' }] },
        ...extra,
      },
      include: { landingPages: true },
    });
  }

  async join(c: { id: string }, pub: { p: { id: string } }, terms: object = {}) {
    return this.prisma.campaignParticipant.create({
      data: { campaignId: c.id, publisherId: pub.p.id, status: 'APPROVED', terms },
    });
  }

  /** Publisher -> click -> lead (attributed). Returns the lead public ref. */
  async attributedLead(
    w: Awaited<ReturnType<Fixtures['world']>>,
    c: Awaited<ReturnType<Fixtures['campaign']>>,
    pub: Awaited<ReturnType<Fixtures['publisher']>>,
  ) {
    const link = await this.api('post', '/portal/links', pub.token, {
      campaignId: c.id,
      landingPageId: c.landingPages[0]!.id,
    }).expect(201);
    const r = await request(this.srv)
      .get(`/r/${link.body.data.code}`)
      .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120')
      .redirects(0);
    const clickId = new URL(r.headers.location as string).searchParams.get('fin_ref')!;
    await this.app.get(ClickBuffer).flush();
    const lead = await request(this.srv)
      .post('/api/v1/leads')
      .send({
        productSlug: w.product.slug,
        name: 'Test Lead',
        phone: newPhone(),
        city: 'Pune',
        clickId,
        consents: consentsAll(),
      })
      .expect(202);
    await this.drain();
    return lead.body.data.reference as string;
  }

  partnerEvent(partnerPublicId: string, body: object, secret = PARTNER_SECRET) {
    const { raw, header } = signWebhook(secret, body);
    return request(this.srv)
      .post(`/api/v1/webhooks/partners/${partnerPublicId}/events`)
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(raw);
  }

  async toPartnerPhase(leadRef: string, w: { partner: { id: string } }) {
    const lead = await this.prisma.lead.update({
      where: { publicId: leadRef },
      data: { status: 'PARTNER_ACCEPTED' },
    });
    await this.prisma.partnerSubmission.create({
      data: {
        leadId: lead.id,
        partnerId: w.partner.id,
        idempotencyKey: `k:${lead.id}`,
        status: 'ACCEPTED',
      },
    });
    return lead;
  }

  /** Full money-producing path: attributed lead + partner APPROVED event => conversion => commission. */
  async confirmedDeal(
    w: Awaited<ReturnType<Fixtures['world']>>,
    c: Awaited<ReturnType<Fixtures['campaign']>>,
    pub: Awaited<ReturnType<Fixtures['publisher']>>,
    opts: { amountMinor?: number } = {},
  ) {
    const ref = await this.attributedLead(w, c, pub);
    await this.toPartnerPhase(ref, w);
    await this.partnerEvent(w.partner.publicId, {
      eventId: `evt-${rid()}`,
      type: 'APPROVED',
      leadRef: ref,
      ...(opts.amountMinor ? { amountMinor: opts.amountMinor } : {}),
    }).expect(202);
    await this.drain();
    return ref;
  }

  /** Rule goes through the real maker-checker flow. */
  async rule(body: object) {
    const maker = await this.staff(['finance_manager']);
    const checker = await this.staff(['finance_approver']);
    const r = await this.api('post', '/admin/commission-rules', maker.token, {
      effectiveFrom: new Date(Date.now() - 86_400_000).toISOString(),
      ...body,
    }).expect(201);
    await this.api(
      'post',
      `/admin/approvals/${r.body.data.approvalId}/approve`,
      checker.token,
    ).expect(201);
    return { maker, checker };
  }
}
