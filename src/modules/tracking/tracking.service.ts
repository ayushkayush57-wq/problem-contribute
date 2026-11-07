import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { LinkEvents } from '../../common/hooks/hooks.module';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { classify, ClickBuffer } from './click-buffer.service';

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;
/** Affiliate sub-IDs: opaque publisher tags kept in the link's utm JSON and echoed on the landing URL and postbacks. */
const SUB_KEYS = ['sub1', 'sub2', 'sub3'] as const;
const UTM_VALUE = /^[A-Za-z0-9_.-]{1,60}$/;
const MAX_LINKS_PER_PARTICIPANT = 50;
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

interface Ctx {
  ip?: string;
  requestId?: string;
}

export interface ResolvedLink {
  id: string;
  publisherId: string;
  campaignId: string;
  productSlug: string | null;
  path: string;
  utm: Record<string, string>;
}

@Injectable()
export class TrackingService {
  private readonly cache = new Map<string, { at: number; link: ResolvedLink | null }>();
  private readonly ipWindow = new Map<string, { windowStart: number; n: number }>();
  private static readonly CACHE_MS = 15_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clicks: ClickBuffer,
    private readonly pii: PiiService,
    private readonly linkEvents: LinkEvents,
    @Inject(APP_ENV) private readonly env: Env,
  ) {
    this.linkEvents.onChange(() => this.cache.clear());
  }

  private code(): string {
    const b = randomBytes(10);
    return Array.from(b, (x) => B62[x % 62]).join('');
  }

  /** Every check happens here, server-side, on every link creation. */
  async createLink(
    publisherUserId: string,
    d: {
      campaignId: string;
      landingPageId: string;
      productId?: string;
      utm?: Record<string, string>;
      expiresAt?: Date;
    },
    ctx: Ctx,
  ) {
    const publisher = await this.prisma.publisher.findUnique({
      where: { userId: publisherUserId },
    });
    if (!publisher || publisher.status !== 'ACTIVE')
      throw new ForbiddenException('Your account is not active');
    const part = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_publisherId: { campaignId: d.campaignId, publisherId: publisher.id } },
      include: { campaign: { include: { products: true, landingPages: true } } },
    });
    if (!part || part.status !== 'APPROVED')
      throw new ForbiddenException('You are not approved for this campaign');
    const c = part.campaign;
    const now = new Date();
    if (c.status !== 'ACTIVE' || c.startsAt > now || c.endsAt <= now)
      throw new ConflictException('Campaign is not active');
    if (
      c.requiresContentApproval &&
      !(await this.prisma.contentSubmission.count({
        where: { participantId: part.id, status: 'APPROVED' },
      }))
    ) {
      throw new ForbiddenException(
        'This campaign needs approved content before you can generate links',
      );
    }
    const landing = c.landingPages.find((l) => l.id === d.landingPageId);
    if (!landing) throw new BadRequestException('Landing page is not approved for this campaign');
    if (d.productId && !c.products.some((p) => p.productId === d.productId))
      throw new BadRequestException('Product is not part of this campaign');
    if (d.expiresAt && d.expiresAt > c.endsAt)
      throw new BadRequestException('Link cannot outlive the campaign');
    if (
      (await this.prisma.trackingLink.count({
        where: { participantId: part.id, status: 'ACTIVE' },
      })) >= MAX_LINKS_PER_PARTICIPANT
    )
      throw new ConflictException('Link limit reached');
    const utm: Record<string, string> = {};
    for (const [k, v] of Object.entries(d.utm ?? {})) {
      if (![...UTM_KEYS, ...SUB_KEYS].includes(k as never) || !UTM_VALUE.test(v))
        throw new BadRequestException(`Invalid UTM parameter ${k}`);
      utm[k] = v;
    }
    utm.utm_source ??= publisher.publicId;
    utm.utm_campaign ??= c.code.toLowerCase();

    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const link = await this.prisma.$transaction(async (tx) => {
          const l = await tx.trackingLink.create({
            data: {
              publicCode: this.code(),
              participantId: part.id,
              campaignId: c.id,
              publisherId: publisher.id,
              productId: d.productId,
              landingPageId: landing.id,
              utm,
              expiresAt: d.expiresAt,
            },
          });
          await this.audit.record(
            {
              actorId: publisherUserId,
              action: 'tracking_link.created',
              entityType: 'tracking_link',
              entityId: l.id,
              metadata: { campaignId: c.id },
              ip: ctx.ip,
              requestId: ctx.requestId,
            },
            tx,
          );
          return l;
        });
        return this.linkView(link);
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      }
    }
    throw new ConflictException('Could not allocate a link code');
  }

  linkView(l: {
    id: string;
    publicCode: string;
    campaignId: string;
    status: string;
    expiresAt: Date | null;
    createdAt: Date;
    utm: Prisma.JsonValue;
  }) {
    return {
      id: l.id,
      url: `${this.env.PUBLIC_BASE_URL}/r/${l.publicCode}`,
      code: l.publicCode,
      campaignId: l.campaignId,
      status: l.status,
      expiresAt: l.expiresAt,
      createdAt: l.createdAt,
      utm: l.utm,
    };
  }

  async qr(publisherUserId: string, linkId: string): Promise<string> {
    const l = await this.prisma.trackingLink.findFirst({
      where: { id: linkId, status: 'ACTIVE', publisher: { userId: publisherUserId } },
    });
    if (!l) throw new NotFoundException();
    return QRCode.toString(`${this.env.PUBLIC_BASE_URL}/r/${l.publicCode}`, {
      type: 'svg',
      margin: 1,
      width: 256,
    });
  }

  async revoke(publisherUserId: string, linkId: string) {
    const r = await this.prisma.trackingLink.updateMany({
      where: { id: linkId, status: 'ACTIVE', publisher: { userId: publisherUserId } },
      data: { status: 'REVOKED' },
    });
    if (r.count !== 1) throw new NotFoundException();
    this.cache.clear();
  }

  mine(publisherUserId: string) {
    return this.prisma.trackingLink
      .findMany({
        where: { publisher: { userId: publisherUserId } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      })
      .then((rows) => rows.map((l) => this.linkView(l)));
  }

  // ───────────── resolution & click capture ─────────────
  /** Resolves a public code to a live, fully authorised destination, or null. Briefly cached (revocation lag <= 15s). */
  async resolve(code: string): Promise<ResolvedLink | null> {
    const hit = this.cache.get(code);
    if (hit && Date.now() - hit.at < TrackingService.CACHE_MS) return hit.link;
    const l = await this.prisma.trackingLink.findUnique({
      where: { publicCode: code },
      include: { campaign: true, participant: true, publisher: true, landing: true },
    });
    const now = new Date();
    let link: ResolvedLink | null = null;
    if (
      l &&
      l.status === 'ACTIVE' &&
      (!l.expiresAt || l.expiresAt > now) &&
      l.participant.status === 'APPROVED' &&
      l.publisher.status === 'ACTIVE' &&
      l.campaign.status === 'ACTIVE' &&
      l.campaign.startsAt <= now &&
      l.campaign.endsAt > now
    ) {
      const product = l.productId
        ? await this.prisma.product.findUnique({
            where: { id: l.productId },
            select: { slug: true },
          })
        : null;
      link = {
        id: l.id,
        publisherId: l.publisherId,
        campaignId: l.campaignId,
        productSlug: product?.slug ?? null,
        path: l.landing.path,
        utm: l.utm as Record<string, string>,
      };
    }
    if (this.cache.size > 5000) this.cache.clear();
    this.cache.set(code, { at: Date.now(), link });
    return link;
  }

  /** Destination is built only from stored, validated parts; no caller-supplied URL is ever followed. */
  destination(link: ResolvedLink, clickId: string): string {
    const u = new URL(link.path, this.env.PUBLIC_BASE_URL);
    if (u.origin !== new URL(this.env.PUBLIC_BASE_URL).origin)
      throw new Error('refusing cross-origin destination');
    for (const [k, v] of Object.entries(link.utm)) u.searchParams.set(k, v);
    if (link.productSlug) u.searchParams.set('product', link.productSlug);
    u.searchParams.set('fin_ref', clickId);
    return u.toString();
  }

  recordClick(
    link: ResolvedLink,
    meta: { ip?: string; ua?: string; referer?: string; visitorId?: string },
  ): string {
    const clickId = publicId('clk', 16).slice(4);
    const key = `${link.id}:${meta.ip ?? ''}`;
    const w = this.ipWindow.get(key);
    const now = Date.now();
    if (!w || now - w.windowStart > 60_000) this.ipWindow.set(key, { windowStart: now, n: 1 });
    else w.n++;
    if (this.ipWindow.size > 20_000) this.ipWindow.clear();
    const { klass, reason } = classify(meta.ua, this.ipWindow.get(key)!.n);
    let referrerHost: string | undefined;
    try {
      referrerHost = meta.referer ? new URL(meta.referer).hostname : undefined;
    } catch {
      referrerHost = undefined;
    }
    this.clicks.add({
      publicClickId: clickId,
      linkId: link.id,
      publisherId: link.publisherId,
      campaignId: link.campaignId,
      ipHash: meta.ip ? this.pii.blindIndex(`ip:${meta.ip}`) : null,
      uaHash: meta.ua ? this.pii.blindIndex(`ua:${meta.ua}`) : null,
      referrerHost,
      klass,
      reason,
      visitorId: meta.visitorId,
    });
    return clickId;
  }

  // ───────────── reporting (counts only, never personal data) ─────────────
  async summary(scope: { publisherId?: string; campaignId?: string }, from: Date, to: Date) {
    const range = { gte: from, lt: to };
    const w = { publisherId: scope.publisherId, campaignId: scope.campaignId };
    const [clicksByClass, uniqueVisitors, leads, convs] = await Promise.all([
      this.prisma.clickEvent.groupBy({
        by: ['klass'],
        where: { ...w, occurredAt: range },
        _count: { _all: true },
      }),
      this.prisma.clickEvent.findMany({
        where: { ...w, occurredAt: range, klass: 'VALID', visitorId: { not: null } },
        distinct: ['visitorId'],
        select: { visitorId: true },
      }),
      this.prisma.attributionRecord.count({ where: { ...w, attributedAt: range } }),
      this.prisma.conversionEvent.groupBy({
        by: ['type', 'status'],
        where: { ...w, createdAt: range },
        _count: { _all: true },
      }),
    ]);
    const cc = (k: string) => clicksByClass.find((c) => c.klass === k)?._count._all ?? 0;
    const cv = (type: string, status: string) =>
      convs.find((c) => c.type === type && c.status === status)?._count._all ?? 0;
    const types = [
      'LEAD',
      'QUALIFIED_LEAD',
      'APPLICATION',
      'PARTNER_CONFIRMED',
      'DISBURSED_OR_ISSUED',
    ];
    return {
      range: { from: from.toISOString(), to: to.toISOString(), timeZone: 'UTC' },
      clicks: {
        raw: cc('VALID') + cc('SUSPECTED_BOT'),
        valid: cc('VALID'),
        suspectedBot: cc('SUSPECTED_BOT'),
        uniqueConsentedVisitors: uniqueVisitors.length,
      },
      attributedLeads: leads,
      conversions: Object.fromEntries(
        types.map((t) => [
          t,
          { valid: cv(t, 'VALID'), rejected: cv(t, 'REJECTED'), reversed: cv(t, 'REVERSED') },
        ]),
      ),
      definitions: {
        raw: 'Every redirect hit, including bots.',
        valid: 'Raw clicks not classified as suspected bot traffic.',
        uniqueConsentedVisitors:
          'Distinct first-party visitor ids; only counted for visitors who consented to tracking, so it understates true uniques.',
        attributedLeads:
          'Leads whose attribution record points at this scope; one attribution per lead, never overwritten.',
        conversions:
          'valid = counted; rejected = failed a rule (cap, fraud flag); reversed = withdrawn later. Payable status is decided by the commission engine, not here.',
        source: 'click_events, attribution_records, conversion_events (primary database).',
      },
    };
  }
}
