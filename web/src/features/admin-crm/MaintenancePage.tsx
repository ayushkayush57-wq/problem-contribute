import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { get, post } from '@/lib/api/client';
import { Can } from '@/lib/auth/guards';
import { Button } from '@/components/ui/button';
import { Card, TextField } from '@/components/ui/primitives';
import { ConfirmDialog, DataTable, PageHeader, StatusBadge } from '@/components/admin/kit';
import { formatDate, formatNumber, titleCase } from '@/lib/formatting';
import { QueryBoundary, Section } from './shared';

interface RetentionPreview {
  legalHold: boolean;
  willRun: boolean;
  categories: { category: string; olderThan: string; eligible: number; rule: string }[];
  notPurgedHere: string[];
}
const KEY = ['crm', 'retention'];

/** Data retention (GET preview, POST run) and analytics summary backfill. Both are destructive/heavy and need step-up. */
export default function MaintenancePage() {
  const qc = useQueryClient();
  const preview = useQuery({
    queryKey: KEY,
    queryFn: () => get<RetentionPreview>('/admin/retention/preview'),
  });
  const [confirmRun, setConfirmRun] = useState(false);
  const run = useMutation({
    mutationFn: () => post<Record<string, number> | { skipped: string }>('/admin/retention/run'),
    onSuccess: (r) => {
      toast.success(
        'skipped' in r
          ? `Skipped: ${r.skipped}`
          : `Purge finished: ${Object.values(r).reduce((a, b) => a + b, 0)} records removed`,
      );
      setConfirmRun(false);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const backfill = useMutation({
    mutationFn: () =>
      post('/admin/reports/backfill', {
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
      }),
    onSuccess: () =>
      toast.success('Backfill queued. Daily summaries are recomputed in the background.'),
  });
  const rangeOk =
    !!from &&
    !!to &&
    new Date(to) >= new Date(from) &&
    new Date(to).getTime() - new Date(from).getTime() <= 400 * 86_400_000;
  return (
    <>
      <PageHeader
        title="Data maintenance"
        description="Retention purge preview and execution, plus recomputing analytics summaries."
      />
      <Section
        title="Data retention"
        actions={
          <Can perm="retention:run">
            <Button
              variant="danger"
              onClick={() => setConfirmRun(true)}
              disabled={!preview.data?.willRun}
            >
              Run purge now
            </Button>
          </Can>
        }
      >
        <QueryBoundary q={preview}>
          {(d) => (
            <div className="space-y-4">
              <p className="text-sm">
                {d.legalHold ? (
                  <>
                    <StatusBadge status="SUSPENDED" /> Legal hold is ON: purges are skipped until it
                    is lifted in Settings.
                  </>
                ) : (
                  <>Legal hold is off. The same purge also runs daily from the worker.</>
                )}
              </p>
              <DataTable
                caption="Retention categories"
                rowKey={(r) => r.category}
                rows={d.categories}
                columns={[
                  { key: 'c', header: 'Category', cell: (r) => titleCase(r.category) },
                  { key: 'r', header: 'Rule', cell: (r) => r.rule },
                  { key: 'o', header: 'Older than', cell: (r) => formatDate(r.olderThan) },
                  {
                    key: 'e',
                    header: 'Eligible records',
                    align: 'right',
                    cell: (r) => formatNumber(r.eligible),
                  },
                ]}
              />
              <p className="text-xs text-muted">
                Never purged here (append-only or legally required): {d.notPurgedHere.join(', ')}.
              </p>
            </div>
          )}
        </QueryBoundary>
      </Section>
      <Can perm={['reports:view', 'system:view']}>
        <Section title="Backfill report summaries">
          <Card className="max-w-xl p-5">
            <p className="mb-3 text-sm text-muted">
              Recomputes daily summaries for a historical range (max 400 days). Runs as a background
              job.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                label="From"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              <TextField
                label="To"
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
            <Button
              className="mt-4"
              onClick={() => backfill.mutate()}
              loading={backfill.isPending}
              disabled={!rangeOk}
            >
              Queue backfill
            </Button>
          </Card>
        </Section>
      </Can>
      <ConfirmDialog
        open={confirmRun}
        onOpenChange={setConfirmRun}
        title="Run the retention purge now?"
        danger
        confirmLabel="Purge records"
        loading={run.isPending}
        onConfirm={() => run.mutate()}
        body="This permanently deletes the eligible records listed in the preview. It cannot be undone and needs step-up verification."
      />
    </>
  );
}
