import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { CryptoService } from '../../common/crypto/crypto.service';
import { ConversionHooks } from '../../common/hooks/hooks.module';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobContext, JobsService } from '../../infrastructure/jobs/jobs.service';
import { AuditService } from '../audit/audit.service';

export interface PostbackConfig {
  url: string;
  method: 'GET' | 'POST';
  enabled: boolean;
  secretEncrypted: string;
}
const key = (publisherId: string) => `publisher.postback.${publisherId}`;
const TIMEOUT_MS = 5000;

/** Canonical string that is signed: params sorted by key, `k=v` joined with `&`, values as sent (before URL encoding). */
export const canonical = (p: Record<string, string>): string =>
  Object.keys(p)
    .sort()
    .map((k) => `${k}=${p[k]}`)
    .join('&');

function privateAddress(ip: string): boolean {
  if (ip.includes(':')) return /^(::1|f[cd]|fe80)/i.test(ip) || ip === '::';
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/**
 * Server-to-server conversion postbacks for affiliates. Fired from the existing `conversion.validated` hook, delivered by
 * the durable job queue with exponential backoff, signed with a per-publisher secret, logged in webhook_events.
 */
@Injectable()
export class PostbackService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly jobs: JobsService,
    private readonly hooks: ConversionHooks,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    // Enqueue only: a failing postback must never fail or retry the commission side of the same conversion event.
    this.hooks.onValidated(async (c) => {
      await this.jobs.enqueue(
        'postback.deliver',
        { conversionId: c.id },
        { dedupeKey: `pb:${c.id}`, maxAttempts: 6 },
      );
    });
    this.jobs.register<{ conversionId: string }>(
      'postback.deliver',
      (p, ctx) => this.deliver(p.conversionId, ctx),
      {
        baseBackoffMs: 30_000,
      },
    );
  }

  // ───────────── configuration ─────────────
  private async assertSafeUrl(raw: string): Promise<URL> {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new BadRequestException('Invalid URL');
    }
    const prod = this.env.NODE_ENV === 'production';
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && !prod))
      throw new BadRequestException('Postback URL must use https');
    if (u.username || u.password)
      throw new BadRequestException('Credentials in the URL are not allowed');
    if (prod) {
      const host = u.hostname.replace(/^\[|\]$/g, '');
      const addrs = isIP(host)
        ? [{ address: host }]
        : await lookup(host, { all: true }).catch(() => []);
      if (addrs.length === 0) throw new BadRequestException('Host does not resolve');
      if (addrs.some((a) => privateAddress(a.address)))
        throw new BadRequestException('Postback URL must be a public address');
    }
    return u;
  }

  async getConfig(publisherId: string) {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: key(publisherId) } });
    if (!row) return null;
    const c = row.value as unknown as PostbackConfig;
    return { url: c.url, method: c.method, enabled: c.enabled, hasSecret: !!c.secretEncrypted };
  }

  /** Returns the signing secret ONLY when it is newly created or rotated (shown once). */
  async setConfig(
    publisherId: string,
    actorId: string,
    d: { url: string; method: 'GET' | 'POST'; enabled: boolean; rotateSecret?: boolean },
  ) {
    await this.assertSafeUrl(d.url);
    const row = await this.prisma.systemSetting.findUnique({ where: { key: key(publisherId) } });
    const prev = row?.value as unknown as PostbackConfig | undefined;
    let secret: string | undefined;
    let secretEncrypted = prev?.secretEncrypted;
    if (!secretEncrypted || d.rotateSecret) {
      secret = `pbs_${randomBytes(24).toString('base64url')}`;
      secretEncrypted = this.crypto.encrypt(secret);
    }
    const value = { url: d.url, method: d.method, enabled: d.enabled, secretEncrypted };
    await this.prisma.systemSetting.upsert({
      where: { key: key(publisherId) },
      update: { value: value as unknown as Prisma.InputJsonValue, updatedBy: actorId },
      create: {
        key: key(publisherId),
        value: value as unknown as Prisma.InputJsonValue,
        updatedBy: actorId,
      },
    });
    await this.audit.record({
      actorId,
      action: 'publisher.postback_configured',
      entityType: 'publisher',
      entityId: publisherId,
      metadata: {
        method: d.method,
        enabled: d.enabled,
        host: new URL(d.url).host,
        secretRotated: !!secret,
      },
    });
    return { url: d.url, method: d.method, enabled: d.enabled, hasSecret: true, secret };
  }

  // ───────────── delivery ─────────────
  async buildParams(
    conversionId: string,
  ): Promise<{ publisherId: string; params: Record<string, string> } | null> {
    const c = await this.prisma.conversionEvent.findUnique({
      where: { id: conversionId },
      include: { lead: { select: { publicId: true, clickId: true, trackingLinkId: true } } },
    });
    if (!c || c.status !== 'VALID') return null;
    const link = c.lead.trackingLinkId
      ? await this.prisma.trackingLink.findUnique({
          where: { id: c.lead.trackingLinkId },
          select: { utm: true },
        })
      : null;
    const utm = (link?.utm ?? {}) as Record<string, string>;
    const params: Record<string, string> = {
      conv: c.id,
      type: c.type,
      status: c.status,
      ref: c.lead.publicId,
      ts: String(Math.floor(Date.now() / 1000)),
    };
    if (c.lead.clickId) params.click_id = c.lead.clickId;
    for (const s of ['sub1', 'sub2', 'sub3']) if (utm[s]) params[s] = utm[s]!;
    return { publisherId: c.publisherId, params };
  }

  sign(secret: string, params: Record<string, string>): string {
    return createHmac('sha256', secret).update(canonical(params)).digest('hex');
  }

  private async deliver(conversionId: string, ctx: JobContext): Promise<void> {
    const built = await this.buildParams(conversionId);
    if (!built) return;
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: key(built.publisherId) },
    });
    const cfg = row?.value as unknown as PostbackConfig | undefined;
    if (!cfg?.enabled) return;
    const source = `postback:${built.publisherId}`;
    const eventId = `conv:${conversionId}`;
    const log = async (result: string, detail: Record<string, unknown>) => {
      const payload = {
        host: new URL(cfg.url).host,
        method: cfg.method,
        ...detail,
      } as unknown as Prisma.InputJsonValue;
      await this.prisma.webhookEvent.upsert({
        where: { source_eventId: { source, eventId } },
        update: { result, payload },
        create: {
          source,
          eventId,
          type: built.params.type ?? 'CONVERSION',
          payload,
          signatureOk: true,
          result,
        },
      });
    };
    let status = 0;
    let error: string | undefined;
    try {
      const u = await this.assertSafeUrl(cfg.url);
      const sig = this.sign(this.crypto.decrypt(cfg.secretEncrypted), built.params);
      const all = { ...built.params, sig };
      const qs = new URLSearchParams(all).toString();
      const res =
        cfg.method === 'GET'
          ? await fetch(
              `${u.origin}${u.pathname}?${[u.search.slice(1), qs].filter(Boolean).join('&')}`,
              {
                redirect: 'manual',
                signal: AbortSignal.timeout(TIMEOUT_MS),
              },
            )
          : await fetch(u, {
              method: 'POST',
              redirect: 'manual',
              headers: { 'content-type': 'application/x-www-form-urlencoded' },
              body: qs,
              signal: AbortSignal.timeout(TIMEOUT_MS),
            });
      status = res.status;
      if (status < 200 || status >= 300) error = `HTTP ${status}`;
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 200) : 'request failed';
    }
    if (!error) {
      await log('DELIVERED', { attempts: ctx.attempt, httpStatus: status });
      return;
    }
    await log(ctx.attempt >= ctx.maxAttempts ? 'FAILED' : 'RETRYING', {
      attempts: ctx.attempt,
      httpStatus: status || null,
      error,
    });
    throw new Error(error); // job queue retries with exponential backoff, then dead-letters
  }

  async deliveries(publisherId: string, page: number, pageSize: number) {
    const where = { source: `postback:${publisherId}` };
    const [rows, total] = await Promise.all([
      this.prisma.webhookEvent.findMany({
        where,
        orderBy: { receivedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.webhookEvent.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        conversion: r.eventId.replace('conv:', ''),
        type: r.type,
        result: r.result,
        detail: r.payload,
        at: r.receivedAt,
      })),
      total,
    };
  }

  /** Re-queue a failed delivery (publisher self-service "retry"). */
  async retry(publisherId: string, deliveryId: string): Promise<void> {
    const r = await this.prisma.webhookEvent.findFirst({
      where: { id: deliveryId, source: `postback:${publisherId}` },
    });
    if (!r) throw new NotFoundException();
    await this.prisma.webhookEvent.update({ where: { id: r.id }, data: { result: 'RETRYING' } });
    await this.jobs.enqueue(
      'postback.deliver',
      { conversionId: r.eventId.replace('conv:', '') },
      { dedupeKey: `pb-retry:${r.id}:${Date.now()}`, maxAttempts: 3 },
    );
  }
}
