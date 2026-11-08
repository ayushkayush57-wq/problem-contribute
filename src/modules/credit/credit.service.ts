import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { CryptoService, sha256Hex } from '../../common/crypto/crypto.service';
import { normalizePhone } from '../../common/crypto/pii.service';
import { maskName, maskPan, PAN_RE } from '../../common/utils/mask';
import { publicId } from '../../common/utils/ids';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import {
  bandFor,
  CanonicalCreditReport,
  CREDIT_BUREAU_PORT,
  CreditBureauPort,
  CreditPullIdentity,
  SCORE_BANDS,
  ScoreBand,
} from '../../integrations/credit/credit.port';
import { AuditService } from '../audit/audit.service';
import {
  CREDIT_CONSENT_DEV_TEXT,
  CREDIT_CONSENT_PURPOSE,
  currentConsentText,
} from '../consent/dev-consent';
import { ConsentService } from '../consent/consent.service';
import { SettingsService } from '../settings/settings.service';
import {
  buildPlan,
  computeFactors,
  DISPUTE_GUIDE,
  FACTOR_WEIGHTS,
  FactorView,
  MODEL_VERSION,
  SimAction,
  SimInputError,
  simulateScore,
} from './credit.model';

interface Ctx {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

interface StoredPayload {
  identity: CreditPullIdentity;
  report: CanonicalCreditReport;
}

const DAY = 86_400_000;
export const CREDIT_MONITOR_QUEUE = 'credit.monitor';
export const CREDIT_REMINDER_QUEUE = 'credit.reminder';
const SCORE_DROP_ALERT_POINTS = 15;

export interface PullInput {
  pan: string;
  dob: string; // YYYY-MM-DD
  name?: string;
}

@Injectable()
export class CreditService implements OnModuleInit {
  private readonly log = new Logger(CreditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly consent: ConsentService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
    @Inject(CREDIT_BUREAU_PORT) private readonly bureau: CreditBureauPort,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.jobs.register(
      CREDIT_MONITOR_QUEUE,
      async () => {
        await this.runMonitoring();
      },
      { recurringMs: DAY },
    );
    this.jobs.register<{ customerId: string; actionId: string; title: string }>(
      CREDIT_REMINDER_QUEUE,
      async (p) => this.deliverReminder(p),
    );
  }

  // ───────── lookups ─────────

