import { useState } from 'react';
import { X } from 'lucide-react';
import { Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { comparisonRows } from '../lib';
import type { Quote } from '../types';

export const MAX_COMPARE = 4;

interface Props {
  quotes: Quote[];
  addOns: Map<string, ReadonlySet<string>>;
  onRemove: (id: string) => void;
  onClear: () => void;
}

/** Sticky tray + side-by-side canonical comparison. Unsupplied values read "Not supplied"; differing rows are labelled. */
export function CompareTray({ quotes, addOns, onRemove, onClear }: Props) {
  const [open, setOpen] = useState(false);
  if (quotes.length === 0) return null;
  const rows = comparisonRows(quotes, addOns);
  const anySim = quotes.some((q) => q.simulated);
  return (
    <>
      <div
        role="region"
        aria-label="Compare plans"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/90 p-3 shadow-pop backdrop-blur-xl"
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2">
          <p className="mr-2 text-sm font-semibold text-navy">
            Compare ({quotes.length} of {MAX_COMPARE})
          </p>
          <ul className="flex min-w-0 flex-1 flex-wrap gap-2">
            {quotes.map((q) => (
              <li
                key={q.id}
                className="flex max-w-full items-center gap-1 rounded-full border border-line bg-surface-blue py-1 pl-3 pr-1 text-xs"
              >
                <span className="truncate">
                  {q.insurer.name}: {q.planName}
                </span>
                <button
                  type="button"
                  className="grid size-7 place-items-center rounded-full hover:bg-surface"
                  aria-label={`Remove ${q.planName} from comparison`}
                  onClick={() => onRemove(q.id)}
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <Button variant="ghost" size="sm" onClick={onClear}>
            Clear
          </Button>
          <Button
            size="sm"
            className="glow-btn rounded-full"
            disabled={quotes.length < 2}
            onClick={() => setOpen(true)}
          >
            {quotes.length < 2 ? 'Add one more to compare' : 'Compare now'}
          </Button>
        </div>
      </div>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Compare plans"
        description="Values are shown exactly as the insurer or catalogue supplied them. Where nothing was supplied we say so rather than guess."
        className="max-h-[90vh] max-w-5xl overflow-y-auto"
      >
        {anySim && (
          <p className="mb-3">
            <Badge tone="warning">Simulated quote</Badge>{' '}
            <span className="text-xs text-muted">
              Premiums here are development simulations, not verified rates.
            </span>
          </p>
        )}
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
            <caption className="sr-only">Side-by-side comparison of selected plans</caption>
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 bg-surface p-2 text-xs text-muted">
                  Feature
                </th>
                {quotes.map((q) => (
                  <th key={q.id} scope="col" className="min-w-36 p-2 align-top">
                    <span className="block text-xs font-normal text-muted">{q.insurer.name}</span>
                    {q.planName}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={r.differs ? 'bg-surface-blue' : ''}>
                  <th scope="row" className="sticky left-0 bg-inherit p-2 font-medium text-navy">
                    {r.label}
                    {r.differs && (
                      <span className="ml-1 text-xs font-normal text-brand-deep">(differs)</span>
                    )}
                  </th>
                  {r.cells.map((c, i) => (
                    <td key={quotes[i]!.id} className="p-2 align-top">
                      {c ?? <span className="text-muted">Not supplied</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>
    </>
  );
}
