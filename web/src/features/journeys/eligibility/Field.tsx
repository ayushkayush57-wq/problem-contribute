import type { FieldDef } from './config';
import { formatRupees, inWords, parseRupees } from './inputs';

const input = 'w-full rounded-xl border border-line bg-surface-alt px-4 h-13 min-h-12 text-base text-ink placeholder:text-muted transition focus:border-brand focus:bg-surface focus:ring-4 focus:ring-brand/15 outline-none disabled:bg-surface-blue aria-[invalid=true]:border-danger';

export const fieldId = (name: string) => `fld-${name}`;

/** One answer, rendered from its declarative definition. Labels, hints and errors are programmatically associated. */
export function Field({ def, value, error, onChange }: { def: FieldDef; value: string; error?: string; onChange: (v: string) => void }) {
  const id = fieldId(def.name);
  const hintId = def.hint ? `${id}-hint` : undefined;
  const helperId = def.kind === 'rupees' ? `${id}-words` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [errId, helperId, hintId].filter(Boolean).join(' ') || undefined;
  const common = { id, 'aria-describedby': describedBy, 'aria-invalid': !!error, 'aria-required': def.required || undefined } as const;
  const optional = !def.required;

  const label = (
    <>{def.label}{def.required ? <span className="text-danger" aria-hidden> *</span> : <span className="ml-1 text-xs font-normal text-muted">(optional)</span>}</>
  );
  const messages = (
    <>
      {def.kind === 'rupees' && value.trim() !== '' && parseRupees(value) !== null && (
        <p id={helperId} className="text-xs text-muted" aria-live="polite">= {formatRupees(parseRupees(value)!)}{inWords(parseRupees(value)!) ? ` (${inWords(parseRupees(value)!)})` : ''}</p>
      )}
      {def.hint && <p id={hintId} className="text-xs text-muted">{def.hint}</p>}
      {error && <p id={errId} className="text-xs text-danger"><span className="sr-only">Error: </span>{error}</p>}
    </>
  );

  if (def.kind === 'radio') {
    return (
      <fieldset className="space-y-1.5" aria-describedby={describedBy} aria-required={def.required || undefined}>
        <legend className="text-sm font-semibold text-navy dark:text-white">{label}</legend>
        <div className="flex flex-wrap gap-2">
          {(def.options ?? []).map((o, i) => (
            <label key={o.value} className={`flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border-2 px-4 text-sm transition hover:border-brand/50 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand ${value === o.value ? 'border-brand bg-surface-blue font-semibold text-navy shadow-sm dark:text-white' : 'border-line bg-surface-alt'}`}>
              <input type="radio" name={def.name} id={i === 0 ? id : undefined} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="size-4 accent-[var(--color-brand)]" />
              {o.label}
            </label>
          ))}
        </div>
        {messages}
      </fieldset>
    );
  }

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-navy dark:text-white">{label}</label>
      {def.kind === 'select' ? (
        <select {...common} className={input} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{optional ? 'Not sure / skip' : 'Choose…'}</option>
          {(def.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : def.kind === 'date' ? (
        <input {...common} type="date" className={input} value={value} max={new Date().toISOString().slice(0, 10)} autoComplete={def.autoComplete} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input
          {...common}
          type="text"
          className={input}
          value={value}
          placeholder={def.placeholder}
          autoComplete={def.autoComplete ?? 'off'}
          inputMode={def.kind === 'pincode' || def.kind === 'int' || def.kind === 'years' || def.kind === 'percent' ? 'numeric' : def.kind === 'rupees' ? 'decimal' : undefined}
          maxLength={def.kind === 'pincode' ? 6 : 120}
          onChange={(e) => onChange(def.kind === 'pincode' ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value)}
        />
      )}
      {messages}
    </div>
  );
}
