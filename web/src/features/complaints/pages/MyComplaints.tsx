import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { MessageSquareWarning } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, EmptyState } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { ListSkeleton, Page } from '@/features/account/pages/common';
import { formatDate } from '@/lib/formatting';
import { ck, listMine } from '../api';
import { ComplaintStatusBadge } from '../shared';

export default function MyComplaints() {
  const q = useQuery({ queryKey: ck.mine, queryFn: listMine });
  return (
    <Page
      title="My complaints"
      description="Complaints you have filed, with their status and our responses."
      actions={
        <Button asChild size="sm">
          <Link to="/complaints/new">File a complaint</Link>
        </Button>
      }
    >
      {q.isLoading ? (
        <ListSkeleton rows={2} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState
          icon={<MessageSquareWarning className="size-8 text-brand" />}
          title="No complaints"
          body="If something goes wrong, tell us. You will get a reference number and a response date."
          action={
            <Button asChild>
              <Link to="/complaints/new">File a complaint</Link>
            </Button>
          }
        />
      ) : (
        <ul className="space-y-3">
          {q.data.map((c) => (
            <li key={c.id}>
              <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-ink">
                    {c.subject} <ComplaintStatusBadge status={c.status} />
                  </p>
                  <p className="text-xs text-muted">
                    {c.categoryLabel} · {c.id} · filed {formatDate(c.openedAt)}
                    {c.lender ? ` · ${c.lender}` : ''}
                  </p>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link to={`/account/complaints/${c.id}`}>
                    Open<span className="sr-only"> complaint {c.subject}</span>
                  </Link>
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
