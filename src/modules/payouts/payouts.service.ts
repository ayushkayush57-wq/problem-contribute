import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { CryptoService } from '../../common/crypto/crypto.service';
import { publicId } from '../../common/utils/ids';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PayoutStatus, Prisma } from '../../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { PAYMENT_PORT, PaymentPort } from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { LedgerService } from '../commissions/ledger.service';
import { SettingsService } from '../settings/settings.service';

interface Ctx {
  ip?: string;
  requestId?: string;
  userAgent?: string;
}

const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT = /^\d{9,18}$/;
const UPI = /^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9]{2,32}$/;
const OPEN: PayoutStatus[] = ['REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'PROCESSING'];

@Injectable()
export class PayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    private readonly settings: SettingsService,
    private readonly auth: AuthService,
    private readonly notifications: NotificationsService,
    @Inject(PAYMENT_PORT) private readonly payments: PaymentPort,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  // ───────────── payout profile (publisher self-service) ─────────────
  async upsertProfile(
    userId: string,
    d: {
      method: 'BANK' | 'UPI';
      beneficiaryName: string;
      account?: string;
      ifsc?: string;
      upi?: string;
      panLast4?: string;
      password: string;
    },
    ctx: Ctx,
  ) {
    const pub = await this.prisma.publisher.findUnique({ where: { userId } });
    if (!pub || pub.status !== 'ACTIVE') throw new ForbiddenException();
    await this.auth.confirmPassword(userId, d.password, ctx);
    let details: Record<string, string>;
    let last4: string;
    if (d.method === 'BANK') {
      if (!d.account || !ACCOUNT.test(d.account) || !d.ifsc || !IFSC.test(d.ifsc))
        throw new BadRequestException('Invalid bank account or IFSC');
      details = { account: d.account, ifsc: d.ifsc };
      last4 = d.account.slice(-4);
    } else {
      if (!d.upi || !UPI.test(d.upi)) throw new BadRequestException('Invalid UPI id');
      details = { upi: d.upi };
      last4 = d.upi.slice(-4);
    }
    const existing = await this.prisma.payoutProfile.findUnique({ where: { publisherId: pub.id } });
    const data = {
      method: d.method,
      beneficiaryName: d.beneficiaryName,
      detailsEncrypted: this.crypto.encrypt(JSON.stringify(details)),
      last4,
      verification: 'UNVERIFIED',
      verifiedBy: null,
      verifiedAt: null,
      taxMetadata: d.panLast4 ? { panLast4: d.panLast4 } : {},
    };
    const p = await this.prisma.$transaction(async (tx) => {
      const row = existing
        ? await tx.payoutProfile.update({
            where: { id: existing.id },
            data: { ...data, version: { increment: 1 } },
          })
        : await tx.payoutProfile.create({ data: { publisherId: pub.id, ...data } });
      await this.audit.record(
        {
          actorId: userId,
          action: 'payout_profile.changed',
          entityType: 'publisher',
          entityId: pub.id,
          metadata: { method: d.method, version: row.version },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return row;
    });
    return this.profileView(p);
  }

  profileView(p: {
    method: string;
    beneficiaryName: string;
    last4: string;
    verification: string;
    version: number;
    updatedAt: Date;
  }) {
    return {
      method: p.method,
      beneficiaryName: p.beneficiaryName,
      last4: p.last4,
      verification: p.verification,
      version: p.version,
      updatedAt: p.updatedAt,
    };
  }

  async getProfile(userId: string) {
    const pub = await this.prisma.publisher.findUnique({ where: { userId }, include: {} });
    if (!pub) throw new NotFoundException();
    const p = await this.prisma.payoutProfile.findUnique({ where: { publisherId: pub.id } });
    return p ? this.profileView(p) : null;
  }

  /** Non-secret view for the verifier. Decrypts nothing; the read itself is audit-logged. */
  async adminProfileView(publisherId: string, actorId: string, ctx: Ctx) {
    const p = await this.prisma.payoutProfile.findUnique({
      where: { publisherId },
      select: {
        method: true,
        beneficiaryName: true,
        last4: true,
        verification: true,
        version: true,
        verifiedAt: true,
        updatedAt: true,
      },
    });
    if (!p) throw new NotFoundException();
    await this.audit.record({
      actorId,
      action: 'payout_profile.read',
      entityType: 'publisher',
      entityId: publisherId,
      metadata: { version: p.version },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return {
      method: p.method,
      beneficiaryName: p.beneficiaryName,
      last4: p.last4,
      masked: `${p.method === 'UPI' ? 'UPI ' : 'A/c '}••••${p.last4}`,
      verification: p.verification,
      version: p.version,
      verifiedAt: p.verifiedAt,
      updatedAt: p.updatedAt,
    };
  }

  async verifyProfile(
    publisherId: string,
    verdict: 'VERIFIED' | 'REJECTED',
    actorId: string,
    ctx: Ctx,
  ) {
    const p = await this.prisma.payoutProfile.findUnique({ where: { publisherId } });
    if (!p) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await tx.payoutProfile.update({
        where: { id: p.id },
        data: { verification: verdict, verifiedBy: actorId, verifiedAt: new Date() },
      });
      await this.audit.record(
        {
          actorId,
          action: `payout_profile.${verdict.toLowerCase()}`,
          entityType: 'publisher',
          entityId: publisherId,
          metadata: { version: p.version },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  // ───────────── request / cancel ─────────────
  async request(userId: string, ctx: Ctx) {
    const pub = await this.prisma.publisher.findUnique({ where: { userId } });
    if (!pub || pub.status !== 'ACTIVE') throw new ForbiddenException('Your account is not active');
    const profile = await this.prisma.payoutProfile.findUnique({ where: { publisherId: pub.id } });
    if (!profile || profile.verification !== 'VERIFIED')
      throw new ConflictException('Your payout details are not verified yet');
    const threshold = BigInt(await this.settings.get<number>('payouts.min_threshold_minor'));
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'payout:' + pub.id}))`;
        const { payableMinor } = await this.ledger.balances(pub.id, tx);
        if (payableMinor <= 0n || payableMinor < threshold)
          throw new ConflictException(
            `Payable balance is below the minimum payout of ${threshold} paise`,
          );
        const items = await tx.commission.findMany({
          where: { publisherId: pub.id, status: 'PAYABLE', payoutId: null },
          select: { id: true },
        });
        const req = await tx.payoutRequest.create({
          data: {
            publicId: publicId('pay'),
            publisherId: pub.id,
            amountMinor: payableMinor,
            profileVersion: profile.version,
            taxMetadata: profile.taxMetadata as Prisma.InputJsonValue,
          },
        });
        if (items.length)
          await tx.commission.updateMany({
            where: { id: { in: items.map((i) => i.id) } },
            data: { payoutId: req.id },
          });
        await this.ledger.post(tx, [
          {
            publisherId: pub.id,
            bucket: 'PAYABLE',
            entryType: 'PAYOUT_RESERVE',
            amountMinor: -payableMinor,
            payoutId: req.id,
            idempotencyKey: `payout:${req.id}:reserve`,
          },
        ]);
        await this.audit.record(
          {
            actorId: userId,
            action: 'payout.requested',
            entityType: 'payout',
            entityId: req.id,
            metadata: { amountMinor: payableMinor.toString(), commissions: items.length },
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
        return req;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('You already have a payout in progress');
      throw e;
    }
  }

  /** Puts reserved money and commissions back. Only legal from states where no money has left. */
  private async releaseTx(
    tx: Prisma.TransactionClient,
    payoutId: string,
    publisherId: string,
    amount: bigint,
    reason: string,
    actorId?: string,
  ) {
    await tx.commission.updateMany({
      where: { payoutId },
      data: { status: 'PAYABLE', payoutId: null },
    });
    await this.ledger.post(tx, [
      {
        publisherId,
        bucket: 'PAYABLE',
        entryType: 'PAYOUT_RELEASE',
        amountMinor: amount,
        payoutId,
        idempotencyKey: `payout:${payoutId}:release`,
        reason,
        createdBy: actorId,
      },
    ]);
  }

  private async moveTx(
    tx: Prisma.TransactionClient,
    id: string,
    from: PayoutStatus[],
    data: Prisma.PayoutRequestUncheckedUpdateManyInput,
  ) {
    const r = await tx.payoutRequest.updateMany({ where: { id, status: { in: from } }, data });
    if (r.count !== 1)
      throw new ConflictException(
        `Payout is not in a state that allows this (expected ${from.join('/')})`,
      );
  }

  async cancel(userId: string, publicIdOrId: string, ctx: Ctx) {
    const pub = await this.prisma.publisher.findUnique({ where: { userId } });
    const p =
      pub &&
      (await this.prisma.payoutRequest.findFirst({
        where: { publicId: publicIdOrId, publisherId: pub.id },
      }));
    if (!p) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await this.moveTx(tx, p.id, ['REQUESTED'], { status: 'CANCELLED' });
      await this.releaseTx(tx, p.id, p.publisherId, p.amountMinor, 'cancelled by publisher');
      await this.audit.record(
        {
          actorId: userId,
          action: 'payout.cancelled',
          entityType: 'payout',
          entityId: p.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  // ───────────── dual control ─────────────
  async startReview(id: string, actorId: string, ctx: Ctx) {
    await this.prisma.$transaction(async (tx) => {
      await this.moveTx(tx, id, ['REQUESTED'], { status: 'UNDER_REVIEW', reviewedBy: actorId });
      await this.audit.record(
        {
          actorId,
          action: 'payout.review_started',
          entityType: 'payout',
          entityId: id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  async reject(id: string, note: string, actorId: string, ctx: Ctx) {
    const p = await this.prisma.payoutRequest.findUnique({ where: { id } });
    if (!p) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await this.moveTx(tx, id, ['REQUESTED', 'UNDER_REVIEW', 'APPROVED'], {
        status: 'REJECTED',
        decisionNote: note,
      });
      await this.releaseTx(tx, id, p.publisherId, p.amountMinor, `rejected: ${note}`, actorId);
      await this.audit.record(
        {
          actorId,
          action: 'payout.rejected',
          entityType: 'payout',
          entityId: id,
          metadata: { note },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  private async assertProfile(publisherId: string, version: number) {
    const prof = await this.prisma.payoutProfile.findUnique({ where: { publisherId } });
    if (!prof || prof.verification !== 'VERIFIED')
      throw new ConflictException('Beneficiary is not verified');
    // changing account details after the request invalidates it: prevents account-swap fraud
    if (prof.version !== version)
      throw new ConflictException(
        'Beneficiary details changed after the request; reject and have the publisher re-request',
      );
    return prof;
  }

  async approve(id: string, invoiceRef: string | undefined, actorId: string, ctx: Ctx) {
    const p = await this.prisma.payoutRequest.findUnique({ where: { id } });
    if (!p) throw new NotFoundException();
    if (p.status !== 'UNDER_REVIEW') throw new ConflictException('Payout must be UNDER_REVIEW');
    if (p.reviewedBy === actorId)
      throw new ForbiddenException('The reviewer cannot also approve this payout');
    await this.assertProfile(p.publisherId, p.profileVersion);
    await this.prisma.$transaction(async (tx) => {
      await this.moveTx(tx, id, ['UNDER_REVIEW'], {
        status: 'APPROVED',
        approvedBy: actorId,
        invoiceRef: invoiceRef ?? p.invoiceRef,
      });
      await tx.commission.updateMany({
        where: { payoutId: id },
        data: { status: 'APPROVED_FOR_PAYOUT' },
      });
      await this.audit.record(
        {
          actorId,
          action: 'payout.approved',
          entityType: 'payout',
          entityId: id,
          metadata: { amountMinor: p.amountMinor.toString(), reviewedBy: p.reviewedBy },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  /** Dispatches approved payouts. Each item is independent; unknown outcomes are retryable with the same key. */
  async executeBatch(payoutIds: string[], actorId: string, ctx: Ctx) {
    const separate = await this.settings.get<boolean>('payouts.require_separate_executor');
    const batch = await this.prisma.payoutBatch.create({ data: { createdBy: actorId } });
    const results: { payoutId: string; ok: boolean; error?: string; providerRef?: string }[] = [];
    for (const id of new Set(payoutIds)) {
      try {
        const p = await this.prisma.payoutRequest.findUnique({ where: { id } });
        if (!p) throw new NotFoundException('not found');
        if (p.status !== 'APPROVED') throw new ConflictException(`status is ${p.status}`);
        if (separate && (p.approvedBy === actorId || p.reviewedBy === actorId))
          throw new ForbiddenException('Executor must differ from reviewer and approver');
        const prof = await this.assertProfile(p.publisherId, p.profileVersion);
        const txn = await this.prisma.$transaction(async (tx) => {
          await this.moveTx(tx, id, ['APPROVED'], { status: 'PROCESSING', executedBy: actorId });
          await tx.commission.updateMany({
            where: { payoutId: id },
            data: { status: 'PROCESSING' },
          });
          await tx.payoutBatchItem.create({ data: { batchId: batch.id, payoutId: id } });
          return tx.payoutTransaction.create({
            data: {
              payoutId: id,
              idempotencyKey: `payout:${id}:1`,
              provider: this.payments.provider,
              amountMinor: p.amountMinor,
            },
          });
        });
        const providerRef = await this.dispatch(
          txn.id,
          p.publicId,
          prof,
          p.amountMinor,
          p.currency,
        );
        await this.audit.record({
          actorId,
          action: 'payout.dispatched',
          entityType: 'payout',
          entityId: id,
          metadata: { batchId: batch.id, providerRef },
          ip: ctx.ip,
          requestId: ctx.requestId,
        });
        results.push({ payoutId: id, ok: true, providerRef: providerRef ?? undefined });
      } catch (e) {
        results.push({ payoutId: id, ok: false, error: e instanceof Error ? e.message : 'error' });
      }
    }
    return { batchId: batch.id, results };
  }

  private async dispatch(
    txnId: string,
    reference: string,
    prof: { method: string; beneficiaryName: string; last4: string },
    amount: bigint,
    currency: string,
  ): Promise<string | null> {
    const txn = await this.prisma.payoutTransaction.findUniqueOrThrow({ where: { id: txnId } });
    try {
      const r = await this.payments.initiate({
        idempotencyKey: txn.idempotencyKey,
        amountMinor: amount,
        currency,
        beneficiary: { name: prof.beneficiaryName, last4: prof.last4, method: prof.method },
        reference,
      });
      await this.prisma.payoutTransaction.update({
        where: { id: txnId },
        data: { providerRef: r.providerRef },
      });
      return r.providerRef;
    } catch {
      // Outcome unknown (timeout / 5xx): stays PROCESSING without a providerRef and is retried with the SAME idempotency key.
      return null;
    }
  }

  /** Re-sends a dispatch whose outcome is unknown. Safe: the provider de-duplicates by idempotency key. */
  async retryDispatch(id: string, actorId: string) {
    const p = await this.prisma.payoutRequest.findUnique({ where: { id } });
    const txn =
      p &&
      (await this.prisma.payoutTransaction.findFirst({
        where: { payoutId: id, status: 'INITIATED' },
        orderBy: { createdAt: 'desc' },
      }));
    if (!p || !txn || p.status !== 'PROCESSING')
      throw new NotFoundException('No in-flight payout transaction');
    const prof = await this.assertProfile(p.publisherId, p.profileVersion);
    const ref = await this.dispatch(txn.id, p.publicId, prof, p.amountMinor, p.currency);
    await this.audit.record({
      actorId,
      action: 'payout.dispatch_retried',
      entityType: 'payout',
      entityId: id,
      metadata: { providerRef: ref },
    });
    return { providerRef: ref };
  }

  // ───────────── provider callbacks ─────────────
  verifySignature(header: string | undefined, raw: Buffer): boolean {
    const secret = this.env.PAYMENTS_WEBHOOK_SECRET;
    if (!secret || !header) return false;
    const parts = Object.fromEntries(
      header.split(',').map((kv) => kv.trim().split('=') as [string, string]),
    );
    const t = Number(parts.t);
    if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > 300 || !parts.v1) return false;
    const expected = createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
    const given = Buffer.from(parts.v1, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /** Idempotent, order-tolerant: terminal provider states never flip; conflicts are alerted, not applied. */
  async handleProviderEvent(
    provider: string,
    ev: {
      eventId: string;
      providerRef: string;
      status: 'PAID' | 'FAILED';
      amountMinor?: number;
      utr?: string;
      reason?: string;
    },
  ) {
    try {
      await this.prisma.webhookEvent.create({
        data: {
          source: `payments:${provider}`,
          eventId: ev.eventId,
          type: ev.status,
          payload: ev as unknown as Prisma.InputJsonValue,
          signatureOk: true,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        return { result: 'DUPLICATE' as const };
      throw e;
    }
    const mark = (result: string) =>
      this.prisma.webhookEvent.update({
        where: { source_eventId: { source: `payments:${provider}`, eventId: ev.eventId } },
        data: { result },
      });
    const txn = await this.prisma.payoutTransaction.findUnique({
      where: { providerRef: ev.providerRef },
      include: { payout: true },
    });
    if (!txn) {
      await mark('IGNORED');
      return { result: 'IGNORED' as const };
    }
    if (ev.amountMinor !== undefined && BigInt(ev.amountMinor) !== txn.amountMinor) {
      await this.audit.record({
        actorType: 'SYSTEM',
        action: 'payout.provider_amount_mismatch',
        entityType: 'payout',
        entityId: txn.payoutId,
        metadata: { expected: txn.amountMinor.toString(), got: ev.amountMinor },
      });
      await mark('REJECTED');
      return { result: 'REJECTED' as const };
    }
    if (txn.status !== 'INITIATED') {
      if (txn.status !== ev.status)
        await this.audit.record({
          actorType: 'SYSTEM',
          action: 'payout.conflicting_provider_event',
          entityType: 'payout',
          entityId: txn.payoutId,
          metadata: { have: txn.status, got: ev.status },
        });
      await mark('STALE');
      return { result: 'STALE' as const };
    }
    const p = txn.payout;
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.payoutTransaction.updateMany({
        where: { id: txn.id, status: 'INITIATED' },
        data: {
          status: ev.status,
          settledAt: new Date(),
          utr: ev.utr,
          failureReason: ev.status === 'FAILED' ? (ev.reason ?? 'failed') : null,
        },
      });
      if (claimed.count !== 1) return;
      if (ev.status === 'PAID') {
        await this.moveTx(tx, p.id, ['PROCESSING'], { status: 'PAID' });
        await tx.commission.updateMany({ where: { payoutId: p.id }, data: { status: 'PAID' } });
      } else {
        await this.moveTx(tx, p.id, ['PROCESSING'], {
          status: 'FAILED',
          decisionNote: ev.reason ?? 'failed at provider',
        });
        await this.releaseTx(
          tx,
          p.id,
          p.publisherId,
          p.amountMinor,
          `provider failure: ${ev.reason ?? 'unknown'}`,
        );
      }
      await this.audit.record(
        {
          actorType: 'SYSTEM',
          action: ev.status === 'PAID' ? 'payout.paid' : 'payout.failed',
          entityType: 'payout',
          entityId: p.id,
          metadata: { providerRef: ev.providerRef, utr: ev.utr ?? null },
        },
        tx,
      );
    });
    await mark('APPLIED');
    const pub = await this.prisma.publisher.findUnique({
      where: { id: p.publisherId },
      include: { user: true },
    });
    if (pub?.user.email)
      await this.notifications.notify({
        templateKey: ev.status === 'PAID' ? 'payout.paid' : 'payout.failed',
        channel: 'EMAIL',
        to: { userId: pub.userId, email: pub.user.email },
        vars: { name: pub.displayName, reference: p.publicId },
        idempotencyKey: `payout.${ev.status}:${p.id}`,
      });
    return { result: 'APPLIED' as const };
  }

  // ───────────── queries ─────────────
  async list(q: { status?: PayoutStatus; publisherId?: string; page: number; pageSize: number }) {
    const where: Prisma.PayoutRequestWhereInput = { status: q.status, publisherId: q.publisherId };
    const [data, total] = await Promise.all([
      this.prisma.payoutRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          transactions: { select: { status: true, providerRef: true, settledAt: true } },
          _count: { select: { commissions: true } },
        },
      }),
      this.prisma.payoutRequest.count({ where }),
    ]);
    return { data, meta: { page: q.page, pageSize: q.pageSize, total } };
  }

  open = OPEN;
}