  async customerOf(userId: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  private async intervalDays(): Promise<number> {
    return this.settings.get<number>('credit.min_pull_interval_days');
  }

  private async activeConsent(customerId: string) {
    const cur = await this.consent.currentVersion(CREDIT_CONSENT_PURPOSE);
    if (!cur) return null;
    const c = await this.prisma.creditConsent.findFirst({
      where: { customerId, purpose: CREDIT_CONSENT_PURPOSE, withdrawnAt: null },
      orderBy: { grantedAt: 'desc' },
    });
    // Consent to an older text version does not count.
    return c && c.textVersion === `v${cur.version}` ? c : null;
  }

  private latestReport(customerId: string) {
    return this.prisma.creditReport.findFirst({
      where: { customerId },
      orderBy: { fetchedAt: 'desc' },
    });
  }

  private open(enc: string): StoredPayload {
    return JSON.parse(this.crypto.decrypt(enc)) as StoredPayload;
  }

  // ───────── consent ─────────

  async consentState(userId: string) {
    const c = await this.customerOf(userId);
    const text = await currentConsentText(
      this.consent,
      this.env,
      CREDIT_CONSENT_PURPOSE,
      CREDIT_CONSENT_DEV_TEXT,
    );
    const active = await this.activeConsent(c.id);
    const last = await this.prisma.consentRecord.findFirst({
      where: {
        subjectType: 'USER',
        subjectId: userId,
        version: { purpose: CREDIT_CONSENT_PURPOSE },
      },
      orderBy: { createdAt: 'desc' },
    });
    return {
      purpose: CREDIT_CONSENT_PURPOSE,
      active: !!active,
      grantedAt: active?.grantedAt ?? null,
      declined: !active && last?.granted === false,
      bureau: this.bureau.bureau,
      simulated: this.bureau.isSimulator,
      text: { version: text.version, text: text.text },
    };
  }

  async setConsent(userId: string, granted: boolean, version: number, ctx: Ctx) {
    const c = await this.customerOf(userId);
    const cur = await currentConsentText(
      this.consent,
      this.env,
      CREDIT_CONSENT_PURPOSE,
      CREDIT_CONSENT_DEV_TEXT,
    );
    if (cur.version !== version)
      throw new ConflictException({
        message: 'Consent text has changed',
        currentVersion: cur.version,
      });
    if (!granted) {
      // Decline path: recorded, nothing is pulled. Declining while consent is active acts as a withdrawal.
      if (await this.activeConsent(c.id)) return this.withdraw(userId, ctx);
      await this.consent.record('USER', userId, CREDIT_CONSENT_PURPOSE, false, 'WEB', ctx);
      await this.audit.record({
        actorId: userId,
        action: 'credit.consent_declined',
        entityType: 'customer',
        entityId: c.id,
        metadata: { version },
        ip: ctx.ip,
        requestId: ctx.requestId,
      });
      return { active: false, declined: true };
    }
    const existing = await this.activeConsent(c.id);
    if (existing) return { active: true, declined: false, grantedAt: existing.grantedAt };
    const created = await this.prisma.creditConsent.create({
      data: {
        customerId: c.id,
        bureau: this.bureau.bureau,
        purpose: CREDIT_CONSENT_PURPOSE,
        textVersion: `v${cur.version}`,
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        artefact: {
          consentVersionId: cur.id,
          textHash: sha256Hex(cur.text),
          explicit: true,
          softPullOnly: true,
        },
      },
    });
    await this.consent.record('USER', userId, CREDIT_CONSENT_PURPOSE, true, 'WEB', ctx);
    await this.audit.record({
      actorId: userId,
      action: 'credit.consent_granted',
      entityType: 'credit_consent',
      entityId: created.id,
      metadata: { version: cur.version, bureau: this.bureau.bureau },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return { active: true, declined: false, grantedAt: created.grantedAt };
  }

  /** Withdraws consent and deletes stored bureau data per the retention policy (default: immediately). */
  async withdraw(userId: string, ctx: Ctx) {
    const c = await this.customerOf(userId);
    const days = await this.settings.get<number>('credit.withdrawal_retention_days');
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const r = await tx.creditConsent.updateMany({
        where: { customerId: c.id, withdrawnAt: null },
        data: { withdrawnAt: now },
      });
      if (days === 0) await this.purgeCustomerData(tx, c.id);
      else
        await tx.creditReport.updateMany({
          where: { customerId: c.id },
          data: { expiresAt: new Date(now.getTime() + days * DAY) },
        });
      return r.count;
    });
    await this.consent.record('USER', userId, CREDIT_CONSENT_PURPOSE, false, 'WEB', ctx);
    await this.audit.record({
      actorId: userId,
      action: 'credit.consent_withdrawn',
      entityType: 'customer',
      entityId: c.id,
      metadata: { consentsWithdrawn: result, retentionDays: days, deleted: days === 0 },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return { active: false, declined: false, dataDeleted: days === 0, retentionDays: days };
  }

  /** Reports, score history and alerts. Snapshots are append-only, so the purge flag is set for this transaction. */
  private async purgeCustomerData(tx: Prisma.TransactionClient, customerId: string) {
    await tx.$executeRaw`SELECT set_config('app.retention_purge', 'on', true)`;
    await tx.creditReport.deleteMany({ where: { customerId } });
    await tx.creditScoreSnapshot.deleteMany({ where: { customerId } });
    await tx.creditAlert.deleteMany({ where: { customerId } });
  }

  // ───────── pull / read ─────────

  private validateIdentity(input: PullInput, fullName: string | null) {
    const pan = input.pan.trim().toUpperCase();
    if (!PAN_RE.test(pan))
      throw new BadRequestException('Enter a valid PAN (for example ABCDE1234F)');
    const dob = new Date(`${input.dob}T00:00:00Z`);
    const age = (Date.now() - dob.getTime()) / (365.25 * DAY);
    if (Number.isNaN(dob.getTime()) || age < 18 || age > 100)
      throw new BadRequestException('Enter a valid date of birth (18 years or older)');
    const name = (input.name ?? fullName ?? '').trim();
    if (name.length < 2) throw new BadRequestException('Your name is required');
    return { pan, dob: input.dob, name };
  }

  async pull(userId: string, input: PullInput, ctx: Ctx) {
    const c = await this.customerOf(userId);
    if (!(await this.activeConsent(c.id)))
      throw new ForbiddenException({
        message: 'Credit report consent is required before a soft pull',
        reason: 'CONSENT_REQUIRED',
      });
    const id = this.validateIdentity(input, c.fullName);
    await this.assertPullAllowed(c.id);
    const mobile = normalizePhone(this.crypto.decrypt(c.phoneEncrypted));
    const identity: CreditPullIdentity = { ...id, mobile };
    const report = await this.fetchAndStore(c.id, identity, 'CUSTOMER');
    await this.audit.record({
      actorId: userId,
      action: 'credit.report_pulled',
      entityType: 'customer',
      entityId: c.id,
      metadata: {
        bureau: report.bureau,
        simulated: report.simulated,
        band: bandFor(report.score),
        softPull: true,
      },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return this.getReport(userId, ctx, true);
  }

  private async assertPullAllowed(customerId: string) {
    const [days, force, last] = await Promise.all([
      this.intervalDays(),
      this.settings.get<boolean>('credit.force_refresh_allowed'),
      this.latestReport(customerId),
    ]);
    if (!last || force) return;
    const next = new Date(last.fetchedAt.getTime() + days * DAY);
    if (next.getTime() > Date.now())
      throw new ConflictException({
        message: `You can refresh your report once every ${days} days`,
        reason: 'REPORT_TOO_RECENT',
        nextEligibleAt: next.toISOString(),
      });
  }

  /** Pulls from the bureau and stores report + snapshot. Serialised per customer by an advisory lock. */
  private async fetchAndStore(
    customerId: string,
    identity: CreditPullIdentity,
    by: 'CUSTOMER' | 'MONITOR',
  ): Promise<CanonicalCreditReport> {
    const seq = await this.prisma.creditReport.count({ where: { customerId } });
    const report = await this.bureau.pull(identity, {
      refreshSeq: seq,
      softPull: true,
      idempotencyKey: `credit:${customerId}:${seq}`,
    });
    if (!Number.isInteger(report.score) || report.score < 300 || report.score > 900)
      throw new HttpException('The bureau returned an invalid score', HttpStatus.BAD_GATEWAY);
    const retention = await this.settings.get<number>('credit.report_retention_days');
    const consent = await this.activeConsent(customerId);
    if (!consent)
      throw new ForbiddenException({
        message: 'Consent is not active',
        reason: 'CONSENT_REQUIRED',
      });
    const factors = computeFactors(report);
    const payload: StoredPayload = { identity, report };
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'credit:' + customerId}))`;
      if (by === 'CUSTOMER') {
        // Re-check inside the lock: two concurrent pulls must not both succeed.
        const [days, force, last] = await Promise.all([
          this.intervalDays(),
          this.settings.get<boolean>('credit.force_refresh_allowed'),
          tx.creditReport.findFirst({ where: { customerId }, orderBy: { fetchedAt: 'desc' } }),
        ]);
        if (last && !force && last.fetchedAt.getTime() + days * DAY > Date.now())
          throw new ConflictException({
            message: `You can refresh your report once every ${days} days`,
            reason: 'REPORT_TOO_RECENT',
            nextEligibleAt: new Date(last.fetchedAt.getTime() + days * DAY).toISOString(),
          });
      }
      const now = new Date();
      await tx.creditReport.create({
        data: {
          publicId: publicId('crp'),
          customerId,
          consentId: consent.id,
          bureau: report.bureau,
          mode: this.bureau.isSimulator ? 'SIMULATOR' : 'LIVE',
          score: report.score,
          scoreBand: bandFor(report.score),
          payloadEncrypted: this.crypto.encrypt(JSON.stringify(payload)),
          factors: factors as unknown as Prisma.InputJsonValue,
          softPull: true,
          fetchedAt: now,
          expiresAt: new Date(now.getTime() + retention * DAY),
        },
      });
      await tx.creditScoreSnapshot.create({
        data: { customerId, bureau: report.bureau, score: report.score, at: now },
      });
    });
    return report;
  }

  /** Decrypted for the owner only. PAN is masked; the unmasked value never leaves the encrypted payload. */
  async getReport(userId: string, ctx: Ctx, skipAudit = false) {
    const c = await this.customerOf(userId);
    if (!(await this.activeConsent(c.id)))
      throw new ForbiddenException({
        message: 'Credit consent is not active',
        reason: 'CONSENT_REQUIRED',
      });
    const row = await this.latestReport(c.id);
    if (!row) throw new NotFoundException({ message: 'No report yet', reason: 'NO_REPORT' });
    const { identity, report } = this.open(row.payloadEncrypted);
    if (!skipAudit)
      await this.audit.record({
        actorId: userId,
        action: 'credit.report_viewed',
        entityType: 'credit_report',
        entityId: row.id,
        ip: ctx.ip,
        requestId: ctx.requestId,
      });
    const days = await this.intervalDays();
    return {
      id: row.publicId,
      bureau: row.bureau,
      mode: row.mode,
      simulated: report.simulated,
      softPull: row.softPull,
      fetchedAt: row.fetchedAt,
      expiresAt: row.expiresAt,
      nextEligiblePullAt: new Date(row.fetchedAt.getTime() + days * DAY),
      score: report.score,
      band: bandFor(report.score),
      bandLabel: SCORE_BANDS.find((b) => b.band === bandFor(report.score))!.label,
      identity: { name: maskName(identity.name), panMasked: maskPan(identity.pan) },
      report: {
        accounts: report.accounts,
        enquiries: report.enquiries,
        paymentHistory: report.paymentHistory,
        utilisation: report.utilisation,
        ageOfCredit: report.ageOfCredit,
        dues: report.dues,
      },
      factors: row.factors as unknown as FactorView[],
      modelVersion: MODEL_VERSION,
    };
  }

  async history(userId: string) {
    const c = await this.customerOf(userId);
    const rows = await this.prisma.creditScoreSnapshot.findMany({
      where: { customerId: c.id },
      orderBy: { at: 'asc' },
      take: 60,
    });
    return rows.map((r) => ({
      at: r.at,
      score: r.score,
      band: bandFor(r.score),
      bureau: r.bureau,
    }));
  }

  /** Static explainer: factor weights, bands, dispute guide. No personal data. */
  guide() {
    return {
      weights: FACTOR_WEIGHTS,
      bands: SCORE_BANDS,
      weightsNote:
        'Weights are approximate, commonly cited ranges for explanation. Each bureau uses its own proprietary model.',
      softPull:
        'A soft pull shows you your own report and does not lower your score or appear to lenders as a credit application.',
      dispute: DISPUTE_GUIDE,
      modelVersion: MODEL_VERSION,
    };
  }

  // ───────── what-if / plan ─────────

  private async latestOpened(userId: string) {
    const c = await this.customerOf(userId);
    if (!(await this.activeConsent(c.id)))
      throw new ForbiddenException({
        message: 'Credit consent is not active',
        reason: 'CONSENT_REQUIRED',
      });
    const row = await this.latestReport(c.id);
    if (!row) throw new NotFoundException({ message: 'No report yet', reason: 'NO_REPORT' });
    return { c, row, ...this.open(row.payloadEncrypted) };
  }

  async simulate(userId: string, actions: SimAction[]) {
    const { report } = await this.latestOpened(userId);
    try {
      return { ...simulateScore(report, actions), simulated: report.simulated };
    } catch (e) {
      if (e instanceof SimInputError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  async plan(userId: string) {
    const { report } = await this.latestOpened(userId);
    return {
      label: 'ESTIMATE',
      modelVersion: MODEL_VERSION,
      simulated: report.simulated,
      actions: buildPlan(report),
    };
  }

  async scheduleReminder(userId: string, actionId: string, inDays: number) {
    const { c, report } = await this.latestOpened(userId);
    const action = buildPlan(report).find((a) => a.id === actionId);
    if (!action) throw new NotFoundException('That action is not in your plan');
    const runAt = new Date(Date.now() + inDays * DAY);
    await this.jobs.enqueue(
      CREDIT_REMINDER_QUEUE,
      { customerId: c.id, actionId, title: action.title },
      {
        runAt,
        dedupeKey: `credit-reminder:${c.id}:${actionId}:${runAt.toISOString().slice(0, 10)}`,
      },
    );
    return { actionId, remindAt: runAt };
  }

  private async deliverReminder(p: { customerId: string; actionId: string; title: string }) {
    const c = await this.prisma.customer.findUnique({ where: { id: p.customerId } });
    if (!c || c.anonymizedAt || !(await this.activeConsent(c.id))) return;
    await this.prisma.inAppNotification.create({
      data: {
        userId: c.userId,
        kind: 'credit.reminder',
        title: 'Credit improvement reminder',
        body: p.title,
        link: '/account/credit',
      },
    });
  }

  // ───────── alerts ─────────

  async alerts(userId: string) {
    const c = await this.customerOf(userId);
    const rows = await this.prisma.creditAlert.findMany({
      where: { customerId: c.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((a) => ({
      id: a.id,
      kind: a.kind,
      payload: a.payload,
      readAt: a.readAt,
      createdAt: a.createdAt,
    }));
  }

  async markAlertRead(userId: string, alertId: string) {
    const c = await this.customerOf(userId);
    const r = await this.prisma.creditAlert.updateMany({
      where: { id: alertId, customerId: c.id, readAt: null },
      data: { readAt: new Date() },
    });
    const exists =
      r.count > 0 ||
      (await this.prisma.creditAlert.count({ where: { id: alertId, customerId: c.id } })) > 0;
    if (!exists) throw new NotFoundException();
    return { ok: true };
  }

  // ───────── eligibility hook ─────────

  /** Band only when consent is active AND the latest report is fresh. Otherwise null: never guess a band. */
  async creditScoreBandFor(customerId: string): Promise<ScoreBand | null> {
    if (!(await this.activeConsent(customerId))) return null;
    const row = await this.latestReport(customerId);
    if (!row?.score) return null;
    const days = await this.intervalDays();
    if (row.fetchedAt.getTime() < Date.now() - days * DAY) return null;
    return bandFor(row.score);
  }

  // ───────── monitoring ─────────

  /** Daily job: refresh customers whose latest report is older than the interval; purge expired data. */
  async runMonitoring(): Promise<{ refreshed: number; failed: number; purged: number }> {
    let refreshed = 0;
    let failed = 0;
    if (await this.settings.get<boolean>('credit.monitoring_enabled')) {
      const days = await this.intervalDays();
      const due = await this.prisma.creditConsent.findMany({
        where: { withdrawnAt: null, purpose: CREDIT_CONSENT_PURPOSE },
        select: { customerId: true },
        distinct: ['customerId'],
        take: 500,
      });
      for (const { customerId } of due) {
        const last = await this.latestReport(customerId);
        if (!last || last.fetchedAt.getTime() > Date.now() - days * DAY) continue;
        try {
          if (await this.refreshCustomer(customerId)) refreshed++;
        } catch (e) {
          failed++;
          // Never log identity data; the customer id is an opaque uuid.
          this.log.warn(
            `credit monitor failed for ${customerId}: ${e instanceof Error ? e.name : 'error'}`,
          );
        }
      }
    }
    const purged = await this.purgeExpired();
    return { refreshed, failed, purged };
  }

  /** Re-pulls using the identity kept in the previous encrypted report, then raises alerts for meaningful changes. */
  async refreshCustomer(customerId: string): Promise<boolean> {
    if (!(await this.activeConsent(customerId))) return false;
    const prev = await this.latestReport(customerId);
    if (!prev) return false;
    const before = this.open(prev.payloadEncrypted);
    const after = await this.fetchAndStore(customerId, before.identity, 'MONITOR');
    await this.raiseAlerts(customerId, before.report, after);
    return true;
  }

  private async raiseAlerts(
    customerId: string,
    before: CanonicalCreditReport,
    after: CanonicalCreditReport,
  ) {
    const alerts: { kind: string; payload: Prisma.InputJsonValue; title: string; body: string }[] =
      [];
    const drop = before.score - after.score;
    if (drop >= SCORE_DROP_ALERT_POINTS)
      alerts.push({
        kind: 'SCORE_DROP',
        payload: { from: before.score, to: after.score, points: drop },
        title: 'Your credit score dropped',
        body: `Your score fell by ${drop} points. Open your report to see what changed.`,
      });
    const knownEnq = new Set(before.enquiries.map((e) => `${e.id}|${e.date}`));
    const newEnq = after.enquiries.filter((e) => !knownEnq.has(`${e.id}|${e.date}`));
    if (newEnq.length)
      alerts.push({
        kind: 'NEW_ENQUIRY',
        payload: { count: newEnq.length, purposes: newEnq.map((e) => e.purpose) },
        title: 'New credit enquiry on your report',
        body: `${newEnq.length} new enquiry on your report. If you did not apply for credit, review it.`,
      });
    const knownAcc = new Set(before.accounts.map((a) => a.id));
    const newAcc = after.accounts.filter((a) => !knownAcc.has(a.id));
    if (newAcc.length)
      alerts.push({
        kind: 'NEW_ACCOUNT',
        payload: { count: newAcc.length, types: newAcc.map((a) => a.type) },
        title: 'New account on your credit report',
        body: 'A new account appeared on your report. If it is not yours, see the dispute guide.',
      });
    if (!alerts.length) return;
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    await this.prisma.$transaction([
      this.prisma.creditAlert.createMany({
        data: alerts.map((a) => ({ customerId, kind: a.kind, payload: a.payload })),
      }),
      this.prisma.inAppNotification.createMany({
        data: alerts.map((a) => ({
          userId: c.userId,
          kind: `credit.${a.kind.toLowerCase()}`,
          title: a.title,
          body: a.body,
          link: '/account/credit',
        })),
      }),
    ]);
  }

  /** Expired reports; then score history and alerts of customers who no longer have consent or any report. */
  async purgeExpired(): Promise<number> {
    const hold = await this.settings.get<boolean>('retention.legal_hold');
    if (hold) return 0;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.retention_purge', 'on', true)`;
      const r = await tx.creditReport.deleteMany({ where: { expiresAt: { lt: new Date() } } });
      const orphans = await tx.$queryRaw<{ id: string }[]>`
        SELECT c.id::text AS id FROM customers c
        WHERE (EXISTS (SELECT 1 FROM credit_score_snapshots s WHERE s.customer_id = c.id)
            OR EXISTS (SELECT 1 FROM credit_alerts a WHERE a.customer_id = c.id))
          AND NOT EXISTS (SELECT 1 FROM credit_reports r WHERE r.customer_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM credit_consents k WHERE k.customer_id = c.id AND k.withdrawn_at IS NULL)`;
      for (const o of orphans) {
        await tx.creditScoreSnapshot.deleteMany({ where: { customerId: o.id } });
        await tx.creditAlert.deleteMany({ where: { customerId: o.id } });
      }
      return r.count;
    });
  }

