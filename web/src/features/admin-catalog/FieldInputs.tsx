import { Controller, useFormContext } from 'react-hook-form';
import { SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { FormGrid } from './ui';
import { isOptionList } from './field-form';
import type { FieldDef, FieldSection } from './types';
import type { FieldErrors, ProductForm } from './product-form';

const UNIT_SUFFIX = (d: FieldDef): string =>
  d.type === 'money'
    ? ' (₹)'
    : d.type === 'percent'
      ? ' (%)'
      : d.unit && d.type === 'int'
        ? ` (${d.unit})`
        : '';

/** One input chosen by field type. Values are strings (or string[] for option lists); conversion happens in field-form.ts. */
export function DynamicField({
  def,
  prefix,
  errors,
  disabled,
}: {
  def: FieldDef;
  prefix: 'core' | 'details';
  errors: FieldErrors;
  disabled: boolean;
}) {
  const { register, control } = useFormContext<ProductForm>();
  const name = `${prefix}.${def.key}` as never;
  const label = `${def.label}${UNIT_SUFFIX(def)}`;
  const error = errors[`${prefix}.${def.key}`];
  const hint = def.help;
  switch (def.type) {
    case 'textarea':
      return (
        <TextAreaField
          label={label}
          rows={3}
          hint={hint}
          required={def.required}
          error={error}
          disabled={disabled}
          wrapperClassName="sm:col-span-2"
          {...register(name)}
        />
      );
    case 'bool':
      return (
        <SelectField
          label={label}
          hint={hint}
          error={error}
          disabled={disabled}
          placeholder="Not supplied"
          options={[
            { value: 'true', label: 'Yes' },
            { value: 'false', label: 'No' },
          ]}
          {...register(name)}
        />
      );
    case 'enum':
      return (
        <SelectField
          label={label}
          hint={hint}
          required={def.required}
          error={error}
          disabled={disabled}
          placeholder="Not supplied"
          options={def.options ?? []}
          {...register(name)}
        />
      );
    case 'list':
      if (isOptionList(def))
        return (
          <Controller
            control={control}
            name={name}
            render={({ field }) => {
              const value = Array.isArray(field.value) ? (field.value as string[]) : [];
              return (
                <fieldset
                  className="space-y-1.5 sm:col-span-2"
                  aria-describedby={error ? `${prefix}-${def.key}-err` : undefined}
                >
                  <legend className="text-sm font-medium text-ink">
                    {label}
                    {def.required && (
                      <span className="text-danger" aria-hidden>
                        {' '}
                        *
                      </span>
                    )}
                  </legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {def.options!.map((o) => (
                      <label key={o.value} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={value.includes(o.value)}
                          onChange={(e) =>
                            field.onChange(
                              e.target.checked
                                ? [...value, o.value]
                                : value.filter((x) => x !== o.value),
                            )
                          }
                        />
                        {o.label}
                      </label>
                    ))}
                  </div>
                  {error ? (
                    <p id={`${prefix}-${def.key}-err`} role="alert" className="text-xs text-danger">
                      {error}
                    </p>
                  ) : hint ? (
                    <p className="text-xs text-muted">{hint}</p>
                  ) : null}
                </fieldset>
              );
            }}
          />
        );
      return (
        <TextAreaField
          label={`${label} (one per line)`}
          rows={3}
          hint={hint}
          error={error}
          disabled={disabled}
          wrapperClassName="sm:col-span-2"
          {...register(name)}
        />
      );
    case 'intlist':
      return (
        <TextField
          label={`${label} (comma separated)`}
          hint={hint}
          error={error}
          disabled={disabled}
          inputMode="numeric"
          {...register(name)}
        />
      );
    case 'date':
      return (
        <TextField
          label={label}
          type="date"
          hint={hint}
          error={error}
          disabled={disabled}
          {...register(name)}
        />
      );
    case 'url':
      return (
        <TextField
          label={label}
          type="url"
          placeholder="https://…"
          hint={hint}
          error={error}
          disabled={disabled}
          {...register(name)}
        />
      );
    case 'money':
    case 'percent':
      return (
        <TextField
          label={label}
          inputMode="decimal"
          hint={hint}
          error={error}
          disabled={disabled}
          required={def.required}
          {...register(name)}
        />
      );
    case 'int':
      return (
        <TextField
          label={label}
          inputMode="numeric"
          hint={hint}
          error={error}
          disabled={disabled}
          required={def.required}
          {...register(name)}
        />
      );
    default:
      return (
        <TextField
          label={label}
          hint={hint}
          error={error}
          disabled={disabled}
          required={def.required}
          {...register(name)}
        />
      );
  }
}

/** All fields of one schema section, in a responsive grid. */
export function SectionFields({
  section,
  prefix,
  errors,
  disabled,
}: {
  section: FieldSection;
  prefix: 'core' | 'details';
  errors: FieldErrors;
  disabled: boolean;
}) {
  return (
    <FormGrid cols={3}>
      {section.fields.map((d) => (
        <DynamicField key={d.key} def={d} prefix={prefix} errors={errors} disabled={disabled} />
      ))}
    </FormGrid>
  );
}
