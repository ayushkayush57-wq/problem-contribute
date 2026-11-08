import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { PiiService } from '../../common/crypto/pii.service';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { LeadSubmissionPort } from '../../integrations/ports';
import { LEAD_ADAPTERS } from '../../integrations/integrations.module';
import { AuditService } from '../audit/audit.service';
import { ConsentService } from '../consent/consent.service';
import { FraudService } from '../fraud/fraud.service';
import { SettingsService } from '../settings/settings.service';
import { LeadsService, Ctx } from './leads.service';

const DEFAULT_FIELDS = ['name', 'phone', 'city', 'requestedAmount', 'product'];
const BREAKER_THRESHOLD = 5;
const BREAKER_OPEN_MS = 60_000;

interface Verdict {
  partnerId: string;
  partnerName: string;
  eligible: boolean;
  reasons: string[];
}

/** Tiny per-partner circuit breaker (bulkhead): stop hammering a partner that is clearly down. */
class Breaker {
  private fails = new Map<string, { n: number; openUntil: number }>();
  isOpen(k: string): boolean {
    return (this.fails.get(k)?.openUntil ?? 0) > Date.now();
  }
  failure(k: string): void {
    const s = this.fails.get(k) ?? { n: 0, openUntil: 0 };
    s.n++;
    if (s.n >= BREAKER_THRESHOLD) {
      s.openUntil = Date.now() + BREAKER_OPEN_MS;
      s.n = 0;
    }
    this.fails.set(k, s);
  }
  success(k: string): void {
    this.fails.delete(k);
  }
}

