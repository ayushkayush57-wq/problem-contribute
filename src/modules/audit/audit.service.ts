import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

export interface AuditEntry {
  actorId?: string | null;
  actorType?: 'USER' | 'SYSTEM';
  action: string;
  entityType?: string;
  entityId?: string;
  /** Must not contain secrets or raw PII. */
  metadata?: Prisma.InputJsonValue;
  ip?: string;
  requestId?: string;
}

const GENESIS = '0'.repeat(64);
const LOCK_KEY = 7_201_001; // pg advisory lock serialising chain appends

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Appends within the caller's transaction when `tx` is given, so audit and change commit together. */
  async record(entry: AuditEntry, tx?: Prisma.TransactionClient): Promise<void> {
    if (tx) return this.append(tx, entry);
    await this.prisma.$transaction((t) => this.append(t, entry));
  }

  private async append(tx: Prisma.TransactionClient, e: AuditEntry): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;
    const last = await tx.auditLog.findFirst({ orderBy: { id: 'desc' }, select: { hash: true } });
    const prevHash = last?.hash ?? GENESIS;
    const createdAt = new Date();
    const row = {
      actorId: e.actorId ?? null,
      actorType: e.actorType ?? (e.actorId ? 'USER' : 'SYSTEM'),
      action: e.action,
      entityType: e.entityType ?? null,
      entityId: e.entityId ?? null,
      metadata: e.metadata ?? null,
    };
    await tx.auditLog.create({
      data: {
        ...row,
        metadata: row.metadata ?? Prisma.JsonNull,
        ip: e.ip,
        requestId: e.requestId,
        prevHash,
        createdAt,
        hash: computeHash(prevHash, row, createdAt),
      },
    });
  }

  /** Recomputes the chain; returns first broken id or null. */
  async verifyChain(): Promise<{ ok: boolean; brokenAtId: string | null; checked: number }> {
    let prev = GENESIS;
    let checked = 0;
    let cursor = 0n;
    for (;;) {
      const rows = await this.prisma.auditLog.findMany({
        where: { id: { gt: cursor } },
        orderBy: { id: 'asc' },
        take: 1000,
      });
      if (rows.length === 0) return { ok: true, brokenAtId: null, checked };
      for (const r of rows) {
        const expected = computeHash(
          prev,
          {
            actorId: r.actorId,
            actorType: r.actorType,
            action: r.action,
            entityType: r.entityType,
            entityId: r.entityId,
            metadata: r.metadata,
          },
          r.createdAt,
        );
        if (r.prevHash !== prev || r.hash !== expected)
          return { ok: false, brokenAtId: r.id.toString(), checked };
        prev = r.hash;
        checked++;
        cursor = r.id;
      }
    }
  }
}

function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
    .join(',')}}`;
}

function computeHash(prev: string, row: Record<string, unknown>, at: Date): string {
  return createHash('sha256')
    .update(`${prev}|${stable(row)}|${at.toISOString()}`)
    .digest('hex');
}
