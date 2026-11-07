import { Injectable } from '@nestjs/common';
import { PiiService } from '../../common/crypto/pii.service';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { EVENT_NAMES, FUNNEL_STEPS, sanitizeProps } from './taxonomy';

export type ConsentState = 'ESSENTIAL' | 'ANALYTICS' | 'ALL';

const num = (v: unknown): number => Number(v ?? 0);

@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
  ) {}

  sessionHash(anonId: string): string {
    return this.pii.blindIndex(`sess:${anonId}`);
  }

  /**
   * Stores a batch. Nothing is stored unless the visitor opted in to analytics AND is not sending Do-Not-Track.
   * The anonymous id is only ever kept as a keyed hash; there is no customer id on this public route.
   */
  async ingest(
    d: { anonId?: string; consent: ConsentState; events: { name: string; props?: unknown }[] },
    dnt: boolean,
  ): Promise<{ accepted: number; dropped?: 'dnt' | 'no_consent'; scrubbedProps: number }> {
    if (dnt) return { accepted: 0, dropped: 'dnt', scrubbedProps: 0 };
    if (d.consent === 'ESSENTIAL' || !d.anonId)
      return { accepted: 0, dropped: 'no_consent', scrubbedProps: 0 };
    const sessionHash = this.sessionHash(d.anonId);
    let scrubbed = 0;
    const rows = d.events.map((e) => {
      const s = sanitizeProps(e.props);
      scrubbed += s.dropped;
      return {
        name: e.name,
        sessionHash,
        props: s.props as Prisma.InputJsonValue,
        consentState: d.consent,
      };
    });
    await this.prisma.analyticsEvent.createMany({ data: rows });
    return { accepted: rows.length, scrubbedProps: scrubbed };
  }

  // ───────────── admin aggregates (all server-side SQL) ─────────────
  private filters(f: { source?: string; category?: string }): Prisma.Sql {
    const parts: Prisma.Sql[] = [];
    if (f.source) parts.push(Prisma.sql`AND props->>'source' = ${f.source}`);
    if (f.category) parts.push(Prisma.sql`AND props->>'category' = ${f.category}`);
    return parts.length ? Prisma.join(parts, ' ') : Prisma.empty;
  }

  async funnel(f: { from: Date; to: Date; source?: string; category?: string }) {
    const extra = this.filters(f);
    const steps = [...FUNNEL_STEPS];
    const base = Prisma.sql`at >= ${f.from} AND at < ${f.to} AND name = ANY(${steps}::text[]) ${extra}`;
    const [byStep, bySource, byCategory, byDay] = await Promise.all([
      this.prisma.$queryRaw<{ name: string; sessions: bigint; events: bigint }[]>`
        SELECT name, count(DISTINCT session_hash) AS sessions, count(*) AS events
        FROM analytics_events WHERE ${base} GROUP BY name`,
      this.prisma.$queryRaw<{ k: string | null; name: string; sessions: bigint }[]>`
        SELECT props->>'source' AS k, name, count(DISTINCT session_hash) AS sessions
        FROM analytics_events WHERE ${base} GROUP BY 1, 2`,
      this.prisma.$queryRaw<{ k: string | null; name: string; sessions: bigint }[]>`
        SELECT props->>'category' AS k, name, count(DISTINCT session_hash) AS sessions
        FROM analytics_events WHERE ${base} GROUP BY 1, 2`,
      this.prisma.$queryRaw<{ day: Date; name: string; sessions: bigint }[]>`
        SELECT date_trunc('day', at) AS day, name, count(DISTINCT session_hash) AS sessions
        FROM analytics_events WHERE ${base} GROUP BY 1, 2 ORDER BY 1`,
    ]);
    const sessionsOf = (name: string) => num(byStep.find((r) => r.name === name)?.sessions);
    const stepRows = FUNNEL_STEPS.map((name, i) => {
      const sessions = sessionsOf(name);
      const prev = i === 0 ? null : sessionsOf(FUNNEL_STEPS[i - 1]!);
      const first = sessionsOf(FUNNEL_STEPS[0]!);
      return {
        step: name,
        sessions,
        events: num(byStep.find((r) => r.name === name)?.events),
        pctOfFirst: first ? Math.round((sessions / first) * 1000) / 10 : null,
        pctOfPrevious: prev ? Math.round((sessions / prev) * 1000) / 10 : null,
      };
    });
    const dropOff = stepRows.slice(1).map((r, i) => {
      const prev = stepRows[i]!;
      return {
        from: prev.step,
        to: r.step,
        lost: Math.max(0, prev.sessions - r.sessions),
        dropPct: prev.sessions
          ? Math.round((Math.max(0, prev.sessions - r.sessions) / prev.sessions) * 1000) / 10
          : null,
      };
    });
    const group = (rows: { k: string | null; name: string; sessions: bigint }[]) => {
      const m = new Map<string, Record<string, number>>();
      for (const r of rows) {
        const k = r.k ?? '(none)';
        const o = m.get(k) ?? {};
        o[r.name] = num(r.sessions);
        m.set(k, o);
      }
      return [...m.entries()]
        .map(([key, counts]) => ({ key, counts }))
        .sort((a, b) => (b.counts.visit ?? 0) - (a.counts.visit ?? 0))
        .slice(0, 25);
    };
    const days = new Map<string, Record<string, number>>();
    for (const r of byDay) {
      const k = r.day.toISOString().slice(0, 10);
      const o = days.get(k) ?? {};
      o[r.name] = num(r.sessions);
      days.set(k, o);
    }
    return {
      range: { from: f.from.toISOString(), to: f.to.toISOString() },
      steps: stepRows,
      dropOff,
      bySource: group(bySource),
      byCategory: group(byCategory),
      byDay: [...days.entries()].map(([day, counts]) => ({ day, counts })),
      definitions: {
        sessions:
          'Distinct anonymous sessions (keyed hash) that fired the event; only visitors who opted in to analytics are counted, so absolute numbers understate traffic.',
        source: 'props.source / props.category as set by the client at event time.',
      },
    };
  }

  async top(f: { from: Date; to: Date }) {
    const rows = await this.prisma.$queryRaw<
      { dim: string; k: string; name: string; sessions: bigint }[]
    >`
      SELECT 'lender' AS dim, props->>'lender' AS k, name, count(DISTINCT session_hash) AS sessions
      FROM analytics_events
      WHERE at >= ${f.from} AND at < ${f.to} AND props->>'lender' IS NOT NULL
        AND name IN ('offer_view','offer_select','application_submit','disbursal')
      GROUP BY 1, 2, 3
      UNION ALL
      SELECT 'product', props->>'product', name, count(DISTINCT session_hash)
      FROM analytics_events
      WHERE at >= ${f.from} AND at < ${f.to} AND props->>'product' IS NOT NULL
        AND name IN ('product_view','offer_select','application_submit','disbursal')
      GROUP BY 1, 2, 3`;
    const build = (dim: string) => {
      const m = new Map<string, Record<string, number>>();
      for (const r of rows.filter((x) => x.dim === dim)) {
        const o = m.get(r.k) ?? {};
        o[r.name] = num(r.sessions);
        m.set(r.k, o);
      }
      return [...m.entries()]
        .map(([key, counts]) => ({
          key,
          counts,
          score: (counts.application_submit ?? 0) * 10 + (counts.offer_select ?? 0),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 10)
        .map(({ key, counts }) => ({ key, counts }));
    };
    return { lenders: build('lender'), products: build('product') };
  }

  /** Lead quality per lender from the operational tables (authoritative, not event-based). */
  async leadQuality(f: { from: Date; to: Date }) {
    const rows = await this.prisma.$queryRaw<
      {
        partner: string;
        received: bigint;
        accepted: bigint;
        sanctioned: bigint;
        disbursed: bigint;
        rejected: bigint;
        lost: bigint;
      }[]
    >`
      SELECT p.display_name AS partner,
        count(*) AS received,
        count(*) FILTER (WHERE l.status IN ('PARTNER_ACCEPTED','APPLICATION_STARTED','APPLICATION_COMPLETED','APPROVED_BY_PARTNER','DISBURSED','POLICY_ISSUED','CONVERTED')) AS accepted,
        count(*) FILTER (WHERE l.status IN ('APPROVED_BY_PARTNER','DISBURSED','POLICY_ISSUED','CONVERTED')) AS sanctioned,
        count(*) FILTER (WHERE l.status IN ('DISBURSED','POLICY_ISSUED','CONVERTED')) AS disbursed,
        count(*) FILTER (WHERE l.status = 'REJECTED_BY_PARTNER') AS rejected,
        count(*) FILTER (WHERE l.status IN ('LOST','CLOSED','INVALID','DUPLICATE')) AS lost
      FROM partner_submissions s
      JOIN leads l ON l.id = s.lead_id
      JOIN partners p ON p.id = s.partner_id
      WHERE s.created_at >= ${f.from} AND s.created_at < ${f.to}
      GROUP BY p.id, p.display_name ORDER BY received DESC LIMIT 50`;
    const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
    return rows.map((r) => {
      const received = num(r.received);
      return {
        partner: r.partner,
        received,
        accepted: num(r.accepted),
        sanctioned: num(r.sanctioned),
        disbursed: num(r.disbursed),
        rejected: num(r.rejected),
        acceptancePct: pct(num(r.accepted), received),
        sanctionPct: pct(num(r.sanctioned), num(r.accepted)),
        rejectionPct: pct(num(r.rejected), received),
      };
    });
  }

  names(): readonly string[] {
    return EVENT_NAMES;
  }
}