@Injectable()
export class PartnerRoutingService implements OnModuleInit {
  private readonly log = new Logger(PartnerRoutingService.name);
  private readonly breaker = new Breaker();

  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly consent: ConsentService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
    private readonly leads: LeadsService,
    @Inject(LEAD_ADAPTERS) private readonly adapters: LeadSubmissionPort[],
    @Inject(APP_ENV) private readonly env: Env,
    private readonly fraud: FraudService,
  ) {}

  onModuleInit(): void {
    this.jobs.register<{ submissionId: string }>(
      'partner.submit',
      (p, ctx) => this.deliver(p.submissionId, ctx.attempt >= ctx.maxAttempts),
      { baseBackoffMs: 10_000 },
    );
  }

  /** Every gate that must pass before ANY personal data leaves the platform. Deny by default. */
  async evaluate(leadId: string): Promise<Verdict[]> {
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      include: { product: true, category: true },
    });
    if (!lead) throw new NotFoundException();
    if (!lead.productId) return [];
    const offers = await this.prisma.partnerProduct.findMany({
      where: { productId: lead.productId, approved: true },
      include: {
        partner: {
          include: { contracts: true, integrations: { where: { kind: 'LEAD_SUBMISSION' } } },
        },
      },
    });
    const masterOn =
      lead.vertical === 'INSURANCE'
        ? await this.settings.get<boolean>('compliance.insurance_distribution_enabled')
        : await this.settings.get<boolean>('compliance.regulated_lending_referrals_enabled');
    const shared = await this.consent.hasConsent('LEAD', leadId, 'PARTNER_SHARING');
    // Wave 2: only when the platform setting `fraud.block_partner_sharing` opts in (default: flag only).
    const heldForRisk = await this.fraud.shouldHold(leadId);
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const out: Verdict[] = [];
    for (const o of offers) {
      const p = o.partner;
      const why: string[] = [];
      if (!masterOn) why.push('platform switch for this vertical is off');
      if (p.status !== 'APPROVED') why.push('partner is not approved');
      const now = new Date();
      const contract = p.contracts.find(
        (c) => c.effectiveFrom <= now && (!c.effectiveTo || c.effectiveTo >= now),
      );
      if (!contract) why.push('no active contract');
      const integ = p.integrations[0];
      if (!integ || !integ.enabled) why.push('lead submission integration is not enabled');
      if (!shared) why.push('customer has not consented to share data with partners');
      if (heldForRisk) why.push('lead is held for risk review');
      if (!(
        p.coverage.includes('IN') ||
        (lead.city && p.coverage.some((c) => c.toLowerCase() === lead.city!.toLowerCase()))
      ))
        why.push('lead location not covered');
      if (await this.prisma.partnerSubmission.count({ where: { leadId, partnerId: p.id } }))
        why.push('already submitted to this partner');
      const caps = [
        o.dailyCap,
        Number((contract?.terms as { dailyLeadCap?: number } | null)?.dailyLeadCap) || null,
      ].filter((x): x is number => !!x);
      if (caps.length) {
        const today = await this.prisma.partnerSubmission.count({
          where: {
            partnerId: p.id,
            createdAt: { gte: startOfDay },
            status: { notIn: ['FAILED', 'DEAD'] },
          },
        });
        if (today >= Math.min(...caps)) why.push('partner daily capacity reached');
      }
      out.push({
        partnerId: p.id,
        partnerName: p.displayName,
        eligible: why.length === 0,
        reasons: why,
      });
    }
    return out;
  }

  async submit(leadId: string, partnerId: string, actorId: string, ctx: Ctx) {
    const verdict = (await this.evaluate(leadId)).find((v) => v.partnerId === partnerId);
    if (!verdict)
      throw new ConflictException('Partner is not an approved recipient for this product');
    if (!verdict.eligible)
      throw new ConflictException({
        message: 'Lead cannot be sent to this partner',
        reasons: verdict.reasons,
      });
    const lead = await this.prisma.lead.findUniqueOrThrow({ where: { id: leadId } });
    if (lead.status !== 'INTERESTED')
      throw new ConflictException('Only INTERESTED leads can be submitted to a partner');
    const integ = await this.prisma.partnerIntegration.findUniqueOrThrow({
      where: { partnerId_kind: { partnerId, kind: 'LEAD_SUBMISSION' } },
    });
    const fields = this.fieldsFor(integ.config);
    // capacity is re-checked under a per-partner lock so concurrent submissions cannot overshoot the cap
    const sub = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'cap:' + partnerId}))`;
      const again = (await this.evaluate(leadId)).find((v) => v.partnerId === partnerId);
      if (!again?.eligible)
        throw new ConflictException({
          message: 'Lead cannot be sent to this partner',
          reasons: again?.reasons ?? [],
        });
      let s;
      try {
        s = await tx.partnerSubmission.create({
          data: {
            leadId,
            partnerId,
            productId: lead.productId,
            idempotencyKey: `${leadId}:${partnerId}`,
            sharedFields: fields,
          },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
          throw new ConflictException('Already submitted to this partner');
        throw e;
      }
      await this.jobs.enqueue(
        'partner.submit',
        { submissionId: s.id },
        { dedupeKey: `sub:${s.id}`, maxAttempts: 6 },
        tx,
      );
      await this.audit.record(
        {
          actorId,
          action: 'lead.partner_submission_queued',
          entityType: 'lead',
          entityId: leadId,
          metadata: { partnerId, sharedFields: fields },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return s;
    });
    return sub;
  }

  private fieldsFor(config: Prisma.JsonValue): string[] {
    const f = (config as { fields?: unknown } | null)?.fields;
    const list = Array.isArray(f)
      ? f.filter((x): x is string => typeof x === 'string')
      : DEFAULT_FIELDS;
    return list.filter((x) =>
      ['name', 'phone', 'email', 'city', 'requestedAmount', 'product'].includes(x),
    );
  }

  /** Job body. Idempotent: safe to run many times for the same submission. */
  async deliver(submissionId: string, lastAttempt: boolean): Promise<void> {
    const sub = await this.prisma.partnerSubmission.findUnique({
      where: { id: submissionId },
      include: { lead: true },
    });
    if (!sub || (sub.status !== 'PENDING' && sub.status !== 'FAILED')) return; // already delivered / dead / gone
    const fail = async (msg: string, terminal: boolean) => {
      await this.prisma.partnerSubmission.update({
        where: { id: sub.id },
        data: {
          status: terminal ? 'DEAD' : 'FAILED',
          lastError: msg.slice(0, 500),
          attempts: { increment: 1 },
        },
      });
      if (terminal)
        await this.audit.record({
          actorType: 'SYSTEM',
          action: 'partner_submission.dead_lettered',
          entityType: 'lead',
          entityId: sub.leadId,
          metadata: { partnerId: sub.partnerId, error: msg.slice(0, 200) },
        });
    };

    // Re-check everything at send time: consent may have been withdrawn, the partner suspended, etc.
    const again = (await this.evaluate(sub.leadId).catch(() => [])).find(
      (v) => v.partnerId === sub.partnerId,
    );
    // evaluate() reports "already submitted" for our own row; ignore that single reason here
    const blockers = (again?.reasons ?? ['partner no longer an approved recipient']).filter(
      (r) => r !== 'already submitted to this partner',
    );
    if (blockers.length) {
      await this.prisma.partnerSubmission.update({
        where: { id: sub.id },
        data: {
          status: 'DEAD',
          lastError: `blocked at send time: ${blockers.join('; ')}`.slice(0, 500),
        },
      });
      await this.audit.record({
        actorType: 'SYSTEM',
        action: 'partner_submission.blocked',
        entityType: 'lead',
        entityId: sub.leadId,
        metadata: { partnerId: sub.partnerId, reasons: blockers },
      });
      return;
    }
    const integ = await this.prisma.partnerIntegration.findUniqueOrThrow({
      where: { partnerId_kind: { partnerId: sub.partnerId, kind: 'LEAD_SUBMISSION' } },
    });
    const adapter = this.adapters.find((a) => a.key === integ.adapter);
    if (!adapter) return fail(`no adapter registered for "${integ.adapter}"`, true);
    if (adapter.isSimulator && this.env.NODE_ENV === 'production')
      return fail('simulator adapters are disabled in production', true);
    if (this.breaker.isOpen(sub.partnerId)) {
      // visible to operators, but not an attempt against the partner: status and attempt count are untouched
      await this.prisma.partnerSubmission.update({
        where: { id: sub.id },
        data: { lastError: 'circuit open for partner; will retry' },
      });
      throw new Error('circuit open for partner; will retry');
    }

    const l = sub.lead;
    const all: Record<string, string | number | null> = {
      name: l.name,
      phone: this.pii.decrypt(l.phoneEncrypted),
      email: l.emailEncrypted ? this.pii.decrypt(l.emailEncrypted) : null,
      city: l.city,
      requestedAmount: l.requestedAmountMinor !== null ? Number(l.requestedAmountMinor) : null,
      product: sub.productId,
    };
    const payload = Object.fromEntries(sub.sharedFields.map((f) => [f, all[f] ?? null]));
    try {
      const res = await adapter.submit(
        {
          idempotencyKey: sub.idempotencyKey,
          partnerId: sub.partnerId,
          leadRef: l.publicId,
          payload,
          config: integ.config as Record<string, unknown>,
        },
        { timeoutMs: 10_000 },
      );
      this.breaker.success(sub.partnerId);
      await this.prisma.$transaction(async (tx) => {
        await tx.partnerSubmission.update({
          where: { id: sub.id },
          data: {
            status: res.accepted ? 'ACCEPTED' : 'REJECTED',
            partnerRef: res.partnerRef,
            sentAt: new Date(),
            attempts: { increment: 1 },
            lastError: null,
          },
        });
        await this.leads.transition({
          leadId: sub.leadId,
          to: 'PARTNER_SUBMITTED',
          provenance: 'SYSTEM',
          metadata: { partnerId: sub.partnerId, partnerRef: res.partnerRef },
          tx,
        });
        if (!res.accepted)
          await this.leads.transition({
            leadId: sub.leadId,
            to: 'REJECTED_BY_PARTNER',
            provenance: 'PARTNER',
            reason: 'Rejected on submission',
            tx,
          });
        else
          await this.leads.transition({
            leadId: sub.leadId,
            to: 'PARTNER_ACCEPTED',
            provenance: 'PARTNER',
            metadata: { partnerRef: res.partnerRef },
            tx,
          });
      });
    } catch (e) {
      this.breaker.failure(sub.partnerId);
      const msg = e instanceof Error ? e.message : String(e);
      await fail(msg, lastAttempt);
      this.log.warn(`partner submission ${sub.id} failed: ${msg}`);
      throw e; // let the job layer schedule the retry (or dead-letter)
    }
  }
}
