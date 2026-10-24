import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';

@Injectable()
export class FinanceReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Everything the business owes publishers, split by how certain it is. All figures in paise, INR. */
  async liability() {
    const [ledger, byStatus, inflight, paid] = await Promise.all([
      this.prisma.commissionLedger.groupBy({ by: ['bucket'], _sum: { amountMinor: true } }),
      this.prisma.commission.groupBy({
        by: ['status'],
        _count: { _all: true },
        _sum: { amountMinor: true },
      }),
      this.prisma.payoutRequest.aggregate({
        where: { status: { in: ['REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'PROCESSING'] } },
        _sum: { amountMinor: true },
        _count: { _all: true },
      }),
      this.prisma.payoutRequest.aggregate({
        where: { status: 'PAID' },
        _sum: { amountMinor: true },
        _count: { _all: true },
      }),
    ]);
    const bucket = (b: string) => ledger.find((l) => l.bucket === b)?._sum.amountMinor ?? 0n;
    const st = (s: string) => byStatus.find((x) => x.status === s);
    const sum = (...s: string[]) => s.reduce((a, k) => a + (st(k)?._sum.amountMinor ?? 0n), 0n);
    return {
      currency: 'INR',
      estimatedMinor: sum('PENDING', 'UNDER_VALIDATION'),
      confirmedHeldMinor: bucket('PENDING'),
      payableMinor: bucket('PAYABLE'),
      payoutsInFlightMinor: inflight._sum.amountMinor ?? 0n,
      payoutsInFlightCount: inflight._count._all,
      paidMinor: paid._sum.amountMinor ?? 0n,
      paidCount: paid._count._all,
      commissionsByStatus: Object.fromEntries(
        byStatus.map((x) => [
          x.status,
          { count: x._count._all, amountMinor: x._sum.amountMinor ?? 0n },
        ]),
      ),
      definitions: {
        estimated:
          'Commissions computed but not yet confirmed (pending or under validation). Not a liability yet.',
        confirmedHeld:
          'Confirmed commissions still inside the hold period (ledger bucket PENDING).',
        payable:
          'Ledger bucket PAYABLE: releasable to publishers. Excludes amounts already reserved by a payout request.',
        payoutsInFlight:
          'Reserved by a payout request that is not yet settled. Owed, not yet paid.',
        paid: 'Payouts the payment provider confirmed as PAID. Reconciled figure.',
        source: 'commission_ledger, commissions, payout_requests (primary database).',
      },
    };
  }

  /**
   * Cross-checks independent records against each other. An empty `issues` list means the books agree;
   * anything else is a finding that needs a human.
   */
  async reconcile(olderThanMinutes = 5) {
    const cutoff = new Date(Date.now() - olderThanMinutes * 60_000);
    const issues: { kind: string; ref: string; detail: string }[] = [];

    const noCommission = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT c.id FROM conversion_events c LEFT JOIN commissions m ON m.conversion_id = c.id
      WHERE c.is_qualifying AND c.status = 'VALID' AND m.id IS NULL AND c.created_at < ${cutoff}`;
    for (const r of noCommission)
      issues.push({
        kind: 'CONVERSION_WITHOUT_COMMISSION',
        ref: r.id,
        detail: 'valid qualifying conversion has no commission',
      });

    const stale = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM commissions m JOIN conversion_events c ON c.id = m.conversion_id
      WHERE c.status = 'REVERSED' AND m.status NOT IN ('REVERSED','REJECTED') AND c.reversed_at < ${cutoff}`;
    for (const r of stale)
      issues.push({
        kind: 'REVERSED_CONVERSION_STILL_PAYABLE',
        ref: r.id,
        detail: 'conversion reversed but commission was not',
      });

    const conf = await this.prisma.$queryRaw<{ ledger: bigint | null; comm: bigint | null }[]>`
      SELECT (SELECT sum(amount_minor) FROM commission_ledger WHERE entry_type = 'CONFIRMATION') AS ledger,
             (SELECT sum(amount_minor) FROM commissions WHERE confirmed_at IS NOT NULL) AS comm`;
    if (String(conf[0]?.ledger ?? 0) !== String(conf[0]?.comm ?? 0))
      issues.push({
        kind: 'CONFIRMATION_TOTAL_MISMATCH',
        ref: 'all',
        detail: `ledger ${conf[0]?.ledger ?? 0} vs commissions ${conf[0]?.comm ?? 0}`,
      });

    const rel = await this.prisma.$queryRaw<{ ledger: bigint | null; comm: bigint | null }[]>`
      SELECT (SELECT sum(amount_minor) FROM commission_ledger WHERE entry_type = 'HOLD_RELEASE' AND bucket = 'PAYABLE') AS ledger,
             (SELECT sum(amount_minor) FROM commissions WHERE payable_at IS NOT NULL) AS comm`;
    if (String(rel[0]?.ledger ?? 0) !== String(rel[0]?.comm ?? 0))
      issues.push({
        kind: 'RELEASE_TOTAL_MISMATCH',
        ref: 'all',
        detail: `ledger ${rel[0]?.ledger ?? 0} vs commissions ${rel[0]?.comm ?? 0}`,
      });

    const paidNoTxn = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM payout_requests p
      WHERE p.status = 'PAID' AND NOT EXISTS (SELECT 1 FROM payout_transactions t WHERE t.payout_id = p.id AND t.status = 'PAID' AND t.provider_ref IS NOT NULL AND t.amount_minor = p.amount_minor)`;
    for (const r of paidNoTxn)
      issues.push({
        kind: 'PAID_WITHOUT_PROVIDER_CONFIRMATION',
        ref: r.id,
        detail: 'payout marked PAID without a matching provider-confirmed transaction',
      });

    const reserveMismatch = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM payout_requests p
      WHERE p.status IN ('REQUESTED','UNDER_REVIEW','APPROVED','PROCESSING','PAID')
        AND coalesce((SELECT -sum(l.amount_minor) FROM commission_ledger l WHERE l.payout_id = p.id AND l.entry_type = 'PAYOUT_RESERVE'), 0) <> p.amount_minor`;
    for (const r of reserveMismatch)
      issues.push({
        kind: 'RESERVE_MISMATCH',
        ref: r.id,
        detail: 'ledger reserve does not equal payout amount',
      });

    const stuck = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM payout_requests p WHERE p.status = 'PROCESSING' AND p.updated_at < now() - interval '3 days'`;
    for (const r of stuck)
      issues.push({
        kind: 'PAYOUT_STUCK_PROCESSING',
        ref: r.id,
        detail: 'processing for more than 3 days without provider confirmation',
      });

    return { checkedAt: new Date().toISOString(), ok: issues.length === 0, issues };
  }
}
