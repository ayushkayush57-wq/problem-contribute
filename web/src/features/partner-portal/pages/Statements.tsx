import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Card, TextField } from '@/components/ui/primitives';
import { DataTable, Pagination, StatusBadge } from '@/components/admin/kit';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate, formatPaise } from '@/lib/formatting';
import { fetchRecon, fetchStatements, qk, uploadStatement } from '../api';
import type { Recon, StatementRow } from '../types';
import { PHeader, readFile } from '../ui';

export function DiffTable({ r }: { r: Recon }) {
  return (
    <Card className="p-5" role="region" aria-label="Reconciliation">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-display text-lg font-bold text-navy">Reconciliation {r.period}</h2>
        <StatusBadge status={r.reconStatus} />
      </div>
      {r.note && <p className="mt-2 text-sm text-muted">{r.note}</p>}
      {r.invoice && (
        <p className="mt-2 text-sm">
          Invoice {r.invoice}: {r.invoiceLines} line(s); statement: {r.statementLines} line(s);{' '}
          {r.diffCount} difference(s); net {formatPaise(r.netDiffMinor)}.
        </p>
      )}
      {r.diffs.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <caption className="sr-only">Differences</caption>
            <thead className="text-[11px] font-bold uppercase tracking-wider text-muted">
              <tr>
                <th scope="col" className="py-2">
                  Lead
                </th>
                <th scope="col">Difference</th>
                <th scope="col" className="text-right">
                  Invoice
                </th>
                <th scope="col" className="text-right">
                  Statement
                </th>
                <th scope="col" className="text-right">
                  Delta
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {r.diffs.map((d) => (
                <tr key={d.leadRef}>
                  <td className="py-2 font-mono text-xs">{d.leadRef}</td>
                  <td>
                    {d.kind === 'ONLY_IN_INVOICE'
                      ? 'Missing from your statement'
                      : d.kind === 'ONLY_IN_STATEMENT'
                        ? 'Not on our invoice'
                        : 'Amount differs'}
                  </td>
                  <td className="text-right">
                    {d.invoiceMinor ? formatPaise(d.invoiceMinor) : '—'}
                  </td>
                  <td className="text-right">
                    {d.statementMinor ? formatPaise(d.statementMinor) : '—'}
                  </td>
                  <td className="text-right">{formatPaise(d.diffMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export default function Statements() {
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [shown, setShown] = useState<Recon | null>(null);
  const f = useUrlFilters({});
  const params = { page: f.page, pageSize: 20 };
  const q = useQuery({ queryKey: qk.statements(params), queryFn: () => fetchStatements(params) });
  const up = useMutation({
    mutationFn: async (fl: File) => uploadStatement(period, await readFile(fl)),
    onSuccess: (r) => {
      setShown(r);
      toast.success('Statement reconciled');
      void qc.invalidateQueries({ queryKey: ['partner', 'statements'] });
      if (file.current) file.current.value = '';
    },
  });
  const open = useMutation({ mutationFn: (id: string) => fetchRecon(id), onSuccess: setShown });
  const okPeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
  return (
    <>
      <PHeader
        title="Statements"
        description="Upload your own statement for a month to reconcile it with our invoice. CSV with two columns: leadRef, amountMinor (paise)."
      />
      <Card className="mb-6 p-5">
        <div className="flex flex-wrap items-end gap-4">
          <TextField
            label="Period (YYYY-MM)"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            error={okPeriod ? undefined : 'Use YYYY-MM'}
            wrapperClassName="w-44"
          />
          <label className="text-sm font-medium text-navy">
            Statement CSV
            <input
              ref={file}
              type="file"
              accept=".csv,text/csv"
              disabled={!okPeriod}
              className="mt-1 block text-sm"
              onChange={(e) => {
                const fl = e.target.files?.[0];
                if (fl) up.mutate(fl);
              }}
            />
          </label>
          {up.isPending && (
            <span role="status" className="text-sm text-muted">
              Reconciling…
            </span>
          )}
        </div>
      </Card>
      {shown && (
        <div className="mb-6">
          <DiffTable r={shown} />
        </div>
      )}
      <DataTable<StatementRow>
        caption="Uploaded statements"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={(r) => open.mutate(r.id)}
        columns={[
          { key: 'per', header: 'Period', cell: (r) => r.period },
          { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.reconStatus} /> },
          { key: 'd', header: 'Differences', cell: (r) => r.diffCount ?? '—', align: 'right' },
          { key: 'at', header: 'Uploaded', cell: (r) => formatDate(r.createdAt, true) },
        ]}
      />
      {q.data && (
        <Pagination
          page={f.page}
          pageSize={20}
          total={q.data.total}
          onPage={(p) => f.set({ page: String(p) })}
        />
      )}
    </>
  );
}
