import { TodayService } from '../../src/modules/today/today.service';

const count = (n: number) => jest.fn().mockResolvedValue(n);
const prisma = {
  payoutRequest: { count: count(3) },
  approvalRequest: { count: count(2) },
  application: { count: count(5) },
  publisher: { count: count(1) },
  review: { count: count(4) },
  productQuestion: { count: count(1) },
  supportTicket: { count: count(0) },
  callbackRequest: { count: count(0) },
  complaint: { count: count(7) },
  lead: { count: count(9) },
  privacyRequest: { count: count(0) },
  payoutDispute: { count: count(0) },
  seoAlert: { count: count(3) },
};
const data = {
  dataAudit: jest.fn().mockResolvedValue({
    meta: {
      summary: [
        { severity: 'error', count: 2 },
        { severity: 'warning', count: 50 },
      ],
    },
  }),
};
const ac = (perms: string[]) => ({ permissionsOf: jest.fn().mockResolvedValue(new Set(perms)) });

const svc = (perms: string[]) =>
  new TodayService(prisma as never, ac(perms) as never, data as never);

describe('TodayService', () => {
  it('returns only the counters the viewer has permission for', async () => {
    const out = await svc(['payouts:view', 'complaints:manage']).forUser('u');
    expect(out.map((c) => c.key).sort()).toEqual(['complaints', 'payout_requests']);
  });

  it('returns nothing for someone with no relevant permission (no count leaks)', async () => {
    expect(await svc([]).forUser('u')).toEqual([]);
  });

  it('adds review and question moderation into one count', async () => {
    const out = await svc(['reviews:moderate']).forUser('u');
    expect(out[0]).toMatchObject({ key: 'reviews', count: 5, to: '/admin/reviews' });
  });

  it('counts only error-severity audit findings as data-quality failures', async () => {
    const out = await svc(['products:view']).forUser('u');
    expect(out[0]).toMatchObject({ key: 'data_quality', count: 2 });
  });

  it('counts open SEO alerts only for someone who may view the SEO tool', async () => {
    expect((await svc(['seo:view']).forUser('u'))[0]).toMatchObject({
      key: 'seo_alerts',
      count: 3,
      to: '/admin/seo/alerts',
    });
    expect(await svc(['payouts:view']).forUser('u')).not.toContainEqual(
      expect.objectContaining({ key: 'seo_alerts' }),
    );
  });
});
