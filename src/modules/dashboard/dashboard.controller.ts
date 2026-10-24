import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AccessControlService } from '../access-control/access-control.service';
import { FinanceReportsService } from '../commissions/finance-reports.service';
import { OpsService } from '../ops/ops.service';

class DashboardQuery {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  /** product category key */
  @IsOptional() @Matches(/^[a-z][a-z0-9_]{1,50}$/) category?: string;
  @IsOptional() @IsString() @MaxLength(30) source?: string;
  @IsOptional() @IsString() @MaxLength(60) partner?: string;
}

/** Only metrics with no data source remain here, so nothing is ever shown as a made-up zero. */
const NOT_YET_AVAILABLE = [
  'revenue',
  'expenses',
  'uniqueVisitorsAllTraffic (only consented visitors are measurable; see growth.clicks.uniqueConsentedVisitors)',
  'apiLatencyPercentiles (exposed via /metrics, not stored in the database)',
];

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller({ path: 'admin/dashboard', version: '1' })
export class DashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ac: AccessControlService,
    private readonly finance: FinanceReportsService,
    private readonly ops: OpsService,
  ) {}

  /**
   * Every figure is a live query. A section is included only if the caller holds the permission for its data,
   * and filters (category / source / partner) apply to the sections they are meaningful for.
   */
  @Get('summary')
  @RequirePermissions('dashboard:view')
  async summary(@Query() q: DashboardQuery, @CurrentUser() u: AuthUser) {
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 7 * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()))
      throw new BadRequestException('Invalid date');
    if (from >= to) throw new BadRequestException('from must be before to');
    if (to.getTime() - from.getTime() > 366 * 86_400_000)
      throw new BadRequestException('Range too large (max 366 days)');
    const perms = await this.ac.permissionsOf(u.id);
    const range = { gte: from, lt: to };
    const now = new Date();

    const partner = q.partner
      ? await this.prisma.partner.findUnique({
          where: { publicId: q.partner },
          select: { id: true },
        })
      : null;
    if (q.partner && !partner) throw new BadRequestException('Unknown partner');
    const leadWhere: Prisma.LeadWhereInput = {
      createdAt: range,
      category: q.category ? { key: q.category } : undefined,
      source: q.source,
      ...(partner ? { submissions: { some: { partnerId: partner.id } } } : {}),
    };

    const [
      staffTotal,
      staffActive,
      staffLocked,
      activeSessions,
      pendingApprovals,
      flagsOn,
      dbOk,
      customers,
      newCustomers,
    ] = await Promise.all([
      this.prisma.user.count({ where: { type: 'STAFF' } }),
      this.prisma.user.count({ where: { type: 'STAFF', status: 'ACTIVE' } }),
      this.prisma.user.count({ where: { type: 'STAFF', lockedUntil: { gt: now } } }),
      this.prisma.userSession.count({ where: { revokedAt: null, expiresAt: { gt: now } } }),
      this.prisma.approvalRequest.count({ where: { status: 'PENDING' } }),
      this.prisma.featureFlag.count({ where: { enabled: true } }),
      this.prisma.$queryRaw`SELECT 1`.then(
        () => true,
        () => false,
      ),
      perms.has('customers:view')
        ? this.prisma.customer.count({ where: { anonymizedAt: null } })
        : Promise.resolve(null),
      perms.has('customers:view')
        ? this.prisma.customer.count({ where: { createdAt: range } })
        : Promise.resolve(null),
    ]);

    const out: Record<string, unknown> = {
      range: { from: from.toISOString(), to: to.toISOString(), timeZone: 'UTC' },
      filters: {
        category: q.category ?? null,
        source: q.source ?? null,
        partner: q.partner ?? null,
      },
      generatedAt: now.toISOString(),
      staff: { total: staffTotal, active: staffActive, lockedNow: staffLocked, activeSessions },
      governance: { pendingApprovals, featureFlagsEnabled: flagsOn },
      system: { database: dbOk ? 'ok' : 'down' },
    };
    if (customers !== null) out.customers = { total: customers, newInRange: newCustomers };

    if (perms.has('audit:view')) {
      const grouped = await this.prisma.authenticationEvent.groupBy({
        by: ['event'],
        where: { createdAt: range },
        _count: { _all: true },
      });
      const c = (e: string) => grouped.find((g) => g.event === e)?._count._all ?? 0;
      out.security = {
        loginSuccess: c('LOGIN_SUCCESS'),
        loginFailed: c('LOGIN_FAILED'),
        mfaFailed: c('MFA_FAILED'),
        accountLockouts: c('LOGIN_LOCKED'),
        refreshTokenReuseDetected: c('REFRESH_REUSE'),
        auditEvents: await this.prisma.auditLog.count({ where: { createdAt: range } }),
      };
    }

    if (perms.has('leads:view_all')) {
      const [byStatus, byCategory, bySource, awaiting, slaBreached, funnelApps, completedApps] =
        await Promise.all([
          this.prisma.lead.groupBy({ by: ['status'], where: leadWhere, _count: { _all: true } }),
          this.prisma.lead.groupBy({
            by: ['categoryId'],
            where: leadWhere,
            _count: { _all: true },
          }),
          this.prisma.lead.groupBy({ by: ['source'], where: leadWhere, _count: { _all: true } }),
          this.prisma.lead.count({
            where: {
              assignedUserId: null,
              status: { in: ['NEW', 'CONSENT_VERIFIED', 'QUALIFIED'] },
            },
          }),
          this.prisma.lead.count({ where: { ...leadWhere, slaBreachedAt: { not: null } } }),
          this.prisma.application.count({ where: { lead: leadWhere } }),
          this.prisma.application.count({
            where: {
              lead: leadWhere,
              status: { in: ['APPROVED', 'DISBURSED', 'POLICY_ISSUED', 'COMPLETED'] },
            },
          }),
        ]);
      const cats = await this.prisma.productCategory.findMany({
        where: { id: { in: byCategory.map((x) => x.categoryId) } },
        select: { id: true, key: true },
      });
      const total = byStatus.reduce((a, s) => a + s._count._all, 0);
      const dup = byStatus.find((s) => s.status === 'DUPLICATE')?._count._all ?? 0;
      out.leads = {
        total,
        duplicates: dup,
        awaitingAssignmentNow: awaiting,
        slaBreached,
        byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
        byCategory: Object.fromEntries(
          byCategory.map((x) => [
            cats.find((c) => c.id === x.categoryId)?.key ?? x.categoryId,
            x._count._all,
          ]),
        ),
        bySource: Object.fromEntries(bySource.map((x) => [x.source, x._count._all])),
        leadToApplicationRate: total - dup > 0 ? funnelApps / (total - dup) : null,
        applicationToCompletionRate: funnelApps > 0 ? completedApps / funnelApps : null,
      };
    }

    if (perms.has('applications:view')) {
      const apps = await this.prisma.application.groupBy({
        by: ['status'],
        where: {
          createdAt: range,
          lead: { category: q.category ? { key: q.category } : undefined },
        },
        _count: { _all: true },
      });
      out.applications = {
        byStatus: Object.fromEntries(apps.map((a) => [a.status, a._count._all])),
        note: 'Approved/rejected/disbursed counts come only from partner events or evidenced admin overrides.',
      };
    }

    if (perms.has('partners:view')) {
      const rows = await this.prisma.$queryRaw<
        { status: string; n: bigint; p50: number | null; p95: number | null }[]
      >`
        SELECT status, count(*) AS n,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (sent_at - created_at))) FILTER (WHERE sent_at IS NOT NULL) AS p50,
          percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM (sent_at - created_at))) FILTER (WHERE sent_at IS NOT NULL) AS p95
        FROM partner_submissions WHERE created_at >= ${from} AND created_at < ${to} ${partner ? Prisma.sql`AND partner_id = ${partner.id}::uuid` : Prisma.empty} GROUP BY status`;
      const all = await this.prisma.$queryRaw<{ p50: number | null; p95: number | null }[]>`
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (sent_at - created_at))) AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM (sent_at - created_at))) AS p95
        FROM partner_submissions WHERE sent_at IS NOT NULL AND created_at >= ${from} AND created_at < ${to} ${partner ? Prisma.sql`AND partner_id = ${partner.id}::uuid` : Prisma.empty}`;
      out.partners = {
        submissionsByStatus: Object.fromEntries(rows.map((r) => [r.status, Number(r.n)])),
        deliverySecondsP50: all[0]?.p50 ?? null,
        deliverySecondsP95: all[0]?.p95 ?? null,
        note: 'Delivery latency is ours (creation to delivery), not the partner’s decision time.',
      };
    }

    if (perms.has('conversions:view')) {
      const w = { createdAt: range };
      const [clicks, attributed, convs] = await Promise.all([
        this.prisma.clickEvent.groupBy({
          by: ['klass'],
          where: { occurredAt: range },
          _count: { _all: true },
        }),
        this.prisma.attributionRecord.count({ where: { attributedAt: range } }),
        this.prisma.conversionEvent.groupBy({
          by: ['type', 'status'],
          where: w,
          _count: { _all: true },
        }),
      ]);
      const k = (c: string) => clicks.find((x) => x.klass === c)?._count._all ?? 0;
      out.growth = {
        clicks: {
          raw: k('VALID') + k('SUSPECTED_BOT'),
          valid: k('VALID'),
          suspectedBot: k('SUSPECTED_BOT'),
        },
        attributedLeads: attributed,
        qualifiedConversions: convs
          .filter((c) => c.status === 'VALID')
          .reduce((a, c) => ({ ...a, [c.type]: c._count._all }), {} as Record<string, number>),
        reversed: convs
          .filter((c) => c.status === 'REVERSED')
          .reduce((a, c) => a + c._count._all, 0),
        rejected: convs
          .filter((c) => c.status === 'REJECTED')
          .reduce((a, c) => a + c._count._all, 0),
      };
    }

    if (perms.has('finance:reports')) out.finance = await this.finance.liability();

    if (perms.has('system:view')) {
      const health = await this.ops.integrationHealth();
      const jobs = await this.prisma.job.groupBy({
        by: ['status'],
        where: { status: { in: ['FAILED', 'DEAD'] } },
        _count: { _all: true },
      });
      out.operations = {
        integrationHealth: Object.fromEntries(
          ['HEALTHY', 'DEGRADED', 'DOWN', 'IDLE', 'DISABLED'].map((s) => [
            s,
            health.filter((h) => h.status === s).length,
          ]),
        ),
        backgroundJobFailures: Object.fromEntries(jobs.map((j) => [j.status, j._count._all])),
      };
    }

    out.notYetAvailable = NOT_YET_AVAILABLE;
    return { data: out };
  }
}
