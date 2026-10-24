import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { LedgerBucket, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

export interface LedgerEntryInput {
  publisherId: string;
  bucket: LedgerBucket;
  entryType:
    | 'CONFIRMATION'
    | 'HOLD_RELEASE'
    | 'REVERSAL'
    | 'ADJUSTMENT'
    | 'PAYOUT_RESERVE'
    | 'PAYOUT_RELEASE';
  amountMinor: bigint;
  idempotencyKey: string;
  commissionId?: string;
  payoutId?: string;
  groupId?: string;
  reason?: string;
  createdBy?: string;
  currency?: string;
}

/**
 * The only writer of commission_ledger. Rows are immutable (DB trigger); corrections are new rows.
 * idempotencyKey is UNIQUE, so replaying any money operation is a no-op instead of a double credit.
 */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  /** Returns false when the entry already existed (idempotent replay). */
  async post(tx: Prisma.TransactionClient, entries: LedgerEntryInput[]): Promise<boolean> {
    const group = entries.find((e) => e.groupId)?.groupId ?? randomUUID();
    let fresh = true;
    for (const e of entries) {
      if (e.amountMinor === 0n) continue;
      const existing = await tx.commissionLedger.findUnique({
        where: { idempotencyKey: e.idempotencyKey },
        select: { id: true },
      });
      if (existing) {
        fresh = false;
        continue;
      }
      await tx.commissionLedger.create({
        data: {
          publisherId: e.publisherId,
          bucket: e.bucket,
          entryType: e.entryType,
          amountMinor: e.amountMinor,
          idempotencyKey: e.idempotencyKey,
          commissionId: e.commissionId,
          payoutId: e.payoutId,
          groupId: group,
          reason: e.reason,
          createdBy: e.createdBy,
          currency: e.currency ?? 'INR',
        },
      });
    }
    return fresh;
  }

  /** Balances are always derived from the journal; there is no stored balance to drift. */
  async balances(
    publisherId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<{ pendingMinor: bigint; payableMinor: bigint }> {
    const db = tx ?? this.prisma;
    const rows = await db.commissionLedger.groupBy({
      by: ['bucket'],
      where: { publisherId },
      _sum: { amountMinor: true },
    });
    const sum = (b: LedgerBucket) => rows.find((r) => r.bucket === b)?._sum.amountMinor ?? 0n;
    return { pendingMinor: sum('PENDING'), payableMinor: sum('PAYABLE') };
  }

  async entries(publisherId: string, take = 100) {
    const rows = await this.prisma.commissionLedger.findMany({
      where: { publisherId },
      orderBy: { id: 'desc' },
      take,
    });
    return rows.map((r) => ({
      ...r,
      id: r.id.toString(),
      reversesEntryId: r.reversesEntryId?.toString() ?? null,
    }));
  }
}
