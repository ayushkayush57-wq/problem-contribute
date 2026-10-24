import { Injectable, OnModuleInit } from '@nestjs/common';
import { LeadHooks } from '../../common/hooks/lead-hooks';
import { ConversionType, LeadStatus, Prisma, Provenance } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { ConversionsService } from './conversions.service';

const GIVE_UP_AFTER_MS = 10 * 60_000;

/** Which lead statuses mean which conversion, and who is allowed to assert it. */
const STATUS_TO_CONVERSION: Partial<
  Record<LeadStatus, { type: ConversionType; trusted: boolean }>
> = {
  QUALIFIED: { type: 'QUALIFIED_LEAD', trusted: false },
  CONTACTED: { type: 'QUALIFIED_LEAD', trusted: false },
  INTERESTED: { type: 'QUALIFIED_LEAD', trusted: false },
  APPLICATION_COMPLETED: { type: 'APPLICATION', trusted: true },
  APPROVED_BY_PARTNER: { type: 'PARTNER_CONFIRMED', trusted: true },
  DISBURSED: { type: 'DISBURSED_OR_ISSUED', trusted: true },
  POLICY_ISSUED: { type: 'DISBURSED_OR_ISSUED', trusted: true },
};

@Injectable()
export class AttributionService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly conversions: ConversionsService,
    private readonly hooks: LeadHooks,
  ) {}

  onModuleInit(): void {
    this.hooks.onCreated((leadId) => this.attribute(leadId));
    this.hooks.onStatusChanged(async (e) => {
      const m = STATUS_TO_CONVERSION[e.to];
      if (!m) return;
      // Money-relevant conversions only from the partner, or a staff override that carries evidence.
      const okProvenance: Provenance[] = ['PARTNER', 'ADMIN_EVIDENCE'];
      if (m.trusted && !okProvenance.includes(e.provenance)) return;
      await this.conversions.record({
        leadId: e.leadId,
        type: m.type,
        source:
          e.provenance === 'PARTNER'
            ? 'PARTNER'
            : e.provenance === 'ADMIN_EVIDENCE'
              ? 'ADMIN'
              : 'SYSTEM',
      });
    });
  }

  /** Idempotent. Established attribution is never overwritten. Throws (-> job retry) only when the click is not stored yet. */
  async attribute(leadId: string): Promise<void> {
    if (await this.prisma.attributionRecord.findUnique({ where: { leadId } })) return;
    const lead = await this.prisma.lead.findUnique({ where: { id: leadId } });
    if (!lead || (!lead.clickId && !lead.promoCode)) return;

    let match: {
      linkId: string | null;
      publisherId: string;
      campaignId: string;
      clickId: string | null;
      method: string;
      model: string;
      evidence: Prisma.InputJsonValue;
    } | null = null;

    if (lead.clickId) {
      let click = await this.prisma.clickEvent.findUnique({
        where: { publicClickId: lead.clickId },
        include: { link: { include: { campaign: true, participant: true, publisher: true } } },
      });
      if (!click) {
        if (Date.now() - lead.createdAt.getTime() < GIVE_UP_AFTER_MS)
          throw new Error('click not stored yet; will retry');
      } else {
        const { campaign, participant, publisher } = click.link;
        const windowMs = campaign.attributionWindowDays * 86_400_000;
        if (campaign.attributionModel === 'FIRST_TOUCH' && click.visitorId) {
          const first = await this.prisma.clickEvent.findFirst({
            where: {
              visitorId: click.visitorId,
              campaignId: campaign.id,
              klass: 'VALID',
              occurredAt: {
                gte: new Date(lead.createdAt.getTime() - windowMs),
                lte: lead.createdAt,
              },
            },
            orderBy: { occurredAt: 'asc' },
            include: { link: { include: { campaign: true, participant: true, publisher: true } } },
          });
          if (first) click = first;
        }
        const l = click.link;
        const ageMs = lead.createdAt.getTime() - click.occurredAt.getTime();
        const valid =
          click.klass === 'VALID' &&
          ageMs >= -60_000 &&
          ageMs <= l.campaign.attributionWindowDays * 86_400_000 &&
          l.participant.status === 'APPROVED' &&
          l.publisher.status === 'ACTIVE';
        if (valid) {
          match = {
            linkId: l.id,
            publisherId: l.publisherId,
            campaignId: l.campaignId,
            clickId: click.publicClickId,
            method: 'CLICK',
            model: l.campaign.attributionModel,
            evidence: {
              clickedAt: click.occurredAt.toISOString(),
              windowDays: l.campaign.attributionWindowDays,
              leadCreatedAt: lead.createdAt.toISOString(),
            },
          };
        }
        void campaign;
        void participant;
        void publisher;
      }
    }
    if (!match && lead.promoCode) {
      const promo = await this.prisma.promoCode.findFirst({
        where: {
          code: lead.promoCode,
          active: true,
          participant: {
            status: 'APPROVED',
            publisher: { status: 'ACTIVE' },
            campaign: { status: { in: ['ACTIVE', 'PAUSED'] } },
          },
        },
        include: { participant: { include: { campaign: true } } },
      });
      if (promo)
        match = {
          linkId: null,
          publisherId: promo.participant.publisherId,
          campaignId: promo.campaignId,
          clickId: null,
          method: 'PROMO_CODE',
          model: promo.participant.campaign.attributionModel,
          evidence: { code: promo.code, leadCreatedAt: lead.createdAt.toISOString() },
        };
    }
    if (!match) return;

    const publisher = await this.prisma.publisher.findUniqueOrThrow({
      where: { id: match.publisherId },
    });
    const selfReferral = !!publisher.phoneHash && publisher.phoneHash === lead.phoneHash;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.attributionRecord.create({
          data: {
            leadId,
            linkId: match!.linkId,
            publisherId: match!.publisherId,
            campaignId: match!.campaignId,
            clickId: match!.clickId,
            method: match!.method,
            model: match!.model,
            fraudFlag: selfReferral ? 'SELF_REFERRAL' : null,
            evidence: match!.evidence,
          },
        });
        await tx.lead.update({
          where: { id: leadId },
          data: {
            publisherId: match!.publisherId,
            campaignId: match!.campaignId,
            trackingLinkId: match!.linkId,
            source: publisher.type,
          },
        });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // lost a race: attribution already exists
      throw e;
    }
    await this.conversions.record({ leadId, type: 'LEAD', source: 'SYSTEM' });
  }
}
