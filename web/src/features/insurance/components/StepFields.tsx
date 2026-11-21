import { useState } from 'react';
import { Plus, Trash2, Search } from 'lucide-react';
import { Badge, FieldShell, SelectField, TextField } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { lookupVehicle } from '../api';
import {
  PED_OPTIONS,
  RELATIONS,
  normaliseReg,
  type FieldDef,
  type Member,
  type Values,
} from '../verticals';
import type { Vertical } from '../types';

interface Props {
  fields: FieldDef[];
  values: Values;
  errors: Record<string, string>;
  onChange: (patch: Values) => void;
  vertical: Vertical;
}

/** Renders a declarative step. Every input is labelled; errors are linked via aria-describedby by the primitives. */
export function StepFields({ fields, values, errors, onChange, vertical }: Props) {
  return (
    <div className="space-y-5">
      {fields
        .filter((f) => !f.showIf || f.showIf(values))
        .map((f) => {
          const err = errors[f.name];
          switch (f.kind) {
            case 'text':
            case 'number':
            case 'date':
            case 'tel':
              return (
                <TextField
                  key={f.name}
                  label={f.label}
                  hint={f.hint}
                  error={err}
                  required
                  type={f.kind === 'date' ? 'date' : 'text'}
                  inputMode={f.inputMode ?? (f.kind === 'number' ? 'numeric' : undefined)}
                  autoComplete={f.autoComplete}
                  maxLength={f.maxLength}
                  placeholder={f.placeholder}
                  value={String(values[f.name] ?? '')}
                  onChange={(e) => onChange({ [f.name]: e.target.value })}
                />
              );
            case 'select':
              return (
                <SelectField
                  key={f.name}
                  label={f.label}
                  hint={f.hint}
                  error={err}
                  options={f.options}
                  value={String(values[f.name] ?? '')}
                  onChange={(e) => onChange({ [f.name]: e.target.value })}
                />
              );
            case 'radio':
              return (
                <FieldShell key={f.name} label={f.label} hint={f.hint} error={err} required>
                  {() => (
                    <div role="radiogroup" aria-label={f.label} className="flex flex-wrap gap-2">
                      {f.options.map((o) => (
                        <label
                          key={o.value}
                          className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl border px-4 text-sm transition-all hover:border-brand/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand ${values[f.name] === o.value ? 'border-brand bg-surface-blue font-semibold text-brand-deep shadow-card dark:text-white' : 'border-line bg-surface'}`}
                        >
                          <input
                            type="radio"
                            name={f.name}
                            value={o.value}
                            checked={values[f.name] === o.value}
                            onChange={() => onChange({ [f.name]: o.value })}
                          />
                          {o.label}
                        </label>
                      ))}
                    </div>
                  )}
                </FieldShell>
              );
            case 'checks': {
              const cur = (values[f.name] as string[] | undefined) ?? [];
              return (
                <fieldset key={f.name}>
                  <legend className="mb-1.5 text-sm font-medium text-navy">{f.label}</legend>
                  {f.hint && <p className="mb-2 text-xs text-muted">{f.hint}</p>}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {f.options.map((o) => (
                      <label
                        key={o.value}
                        className="flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl border border-line bg-surface px-4 text-sm transition-colors hover:border-brand/50 has-[:checked]:border-brand has-[:checked]:bg-surface-blue"
                      >
                        <input
                          type="checkbox"
                          checked={cur.includes(o.value)}
                          onChange={(e) =>
                            onChange({
                              [f.name]: e.target.checked
                                ? [...cur, o.value]
                                : cur.filter((x) => x !== o.value),
                            })
                          }
                        />
                        {o.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            }
            case 'toggle':
              return (
                <label
                  key={f.name}
                  className="flex min-h-11 cursor-pointer items-start gap-2 rounded-2xl border border-line bg-surface p-3 text-sm transition-colors hover:border-brand/50 has-[:checked]:border-brand has-[:checked]:bg-surface-blue"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={values[f.name] === true}
                    onChange={(e) => onChange({ [f.name]: e.target.checked })}
                  />
                  {f.label}
                </label>
              );
            case 'members':
              return (
                <MembersEditor
                  key={f.name}
                  members={values.members as Member[]}
                  errors={errors}
                  onChange={(members) => onChange({ members })}
                />
              );
            case 'ped':
              return (
                <PedEditor
                  key={f.name}
                  members={values.members as Member[]}
                  onChange={(members) => onChange({ members })}
                />
              );
            case 'travellers':
              return (
                <TravellersEditor
                  key={f.name}
                  travellers={values.travellers as { age: string }[]}
                  errors={errors}
                  onChange={(travellers) => onChange({ travellers })}
                />
              );
            case 'reg':
              return (
                <RegField
                  key={f.name}
                  vertical={vertical as 'car' | 'two_wheeler'}
                  value={String(values[f.name] ?? '')}
                  error={err}
                  onChange={onChange}
                />
              );
          }
        })}
    </div>
  );
}

function MembersEditor({
  members,
  errors,
  onChange,
}: {
  members: Member[];
  errors: Record<string, string>;
  onChange: (m: Member[]) => void;
}) {
  const set = (i: number, patch: Partial<Member>) =>
    onChange(members.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  return (
    <div className="space-y-3">
      {errors.members && (
        <p role="alert" className="text-sm text-danger">
          {errors.members}
        </p>
      )}
      {members.map((m, i) => (
        <fieldset key={i} className="rounded-2xl border border-line bg-surface-alt p-4">
          <legend className="px-1 text-sm font-semibold text-navy">Member {i + 1}</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SelectField
              label="Relation"
              options={RELATIONS}
              value={m.relation}
              onChange={(e) => set(i, { relation: e.target.value })}
            />
            <TextField
              label="Age (years)"
              inputMode="numeric"
              maxLength={2}
              required
              value={m.age}
              error={errors[`members.${i}.age`]}
              onChange={(e) => set(i, { age: e.target.value.replace(/\D/g, '') })}
            />
            <SelectField
              label="Gender"
              placeholder="Select"
              options={[
                { value: 'M', label: 'Male' },
                { value: 'F', label: 'Female' },
                { value: 'O', label: 'Other' },
              ]}
              value={m.gender}
              error={errors[`members.${i}.gender`]}
              onChange={(e) => set(i, { gender: e.target.value })}
            />
          </div>
          {members.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-2"
              onClick={() => onChange(members.filter((_, j) => j !== i))}
            >
              <Trash2 className="size-4" aria-hidden />
              Remove member {i + 1}
            </Button>
          )}
        </fieldset>
      ))}
      {members.length < 8 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            onChange([
              ...members,
              {
                relation: members.some((x) => x.relation === 'spouse') ? 'son' : 'spouse',
                age: '',
                gender: '',
                preExisting: [],
              },
            ])
          }
        >
          <Plus className="size-4" aria-hidden />
          Add a member
        </Button>
      )}
    </div>
  );
}

function PedEditor({ members, onChange }: { members: Member[]; onChange: (m: Member[]) => void }) {
  return (
    <div className="space-y-4">
      {members.map((m, i) => (
        <fieldset key={i} className="rounded-2xl border border-line bg-surface-alt p-4">
          <legend className="px-1 text-sm font-semibold text-navy">
            {RELATIONS.find((r) => r.value === m.relation)?.label ?? m.relation}, {m.age} years
          </legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {PED_OPTIONS.map((o) => (
              <label
                key={o.value}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm has-[:checked]:border-brand has-[:checked]:bg-surface-blue"
              >
                <input
                  type="checkbox"
                  checked={m.preExisting.includes(o.value)}
                  onChange={(e) =>
                    onChange(
                      members.map((x, j) =>
                        j === i
                          ? {
                              ...x,
                              preExisting: e.target.checked
                                ? [...x.preExisting, o.value]
                                : x.preExisting.filter((p) => p !== o.value),
                            }
                          : x,
                      ),
                    )
                  }
                />
                {o.label}
              </label>
            ))}
          </div>
          {m.preExisting.length === 0 && (
            <p className="mt-2 text-xs text-muted">None selected: no existing conditions.</p>
          )}
        </fieldset>
      ))}
    </div>
  );
}

function TravellersEditor({
  travellers,
  errors,
  onChange,
}: {
  travellers: { age: string }[];
  errors: Record<string, string>;
  onChange: (t: { age: string }[]) => void;
}) {
  return (
    <div className="space-y-3">
      {travellers.map((t, i) => (
        <div key={i} className="flex items-end gap-2">
          <TextField
            wrapperClassName="flex-1"
            label={`Traveller ${i + 1} age (years)`}
            inputMode="numeric"
            maxLength={2}
            required
            value={t.age}
            error={errors[`travellers.${i}.age`]}
            onChange={(e) =>
              onChange(
                travellers.map((x, j) =>
                  j === i ? { age: e.target.value.replace(/\D/g, '') } : x,
                ),
              )
            }
          />
          {travellers.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove traveller ${i + 1}`}
              onClick={() => onChange(travellers.filter((_, j) => j !== i))}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      ))}
      {travellers.length < 10 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...travellers, { age: '' }])}
        >
          <Plus className="size-4" aria-hidden />
          Add a traveller
        </Button>
      )}
    </div>
  );
}

function RegField({
  vertical,
  value,
  error,
  onChange,
}: {
  vertical: 'car' | 'two_wheeler';
  value: string;
  error?: string;
  onChange: (p: Values) => void;
}) {
  const [state, setState] = useState<{
    kind: 'idle' | 'busy' | 'found' | 'missing' | 'error';
    text?: string;
    sim?: boolean;
  }>({ kind: 'idle' });
  async function lookup() {
    const reg = normaliseReg(value);
    setState({ kind: 'busy' });
    try {
      const r = await lookupVehicle(vertical, reg);
      if (r.found && r.vehicle) {
        const v = r.vehicle;
        onChange({
          registrationNumber: reg,
          make: v.make,
          model: v.model,
          variant: v.variant,
          registrationYear: String(v.registrationYear),
          city: v.rtoCity,
        });
        setState({
          kind: 'found',
          sim: v.simulated,
          text: `${v.make} ${v.model} ${v.variant}, ${v.registrationYear} (${v.fuelType}). Please check these details.`,
        });
      } else
        setState({
          kind: 'missing',
          text: 'We could not find this vehicle. Please enter the details below.',
        });
    } catch (e) {
      setState({
        kind: 'error',
        text: e instanceof Error ? e.message : 'Lookup failed. Please enter the details below.',
      });
    }
  }
  return (
    <div>
      <div className="flex items-end gap-2">
        <TextField
          wrapperClassName="flex-1"
          label="Registration number"
          required
          placeholder="KA01AB1234"
          autoComplete="off"
          maxLength={14}
          value={value}
          error={error}
          hint="Letters and digits, e.g. KA01AB1234"
          onChange={(e) => {
            onChange({ registrationNumber: e.target.value.toUpperCase() });
            setState({ kind: 'idle' });
          }}
        />
        <Button
          type="button"
          variant="outline"
          loading={state.kind === 'busy'}
          disabled={normaliseReg(value).length < 6}
          onClick={() => void lookup()}
        >
          <Search className="size-4" aria-hidden />
          Fetch details
        </Button>
      </div>
      <p role="status" aria-live="polite" className="mt-1.5 text-xs text-muted">
        {state.text}
        {state.kind === 'found' && state.sim && (
          <>
            {' '}
            <Badge tone="warning">Simulated lookup</Badge>
          </>
        )}
      </p>
    </div>
  );
}
