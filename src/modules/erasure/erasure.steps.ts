import { Prisma } from '../../generated/prisma/client';

/**
 * One entry per customer-data store. Each step runs in its own transaction; a dry run runs the very same code and
 * rolls the transaction back, so the reported counts are exact. Steps are idempotent: a second run finds nothing
 * left to erase. Outcomes carry counts and reasons only, never personal data.
 */
export interface StepContext {
  customerId: string;
  userId: string;
  leadIds: string[];
  decrypt: (v: string) => string;
  creditPurge: (tx: Prisma.TransactionClient, customerId: string) => Promise<void>;
}

export type StepStatus = 'ERASED' | 'RETAINED' | 'NOTHING';
export interface StepOutcome {
  status: StepStatus;
  counts: Record<string, number>;
  /** Legal basis for whatever was kept, recorded as "retained: <reason>". */
  reason?: string;
  /** Blob keys deleted from object storage AFTER the transaction commits (never on a dry run). */
  blobs?: string[];
}

export interface ErasureStep {
  key: string;
  title: string;
  run(tx: Prisma.TransactionClient, c: StepContext): Promise<StepOutcome>;
}

const out = (counts: Record<string, number>, reason?: string): StepOutcome => {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { status: total === 0 ? 'NOTHING' : 'ERASED', counts, reason };
};

/** Tables from later waves are handled by name, so a deployment that lacks one simply reports NOTHING. */
async function hasTable(tx: Prisma.TransactionClient, name: string): Promise<boolean> {
  const r = await tx.$queryRaw<
    { t: string | null }[]
  >`SELECT to_regclass(${`public.${name}`})::text AS t`;
  return !!r[0]?.t;
}

const purgeFlag = (tx: Prisma.TransactionClient) =>
  tx.$executeRaw`SELECT set_config('app.retention_purge', 'on', true)`;

const REMOVED = "[removed at the author's request]";

