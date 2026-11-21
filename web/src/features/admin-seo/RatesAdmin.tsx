import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { DataTable, PageHeader } from '@/components/admin/kit';
import { Card, SelectField } from '@/components/ui/primitives';
import { Note } from '@/features/admin-catalog/ui';
import { dk, getCategoryRates, type RateRow } from '@/features/discovery/api';
import { RateChart } from '@/features/discovery/pages/Rates';
import { rateRange } from '@/features/discovery/parts';
import { categoriesOf, useCategories } from '@/features/public/categories';
import { formatDate } from '@/lib/formatting';

/** Staff view of exactly what the public rate tracker shows, per loan category. Read-only: rates are edited in the catalogue. */
export default function RatesAdmin() {
  const { categories } = useCategories();
  const loans = categoriesOf(categories, 'LOAN');
  const [chosen, setChosen] = useState('');
  const key = chosen || loans[0]?.key || '';
  const q = useQuery({
    queryKey: dk.rates(key),
    queryFn: () => getCategoryRates(key),
    enabled: !!key,
    retry: false,
  });
  return (
    <>
      <PageHeader
        title="Rate tracker"
        description="Advertised rate ranges per lender as visitors see them at /rates, with the recorded history. A background job records a snapshot of every published product's range about once a day (and whenever a range changes); price alerts fire from those snapshots."
      />
      <div className="mb-4 max-w-xs">
        <SelectField
          label="Category"
          value={key}
          onChange={(e) => setChosen(e.target.value)}
          options={loans.map((c) => ({ value: c.key, label: c.label }))}
        />
      </div>
      {key && (
        <p className="mb-3 text-sm">
          <Link className="text-brand underline" to={`/rates/${key}`} target="_blank">
            Open the public page
          </Link>
        </p>
      )}
      <DataTable<RateRow>
        caption="Advertised ranges by lender"
        rows={q.data?.lenders}
        loading={q.isPending && !!key}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.lender.name}
        columns={[
          {
            key: 'l',
            header: 'Lender',
            cell: (r) => <span className="font-semibold text-ink">{r.lender.name}</span>,
          },
          {
            key: 'r',
            header: 'Advertised range',
            cell: (r) => rateRange(r.minRateBps, r.maxRateBps),
          },
          { key: 'p', header: 'Products', cell: (r) => r.productCount },
          { key: 'u', header: 'Updated on', cell: (r) => formatDate(r.updatedOn) },
          { key: 'd', header: 'Data source', cell: (r) => r.dataSources.join('; ') || '—' },
        ]}
      />
      {q.data && (
        <Card className="mt-6 p-5">
          <h2 className="mb-3 text-lg font-bold">History (180 days)</h2>
          <RateChart series={q.data.history} name={q.data.category.name} />
        </Card>
      )}
      <Note>
        If a lender’s “updated on” date is old, ask the partner manager to refresh the product data.
        Products older than the configured maximum data age cannot be published.
      </Note>
    </>
  );
}
