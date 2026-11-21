import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  type Column,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';
import { http } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';

interface Applicant {
  name: string | null;
  email: string | null;
  pan?: string | null;
  phoneLast4?: string;
  withdrawn?: boolean;
}
interface Row {
  id: string;
  at: string;
  vertical: 'LOAN' | 'INSURANCE';
  product: { id: string; name: string; slug: string } | null;
  provider: string | null;
  applicantKind: 'account' | 'form' | 'none';
  applicant: Applicant | null;
  consent: {
    text: string;
    version: number;
    at: string;
    ip: string | null;
    withdrawnAt: string | null;
  } | null;
  publisher: string | null;
  campaign: string | null;
  clickRef: string | null;
  device: string | null;
  ip: string | null;
  outcome: string;
  trackingError: string | null;
  converted: boolean;
}

const clean = (o: object) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined));

export default function ApplyClicks() {
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [vertical, setVertical] = useState('');
  const [outcome, setOutcome] = useState('');
  const [page, setPage] = useState(1);
  const params = { search, vertical, outcome, page, pageSize: 50 };
  const q = useQuery({
    queryKey: ['apply-clicks', params],
    queryFn: async () =>
      (
        await http.get<{ data: Row[]; meta: { total: number; page: number; pageSize: number } }>(
          '/admin/apply-clicks',
          { params: clean(params) },
        )
      ).data,
    placeholderData: (p) => p,
  });

  const exportCsv = async () => {
    try {
      const r = await http.get<Blob>('/admin/apply-clicks/export.csv', {
        params: clean({ search, vertical, outcome }),
        responseType: 'blob',
      });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'apply-clicks.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Could not export');
    }
  };

  const columns: Column<Row>[] = [
    { key: 'at', header: 'When', cell: (r) => new Date(r.at).toLocaleString('en-IN') },
    {
      key: 'type',
      header: 'Type',
      cell: (r) => <Badge tone="neutral">{r.vertical === 'LOAN' ? 'Apply' : 'Quote'}</Badge>,
    },
    {
      key: 'product',
      header: 'Product',
      cell: (r) => (
        <span>
          <span className="font-semibold text-ink">{r.product?.name ?? 'removed'}</span>
          <span className="block text-xs text-muted">{r.provider}</span>
        </span>
      ),
    },
    {
      key: 'who',
      header: 'Applicant',
      cell: (r) =>
        r.applicant ? (
          <span>
            <span className="font-medium text-ink">
              {r.applicant.name ?? (r.applicant.withdrawn ? 'withdrawn' : '—')}
            </span>
            <span className="block text-xs text-muted">{r.applicant.email ?? ''}</span>
            {r.applicant.pan && (
              <span className="block text-xs text-muted">PAN {r.applicant.pan}</span>
            )}
            <Badge tone={r.applicantKind === 'account' ? 'success' : 'warning'} className="mt-1">
              {r.applicantKind === 'account' ? 'signed-in account' : 'typed into the form'}
            </Badge>
          </span>
        ) : (
          <span className="text-muted">no identity</span>
        ),
    },
    {
      key: 'consent',
      header: 'Consent',
      cell: (r) =>
        r.consent ? (
          <span className="text-xs">
            v{r.consent.version}, {new Date(r.consent.at).toLocaleDateString('en-IN')}
            <span className="block text-muted">{r.consent.ip}</span>
            {r.consent.withdrawnAt && <Badge tone="danger">withdrawn</Badge>}
          </span>
        ) : r.applicantKind === 'account' ? (
          <span className="text-xs text-muted">signed-in account</span>
        ) : (
          '—'
        ),
    },
    {
      key: 'src',
      header: 'Sent by',
      cell: (r) =>
        r.publisher ? (
          <span className="text-xs">
            {r.publisher}
            <span className="block text-muted">{r.campaign}</span>
          </span>
        ) : (
          <span className="text-xs text-muted">direct</span>
        ),
    },
    {
      key: 'dev',
      header: 'Device / IP',
      cell: (r) => (
        <span className="text-xs">
          {r.device}
          <span className="block text-muted">{r.ip}</span>
        </span>
      ),
    },
    {
      key: 'out',
      header: 'Outcome',
      cell: (r) => (
        <span className="text-xs">
          <Badge tone={r.outcome === 'REDIRECTED' ? 'success' : 'warning'}>
            {r.outcome.toLowerCase()}
          </Badge>
          {r.converted && (
            <Badge tone="success" className="ml-1">
              converted
            </Badge>
          )}
          {r.trackingError && <span className="block text-danger">{r.trackingError}</span>}
        </span>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Apply clicks"
        description="Every press of Continue to the lender or insurer. Names and emails are masked unless you hold the reveal permission, and viewing them is audited."
        actions={
          can('apply:reveal') ? (
            <Button variant="outline" size="sm" onClick={exportCsv}>
              <Download className="size-4" aria-hidden /> Export CSV
            </Button>
          ) : undefined
        }
      />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Email address or click id"
          label="Search"
        />
        <FilterSelect
          label="Type"
          value={vertical}
          onChange={(v) => {
            setVertical(v);
            setPage(1);
          }}
          all="All"
          options={[
            { value: 'LOAN', label: 'Apply (loans)' },
            { value: 'INSURANCE', label: 'Quote (insurance)' },
          ]}
        />
        <FilterSelect
          label="Outcome"
          value={outcome}
          onChange={(v) => {
            setOutcome(v);
            setPage(1);
          }}
          all="All"
          options={[
            { value: 'REDIRECTED', label: 'Redirected' },
            { value: 'DIRECT', label: 'Continued without saving' },
          ]}
        />
      </div>
      <DataTable
        caption="Apply and quote clicks, newest first"
        columns={columns}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        empty="No apply clicks yet."
      />
      {q.data && (
        <Pagination
          page={page}
          pageSize={q.data.meta.pageSize}
          total={q.data.meta.total}
          onPage={setPage}
        />
      )}
    </div>
  );
}
