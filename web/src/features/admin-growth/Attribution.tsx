import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Card, SelectField, TextField } from '@/components/ui/primitives';
import { ErrorState, PageSpinner } from '@/components/feedback/feedback';
import { DetailGrid, Field, PageHeader, StatusBadge } from '@/components/admin/kit';
import { ApiError } from '@/lib/api/client';
import { formatDate, titleCase } from '@/lib/formatting';
import { getAttribution, getAttributionReport, useNameLookups } from './api';
import { Money, Notice } from './ui';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function Attribution() {
  return (
    <>
      <PageHeader
        title="Attribution"
        description="Look up how a lead was attributed, and run the attribution summary report."
      />
      <div className="space-y-8">
        <Lookup />
        <Report />
      </div>
    </>
  );
}

function Lookup() {
  const names = useNameLookups();
  const [input, setInput] = useState('');
  const [leadId, setLeadId] = useState('');
  const ok = UUID.test(input.trim());
  const q = useQuery({
    queryKey: ['growth', 'attribution', leadId],
    queryFn: () => getAttribution(leadId),
    enabled: !!leadId,
    retry: false,
  });
  return (
    <section aria-labelledby="lk" className="space-y-4">
      <h2 id="lk" className="text-lg font-bold">
        Lead attribution lookup
      </h2>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) setLeadId(input.trim());
        }}
      >
        <TextField
          wrapperClassName="min-w-72 flex-1"
          label="Lead UUID"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          error={input && !ok ? 'Enter the lead’s full UUID (not the public id)' : undefined}
        />
        <Button type="submit" disabled={!ok}>
          Look up
        </Button>
      </form>
      {leadId &&
        (q.isLoading ? (
          <PageSpinner />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          q.data && (
            <div className="space-y-4">
              {q.data.attribution ? (
                <Card className="p-5">
                  <DetailGrid>
                    <Field label="Publisher">
                      {names.publisher(q.data.attribution.publisherId)}
                    </Field>
                    <Field label="Campaign">{names.campaign(q.data.attribution.campaignId)}</Field>
                    <Field label="Method">{titleCase(q.data.attribution.method)}</Field>
                    <Field label="Model">{titleCase(q.data.attribution.model)}</Field>
                    <Field label="Click id">{q.data.attribution.clickId}</Field>
                    <Field label="Attributed">
                      {formatDate(q.data.attribution.attributedAt, true)}
                    </Field>
                    <Field label="Fraud flag">
                      {q.data.attribution.fraudFlag
                        ? titleCase(q.data.attribution.fraudFlag)
                        : 'None'}
                    </Field>
                  </DetailGrid>
                  {q.data.attribution.fraudFlag && (
                    <div className="mt-3">
                      <Notice tone="warning">
                        Conversions for this lead were created as REJECTED because of the fraud
                        flag.
                      </Notice>
                    </div>
                  )}
                  <details className="mt-3 text-sm">
                    <summary className="cursor-pointer font-medium">Evidence</summary>
                    <pre className="mt-2 overflow-x-auto rounded-xl bg-surface-blue p-3 text-xs">
                      {JSON.stringify(q.data.attribution.evidence, null, 2)}
                    </pre>
                  </details>
                </Card>
              ) : (
                <Notice>
                  This lead has no attribution record (organic or not yet attributed; attribution
                  can take up to 10 minutes after lead creation).
                </Notice>
              )}
              <Card className="overflow-x-auto p-5">
                <h3 className="mb-2 font-bold">Conversion events</h3>
                {q.data.conversions.length === 0 ? (
                  <p className="text-sm text-muted">None.</p>
                ) : (
                  <table className="w-full min-w-[520px] text-left text-sm">
                    <thead className="bg-surface-alt text-xs uppercase tracking-wide text-muted">
                      <tr>
                        <th className="py-1">Type</th>
                        <th>Status</th>
                        <th>Reason</th>
                        <th>Source</th>
                        <th className="text-right">Amount</th>
                        <th>Occurred</th>
                      </tr>
                    </thead>
                    <tbody>
                      {q.data.conversions.map((c) => (
                        <tr key={c.id} className="border-t border-line">
                          <td className="py-2">
                            {titleCase(c.type)}
                            {c.isQualifying ? ' (qualifying)' : ''}
                          </td>
                          <td>
                            <StatusBadge status={c.status} />
                          </td>
                          <td>{c.reason ? titleCase(c.reason) : '—'}</td>
                          <td>{titleCase(c.source)}</td>
                          <td className="text-right">
                            <Money v={c.amountMinor} />
                          </td>
                          <td>{formatDate(c.occurredAt, true)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>
            </div>
          )
        ))}
    </section>
  );
}

function Report() {
  const names = useNameLookups();
  const [v, setV] = useState({ from: '', to: '', campaignId: '', publisherId: '' });
  const [params, setParams] = useState<Record<string, string> | null>(null);
  const q = useQuery({
    queryKey: ['growth', 'attribution-report', params],
    enabled: !!params,
    retry: false,
    queryFn: () => getAttributionReport(params ?? {}),
  });
  const run = () => {
    const p: Record<string, string> = {};
    if (v.from) p.from = new Date(v.from).toISOString();
    if (v.to) p.to = new Date(v.to).toISOString();
    if (v.campaignId) p.campaignId = v.campaignId;
    if (v.publisherId) p.publisherId = v.publisherId;
    setParams(p);
  };
  const failed500 = q.error instanceof ApiError && q.error.status >= 500;
  return (
    <section aria-labelledby="rp" className="space-y-4">
      <h2 id="rp" className="text-lg font-bold">
        Attribution summary report
      </h2>
      <Notice>
        Leave dates empty to use the default range (last 30 days). Dates are sent as ISO timestamps.
      </Notice>
      <form
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <TextField
          label="From"
          type="date"
          value={v.from}
          onChange={(e) => setV({ ...v, from: e.target.value })}
        />
        <TextField
          label="To"
          type="date"
          value={v.to}
          onChange={(e) => setV({ ...v, to: e.target.value })}
        />
        <SelectField
          label="Campaign"
          placeholder="All"
          value={v.campaignId}
          onChange={(e) => setV({ ...v, campaignId: e.target.value })}
          options={names.campaigns.map((c) => ({ value: c.id, label: c.name }))}
        />
        <SelectField
          label="Publisher"
          placeholder="All"
          value={v.publisherId}
          onChange={(e) => setV({ ...v, publisherId: e.target.value })}
          options={names.publishers.map((p) => ({ value: p.id, label: p.displayName }))}
        />
        <div className="flex gap-2">
          <Button type="submit" loading={q.isFetching}>
            Run report
          </Button>
          {(v.from || v.to) && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setV({ ...v, from: '', to: '' });
              }}
            >
              Clear dates
            </Button>
          )}
        </div>
      </form>
      {q.isFetching ? (
        <PageSpinner />
      ) : failed500 ? (
        <Notice tone="danger" title="The report failed on the server">
          Try again shortly, or clear the filters.
          {q.error instanceof ApiError && q.error.correlationId
            ? ` Reference: ${q.error.correlationId}`
            : ''}
        </Notice>
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        q.data && (
          <Card className="p-5">
            <pre className="overflow-x-auto text-xs">{JSON.stringify(q.data, null, 2)}</pre>
            <p className="mt-2 text-xs text-muted">
              Raw report response: its shape is not documented beyond “same as the portal summary”,
              so it is shown unformatted.
            </p>
          </Card>
        )
      )}
    </section>
  );
}