  // ───────── admin (masked) ─────────

  async adminSummary(customerPublicId: string, actorId: string, ctx: Ctx) {
    const c = await this.prisma.customer.findUnique({ where: { publicId: customerPublicId } });
    if (!c) throw new NotFoundException();
    const [consent, row] = await Promise.all([this.activeConsent(c.id), this.latestReport(c.id)]);
    await this.audit.record({
      actorId,
      action: 'credit.admin_viewed',
      entityType: 'customer',
      entityId: c.id,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return {
      customerId: c.publicId,
      consentActive: !!consent,
      consentGrantedAt: consent?.grantedAt ?? null,
      report: row
        ? {
            id: row.publicId,
            bureau: row.bureau,
            mode: row.mode,
            simulated: row.mode === 'SIMULATOR',
            score: row.score,
            band: row.scoreBand,
            fetchedAt: row.fetchedAt,
            factors: row.factors,
          }
        : null,
    };
  }

  async adminList(page: number, pageSize: number) {
    const [rows, total] = await Promise.all([
      this.prisma.creditReport.findMany({
        orderBy: { fetchedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          publicId: true,
          bureau: true,
          mode: true,
          scoreBand: true,
          fetchedAt: true,
          expiresAt: true,
          customer: { select: { publicId: true } },
        },
      }),
      this.prisma.creditReport.count(),
    ]);
    return {
      data: rows.map((r) => ({
        id: r.publicId,
        customerId: r.customer.publicId,
        bureau: r.bureau,
        simulated: r.mode === 'SIMULATOR',
        band: r.scoreBand,
        fetchedAt: r.fetchedAt,
        expiresAt: r.expiresAt,
      })),
      meta: { page, pageSize, total },
    };
  }
}
