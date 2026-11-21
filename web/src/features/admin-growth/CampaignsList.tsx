import { Link, useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  PageHeader,
  DataTable,
  Pagination,
  FilterSelect,
  StatusBadge,
} from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { formatDate, formatPaise } from '@/lib/formatting';
import { K } from './api';
import { FilterBar } from './ui';
import { CAMPAIGN_STATUSES, type Campaign } from './types';

export default function CampaignsList() {
  const nav = useNavigate();
  const f = useUrlFilters({ status: '' });
  const q = usePagedQuery<Campaign>(K.campaigns, '/admin/campaigns', {
    status: f.values.status,
    page: f.page,
    pageSize: 25,
  });
  return (
    <>
      <PageHeader
        title="Campaigns"
        description="Campaign list supports a status filter only; the API has no name or date search."
        actions={
          <Can perm="campaigns:create">
            <Button asChild>
              <Link to="/admin/campaigns/new">
                <Plus className="size-4" />
                New campaign
              </Link>
            </Button>
          </Can>
        }
      />
      <FilterBar>
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={CAMPAIGN_STATUSES}
        />
      </FilterBar>
      <DataTable<Campaign>
        caption="Campaigns"
        rows={q.data?.items}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={(r) => nav(`/admin/campaigns/${r.id}`)}
        columns={[
          {
            key: 'n',
            header: 'Campaign',
            cell: (r) => (
              <div>
                <p className="font-medium">{r.name}</p>
                <code className="text-xs text-muted">{r.code}</code>
              </div>
            ),
          },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'w',
            header: 'Window',
            cell: (r) => `${formatDate(r.startsAt)} – ${formatDate(r.endsAt)}`,
          },
          {
            key: 'b',
            header: 'Budget used',
            align: 'right',
            cell: (r) =>
              r.budgetMinor
                ? `${formatPaise(r.committedMinor)} / ${formatPaise(r.budgetMinor)}`
                : `${formatPaise(r.committedMinor)} (no cap)`,
          },
          {
            key: 'c',
            header: 'Conversions',
            align: 'right',
            cell: (r) =>
              r.maxConversions ? `${r.conversionsUsed} / ${r.maxConversions}` : r.conversionsUsed,
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={(p) => f.set({ page: String(p) })}
        />
      )}
    </>
  );
}
