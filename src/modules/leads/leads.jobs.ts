import { Injectable, OnModuleInit } from '@nestjs/common';
import { LeadStatus, Provenance } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AssignmentService } from './assignment.service';
import { LeadHooks } from '../../common/hooks/lead-hooks';

@Injectable()
export class LeadJobs implements OnModuleInit {
  constructor(
    private readonly jobs: JobsService,
    private readonly assign: AssignmentService,
    private readonly hooks: LeadHooks,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    this.jobs.register<{ leadId: string }>('lead.assign', async (p) => {
      await this.assign.autoAssign(p.leadId);
    });
    this.jobs.register<{ leadId: string }>('lead.created', async (p) => {
      for (const h of this.hooks.created) await h(p.leadId);
    });
    this.jobs.register<{
      leadId: string;
      from: LeadStatus;
      to: LeadStatus;
      provenance: Provenance;
    }>('lead.status_changed', async (p) => {
      for (const h of this.hooks.statusChanged) await h(p);
    });

    // Reminders for due follow-ups (idempotent: remindedAt is set exactly once).
    this.jobs.register(
      'lead.followup_scan',
      async () => {
        const due = await this.prisma.leadFollowup.findMany({
          where: { completedAt: null, remindedAt: null, dueAt: { lte: new Date() } },
          take: 200,
        });
        for (const f of due) {
          const claimed = await this.prisma.leadFollowup.updateMany({
            where: { id: f.id, remindedAt: null },
            data: { remindedAt: new Date() },
          });
          if (claimed.count === 1)
            await this.prisma.leadEvent.create({
              data: {
                leadId: f.leadId,
                type: 'FOLLOWUP_DUE',
                actorId: f.assignedTo,
                provenance: 'SYSTEM',
                metadata: { followupId: f.id },
              },
            });
        }
      },
      { recurringMs: 60_000 },
    );

    // SLA breach marker for leads nobody has contacted in time.
    this.jobs.register(
      'lead.sla_scan',
      async () => {
        await this.prisma.lead.updateMany({
          where: {
            slaDueAt: { lt: new Date() },
            firstContactAt: null,
            slaBreachedAt: null,
            status: { in: ['CONSENT_VERIFIED', 'QUALIFIED', 'ASSIGNED'] },
          },
          data: { slaBreachedAt: new Date() },
        });
      },
      { recurringMs: 60_000 },
    );
  }
}
