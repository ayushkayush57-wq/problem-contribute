import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  type Column,
} from '@/components/admin/kit';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';
import { ApiError, http, post } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';

interface Row {
  id: string;
  subject: string;
  description: string;
  status: 'OPEN' | 'UNDER_REVIEW' | 'UPHELD' | 'REJECTED' | 'WITHDRAWN';
  claimedAmountMinor: string | null;
  resolution: string | null;
  adjustmentRef: string | null;
  createdAt: string;
  publisher?: string;
  payoutRef: string | null;
}
const TONE = {
  OPEN: 'warning',
  UNDER_REVIEW: 'warning',
  UPHELD: 'success',
  REJECTED: 'danger',
  WITHDRAWN: 'neutral',
} as const;

export default function Disputes() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Row | null>(null);
  const [decision, setDecision] = useState<'UPHELD' | 'REJECTED'>('UPHELD');
  const [resolution, setResolution] = useState('');
  const [adj, setAdj] = useState('');
  const q = useQuery({
    queryKey: ['disputes', status, page],
    queryFn: async () =>
      (
        await http.get<{ data: Row[]; meta: { total: number; page: number; pageSize: number } }>(
          '/admin/disputes',
          { params: { ...(status ? { status } : {}), page, pageSize: 50 } },
        )
      ).data,
    placeholderData: (p) => p,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['disputes'] });
    void qc.invalidateQueries({ queryKey: ['admin', 'today'] });
  };
  const review = useMutation({
    mutationFn: (id: string) => post(`/admin/disputes/${id}/review`),
    onSuccess: refresh,
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not start review'),
  });
  const decide = useMutation({
    mutationFn: () =>
      post(`/admin/disputes/${open!.id}/decision`, {
        decision,
        resolution,
        ...(adj.trim() ? { adjustmentRef: adj.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success('Decision recorded');
      setOpen(null);
      setResolution('');
      setAdj('');
      refresh();
    },
    onError: (e) =>
      toast.error(e instanceof ApiError ? e.message : 'Could not record the decision'),
  });

  const columns: Column<Row>[] = [
    { key: 'at', header: 'Raised', cell: (r) => new Date(r.createdAt).toLocaleDateString('en-IN') },
    { key: 'pub', header: 'Publisher', cell: (r) => r.publisher ?? '—' },
    {
      key: 'subj',
      header: 'Dispute',
      cell: (r) => (
        <span>
          <span className="font-semibold text-ink">{r.subject}</span>
          <span className="block text-xs text-muted">{r.description}</span>
        </span>
      ),
    },
    {
      key: 'amt',
      header: 'Claimed',
      cell: (r) =>
        r.claimedAmountMinor
          ? `₹${(Number(r.claimedAmountMinor) / 100).toLocaleString('en-IN')}`
          : '—',
    },
    {
      key: 'st',
      header: 'Status',
      cell: (r) => <Badge tone={TONE[r.status]}>{r.status.replace('_', ' ').toLowerCase()}</Badge>,
    },
    {
      key: 'act',
      header: '',
      cell: (r) =>
        can('disputes:decide') && (r.status === 'OPEN' || r.status === 'UNDER_REVIEW') ? (
          <span className="flex gap-2">
            {r.status === 'OPEN' && (
              <Button size="sm" variant="outline" onClick={() => review.mutate(r.id)}>
                Take into review
              </Button>
            )}
            <Button size="sm" onClick={() => setOpen(r)}>
              Decide
            </Button>
          </span>
        ) : (
          <span className="text-xs text-muted">{r.resolution ?? ''}</span>
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Disputes"
        description="Publishers disputing a payout or commission. A decision records the outcome and the reason; it never moves money. Correct an upheld dispute with a commission adjustment and note its reference."
      />
      <div className="mb-4 max-w-xs">
        <FilterSelect
          label="Status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          all="All"
          options={['OPEN', 'UNDER_REVIEW', 'UPHELD', 'REJECTED', 'WITHDRAWN'].map((s) => ({
            value: s,
            label: s.replace('_', ' ').toLowerCase(),
          }))}
        />
      </div>
      <DataTable
        caption="Payout disputes"
        columns={columns}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        empty="No disputes."
      />
      {q.data && (
        <Pagination
          page={page}
          pageSize={q.data.meta.pageSize}
          total={q.data.meta.total}
          onPage={setPage}
        />
      )}
      <Modal open={!!open} onOpenChange={(o) => !o && setOpen(null)} title="Decide dispute">
        {open && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (resolution.trim().length >= 10) decide.mutate();
            }}
          >
            <p className="text-sm text-ink">
              <strong>{open.subject}</strong>
              <span className="block text-muted">{open.description}</span>
            </p>
            <label className="grid gap-1 text-sm font-medium text-ink">
              Decision
              <select
                className="h-11 rounded-xl border border-line bg-surface px-3"
                value={decision}
                onChange={(e) => setDecision(e.target.value as 'UPHELD' | 'REJECTED')}
              >
                <option value="UPHELD">Upheld (the publisher is right)</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium text-ink">
              Reason (the publisher sees this)
              <textarea
                className="min-h-24 rounded-xl border border-line bg-surface p-3 text-sm"
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
                maxLength={2000}
              />
            </label>
            {decision === 'UPHELD' && (
              <label className="grid gap-1 text-sm font-medium text-ink">
                Adjustment reference (optional)
                <input
                  className="h-11 rounded-xl border border-line bg-surface px-3"
                  value={adj}
                  onChange={(e) => setAdj(e.target.value)}
                  maxLength={100}
                />
              </label>
            )}
            <Button
              type="submit"
              loading={decide.isPending}
              disabled={resolution.trim().length < 10}
            >
              Record decision
            </Button>
          </form>
        )}
      </Modal>
    </div>
  );
}
