import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/primitives';
import { DataTable, Pagination, StatusBadge } from '@/components/admin/kit';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import { fetchFeedTemplate, fetchFeeds, qk, uploadFeed } from '../api';
import type { FeedRun } from '../types';
import { PHeader, readFile } from '../ui';

export function FeedResult({ run }: { run: FeedRun }) {
  return (
    <Card className="p-5" role="region" aria-label="Validation result">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-display text-lg font-bold text-navy">Validation result</h2>
        <StatusBadge status={run.status} />
        <StatusBadge status={run.decision} />
      </div>
      <p className="mt-2 text-sm">
        {run.rowsOk} row(s) valid, {run.rowsFailed} with errors. Nothing is live until Fincaploan
        staff approve the run.{run.decisionNote ? ` Staff note: ${run.decisionNote}` : ''}
      </p>
      {run.preview.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <caption className="mb-1 text-left text-sm font-semibold">
              Preview of valid rows
            </caption>
            <thead className="uppercase text-muted">
              <tr>
                {[
                  'row',
                  'productName',
                  'rateBps',
                  'feeBps',
                  'minAmountMinor',
                  'maxAmountMinor',
                  'minTenureMonths',
                  'maxTenureMonths',
                  'effectiveFrom',
                ].map((h) => (
                  <th key={h} scope="col" className="px-2 py-1">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {run.preview.map((r, i) => (
                <tr key={i}>
                  {[
                    'row',
                    'productName',
                    'rateBps',
                    'feeBps',
                    'minAmountMinor',
                    'maxAmountMinor',
                    'minTenureMonths',
                    'maxTenureMonths',
                    'effectiveFrom',
                  ].map((h) => (
                    <td key={h} className="px-2 py-1">
                      {String(r[h] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {run.rowErrors.length > 0 && (
        <div className="mt-4">
          <h3 className="text-sm font-semibold text-danger">Rows with errors</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
            {run.rowErrors.map((e) => (
              <li key={e.row}>
                Line {e.row}: {e.messages.join('; ')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

export default function Feeds() {
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [last, setLast] = useState<FeedRun | null>(null);
  const f = useUrlFilters({});
  const params = { page: f.page, pageSize: 10 };
  const q = useQuery({ queryKey: qk.feeds(params), queryFn: () => fetchFeeds(params) });
  const m = useMutation({
    mutationFn: async (fl: File) => uploadFeed(await readFile(fl)),
    onSuccess: (r) => {
      setLast(r);
      toast.success('File validated');
      void qc.invalidateQueries({ queryKey: ['partner', 'feeds'] });
      if (file.current) file.current.value = '';
    },
  });
  const tpl = async () => {
    const blob = new Blob([await fetchFeedTemplate()], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rate-feed-template.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <PHeader
        title="Rate feeds"
        description="Upload a CSV of rate slabs for your own products. Rows are validated and previewed here, then reviewed by Fincaploan staff before they can be published."
      />
      <Card className="mb-6 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm font-medium text-navy">
            CSV file
            <input
              ref={file}
              type="file"
              accept=".csv,text/csv"
              className="mt-1 block text-sm"
              onChange={(e) => {
                const fl = e.target.files?.[0];
                if (fl) m.mutate(fl);
              }}
            />
          </label>
          <Button variant="outline" onClick={() => void tpl()}>
            <Download className="size-4" aria-hidden />
            Download template
          </Button>
          {m.isPending && (
            <span role="status" className="flex items-center gap-2 text-sm text-muted">
              <Upload className="size-4 animate-pulse" aria-hidden />
              Validating…
            </span>
          )}
        </div>
        <p className="mt-2 text-xs text-muted">
          Columns: productPublicId, rateBps, feeBps, minAmountMinor, maxAmountMinor,
          minTenureMonths, maxTenureMonths, minScore, maxScore, effectiveFrom (YYYY-MM-DD). Up to
          2,000 rows and 1 MB. Amounts are in paise; rates in basis points.
        </p>
      </Card>
      {last && (
        <div className="mb-6">
          <FeedResult run={last} />
        </div>
      )}
      <h2 className="mb-3 font-display text-lg font-bold text-navy">Previous uploads</h2>
      <DataTable<FeedRun>
        caption="Rate feed runs"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={setLast}
        columns={[
          { key: 'at', header: 'Uploaded', cell: (r) => formatDate(r.createdAt, true) },
          { key: 'st', header: 'Validation', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'ok', header: 'Valid rows', cell: (r) => r.rowsOk, align: 'right' },
          { key: 'bad', header: 'Errors', cell: (r) => r.rowsFailed, align: 'right' },
          {
            key: 'dec',
            header: 'Staff decision',
            cell: (r) => <StatusBadge status={r.decision} />,
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={f.page}
          pageSize={10}
          total={q.data.total}
          onPage={(p) => f.set({ page: String(p) })}
        />
      )}
    </>
  );
}
