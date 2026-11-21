import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/primitives';
import { FEATURE_FILTERS, SORTS, activeFilterCount, sortExplanation } from '../lib';
import type { InsurerProgress, ResultFilters, Vertical } from '../types';

interface Props {
  vertical: Vertical;
  insurers: InsurerProgress[];
  value: ResultFilters;
  onChange: (f: ResultFilters) => void;
  onClear: () => void;
}

export function FiltersPanel({ vertical, insurers, value, onChange, onClear }: Props) {
  const toggle = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  const motor = vertical === 'car' || vertical === 'two_wheeler';
  const n = activeFilterCount(value);
  return (
    <form
      className="space-y-5"
      aria-label="Filter and sort plans"
      onSubmit={(e) => e.preventDefault()}
    >
      <div>
        <SelectField
          label="Sort by"
          options={SORTS}
          value={value.sort}
          onChange={(e) => onChange({ ...value, sort: e.target.value })}
        />
        <p className="mt-1.5 text-xs text-muted" data-testid="ranking-note">
          {sortExplanation(value.sort)} Order is never influenced by commissions, sponsorship or
          advertising.
        </p>
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-bold text-navy dark:text-white">Insurer</legend>
        <div className="space-y-1">
          {insurers
            .filter((i) => i.state === 'QUOTED' || value.insurer.includes(i.id))
            .map((i) => (
              <label
                key={i.id}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-1 text-sm hover:bg-surface-blue"
              >
                <input
                  type="checkbox"
                  checked={value.insurer.includes(i.id)}
                  onChange={() => onChange({ ...value, insurer: toggle(value.insurer, i.id) })}
                />
                {i.name}
              </label>
            ))}
        </div>
      </fieldset>
      <TextField
        label="Maximum premium per year (₹)"
        inputMode="numeric"
        value={value.maxPremiumRupees}
        onChange={(e) =>
          onChange({ ...value, maxPremiumRupees: e.target.value.replace(/\D/g, '').slice(0, 9) })
        }
      />
      <SelectField
        label="Minimum claim settlement ratio"
        options={[
          { value: '', label: 'Any' },
          { value: '9000', label: '90% or more' },
          { value: '9500', label: '95% or more' },
          { value: '9700', label: '97% or more' },
        ]}
        value={value.minCsrBps}
        onChange={(e) => onChange({ ...value, minCsrBps: e.target.value })}
        hint="Plans without a supplied ratio are hidden when this is set."
      />
      {vertical !== 'term' && vertical !== 'travel' && (
        <SelectField
          label={motor ? 'Minimum cashless garages' : 'Minimum network hospitals'}
          options={[
            { value: '', label: 'Any' },
            ...(motor ? ['1000', '3000', '5000'] : ['3000', '6000', '9000']).map((x) => ({
              value: x,
              label: `${Number(x).toLocaleString('en-IN')}+`,
            })),
          ]}
          value={value.minNetwork}
          onChange={(e) => onChange({ ...value, minNetwork: e.target.value })}
        />
      )}
      {FEATURE_FILTERS[vertical].length > 0 && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-bold text-navy dark:text-white">Features</legend>
          <div className="space-y-1">
            {FEATURE_FILTERS[vertical].map((f) => (
              <label
                key={f.key}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-1 text-sm hover:bg-surface-blue"
              >
                <input
                  type="checkbox"
                  checked={value.features.includes(f.key)}
                  onChange={() => onChange({ ...value, features: toggle(value.features, f.key) })}
                />
                {f.label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {n > 0 && (
        <Button type="button" variant="outline" size="sm" onClick={onClear}>
          Clear {n} filter{n === 1 ? '' : 's'}
        </Button>
      )}
    </form>
  );
}
