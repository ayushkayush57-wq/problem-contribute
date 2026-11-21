import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { DataTable, PageHeader, StatusBadge } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import {
  createExperiment,
  fetchExperiments,
  fetchResults,
  qk,
  setExperimentStatus,
  type Experiment,
} from './api';

const NEXT: Record<Experiment['status'], { to: string; label: string }[]> = {
  DRAFT: [{ to: 'RUNNING', label: 'Start' }],
  RUNNING: [
    { to: 'PAUSED', label: 'Pause' },
    { to: 'COMPLETED', label: 'Complete' },
  ],
  PAUSED: [
    { to: 'RUNNING', label: 'Resume' },
    { to: 'COMPLETED', label: 'Complete' },
  ],
  COMPLETED: [],
};

function Results({ k }: { k: string }) {
  const q = useQuery({
    queryKey: qk.results(k, 'application_submit'),
    queryFn: () => fetchResults(k, 'application_submit'),
  });
  if (q.isPending)
    return (
      <p role="status" className="text-sm text-muted">
        Loading…
      </p>
    );
  if (q.isError || !q.data)
    return (
      <p role="alert" className="text-sm text-danger">
        Could not load results.
      </p>
    );
  const r = q.data;
  return (
    <div className="space-y-4">
      {r.sampleRatioMismatch && (
        <p
          role="alert"
          className="rounded-xl bg-[color-mix(in_srgb,var(--danger)_9%,var(--surface))] p-3 text-sm font-semibold text-danger dark:bg-[color-mix(in_srgb,var(--danger)_14%,var(--surface))]"
        >
          Sample ratio mismatch (chi-square {r.chiSquare}). Do not trust these results until the
          cause is fixed.
        </p>
      )}
      <table className="w-full text-left text-sm">
        <caption className="mb-1 text-left font-semibold">Goal: {r.goal}</caption>
        <thead className="bg-surface-alt text-xs uppercase tracking-wide text-muted">
          <tr>
            <th scope="col">Variant</th>
            <th scope="col" className="text-right">
              Weight
            </th>
            <th scope="col" className="text-right">
              Assigned
            </th>
            <th scope="col" className="text-right">
              Expected
            </th>
            <th scope="col" className="text-right">
              Exposed
            </th>
            <th scope="col" className="text-right">
              Converted
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {r.variants.map((v) => (
            <tr key={v.variant}>
              <td className="py-2">{v.variant}</td>
              <td className="text-right">{v.weightBps / 100}%</td>
              <td className="text-right">{v.assigned}</td>
              <td className="text-right">{v.expected}</td>
              <td className="text-right">{v.exposed}</td>
              <td className="text-right">
                {v.converted}
                {v.conversionPct !== null && ` (${v.conversionPct}%)`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
        {r.guardrails.map((g) => (
          <li key={g}>{g}</li>
        ))}
      </ul>
    </div>
  );
}

export default function Experiments() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: qk.experiments, queryFn: fetchExperiments });
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [split, setSplit] = useState('50');
  const [sel, setSel] = useState<Experiment | null>(null);
  const pct = Number(split);
  const valid =
    /^[a-z][a-z0-9_-]{2,39}$/.test(key) && Number.isInteger(pct) && pct >= 1 && pct <= 99;
  const create = useMutation({
    mutationFn: () =>
      createExperiment({
        key,
        ...(name.trim() ? { name: name.trim() } : {}),
        variants: [
          { key: 'control', weightBps: (100 - pct) * 100 },
          { key: 'variant_b', weightBps: pct * 100 },
        ],
      }),
    onSuccess: () => {
      toast.success('Experiment created as draft');
      setOpen(false);
      setKey('');
      setName('');
      void qc.invalidateQueries({ queryKey: qk.experiments });
    },
  });
  const status = useMutation({
    mutationFn: (x: { key: string; to: string }) => setExperimentStatus(x.key, x.to),
    onSuccess: () => {
      toast.success('Status updated');
      void qc.invalidateQueries({ queryKey: qk.experiments });
    },
  });
  return (
    <>
      <PageHeader
        title="Experiments"
        description="A/B tests with stable assignment per anonymous visitor. Only visitors who accepted analytics cookies are assigned or measured."
        actions={
          <Can perm="experiments:manage">
            <Button onClick={() => setOpen(true)}>New experiment</Button>
          </Can>
        }
      />
      <DataTable<Experiment>
        caption="Experiments"
        rows={q.data}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={setSel}
        columns={[
          {
            key: 'k',
            header: 'Key',
            cell: (r) => (
              <span>
                <span className="font-mono text-xs">{r.key}</span>
                {r.name && <span className="block text-xs text-muted">{r.name}</span>}
              </span>
            ),
          },
          {
            key: 'v',
            header: 'Variants',
            cell: (r) => r.variants.map((v) => `${v.key} ${v.weightBps / 100}%`).join(' / '),
          },
          { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'a',
            header: '',
            cell: (r) => (
              <Can perm="experiments:manage">
                <span className="flex gap-2">
                  {NEXT[r.status].map((n) => (
                    <Button
                      key={n.to}
                      size="sm"
                      variant="outline"
                      disabled={status.isPending}
                      onClick={(e) => {
                        e.stopPropagation();
                        status.mutate({ key: r.key, to: n.to });
                      }}
                    >
                      {n.label}
                    </Button>
                  ))}
                </span>
              </Can>
            ),
          },
        ]}
      />
      <Card className="mt-6 p-5 text-sm">
        <h2 className="font-display text-base font-bold text-ink">Guardrails</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
          <li>Never test pricing, eligibility decisions or consent wording.</li>
          <li>Variants are frozen once an experiment starts; at most 10 run at once.</li>
          <li>Check the sample-ratio result before reading conversion numbers.</li>
        </ul>
      </Card>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="New experiment"
        description="Two variants, control and variant_b. Create it as a draft, then start it."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !create.isPending) create.mutate();
          }}
        >
          <TextField
            label="Key"
            required
            value={key}
            hint="Lowercase letters, digits, - and _ (3 to 40)"
            error={key && !/^[a-z][a-z0-9_-]{2,39}$/.test(key) ? 'Invalid key' : undefined}
            onChange={(e) => setKey(e.target.value)}
          />
          <TextField
            label="Name"
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
          <TextField
            label="Traffic to variant_b (%)"
            inputMode="numeric"
            value={split}
            error={valid || !split ? undefined : '1 to 99'}
            onChange={(e) => setSplit(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending} disabled={!valid}>
              Create
            </Button>
          </div>
        </form>
      </Modal>
      <Modal
        open={!!sel}
        onOpenChange={(o) => !o && setSel(null)}
        title={sel ? `Results: ${sel.key}` : 'Results'}
        side
      >
        {sel && <Results k={sel.key} />}
      </Modal>
    </>
  );
}
