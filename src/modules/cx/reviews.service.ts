import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { excludeSamples } from '../../common/sample-products';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { ClientCtx } from '../../common/decorators/auth.decorators';
import { publicId, slugify } from '../../common/utils/ids';
import { ModerationStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { OrchestratorService } from '../notifications/orchestrator.service';
import { assertCleanText } from './content-filter';
import { COMPLETED_STATUSES } from './tracker.service';

/** JSON-LD aggregateRating is only emitted at or above this many approved, real reviews. */
export const MIN_REVIEWS_FOR_AGGREGATE = 5;

export type ReviewSort = 'recent' | 'highest' | 'lowest' | 'helpful';

export interface ReviewInput {
  productSlug?: string;
  lenderId?: string;
  rating: number;
  title?: string;
  body: string;
}

/** A partner reply is public only after a moderator approved it (approval sets partner_replied_at). */
const publishedReply = (r: {
  partnerReply: string | null;
  partnerRepliedAt: Date | null;
  partner?: { displayName: string } | null;
}) =>
  r.partnerReply && r.partnerRepliedAt
    ? { body: r.partnerReply, at: r.partnerRepliedAt, by: r.partner?.displayName ?? null }
    : null;

const firstName = (full: string | null): string => {
  const f = full?.trim().split(/\s+/)[0];
  return f && f.length >= 2 ? f.slice(0, 20) : 'Verified customer';
};

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly orchestrator: OrchestratorService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  // ───────────── aggregates (always computed from approved rows) ─────────────
  async summary(where: Prisma.ReviewWhereInput) {
    const rows = await this.prisma.review.groupBy({
      by: ['rating'],
      where: { ...where, status: 'APPROVED' },
      _count: { _all: true },
    });
    const distribution: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
    let count = 0;
    let sum = 0;
    for (const r of rows) {
      distribution[String(r.rating)] = r._count._all;
      count += r._count._all;
      sum += r.rating * r._count._all;
    }
    return {
      count,
      average: count ? Number((sum / count).toFixed(1)) : null,
      distribution,
      aggregateRatingEligible: count >= MIN_REVIEWS_FOR_AGGREGATE,
    };
  }

  private async list(
    where: Prisma.ReviewWhereInput,
    page: number,
    pageSize: number,
    sort: ReviewSort,
  ) {
    const w: Prisma.ReviewWhereInput = { ...where, status: 'APPROVED' };
    const [rows, summary] = await Promise.all([
      this.prisma.review.findMany({
        where: w,
        orderBy:
          sort === 'highest'
            ? [{ rating: 'desc' }, { createdAt: 'desc' }]
            : sort === 'lowest'
              ? [{ rating: 'asc' }, { createdAt: 'desc' }]
              : sort === 'helpful'
                ? [{ helpfulCount: 'desc' }, { createdAt: 'desc' }]
                : { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          customer: { select: { fullName: true } },
          product: { select: { slug: true, name: true } },
          partner: { select: { displayName: true } },
        },
      }),
      this.summary(where),
    ]);
    return {
      summary,
      items: rows.map((r) => ({
        id: r.publicId,
        rating: r.rating,
        title: r.title,
        body: r.body,
        verifiedPurchase: r.verifiedPurchase,
        author: firstName(r.customer.fullName),
        createdAt: r.createdAt,
        product: r.product ? { slug: r.product.slug, name: r.product.name } : null,
        helpfulCount: r.helpfulCount,
        reply: publishedReply(r),
      })),
      meta: { page, pageSize, total: summary.count },
    };
  }

  async forProduct(slug: string, page: number, pageSize: number, sort: ReviewSort) {
    const p = await this.prisma.product.findFirst({
      where: { slug, status: 'PUBLISHED', enabled: true, ...excludeSamples(this.env) },
      select: { id: true },
    });
    if (!p) throw new NotFoundException();
    return this.list({ productId: p.id }, page, pageSize, sort);
  }

  /** Lender id is the partner publicId or the slugified display name of an approved lender. */
  async resolveLender(idOrSlug: string) {
    const byId = await this.prisma.partner.findFirst({
      where: { publicId: idOrSlug, type: 'LENDER', status: 'APPROVED' },
      select: { id: true, displayName: true },
    });
    if (byId) return byId;
    const all = await this.prisma.partner.findMany({
      where: { type: 'LENDER', status: 'APPROVED' },
      select: { id: true, displayName: true },
    });
    const hit = all.find((p) => slugify(p.displayName) === idOrSlug);
    if (!hit) throw new NotFoundException();
    return hit;
  }

  async forLender(idOrSlug: string, page: number, pageSize: number, sort: ReviewSort) {
    const p = await this.resolveLender(idOrSlug);
    return {
      lender: { name: p.displayName },
      ...(await this.list({ partnerId: p.id }, page, pageSize, sort)),
    };
  }

  // ───────────── customer side ─────────────
  private async customer(userId: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  /** A completed application is the only thing that proves a customer used the product/lender. */
  private findCompleted(customerId: string, where: { productId?: string; partnerId?: string }) {
    return this.prisma.application.findFirst({
      where: { customerId, status: { in: COMPLETED_STATUSES }, ...where },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, productId: true, partnerId: true },
    });
  }

  async create(userId: string, input: ReviewInput, ctx: ClientCtx) {
    if (!!input.productSlug === !!input.lenderId)
      throw new BadRequestException('Review either a product or a lender');
    assertCleanText(input.title, input.body);
    const c = await this.customer(userId);
    let productId: string | null = null;
    let partnerId: string;
    if (input.productSlug) {
      const p = await this.prisma.product.findFirst({
        where: { slug: input.productSlug, status: 'PUBLISHED' },
        select: { id: true, partnerId: true },
      });
      if (!p) throw new NotFoundException();
      productId = p.id;
      partnerId = p.partnerId;
    } else {
      partnerId = (await this.resolveLender(input.lenderId!)).id;
    }
    const app = await this.findCompleted(c.id, productId ? { productId } : { partnerId });
    if (!app)
      throw new ForbiddenException('Only customers with a completed application can review this');
    if (!productId) {
      const dup = await this.prisma.review.findFirst({
        where: { customerId: c.id, partnerId, productId: null, status: { not: 'REJECTED' } },
      });
      if (dup) throw new ConflictException('You have already reviewed this');
    }
    const recent = await this.prisma.review.count({
      where: { customerId: c.id, createdAt: { gt: new Date(Date.now() - 86_400_000) } },
    });
    if (recent >= 5)
      throw new HttpException('Too many reviews today', HttpStatus.TOO_MANY_REQUESTS);
    try {
      const r = await this.prisma.$transaction(async (tx) => {
        const row = await tx.review.create({
          data: {
            publicId: publicId('rev'),
            customerId: c.id,
            applicationId: app.id,
            productId,
            partnerId,
            rating: input.rating,
            title: input.title?.trim() || null,
            body: input.body.trim(),
            verifiedPurchase: true,
          },
        });
        await this.audit.record(
          {
            actorId: userId,
            action: 'review.submitted',
            entityType: 'review',
            entityId: row.id,
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
        return row;
      });
      return this.mineView(r);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('You have already reviewed this product');
      throw e;
    }
  }

  private mineView(
    r: Prisma.ReviewGetPayload<object> & {
      product?: { slug: string; name: string } | null;
      partner?: { displayName: string } | null;
    },
  ) {
    return {
      id: r.publicId,
      rating: r.rating,
      title: r.title,
      body: r.body,
      status: r.status,
      rejectionReason: r.status === 'REJECTED' ? r.rejectionReason : null,
      verifiedPurchase: r.verifiedPurchase,
      product: r.product ?? null,
      reply: publishedReply(r),
      helpfulCount: r.helpfulCount,
      createdAt: r.createdAt,
    };
  }

  async mine(userId: string) {
    const c = await this.customer(userId);
    const rows = await this.prisma.review.findMany({
      where: { customerId: c.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        product: { select: { slug: true, name: true } },
        partner: { select: { displayName: true } },
      },
    });
    return rows.map((r) => this.mineView(r));
  }

  /** Products (from completed applications) the customer has not reviewed yet. */
  async eligible(userId: string) {
    const c = await this.customer(userId);
    const rawApps = await this.prisma.application.findMany({
      where: { customerId: c.id, status: { in: COMPLETED_STATUSES } },
      orderBy: { updatedAt: 'desc' },
    });
    const prods = new Map(
      (
        await this.prisma.product.findMany({
          where: { id: { in: rawApps.map((a) => a.productId) } },
          select: { id: true, slug: true, name: true },
        })
      ).map((p) => [p.id, p]),
    );
    const apps = rawApps.flatMap((a) => {
      const product = prods.get(a.productId);
      return product ? [{ ...a, product }] : [];
    });
    const reviewed = await this.prisma.review.findMany({
      where: { customerId: c.id, status: { not: 'REJECTED' }, productId: { not: null } },
      select: { productId: true },
    });
    const done = new Set(reviewed.map((r) => r.productId));
    const seen = new Set<string>();
    return apps
      .filter((a) => !done.has(a.product.id) && !seen.has(a.product.id) && seen.add(a.product.id))
      .map((a) => ({
        applicationId: a.publicId,
        reference: a.reference,
        product: { slug: a.product.slug, name: a.product.name },
      }));
  }

  // ───────────── moderation ─────────────
  async adminList(status: ModerationStatus | undefined, page: number, pageSize: number) {
    const where: Prisma.ReviewWhereInput = status ? { status } : {};
    const [rows, total] = await Promise.all([
      this.prisma.review.findMany({
        where,
        orderBy: status === 'PENDING' || !status ? { createdAt: 'asc' } : { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          product: { select: { slug: true, name: true } },
          partner: { select: { displayName: true } },
          customer: { select: { fullName: true } },
        },
      }),
      this.prisma.review.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.publicId,
        rating: r.rating,
        title: r.title,
        body: r.body,
        status: r.status,
        verifiedPurchase: r.verifiedPurchase,
        rejectionReason: r.rejectionReason,
        author: firstName(r.customer.fullName),
        product: r.product,
        lender: r.partner?.displayName ?? null,
        reply: r.partnerReply,
        replyStatus: r.partnerReply ? (r.partnerRepliedAt ? 'PUBLISHED' : 'PENDING') : null,
        helpfulCount: r.helpfulCount,
        createdAt: r.createdAt,
        moderatedAt: r.moderatedAt,
      })),
      total,
    };
  }

  private async loadReview(id: string) {
    const r = await this.prisma.review.findUnique({
      where: { publicId: id },
      include: { customer: { select: { userId: true } }, product: { select: { name: true } } },
    });
    if (!r) throw new NotFoundException();
    return r;
  }

  async decide(
    id: string,
    actorId: string,
    decision: 'APPROVED' | 'REJECTED',
    reason: string | undefined,
    ctx: ClientCtx,
  ) {
    const r = await this.loadReview(id);
    if (r.status !== 'PENDING')
      throw new ConflictException(`Review is already ${r.status.toLowerCase()}`);
    await this.prisma.$transaction(async (tx) => {
      await tx.review.update({
        where: { id: r.id },
        data: {
          status: decision,
          moderatedBy: actorId,
          moderatedAt: new Date(),
          rejectionReason: decision === 'REJECTED' ? reason : null,
        },
      });
      await this.audit.record(
        {
          actorId,
          action: `review.${decision.toLowerCase()}`,
          entityType: 'review',
          entityId: r.id,
          metadata: { reason: reason ?? null },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
    const what = r.product?.name ?? 'your experience';
    await this.orchestrator
      .notifyUser(r.customer.userId, {
        templateKey: 'review.moderated',
        vars: {},
        idempotencyKey: `review.moderated:${r.id}`,
        channels: [],
        inApp:
          decision === 'APPROVED'
            ? {
                kind: 'REVIEW',
                title: 'Your review is now published',
                body: `Thank you for reviewing ${what}.`,
                link: '/account/reviews',
              }
            : {
                kind: 'REVIEW',
                title: 'Your review was not published',
                body: reason ?? undefined,
                link: '/account/reviews',
              },
      })
      .catch(() => undefined);
  }

  async reply(id: string, actorId: string, body: string, ctx: ClientCtx) {
    assertCleanText(body);
    const r = await this.loadReview(id);
    if (r.status !== 'APPROVED')
      throw new ConflictException('Only published reviews can be replied to');
    if (r.partnerReply && !r.partnerRepliedAt)
      throw new ConflictException(
        'A partner reply is awaiting moderation; approve or reject it first',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.review.update({
        where: { id: r.id },
        data: {
          partnerReply: body.trim(),
          partnerRepliedBy: actorId,
          partnerRepliedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'review.replied',
          entityType: 'review',
          entityId: r.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  // ───────────── helpful votes ─────────────
  /** One vote per customer, never on their own review. The counter is recomputed inside the same locked transaction. */
  async setHelpful(userId: string, reviewId: string, on: boolean, ctx: ClientCtx) {
    const c = await this.customer(userId);
    const r = await this.prisma.review.findFirst({
      where: { publicId: reviewId, status: 'APPROVED' },
      select: { id: true, customerId: true },
    });
    if (!r) throw new NotFoundException();
    if (r.customerId === c.id)
      throw new ForbiddenException('You cannot mark your own review as helpful');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM reviews WHERE id = ${r.id}::uuid FOR UPDATE`;
      const had = await tx.reviewHelpfulVote.findUnique({
        where: { reviewId_customerId: { reviewId: r.id, customerId: c.id } },
      });
      let changed = false;
      if (on && !had) {
        await tx.reviewHelpfulVote.create({ data: { reviewId: r.id, customerId: c.id } });
        changed = true;
      } else if (!on && had) {
        await tx.reviewHelpfulVote.delete({ where: { id: had.id } });
        changed = true;
      }
      const helpfulCount = await tx.reviewHelpfulVote.count({ where: { reviewId: r.id } });
      await tx.review.update({ where: { id: r.id }, data: { helpfulCount } });
      if (changed)
        await this.audit.record(
          {
            actorId: userId,
            action: on ? 'review.helpful_added' : 'review.helpful_removed',
            entityType: 'review',
            entityId: r.id,
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
      return { id: reviewId, helpfulCount, voted: on };
    });
  }

  /** Which of the given public review ids this customer has voted helpful (for the toggle state). */
  async myHelpful(userId: string, ids: string[]): Promise<string[]> {
    const c = await this.customer(userId);
    const rows = await this.prisma.reviewHelpfulVote.findMany({
      where: { customerId: c.id, review: { publicId: { in: ids.slice(0, 50) } } },
      select: { review: { select: { publicId: true } } },
    });
    return rows.map((v) => v.review.publicId);
  }

  // ───────────── partner replies (go through moderation) ─────────────
  /** Approved reviews of this partner's products or of the partner itself, with the reply state. */
  async partnerReviews(partnerId: string, page: number, pageSize: number) {
    const where: Prisma.ReviewWhereInput = { partnerId, status: 'APPROVED' };
    const [rows, total] = await Promise.all([
      this.prisma.review.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          customer: { select: { fullName: true } },
          product: { select: { slug: true, name: true } },
        },
      }),
      this.prisma.review.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.publicId,
        rating: r.rating,
        title: r.title,
        body: r.body,
        author: firstName(r.customer.fullName),
        product: r.product,
        helpfulCount: r.helpfulCount,
        createdAt: r.createdAt,
        reply: r.partnerReply
          ? { body: r.partnerReply, status: r.partnerRepliedAt ? 'PUBLISHED' : 'PENDING' }
          : null,
      })),
      total,
    };
  }

  /** One reply per review. It stays invisible (partner_replied_at is null) until a moderator approves it. */
  async partnerReply(
    partner: { id: string; userId: string },
    reviewId: string,
    body: string,
    ctx: ClientCtx,
  ) {
    assertCleanText(body);
    const r = await this.prisma.review.findFirst({
      where: { publicId: reviewId, partnerId: partner.id },
    });
    if (!r) throw new NotFoundException();
    if (r.status !== 'APPROVED')
      throw new ConflictException('Only published reviews can be replied to');
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.review.updateMany({
        where: { id: r.id, partnerReply: null },
        data: {
          partnerReply: body.trim(),
          partnerRepliedBy: partner.userId,
          partnerRepliedAt: null,
        },
      });
      if (res.count === 0) throw new ConflictException('This review already has a reply');
      await this.audit.record(
        {
          actorId: partner.userId,
          action: 'review.partner_reply_submitted',
          entityType: 'review',
          entityId: r.id,
          metadata: { partnerId: partner.id },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
    return { id: reviewId, status: 'PENDING' as const };
  }

  async decideReply(
    reviewId: string,
    actorId: string,
    decision: 'APPROVED' | 'REJECTED',
    reason: string | undefined,
    ctx: ClientCtx,
  ) {
    const r = await this.loadReview(reviewId);
    if (!r.partnerReply || r.partnerRepliedAt)
      throw new ConflictException('No partner reply is awaiting moderation');
    await this.prisma.$transaction(async (tx) => {
      await tx.review.update({
        where: { id: r.id },
        data:
          decision === 'APPROVED'
            ? { partnerRepliedAt: new Date() }
            : { partnerReply: null, partnerRepliedBy: null, partnerRepliedAt: null },
      });
      await this.audit.record(
        {
          actorId,
          action: `review.partner_reply_${decision.toLowerCase()}`,
          entityType: 'review',
          entityId: r.id,
          metadata: { reason: reason ?? null },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  /** Approved questions on this partner's products with the partner's own answer state. */
  async partnerQuestions(partnerId: string, page: number, pageSize: number) {
    const where: Prisma.ProductQuestionWhereInput = {
      status: 'APPROVED',
      product: { partnerId },
    };
    const [rows, total] = await Promise.all([
      this.prisma.productQuestion.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          product: { select: { slug: true, name: true } },
          answers: { orderBy: { createdAt: 'asc' } },
        },
      }),
      this.prisma.productQuestion.count({ where }),
    ]);
    return {
      items: rows.map((q) => ({
        id: q.publicId,
        body: q.body,
        product: q.product,
        createdAt: q.createdAt,
        answers: q.answers.map((a) => ({
          id: a.id,
          body: a.body,
          by: a.answeredByType,
          status: a.status,
        })),
        answered: q.answers.some((a) => a.answeredByType === 'PARTNER' && a.status !== 'REJECTED'),
      })),
      total,
    };
  }

  /** Partner answers are stored PENDING and published only through the existing answer moderation. */
  async partnerAnswer(
    partner: { id: string; userId: string },
    questionId: string,
    body: string,
    ctx: ClientCtx,
  ) {
    assertCleanText(body);
    const q = await this.prisma.productQuestion.findFirst({
      where: { publicId: questionId, product: { partnerId: partner.id } },
      include: { answers: true },
    });
    if (!q) throw new NotFoundException();
    if (q.status !== 'APPROVED') throw new ConflictException('The question is not published');
    if (q.answers.some((a) => a.answeredByType === 'PARTNER' && a.status !== 'REJECTED'))
      throw new ConflictException('You have already answered this question');
    const a = await this.prisma.$transaction(async (tx) => {
      const row = await tx.productAnswer.create({
        data: {
          questionId: q.id,
          body: body.trim(),
          answeredByType: 'PARTNER',
          answeredBy: partner.userId,
          partnerId: partner.id,
          status: 'PENDING',
        },
      });
      await this.audit.record(
        {
          actorId: partner.userId,
          action: 'question.partner_answer_submitted',
          entityType: 'product_question',
          entityId: q.id,
          metadata: { partnerId: partner.id },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return row;
    });
    return { id: a.id, status: a.status };
  }

  // ───────────── Q&A ─────────────
  async questionsFor(slug: string, page: number, pageSize: number) {
    const p = await this.prisma.product.findFirst({
      where: { slug, status: 'PUBLISHED', enabled: true, ...excludeSamples(this.env) },
      select: { id: true, partner: { select: { displayName: true } } },
    });
    if (!p) throw new NotFoundException();
    const where = { productId: p.id, status: 'APPROVED' as const };
    const [rows, total] = await Promise.all([
      this.prisma.productQuestion.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { answers: { where: { status: 'APPROVED' }, orderBy: { createdAt: 'asc' } } },
      }),
      this.prisma.productQuestion.count({ where }),
    ]);
    return {
      items: rows.map((q) => ({
        id: q.publicId,
        body: q.body,
        createdAt: q.createdAt,
        answers: q.answers.map((a) => ({
          id: a.id,
          body: a.body,
          by: a.answeredByType === 'PARTNER' ? 'Provider' : 'Fincaploan team',
          byName: a.answeredByType === 'PARTNER' ? p.partner.displayName : null,
          at: a.createdAt,
        })),
      })),
      meta: { page, pageSize, total },
    };
  }

  async ask(userId: string, slug: string, body: string, ctx: ClientCtx) {
    assertCleanText(body);
    const c = await this.customer(userId);
    const p = await this.prisma.product.findFirst({
      where: { slug, status: 'PUBLISHED', enabled: true, ...excludeSamples(this.env) },
      select: { id: true },
    });
    if (!p) throw new NotFoundException();
    const pending = await this.prisma.productQuestion.count({
      where: { askedBy: c.id, status: 'PENDING' },
    });
    if (pending >= 5)
      throw new HttpException(
        'You have several questions awaiting review',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const q = await this.prisma.$transaction(async (tx) => {
      const row = await tx.productQuestion.create({
        data: { publicId: publicId('qst'), productId: p.id, askedBy: c.id, body: body.trim() },
      });
      await this.audit.record(
        {
          actorId: userId,
          action: 'question.asked',
          entityType: 'product_question',
          entityId: row.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return row;
    });
    return { id: q.publicId, status: q.status };
  }

  async adminQuestions(status: ModerationStatus | undefined, page: number, pageSize: number) {
    const where: Prisma.ProductQuestionWhereInput = status ? { status } : {};
    const [rows, total] = await Promise.all([
      this.prisma.productQuestion.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          product: { select: { slug: true, name: true } },
          answers: { orderBy: { createdAt: 'asc' } },
        },
      }),
      this.prisma.productQuestion.count({ where }),
    ]);
    return {
      items: rows.map((q) => ({
        id: q.publicId,
        body: q.body,
        status: q.status,
        product: q.product,
        createdAt: q.createdAt,
        answers: q.answers.map((a) => ({
          id: a.id,
          body: a.body,
          status: a.status,
          by: a.answeredByType,
        })),
      })),
      total,
    };
  }

  async moderateQuestion(
    id: string,
    actorId: string,
    decision: 'APPROVED' | 'REJECTED',
    ctx: ClientCtx,
  ) {
    const q = await this.prisma.productQuestion.findUnique({ where: { publicId: id } });
    if (!q) throw new NotFoundException();
    if (q.status !== 'PENDING') throw new ConflictException('Already moderated');
    await this.prisma.$transaction(async (tx) => {
      await tx.productQuestion.update({
        where: { id: q.id },
        data: { status: decision, moderatedBy: actorId },
      });
      await this.audit.record(
        {
          actorId,
          action: `question.${decision.toLowerCase()}`,
          entityType: 'product_question',
          entityId: q.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  /** Staff answers are authored by a moderator, so they publish immediately (the question itself must be approved). */
  async answer(id: string, actorId: string, body: string, ctx: ClientCtx) {
    assertCleanText(body);
    const q = await this.prisma.productQuestion.findUnique({
      where: { publicId: id },
      include: { product: { select: { partnerId: true } } },
    });
    if (!q) throw new NotFoundException();
    if (q.status !== 'APPROVED')
      throw new ConflictException('Approve the question before answering');
    const a = await this.prisma.$transaction(async (tx) => {
      const row = await tx.productAnswer.create({
        data: {
          questionId: q.id,
          body: body.trim(),
          answeredByType: 'STAFF',
          answeredBy: actorId,
          partnerId: q.product.partnerId,
          status: 'APPROVED',
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'question.answered',
          entityType: 'product_question',
          entityId: q.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return row;
    });
    return { id: a.id };
  }

  async moderateAnswer(
    answerId: string,
    actorId: string,
    decision: 'APPROVED' | 'REJECTED',
    ctx: ClientCtx,
  ) {
    const a = await this.prisma.productAnswer.findUnique({ where: { id: answerId } });
    if (!a) throw new NotFoundException();
    if (a.status !== 'PENDING') throw new ConflictException('Already moderated');
    await this.prisma.$transaction(async (tx) => {
      await tx.productAnswer.update({ where: { id: a.id }, data: { status: decision } });
      await this.audit.record(
        {
          actorId,
          action: `answer.${decision.toLowerCase()}`,
          entityType: 'product_answer',
          entityId: a.id,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }
}
