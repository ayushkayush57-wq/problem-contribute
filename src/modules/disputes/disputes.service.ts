import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { publicId } from '../../common/utils/ids';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';

interface Ctx {
  ip?: string;
  requestId?: string;
}
type Row = Prisma.PayoutDisputeGetPayload<object>;

const view = (r: Row, publisher?: string | null, payoutRef?: string | null) => ({
  id: r.publicId,
  subject: r.subject,
  description: r.description,
  status: r.status,
  claimedAmountMinor: r.claimedAmountMinor?.toString() ?? null,
  resolution: r.resolution,
  adjustmentRef: r.adjustmentRef,
  decidedAt: r.decidedAt,
  createdAt: r.createdAt,
  publisher: publisher ?? undefined,
  payoutRef: payoutRef ?? null,
});

@Injectable()
export class DisputesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async publisherOf(userId: string) {
    const p = await this.prisma.publisher.findUnique({
      where: { userId },
      select: { id: true, displayName: true },
    });
    if (!p) throw new NotFoundException('publisher not found');
    return p;
  }

  // ───────────── publisher (portal) ─────────────

  async raise(
    userId: string,
    dto: { subject: string; description: string; payoutRef?: string; claimedAmountMinor?: number },
    ctx: Ctx,
  ) {
    const pub = await this.publisherOf(userId);
    let payoutRequestId: string | null = null;
    if (dto.payoutRef) {
      // A publisher can only dispute their own payout.
      const po = await this.prisma.payoutRequest.findFirst({
        where: { publicId: dto.payoutRef, publisherId: pub.id },
        select: { id: true },
      });
      if (!po) throw new BadRequestException('That payout is not yours or does not exist');
      payoutRequestId = po.id;
    }
    const open = await this.prisma.payoutDispute.count({
      where: { publisherId: pub.id, status: { in: ['OPEN', 'UNDER_REVIEW'] } },
    });
    if (open >= 10)
      throw new ConflictException('You already have 10 open disputes; wait for them to be decided');
    const row = await this.prisma.payoutDispute.create({
      data: {
        publicId: publicId('dsp', 10),
        publisherId: pub.id,
        payoutRequestId,
        subject: dto.subject.trim(),
        description: dto.description.trim(),
        claimedAmountMinor:
          dto.claimedAmountMinor !== undefined ? BigInt(dto.claimedAmountMinor) : null,
      },
    });
    await this.audit.record({
      actorId: userId,
      action: 'dispute.raised',
      entityType: 'payout_dispute',
      entityId: row.id,
      ...ctx,
    });
    return view(row, null, dto.payoutRef ?? null);
  }

  async mine(userId: string) {
    const pub = await this.publisherOf(userId);
    const rows = await this.prisma.payoutDispute.findMany({
      where: { publisherId: pub.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((r) => view(r));
  }

  async withdraw(userId: string, id: string, ctx: Ctx) {
    const pub = await this.publisherOf(userId);
    const r = await this.prisma.payoutDispute.updateMany({
      where: { publicId: id, publisherId: pub.id, status: { in: ['OPEN', 'UNDER_REVIEW'] } },
      data: { status: 'WITHDRAWN' },
    });
    if (r.count !== 1) throw new ConflictException('Only an open dispute can be withdrawn');
    await this.audit.record({
      actorId: userId,
      action: 'dispute.withdrawn',
      entityType: 'payout_dispute',
      entityId: id,
      ...ctx,
    });
    return { ok: true };
  }

  // ───────────── staff (admin) ─────────────

  async list(q: { status?: string; page: number; pageSize: number }) {
    const where: Prisma.PayoutDisputeWhereInput = q.status
      ? { status: q.status as Row['status'] }
      : {};
    const [rows, total] = await Promise.all([
      this.prisma.payoutDispute.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.prisma.payoutDispute.count({ where }),
    ]);
    const pubs = await this.prisma.publisher.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.publisherId))] } },
      select: { id: true, displayName: true },
    });
    const pos = await this.prisma.payoutRequest.findMany({
      where: { id: { in: rows.map((r) => r.payoutRequestId).filter((x): x is string => !!x) } },
      select: { id: true, publicId: true },
    });
    return {
      data: rows.map((r) =>
        view(
          r,
          pubs.find((p) => p.id === r.publisherId)?.displayName,
          pos.find((p) => p.id === r.payoutRequestId)?.publicId,
        ),
      ),
      meta: { total, page: q.page, pageSize: q.pageSize },
    };
  }

  async startReview(id: string, actor: string, ctx: Ctx) {
    const r = await this.prisma.payoutDispute.updateMany({
      where: { publicId: id, status: 'OPEN' },
      data: { status: 'UNDER_REVIEW' },
    });
    if (r.count !== 1) throw new ConflictException('Only an open dispute can be taken into review');
    await this.audit.record({
      actorId: actor,
      action: 'dispute.review_started',
      entityType: 'payout_dispute',
      entityId: id,
      ...ctx,
    });
    return { ok: true };
  }

  /**
   * Records the decision and the reason. It does NOT move money: an upheld dispute that needs a correction is fixed
   * with a commission adjustment (its own permission, step-up and maker-checker), and the reference is noted here.
   */
  async decide(
    id: string,
    decision: 'UPHELD' | 'REJECTED',
    resolution: string,
    adjustmentRef: string | undefined,
    actor: string,
    ctx: Ctx,
  ) {
    const r = await this.prisma.payoutDispute.updateMany({
      where: { publicId: id, status: { in: ['OPEN', 'UNDER_REVIEW'] } },
      data: {
        status: decision,
        resolution: resolution.trim(),
        decidedBy: actor,
        decidedAt: new Date(),
        adjustmentRef: adjustmentRef ?? null,
      },
    });
    if (r.count !== 1) throw new ConflictException('This dispute is already decided or withdrawn');
    await this.audit.record({
      actorId: actor,
      action: `dispute.${decision.toLowerCase()}`,
      entityType: 'payout_dispute',
      entityId: id,
      metadata: { adjustmentRef: adjustmentRef ?? null },
      ...ctx,
    });
    return { ok: true };
  }
}
