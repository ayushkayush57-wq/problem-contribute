import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { ApiError, get, post } from '@/lib/api/client';
import { PortalHeader } from '../ui';

interface Dispute {
  id: string;
  subject: string;
  description: string;
  status: 'OPEN' | 'UNDER_REVIEW' | 'UPHELD' | 'REJECTED' | 'WITHDRAWN';
  claimedAmountMinor: string | null;
  resolution: string | null;
  adjustmentRef: string | null;
  createdAt: string;
  decidedAt: string | null;
}
const TONE: Record<Dispute['status'], 'neutral' | 'warning' | 'success' | 'danger'> = {
  OPEN: 'warning',
  UNDER_REVIEW: 'warning',
  UPHELD: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'neutral',
};

/** A publisher disputes a payout or commission. The decision is recorded with its reason; money is corrected separately. */
export default function Disputes() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['portal', 'disputes'],
    queryFn: () => get<Dispute[]>('/portal/disputes'),
  });
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const raise = useMutation({
    mutationFn: () =>
      post('/portal/disputes', {
        subject,
        description,
        ...(amount.trim() ? { claimedAmountMinor: Math.round(Number(amount) * 100) } : {}),
      }),
    onSuccess: () => {
      toast.success('Dispute raised');
      setSubject('');
      setDescription('');
      setAmount('');
      void qc.invalidateQueries({ queryKey: ['portal', 'disputes'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not raise the dispute'),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => post(`/portal/disputes/${id}/withdraw`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['portal', 'disputes'] }),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not withdraw'),
  });
  const valid = subject.trim().length >= 4 && description.trim().length >= 10;

  return (
    <div>
      <PortalHeader
        title="Disputes"
        description="Think a payout or commission is wrong? Raise it here. Finance replies with a decision and the reason."
      />
      <Card className="mb-6 p-5">
        <h2 className="mb-3 font-display text-lg font-bold text-ink">Raise a dispute</h2>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) raise.mutate();
          }}
        >
          <label className="grid gap-1 text-sm font-medium text-ink">
            Subject
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} />
          </label>
          <label className="grid gap-1 text-sm font-medium text-ink">
            What is wrong
            <textarea
              className="min-h-28 rounded-xl border border-line bg-surface p-3 text-sm text-ink"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={2000}
            />
          </label>
          <label className="grid gap-1 text-sm font-medium text-ink">
            Amount you believe is owed (INR, optional)
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <div>
            <Button type="submit" disabled={!valid} loading={raise.isPending}>
              Raise dispute
            </Button>
          </div>
        </form>
      </Card>
      {q.isLoading && <Skeleton className="h-24 w-full" />}
      {q.data && q.data.length === 0 && (
        <EmptyState
          title="No disputes"
          body="Disputes you raise will appear here with their status."
        />
      )}
      <ul className="space-y-3">
        {q.data?.map((d) => (
          <li key={d.id}>
            <Card className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-ink">{d.subject}</p>
                <Badge tone={TONE[d.status]}>{d.status.replace('_', ' ').toLowerCase()}</Badge>
              </div>
              <p className="mt-1 text-sm text-muted">{d.description}</p>
              {d.claimedAmountMinor && (
                <p className="mt-1 text-sm">
                  Claimed: ₹{(Number(d.claimedAmountMinor) / 100).toLocaleString('en-IN')}
                </p>
              )}
              {d.resolution && (
                <p className="mt-2 rounded-xl bg-surface-blue p-3 text-sm text-ink">
                  <strong>Decision:</strong> {d.resolution}
                  {d.adjustmentRef && (
                    <span className="block text-xs text-muted">
                      Adjustment reference {d.adjustmentRef}
                    </span>
                  )}
                </p>
              )}
              {(d.status === 'OPEN' || d.status === 'UNDER_REVIEW') && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => withdraw.mutate(d.id)}
                >
                  Withdraw
                </Button>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
