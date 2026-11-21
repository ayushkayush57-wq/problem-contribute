import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { excludeSamples } from '../../common/sample-products';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { APPLY_CONSENT_VERSION, applyConsentText, buttonLabel } from './consent';

export interface Ctx {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}
export interface GateInput {
  name: string;
  email: string;
}

const INTENT_TTL_MS = 30 * 60_000;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const DEVICE_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** a***@example.com : enough to recognise, not enough to contact. */
export function maskEmail(e: string | null): string | null {
  if (!e) return e;
  const [u, d] = e.split('@');
  return d ? `${(u ?? '').slice(0, 1)}***@${d}` : '***';
}
/** Initials plus the first letter of each later word: "A. K***". */
export function maskName(n: string | null): string | null {
  if (!n) return n;
  return n
    .trim()
    .split(/\s+/)
    .map((w, i) => (i === 0 ? `${w.slice(0, 1)}.` : `${w.slice(0, 1)}***`))
    .join(' ');
}

export function deviceClass(ua: string | undefined): string {
  const s = (ua ?? '').toLowerCase();
  if (!s) return 'UNKNOWN';
  if (/bot|crawl|spider|headless/.test(s)) return 'BOT';
  if (/ipad|tablet/.test(s)) return 'TABLET';
  if (/mobi|android|iphone/.test(s)) return 'MOBILE';
  return 'DESKTOP';
}

/** Appends `fin_click=<our click id>` so a provider's later postback can be matched back to this click. */
export function withClickParam(destination: string, clickId: string): string {
  const u = new URL(destination);
  u.searchParams.set('fin_click', clickId);
  return u.toString();
}

@Injectable()
export class ApplyService {
  private readonly log = new Logger(ApplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** A product the public can see and that has somewhere to hand the visitor to. */
  private async product(slug: string) {
    const p = await this.prisma.product.findFirst({
      where: {
        slug,
        status: 'PUBLISHED',
        enabled: true,
        ...excludeSamples(this.env),
        partner: { status: 'APPROVED' },
        category: { active: true },
      },
      select: {
        id: true,
        slug: true,
        partnerId: true,
        partnerApplyUrl: true,
        category: { select: { vertical: true } },
      },
    });
    if (!p) throw new NotFoundException('product not found');
    return p;
  }

  private checkDevice(deviceId: string | undefined): string | undefined {
    if (deviceId === undefined) return undefined;
    if (!DEVICE_RE.test(deviceId)) throw new BadRequestException('invalid deviceId');
    return deviceId;
  }

  /** What the page needs before it shows the button: is a hand-off possible, and is the gate needed for this device. */
  async config(slug: string, deviceId?: string) {
    const p = await this.product(slug);
    const vertical = p.category.vertical as 'LOAN' | 'INSURANCE';
    const dev = this.checkDevice(deviceId);
    const known = dev
      ? await this.prisma.applyIdentity.findFirst({
          where: { deviceId: dev, withdrawnAt: null, consentVersion: APPLY_CONSENT_VERSION },
          select: { id: true },
        })
      : null;
    return {
      available: !!p.partnerApplyUrl,
      kind: vertical,
      buttonLabel: buttonLabel(vertical),
      needsGate: !known,
      consent: { text: applyConsentText(this.env.SITE_NAME), version: APPLY_CONSENT_VERSION },
    };
  }

  private newToken(): { token: string; hash: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: sha(token) };
  }

