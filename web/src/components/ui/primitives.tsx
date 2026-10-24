import { forwardRef, useId, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const Card = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('rounded-[var(--radius-card)] border border-line bg-surface shadow-card', className)} {...p} />
);

const badge = cva('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold', {
  variants: { tone: { neutral: 'bg-surface-blue text-navy', success: 'bg-surface-green text-success', warning: 'bg-amber-50 text-warning', danger: 'bg-red-50 text-danger', info: 'bg-blue-50 text-brand-deep' } },
  defaultVariants: { tone: 'neutral' },
});
/** Status is always conveyed with text, never colour alone. */
export const Badge = ({ tone, className, ...p }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) => <span className={cn(badge({ tone }), className)} {...p} />;

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('skeleton h-4 w-full', className)} />;

const field = 'w-full rounded-xl border border-line bg-surface px-3.5 h-11 text-sm text-ink placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/20 outline-none disabled:bg-surface-blue aria-[invalid=true]:border-danger';

export interface FieldShellProps { label: string; error?: string; hint?: string; required?: boolean; children: (a: { id: string; describedBy?: string; invalid: boolean }) => ReactNode; className?: string }
export function FieldShell({ label, error, hint, required, children, className }: FieldShellProps) {
  const id = useId();
  const describedBy = error ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium text-navy">{label}{required && <span className="text-danger" aria-hidden> *</span>}</label>
      {children({ id, describedBy, invalid: !!error })}
      {error ? <p id={`${id}-err`} role="alert" className="text-xs text-danger">{error}</p> : hint ? <p id={`${id}-hint`} className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

type Shell = { label: string; error?: string; hint?: string; wrapperClassName?: string };
export const TextField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & Shell>(({ label, error, hint, wrapperClassName, className, required, ...p }, ref) => (
  <FieldShell label={label} error={error} hint={hint} required={required} className={wrapperClassName}>
    {({ id, describedBy, invalid }) => <input ref={ref} id={id} aria-describedby={describedBy} aria-invalid={invalid} aria-required={required} className={cn(field, className)} {...p} />}
  </FieldShell>
));
TextField.displayName = 'TextField';

export const TextAreaField = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & Shell>(({ label, error, hint, wrapperClassName, className, required, ...p }, ref) => (
  <FieldShell label={label} error={error} hint={hint} required={required} className={wrapperClassName}>
    {({ id, describedBy, invalid }) => <textarea ref={ref} id={id} aria-describedby={describedBy} aria-invalid={invalid} className={cn(field, 'h-auto min-h-24 py-2.5', className)} {...p} />}
  </FieldShell>
));
TextAreaField.displayName = 'TextAreaField';

export const SelectField = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & Shell & { options: { value: string; label: string }[]; placeholder?: string }>(({ label, error, hint, wrapperClassName, className, options, placeholder, required, ...p }, ref) => (
  <FieldShell label={label} error={error} hint={hint} required={required} className={wrapperClassName}>
    {({ id, describedBy, invalid }) => (
      <select ref={ref} id={id} aria-describedby={describedBy} aria-invalid={invalid} className={cn(field, className)} {...p}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    )}
  </FieldShell>
));
SelectField.displayName = 'SelectField';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} className={cn(field, className)} {...p} />);
Input.displayName = 'Input';

export function EmptyState({ title, body, action, icon }: { title: string; body?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line bg-surface-blue/50 px-6 py-14 text-center">
      {icon}
      <h3 className="text-lg font-semibold">{title}</h3>
      {body && <p className="max-w-md text-sm text-muted">{body}</p>}
      {action}
    </div>
  );
}
