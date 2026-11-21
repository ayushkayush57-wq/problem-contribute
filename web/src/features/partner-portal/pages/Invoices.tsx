import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DataTable, Pagination, StatusBadge } from '@/components/admin/kit';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate, formatPaise } from '@/lib/formatting';
import { disputeInvoice, fetchInvoice, fetchInvoices, fetchMe, openPrintView, qk } from '../api';
import type { Invoice } from '../types';
import { PHeader, QView } from '../ui';

export function InvoiceLines({ id, printPath }: { id: string; printPath: string }) {
  const q = useQuery({ queryKey: qk.invoice(id), queryFn: () => fetchInvoice(id) });
  return (
    <QView q={q} rows={2}>
      {q.data && (
        <div className="space-y-3 text-sm">
          <p>
            {q.data.legalName} · period {q.data.period} · <StatusBadge status={q.data.status} />
          </p>
          <div className="max-h-72 overflow-auto rounded-xl border border-line">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Invoice lines</caption>
              <thead className="sticky top-0 bg-surface-blue text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2">
                    Lead
                  </th>
                  <th scope="col">Event</th>
                  <th scope="col">Date</th>
                  <th scope="col" className="text-right">
                    Basis
                  </th>
                  <th scope="col" className="px-3 text-right">
                    Fee
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {q.data.lines.map((l) => (
                  <tr key={l.leadRef}>
                    <td className="px-3 py-1.5 font-mono">{l.leadRef}</td>
                    <td>{l.event}</td>
                    <td>{formatDate(l.date)}</td>
                    <td className="text-right">{l.basisMinor ? formatPaise(l.basisMinor) : '—'}</td>
                    <td className="px-3 text-right">{formatPaise(l.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="ml-auto w-60 space-y-1">
            <div className="flex justify-between">
              <dt>Subtotal</dt>
              <dd>{formatPaise(q.data.amountMinor)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>GST</dt>
              <dd>{formatPaise(q.data.gstMinor)}</dd>
            </div>
            <div className="flex justify-between font-bold">
              <dt>Total</dt>
              <dd>{formatPaise(q.data.totalMinor)}</dd>
            </div>
          </dl>
          <Button variant="outline" onClick={() => void openPrintView(printPath)}>
            <Printer className="size-4" aria-hidden />
            Print view
          </Button>
        </div>
      )}
    </QView>
  );
}

export default function Invoices() {
  const qc = useQueryClient();
  const f = useUrlFilters({});
  const params = { page: f.page, pageSize: 20 };
  const q = useQuery({ queryKey: qk.invoices(params), queryFn: () => fetchInvoices(params) });
  const me = useQuery({ queryKey: qk.me, queryFn: fetchMe });
  const [sel, setSel] = useState<Invoice | null>(null);
  const [dispute, setDispute] = useState<Invoice | null>(null);
  const d = useMutation({
    mutationFn: (id: string) => disputeInvoice(id),
    onSuccess: () => {
      toast.success('Invoice marked as disputed');
      setDispute(null);
      setSel(null);
      void qc.invalidateQueries({ queryKey: ['partner', 'invoices'] });
    },
  });
  const canDispute = me.data?.role === 'OWNER' || me.data?.role === 'ADMIN';
  return (
    <>
      <PHeader
        title="Invoices"
        description="Monthly invoices issued by Fincaploan for leads and outcomes, with GST. Drafts are not shown until they are issued."
      />
      <DataTable<Invoice>
        caption="Invoices"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={setSel}
        columns={[
          {
            key: 'p',
            header: 'Invoice',
            cell: (r) => <span className="font-mono text-xs">{r.publicId}</span>,
          },
          { key: 'per', header: 'Period', cell: (r) => r.period },
          { key: 'l', header: 'Lines', cell: (r) => r.lineCount, align: 'right' },
          { key: 'a', header: 'Amount', cell: (r) => formatPaise(r.amountMinor), align: 'right' },
          { key: 'g', header: 'GST', cell: (r) => formatPaise(r.gstMinor), align: 'right' },
          { key: 't', header: 'Total', cell: (r) => formatPaise(r.totalMinor), align: 'right' },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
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
      <Modal
        open={!!sel}
        onOpenChange={(o) => !o && setSel(null)}
        title={sel ? `Invoice ${sel.publicId}` : 'Invoice'}
        side
      >
        {sel && (
          <>
            <InvoiceLines id={sel.publicId} printPath={`/partner/invoices/${sel.publicId}/print`} />
            {canDispute && sel.status === 'ISSUED' && (
              <Button className="mt-4" variant="danger" onClick={() => setDispute(sel)}>
                Dispute this invoice
              </Button>
            )}
          </>
        )}
      </Modal>
      <ConfirmDialog
        open={!!dispute}
        onOpenChange={(o) => !o && setDispute(null)}
        title="Dispute invoice?"
        danger
        confirmLabel="Dispute"
        loading={d.isPending}
        body="Fincaploan finance will be notified. Upload a statement on the Statements page to show the differences."
        onConfirm={() => dispute && d.mutate(dispute.publicId)}
      />
    </>
  );
}
