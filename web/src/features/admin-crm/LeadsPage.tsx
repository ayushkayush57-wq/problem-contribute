import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ConfirmDialog,
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { usePagedQuery, useUrlFilters } from '@/lib/api/hooks';
import { Can } from '@/lib/auth/guards';
import { formatDate, formatPaise } from '@/lib/formatting';
import { bulkLeads, keys } from './api';
import { LEAD_SYSTEM_ONLY, LEAD_TRUSTED, slaState } from './lib';
import { FilterRow, ShortId, StaffPicker, isUuid } from './shared';
import { LEAD_STATUSES, VERTICALS, type BulkResult, type Lead } from './types';

export function SlaBadge({
  lead,
}: {
  lead: Pick<Lead, 'slaDueAt' | 'slaBreachedAt' | 'firstContactAt'>;
}) {
  const s = slaState(lead);
  if (s === 'none') return <span className="text-muted">—</span>;
  const map = {
    breached: ['danger', 'SLA breached'],
    'at-risk': ['warning', 'SLA at risk'],
    ok: ['neutral', 'Within SLA'],
    met: ['success', 'First contact made'],
  } as const;
  const [tone, label] = map[s];
  return (
    <Badge tone={tone} title={lead.slaDueAt ? `Due ${formatDate(lead.slaDueAt, true)}` : undefined}>
      {label}
    </Badge>
  );
}

const BULK_STATUS = LEAD_STATUSES.filter((s) => !LEAD_SYSTEM_ONLY.has(s) && !LEAD_TRUSTED.has(s));