  /**
   * Registers who is about to leave, before they leave. Guests: the gate form (name + email, once per device) is the
   * consent; a known device is not asked again. Signed-in customers are never asked: their account is the identity.
   */
  async createIntent(
    input: {
      slug: string;
      deviceId?: string;
      clickRef?: string;
      gate?: GateInput;
      consentVersion?: number;
    },
    customerId: string | null,
    ctx: Ctx,
  ) {
    const p = await this.product(input.slug);
    if (!p.partnerApplyUrl) throw new ConflictException('This product has no provider hand-off');
    const dev = this.checkDevice(input.deviceId);
    let identityId: string | null = null;

    if (!customerId) {
      if (!dev) throw new BadRequestException('deviceId is required');
      const known = await this.prisma.applyIdentity.findFirst({
        where: { deviceId: dev, withdrawnAt: null, consentVersion: APPLY_CONSENT_VERSION },
        orderBy: { consentAt: 'desc' },
        select: { id: true },
      });
      if (known) identityId = known.id;
      else {
        if (!input.gate)
          throw new ConflictException({
            code: 'GATE_REQUIRED',
            message: 'Name and email are needed first',
          });
        // The visitor must have been shown the CURRENT wording. A stale page (old version) is refused so a record
        // can never claim consent to text the person did not see.
        if (input.consentVersion !== APPLY_CONSENT_VERSION)
          throw new ConflictException({
            code: 'CONSENT_CHANGED',
            message: 'The consent wording changed; reload the page',
          });
        const text = applyConsentText(this.env.SITE_NAME);
        const rec = await this.prisma.applyIdentity.create({
          data: {
            deviceId: dev,
            nameEncrypted: this.pii.encrypt(input.gate.name.trim()),
            emailEncrypted: this.pii.encrypt(input.gate.email.trim().toLowerCase()),
            emailHash: this.pii.blindIndex(input.gate.email),
            consentText: text,
            consentVersion: APPLY_CONSENT_VERSION,
            consentIp: ctx.ip,
            consentUserAgent: ctx.userAgent,
            productId: p.id,
            partnerId: p.partnerId,
          },
        });
        identityId = rec.id;
      }
    }

    const { token, hash } = this.newToken();
    await this.prisma.applyIntent.create({
      data: {
        tokenHash: hash,
        identityId,
        customerId,
        productId: p.id,
        partnerId: p.partnerId,
        deviceId: dev,
        clickRef:
          input.clickRef && /^[A-Za-z0-9_-]{6,64}$/.test(input.clickRef) ? input.clickRef : null,
        expiresAt: new Date(Date.now() + INTENT_TTL_MS),
      },
    });
    return { token, url: `/api/v1/go/${token}` };
  }

  /**
   * Resolves the token, records the click, and returns where to send the visitor.
   * Tracking must NEVER block the redirect: any failure while saving the click is caught, noted on the row when
   * possible, and the destination is returned regardless.
   */
  async recordClick(
    token: string,
    ctx: Ctx,
  ): Promise<{ destination: string | null; fallback: string }> {
    const fallback = this.env.PUBLIC_BASE_URL;
    const intent = await this.prisma.applyIntent.findUnique({
      where: { tokenHash: sha(token) },
      include: { identity: { select: { withdrawnAt: true } } },
    });
    if (!intent || intent.expiresAt < new Date()) return { destination: null, fallback };
    const product = await this.prisma.product.findUnique({
      where: { id: intent.productId },
      select: { partnerApplyUrl: true, slug: true, category: { select: { vertical: true } } },
    });
    if (!product?.partnerApplyUrl)
      return { destination: null, fallback: `${fallback}/products/${product?.slug ?? ''}` };
    const clickId = publicId('apc', 14);
    // A withdrawn identity may still be sent on, but is no longer attached to the click.
    const identityId = intent.identity?.withdrawnAt ? null : intent.identityId;
    try {
      const attr = intent.clickRef ? await this.attribution(intent.clickRef) : null;
      await this.prisma.applyClick.create({
        data: {
          publicId: clickId,
          productId: intent.productId,
          partnerId: intent.partnerId,
          vertical: product.category.vertical,
          identityId,
          customerId: intent.customerId,
          deviceId: intent.deviceId,
          clickRef: intent.clickRef,
          publisherId: attr?.publisherId,
          campaignId: attr?.campaignId,
          trackingLinkId: attr?.linkId,
          ip: ctx.ip,
          userAgent: ctx.userAgent,
          deviceClass: deviceClass(ctx.userAgent),
          destinationUrl: product.partnerApplyUrl,
          outcome: 'REDIRECTED',
        },
      });
    } catch (e) {
      this.log.error(
        `apply click not recorded (visitor still redirected): ${(e as Error).message}`,
      );
    }
    return { destination: withClickParam(product.partnerApplyUrl, clickId), fallback };
  }

