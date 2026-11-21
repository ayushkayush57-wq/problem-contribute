import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { DataTable, PageHeader, StatusBadge } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';
import { formatDate } from '@/lib/formatting';
import { completeFollowup, keys, myFollowups } from './api';

export default function FollowupsPage() {
  const [due, setDue] = useState(false);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...keys.followups, due], queryFn: () => myFollowups(due) });
  const done = useMutation({
    mutationFn: completeFollowup,
    onSuccess: () => {
      toast.success('Follow-up completed');
      void qc.invalidateQueries({ queryKey: keys.followups });
    },
  });
  return (
    <>
      <PageHeader
        title="My follow-ups"
        description="Your open follow-ups, earliest first (up to 200). A team-wide view is not available from the API."
        actions={
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={due}
              onChange={(e) => setDue(e.target.checked)}
            />
            Only due now
          </label>
        }
      />
      <DataTable
        caption="My follow-ups"
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rows={q.data}
        rowKey={(f) => f.id}
        columns={[
          {
            key: 'due',
            header: 'Due',
            cell: (f) => (
              <span>
                {formatDate(f.dueAt, true)}{' '}
                {new Date(f.dueAt) <= new Date() && <Badge tone="danger">Overdue</Badge>}
              </span>
            ),
          },
          {
            key: 'lead',
            header: 'Lead',
            cell: (f) => (
              <Link
                className="font-semibold text-brand-deep hover:underline"
                to={`/admin/leads/${f.leadId}`}
              >
                {f.lead.name}
                <span className="block font-mono text-xs font-normal text-muted">
                  {f.lead.publicId}
                </span>
              </Link>
            ),
          },
          { key: 'st', header: 'Lead status', cell: (f) => <StatusBadge status={f.lead.status} /> },
          { key: 'note', header: 'Note', cell: (f) => f.note ?? '—' },
          {
            key: 'act',
            header: '',
            cell: (f) => (
              <Button
                size="sm"
                variant="outline"
                loading={done.isPending && done.variables === f.id}
                onClick={() => done.mutate(f.id)}
              >
                Mark complete
              </Button>
            ),
          },
        ]}
      />
    </>
  );
}
