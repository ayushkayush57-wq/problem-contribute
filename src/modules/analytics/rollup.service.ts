import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';

const METRICS = [
  'leads_created',
  'leads_duplicate',
  'leads_sla_breached',
  'clicks_valid',
  'clicks_bot',
  'attributed_leads',
  'conv',
  'commission_created_minor',
];

/**
 * Computes daily facts into analytics_daily (UTC days). Idempotent: each run replaces the day's rows,
 * so late-arriving data (clicks flushed late, reversals) is picked up by re-running recent days.
 */
@Injectable()
export class RollupService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit(): void {
    // recent days are recomputed every run because events can land late
    this.jobs.register(
      'analytics.rollup',
      async () => {
        const today = this.utcDay(new Date());
        for (let i = 0; i < 3; i++)
          await this.rollupDay(new Date(today.getTime() - i * 86_400_000));
      },
      { recurringMs: 15 * 60_000 },
    );
    this.jobs.register<{ from: string; to: string }>('analytics.backfill', async (p) => {
      for (
        let d = this.utcDay(new Date(p.from));
        d <= this.utcDay(new Date(p.to));
        d = new Date(d.getTime() + 86_400_000)
      )
        await this.rollupDay(d);
    });
  }

  utcDay(d: Date): Date {
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }

  async rollupDay(day: Date): Promise<void> {
    const start = this.utcDay(day);
    const end = new Date(start.getTime() + 86_400_000);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM analytics_daily WHERE day = ${start}::date AND (metric = ANY(${METRICS}) OR metric LIKE 'conv.%')`;
      await tx.$executeRaw`INSERT INTO analytics_daily (day, metric, dim1, dim2, value)
        SELECT ${start}::date, CASE WHEN l.status = 'DUPLICATE' THEN 'leads_duplicate' ELSE 'leads_created' END, pc.key, l.source, count(*)
        FROM leads l JOIN product_categories pc ON pc.id = l.category_id
        WHERE l.created_at >= ${start} AND l.created_at < ${end} GROUP BY 2, 3, 4`;
      await tx.$executeRaw`INSERT INTO analytics_daily (day, metric, dim1, dim2, value)
        SELECT ${start}::date, 'leads_sla_breached', pc.key, l.source, count(*)
        FROM leads l JOIN product_categories pc ON pc.id = l.category_id
        WHERE l.created_at >= ${start} AND l.created_at < ${end} AND l.sla_breached_at IS NOT NULL GROUP BY 3, 4`;
      await tx.$executeRaw`INSERT INTO analytics_daily (day, metric, dim1, dim2, value)
        SELECT ${start}::date, CASE WHEN klass = 'VALID' THEN 'clicks_valid' ELSE 'clicks_bot' END, publisher_id::text, campaign_id::text, count(*)
        FROM click_events WHERE occurred_at >= ${start} AND occurred_at < ${end} GROUP BY 2, 3, 4`;
      await tx.$executeRaw`INSERT INTO analytics_daily (day, metric, dim1, dim2, value)
        SELECT ${start}::date, 'attributed_leads', publisher_id::text, campaign_id::text, count(*)
        FROM attribution_records WHERE attributed_at >= ${start} AND attributed_at < ${end} GROUP BY 3, 4`;
      await tx.$executeRaw`INSERT INTO analytics_daily (day, metric, dim1, dim2, value)
        SELECT ${start}::date, 'conv.' || type || '.' || status, publisher_id::text, campaign_id::text, count(*)
        FROM conversion_events WHERE created_at >= ${start} AND created_at < ${end} GROUP BY type, status, 3, 4`;
      await tx.$executeRaw`INSERT INTO analytics_daily (day, metric, dim1, dim2, value)
        SELECT ${start}::date, 'commission_created_minor', publisher_id::text, campaign_id::text, sum(amount_minor)
        FROM commissions WHERE created_at >= ${start} AND created_at < ${end} AND status NOT IN ('REJECTED','REVERSED') GROUP BY 3, 4`;
    });
  }
}