  /** The "continue without saving" path: no identity, still logged best-effort, still redirects. */
  async direct(slug: string, ctx: Ctx): Promise<{ destination: string | null; fallback: string }> {
    const fallback = this.env.PUBLIC_BASE_URL;
    let p;
    try {
      p = await this.product(slug);
    } catch {
      return { destination: null, fallback };
    }
    if (!p.partnerApplyUrl) return { destination: null, fallback: `${fallback}/products/${slug}` };
    const clickId = publicId('apc', 14);
    try {
      await this.prisma.applyClick.create({
        data: {
          publicId: clickId,
          productId: p.id,
          partnerId: p.partnerId,
          vertical: p.category.vertical,
          ip: ctx.ip,
          userAgent: ctx.userAgent,
          deviceClass: deviceClass(ctx.userAgent),
          destinationUrl: p.partnerApplyUrl,
          outcome: 'DIRECT',
        },
      });
    } catch (e) {
      this.log.error(`direct apply click not recorded: ${(e as Error).message}`);
    }
    return { destination: withClickParam(p.partnerApplyUrl, clickId), fallback };
  }

  /** Stamps campaign and publisher from the publisher click the visitor arrived with, at click time. */
  private async attribution(clickRef: string) {
    const c = await this.prisma.clickEvent.findUnique({
      where: { publicClickId: clickRef },
      select: { publisherId: true, campaignId: true, linkId: true },
    });
    return c;
  }