export const ERASURE_STEPS: ErasureStep[] = [
  {
    key: 'credit',
    title: 'Credit reports, score history, alerts and consents',
    async run(tx, c) {
      const before = {
        reports: await tx.creditReport.count({ where: { customerId: c.customerId } }),
        snapshots: await tx.creditScoreSnapshot.count({ where: { customerId: c.customerId } }),
        alerts: await tx.creditAlert.count({ where: { customerId: c.customerId } }),
      };
      await c.creditPurge(tx, c.customerId);
      const withdrawn = await tx.creditConsent.updateMany({
        where: { customerId: c.customerId, withdrawnAt: null },
        data: { withdrawnAt: new Date() },
      });
      return out(
        { ...before, consentsWithdrawn: withdrawn.count },
        'retained: consent artefacts and consent records stay as evidence of what was agreed',
      );
    },
  },
  {
    key: 'kyc',
    title: 'KYC records',
    async run(tx, c) {
      const rows = await tx.kycRecord.findMany({
        where: {
          customerId: c.customerId,
          OR: [{ payloadEncrypted: { not: null } }, { providerRef: { not: null } }],
        },
        select: { id: true },
      });
      await tx.kycRecord.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { payloadEncrypted: null, providerRef: null, failureReason: null, maskedSummary: {} },
      });
      const total = await tx.kycRecord.count({ where: { customerId: c.customerId } });
      return out(
        { payloadsErased: rows.length },
        total
          ? `retained: ${total} KYC verification row(s) (kind, status, dates only) under PMLA / RBI KYC record-keeping; identity payload and masked summary erased`
          : undefined,
      );
    },
  },
  {
    key: 'account_aggregator',
    title: 'Account Aggregator consents and bank statement analyses',
    async run(tx, c) {
      const consents = await tx.accountAggregatorConsent.findMany({
        where: { customerId: c.customerId },
        select: { id: true, handleEncrypted: true },
      });
      const todo = consents.filter((x) => x.handleEncrypted !== 'erased');
      const analyses = await tx.bankStatementAnalysis.deleteMany({
        where: { consentId: { in: consents.map((x) => x.id) } },
      });
      for (const x of todo)
        await tx.accountAggregatorConsent.update({
          where: { id: x.id },
          data: { handleEncrypted: 'erased', handleHash: `erased:${x.id}`, revokedAt: new Date() },
        });
      return out({ consents: todo.length, analyses: analyses.count });
    },
  },
  {
    key: 'vault',
    title: 'Document vault (soft delete, then storage purge)',
    async run(tx, c) {
      const docs = await tx.customerVaultDocument.findMany({
        where: { customerId: c.customerId, erasedAt: null },
        select: { id: true, storageRefEncrypted: true },
      });
      const blobs: string[] = [];
      for (const d of docs) {
        if (d.storageRefEncrypted && d.storageRefEncrypted !== 'erased') {
          try {
            blobs.push(c.decrypt(d.storageRefEncrypted));
          } catch {
            /* an unreadable reference cannot name a blob we can delete; the row is still scrubbed */
          }
        }
      }
      const ids = docs.map((d) => d.id);
      const now = new Date();
      await tx.vaultDocumentShare.updateMany({
        where: { documentId: { in: ids }, revokedAt: null },
        data: { revokedAt: now },
      });
      const ex = await tx.documentExtraction.updateMany({
        where: { vaultDocumentId: { in: ids }, fieldsEncrypted: { not: null } },
        data: { fieldsEncrypted: null },
      });
      for (const d of docs)
        await tx.customerVaultDocument.update({
          where: { id: d.id },
          data: {
            status: 'DELETED',
            deletedAt: now,
            erasedAt: now,
            storageRefEncrypted: 'erased',
            filenameEncrypted: null,
            label: null,
          },
        });
      return { ...out({ documents: docs.length, extractions: ex.count }), blobs };
    },
  },
  {
    key: 'policies_loans',
    title: 'Policy locker and loan tracker',
    async run(tx, c) {
      const pol = await tx.customerPolicy.findMany({
        where: { customerId: c.customerId, policyNumberEncrypted: { not: 'erased' } },
        select: { id: true, source: true },
      });
      for (const p of pol)
        await tx.customerPolicy.update({
          where: { id: p.id },
          data: {
            policyNumberEncrypted: 'erased',
            policyNumberHash: `erased:${p.id}`,
            policyNumberLast4: '0000',
            vaultDocumentId: null,
            ...(p.source === 'MANUAL' ? { deletedAt: new Date(), status: 'CANCELLED' } : {}),
          },
        });
      const loans = await tx.customerLoan.findMany({
        where: { customerId: c.customerId, accountRefEncrypted: { not: null } },
        select: { id: true, source: true, deletedAt: true },
      });
      for (const l of loans)
        await tx.customerLoan.update({
          where: { id: l.id },
          data: {
            accountRefEncrypted: null,
            accountRefHash: null,
            accountRefLast4: null,
            ...(l.source === 'MANUAL' && !l.deletedAt ? { deletedAt: new Date() } : {}),
          },
        });
      const rem = await tx.reminder.deleteMany({ where: { customerId: c.customerId } });
      const rules = await tx.reminderRule.deleteMany({ where: { customerId: c.customerId } });
      return out(
        {
          policies: pol.length,
          loans: loans.length,
          reminders: rem.count,
          reminderRules: rules.count,
        },
        'retained: platform-sourced policy and loan rows (amounts, dates, status) for IRDAI / RBI record-keeping; policy and account numbers erased',
      );
    },
  },
  {
    key: 'reviews_qa',
    title: 'Reviews and Q&A authorship',
    async run(tx, c) {
      const reviews = await tx.review.updateMany({
        where: {
          customerId: c.customerId,
          OR: [{ body: { not: null } }, { title: { not: null } }],
        },
        data: { body: null, title: null },
      });
      const votes = await tx.reviewHelpfulVote.deleteMany({ where: { customerId: c.customerId } });
      const q = await tx.productQuestion.updateMany({
        where: { askedBy: c.userId },
        data: { askedBy: null, body: REMOVED },
      });
      const a = await tx.productAnswer.updateMany({
        where: { answeredBy: c.userId },
        data: { answeredBy: null, body: REMOVED },
      });
      return out(
        {
          reviewsAnonymised: reviews.count,
          votes: votes.count,
          questions: q.count,
          answers: a.count,
        },
        'retained: star ratings (no text; the profile is anonymised) so published aggregates stay accurate',
      );
    },
  },
  {
    key: 'chat',
    title: 'Chat sessions and messages',
    async run(tx, c) {
      if (!(await hasTable(tx, 'chat_sessions'))) return out({});
      await purgeFlag(tx);
      const msgs =
        await tx.$executeRaw`DELETE FROM chat_messages WHERE session_id IN (SELECT id FROM chat_sessions WHERE customer_id = ${c.customerId}::uuid)`;
      const esc =
        await tx.$executeRaw`DELETE FROM chat_escalations WHERE session_id IN (SELECT id FROM chat_sessions WHERE customer_id = ${c.customerId}::uuid)`;
      const ses =
        await tx.$executeRaw`DELETE FROM chat_sessions WHERE customer_id = ${c.customerId}::uuid`;
      return out({ sessions: Number(ses), messages: Number(msgs), escalations: Number(esc) });
    },
  },
  {
    key: 'callbacks',
    title: 'Callback requests and advisor notes',
    async run(tx, c) {
      const cbs = await tx.callbackRequest.findMany({
        where: {
          OR: [{ customerId: c.customerId }, { leadId: { in: c.leadIds } }],
          phoneEncrypted: { not: 'deleted' },
        },
        select: { id: true },
      });
      for (const cb of cbs)
        await tx.callbackRequest.update({
          where: { id: cb.id },
          data: {
            phoneEncrypted: 'deleted',
            phoneHash: `purged:${cb.id}`,
            phoneLast4: '0000',
            notes: null,
            topic: null,
          },
        });
      const notes = await tx.advisorCallNote.updateMany({
        where: { leadId: { in: c.leadIds }, body: { not: null } },
        data: { body: null },
      });
      return out({ callbacks: cbs.length, advisorNotes: notes.count });
    },
  },
  {
    key: 'notifications',
    title: 'Notifications, delivery logs and preferences',
    async run(tx, c) {
      const inApp = await tx.inAppNotification.deleteMany({ where: { userId: c.userId } });
      const prefs = await tx.notificationPreference.deleteMany({ where: { userId: c.userId } });
      const logs = await tx.notificationLog.updateMany({
        where: { userId: c.userId, toEncrypted: { not: 'erased' } },
        data: { toEncrypted: 'erased', toMasked: '****', varsEncrypted: 'erased' },
      });
      return out({ inApp: inApp.count, preferences: prefs.count, logsScrubbed: logs.count });
    },
  },
  {
    key: 'eligibility',
    title: 'Eligibility requests, offers, quote requests and application drafts',
    async run(tx, c) {
      await purgeFlag(tx);
      const drafts = await tx.loanApplicationDraft.deleteMany({
        where: { customerId: c.customerId },
      });
      const reqs = await tx.eligibilityRequest.findMany({
        where: { OR: [{ customerId: c.customerId }, { leadId: { in: c.leadIds } }] },
        select: { id: true },
      });
      const ids = reqs.map((r) => r.id);
      const offers = await tx.eligibilityOffer.deleteMany({ where: { requestId: { in: ids } } });
      const del = await tx.eligibilityRequest.deleteMany({ where: { id: { in: ids } } });
      const q = await tx.insuranceQuoteRequest.deleteMany({ where: { customerId: c.customerId } });
      return out({
        drafts: drafts.count,
        requests: del.count,
        offers: offers.count,
        quoteRequests: q.count,
      });
    },
  },
  {
    key: 'engagement',
    title: 'Saved products, price alerts, push subscriptions, channel opt-ins',
    async run(tx, c) {
      const saved = await tx.savedProduct.deleteMany({ where: { customerId: c.customerId } });
      const alerts = await tx.priceAlert.deleteMany({ where: { customerId: c.customerId } });
      const push = await tx.pushSubscription.deleteMany({ where: { customerId: c.customerId } });
      const optIns = await tx.channelOptIn.updateMany({
        where: { OR: [{ customerId: c.customerId }, { userId: c.userId }], optedOutAt: null },
        data: { optedOutAt: new Date() },
      });
      return out(
        {
          saved: saved.count,
          priceAlerts: alerts.count,
          push: push.count,
          optOutsStamped: optIns.count,
        },
        'retained: channel opt-in proof (now opted out) as consent evidence',
      );
    },
  },
  {
    key: 'analytics',
    title: 'Analytics identifiers',
    async run(tx, c) {
      await purgeFlag(tx);
      const ev = await tx.analyticsEvent.deleteMany({ where: { customerId: c.customerId } });
      return out({ events: ev.count });
    },
  },
  {
    key: 'financial_records',
    title: 'Applications, ledgers, grievances, audit and consent evidence',
    async run(tx, c) {
      const apps = await tx.application.count({ where: { customerId: c.customerId } });
      const docs = await tx.applicationDocument.count({
        where: { application: { customerId: c.customerId } },
      });
      const conversions = await tx.conversionEvent.count({ where: { leadId: { in: c.leadIds } } });
      const complaints = await tx.complaint.findMany({
        where: { customerId: c.customerId },
        select: { id: true },
      });
      const minimised = await tx.complaint.updateMany({
        where: { customerId: c.customerId, contactEncrypted: { not: null } },
        data: { contactEncrypted: null, contactHash: null },
      });
      const referrals = await tx.referral.count({
        where: { OR: [{ referrerCustomerId: c.customerId }, { referredCustomerId: c.customerId }] },
      });
      return {
        status: 'RETAINED',
        counts: {
          applications: apps,
          applicationDocuments: docs,
          conversions,
          complaints: complaints.length,
          complaintContactsErased: minimised.count,
          referrals,
        },
        reason:
          'retained: loan and insurance application files and documents, commission and payout ledgers, referral rewards and grievance records are kept for statutory periods (RBI, IRDAI, PMLA, Income-tax, Companies Act); the audit log and consent records are append-only evidence. Complaint contact details are erased and the profile is anonymised so these rows no longer identify the person',
      };
    },
  },
  {
    key: 'profile',
    title: 'Customer profile, leads and login',
    async run(tx, c) {
      const cust = await tx.customer.findUnique({ where: { id: c.customerId } });
      if (!cust) return out({});
      const leads = await tx.lead.findMany({
        where: { customerId: c.customerId, phoneEncrypted: { not: 'deleted' } },
        select: { id: true },
      });
      for (const l of leads)
        await tx.lead.update({
          where: { id: l.id },
          data: {
            name: 'Deleted',
            phoneEncrypted: 'deleted',
            phoneHash: `purged:${l.id}`,
            phoneLast4: '0000',
            emailEncrypted: null,
            city: null,
          },
        });
      const fp = await tx.leadFingerprint.deleteMany({ where: { leadId: { in: c.leadIds } } });
      let profile = 0;
      if (!cust.anonymizedAt) {
        profile = 1;
        await tx.customer.update({
          where: { id: c.customerId },
          data: {
            fullName: null,
            phoneEncrypted: 'deleted',
            phoneHash: `deleted:${c.customerId}`,
            phoneLast4: '0000',
            emailEncrypted: null,
            emailHash: null,
            city: null,
            marketingOptIn: false,
            anonymizedAt: new Date(),
          },
        });
        await tx.user.update({
          where: { id: c.userId },
          data: { status: 'DISABLED', fullName: 'Deleted', email: null },
        });
      }
      const sess = await tx.userSession.updateMany({
        where: { userId: c.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return out({
        profile,
        leads: leads.length,
        fingerprints: fp.count,
        sessionsRevoked: sess.count,
      });
    },
  },
];

/** Applications still moving: erasing under them would damage an in-flight regulated process. */
export const TERMINAL_APPLICATION_STATUSES = [
  'APPROVED',
  'REJECTED',
  'DISBURSED',
  'POLICY_ISSUED',
  'CANCELLED',
  'EXPIRED',
  'COMPLETED',
];
