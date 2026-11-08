import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { DraftStage } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { LeadsService } from '../leads/leads.service';
import { SettingsService } from '../settings/settings.service';
import { StoredRequest, SHARING_PURPOSE } from './eligibility.service';

interface Ctx {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}
export interface StartInput {
  eligibilityId: string;
  productSlug: string;
  consents: { purpose: string; version: number; granted: boolean }[];
  clickId?: string;
  landingPage?: string;
}

/** Draft payload kept encrypted: the lead reference plus whatever the application journey has collected so far. */
interface DraftBlob {
  leadPublicId: string | null;
  data: Record<string, unknown>;
}

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
const MAX_DATA_BYTES = 32 * 1024;
const FORWARD: DraftStage[] = ['OFFER_SELECTED', 'DETAILS', 'KYC', 'DOCUMENTS', 'REVIEW'];

/**
 * Turns a chosen eligibility offer into a Lead (through LeadsService, so partner routing, attribution, idempotency and
 * consent-drift handling are exactly the public enquiry's) and keeps a customer-owned, expiring application draft.
 */
@Injectable()
export class DraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly leads: LeadsService,
    private readonly settings: SettingsService,
  ) {}

  private async customerOf(userId: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  private async blob(d: { draftEncrypted: string | null }): Promise<DraftBlob> {
    return d.draftEncrypted
      ? (JSON.parse(this.pii.decrypt(d.draftEncrypted)) as DraftBlob)
      : { leadPublicId: null, data: {} };
  }

  private async view(d: {
    publicId: string;
    stage: DraftStage;
    offerId: string | null;
    draftEncrypted: string | null;
    expiresAt: Date;
    updatedAt: Date;
    createdAt: Date;
    applicationId: string | null;
    product: { slug: string; name: string };
  }) {
    const b = await this.blob(d);
    return {
      id: d.publicId,
      stage: d.stage,
      product: d.product,
      offerId: d.offerId,
      leadReference: b.leadPublicId,
      data: b.data,
      applicationId: d.applicationId,
      expiresAt: d.expiresAt,
      updatedAt: d.updatedAt,
      createdAt: d.createdAt,
    };
  }

  async start(userId: string, input: StartInput, ctx: Ctx) {
    const customer = await this.customerOf(userId);
    if (!input.consents.some((c) => c.purpose === SHARING_PURPOSE && c.granted))
      throw new BadRequestException(
        'Consent to share your details with the lender is required to continue',
      );
    const req = await this.prisma.eligibilityRequest.findFirst({
      where: { publicId: input.eligibilityId, customerId: customer.id },
      include: { offers: { include: { product: { select: { slug: true, name: true } } } } },
    });
    if (!req || req.expiresAt < new Date()) throw new NotFoundException();
    const offer = req.offers.find((o) => o.product.slug === input.productSlug);
    if (!offer) throw new NotFoundException();
    if (offer.status === 'NOT_ELIGIBLE')
      throw new UnprocessableEntityException('This product is not available for your profile');

    const existing = await this.prisma.loanApplicationDraft.findFirst({
      where: {
        customerId: customer.id,
        offerId: offer.id,
        stage: { notIn: ['ABANDONED'] },
        expiresAt: { gt: new Date() },
      },
      include: { product: { select: { slug: true, name: true } } },
    });
    if (existing) return { draft: await this.view(existing), resumeToken: null, replayed: true };

    const stored = JSON.parse(this.pii.decrypt(req.inputsEncrypted)) as StoredRequest;
    const lead = await this.leads.create(
      {
        productSlug: input.productSlug,
        name: stored.profile.name ?? customer.fullName ?? 'Customer',
        phone: this.pii.decrypt(customer.phoneEncrypted),
        city: stored.profile.city ?? customer.city ?? undefined,
        requestedAmountMinor:
          req.requestedAmountMinor !== null ? Number(req.requestedAmountMinor) : undefined,
        consents: input.consents,
        source: 'WEB',
        clickId: input.clickId,
        landingPage: input.landingPage,
        customerId: customer.id,
        // deterministic: retrying the same choice never creates a second lead
        idempotencyKey: `es_${sha256(`${customer.id}:${offer.id}`).slice(0, 40)}`,
      },
      ctx,
    );

    const ttl = await this.settings.get<number>('eligibility.draft_ttl_days');
    const token = randomBytes(32).toString('base64url');
    const draft = await this.prisma.$transaction(async (tx) => {
      if (req.leadId === null)
        await tx.eligibilityRequest.update({
          where: { id: req.id },
          data: { leadId: lead.leadId },
        });
      return tx.loanApplicationDraft.create({
        data: {
          publicId: publicId('drf', 14),
          customerId: customer.id,
          productId: offer.productId,
          offerId: offer.id,
          stage: 'OFFER_SELECTED',
          draftEncrypted: this.pii.encrypt(
            JSON.stringify({
              leadPublicId: lead.publicId,
              // answers already given in the eligibility check, so the application never asks twice
              data: { eligibilityId: req.publicId, prefill: stored.profile.details ?? {} },
            } satisfies DraftBlob),
          ),
          resumeTokenHash: sha256(token),
          expiresAt: new Date(Date.now() + ttl * 86_400_000),
        },
        include: { product: { select: { slug: true, name: true } } },
      });
    });
    return { draft: await this.view(draft), resumeToken: token, replayed: false };
  }

  async list(userId: string) {
    const c = await this.customerOf(userId);
    const rows = await this.prisma.loanApplicationDraft.findMany({
      where: { customerId: c.id, expiresAt: { gt: new Date() }, stage: { notIn: ['ABANDONED'] } },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      include: { product: { select: { slug: true, name: true } } },
    });
    return Promise.all(rows.map((r) => this.view(r)));
  }

  private async mine(userId: string, id: string) {
    const c = await this.customerOf(userId);
    const d = await this.prisma.loanApplicationDraft.findFirst({
      where: { publicId: id, customerId: c.id },
      include: { product: { select: { slug: true, name: true } } },
    });
    if (!d || d.expiresAt < new Date()) throw new NotFoundException();
    return d;
  }

  async get(userId: string, id: string) {
    return this.view(await this.mine(userId, id));
  }

  /** The resume link carries a token only the hash of which is stored; only the owning customer can use it. */
  async resume(userId: string, token: string) {
    const c = await this.customerOf(userId);
    const d = await this.prisma.loanApplicationDraft.findUnique({
      where: { resumeTokenHash: sha256(token) },
      include: { product: { select: { slug: true, name: true } } },
    });
    if (!d || d.customerId !== c.id || d.expiresAt < new Date() || d.stage === 'ABANDONED')
      throw new NotFoundException();
    return this.view(d);
  }

  async update(
    userId: string,
    id: string,
    patch: { stage?: DraftStage; data?: Record<string, unknown> },
  ) {
    const d = await this.mine(userId, id);
    if (d.stage === 'SUBMITTED' || d.stage === 'ABANDONED')
      throw new ConflictException('This draft can no longer be changed');
    if (patch.stage !== undefined && patch.stage !== 'ABANDONED') {
      if (!FORWARD.includes(patch.stage)) throw new BadRequestException('Invalid stage');
      if (FORWARD.indexOf(patch.stage) < FORWARD.indexOf(d.stage))
        throw new ConflictException('A draft cannot move back to an earlier stage');
    }
    const b = await this.blob(d);
    const data = { ...b.data, ...(patch.data ?? {}) };
    if (Buffer.byteLength(JSON.stringify(data)) > MAX_DATA_BYTES)
      throw new BadRequestException('Draft data is too large');
    const ttl = await this.settings.get<number>('eligibility.draft_ttl_days');
    const upd = await this.prisma.loanApplicationDraft.update({
      where: { id: d.id },
      data: {
        stage: patch.stage ?? d.stage,
        draftEncrypted: this.pii.encrypt(JSON.stringify({ ...b, data } satisfies DraftBlob)),
        expiresAt: new Date(Date.now() + ttl * 86_400_000),
      },
      include: { product: { select: { slug: true, name: true } } },
    });
    return this.view(upd);
  }
}