  /**
   * Withdrawal that actually works: every identity for this email is marked withdrawn and its name and email are
   * erased. The consent record (text, version, time) stays as proof of what was agreed and when it ended. Pending
   * hand-off tokens are deleted so nothing already registered can still carry the identity.
   */
  async withdraw(email: string, ctx: Ctx): Promise<{ withdrawn: number }> {
    const hash = this.pii.blindIndex(email);
    const rows = await this.prisma.applyIdentity.findMany({
      where: { emailHash: hash, withdrawnAt: null },
      select: { id: true },
    });
    if (!rows.length) return { withdrawn: 0 };
    const ids = rows.map((r) => r.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.applyIntent.deleteMany({ where: { identityId: { in: ids } } });
      await tx.applyIdentity.updateMany({
        where: { id: { in: ids } },
        data: {
          withdrawnAt: new Date(),
          nameEncrypted: null,
          emailEncrypted: null,
          emailHash: null,
        },
      });
      await this.audit.record(
        {
          actorType: 'SYSTEM',
          action: 'apply.consent_withdrawn',
          entityType: 'apply_identity',
          metadata: { count: ids.length },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
    return { withdrawn: ids.length };
  }

  /**
   * A provider tells us an apply click converted (or that it withdrew the conversion). The click must belong to the
   * authenticated provider, otherwise the event is IGNORED silently (no probing for other providers' click ids).
   * Idempotent on the provider's event id, shared with the lead webhooks in webhook_events.
   */
  async postback(
    partnerId: string,
    ev: {
      eventId: string;
      clickId: string;
      type: 'CONVERTED' | 'REVERSED';
      amountMinor?: number;
      reference?: string;
    },
  ): Promise<{ result: 'APPLIED' | 'IGNORED' | 'DUPLICATE' | 'STALE' }> {
    const source = `partner:${partnerId}`;
    try {
      await this.prisma.webhookEvent.create({
        data: {
          source,
          eventId: ev.eventId,
          type: `APPLY_${ev.type}`,
          payload: ev as unknown as Prisma.InputJsonValue,
          signatureOk: true,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        return { result: 'DUPLICATE' };
      throw e;
    }
    const finish = async (result: 'APPLIED' | 'IGNORED' | 'STALE') => {
      await this.prisma.webhookEvent.update({
        where: { source_eventId: { source, eventId: ev.eventId } },
        data: { result },
      });
      return { result };
    };
    const click = await this.prisma.applyClick.findUnique({ where: { publicId: ev.clickId } });
    if (!click || click.partnerId !== partnerId) return finish('IGNORED');
    if (ev.type === 'CONVERTED') {
      if (click.convertedAt && !click.reversedAt) return finish('STALE'); // already converted
      await this.prisma.applyClick.update({
        where: { id: click.id },
        data: {
          convertedAt: new Date(),
          reversedAt: null,
          conversionRef: ev.reference?.slice(0, 100) ?? null,
          conversionAmountMinor: ev.amountMinor !== undefined ? BigInt(ev.amountMinor) : null,
        },
      });
      return finish('APPLIED');
    }
    if (!click.convertedAt || click.reversedAt) return finish('STALE'); // nothing to reverse
    await this.prisma.applyClick.update({
      where: { id: click.id },
      data: { reversedAt: new Date() },
    });
    return finish('APPLIED');
  }

  // ───────────────────────────── admin desk ─────────────────────────────

  private deskWhere(q: {
    search?: string;
    vertical?: string;
    outcome?: string;
    from?: Date;
    to?: Date;
    productId?: string;
    publisherId?: string;
  }): Prisma.ApplyClickWhereInput {
    return {
      ...(q.vertical ? { vertical: q.vertical as 'LOAN' | 'INSURANCE' } : {}),
      ...(q.outcome ? { outcome: q.outcome } : {}),
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.publisherId ? { publisherId: q.publisherId } : {}),
      ...(q.from || q.to
        ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
        : {}),
      // search matches a known email exactly (blind index) or the click id; names are encrypted and not searchable
      ...(q.search
        ? {
            OR: [
              { publicId: q.search },
              { identity: { emailHash: this.pii.blindIndex(q.search) } },
            ],
          }
        : {}),
    };
  }

  /** Rows for the desk. PAN is only ever the masked summary from KYC; nothing raw leaves the server. */
  async desk(
    q: Parameters<ApplyService['deskWhere']>[0] & { page: number; pageSize: number },
    reveal: boolean,
  ) {
    const where = this.deskWhere(q);
    const [rows, total] = await Promise.all([
      this.prisma.applyClick.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { identity: true },
      }),
      this.prisma.applyClick.count({ where }),
    ]);
    return {
      data: await this.present(rows, reveal),
      meta: { total, page: q.page, pageSize: q.pageSize },
    };
  }

  private async present(
    rows: Prisma.ApplyClickGetPayload<{ include: { identity: true } }>[],
    reveal: boolean,
  ) {
    const nm = (v: string | null) => (reveal ? v : maskName(v));
    const em = (v: string | null) => (reveal ? v : maskEmail(v));
    const pIds = [...new Set(rows.map((r) => r.productId))];
    const partnerIds = [...new Set(rows.map((r) => r.partnerId))];
    const custIds = [...new Set(rows.map((r) => r.customerId).filter((x): x is string => !!x))];
    const pubIds = [...new Set(rows.map((r) => r.publisherId).filter((x): x is string => !!x))];
    const campIds = [...new Set(rows.map((r) => r.campaignId).filter((x): x is string => !!x))];
    const [products, partners, customers, pubs, camps, kyc] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: pIds } },
        select: { id: true, name: true, slug: true },
      }),
      this.prisma.partner.findMany({
        where: { id: { in: partnerIds } },
        select: { id: true, displayName: true },
      }),
      this.prisma.customer.findMany({
        where: { id: { in: custIds } },
        select: { id: true, fullName: true, emailEncrypted: true, phoneLast4: true },
      }),
      this.prisma.publisher.findMany({
        where: { id: { in: pubIds } },
        select: { id: true, displayName: true },
      }),
      this.prisma.campaign.findMany({
        where: { id: { in: campIds } },
        select: { id: true, name: true },
      }),
      this.prisma.kycRecord.findMany({
        where: { customerId: { in: custIds }, kind: 'PAN' },
        orderBy: { createdAt: 'desc' },
        select: { customerId: true, maskedSummary: true },
      }),
    ]);
    const by = <T extends { id: string }>(a: T[]) => new Map(a.map((x) => [x.id, x]));
    const P = by(products),
      PA = by(partners),
      C = by(customers),
      PU = by(pubs),
      CA = by(camps);
    return rows.map((r) => {
      const cust = r.customerId ? C.get(r.customerId) : undefined;
      const pan = r.customerId
        ? (
            kyc.find((k) => k.customerId === r.customerId)?.maskedSummary as
              { panMasked?: string } | undefined
          )?.panMasked
        : undefined;
      return {
        id: r.publicId,
        at: r.createdAt,
        vertical: r.vertical,
        product: P.get(r.productId) ?? null,
        provider: PA.get(r.partnerId)?.displayName ?? null,
        /** `account` = signed-in customer, `form` = typed into the gate by a guest, `none` = no identity. */
        applicantKind: cust ? 'account' : r.identity ? 'form' : 'none',
        applicant: cust
          ? {
              name: nm(cust.fullName),
              email: em(cust.emailEncrypted ? this.pii.decrypt(cust.emailEncrypted) : null),
              pan: pan ?? null,
              phoneLast4: cust.phoneLast4,
            }
          : r.identity
            ? {
                name: nm(
                  r.identity.nameEncrypted ? this.pii.decrypt(r.identity.nameEncrypted) : null,
                ),
                email: em(
                  r.identity.emailEncrypted ? this.pii.decrypt(r.identity.emailEncrypted) : null,
                ),
                withdrawn: !!r.identity.withdrawnAt,
              }
            : null,
        consent: r.identity
          ? {
              text: r.identity.consentText,
              version: r.identity.consentVersion,
              at: r.identity.consentAt,
              ip: r.identity.consentIp,
              withdrawnAt: r.identity.withdrawnAt,
            }
          : null,
        publisher: r.publisherId ? (PU.get(r.publisherId)?.displayName ?? null) : null,
        campaign: r.campaignId ? (CA.get(r.campaignId)?.name ?? null) : null,
        clickRef: r.clickRef,
        device: r.deviceClass,
        ip: r.ip,
        outcome: r.outcome,
        trackingError: r.trackingError,
        converted: !!r.convertedAt && !r.reversedAt,
        reversed: !!r.reversedAt,
        convertedAt: r.convertedAt,
        conversionAmountMinor: r.conversionAmountMinor?.toString() ?? null,
      };
    });
  }

  /** CSV of the desk, honouring the same filters. Contains personal data: gated by the caller's permission and audited. */
  async *csv(q: Parameters<ApplyService['deskWhere']>[0]): AsyncGenerator<string> {
    const esc = (v: unknown) => {
      let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
      // CSV injection: a cell that starts with = + - @ would run as a formula in a spreadsheet
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    yield [
      'when',
      'click_id',
      'type',
      'product',
      'provider',
      'applicant_kind',
      'name',
      'email',
      'pan_masked',
      'consent_version',
      'consent_at',
      'consent_ip',
      'publisher',
      'campaign',
      'device',
      'ip',
      'outcome',
      'converted',
    ].join(',') + '\n';
    const where = this.deskWhere(q);
    let cursor: bigint | undefined;
    for (;;) {
      const rows = await this.prisma.applyClick.findMany({
        where,
        orderBy: { id: 'desc' },
        take: 500,
        include: { identity: true },
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (!rows.length) break;
      for (const d of await this.present(rows, true))
        yield [
          d.at,
          d.id,
          d.vertical,
          d.product?.name,
          d.provider,
          d.applicantKind,
          d.applicant?.name,
          d.applicant?.email,
          (d.applicant as { pan?: string } | null)?.pan,
          d.consent?.version,
          d.consent?.at,
          d.consent?.ip,
          d.publisher,
          d.campaign,
          d.device,
          d.ip,
          d.outcome,
          d.converted,
        ]
          .map(esc)
          .join(',') + '\n';
      cursor = rows[rows.length - 1]!.id;
      if (rows.length < 500) break;
    }
  }
}
