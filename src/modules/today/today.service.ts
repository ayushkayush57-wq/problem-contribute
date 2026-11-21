import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AccessControlService } from '../access-control/access-control.service';
import { CatalogDataService } from '../catalog-data/catalog-data.service';

export interface Counter {
  /** Stable id; the admin nav binds badges to it. */
  key: string;
  label: string;
  count: number;
  /** Admin route that resolves it. */
  to: string;
  /** Rail section it belongs to (matches the nav group key). */
  section: string;
}

interface Def {
  key: string;
  label: string;
  to: string;
  section: string;
  /** The same permission the destination page requires, so a count is never shown to someone who cannot open it. */
  perm: string;
  count: () => Promise<number>;
}

/**
 * The "Today" queue: everything waiting on a human decision, with a count and a link to where it is resolved.
 * Counts come from the live tables (never cached long, never invented). A counter is omitted when the viewer lacks
 * the permission for its destination, and omitted entirely when its feature does not exist yet (e.g. SEO alerts):
 * a zero there would claim "nothing is wrong" about something nobody is checking.
 */
@Injectable()
export class TodayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ac: AccessControlService,
    private readonly data: CatalogDataService,
  ) {}

  private defs(): Def[] {
    const p = this.prisma;
    return [
      {
        key: 'payout_requests',
        label: 'Payout requests to review',
        to: '/admin/payouts',
        section: 'payouts',
        perm: 'payouts:view',
        count: () =>
          p.payoutRequest.count({ where: { status: { in: ['REQUESTED', 'UNDER_REVIEW'] } } }),
      },
      {
        key: 'disputes',
        label: 'Payout disputes to decide',
        to: '/admin/disputes',
        section: 'payouts',
        perm: 'disputes:view',
        count: () => p.payoutDispute.count({ where: { status: { in: ['OPEN', 'UNDER_REVIEW'] } } }),
      },
      {
        key: 'approvals',
        label: 'Approvals waiting for a second person',
        to: '/admin/approvals',
        section: 'payouts',
        perm: 'approvals:view',
        count: () => p.approvalRequest.count({ where: { status: 'PENDING' } }),
      },
      {
        key: 'applications',
        label: 'Applications to review',
        to: '/admin/applications',
        section: 'applications',
        perm: 'applications:view',
        count: () =>
          p.application.count({ where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } }),
      },
      {
        key: 'publishers',
        label: 'Publisher applications to decide',
        to: '/admin/publishers',
        section: 'offers',
        perm: 'publishers:view',
        count: () =>
          p.publisher.count({
            where: { status: { in: ['VERIFICATION_PENDING', 'UNDER_REVIEW'] } },
          }),
      },
      {
        key: 'reviews',
        label: 'Reviews and questions to moderate',
        to: '/admin/reviews',
        section: 'reviews',
        perm: 'reviews:moderate',
        count: async () =>
          (await p.review.count({ where: { status: 'PENDING' } })) +
          (await p.productQuestion.count({ where: { status: 'PENDING' } })),
      },
      {
        key: 'tickets',
        label: 'Support tickets open',
        to: '/admin/tickets',
        section: 'audience',
        perm: 'support:view',
        count: () => p.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
      },
      {
        key: 'callbacks',
        label: 'Callbacks queued',
        to: '/admin/callbacks',
        section: 'audience',
        perm: 'callbacks:work',
        count: () => p.callbackRequest.count({ where: { status: 'QUEUED' } }),
      },
      {
        key: 'complaints',
        label: 'Complaints not yet resolved',
        to: '/admin/complaints',
        section: 'audience',
        perm: 'complaints:manage',
        count: () =>
          p.complaint.count({
            where: { status: { in: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'ESCALATED'] } },
          }),
      },
      {
        key: 'leads',
        label: 'New leads not yet assigned',
        to: '/admin/leads',
        section: 'audience',
        perm: 'leads:work',
        count: () =>
          p.lead.count({
            where: {
              assignedUserId: null,
              status: { in: ['NEW', 'CONSENT_VERIFIED', 'QUALIFIED'] },
            },
          }),
      },
      {
        key: 'privacy',
        label: 'Privacy requests open',
        to: '/admin/privacy-requests',
        section: 'system',
        perm: 'privacy:view',
        count: () => p.privacyRequest.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
      },
      {
        key: 'seo_alerts',
        label: 'SEO alerts to review',
        to: '/admin/seo/alerts',
        section: 'pages-seo',
        perm: 'seo:view',
        count: () => p.seoAlert.count({ where: { dismissedAt: null } }),
      },
      {
        key: 'data_quality',
        label: 'Data-quality errors in the catalogue',
        to: '/admin/product-data/audit',
        section: 'product-data',
        perm: 'products:view',
        count: async () => {
          const r = await this.data.dataAudit({ page: 1, pageSize: 1 });
          return r.meta.summary
            .filter((s) => s.severity === 'error')
            .reduce((a, s) => a + s.count, 0);
        },
      },
    ];
  }

  async forUser(userId: string): Promise<Counter[]> {
    const have = await this.ac.permissionsOf(userId);
    const allowed = this.defs().filter((d) => have.has(d.perm));
    const counts = await Promise.all(allowed.map((d) => d.count()));
    return allowed.map((d, i) => ({
      key: d.key,
      label: d.label,
      count: counts[i]!,
      to: d.to,
      section: d.section,
    }));
  }
}
