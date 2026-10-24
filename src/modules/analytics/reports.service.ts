import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

const MAX_DAYS = 92;

export const REPORT_NAMES = [
  'leads',
  'partners',
  'publishers',
  'campaigns',
  'sla',
  'traffic-quality',
  'operations',
] as const;
export type ReportName = (typeof REPORT_NAMES)[number];

const COMMON = { timeZone: 'UTC', note: 'Days are UTC calendar days.' };

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  range(from?: Date, to?: Date) {
    const end = to ?? new Date();
    const start = from ?? new Date(end.getTime() - 30 * 86_400_000);
    if (start >= end) throw new BadRequestException('from must be before to');
    if (end.getTime() - start.getTime() > MAX_DAYS * 86_400_000)
      throw new BadRequestException(
        `Range too large (max ${MAX_DAYS} days); split the request or use an export`,
      );
    return {
      start,
      end,
      startDay: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())),
      endDay: new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate())),
    };
  }

  private async series(
    metrics: string[],
    r: ReturnType<ReportsService['range']>,
    extraWhere = Prisma.empty,
  ) {
    return this.prisma.$queryRaw<
      { day: Date; metric: string; dim1: string; dim2: string; value: bigint }[]
    >`
      SELECT day, metric, dim1, dim2, value FROM analytics_daily
      WHERE day >= ${r.startDay}::date AND day <= ${r.endDay}::date AND (metric = ANY(${metrics}) OR ${metrics.some((m) => m.endsWith('.%'))} AND metric LIKE 'conv.%') ${extraWhere}
      ORDER BY day, metric`;
  }

  async run(name: ReportName, q: { from?: Date; to?: Date; groupBy?: string }) {
    const r = this.range(q.from, q.to);
    switch (name) {
      case 'leads':
        return this.leads(r, q.groupBy);
      case 'partners':
        return this.partners(r);
      case 'publishers':
        return this.byPublisherOrCampaign(r, 'publisher');
      case 'campaigns':
        return this.byPublisherOrCampaign(r, 'campaign');
      case 'sla':
        return this.sla(r);
      case 'traffic-quality':
        return this.traffic(r);
      case 'operations':
        return this.operations(r);
      default:
        throw new NotFoundException();
    }
  }

  private async leads(r: ReturnType<ReportsService['range']>, groupBy = 'day') {
    if (!['day', 'category', 'source'].includes(groupBy))
      throw new BadRequestException('groupBy must be day, category or source');
    const rows = await this.series(['leads_created', 'leads_duplicate', 'leads_sla_breached'], r);
    const key = (x: { day: Date; dim1: string; dim2: string }) =>
      groupBy === 'day'
        ? x.day.toISOString().slice(0, 10)
        : groupBy === 'category'
          ? x.dim1
          : x.dim2;
    const groups = new Map<string, { created: number; duplicates: number; slaBreached: number }>();
    for (const x of rows) {
      const g = groups.get(key(x)) ?? { created: 0, duplicates: 0, slaBreached: 0 };
      if (x.metric === 'leads_created') g.created += Number(x.value);
      if (x.metric === 'leads_duplicate') g.duplicates += Number(x.value);
      if (x.metric === 'leads_sla_breached') g.slaBreached += Number(x.value);
      groups.set(key(x), g);
    }
    // cohort funnel: where the leads created in range are NOW (live, indexed by created_at)
    const cohort = await this.prisma.lead.groupBy({
      by: ['status'],
      where: { createdAt: { gte: r.start, lt: r.end }, status: { not: 'DUPLICATE' } },
      _count: { _all: true },
    });
    const total = cohort.reduce((a, c) => a + c._count._all, 0);
    const n = (...s: string[]) =>
      cohort.filter((c) => s.includes(c.status)).reduce((a, c) => a + c._count._all, 0);
    const apps = await this.prisma.application.count({
      where: { lead: { createdAt: { gte: r.start, lt: r.end } } },
    });
    const completed = await this.prisma.application.count({
      where: {
        lead: { createdAt: { gte: r.start, lt: r.end } },
        status: { in: ['APPROVED', 'DISBURSED', 'POLICY_ISSUED', 'COMPLETED'] },
      },
    });
    return {
      name: 'leads',
      range: { from: r.start, to: r.end },
      groupBy,
      rows: [...groups.entries()]
        .map(([k, v]) => ({ key: k, ...v }))
        .sort((a, b) => a.key.localeCompare(b.key)),
      funnel: {
        leads: total,
        contacted:
          total -
          n('NEW', 'CONSENT_PENDING', 'CONSENT_VERIFIED', 'QUALIFIED', 'ASSIGNED', 'INVALID'),
        withPartner: n(
          'PARTNER_SUBMITTED',
          'PARTNER_ACCEPTED',
          'APPLICATION_STARTED',
          'APPLICATION_COMPLETED',
          'APPROVED_BY_PARTNER',
          'DISBURSED',
          'POLICY_ISSUED',
          'CONVERTED',
        ),
        converted: n('DISBURSED', 'POLICY_ISSUED', 'CONVERTED'),
        lost: n('LOST', 'REJECTED_BY_PARTNER', 'CLOSED'),
      },
      rates: {
        leadToApplication: total ? apps / total : null,
        applicationToCompletion: apps ? completed / apps : null,
      },
      definitions: {
        ...COMMON,
        created:
          'Leads created in the period, excluding duplicates. Source: analytics_daily (rollup, refreshed every 15 min for the last 3 days).',
        duplicates:
          'Leads detected as duplicates of an open enquiry (same contact + product in the dedupe window).',
        slaBreached: 'Leads not contacted before their SLA deadline.',
        funnel:
          'Cohort view: current status of leads CREATED in the period (not events in the period). Live query.',
        leadToApplication:
          'applications / non-duplicate leads in the cohort; null when the denominator is 0, never 0%.',
        applicationToCompletion:
          'applications now approved/disbursed/issued/completed / applications in the cohort.',
      },
    };
  }

  private async partners(r: ReturnType<ReportsService['range']>) {
    const rows = await this.prisma.$queryRaw<
      {
        partner_id: string;
        name: string;
        total: bigint;
        delivered: bigint;
        accepted: bigint;
        rejected: bigint;
        failed: bigint;
        p50: number | null;
        p95: number | null;
      }[]
    >`
      SELECT s.partner_id, p.display_name AS name, count(*) AS total,
        count(*) FILTER (WHERE s.status IN ('SENT','ACCEPTED','REJECTED')) AS delivered,
        count(*) FILTER (WHERE s.status = 'ACCEPTED') AS accepted,
        count(*) FILTER (WHERE s.status = 'REJECTED') AS rejected,
        count(*) FILTER (WHERE s.status IN ('FAILED','DEAD')) AS failed,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (s.sent_at - s.created_at))) FILTER (WHERE s.sent_at IS NOT NULL) AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM (s.sent_at - s.created_at))) FILTER (WHERE s.sent_at IS NOT NULL) AS p95
      FROM partner_submissions s JOIN partners p ON p.id = s.partner_id
      WHERE s.created_at >= ${r.start} AND s.created_at < ${r.end} GROUP BY s.partner_id, p.display_name ORDER BY total DESC`;
    return {
      name: 'partners',
      range: { from: r.start, to: r.end },
      rows: rows.map((x) => ({
        partnerId: x.partner_id,
        partner: x.name,
        submitted: Number(x.total),
        delivered: Number(x.delivered),
        accepted: Number(x.accepted),
        rejected: Number(x.rejected),
        failed: Number(x.failed),
        acceptanceRate: Number(x.delivered) ? Number(x.accepted) / Number(x.delivered) : null,
        deliverySecondsP50: x.p50,
        deliverySecondsP95: x.p95,
      })),
      definitions: {
        ...COMMON,
        submitted: 'Lead submissions created for the partner in the period.',
        acceptanceRate: 'accepted / delivered; null when nothing was delivered.',
        deliverySeconds:
          'Seconds from submission creation to delivery confirmation (includes retry waits). This is OUR delivery latency, not the partner’s decision time, which only trusted partner events carry.',
        source: 'partner_submissions',
      },
    };
  }

  private async byPublisherOrCampaign(
    r: ReturnType<ReportsService['range']>,
    by: 'publisher' | 'campaign',
  ) {
    const rows = await this.series(['clicks_valid', 'clicks_bot', 'attributed_leads', 'conv.%'], r);
    const g = new Map<string, Record<string, number>>();
    for (const x of rows) {
      const k = by === 'publisher' ? x.dim1 : x.dim2;
      const o = g.get(k) ?? {};
      o[x.metric] = (o[x.metric] ?? 0) + Number(x.value);
      g.set(k, o);
    }
    const ids = [...g.keys()].filter((k) => /^[0-9a-f-]{36}$/.test(k));
    const names =
      by === 'publisher'
        ? new Map(
            (
              await this.prisma.publisher.findMany({
                where: { id: { in: ids } },
                select: { id: true, displayName: true, publicId: true },
              })
            ).map((p) => [p.id, `${p.displayName} (${p.publicId})`]),
          )
        : new Map(
            (
              await this.prisma.campaign.findMany({
                where: { id: { in: ids } },
                select: { id: true, name: true, code: true },
              })
            ).map((c) => [c.id, `${c.name} (${c.code})`]),
          );
    return {
      name: by === 'publisher' ? 'publishers' : 'campaigns',
      range: { from: r.start, to: r.end },
      rows: [...g.entries()].map(([k, m]) => ({
        id: k,
        label: names.get(k) ?? k,
        validClicks: m.clicks_valid ?? 0,
        botClicks: m.clicks_bot ?? 0,
        attributedLeads: m.attributed_leads ?? 0,
        qualifiedLeads: m['conv.QUALIFIED_LEAD.VALID'] ?? 0,
        applications: m['conv.APPLICATION.VALID'] ?? 0,
        partnerConfirmed: m['conv.PARTNER_CONFIRMED.VALID'] ?? 0,
        disbursedOrIssued: m['conv.DISBURSED_OR_ISSUED.VALID'] ?? 0,
        reversed: Object.entries(m)
          .filter(([n]) => n.endsWith('.REVERSED'))
          .reduce((a, [, v]) => a + v, 0),
        rejected: Object.entries(m)
          .filter(([n]) => n.endsWith('.REJECTED'))
          .reduce((a, [, v]) => a + v, 0),
        clickToLead: (m.clicks_valid ?? 0) ? (m.attributed_leads ?? 0) / m.clicks_valid! : null,
      })),
      definitions: {
        ...COMMON,
        validClicks: 'Redirect hits not classified as bot traffic.',
        attributedLeads:
          'Leads credited by an attribution record (one per lead, never overwritten).',
        qualifiedLeads: 'QUALIFIED_LEAD conversions with status VALID.',
        partnerConfirmed:
          'PARTNER_CONFIRMED conversions with status VALID: only partner-sourced or evidenced-override events.',
        reversed: 'Conversions later withdrawn.',
        rejected: 'Conversions that failed a rule (cap reached, fraud flag).',
        clickToLead: 'attributedLeads / validClicks; null when there are no valid clicks.',
        attributionRule: 'Per-campaign window and model (first/last touch); see campaign settings.',
        source: 'analytics_daily (rollup)',
      },
    };
  }

  private async sla(r: ReturnType<ReportsService['range']>) {
    const [row] = await this.prisma.$queryRaw<
      {
        total: bigint;
        contacted: bigint;
        breached: bigint;
        p50: number | null;
        p95: number | null;
      }[]
    >`
      SELECT count(*) AS total, count(first_contact_at) AS contacted, count(sla_breached_at) AS breached,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (first_contact_at - created_at))) FILTER (WHERE first_contact_at IS NOT NULL) AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM (first_contact_at - created_at))) FILTER (WHERE first_contact_at IS NOT NULL) AS p95
      FROM leads WHERE created_at >= ${r.start} AND created_at < ${r.end} AND status <> 'DUPLICATE'`;
    const tickets = await this.prisma.$queryRaw<
      { total: bigint; responded: bigint; breached: bigint; p50: number | null }[]
    >`
      SELECT count(*) AS total, count(first_response_at) AS responded, count(*) FILTER (WHERE first_response_at IS NULL AND sla_due_at < now()) + count(*) FILTER (WHERE first_response_at > sla_due_at) AS breached,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (first_response_at - created_at))) FILTER (WHERE first_response_at IS NOT NULL) AS p50
      FROM support_tickets WHERE created_at >= ${r.start} AND created_at < ${r.end}`;
    const t = tickets[0]!;
    return {
      name: 'sla',
      range: { from: r.start, to: r.end },
      leads: {
        total: Number(row!.total),
        contacted: Number(row!.contacted),
        breached: Number(row!.breached),
        breachRate: Number(row!.total) ? Number(row!.breached) / Number(row!.total) : null,
        firstContactSecondsP50: row!.p50,
        firstContactSecondsP95: row!.p95,
      },
      support: {
        tickets: Number(t.total),
        responded: Number(t.responded),
        breached: Number(t.breached),
        firstResponseSecondsP50: t.p50,
      },
      definitions: {
        ...COMMON,
        firstContact: 'Seconds from lead creation to the first logged contact attempt.',
        breached: 'Leads marked by the SLA scanner (no contact before the deadline).',
        supportBreached: 'Tickets with no reply by the deadline, or replied after it.',
        source: 'leads, support_tickets (live, indexed by created_at)',
      },
    };
  }

  private async traffic(r: ReturnType<ReportsService['range']>) {
    const rows = await this.series(['clicks_valid', 'clicks_bot'], r);
    const g = new Map<string, { valid: number; bot: number }>();
    for (const x of rows) {
      const o = g.get(x.dim2) ?? { valid: 0, bot: 0 };
      if (x.metric === 'clicks_valid') o.valid += Number(x.value);
      else o.bot += Number(x.value);
      g.set(x.dim2, o);
    }
    return {
      name: 'traffic-quality',
      range: { from: r.start, to: r.end },
      rows: [...g.entries()].map(([campaignId, v]) => ({
        campaignId,
        valid: v.valid,
        suspectedBot: v.bot,
        suspectedBotRate: v.valid + v.bot ? v.bot / (v.valid + v.bot) : null,
      })),
      definitions: {
        ...COMMON,
        suspectedBot:
          'Clicks with automated user agents, missing UA, or >30 clicks/min from one address on one link. Heuristic: a flag, not proof.',
        source: 'analytics_daily (rollup)',
      },
    };
  }

  private async operations(r: ReturnType<ReportsService['range']>) {
    const [jobs, webhooks, notifs, dead] = await Promise.all([
      this.prisma.job.groupBy({
        by: ['queue', 'status'],
        where: { createdAt: { gte: r.start, lt: r.end } },
        _count: { _all: true },
      }),
      this.prisma.webhookEvent.groupBy({
        by: ['source', 'result'],
        where: { receivedAt: { gte: r.start, lt: r.end } },
        _count: { _all: true },
      }),
      this.prisma.notificationLog.groupBy({
        by: ['channel', 'status'],
        where: { createdAt: { gte: r.start, lt: r.end } },
        _count: { _all: true },
      }),
      this.prisma.job.findMany({
        where: { status: 'DEAD' },
        orderBy: { finishedAt: 'desc' },
        take: 20,
        select: { id: true, queue: true, attempts: true, lastError: true, finishedAt: true },
      }),
    ]);
    return {
      name: 'operations',
      range: { from: r.start, to: r.end },
      jobs: jobs.map((j) => ({ queue: j.queue, status: j.status, count: j._count._all })),
      webhooks: webhooks.map((w) => ({
        source: w.source.replace(/:[0-9a-f-]{36}$/, ':*'),
        result: w.result ?? 'UNPROCESSED',
        count: w._count._all,
      })),
      notifications: notifs.map((n) => ({
        channel: n.channel,
        status: n.status,
        count: n._count._all,
      })),
      deadLetters: dead,
      definitions: {
        ...COMMON,
        deadLetters: 'Jobs that exhausted retries; each needs a human decision.',
        source: 'background_job_records, webhook_events, notification_logs',
      },
    };
  }
}
