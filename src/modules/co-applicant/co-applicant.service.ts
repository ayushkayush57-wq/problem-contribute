import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { maskName, maskPan, PAN_RE } from '../../common/utils/mask';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { CoApplicant, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { OPEN_APP_STATUSES } from '../application-journey/journey.state';
import { AuditService } from '../audit/audit.service';
import { ConsentService } from '../consent/consent.service';
import { currentConsentText } from '../consent/dev-consent';
import { CO_APPLICANT_DEV_TEXT, CO_APPLICANT_PURPOSE } from '../vault/vault.consent';
import {
  CONSENTED_STATUSES,
  combinedCoApplicantIncomeMinor,
  INVITE_TTL_DAYS,
  inviteUsable,
  MAX_ACTIVE_CO_APPLICANTS,
} from './co-applicant.rules';

interface Ctx {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}
export interface CoApplicantInput {
  relation: string;
  fullName: string;
  phone: string;
  email?: string;
  pan?: string;
  incomeBand?: string;
}

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

@Injectable()
export class CoApplicantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly pii: PiiService,
    private readonly audit: AuditService,
    private readonly consent: ConsentService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  private async ownApp(userId: string, appPublicId: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    const app = c
      ? await this.prisma.application.findFirst({
          where: { publicId: appPublicId, customerId: c.id },
        })
      : null;
    if (!c || c.anonymizedAt || !app) throw new NotFoundException();
    return { customer: c, app };
  }

  private view(r: CoApplicant) {
    return {
      id: r.publicId,
      relation: r.relation,
      name: maskName(this.crypto.decrypt(r.fullNameEncrypted)),
      phoneMasked: this.pii.mask(r.phoneLast4),
      hasEmail: !!r.emailEncrypted,
      panMasked: r.panEncrypted ? maskPan(this.crypto.decrypt(r.panEncrypted)) : null,
      incomeBand: r.incomeBand,
      status: r.status,
      consented: (CONSENTED_STATUSES as readonly string[]).includes(r.status),
      inviteExpiresAt: r.status === 'INVITED' ? r.inviteExpiresAt : null,
      createdAt: r.createdAt,
    };
  }

  private newInvite(): { token: string; hash: string; expires: Date; url: string } {
    const token = randomBytes(24).toString('base64url');
    return {
      token,
      hash: sha256(token),
      expires: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000),
      url: `${this.env.PUBLIC_BASE_URL}/co-applicant/respond#t=${token}`,
    };
  }

  async list(userId: string, appPublicId: string) {
    const { app } = await this.ownApp(userId, appPublicId);
    const rows = await this.prisma.coApplicant.findMany({
      where: { applicationId: app.id, status: { not: 'REMOVED' } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => this.view(r));
  }

  async add(userId: string, appPublicId: string, dto: CoApplicantInput, ctx: Ctx) {
    const { customer, app } = await this.ownApp(userId, appPublicId);
    if (!OPEN_APP_STATUSES.has(app.status))
      throw new ConflictException('This application is closed; co-applicants cannot be changed');
    const phone = this.pii.phone(dto.phone);
    if (phone.hash === customer.phoneHash)
      throw new BadRequestException('A co-applicant needs their own mobile number');
    const pan = dto.pan ? dto.pan.toUpperCase() : undefined;
    if (pan && !PAN_RE.test(pan)) throw new BadRequestException('PAN is not valid');
    const active = await this.prisma.coApplicant.count({
      where: { applicationId: app.id, status: { not: 'REMOVED' } },
    });
    const existing = await this.prisma.coApplicant.findUnique({
      where: { applicationId_phoneHash: { applicationId: app.id, phoneHash: phone.hash } },
    });
    if (existing && existing.status !== 'REMOVED' && existing.status !== 'DECLINED')
      throw new ConflictException('This person is already a co-applicant on this application');
    if ((!existing || existing.status === 'REMOVED') && active >= MAX_ACTIVE_CO_APPLICANTS)
      throw new ConflictException(`At most ${MAX_ACTIVE_CO_APPLICANTS} co-applicants are allowed`);
    const inv = this.newInvite();
    const data = {
      relation: dto.relation,
      fullNameEncrypted: this.crypto.encrypt(dto.fullName.trim()),
      phoneEncrypted: phone.encrypted,
      phoneHash: phone.hash,
      phoneLast4: phone.last4,
      emailEncrypted: dto.email ? this.crypto.encrypt(dto.email.trim()) : null,
      emailHash: dto.email ? this.pii.blindIndex(dto.email) : null,
      panEncrypted: pan ? this.crypto.encrypt(pan) : null,
      panHash: pan ? this.pii.blindIndex(pan) : null,
      incomeBand: dto.incomeBand ?? null,
      status: 'INVITED' as const,
      inviteTokenHash: inv.hash,
      inviteExpiresAt: inv.expires,
      consentRecordId: null,
      invitedBy: userId,
    };
    let row: CoApplicant;
    try {
      row = await this.prisma.$transaction(async (tx) => {
        const r = existing
          ? await tx.coApplicant.update({ where: { id: existing.id }, data })
          : await tx.coApplicant.create({
              data: { ...data, publicId: publicId('coap'), applicationId: app.id },
            });
        await this.audit.record(
          {
            actorId: userId,
            action: 'coapplicant.added',
            entityType: 'application',
            entityId: app.id,
            metadata: { coApplicantId: r.publicId, relation: dto.relation },
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
        return r;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('This person is already a co-applicant on this application');
      throw e;
    }
    // The invite link is shown once to the primary applicant; only its hash is stored.
    return { ...this.view(row), inviteUrl: inv.url, inviteDelivery: 'MANUAL' as const };
  }

  private async ownCo(userId: string, appPublicId: string, coId: string) {
    const { app } = await this.ownApp(userId, appPublicId);
    const co = await this.prisma.coApplicant.findFirst({
      where: { publicId: coId, applicationId: app.id, status: { not: 'REMOVED' } },
    });
    if (!co) throw new NotFoundException();
    return { app, co };
  }

  async update(
    userId: string,
    appPublicId: string,
    coId: string,
    dto: {
      relation?: string;
      fullName?: string;
      email?: string | null;
      pan?: string | null;
      incomeBand?: string | null;
    },
    ctx: Ctx,
  ) {
    const { app, co } = await this.ownCo(userId, appPublicId, coId);
    if (!OPEN_APP_STATUSES.has(app.status))
      throw new ConflictException('This application is closed; co-applicants cannot be changed');
    const data: Prisma.CoApplicantUpdateInput = {};
    if (dto.relation) data.relation = dto.relation;
    if (dto.fullName) data.fullNameEncrypted = this.crypto.encrypt(dto.fullName.trim());
    if (dto.email !== undefined) {
      data.emailEncrypted = dto.email ? this.crypto.encrypt(dto.email.trim()) : null;
      data.emailHash = dto.email ? this.pii.blindIndex(dto.email) : null;
    }
    if (dto.pan !== undefined) {
      const pan = dto.pan ? dto.pan.toUpperCase() : null;
      if (pan && !PAN_RE.test(pan)) throw new BadRequestException('PAN is not valid');
      data.panEncrypted = pan ? this.crypto.encrypt(pan) : null;
      data.panHash = pan ? this.pii.blindIndex(pan) : null;
    }
    if (dto.incomeBand !== undefined) data.incomeBand = dto.incomeBand;
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.coApplicant.update({ where: { id: co.id }, data });
      await this.audit.record(
        {
          actorId: userId,
          action: 'coapplicant.updated',
          entityType: 'application',
          entityId: app.id,
          metadata: { coApplicantId: co.publicId, fields: Object.keys(dto) },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return r;
    });
    return this.view(row);
  }

  async remove(userId: string, appPublicId: string, coId: string, ctx: Ctx) {
    const { app, co } = await this.ownCo(userId, appPublicId, coId);
    const hadConsent = (CONSENTED_STATUSES as readonly string[]).includes(co.status);
    await this.prisma.$transaction(async (tx) => {
      await tx.coApplicant.update({
        where: { id: co.id },
        data: { status: 'REMOVED', inviteTokenHash: null, inviteExpiresAt: null },
      });
      if (hadConsent && co.consentRecordId) {
        const rec = await tx.consentRecord.findUnique({ where: { id: co.consentRecordId } });
        if (rec)
          await tx.consentRecord.create({
            data: {
              subjectType: 'CO_APPLICANT',
              subjectId: co.id,
              consentVersionId: rec.consentVersionId,
              granted: false,
              channel: 'WEB',
              ip: ctx.ip,
              userAgent: ctx.userAgent,
            },
          });
      }
      await this.audit.record(
        {
          actorId: userId,
          action: 'coapplicant.removed',
          entityType: 'application',
          entityId: app.id,
          metadata: { coApplicantId: co.publicId },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  async reinvite(userId: string, appPublicId: string, coId: string, ctx: Ctx) {
    const { app, co } = await this.ownCo(userId, appPublicId, coId);
    if (co.status !== 'INVITED' && co.status !== 'DECLINED')
      throw new ConflictException('Only a pending or declined invitation can be re-sent');
    if (!OPEN_APP_STATUSES.has(app.status))
      throw new ConflictException('This application is closed');
    const inv = this.newInvite();
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.coApplicant.update({
        where: { id: co.id },
        data: {
          status: 'INVITED',
          inviteTokenHash: inv.hash,
          inviteExpiresAt: inv.expires,
          consentRecordId: null,
        },
      });
      await this.audit.record(
        {
          actorId: userId,
          action: 'coapplicant.reinvited',
          entityType: 'application',
          entityId: app.id,
          metadata: { coApplicantId: co.publicId },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return r;
    });
    return { ...this.view(row), inviteUrl: inv.url, inviteDelivery: 'MANUAL' as const };
  }

  // ───────── the co-applicant's own consent (public, authorised by the invite token) ─────────

  private async byToken(token: string) {
    const row = await this.prisma.coApplicant.findUnique({
      where: { inviteTokenHash: sha256(token) },
    });
    if (!row || !inviteUsable(row, new Date())) throw new NotFoundException();
    return row;
  }

  async lookupInvite(token: string) {
    const row = await this.byToken(token);
    const v = await currentConsentText(
      this.consent,
      this.env,
      CO_APPLICANT_PURPOSE,
      CO_APPLICANT_DEV_TEXT,
    );
    return {
      relation: row.relation,
      expiresAt: row.inviteExpiresAt,
      consent: { purpose: CO_APPLICANT_PURPOSE, version: v.version, text: v.text },
    };
  }

  async respondToInvite(token: string, granted: boolean, version: number, ctx: Ctx) {
    const row = await this.byToken(token);
    const cur = await currentConsentText(
      this.consent,
      this.env,
      CO_APPLICANT_PURPOSE,
      CO_APPLICANT_DEV_TEXT,
    );
    if (cur.version !== version)
      throw new ConflictException({
        message: 'Consent text has changed',
        currentVersion: cur.version,
      });
    const rec = await this.consent.record(
      'CO_APPLICANT',
      row.id,
      CO_APPLICANT_PURPOSE,
      granted,
      'WEB',
      ctx,
    );
    const flipped = await this.prisma.coApplicant.updateMany({
      where: { id: row.id, status: 'INVITED' },
      data: {
        status: granted ? 'CONSENTED' : 'DECLINED',
        consentRecordId: rec.id,
        inviteTokenHash: null, // single use
      },
    });
    if (flipped.count !== 1) throw new NotFoundException();
    await this.audit.record({
      actorType: 'SYSTEM',
      action: granted ? 'coapplicant.consented' : 'coapplicant.declined',
      entityType: 'application',
      entityId: row.applicationId,
      metadata: { coApplicantId: row.publicId, version },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return { status: granted ? 'CONSENTED' : 'DECLINED' };
  }

  // ───────── eligibility hook ─────────

  /**
   * Read-only hook for the eligibility module: the conservative combined monthly income (paise) of the application's
   * co-applicants who have given their own consent, or null. Feed it into `coApplicantMonthlyIncomeMinor` of the
   * eligibility profile. Nothing here writes to eligibility.
   */
  async incomeForApplication(applicationId: string): Promise<number | null> {
    const rows = await this.prisma.coApplicant.findMany({
      where: { applicationId, status: { in: [...CONSENTED_STATUSES] } },
      select: { status: true, incomeBand: true },
    });
    return combinedCoApplicantIncomeMinor(rows);
  }

  async incomeHint(userId: string, appPublicId: string) {
    const { app } = await this.ownApp(userId, appPublicId);
    const minor = await this.incomeForApplication(app.id);
    return {
      coApplicantMonthlyIncomeMinor: minor,
      basis:
        'Lower bound of the income band declared for each co-applicant who has given their own consent. Indicative only.',
    };
  }
}
