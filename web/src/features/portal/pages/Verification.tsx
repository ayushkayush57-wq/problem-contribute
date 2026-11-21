import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/ui/primitives';
import { StatusBadge } from '@/components/admin/kit';
import { formatDate } from '@/lib/formatting';
import { fetchMe, qk } from '../api';
import { STATUS_INFO } from '../logic';
import { PortalHeader, QueryView } from '../ui';

const WHAT: Record<string, string> = {
  IDENTITY: 'Identity check by our team',
  BUSINESS: 'Business details check',
  SOCIAL: 'Social profile check (required for influencers)',
  BANK: 'Bank / payout details check',
};
export default function Verification() {
  const q = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const me = q.data;
  return (
    <>
      <PortalHeader
        title="Verification"
        description="Your account status and the checks our team has recorded."
      />
      <QueryView q={q}>
        {me && (
          <div className="space-y-6">
            <Card className="p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="font-display text-lg font-bold text-navy">Account status</h2>
                <StatusBadge status={me.status} />
              </div>
              <p className="mt-2 text-sm text-ink">{STATUS_INFO[me.status].body}</p>
              <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs uppercase text-muted">Partner ID</dt>
                  <dd>{me.publicId}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase text-muted">Registered</dt>
                  <dd>{formatDate(me.createdAt)}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase text-muted">Approved</dt>
                  <dd>{formatDate(me.approvedAt)}</dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-muted">
                If a decision went against you, the reason is not shown here. Please contact
                support.
              </p>
            </Card>
            <Card className="p-5 sm:p-6">
              <h2 className="font-display text-lg font-bold text-navy">Checks</h2>
              {me.verifications.length === 0 ? (
                <p className="mt-2 text-sm text-muted">
                  No checks have been recorded yet. Our team records them when your application is
                  picked up for review.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-line">
                  {me.verifications.map((v) => (
                    <li
                      key={v.kind}
                      className="flex items-center justify-between gap-3 py-3 text-sm"
                    >
                      <div>
                        <p className="font-medium text-navy">
                          {v.kind.charAt(0) + v.kind.slice(1).toLowerCase()}
                        </p>
                        <p className="text-xs text-muted">{WHAT[v.kind]}</p>
                      </div>
                      <StatusBadge status={v.status} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card className="border-dashed p-5 text-sm text-ink">
              <h2 className="font-display text-base font-bold text-navy">Document upload</h2>
              <p className="mt-1">
                Uploading KYC documents is not supported in this portal yet. Verification is
                recorded by our team after they contact you. Do not send identity documents through
                support tickets.
              </p>
            </Card>
          </div>
        )}
      </QueryView>
    </>
  );
}
