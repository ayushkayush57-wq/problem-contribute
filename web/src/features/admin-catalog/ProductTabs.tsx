import { useFieldArray, useFormContext } from 'react-hook-form';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { formatBps, formatDate, formatPaise } from '@/lib/formatting';
import {
  emptyFee,
  emptyRider,
  emptySlab,
  slabToForm,
  type FieldErrors,
  type ProductForm,
} from './product-form';
import { FormGrid, Note, Section } from './ui';
import type { FeeKind, Product, RateSlab } from './types';

const FEE_KINDS: { value: FeeKind; label: string }[] = [
  { value: 'PROCESSING', label: 'Processing fee' },
  { value: 'PREPAYMENT', label: 'Prepayment charge' },
  { value: 'FORECLOSURE', label: 'Foreclosure charge' },
  { value: 'PART_PAYMENT', label: 'Part-payment charge' },
  { value: 'LATE_PAYMENT', label: 'Late payment charge' },
  { value: 'BOUNCE', label: 'Cheque / mandate bounce' },
  { value: 'CONVERSION', label: 'Conversion fee' },
  { value: 'STAMP_DUTY', label: 'Stamp duty' },
  { value: 'LEGAL', label: 'Legal charge' },
  { value: 'VALUATION', label: 'Valuation / technical' },
  { value: 'DOCUMENTATION', label: 'Documentation' },
  { value: 'INSURANCE', label: 'Insurance premium (bundled)' },
  { value: 'CERSAI', label: 'CERSAI' },
  { value: 'OTHER', label: 'Other' },
];

interface PanelProps {
  errors: FieldErrors;
  disabled: boolean;
}

/** Structured fee schedule. APR must be given (Details tab) when any fee is listed. */
export function FeesPanel({ errors, disabled }: PanelProps) {
  const { control, register, watch } = useFormContext<ProductForm>();
  const fees = useFieldArray({ control, name: 'fees' });
  return (
    <Section
      title="Fees"
      hint="Each fee is either a flat amount or a percentage of the loan with optional minimum and maximum. GST is added where ticked. Fees feed the all-in cost illustration."
      actions={
        !disabled && (
          <Button type="button" size="sm" variant="outline" onClick={() => fees.append(emptyFee())}>
            <Plus className="size-4" />
            Add fee
          </Button>
        )
      }
    >
      {fees.fields.length === 0 && (
        <p className="text-sm text-muted">
          No fees listed. If the lender charges fees, list them: they are shown to customers and
          used in the cost illustration.
        </p>
      )}
      <div className="space-y-4">
        {fees.fields.map((f, i) => {
          const mode = watch(`fees.${i}.mode`);
          return (
            <fieldset key={f.id} className="rounded-xl border border-line p-3">
              <legend className="px-1 text-xs text-muted">Fee {i + 1}</legend>
              <FormGrid cols={3}>
                <SelectField
                  label="Kind"
                  disabled={disabled}
                  options={FEE_KINDS}
                  {...register(`fees.${i}.kind`)}
                />
                <TextField
                  label="Label"
                  required
                  error={errors[`fees.${i}.label`]}
                  disabled={disabled}
                  {...register(`fees.${i}.label`)}
                />
                <SelectField
                  label="Charged as"
                  disabled={disabled}
                  options={[
                    { value: 'percent', label: 'Percent of loan' },
                    { value: 'flat', label: 'Flat amount' },
                  ]}
                  {...register(`fees.${i}.mode`)}
                />
                {mode === 'flat' ? (
                  <TextField
                    label="Amount (₹)"
                    inputMode="decimal"
                    hint="0 means nil"
                    error={errors[`fees.${i}.flat`]}
                    disabled={disabled}
                    {...register(`fees.${i}.flat`)}
                  />
                ) : (
                  <>
                    <TextField
                      label="Percent (%)"
                      inputMode="decimal"
                      hint="0 means nil"
                      error={errors[`fees.${i}.percent`]}
                      disabled={disabled}
                      {...register(`fees.${i}.percent`)}
                    />
                    <TextField
                      label="Minimum (₹)"
                      inputMode="decimal"
                      error={errors[`fees.${i}.min`]}
                      disabled={disabled}
                      {...register(`fees.${i}.min`)}
                    />
                    <TextField
                      label="Maximum (₹)"
                      inputMode="decimal"
                      error={errors[`fees.${i}.max`]}
                      disabled={disabled}
                      {...register(`fees.${i}.max`)}
                    />
                  </>
                )}
                <TextField
                  label="Applies when"
                  wrapperClassName="sm:col-span-2"
                  hint="e.g. on prepayment within 12 months"
                  error={errors[`fees.${i}.appliesWhen`]}
                  disabled={disabled}
                  {...register(`fees.${i}.appliesWhen`)}
                />
              </FormGrid>
              <div className="mt-3 flex flex-wrap items-center gap-5 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" disabled={disabled} {...register(`fees.${i}.gst`)} />
                  GST applies
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" disabled={disabled} {...register(`fees.${i}.platform`)} />
                  Charged by the platform, not the lender (disclosed separately)
                </label>
                {!disabled && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => fees.remove(i)}>
                    <Trash2 className="size-4" />
                    Remove fee {i + 1}
                  </Button>
                )}
              </div>
            </fieldset>
          );
        })}
      </div>
    </Section>
  );
}

