import {
  BadRequestException,
  Controller,
  HttpCode,
  Inject,
  Injectable,
  Param,
  Post,
  Req,
  UnauthorizedException,
  Headers,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import { Public } from '../../common/decorators/auth.decorators';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { JourneyService } from './journey.service';

/** Used only when KYC_WEBHOOK_SECRET is unset AND NODE_ENV is not production (validateEnv requires the real one). */
export const DEV_KYC_WEBHOOK_SECRET = 'dev-only-kyc-webhook-secret-not-for-production';
const MAX_SKEW_SECONDS = 300;

const eventSchema = z.object({
  eventId: z.string().min(6).max(120),
  type: z.enum(['KYC_STATUS', 'AA_CONSENT', 'AA_DATA_READY', 'ESIGN_STATUS', 'MANDATE_STATUS']),
  providerRef: z.string().min(1).max(200),
  status: z.string().min(1).max(40).optional(),
  /** AA: the consent artefact id issued on approval. */
  consentId: z.string().min(1).max(200).optional(),
  failureReason: z.string().max(300).optional(),
});
export type VendorEvent = z.infer<typeof eventSchema>;
type Result = 'APPLIED' | 'STALE' | 'IGNORED' | 'DUPLICATE';

@Injectable()
export class JourneyWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly journey: JourneyService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** Same scheme as partner webhooks: `t=<unix>,v1=<hex hmac-sha256 of "t.rawBody">`, constant-time, bounded skew. */
  authenticate(header: string | undefined, raw: Buffer): void {
    const secret =
      this.env.KYC_WEBHOOK_SECRET ??
      (this.env.NODE_ENV === 'production' ? undefined : DEV_KYC_WEBHOOK_SECRET);
    if (!secret || !header) throw new UnauthorizedException();
    const parts = Object.fromEntries(
      header.split(',').map((kv) => kv.trim().split('=') as [string, string]),
    );
    const t = Number(parts.t);
    if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > MAX_SKEW_SECONDS || !parts.v1)
      throw new UnauthorizedException();
    const expected = createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
    const given = Buffer.from(parts.v1, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      throw new UnauthorizedException();
  }

  parse(body: unknown): VendorEvent {
    const r = eventSchema.safeParse(body);
    if (!r.success) throw new BadRequestException('Invalid event');
    return r.data;
  }

  async handle(provider: string, ev: VendorEvent): Promise<{ result: Result }> {
    const source = `vendor:${provider}`;
    try {
      await this.prisma.webhookEvent.create({
        data: {
          source,
          eventId: ev.eventId,
          type: ev.type,
          payload: ev as Prisma.InputJsonValue,
          signatureOk: true,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        return { result: 'DUPLICATE' }; // replay: the first delivery already decided the outcome
      throw e;
    }
    let result: Exclude<Result, 'DUPLICATE'>;
    try {
      result = await this.apply(ev);
    } catch (e) {
      // Let the vendor retry: drop the dedupe row so the redelivery is processed, not swallowed as a duplicate.
      await this.prisma.webhookEvent.delete({
        where: { source_eventId: { source, eventId: ev.eventId } },
      });
      throw e;
    }
    await this.prisma.webhookEvent.update({
      where: { source_eventId: { source, eventId: ev.eventId } },
      data: { result },
    });
    return { result };
  }

  private async apply(ev: VendorEvent): Promise<'APPLIED' | 'STALE' | 'IGNORED'> {
    const fin = (applied: boolean): 'APPLIED' | 'STALE' => (applied ? 'APPLIED' : 'STALE');
    switch (ev.type) {
      case 'KYC_STATUS': {
        const rec = await this.prisma.kycRecord.findFirst({
          where: { providerRef: ev.providerRef },
        });
        const to = ev.status as 'IN_PROGRESS' | 'VERIFIED' | 'FAILED' | 'EXPIRED' | undefined;
        if (!rec || !to || !['IN_PROGRESS', 'VERIFIED', 'FAILED', 'EXPIRED'].includes(to))
          return 'IGNORED';
        const { applied } = await this.journey.moveKyc(rec, to, {
          ...(to === 'FAILED' ? { failureReason: ev.failureReason ?? 'Verification failed' } : {}),
        });
        if (applied)
          await this.audit.record({
            action: `kyc.webhook_${to.toLowerCase()}`,
            entityType: 'kyc_record',
            entityId: rec.id,
          });
        return fin(applied);
      }
      case 'ESIGN_STATUS': {
        const row = await this.prisma.eSignRequest.findFirst({
          where: { providerRef: ev.providerRef },
        });
        const to = ev.status as 'SENT' | 'SIGNED' | 'DECLINED' | 'EXPIRED' | 'FAILED' | undefined;
        if (!row || !to || !['SENT', 'SIGNED', 'DECLINED', 'EXPIRED', 'FAILED'].includes(to))
          return 'IGNORED';
        const applied = await this.journey.applySign(row, to);
        if (applied)
          await this.audit.record({
            action: `esign.webhook_${to.toLowerCase()}`,
            entityType: 'esign_request',
            entityId: row.id,
          });
        return fin(applied);
      }
      case 'MANDATE_STATUS': {
        const row = await this.prisma.mandateRequest.findFirst({
          where: { providerRef: ev.providerRef },
        });
        const to = ev.status as 'REGISTERED' | 'ACTIVE' | 'FAILED' | 'CANCELLED' | undefined;
        if (!row || !to || !['REGISTERED', 'ACTIVE', 'FAILED', 'CANCELLED'].includes(to))
          return 'IGNORED';
        const applied = await this.journey.applyMandate(row, to);
        if (applied)
          await this.audit.record({
            action: `mandate.webhook_${to.toLowerCase()}`,
            entityType: 'mandate_request',
            entityId: row.id,
          });
        return fin(applied);
      }
      case 'AA_CONSENT':
      case 'AA_DATA_READY': {
        const c = await this.prisma.accountAggregatorConsent.findFirst({
          where: { consentId: { in: [ev.providerRef, ...(ev.consentId ? [ev.consentId] : [])] } },
        });
        if (!c) return 'IGNORED';
        if (ev.type === 'AA_DATA_READY') {
          if (c.status !== 'ACTIVE') return 'STALE';
          await this.journey.fetchAnalysis(c.id);
          return 'APPLIED';
        }
        const map: Record<string, 'ACTIVE' | 'REJECTED' | 'REVOKED' | 'EXPIRED'> = {
          ACTIVE: 'ACTIVE',
          REJECTED: 'REJECTED',
          REVOKED: 'REVOKED',
          EXPIRED: 'EXPIRED',
        };
        const to = ev.status ? map[ev.status] : undefined;
        if (!to) return 'IGNORED';
        const applied = await this.journey.applyAaStatus(
          c,
          to,
          to === 'ACTIVE' ? ev.consentId : undefined,
        );
        if (applied && to === 'ACTIVE')
          await this.journey.fetchAnalysis(c.id).catch(() => undefined);
        if (applied)
          await this.audit.record({
            action: `aa.webhook_${to.toLowerCase()}`,
            entityType: 'aa_consent',
            entityId: c.id,
          });
        return fin(applied);
      }
    }
  }
}

@ApiTags('webhooks')
@Controller({ path: 'webhooks/kyc', version: '1' })
export class JourneyWebhookController {
  constructor(private readonly hooks: JourneyWebhookService) {}

  /** HMAC-authenticated, replay-safe (timestamp window + unique event id), idempotent. */
  @Public()
  @Post(':provider')
  @HttpCode(202)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  async events(
    @Param('provider') provider: string,
    @Headers('x-signature') signature: string | undefined,
    @Req() req: Request & { rawBody?: Buffer },
  ) {
    if (!req.rawBody) throw new UnauthorizedException();
    this.hooks.authenticate(signature, req.rawBody);
    if (!/^[a-z0-9_-]{2,40}$/.test(provider)) throw new BadRequestException('Unknown provider');
    return { data: await this.hooks.handle(provider, this.hooks.parse(req.body)) };
  }
}
