import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { CryptoService } from '../../common/crypto/crypto.service';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { LeadStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ApplicationsService } from '../applications/applications.service';
import { ConversionsService } from '../tracking/conversions.service';
import { LeadsService } from './leads.service';
import { PARTNER_RANK } from './workflow';

export const PARTNER_EVENT_TYPES = [
  'ACCEPTED',
  'APPLICATION_STARTED',
  'APPLICATION_COMPLETED',
  'APPROVED',
  'REJECTED',
  'DISBURSED',
  'POLICY_ISSUED',
  'CHARGEBACK',
] as const;
export type PartnerEventType = (typeof PARTNER_EVENT_TYPES)[number];

const TARGET: Record<Exclude<PartnerEventType, 'CHARGEBACK'>, LeadStatus> = {
  ACCEPTED: 'PARTNER_ACCEPTED',
  APPLICATION_STARTED: 'APPLICATION_STARTED',
  APPLICATION_COMPLETED: 'APPLICATION_COMPLETED',
  APPROVED: 'APPROVED_BY_PARTNER',
  REJECTED: 'REJECTED_BY_PARTNER',
  DISBURSED: 'DISBURSED',
  POLICY_ISSUED: 'POLICY_ISSUED',
};
const APP_STATUS = {
  APPLICATION_STARTED: 'STARTED',
  APPLICATION_COMPLETED: 'SUBMITTED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  DISBURSED: 'DISBURSED',
  POLICY_ISSUED: 'POLICY_ISSUED',
} as const;
const MAX_SKEW_SECONDS = 300;

export interface PartnerEvent {
  eventId: string;
  type: PartnerEventType;
  leadRef: string;
  partnerRef?: string;
  reason?: string;
  /** Outcome amount in paise (e.g. disbursed amount); basis for percentage commissions. */
  amountMinor?: number;
  /** Free-text evidence (e.g. sanction letter reference) stored on the lead event. */
  evidence?: string;
  /** Channel that carried the event (WEBHOOK | PORTAL | API_KEY) and, for the portal, the acting user; audit only. */
  via?: string;
  actorRef?: string;
}

