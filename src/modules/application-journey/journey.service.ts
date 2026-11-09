import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PiiService } from '../../common/crypto/pii.service';
import { maskAccount, maskName, maskPan, PAN_RE } from '../../common/utils/mask';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import {
  AaConsentStatus,
  Application,
  Customer,
  KycKind,
  KycRecord,
  KycStatus,
  Prisma,
  SignStatus,
} from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  AA_PORT,
  AccountAggregatorPort,
  DIGILOCKER_PORT,
  DigiLockerPort,
  ESIGN_PORT,
  ESignPort,
  MANDATE_PORT,
  MandatePort,
  PAN_PORT,
  PanVerificationPort,
  PENNY_DROP_PORT,
  PennyDropPort,
  StepHint,
  VIDEO_KYC_PORT,
  VideoKycPort,
} from '../../integrations/kyc/kyc.ports';
import { AuditService } from '../audit/audit.service';
import { ConsentService } from '../consent/consent.service';
import {
  AA_CONSENT_DEV_TEXT,
  AA_CONSENT_PURPOSE,
  currentConsentText,
  KYC_CONSENT_DEV_TEXT,
  KYC_CONSENT_PURPOSE,
} from '../consent/dev-consent';
import {
  AA_TRANSITIONS,
  canMove,
  KYC_TRANSITIONS,
  MANDATE_TRANSITIONS,
  OPEN_APP_STATUSES,
  SIGN_TRANSITIONS,
} from './journey.state';

