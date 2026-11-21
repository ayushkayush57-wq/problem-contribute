import { Link, useNavigate } from 'react-router-dom';
import { useCallback } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  DataTable,
  FilterSelect,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { useUrlFilters } from '@/lib/api/hooks';
import { formatDate, formatPaise } from '@/lib/formatting';
import { fetchLeads, qk } from '../api';
import type { PartnerLead } from '../types';
import { PHeader, SlaBadge } from '../ui';

const STATUSES = [
  'PARTNER_SUBMITTED',
  'PARTNER_ACCEPTED',
  'APPLICATION_STARTED',
  'APPLICATION_COMPLETED',
  'APPROVED_BY_PARTNER',
  'REJECTED_BY_PARTNER',
  'DISBURSED',
  'POLICY_ISSUED',
];
const DEFAULTS = { status: '', breached: '', q: '' };

export default function Leads() {
  const nav = useNavigate();
  const f = useUrlFilters(DEFAULTS);
  const params = {
    status: f.values.status || undefined,
    breached: f.values.breached === 'true' ? true : undefined,
    q: f.values.q || undefined,
    page: f.page,
    pageSize: 25,
  };
  const q = useQuery({
    queryKey: qk.leads(params),
    queryFn: () => fetchLeads(params),
    placeholderData: keepPreviousData,
  });
  const onSearch = useCallback((v: string) => f.set({ q: v }), [f]);
  return (
    <>
      <PHeader
        title="Lead inbox"
        description="Only leads routed to you. Names and phone numbers are masked until you accept a lead and the customer's consent covers contact details."
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-56">
          <SearchBox
            value={f.values.q}
            onChange={onSearch}
            placeholder="Lead reference"
            label="Search by lead reference"
          />
        </div>
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={STATUSES}
        />
        <FilterSelect
          label="SLA"
          value={f.values.breached}
          onChange={(v) => f.set({ breached: v })}
          options={[{ value: 'true', label: 'Breached or late' }]}
        />
      </div>
      <DataTable<PartnerLead>
        caption="Leads routed to you"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.ref}
        onRowClick={(r) => nav(`/partner/leads/${r.ref}`)}
        columns={[
          {
            key: 'ref',
            header: 'Reference',
            cell: (r) => (
              <Link
                to={`/partner/leads/${r.ref}`}
                className="font-mono text-xs text-brand underline"
              >
                {r.ref}
              </Link>
            ),
          },
          {
            key: 'cust',
            header: 'Customer',
            cell: (r) => (
              <span>
                {r.name}
                <span className="block text-xs text-muted">
                  {r.phone}
                  {r.city ? ` · ${r.city}` : ''}
                </span>
              </span>
            ),
          },
          { key: 'prod', header: 'Product', cell: (r) => r.product?.name ?? r.category },
          {
            key: 'amt',
            header: 'Requested',
            cell: (r) => formatPaise(r.requestedAmountMinor),
            align: 'right',
          },
          { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'sla',
            header: 'SLA',
            cell: (r) => (
              <span className="flex flex-col gap-1">
                <SlaBadge
                  state={
                    r.sla.firstResponse.state === 'NONE'
                      ? r.sla.decision.state
                      : r.sla.firstResponse.state
                  }
                />
              </span>
            ),
          },
          { key: 'at', header: 'Received', cell: (r) => formatDate(r.submittedAt, true) },
        ]}
      />
      {q.data && (
        <Pagination
          page={f.page}
          pageSize={25}
          total={q.data.total}
          onPage={(p) => f.set({ page: String(p) })}
        />
      )}
    </>
  );
}