export default function LeadsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { values, set, page } = useUrlFilters({
    status: '',
    vertical: '',
    assignedUserId: '',
    unassigned: '',
    slaBreached: '',
    q: '',
    sort: '',
    from: '',
    to: '',
  });
  const list = usePagedQuery<Lead>(keys.leads, '/admin/leads', {
    ...values,
    assignedUserId: isUuid(values.assignedUserId) ? values.assignedUserId : undefined,
    page,
    pageSize: 25,
  });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [assignOpen, setAssignOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [userId, setUserId] = useState('');
  const [to, setTo] = useState('');
  const [results, setResults] = useState<BulkResult[] | null>(null);
  const bulk = useMutation({
    mutationFn: bulkLeads,
    onSuccess: (r) => {
      setResults(r);
      setSel(new Set());
      setAssignOpen(false);
      setStatusOpen(false);
      void qc.invalidateQueries({ queryKey: keys.leads });
      const bad = r.filter((x) => !x.ok).length;
      (bad ? toast.warning : toast.success)(`${r.length - bad} updated, ${bad} failed`);
    },
  });
  const ids = [...sel];
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const rows = list.data?.items;
  const allOn = !!rows?.length && rows.every((r) => sel.has(r.id));
  return (
    <>
      <PageHeader
        title="Leads"
        description="Phone numbers are masked. Use Reveal on a lead (audited) to see contact details."
      />
      <FilterRow>
        <div className="min-w-56 flex-1">
          <SearchBox
            value={values.q}
            onChange={(v) => set({ q: v })}
            placeholder="Name, phone or lead_… id"
            label="Search leads"
          />
        </div>
        <FilterSelect
          label="Status"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={LEAD_STATUSES}
        />
        <FilterSelect
          label="Vertical"
          value={values.vertical}
          onChange={(v) => set({ vertical: v })}
          options={VERTICALS}
        />
        <FilterSelect
          label="Assignment"
          value={values.unassigned}
          onChange={(v) => set({ unassigned: v })}
          options={[{ value: 'true', label: 'Unassigned only' }]}
        />
        <FilterSelect
          label="SLA"
          value={values.slaBreached}
          onChange={(v) => set({ slaBreached: v })}
          options={[{ value: 'true', label: 'Breached only' }]}
        />
        <FilterSelect
          label="Sort"
          value={values.sort}
          onChange={(v) => set({ sort: v })}
          all="Newest"
          options={[
            { value: 'oldest', label: 'Oldest' },
            { value: 'followup', label: 'Next follow-up' },
            { value: 'priority', label: 'Priority' },
          ]}
        />
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          Assignee id
          <input
            value={values.assignedUserId}
            onChange={(e) => set({ assignedUserId: e.target.value.trim() })}
            placeholder="staff UUID"
            className="h-11 w-44 rounded-xl border border-line bg-surface px-3 font-mono text-xs"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          From
          <input
            type="date"
            value={values.from}
            onChange={(e) => set({ from: e.target.value })}
            className="h-11 rounded-xl border border-line bg-surface px-3 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-muted">
          To
          <input
            type="date"
            value={values.to}
            onChange={(e) => set({ to: e.target.value })}
            className="h-11 rounded-xl border border-line bg-surface px-3 text-sm"
          />
        </label>
      </FilterRow>
      <Can perm="leads:work">
        {sel.size > 0 && (
          <div
            role="region"
            aria-label="Bulk actions"
            className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-blue p-3 text-sm"
          >
            <strong>{sel.size} selected</strong>
            <Can perm={['leads:work', 'leads:assign']}>
              <Button size="sm" variant="outline" onClick={() => setAssignOpen(true)}>
                Assign…
              </Button>
            </Can>
            <Button size="sm" variant="outline" onClick={() => setStatusOpen(true)}>
              Change status…
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>
              Clear
            </Button>
          </div>
        )}
      </Can>
      {results && results.some((r) => !r.ok) && (
        <div
          role="alert"
          className="mb-3 rounded-xl border border-line bg-[color-mix(in_srgb,var(--danger)_9%,var(--surface))] p-3 text-sm"
        >
          <p className="font-semibold text-danger">Some leads were not updated</p>
          <ul className="mt-1 list-disc pl-5">
            {results
              .filter((r) => !r.ok)
              .map((r) => (
                <li key={r.leadId}>
                  <ShortId id={r.leadId} /> {r.error}
                </li>
              ))}
          </ul>
          <Button size="sm" variant="ghost" onClick={() => setResults(null)}>
            Dismiss
          </Button>
        </div>
      )}
      <DataTable
        caption="Leads"
        loading={list.isLoading}
        error={list.error}
        onRetry={() => void list.refetch()}
        rows={rows}
        rowKey={(l) => l.id}
        onRowClick={(l) => nav(`/admin/leads/${l.id}`)}
        columns={[
          {
            key: 'sel',
            header: '',
            className: 'w-10',
            cell: (l) => (
              <span onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  aria-label={`Select ${l.name}`}
                  checked={sel.has(l.id)}
                  onChange={() => toggle(l.id)}
                  className="size-4"
                />
              </span>
            ),
          },
          {
            key: 'name',
            header: 'Lead',
            cell: (l) => (
              <Link
                to={`/admin/leads/${l.id}`}
                className="font-semibold text-brand-deep hover:underline"
                onClick={(e) => e.stopPropagation()}
              >
                {l.name}
                <span className="block font-mono text-xs font-normal text-muted">{l.publicId}</span>
              </Link>
            ),
          },
          {
            key: 'phone',
            header: 'Phone',
            cell: (l) => <span className="font-mono text-xs">{l.phone}</span>,
          },
          { key: 'status', header: 'Status', cell: (l) => <StatusBadge status={l.status} /> },
          {
            key: 'cat',
            header: 'Product',
            cell: (l) => (
              <span>
                {l.product?.name ?? l.category}
                <span className="block text-xs text-muted">
                  {l.vertical} · {l.source}
                </span>
              </span>
            ),
          },
          { key: 'amt', header: 'Amount', cell: (l) => formatPaise(l.requestedAmountMinor) },
          { key: 'sla', header: 'SLA', cell: (l) => <SlaBadge lead={l} /> },
          {
            key: 'asg',
            header: 'Assignee',
            cell: (l) =>
              l.assignedUserId ? (
                <ShortId id={l.assignedUserId} />
              ) : (
                <Badge tone="warning">Unassigned</Badge>
              ),
          },
          { key: 'fu', header: 'Next follow-up', cell: (l) => formatDate(l.nextFollowUpAt, true) },
          { key: 'created', header: 'Created', cell: (l) => formatDate(l.createdAt, true) },
        ]}
        empty={undefined}
      />
      {rows?.length ? (
        <label className="mt-2 flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={allOn}
            onChange={() => setSel(allOn ? new Set() : new Set(rows.map((r) => r.id)))}
            className="size-4"
          />
          Select all on this page
        </label>
      ) : null}
      {list.data && (
        <Pagination
          page={list.data.page}
          pageSize={list.data.pageSize}
          total={list.data.total}
          onPage={(p) => set({ page: String(p) })}
        />
      )}

      <Modal
        open={assignOpen}
        onOpenChange={setAssignOpen}
        title={`Assign ${ids.length} lead(s)`}
        description="Target must be active staff with leads:work. Closed leads cannot be assigned."
      >
        <div className="space-y-4">
          <StaffPicker value={userId} onChange={setUserId} label="Assign to" />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAssignOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={bulk.isPending}
              disabled={!isUuid(userId)}
              onClick={() => bulk.mutate({ action: 'assign', leadIds: ids, userId })}
            >
              Assign
            </Button>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={statusOpen}
        onOpenChange={setStatusOpen}
        title={`Change status of ${ids.length} lead(s)`}
        confirmLabel="Apply"
        loading={bulk.isPending}
        body={
          <label className="block text-sm font-medium">
            New status
            <select
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3"
            >
              <option value="">Select…</option>
              {BULK_STATUS.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs font-normal text-muted">
              Bulk changes cannot carry evidence, so partner-reported statuses are not offered. Each
              lead is checked against its workflow; failures are listed afterwards.
            </span>
          </label>
        }
        reason={{ label: 'Reason (required for Lost, Invalid, Duplicate)', max: 300 }}
        onConfirm={(reason) => {
          if (!to) {
            toast.error('Choose a status');
            return;
          }
          bulk.mutate({ action: 'status', leadIds: ids, to, reason: reason || undefined });
        }}
      />
    </>
  );
}