interface Ctx {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export type JourneyPurpose = typeof KYC_CONSENT_PURPOSE | typeof AA_CONSENT_PURPOSE;
const DEV_TEXT: Record<JourneyPurpose, string> = {
  [KYC_CONSENT_PURPOSE]: KYC_CONSENT_DEV_TEXT,
  [AA_CONSENT_PURPOSE]: AA_CONSENT_DEV_TEXT,
};
export const JOURNEY_PURPOSES = [KYC_CONSENT_PURPOSE, AA_CONSENT_PURPOSE] as const;

const NAME_MATCH_MIN = 70;
const FRESH_MS = 15_000; // a repeat "start" inside this window is a double click, not a new attempt
const AA_PURPOSE_CODE = '101'; // ReBIT purpose code: wealth management / loan underwriting use is configured per FIU
const AA_FI_TYPES = ['DEPOSIT'];
const AA_LOOKBACK_MONTHS = 6;

type Summary = Record<string, unknown>;
const SECRET_SUMMARY_KEYS = ['redirectUrl', 'sessionUrl'];

@Injectable()
export class JourneyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly pii: PiiService,
    private readonly audit: AuditService,
    private readonly consent: ConsentService,
    @Inject(APP_ENV) private readonly env: Env,
    @Inject(DIGILOCKER_PORT) private readonly digilocker: DigiLockerPort,
    @Inject(PAN_PORT) private readonly pan: PanVerificationPort,
    @Inject(VIDEO_KYC_PORT) private readonly video: VideoKycPort,
    @Inject(PENNY_DROP_PORT) private readonly penny: PennyDropPort,
    @Inject(AA_PORT) private readonly aa: AccountAggregatorPort,
    @Inject(ESIGN_PORT) private readonly esign: ESignPort,
    @Inject(MANDATE_PORT) private readonly mandate: MandatePort,
  ) {}

  // ───────── ownership / guards ─────────

  /** Customer + application, 404 when the application is not theirs. */
  async mine(userId: string, appPublicId: string) {
    const customer = await this.prisma.customer.findUnique({ where: { userId } });
    const app = customer
      ? await this.prisma.application.findFirst({
          where: { publicId: appPublicId, customerId: customer.id },
        })
      : null;
    if (!customer || customer.anonymizedAt || !app) throw new NotFoundException();
    return { customer, app };
  }

  private assertOpen(app: Application) {
    if (!OPEN_APP_STATUSES.has(app.status))
      throw new ConflictException('This application is closed; verification steps are disabled');
  }

  private async assertConsent(userId: string, purpose: JourneyPurpose) {
    if (!(await this.consent.hasConsent('USER', userId, purpose)))
      throw new ForbiddenException({
        message: 'Your consent is required for this step',
        reason: 'CONSENT_REQUIRED',
        purpose,
      });
  }

  private returnUrl(app: Application, kind: string, recordId: string): string {
    const u = new URL(`/account/applications/${app.publicId}/journey`, this.env.PUBLIC_BASE_URL);
    u.searchParams.set('return', kind);
    u.searchParams.set('rec', recordId);
    return u.toString();
  }

  /**
   * The name used for a check: what the customer typed for this step, else their profile name, else the name on
   * their verified PAN for this application (decrypted in memory only). Customers who signed up with only a mobile
   * number have no profile name, so the PAN step asks for it.
   */
  private async nameFor(c: Customer, appId: string, override?: string): Promise<string> {
    let n = (override ?? c.fullName ?? '').trim();
    if (n.length < 2) {
      const pan = await this.prisma.kycRecord.findFirst({
        where: { applicationId: appId, customerId: c.id, kind: 'PAN', status: 'VERIFIED' },
        orderBy: { createdAt: 'desc' },
      });
      if (pan?.payloadEncrypted)
        n = String(
          (JSON.parse(this.crypto.decrypt(pan.payloadEncrypted)) as { name?: string }).name ?? '',
        ).trim();
    }
    if (n.length < 2)
      throw new BadRequestException(
        'Your name is required: verify your PAN first or add your name to your profile',
      );
    return n;
  }

  // ───────── consents (journey purposes) ─────────

  async consents(userId: string) {
    const out = [];
    for (const purpose of JOURNEY_PURPOSES) {
      const v = await currentConsentText(this.consent, this.env, purpose, DEV_TEXT[purpose]);
      out.push({
        purpose,
        version: v.version,
        text: v.text,
        granted: await this.consent.hasConsent('USER', userId, purpose),
      });
    }
    return out;
  }

  async setConsent(
    userId: string,
    purpose: JourneyPurpose,
    granted: boolean,
    version: number,
    ctx: Ctx,
  ) {
    const cur = await currentConsentText(this.consent, this.env, purpose, DEV_TEXT[purpose]);
    if (cur.version !== version)
      throw new ConflictException({
        message: 'Consent text has changed',
        currentVersion: cur.version,
      });
    await this.consent.record('USER', userId, purpose, granted, 'WEB', ctx);
    await this.audit.record({
      actorId: userId,
      action: granted ? 'journey.consent_granted' : 'journey.consent_withdrawn',
      entityType: 'consent',
      metadata: { purpose, version },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return { purpose, granted, version };
  }

  // ───────── views ─────────

  private clean(s: Prisma.JsonValue, forOwner: boolean): Summary {
    const o = { ...((s ?? {}) as Summary) };
    if (!forOwner) for (const k of SECRET_SUMMARY_KEYS) delete o[k];
    return o;
  }

  kycView(r: KycRecord, forOwner = true) {
    const sum = this.clean(r.maskedSummary, forOwner);
    const resumeUrl =
      forOwner && (r.status === 'PENDING' || r.status === 'IN_PROGRESS')
        ? ((sum.redirectUrl as string | undefined) ??
          (sum.sessionUrl as string | undefined) ??
          null)
        : null;
    for (const k of SECRET_SUMMARY_KEYS) delete sum[k];
    return {
      id: r.id,
      kind: r.kind,
      status: r.status,
      simulated: sum.simulated === true,
      summary: sum,
      resumeUrl,
      failureReason: r.failureReason,
      verifiedAt: r.verifiedAt,
      createdAt: r.createdAt,
    };
  }

  private analysisView(a: { id: string; summary: Prisma.JsonValue; fetchedAt: Date }) {
    const s = a.summary as Record<string, number | boolean>;
    return {
      id: a.id,
      fetchedAt: a.fetchedAt,
      simulated: s.simulated === true,
      monthsAnalysed: s.monthsAnalysed,
      monthlyIncomeMinor: String(s.monthlyIncomeMinor),
      emiObligationMinor: String(s.emiObligationMinor),
      avgBalanceMinor: String(s.avgBalanceMinor),
      bounceCount: s.bounceCount,
      cashFlowScore: s.cashFlowScore,
      foirBps: s.foirBps,
    };
  }

  /** Everything the journey UI needs in one read. Masked/derived values only. */
  async journey(app: Application, forOwner = true) {
    const [kyc, aaConsents, esigns, mandates] = await Promise.all([
      this.prisma.kycRecord.findMany({
        where: { applicationId: app.id },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.accountAggregatorConsent.findMany({
        where: { applicationId: app.id },
        orderBy: { createdAt: 'desc' },
        include: { analyses: { orderBy: { fetchedAt: 'desc' }, take: 1 } },
      }),
      this.prisma.eSignRequest.findMany({
        where: { applicationId: app.id },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.mandateRequest.findMany({
        where: { applicationId: app.id },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const done = (kind: KycKind) => kyc.some((k) => k.kind === kind && k.status === 'VERIFIED');
    const activeAa = aaConsents.find((c) => c.status === 'ACTIVE');
    return {
      applicationId: app.publicId,
      open: OPEN_APP_STATUSES.has(app.status),
      checklist: [
        { key: 'PAN', label: 'PAN verification', done: done('PAN') },
        { key: 'DIGILOCKER', label: 'DigiLocker documents', done: done('DIGILOCKER') },
        { key: 'VIDEO_KYC', label: 'Video KYC', done: done('VIDEO_KYC') },
        { key: 'BANK_PENNYDROP', label: 'Bank account verification', done: done('BANK_PENNYDROP') },
        { key: 'AA', label: 'Bank statements (Account Aggregator)', done: !!activeAa?.analyses[0] },
        {
          key: 'ESIGN',
          label: 'e-Sign agreement',
          done: esigns.some((e) => e.status === 'SIGNED'),
        },
        {
          key: 'MANDATE',
          label: 'Repayment mandate',
          done: mandates.some((m) => m.status === 'ACTIVE'),
        },
      ],
      kyc: kyc.map((k) => this.kycView(k, forOwner)),
      accountAggregator: aaConsents.map((c) => ({
        id: c.id,
        status: c.status,
        createdAt: c.createdAt,
        revokedAt: c.revokedAt,
        fetchFrom: c.fetchFrom,
        fetchTo: c.fetchTo,
        analysis: c.analyses[0] ? this.analysisView(c.analyses[0]) : null,
      })),
      esign: esigns.map((e) => ({
        id: e.id,
        status: e.status,
        provider: e.provider,
        signedAt: e.signedAt,
        createdAt: e.createdAt,
        simulated: e.provider === 'simulator',
      })),
      mandates: mandates.map((m) => ({
        id: m.id,
        kind: m.kind,
        status: m.status,
        bankMasked: m.bankMasked,
        maxAmountMinor: m.maxAmountMinor?.toString() ?? null,
        createdAt: m.createdAt,
        simulated: (m.providerRef ?? '').startsWith('sim_'),
      })),
    };
  }

  // ───────── KYC state helper ─────────

  /** Moves a record along its state machine. Same-state is a no-op (idempotent); illegal moves return applied=false. */
  async moveKyc(
    rec: KycRecord,
    to: KycStatus,
    data: Prisma.KycRecordUncheckedUpdateManyInput = {},
  ): Promise<{ rec: KycRecord; applied: boolean }> {
    if (rec.status === to) return { rec, applied: false };
    if (!canMove(KYC_TRANSITIONS, rec.status, to)) return { rec, applied: false };
    const r = await this.prisma.kycRecord.updateMany({
      where: { id: rec.id, status: rec.status },
      data: { ...data, status: to, ...(to === 'VERIFIED' ? { verifiedAt: new Date() } : {}) },
    });
    const fresh = await this.prisma.kycRecord.findUniqueOrThrow({ where: { id: rec.id } });
    return { rec: fresh, applied: r.count === 1 };
  }

  private async myKyc(customerId: string, app: Application, id: string, kind: KycKind) {
    const rec = await this.prisma.kycRecord.findFirst({
      where: { id, customerId, applicationId: app.id, kind },
    });
    if (!rec) throw new NotFoundException();
    return rec;
  }

  private async expireInFlight(customerId: string, appId: string, kind: KycKind) {
    await this.prisma.kycRecord.updateMany({
      where: { customerId, applicationId: appId, kind, status: { in: ['PENDING', 'IN_PROGRESS'] } },
      data: { status: 'EXPIRED' },
    });
  }

  private async recentInFlight(customerId: string, appId: string, kind: KycKind) {
    return this.prisma.kycRecord.findFirst({
      where: {
        customerId,
        applicationId: appId,
        kind,
        status: { in: ['PENDING', 'IN_PROGRESS'] },
        createdAt: { gt: new Date(Date.now() - FRESH_MS) },
      },
    });
  }

  private audited(
    userId: string,
    action: string,
    entityId: string,
    ctx: Ctx,
    metadata?: Prisma.InputJsonValue,
  ) {
    return this.audit.record({
      actorId: userId,
      action,
      entityType: 'application',
      entityId,
      metadata,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
  }

  // ───────── PAN ─────────

  async verifyPan(userId: string, appId: string, input: { pan: string; name?: string }, ctx: Ctx) {
    await this.assertConsent(userId, KYC_CONSENT_PURPOSE);
    const { customer, app } = await this.mine(userId, appId);
    this.assertOpen(app);
    const pan = input.pan.trim().toUpperCase();
    if (!PAN_RE.test(pan))
      throw new BadRequestException('Enter a valid PAN (for example ABCDE1234F)');
    const name = await this.nameFor(customer, app.id, input.name);
    const masked = maskPan(pan);
    // Idempotent: an already verified PAN for this application is returned, not re-verified.
    const done = await this.prisma.kycRecord.findFirst({
      where: { applicationId: app.id, customerId: customer.id, kind: 'PAN', status: 'VERIFIED' },
    });
    if (done && (done.maskedSummary as Summary).panMasked === masked) return this.kycView(done);

    const res = await this.pan.verify({ pan, name });
    const ok = res.status === 'VALID' && res.nameMatchScore >= NAME_MATCH_MIN;
    const rec = await this.prisma.kycRecord.create({
      data: {
        applicationId: app.id,
        customerId: customer.id,
        kind: 'PAN',
        status: ok ? 'VERIFIED' : 'FAILED',
        providerRef: res.providerRef,
        payloadEncrypted: this.crypto.encrypt(JSON.stringify({ pan, name })),
        maskedSummary: {
          simulated: res.simulated,
          provider: this.pan.provider,
          panMasked: masked,
          nameMasked: maskName(name),
          nameMatchScore: res.nameMatchScore,
        },
        failureReason: ok
          ? null
          : res.status === 'INVALID'
            ? 'PAN could not be verified'
            : 'The name does not match the PAN record',
        verifiedAt: ok ? new Date() : null,
      },
    });
    await this.audited(userId, 'kyc.pan_checked', app.id, ctx, {
      kycId: rec.id,
      status: rec.status,
    });
    return this.kycView(rec);
  }

  // ───────── DigiLocker ─────────

  async startDigiLocker(userId: string, appId: string, ctx: Ctx) {
    await this.assertConsent(userId, KYC_CONSENT_PURPOSE);
    const { customer, app } = await this.mine(userId, appId);
    this.assertOpen(app);
    const reused = await this.recentInFlight(customer.id, app.id, 'DIGILOCKER');
    if (reused) return { ...this.kycView(reused), resumed: true };
    await this.expireInFlight(customer.id, app.id, 'DIGILOCKER');
    const rec = await this.prisma.kycRecord.create({
      data: {
        applicationId: app.id,
        customerId: customer.id,
        kind: 'DIGILOCKER',
        status: 'PENDING',
      },
    });
    const s = await this.digilocker.start({
      referenceId: rec.id,
      returnUrl: this.returnUrl(app, 'digilocker', rec.id),
    });
    const upd = await this.prisma.kycRecord.update({
      where: { id: rec.id },
      data: {
        status: 'IN_PROGRESS',
        providerRef: s.providerRef,
        maskedSummary: {
          simulated: s.simulated,
          provider: this.digilocker.provider,
          redirectUrl: s.redirectUrl,
        },
      },
    });
    await this.audited(userId, 'kyc.digilocker_started', app.id, ctx, { kycId: rec.id });
    return { ...this.kycView(upd), redirectUrl: s.redirectUrl };
  }

  async returnDigiLocker(userId: string, appId: string, kycId: string, code: string, ctx: Ctx) {
    const { customer, app } = await this.mine(userId, appId);
    const rec = await this.myKyc(customer.id, app, kycId, 'DIGILOCKER');
    if (rec.status === 'VERIFIED' || rec.status === 'FAILED' || rec.status === 'EXPIRED')
      return this.kycView(rec); // idempotent: a replayed return changes nothing
    const res = await this.digilocker.complete({ providerRef: rec.providerRef ?? '', code });
    if (res.status === 'PENDING') return this.kycView(rec);
    if (res.status === 'VERIFIED' && res.fields) {
      const f = res.fields;
      const { rec: out } = await this.moveKyc(rec, 'VERIFIED', {
        // Whatever the vendor returned is kept encrypted; only masked fields are ever shown.
        payloadEncrypted: this.crypto.encrypt(JSON.stringify(f)),
        maskedSummary: {
          simulated: res.simulated,
          provider: this.digilocker.provider,
          nameMasked: maskName(f.name),
          aadhaarMasked: f.aadhaarLast4 ? `xxxx xxxx ${f.aadhaarLast4}` : undefined,
          dobYear: f.dobYear,
          state: f.state,
        },
      });
      await this.audited(userId, 'kyc.digilocker_verified', app.id, ctx, { kycId: rec.id });
      return this.kycView(out);
    }
    const { rec: out } = await this.moveKyc(rec, 'FAILED', {
      failureReason: res.failureReason ?? 'DigiLocker verification failed',
      maskedSummary: { simulated: res.simulated, provider: this.digilocker.provider },
    });
    await this.audited(userId, 'kyc.digilocker_failed', app.id, ctx, { kycId: rec.id });
    return this.kycView(out);
  }

  // ───────── Video KYC ─────────

  async startVideoKyc(userId: string, appId: string, ctx: Ctx) {
    await this.assertConsent(userId, KYC_CONSENT_PURPOSE);
    const { customer, app } = await this.mine(userId, appId);
    this.assertOpen(app);
    const reused = await this.recentInFlight(customer.id, app.id, 'VIDEO_KYC');
    if (reused) return { ...this.kycView(reused), resumed: true };
    await this.expireInFlight(customer.id, app.id, 'VIDEO_KYC');
    const rec = await this.prisma.kycRecord.create({
      data: {
        applicationId: app.id,
        customerId: customer.id,
        kind: 'VIDEO_KYC',
        status: 'PENDING',
      },
    });
    const s = await this.video.createSession({
      referenceId: rec.id,
      customerName: await this.nameFor(customer, app.id),
      returnUrl: this.returnUrl(app, 'video-kyc', rec.id),
    });
    const upd = await this.prisma.kycRecord.update({
      where: { id: rec.id },
      data: {
        status: 'IN_PROGRESS',
        providerRef: s.providerRef,
        expiresAt: s.expiresAt,
        maskedSummary: {
          simulated: s.simulated,
          provider: this.video.provider,
          sessionUrl: s.sessionUrl,
        },
      },
    });
    await this.audited(userId, 'kyc.video_started', app.id, ctx, { kycId: rec.id });
    return { ...this.kycView(upd), sessionUrl: s.sessionUrl };
  }

  async refreshVideoKyc(userId: string, appId: string, kycId: string, hint: StepHint, ctx: Ctx) {
    const { customer, app } = await this.mine(userId, appId);
    const rec = await this.myKyc(customer.id, app, kycId, 'VIDEO_KYC');
    if (rec.status !== 'IN_PROGRESS' && rec.status !== 'PENDING') return this.kycView(rec);
    const st = await this.video.status(
      rec.providerRef ?? '',
      this.video.isSimulator ? hint : undefined,
    );
    if (st.status === 'VERIFIED' || st.status === 'FAILED') {
      const { rec: out } = await this.moveKyc(rec, st.status, {
        failureReason:
          st.status === 'FAILED' ? (st.failureReason ?? 'Video KYC was not completed') : null,
        maskedSummary: { ...((rec.maskedSummary ?? {}) as Summary), sessionUrl: undefined },
      });
      await this.audited(userId, `kyc.video_${st.status.toLowerCase()}`, app.id, ctx, { kycId });
      return this.kycView(out);
    }
    return this.kycView(rec);
  }

  // ───────── Bank penny-drop ─────────

  async verifyBank(
    userId: string,
    appId: string,
    input: { accountNumber: string; ifsc: string; name?: string },
    ctx: Ctx,
  ) {
    await this.assertConsent(userId, KYC_CONSENT_PURPOSE);
    const { customer, app } = await this.mine(userId, appId);
    this.assertOpen(app);
    const name = await this.nameFor(customer, app.id, input.name);
    const masked = maskAccount(input.accountNumber);
    const done = await this.prisma.kycRecord.findFirst({
      where: {
        applicationId: app.id,
        customerId: customer.id,
        kind: 'BANK_PENNYDROP',
        status: 'VERIFIED',
      },
    });
    if (done && (done.maskedSummary as Summary).accountMasked === masked) return this.kycView(done);
    const res = await this.penny.verify({
      accountNumber: input.accountNumber,
      ifsc: input.ifsc.toUpperCase(),
      name,
    });
    const ok = res.status === 'VERIFIED' && res.nameMatchScore >= NAME_MATCH_MIN;
    const rec = await this.prisma.kycRecord.create({
      data: {
        applicationId: app.id,
        customerId: customer.id,
        kind: 'BANK_PENNYDROP',
        status: ok ? 'VERIFIED' : 'FAILED',
        providerRef: res.providerRef,
        payloadEncrypted: this.crypto.encrypt(
          JSON.stringify({
            accountNumber: input.accountNumber,
            ifsc: input.ifsc.toUpperCase(),
            name,
          }),
        ),
        maskedSummary: {
          simulated: res.simulated,
          provider: this.penny.provider,
          accountMasked: res.accountMasked,
          bankName: res.bankName,
          ifscPrefix: input.ifsc.slice(0, 4).toUpperCase(),
          nameMatchScore: res.nameMatchScore,
        },
        failureReason: ok ? null : (res.failureReason ?? 'The account holder name does not match'),
        verifiedAt: ok ? new Date() : null,
      },
    });
    await this.audited(userId, 'kyc.bank_checked', app.id, ctx, {
      kycId: rec.id,
      status: rec.status,
    });
    return this.kycView(rec);
  }

  // ───────── Account Aggregator ─────────

  private aaWindow(): { from: Date; to: Date } {
    const to = new Date();
    const from = new Date(to);
    from.setUTCMonth(from.getUTCMonth() - AA_LOOKBACK_MONTHS);
    return { from, to };
  }

  async startAaConsent(userId: string, appId: string, input: { handle: string }, ctx: Ctx) {
    await this.assertConsent(userId, AA_CONSENT_PURPOSE);
    const { customer, app } = await this.mine(userId, appId);
    this.assertOpen(app);
    const handle = input.handle.trim().toLowerCase();
    const recent = await this.prisma.accountAggregatorConsent.findFirst({
      where: {
        customerId: customer.id,
        applicationId: app.id,
        status: 'PENDING',
        createdAt: { gt: new Date(Date.now() - FRESH_MS) },
      },
    });
    if (recent) return { id: recent.id, status: recent.status, resumed: true };
    await this.prisma.accountAggregatorConsent.updateMany({
      where: { customerId: customer.id, applicationId: app.id, status: 'PENDING' },
      data: { status: 'EXPIRED' },
    });
    const { from, to } = this.aaWindow();
    const row = await this.prisma.accountAggregatorConsent.create({
      data: {
        customerId: customer.id,
        applicationId: app.id,
        handleEncrypted: this.pii.encrypt(handle),
        handleHash: this.pii.blindIndex(handle),
        purposeCode: AA_PURPOSE_CODE,
        fiTypes: AA_FI_TYPES,
        fetchFrom: from,
        fetchTo: to,
      },
    });
    const s = await this.aa.createConsent({
      referenceId: row.id,
      handle,
      purposeCode: AA_PURPOSE_CODE,
      fiTypes: AA_FI_TYPES,
      from,
      to,
      returnUrl: this.returnUrl(app, 'aa', row.id),
    });
    // While PENDING, consent_id holds the vendor's consent *handle*; it is replaced by the artefact id on approval.
    await this.prisma.accountAggregatorConsent.update({
      where: { id: row.id },
      data: { consentId: s.consentHandle },
    });
    await this.audited(userId, 'aa.consent_requested', app.id, ctx, { aaConsentId: row.id });
    return { id: row.id, status: row.status, redirectUrl: s.redirectUrl, simulated: s.simulated };
  }

  private async myAa(customerId: string, app: Application, id: string) {
    const c = await this.prisma.accountAggregatorConsent.findFirst({
      where: { id, customerId, applicationId: app.id },
    });
    if (!c) throw new NotFoundException();
    return c;
  }

  /** Applies a vendor-reported consent status (return redirect or webhook). Idempotent. */
  async applyAaStatus(
    c: { id: string; status: AaConsentStatus; consentId: string | null },
    to: AaConsentStatus,
    artefactId?: string,
  ): Promise<boolean> {
    if (c.status === to) return false;
    if (!canMove(AA_TRANSITIONS, c.status, to)) return false;
    const r = await this.prisma.accountAggregatorConsent.updateMany({
      where: { id: c.id, status: c.status },
      data: {
        status: to,
        ...(artefactId ? { consentId: artefactId } : {}),
        ...(to === 'REVOKED' ? { revokedAt: new Date() } : {}),
      },
    });
    return r.count === 1;
  }

  async returnAa(userId: string, appId: string, aaId: string, hint: StepHint, ctx: Ctx) {
    const { customer, app } = await this.mine(userId, appId);
    const c = await this.myAa(customer.id, app, aaId);
    if (c.status === 'PENDING') {
      const st = await this.aa.consentStatus(
        c.consentId ?? '',
        this.aa.isSimulator ? hint : undefined,
      );
      if (st.status === 'ACTIVE' && st.consentId) {
        await this.applyAaStatus(c, 'ACTIVE', st.consentId);
        await this.audited(userId, 'aa.consent_approved', app.id, ctx, { aaConsentId: c.id });
        await this.fetchAnalysis(c.id).catch(() => undefined); // best effort; the customer can retry via /fetch
      } else if (st.status === 'REJECTED') {
        await this.applyAaStatus(c, 'REJECTED');
        await this.audited(userId, 'aa.consent_rejected', app.id, ctx, { aaConsentId: c.id });
      }
    }
    return this.aaView(aaId);
  }

  /** Fetches and stores derived figures for an ACTIVE consent. Safe to repeat; each call adds one analysis. */
  async fetchAnalysis(aaConsentRowId: string) {
    const c = await this.prisma.accountAggregatorConsent.findUniqueOrThrow({
      where: { id: aaConsentRowId },
    });
    if (c.status !== 'ACTIVE' || !c.consentId)
      throw new ConflictException('The consent is not active');
    const { from, to } =
      c.fetchFrom && c.fetchTo ? { from: c.fetchFrom, to: c.fetchTo } : this.aaWindow();
    const f = await this.aa.fetchAnalysis({ consentId: c.consentId, from, to });
    const foirBps =
      f.monthlyIncomeMinor > 0
        ? Math.min(10000, Math.round((f.emiObligationMinor / f.monthlyIncomeMinor) * 10000))
        : 0;
    return this.prisma.bankStatementAnalysis.create({
      data: {
        consentId: c.id,
        summary: {
          simulated: f.simulated,
          monthsAnalysed: f.monthsAnalysed,
          monthlyIncomeMinor: f.monthlyIncomeMinor,
          emiObligationMinor: f.emiObligationMinor,
          bounceCount: f.bounceCount,
          avgBalanceMinor: f.avgBalanceMinor,
          cashFlowScore: f.cashFlowScore,
          foirBps,
        },
      },
    });
  }

  async refetchAa(userId: string, appId: string, aaId: string, ctx: Ctx) {
    const { customer, app } = await this.mine(userId, appId);
    this.assertOpen(app);
    const c = await this.myAa(customer.id, app, aaId);
    await this.assertConsent(userId, AA_CONSENT_PURPOSE);
    await this.fetchAnalysis(c.id);
    await this.audited(userId, 'aa.data_fetched', app.id, ctx, { aaConsentId: c.id });
    return this.aaView(aaId);
  }

  async revokeAa(userId: string, appId: string, aaId: string, ctx: Ctx) {
    const { customer, app } = await this.mine(userId, appId);
    const c = await this.myAa(customer.id, app, aaId);
    if (c.status === 'ACTIVE' && c.consentId) await this.aa.revoke(c.consentId);
    await this.applyAaStatus(c, 'REVOKED');
    await this.audited(userId, 'aa.consent_revoked', app.id, ctx, { aaConsentId: c.id });
    return this.aaView(aaId);
  }

  private async aaView(id: string) {
    const c = await this.prisma.accountAggregatorConsent.findUniqueOrThrow({
      where: { id },
      include: { analyses: { orderBy: { fetchedAt: 'desc' }, take: 1 } },
    });
    return {
      id: c.id,
      status: c.status,
      revokedAt: c.revokedAt,
      analysis: c.analyses[0] ? this.analysisView(c.analyses[0]) : null,
    };
  }

  // ───────── e-Sign ─────────

  async startEsign(userId: string, appId: string, ctx: Ctx) {
    const { customer, app } = await this.mine(userId, appId);
    this.assertOpen(app);
    const signed = await this.prisma.eSignRequest.findFirst({
      where: { applicationId: app.id, status: 'SIGNED' },
    });
    if (signed)
      return { id: signed.id, status: signed.status, signedAt: signed.signedAt, resumed: true };
    const recent = await this.prisma.eSignRequest.findFirst({
      where: {
        applicationId: app.id,
        status: { in: ['PENDING', 'SENT'] },
        createdAt: { gt: new Date(Date.now() - FRESH_MS) },
      },
    });
    if (recent) return { id: recent.id, status: recent.status, resumed: true };
    await this.prisma.eSignRequest.updateMany({
      where: { applicationId: app.id, status: { in: ['PENDING', 'SENT'] } },
      data: { status: 'EXPIRED' },
    });
    const row = await this.prisma.eSignRequest.create({
      data: { applicationId: app.id, provider: this.esign.provider },
    });
    const s = await this.esign.create({
      applicationRef: app.reference,
      documentName: 'Loan application agreement',
      signerName: await this.nameFor(customer, app.id),
      returnUrl: this.returnUrl(app, 'esign', row.id),
    });
    const upd = await this.prisma.eSignRequest.update({
      where: { id: row.id },
      data: { status: 'SENT', providerRef: s.providerRef, documentRef: s.documentRef },
    });
    await this.audited(userId, 'esign.requested', app.id, ctx, { esignId: row.id });
    return { id: upd.id, status: upd.status, signUrl: s.signUrl, simulated: s.simulated };
  }

  async applySign(row: { id: string; status: SignStatus }, to: SignStatus): Promise<boolean> {
    if (row.status === to || !canMove(SIGN_TRANSITIONS, row.status, to)) return false;
    const r = await this.prisma.eSignRequest.updateMany({
      where: { id: row.id, status: row.status },
      data: { status: to, ...(to === 'SIGNED' ? { signedAt: new Date() } : {}) },
    });
    return r.count === 1;
  }

  async returnEsign(userId: string, appId: string, rid: string, hint: StepHint, ctx: Ctx) {
    const { app } = await this.mine(userId, appId);
    const row = await this.prisma.eSignRequest.findFirst({
      where: { id: rid, applicationId: app.id },
    });
    if (!row) throw new NotFoundException();
    if (row.status === 'SENT') {
      const st = await this.esign.status(
        row.providerRef ?? '',
        this.esign.isSimulator ? hint : undefined,
      );
      if (await this.applySign(row, st.status))
        await this.audited(userId, `esign.${st.status.toLowerCase()}`, app.id, ctx, {
          esignId: rid,
        });
    }
    const fresh = await this.prisma.eSignRequest.findUniqueOrThrow({ where: { id: rid } });
    return { id: fresh.id, status: fresh.status, signedAt: fresh.signedAt };
  }

  // ───────── e-Mandate ─────────

  async startMandate(
    userId: string,
    appId: string,
    input: {
      kind: 'ENACH' | 'UPI_AUTOPAY';
      bankName?: string;
      accountLast4?: string;
      maxAmountMinor: string;
    },
    ctx: Ctx,
  ) {
    const { customer, app } = await this.mine(userId, appId);
    this.assertOpen(app);
    let bankMasked: string | null = null;
    if (input.bankName && input.accountLast4)
      bankMasked = `${input.bankName.trim()} xxxx${input.accountLast4}`;
    else {
      const bank = await this.prisma.kycRecord.findFirst({
        where: {
          applicationId: app.id,
          customerId: customer.id,
          kind: 'BANK_PENNYDROP',
          status: 'VERIFIED',
        },
        orderBy: { createdAt: 'desc' },
      });
      const s = (bank?.maskedSummary ?? {}) as Summary;
      if (s.accountMasked)
        bankMasked = `${(s.bankName as string | undefined) ?? 'Bank'} ${String(s.accountMasked)}`;
    }
    if (!bankMasked)
      throw new BadRequestException(
        'Verify your bank account first, or provide the bank name and last 4 digits',
      );
    const active = await this.prisma.mandateRequest.findFirst({
      where: { applicationId: app.id, status: { in: ['REGISTERED', 'ACTIVE'] } },
    });
    if (active)
      throw new ConflictException('A repayment mandate is already set up for this application');
    const recent = await this.prisma.mandateRequest.findFirst({
      where: {
        applicationId: app.id,
        status: 'PENDING',
        createdAt: { gt: new Date(Date.now() - FRESH_MS) },
      },
    });
    if (recent) return { id: recent.id, status: recent.status, resumed: true };
    await this.prisma.mandateRequest.updateMany({
      where: { applicationId: app.id, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    const row = await this.prisma.mandateRequest.create({
      data: {
        applicationId: app.id,
        kind: input.kind,
        bankMasked,
        maxAmountMinor: BigInt(input.maxAmountMinor),
      },
    });
    const s = await this.mandate.create({
      kind: input.kind,
      applicationRef: app.reference,
      maxAmountMinor: Number(input.maxAmountMinor),
      bankMasked,
      returnUrl: this.returnUrl(app, 'mandate', row.id),
    });
    await this.prisma.mandateRequest.update({
      where: { id: row.id },
      data: { providerRef: s.providerRef },
    });
    await this.audited(userId, 'mandate.requested', app.id, ctx, {
      mandateId: row.id,
      kind: input.kind,
    });
    return { id: row.id, status: row.status, authUrl: s.authUrl, simulated: s.simulated };
  }

  async applyMandate(
    row: { id: string; status: import('../../generated/prisma/client').MandateStatus },
    to: import('../../generated/prisma/client').MandateStatus,
  ): Promise<boolean> {
    if (row.status === to || !canMove(MANDATE_TRANSITIONS, row.status, to)) return false;
    const r = await this.prisma.mandateRequest.updateMany({
      where: { id: row.id, status: row.status },
      data: { status: to },
    });
    return r.count === 1;
  }

  async returnMandate(userId: string, appId: string, mid: string, hint: StepHint, ctx: Ctx) {
    const { app } = await this.mine(userId, appId);
    const row = await this.prisma.mandateRequest.findFirst({
      where: { id: mid, applicationId: app.id },
    });
    if (!row) throw new NotFoundException();
    if (row.status === 'PENDING' || row.status === 'REGISTERED') {
      const st = await this.mandate.status(
        row.providerRef ?? '',
        this.mandate.isSimulator ? hint : undefined,
      );
      if (st.status !== 'PENDING' && (await this.applyMandate(row, st.status)))
        await this.audited(userId, `mandate.${st.status.toLowerCase()}`, app.id, ctx, {
          mandateId: mid,
        });
    }
    const fresh = await this.prisma.mandateRequest.findUniqueOrThrow({ where: { id: mid } });
    return { id: fresh.id, status: fresh.status, bankMasked: fresh.bankMasked };
  }

  async cancelMandate(userId: string, appId: string, mid: string, ctx: Ctx) {
    const { app } = await this.mine(userId, appId);
    const row = await this.prisma.mandateRequest.findFirst({
      where: { id: mid, applicationId: app.id },
    });
    if (!row) throw new NotFoundException();
    if (row.providerRef && (row.status === 'ACTIVE' || row.status === 'REGISTERED'))
      await this.mandate.cancel(row.providerRef);
    if (!(await this.applyMandate(row, 'CANCELLED')) && row.status !== 'CANCELLED')
      throw new ConflictException(`A ${row.status.toLowerCase()} mandate cannot be cancelled`);
    await this.audited(userId, 'mandate.cancelled', app.id, ctx, { mandateId: mid });
    return { id: mid, status: 'CANCELLED' };
  }

  // ───────── admin (masked only) ─────────

  async adminJourney(appId: string, actorId: string, ctx: Ctx) {
    const app = await this.prisma.application.findUnique({ where: { id: appId } });
    if (!app) throw new NotFoundException();
    await this.audit.record({
      actorId,
      action: 'journey.admin_viewed',
      entityType: 'application',
      entityId: app.id,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return this.journey(app, false);
  }

  async adminKycList(q: { status?: KycStatus; kind?: KycKind; page: number; pageSize: number }) {
    const where = { status: q.status, kind: q.kind };
    const [rows, total] = await Promise.all([
      this.prisma.kycRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.kycRecord.count({ where }),
    ]);
    return {
      data: rows.map((r) => ({ ...this.kycView(r, false), applicationId: r.applicationId })),
      meta: { page: q.page, pageSize: q.pageSize, total },
    };
  }
}