@Injectable()
export class PartnerWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly leads: LeadsService,
    private readonly apps: ApplicationsService,
    private readonly conversions: ConversionsService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** Header format: `t=<unix seconds>,v1=<hex hmac-sha256 of "t.rawBody">`. Constant-time compare, bounded clock skew. */
  async authenticate(
    partnerPublicId: string,
    signatureHeader: string | undefined,
    raw: Buffer,
  ): Promise<{ partnerId: string }> {
    const partner = await this.prisma.partner.findUnique({
      where: { publicId: partnerPublicId },
      include: { integrations: true },
    });
    const secretEnc = partner?.integrations.find(
      (i) => i.enabled && i.webhookSecretEncrypted,
    )?.webhookSecretEncrypted;
    // Same failure for unknown partner / no secret / bad signature: no partner enumeration.
    if (!partner || partner.status !== 'APPROVED' || !secretEnc || !signatureHeader)
      throw new UnauthorizedException();
    const parts = Object.fromEntries(
      signatureHeader.split(',').map((kv) => kv.trim().split('=') as [string, string]),
    );
    const t = Number(parts.t);
    if (!Number.isFinite(t) || Math.abs(Date.now() / 1000 - t) > MAX_SKEW_SECONDS || !parts.v1)
      throw new UnauthorizedException();
    const expected = createHmac('sha256', this.crypto.decrypt(secretEnc))
      .update(`${t}.`)
      .update(raw)
      .digest();
    const given = Buffer.from(parts.v1, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      throw new UnauthorizedException();
    return { partnerId: partner.id };
  }

  async handle(
    partnerId: string,
    ev: PartnerEvent,
  ): Promise<{ result: 'APPLIED' | 'STALE' | 'IGNORED' | 'DUPLICATE' }> {
    const source = `partner:${partnerId}`;
    try {
      await this.prisma.webhookEvent.create({
        data: {
          source,
          eventId: ev.eventId,
          type: ev.type,
          payload: ev as unknown as Prisma.InputJsonValue,
          signatureOk: true,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        return { result: 'DUPLICATE' };
      throw e;
    }
    return this.process(partnerId, ev);
  }

  /**
   * Re-applies a stored event (webhook console "replay"). The state machine makes this safe: progress never moves
   * backwards, so a replay of something already applied is STALE, and one that previously failed can now apply.
   */
  async replay(
    partnerId: string,
    eventId: string,
  ): Promise<{ result: 'APPLIED' | 'STALE' | 'IGNORED' }> {
    const row = await this.prisma.webhookEvent.findUnique({
      where: { source_eventId: { source: `partner:${partnerId}`, eventId } },
    });
    if (!row) throw new BadRequestException('Unknown event');
    return this.process(partnerId, row.payload as unknown as PartnerEvent);
  }

  private async process(
    partnerId: string,
    ev: PartnerEvent,
  ): Promise<{ result: 'APPLIED' | 'STALE' | 'IGNORED' }> {
    const source = `partner:${partnerId}`;
    const finish = async (result: 'APPLIED' | 'STALE' | 'IGNORED') => {
      await this.prisma.webhookEvent.update({
        where: { source_eventId: { source, eventId: ev.eventId } },
        data: { result },
      });
      return { result };
    };

    const lead = await this.prisma.lead.findUnique({
      where: { publicId: ev.leadRef },
      include: { submissions: { where: { partnerId } } },
    });
    // A partner can only act on leads it was actually sent. Anything else is silently ignored (no probing).
    if (!lead || lead.submissions.length === 0) return finish('IGNORED');

    if (ev.type === 'CHARGEBACK') {
      // The partner withdrew a previously confirmed outcome: reverse the lead's valid conversions.
      const n = await this.conversions
        .reverse({ leadId: lead.id }, ev.reason ?? 'Reversed by partner', undefined, 'PARTNER')
        .catch(() => 0);
      return finish(n > 0 ? 'APPLIED' : 'IGNORED');
    }
    const to = TARGET[ev.type];
    if (
      (to === 'DISBURSED' && lead.vertical === 'INSURANCE') ||
      (to === 'POLICY_ISSUED' && lead.vertical === 'LOAN')
    )
      return finish('IGNORED');
    const curRank = PARTNER_RANK[lead.status] ?? 0;
    const newRank = PARTNER_RANK[to] ?? 0;
    // Out-of-order / replayed progress never moves a lead backwards.
    if (newRank <= curRank) return finish('STALE');
    if (curRank === 0) return finish('STALE'); // lead is not in the partner phase (e.g. LOST); do not resurrect it

    await this.prisma.$transaction(async (tx) => {
      await this.leads.transition({
        leadId: lead.id,
        to,
        provenance: 'PARTNER',
        reason: ev.reason ?? (to === 'REJECTED_BY_PARTNER' ? 'Rejected by partner' : undefined),
        evidence: ev.evidence,
        metadata: {
          eventId: ev.eventId,
          partnerRef: ev.partnerRef ?? null,
          via: ev.via ?? 'WEBHOOK',
          actorRef: ev.actorRef ?? null,
        },
        tx,
        skipWorkflow: true,
      });
      if (ev.amountMinor && ['APPROVED', 'DISBURSED', 'POLICY_ISSUED'].includes(ev.type))
        await tx.lead.update({
          where: { id: lead.id },
          data: { outcomeAmountMinor: BigInt(ev.amountMinor) },
        });
      const mapped = APP_STATUS[ev.type as keyof typeof APP_STATUS];
      if (mapped) {
        const app = await this.apps.ensureForLead(lead.id, tx, 'PARTNER', ev.partnerRef);
        if (app.status !== mapped)
          await this.apps.setStatus(app.id, mapped, {
            provenance: 'PARTNER',
            rejectionReason: ev.reason ?? 'Rejected by partner',
            tx,
          });
      }
      await this.audit.record(
        {
          actorType: 'SYSTEM',
          action: 'partner.event_applied',
          entityType: 'lead',
          entityId: lead.id,
          metadata: { partnerId, type: ev.type, eventId: ev.eventId },
        },
        tx,
      );
    });
    return finish('APPLIED');
  }

  validateShape(body: unknown): PartnerEvent {
    const b = body as Partial<PartnerEvent> | null;
    if (
      !b ||
      typeof b.eventId !== 'string' ||
      b.eventId.length < 6 ||
      b.eventId.length > 100 ||
      typeof b.leadRef !== 'string' ||
      !PARTNER_EVENT_TYPES.includes(b.type as PartnerEventType)
    )
      throw new BadRequestException('Invalid event');
    return {
      eventId: b.eventId,
      type: b.type as PartnerEventType,
      leadRef: b.leadRef.slice(0, 40),
      partnerRef: typeof b.partnerRef === 'string' ? b.partnerRef.slice(0, 100) : undefined,
      reason: typeof b.reason === 'string' ? b.reason.slice(0, 300) : undefined,
      evidence: typeof b.evidence === 'string' ? b.evidence.slice(0, 500) : undefined,
      amountMinor:
        Number.isSafeInteger(b.amountMinor) &&
        (b.amountMinor as number) > 0 &&
        (b.amountMinor as number) <= 1_000_000_000_000
          ? (b.amountMinor as number)
          : undefined,
    };
  }
}
