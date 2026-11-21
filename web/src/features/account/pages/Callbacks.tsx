import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PhoneCall } from 'lucide-react';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/admin/kit';
import { ErrorState } from '@/components/feedback/feedback';
import RequestCallback from '@/components/public/RequestCallback';
import { formatDate, titleCase } from '@/lib/formatting';
import { cancelCallback, cx, getMyCallbacks } from '../api-cx';
import { ListSkeleton, Page } from './common';

const OPEN = new Set(['QUEUED', 'SCHEDULED', 'ATTEMPTED']);

export default function Callbacks() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: cx.callbacks, queryFn: getMyCallbacks });
  const [target, setTarget] = useState<string | null>(null);
  const cancel = useMutation({
    mutationFn: (id: string) => cancelCallback(id),
    onSuccess: () => {
      toast.success('Callback cancelled');
      setTarget(null);
      void qc.invalidateQueries({ queryKey: cx.callbacks });
    },
  });
  return (
    <Page
      title="Callbacks"
      description="Ask us to call you. Service calls you request are not marketing."
      actions={<RequestCallback variant="primary" />}
    >
      {q.isLoading ? (
        <ListSkeleton rows={2} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState
          icon={<PhoneCall className="size-8 text-brand" />}
          title="No callback requests"
          body="Request a callback and we will call you in the time you choose."
        />
      ) : (
        <ul className="space-y-3">
          {q.data.map((c) => (
            <li key={c.id}>
              <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="text-sm">
                  <p className="font-semibold text-ink">
                    {titleCase(c.topic ?? 'Callback')}{' '}
                    <Badge
                      tone={
                        c.status === 'DONE'
                          ? 'success'
                          : c.status === 'CANCELLED'
                            ? 'neutral'
                            : 'info'
                      }
                    >
                      {titleCase(c.status)}
                    </Badge>
                  </p>
                  <p className="text-xs text-muted">
                    {c.phone} ·{' '}
                    {c.windowStart
                      ? `${formatDate(c.windowStart, true)} to ${formatDate(c.windowEnd ?? c.windowStart, true)}`
                      : 'As soon as possible'}{' '}
                    · requested {formatDate(c.createdAt)}
                  </p>
                </div>
                {OPEN.has(c.status) && (
                  <Button size="sm" variant="outline" onClick={() => setTarget(c.id)}>
                    Cancel
                  </Button>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title="Cancel this callback?"
        danger
        confirmLabel="Cancel callback"
        loading={cancel.isPending}
        onConfirm={() => target && cancel.mutate(target)}
        body="We will not call you for this request."
      />
    </Page>
  );
}
