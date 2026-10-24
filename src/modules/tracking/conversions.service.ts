import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConversionHooks } from '../../common/hooks/hooks.module';
import { ConversionStatus, ConversionType, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AuditService } from '../audit/audit.service';

export interface RecordInput {
  leadId: string;
  type: ConversionType;
  source: 'SYSTEM' | 'PARTNER' | 'ADMIN';
  externalRef?: string;
}

/**
 * Creates conversions exactly once per (lead, type) and enforces campaign caps atomically:
 * the campaign row is locked (FOR UPDATE) so concurrent conversions cannot overshoot a cap.
 */
@Injectable()
export class ConversionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly hooks: ConversionHooks,
  ) {
    this.jobs.register<{ conversionId: string }>('conversion.validated', async (p) => {
      const c = await this.prisma.conversionEvent.findUnique({ where: { id: p.conversionId } });
      if (!c || c.status !== 'VALID') return; // reversed before delivery: nothing to do
      for (const h of this.hooks.validated) await h(c);
    });
    this.jobs.register<{ conversionId: string; reason: string }>(
      'conversion.reversed',
      async (p) => {
        const c = await this.prisma.conversionEvent.findUnique({ where: { id: p.conversionId } });
        if (!c) return;
        for (const h of this.hooks.reversed) await h({ ...c, reason: p.reason });
      },
    );
  }

  async record(
    i: RecordInput,
  ): Promise<{ id: string; status: ConversionStatus; created: boolean } | null> {
    return this.prisma.$transaction(async (tx) => {
      const att = await tx.attributionRecord.findUnique({ where: { leadId: i.leadId } });
      if (!att) return null; // unattributed leads earn nothing
      const prior = await tx.conversionEvent.findUnique({
        where: { leadId_type: { leadId: i.leadId, type: i.type } },
      });
      if (prior) return { id: prior.id, status: prior.status, created: false };

      await tx.$queryRaw`SELECT id FROM campaigns WHERE id = ${att.campaignId}::uuid FOR UPDATE`;
      const camp = await tx.campaign.findUniqueOrThrow({ where: { id: att.campaignId } });
      const isQualifying = i.type === camp.qualifyingEvent;
      let status: ConversionStatus = 'VALID';
      let reason: string | null = null;
      if (att.fraudFlag) {
        status = 'REJECTED';
        reason = att.fraudFlag;
      } else if (camp.status === 'CANCELLED') {
        status = 'REJECTED';
        reason = 'CAMPAIGN_CANCELLED';
      } else if (isQualifying) {
        if (camp.maxConversions !== null && camp.conversionsUsed >= camp.maxConversions) {
          status = 'REJECTED';
          reason = 'CAP_REACHED';
        } else if (camp.dailyConversionCap !== null) {
          const start = new Date();
          start.setUTCHours(0, 0, 0, 0);
          const today = await tx.conversionEvent.count({
            where: {
              campaignId: camp.id,
              isQualifying: true,
              status: 'VALID',
              createdAt: { gte: start },
            },
          });
          if (today >= camp.dailyConversionCap) {
            status = 'REJECTED';
            reason = 'DAILY_CAP_REACHED';
          }
        }
      }
      const c = await tx.conversionEvent.create({
        data: {
          leadId: i.leadId,
          publisherId: att.publisherId,
          campaignId: att.campaignId,
          type: i.type,
          status,
          reason,
          source: i.source,
          externalRef: i.externalRef ?? `${i.source}:${i.leadId}:${i.type}`,
          isQualifying,
        },
      });
      if (isQualifying && status === 'VALID')
        await tx.campaign.update({
          where: { id: camp.id },
          data: { conversionsUsed: { increment: 1 } },
        });
      if (status === 'VALID')
        await this.jobs.enqueue(
          'conversion.validated',
          { conversionId: c.id },
          { dedupeKey: `cv:${c.id}` },
          tx,
        );
      return { id: c.id, status, created: true };
    });
  }

  /** Marks conversion(s) reversed (chargeback, partner cancellation, fraud found later). Frees cap headroom. */
  async reverse(
    where: { id?: string; leadId?: string },
    reason: string,
    actorId: string | undefined,
    by: 'ADMIN' | 'PARTNER',
  ) {
    const convs = await this.prisma.conversionEvent.findMany({
      where: { id: where.id, leadId: where.leadId, status: 'VALID' },
    });
    if (convs.length === 0) throw new NotFoundException('No valid conversion to reverse');
    for (const c of convs) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM campaigns WHERE id = ${c.campaignId}::uuid FOR UPDATE`;
        const r = await tx.conversionEvent.updateMany({
          where: { id: c.id, status: 'VALID' },
          data: { status: 'REVERSED', reason, reversedAt: new Date(), reversedBy: actorId },
        });
        if (r.count !== 1) throw new ConflictException('Already reversed');
        if (c.isQualifying)
          await tx.campaign.update({
            where: { id: c.campaignId },
            data: { conversionsUsed: { decrement: 1 } },
          });
        await this.jobs.enqueue('conversion.reversed', { conversionId: c.id, reason }, {}, tx);
        await this.audit.record(
          {
            actorId,
            actorType: actorId ? 'USER' : 'SYSTEM',
            action: 'conversion.reversed',
            entityType: 'conversion',
            entityId: c.id,
            metadata: { reason, by },
          },
          tx,
        );
      });
    }
    return convs.length;
  }

  list(q: {
    publisherId?: string;
    campaignId?: string;
    status?: ConversionStatus;
    type?: ConversionType;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.ConversionEventWhereInput = {
      publisherId: q.publisherId,
      campaignId: q.campaignId,
      status: q.status,
      type: q.type,
    };
    return Promise.all([
      this.prisma.conversionEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { lead: { select: { publicId: true, status: true } } },
      }),
      this.prisma.conversionEvent.count({ where }),
    ]);
  }
}
