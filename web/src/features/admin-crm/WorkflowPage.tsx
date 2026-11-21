import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ConfirmDialog, PageHeader } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { useUrlFilters } from '@/lib/api/hooks';
import { Can } from '@/lib/auth/guards';
import { titleCase } from '@/lib/formatting';
import { getWorkflow, keys, putWorkflow } from './api';
import { QueryBoundary } from './shared';
import type { Transition } from './lib';
import { LEAD_STATUSES, VERTICALS, type Vertical } from './types';

const k = (f: string, t: string) => `${f}>${t}`;

function Editor({ vertical, data }: { vertical: Vertical; data: Transition[] }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Set<string> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const base = useMemo(() => new Set(data.map((t) => k(t.from, t.to))), [data]);
  const cur = draft ?? base;
  const dirty =
    draft !== null && (draft.size !== base.size || [...draft].some((x) => !base.has(x)));
  const save = useMutation({
    mutationFn: () =>
      putWorkflow(
        vertical,
        [...cur].map((x) => {
          const [from, to] = x.split('>');
          return { from: from!, to: to! };
        }),
      ),
    onSuccess: () => {
      toast.success('Workflow saved');
      setConfirm(false);
      setDraft(null);
      void qc.invalidateQueries({ queryKey: keys.workflow(vertical) });
    },
  });
  const toggle = (f: string, t: string) =>
    setDraft((d) => {
      const n = new Set(d ?? base);
      const key = k(f, t);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  return (
    <div className="space-y-3">
      {LEAD_STATUSES.map((from) => (
        <fieldset key={from} className="rounded-xl border border-line p-3">
          <legend className="px-1 text-sm font-semibold">{titleCase(from)} can move to</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {LEAD_STATUSES.filter((t) => t !== from).map((to) => (
              <label key={to} className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={cur.has(k(from, to))}
                  onChange={() => toggle(from, to)}
                />
                {titleCase(to)}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <Can perm="leads:configure">
        <div className="sticky bottom-0 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3 shadow-pop">
          <p className="text-sm">
            {cur.size === 0 ? (
              <strong className="text-danger">
                No moves allowed: all lead status changes will be blocked.
              </strong>
            ) : (
              `${cur.size} allowed moves`
            )}
            {dirty && ' · unsaved changes'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" disabled={!dirty} onClick={() => setDraft(null)}>
              Discard
            </Button>
            <Button disabled={!dirty || cur.size > 400} onClick={() => setConfirm(true)}>
              Save workflow
            </Button>
          </div>
        </div>
      </Can>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        danger
        title={`Replace the ${vertical} workflow?`}
        confirmLabel="Replace"
        loading={save.isPending}
        onConfirm={() => save.mutate()}
        body={
          <p>
            This immediately changes which status moves every staff member can make for {vertical}{' '}
            leads. The change is audited.
            {cur.size === 0 ? ' The table is empty, so no moves will be allowed.' : ''}
          </p>
        }
      />
    </div>
  );
}

export default function WorkflowPage() {
  const { values, set } = useUrlFilters({ vertical: 'LOAN' });
  const vertical = (VERTICALS as string[]).includes(values.vertical)
    ? (values.vertical as Vertical)
    : 'LOAN';
  const q = useQuery({ queryKey: keys.workflow(vertical), queryFn: () => getWorkflow(vertical) });
  return (
    <>
      <PageHeader
        title="Lead workflow"
        description="The legal status moves per vertical. Staff can never select a move that is not ticked here. Saving replaces the whole table and needs your authenticator code."
      />
      <div role="tablist" aria-label="Vertical" className="mb-4 flex gap-2">
        {VERTICALS.map((v) => (
          <Button
            key={v}
            role="tab"
            aria-selected={v === vertical}
            size="sm"
            variant={v === vertical ? 'primary' : 'outline'}
            onClick={() => set({ vertical: v })}
          >
            {titleCase(v)}
          </Button>
        ))}
      </div>
      <QueryBoundary q={q} rows={8}>
        {(d) => <Editor key={`${vertical}-${q.dataUpdatedAt}`} vertical={vertical} data={d} />}
      </QueryBoundary>
    </>
  );
}
