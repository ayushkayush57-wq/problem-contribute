import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { MessageSquare } from 'lucide-react';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate } from '@/lib/formatting';
import { acc, getMyLeads } from '../api';
import { leadStatusInfo } from '../logic';
import { ListSkeleton, Page } from './common';

export default function Enquiries() {
  const q = useQuery({ queryKey: acc.leads, queryFn: getMyLeads });
  return (
    <Page title="My enquiries" description="Enquiries linked to your account and where they stand.">
      {q.isLoading ? (
        <ListSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState
          icon={<MessageSquare className="size-8 text-brand" />}
          title="No enquiries to show"
          body="Enquiries you submit on the website while not linked to your account may not appear here."
          action={
            <Button asChild>
              <Link to="/loans">Browse loans</Link>
            </Button>
          }
        />
      ) : (
        <ul className="space-y-3">
          {q.data.map((l) => {
            const s = leadStatusInfo(l.status);
            return (
              <li key={l.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <p className="font-semibold text-ink">{l.product?.name ?? 'General enquiry'}</p>
                    <p className="text-xs text-muted">
                      Ref {l.id} · {formatDate(l.createdAt)}
                    </p>
                    {s.hint && <p className="mt-1 text-sm text-ink">{s.hint}</p>}
                  </div>
                  <Badge tone={s.tone}>{s.label}</Badge>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}
