import type React from 'react';
import './calc.css';
import { useEffect, useId, useRef, useState } from 'react';
import { animate, useReducedMotion } from 'motion/react';
import { formatPaise } from '@/lib/formatting';
import { cn } from '@/lib/utils';
import { boundsError, clamp, parseNumeric } from './lib';
import type { FieldDef } from './defs';

/** Counts toward `value` using transform-free numeric tween; skips animation when reduced motion is preferred. */
export function AnimatedNumber({ value, format, className }: { value: number; format: (n: number) => string; className?: string }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (reduce || from.current === value) { from.current = value; setShown(value); return; }
    const c = animate(from.current, value, { duration: 0.5, ease: 'easeOut', onUpdate: (v) => { from.current = v; setShown(v); } });
    return () => c.stop();
  }, [value, reduce]);
  return <span className={cn('tabular-nums', className)}><span aria-hidden>{format(Math.round(shown))}</span><span className="sr-only">{format(value)}</span></span>;
}
export const Money = ({ paise, className }: { paise: number; className?: string }) => <AnimatedNumber value={paise} format={(n) => formatPaise(n)} className={className} />;

const suffix = (f: FieldDef) => f.kind === 'money' ? '₹' : f.unit ?? '';

/** Slider and numeric input kept in sync. Text state is local so partial typing is never clobbered. */
export function NumberSlider({ field, value, onChange }: { field: FieldDef; value: number | null; onChange: (v: number | null) => void }) {
  const id = useId();
  const [text, setText] = useState(value === null ? '' : String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(value === null ? '' : String(value)); }, [value]);
  const err = boundsError(value, field.min, field.max, field.kind === 'percent' ? '%' : '');
  const sv = clamp(value ?? field.defaultValue, field.sliderMin, field.sliderMax);
  return (
    <div className="space-y-3 rounded-2xl bg-surface-alt p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-semibold text-navy dark:text-white">{field.label}</label>
        <div className="flex items-center gap-1.5">
          {field.kind === 'money' && <span className="text-lg font-bold text-muted" aria-hidden>₹</span>}
          <input id={id} inputMode="decimal" value={text} aria-invalid={!!err} aria-describedby={`${id}-m`}
            onFocus={() => { focused.current = true; }}
            onChange={(e) => { setText(e.target.value); onChange(parseNumeric(e.target.value)); }}
            onBlur={() => { focused.current = false; const n = parseNumeric(text); if (n !== null) { const c = clamp(n, field.min, field.max); onChange(c); setText(String(c)); } else setText(value === null ? '' : String(value)); }}
            className="h-12 w-32 rounded-xl border border-line bg-surface-alt px-3 text-right font-display text-lg font-bold tabular-nums text-navy outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/25 sm:w-40 aria-[invalid=true]:border-danger dark:text-white" />
          {field.kind !== 'money' && <span className="w-10 text-xs text-muted sm:w-14">{suffix(field)}</span>}
        </div>
      </div>
      <input type="range" aria-label={`${field.label} slider`} min={field.sliderMin} max={field.sliderMax} step={field.step} value={sv}
        onChange={(e) => { const n = Number(e.target.value); onChange(n); setText(String(n)); }} className="range-premium h-6 w-full cursor-pointer" style={{ '--pct': `${((sv - field.sliderMin) / Math.max(1, field.sliderMax - field.sliderMin)) * 100}%` } as React.CSSProperties} />
      <p id={`${id}-m`} className={cn('min-h-4 text-xs', err ? 'text-danger' : 'text-muted')} role={err ? 'alert' : undefined}>{err ?? field.hint ?? (field.kind === 'money' && value ? formatPaise(Math.round(value * 100)) : '')}</p>
    </div>
  );
}

/** Native select for enumerated inputs (keyboard and screen-reader friendly). */
export function SelectInput({ field, value, onChange }: { field: FieldDef; value: number | null; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-navy">{field.label}</label>
      <select id={id} value={value ?? field.defaultValue} onChange={(e) => onChange(Number(e.target.value))} aria-describedby={field.hint ? `${id}-h` : undefined}
        className="h-12 w-full rounded-xl border border-line bg-surface-alt px-3.5 text-sm font-medium text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/25">
        {field.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {field.hint && <p id={`${id}-h`} className="text-xs text-muted">{field.hint}</p>}
    </div>
  );
}