const profile = (s: RateSlab): string => {
  const bits: string[] = [];
  if (s.minScore !== null || s.maxScore !== null)
    bits.push(`score ${s.minScore ?? '…'}–${s.maxScore ?? '…'}`);
  if (s.minIncomeMinor) bits.push(`income ≥ ${formatPaise(s.minIncomeMinor)}`);
  if (s.employerCategory) bits.push(`employer ${s.employerCategory}`);
  if (s.minLtvBps !== null || s.maxLtvBps !== null)
    bits.push(`LTV ${formatBps(s.minLtvBps)}–${formatBps(s.maxLtvBps)}`);
  if (s.minAmountMinor || s.maxAmountMinor)
    bits.push(`amount ${formatPaise(s.minAmountMinor)}–${formatPaise(s.maxAmountMinor)}`);
  if (s.minTenureMonths !== null || s.maxTenureMonths !== null)
    bits.push(`tenure ${s.minTenureMonths ?? '…'}–${s.maxTenureMonths ?? '…'} m`);
  return bits.join(', ') || 'All profiles';
};

/** Versioned rate card. Only the DRAFT version is editable here; live and retired versions are history. */
export function SlabsPanel({
  errors,
  disabled,
  product,
}: PanelProps & { product: Product | null }) {
  const { control, register } = useFormContext<ProductForm>();
  const slabs = useFieldArray({ control, name: 'slabs' });
  const history = (product?.rateSlabs ?? []).filter((s) => s.status !== 'DRAFT');
  const live = history.filter((s) => s.status === 'ACTIVE');
  const liveVersion = live.length ? Math.max(...live.map((s) => s.version)) : null;
  const copyLive = () =>
    live
      .filter((s) => s.version === liveVersion)
      .forEach((s) => slabs.append({ ...slabToForm(s), effectiveFrom: '', effectiveTo: '' }));
  return (
    <>
      <Section
        title="Rate slabs (new version)"
        hint="Indicative rates by customer profile. Saving replaces the draft version; it goes live when the product is published, and the previous version is retired from its effective date."
        actions={
          !disabled && (
            <div className="flex gap-2">
              {liveVersion !== null && slabs.fields.length === 0 && (
                <Button type="button" size="sm" variant="outline" onClick={copyLive}>
                  Start from live version {liveVersion}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => slabs.append(emptySlab())}
              >
                <Plus className="size-4" />
                Add slab
              </Button>
            </div>
          )
        }
      >
        {slabs.fields.length === 0 && (
          <p className="text-sm text-muted">
            No draft slabs. Customers see only the headline min and max rate unless a rate card is
            published.
          </p>
        )}
        <div className="space-y-4">
          {slabs.fields.map((f, i) => (
            <fieldset key={f.id} className="rounded-xl border border-line p-3">
              <legend className="px-1 text-xs text-muted">Slab {i + 1}</legend>
              <FormGrid cols={3}>
                <TextField
                  label="Effective from"
                  type="date"
                  required
                  error={errors[`slabs.${i}.effectiveFrom`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.effectiveFrom`)}
                />
                <TextField
                  label="Effective to"
                  type="date"
                  error={errors[`slabs.${i}.effectiveTo`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.effectiveTo`)}
                />
                <TextField
                  label="Rate (% p.a.)"
                  inputMode="decimal"
                  required
                  error={errors[`slabs.${i}.rate`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.rate`)}
                />
                <TextField
                  label="Min credit score"
                  inputMode="numeric"
                  error={errors[`slabs.${i}.minScore`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.minScore`)}
                />
                <TextField
                  label="Max credit score"
                  inputMode="numeric"
                  error={errors[`slabs.${i}.maxScore`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.maxScore`)}
                />
                <TextField
                  label="Processing fee (%)"
                  inputMode="decimal"
                  error={errors[`slabs.${i}.fee`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.fee`)}
                />
                <TextField
                  label="Min monthly income (₹)"
                  inputMode="decimal"
                  error={errors[`slabs.${i}.minIncome`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.minIncome`)}
                />
                <TextField
                  label="Employer category"
                  error={errors[`slabs.${i}.employerCategory`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.employerCategory`)}
                />
                <span />
                <TextField
                  label="Min LTV (%)"
                  inputMode="decimal"
                  error={errors[`slabs.${i}.minLtv`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.minLtv`)}
                />
                <TextField
                  label="Max LTV (%)"
                  inputMode="decimal"
                  error={errors[`slabs.${i}.maxLtv`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.maxLtv`)}
                />
                <span />
                <TextField
                  label="Min amount (₹)"
                  inputMode="decimal"
                  error={errors[`slabs.${i}.minAmount`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.minAmount`)}
                />
                <TextField
                  label="Max amount (₹)"
                  inputMode="decimal"
                  error={errors[`slabs.${i}.maxAmount`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.maxAmount`)}
                />
                <span />
                <TextField
                  label="Min tenure (months)"
                  inputMode="numeric"
                  error={errors[`slabs.${i}.minTenure`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.minTenure`)}
                />
                <TextField
                  label="Max tenure (months)"
                  inputMode="numeric"
                  error={errors[`slabs.${i}.maxTenure`]}
                  disabled={disabled}
                  {...register(`slabs.${i}.maxTenure`)}
                />
              </FormGrid>
              {!disabled && (
                <div className="mt-3">
                  <Button type="button" variant="ghost" size="sm" onClick={() => slabs.remove(i)}>
                    <Trash2 className="size-4" />
                    Remove slab {i + 1}
                  </Button>
                </div>
              )}
            </fieldset>
          ))}
        </div>
        <div className="mt-3">
          <Note>
            Rate-card feeds can be loaded in bulk with the RATE_SLABS import (Imports page): it
            needs a second person to commit and can be rolled back.
          </Note>
        </div>
      </Section>
      {history.length > 0 && (
        <Section
          title="Rate card history"
          hint="Read-only. Live and retired versions cannot be edited."
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <caption className="sr-only">Rate slab history</caption>
              <thead>
                <tr className="text-xs text-muted">
                  <th scope="col" className="py-1 pr-3">
                    Version
                  </th>
                  <th scope="col" className="pr-3">
                    Status
                  </th>
                  <th scope="col" className="pr-3">
                    Effective
                  </th>
                  <th scope="col" className="pr-3">
                    Profile
                  </th>
                  <th scope="col" className="pr-3">
                    Rate
                  </th>
                  <th scope="col">Fee</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {history.map((s) => (
                  <tr key={s.id}>
                    <td className="py-1.5 pr-3">v{s.version}</td>
                    <td className="pr-3">
                      <Badge tone={s.status === 'ACTIVE' ? 'success' : 'neutral'}>
                        {s.status === 'ACTIVE' ? 'Live' : 'Retired'}
                      </Badge>
                    </td>
                    <td className="pr-3">
                      {formatDate(s.effectiveFrom)}
                      {s.effectiveTo ? ` to ${formatDate(s.effectiveTo)}` : ''}
                    </td>
                    <td className="pr-3">{profile(s)}</td>
                    <td className="pr-3">{formatBps(s.rateBps)}</td>
                    <td>{s.feeBps !== null ? formatBps(s.feeBps) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </>
  );
}

export function RidersPanel({ errors, disabled }: PanelProps) {
  const { control, register } = useFormContext<ProductForm>();
  const riders = useFieldArray({ control, name: 'riders' });
  return (
    <Section
      title="Riders"
      hint="Optional or built-in benefits with their own wording. Customers see them in a riders table; add-ons without a premium note go in Details."
      actions={
        !disabled && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => riders.append(emptyRider())}
          >
            <Plus className="size-4" />
            Add rider
          </Button>
        )
      }
    >
      {riders.fields.length === 0 && <p className="text-sm text-muted">No riders.</p>}
      <div className="space-y-4">
        {riders.fields.map((f, i) => (
          <fieldset key={f.id} className="rounded-xl border border-line p-3">
            <legend className="px-1 text-xs text-muted">Rider {i + 1}</legend>
            <FormGrid cols={3}>
              <TextField
                label="Label"
                required
                error={errors[`riders.${i}.label`]}
                disabled={disabled}
                {...register(`riders.${i}.label`)}
              />
              <TextField
                label="Key"
                hint="Leave blank to derive from the label"
                error={errors[`riders.${i}.key`]}
                disabled={disabled}
                {...register(`riders.${i}.key`)}
              />
              <TextField
                label="Premium note"
                hint="Indicative; never a quote"
                error={errors[`riders.${i}.premiumNote`]}
                disabled={disabled}
                {...register(`riders.${i}.premiumNote`)}
              />
              <TextAreaField
                label="Description"
                rows={2}
                wrapperClassName="sm:col-span-3"
                disabled={disabled}
                {...register(`riders.${i}.description`)}
              />
            </FormGrid>
            <div className="mt-3 flex flex-wrap items-center gap-5 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" disabled={disabled} {...register(`riders.${i}.optional`)} />
                Optional (customer chooses)
              </label>
              {!disabled && (
                <Button type="button" variant="ghost" size="sm" onClick={() => riders.remove(i)}>
                  <Trash2 className="size-4" />
                  Remove rider {i + 1}
                </Button>
              )}
            </div>
          </fieldset>
        ))}
      </div>
    </Section>
  );
}

/** Read-only: the eligibility rule documents are authored and approved by the eligibility service, not here. */
export function EligibilityPanel({ product }: { product: Product | null }) {
  const rules = product?.eligibilityRules ?? [];
  const l = product?.loan;
  return (
    <Section
      title="Eligibility"
      hint="Published eligibility facts live in the Details tab. Rule documents used by the matching engine are listed here, read-only."
    >
      {l && (
        <dl className="mb-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          {(
            [
              [
                'Age',
                l.minAge != null || l.maxAge != null
                  ? `${l.minAge ?? '…'} to ${l.maxAge ?? '…'} years`
                  : null,
              ],
              [
                'Min monthly income',
                l.minMonthlyIncomeMinor ? formatPaise(l.minMonthlyIncomeMinor as string) : null,
              ],
              ['Min credit score', l.minCreditScore != null ? String(l.minCreditScore) : null],
              [
                'Employment',
                Array.isArray(l.employmentTypes) && l.employmentTypes.length
                  ? l.employmentTypes.join(', ')
                  : null,
              ],
            ] as [string, string | null][]
          ).map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted">{k}</dt>
              <dd>{v ?? <span className="text-muted">Not supplied</span>}</dd>
            </div>
          ))}
        </dl>
      )}
      {!product ? (
        <Note>Rule versions appear here after the product is created.</Note>
      ) : rules.length === 0 ? (
        <p className="text-sm text-muted">No eligibility rule versions yet.</p>
      ) : (
        <ul className="space-y-3">
          {rules.map((r) => (
            <li key={r.id} className="rounded-xl border border-line p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <b>Version {r.version}</b>
                <Badge
                  tone={
                    r.status === 'ACTIVE' ? 'success' : r.status === 'DRAFT' ? 'warning' : 'neutral'
                  }
                >
                  {r.status}
                </Badge>
                <span className="text-xs text-muted">
                  {r.effectiveFrom
                    ? `effective ${formatDate(r.effectiveFrom)}`
                    : 'no effective date'}
                  {r.approvedAt ? ` · approved ${formatDate(r.approvedAt)}` : ''}
                </span>
              </div>
              {r.note && <p className="mt-1 text-xs text-muted">{r.note}</p>}
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-semibold text-ink">
                  Rule document
                </summary>
                <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-surface-blue/60 p-2 text-xs">
                  {JSON.stringify(r.rule, null, 2)}
                </pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
