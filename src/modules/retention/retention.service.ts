import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { STORAGE_PORT, StoragePort } from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';

const BATCH = 5000;
const MAX_BATCHES = 20; // per category per run: bounded work, the next run continues
const DAY = 86_400_000;

interface Rule {
  key: string;
  /** setting that sets the age, or a fixed number of days */
  days: string | number;
  count: (cutoff: Date) => Promise<number>;
  /** Deletes/erases one batch inside the purge transaction; returns rows affected. */
  purge: (
    cutoff: Date,
    tx: { $executeRawUnsafe: (q: string, ...a: unknown[]) => Promise<number> },
  ) => Promise<number>;
}

/**
 * Enforces the retention schedule. Evidence that must outlive these windows (audit log, consent records, commission ledger,
 * lead/application events, conversion and attribution records) is deliberately NOT here: it is retained for statutory periods
 * and archived off-box, never auto-deleted. A legal hold stops everything.
 */
@Injectable()
export class RetentionService implements OnModuleInit {
  private readonly rules: Rule[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
  ) {
    const p = prisma;
    this.rules = [
      {
        key: 'otp_challenges',
        days: 1,
        count: (c) => p.otpChallenge.count({ where: { createdAt: { lt: c } } }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM otp_challenges WHERE id IN (SELECT id FROM otp_challenges WHERE created_at < $1 LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'password_reset_tokens',
        days: 7,
        count: (c) => p.passwordResetToken.count({ where: { expiresAt: { lt: c } } }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM password_reset_tokens WHERE id IN (SELECT id FROM password_reset_tokens WHERE expires_at < $1 LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'idempotency_keys',
        days: 7,
        count: (c) => p.idempotencyKey.count({ where: { createdAt: { lt: c } } }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM idempotency_keys WHERE key IN (SELECT key FROM idempotency_keys WHERE created_at < $1 LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'click_events',
        days: 'retention.click_days',
        count: (c) => p.clickEvent.count({ where: { occurredAt: { lt: c } } }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM click_events WHERE id IN (SELECT id FROM click_events WHERE occurred_at < $1 ORDER BY id LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'authentication_events',
        days: 'retention.auth_event_days',
        count: (c) => p.authenticationEvent.count({ where: { createdAt: { lt: c } } }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM authentication_events WHERE id IN (SELECT id FROM authentication_events WHERE created_at < $1 LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'notification_logs',
        days: 'retention.notification_log_days',
        count: (c) =>
          p.notificationLog.count({
            where: { createdAt: { lt: c }, status: { in: ['SENT', 'SKIPPED', 'DEAD'] } },
          }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM notification_logs WHERE id IN (SELECT id FROM notification_logs WHERE created_at < $1 AND status IN ('SENT','SKIPPED','DEAD') LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'webhook_events',
        days: 'retention.webhook_event_days',
        count: (c) => p.webhookEvent.count({ where: { receivedAt: { lt: c } } }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM webhook_events WHERE id IN (SELECT id FROM webhook_events WHERE received_at < $1 LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'jobs_finished',
        days: 'retention.job_success_days',
        count: (c) => p.job.count({ where: { status: 'SUCCEEDED', finishedAt: { lt: c } } }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM background_job_records WHERE id IN (SELECT id FROM background_job_records WHERE status = 'SUCCEEDED' AND finished_at < $1 LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'jobs_dead',
        days: 'retention.job_dead_days',
        count: (c) => p.job.count({ where: { status: 'DEAD', finishedAt: { lt: c } } }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM background_job_records WHERE id IN (SELECT id FROM background_job_records WHERE status = 'DEAD' AND finished_at < $1 LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'sessions',
        days: 'retention.session_days',
        count: (c) =>
          p.userSession.count({
            where: { OR: [{ revokedAt: { lt: c } }, { expiresAt: { lt: c } }] },
          }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM user_sessions WHERE id IN (SELECT id FROM user_sessions WHERE revoked_at < $1 OR expires_at < $1 LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'lead_personal_data',
        days: 'retention.lead_pii_days',
        count: async (c) =>
          Number(
            (
              await p.$queryRaw<
                { n: bigint }[]
              >`SELECT count(*)::bigint AS n FROM leads l WHERE l.status IN ('CLOSED','LOST','INVALID','DUPLICATE') AND l.updated_at < ${c} AND l.phone_encrypted <> 'deleted'
                AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.lead_id = l.id) AND NOT EXISTS (SELECT 1 FROM conversion_events cv WHERE cv.lead_id = l.id)`
            )[0]?.n ?? 0,
          ),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `UPDATE leads SET name = 'Deleted', phone_encrypted = 'deleted', phone_last4 = '0000', phone_hash = 'purged:' || id::text, email_encrypted = NULL, city = NULL
           WHERE id IN (SELECT l.id FROM leads l WHERE l.status IN ('CLOSED','LOST','INVALID','DUPLICATE') AND l.updated_at < $1 AND l.phone_encrypted <> 'deleted'
             AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.lead_id = l.id) AND NOT EXISTS (SELECT 1 FROM conversion_events c WHERE c.lead_id = l.id) LIMIT ${BATCH})`,
            c,
          ),
      },
      // Wave 2 (agent D): expired customer-facing working data. Offers and chat messages are append-only; run() sets the purge flag.
      {
        key: 'application_drafts_expired',
        days: 0,
        count: (c) => p.loanApplicationDraft.count({ where: { expiresAt: { lt: c } } }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM loan_application_drafts WHERE id IN (SELECT id FROM loan_application_drafts WHERE expires_at < $1 LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'eligibility_requests_expired',
        days: 0,
        count: (c) => p.eligibilityRequest.count({ where: { expiresAt: { lt: c } } }),
        purge: async (c, tx) => {
          // A request a live draft still points at (via its offer) is kept until the draft itself expires.
          const free = `SELECT r.id FROM eligibility_requests r WHERE r.expires_at < $1 AND NOT EXISTS (SELECT 1 FROM loan_application_drafts d JOIN eligibility_offers o ON o.id = d.offer_id WHERE o.request_id = r.id) LIMIT ${BATCH}`;
          await tx.$executeRawUnsafe(
            `DELETE FROM eligibility_offers WHERE request_id IN (${free})`,
            c,
          );
          return tx.$executeRawUnsafe(`DELETE FROM eligibility_requests WHERE id IN (${free})`, c);
        },
      },
      {
        key: 'insurance_quote_requests_expired',
        days: 0,
        count: (c) => p.insuranceQuoteRequest.count({ where: { expiresAt: { lt: c } } }),
        purge: (c, tx) =>
          tx.$executeRawUnsafe(
            `DELETE FROM insurance_quote_requests WHERE id IN (SELECT id FROM insurance_quote_requests WHERE expires_at < $1 LIMIT ${BATCH})`,
            c,
          ),
      },
      {
        key: 'chat_sessions_expired',
        days: 0,
        count: (c) => p.chatSession.count({ where: { expiresAt: { lt: c } } }),
        purge: async (c, tx) => {
          await tx.$executeRawUnsafe(
            `DELETE FROM chat_messages WHERE session_id IN (SELECT id FROM chat_sessions WHERE expires_at < $1 LIMIT ${BATCH})`,
            c,
          );
          return tx.$executeRawUnsafe(
            `DELETE FROM chat_sessions WHERE id IN (SELECT id FROM chat_sessions WHERE expires_at < $1 LIMIT ${BATCH})`,
            c,
          );
        },
      },
    ];
  }

  onModuleInit(): void {
    this.jobs.register(
      'retention.purge',
      async () => {
        await this.run('SYSTEM');
      },
      { recurringMs: DAY },
    );
  }

  private async cutoff(r: Rule, now: number): Promise<Date> {
    const days = typeof r.days === 'number' ? r.days : await this.settings.get<number>(r.days);
    return new Date(now - days * DAY);
  }

  /** What a run would remove right now. Read-only. */
  async preview() {
    const hold = await this.settings.get<boolean>('retention.legal_hold');
    const now = Date.now();
    const rows = [];
    for (const r of this.rules) {
      const c = await this.cutoff(r, now);
      rows.push({
        category: r.key,
        olderThan: c.toISOString(),
        eligible: await r.count(c),
        rule: typeof r.days === 'number' ? `${r.days} days (fixed)` : r.days,
      });
    }
    return {
      legalHold: hold,
      willRun: !hold,
      categories: rows,
      notPurgedHere: [
        'audit_logs',
        'consent_records',
        'commission_ledger',
        'lead_events',
        'application_events',
        'conversion_events',
        'attribution_records',
        'payout_*',
      ],
    };
  }

  async run(actor: 'SYSTEM' | string): Promise<Record<string, number> | { skipped: 'LEGAL_HOLD' }> {
    if (await this.settings.get<boolean>('retention.legal_hold')) {
      await this.audit.record({ actorType: 'SYSTEM', action: 'retention.skipped_legal_hold' });
      return { skipped: 'LEGAL_HOLD' };
    }
    const now = Date.now();
    const result: Record<string, number> = {};
    for (const r of this.rules) {
      const cutoff = await this.cutoff(r, now);
      let total = 0;
      for (let i = 0; i < MAX_BATCHES; i++) {
        // the opt-in flag exists only inside this transaction; it is what lets the append-only triggers allow DELETE
        const n = await this.prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL app.retention_purge = 'on'`);
          return r.purge(cutoff, tx as never);
        });
        total += n;
        if (n < BATCH) break;
      }
      result[r.key] = total;
    }
    result.import_jobs = await this.purgeImportsExports(
      new Date(now - (await this.settings.get<number>('retention.import_export_days')) * DAY),
    );
    await this.audit.record({
      actorId: actor === 'SYSTEM' ? null : actor,
      actorType: actor === 'SYSTEM' ? 'SYSTEM' : 'USER',
      action: 'retention.purged',
      metadata: result,
    });
    return result;
  }

  private async purgeImportsExports(cutoff: Date): Promise<number> {
    let n = 0;
    const imports = await this.prisma.importJob.findMany({
      where: {
        createdAt: { lt: cutoff },
        status: { notIn: ['UPLOADED', 'VALIDATING', 'COMMITTING'] },
      },
      take: 500,
    });
    for (const j of imports) {
      await this.storage.delete(j.storageKey).catch(() => undefined);
      await this.prisma.importJob.delete({ where: { id: j.id } });
      n++;
    }
    const exps = await this.prisma.exportJob.findMany({
      where: { createdAt: { lt: cutoff }, status: { in: ['COMPLETED', 'EXPIRED', 'FAILED'] } },
      take: 500,
    });
    for (const e of exps) {
      if (e.storageKey) await this.storage.delete(e.storageKey).catch(() => undefined);
      await this.prisma.exportJob.delete({ where: { id: e.id } });
      n++;
    }
    return n;
  }
}
