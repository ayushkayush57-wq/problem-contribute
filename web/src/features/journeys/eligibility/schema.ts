import { z } from 'zod';
import type { CategoryDef, FieldDef, StepDef, Values } from './config';
import { stepsFor } from './config';
import { ageOn, parseRupees, PINCODE_RE, rupeesToMinor } from './inputs';

export const visible = (f: FieldDef, v: Values): boolean => (f.showIf ? f.showIf(v) : true);

/** zod schema for one field's raw (string) answer. Optional empty answers pass. */
export function fieldSchema(f: FieldDef, today: Date = new Date()): z.ZodType<string> {
  const req = (msg: string) => z.string().trim().min(1, msg);
  const base = (): z.ZodType<string> => {
    switch (f.kind) {
      case 'text':
        return z.string().trim().max(120, `${f.label} is too long`);
      case 'select':
      case 'radio': {
        const allowed = (f.options ?? []).map((o) => o.value);
        return z.string().refine((s) => s === '' || allowed.includes(s), `Choose one of the options for ${f.label.toLowerCase()}`);
      }
      case 'rupees':
        return z.string().trim().superRefine((s, ctx) => {
          if (s === '') return;
          const r = parseRupees(s);
          if (r === null) return void ctx.addIssue({ code: 'custom', message: 'Enter an amount like 5,00,000 or 5 lakh' });
          if (r < (f.min ?? 0)) ctx.addIssue({ code: 'custom', message: `Minimum is ₹${new Intl.NumberFormat('en-IN').format(f.min ?? 0)}` });
          if (r > (f.max ?? 10_000_000_000)) ctx.addIssue({ code: 'custom', message: 'That amount is too large' });
        });
      case 'years':
      case 'int':
      case 'percent':
        return z.string().trim().superRefine((s, ctx) => {
          if (s === '') return;
          const n = Number(s.replace(/,/g, ''));
          if (!Number.isFinite(n)) return void ctx.addIssue({ code: 'custom', message: 'Enter a number' });
          if (f.kind === 'int' && !Number.isInteger(n)) return void ctx.addIssue({ code: 'custom', message: 'Enter a whole number' });
          if (n < (f.min ?? 0)) ctx.addIssue({ code: 'custom', message: `Minimum is ${f.min ?? 0}` });
          if (f.max !== undefined && n > f.max) ctx.addIssue({ code: 'custom', message: `Maximum is ${f.max}` });
        });
      case 'pincode':
        return z.string().trim().refine((s) => s === '' || PINCODE_RE.test(s), 'Enter a 6-digit pincode');
      case 'date':
        return z.string().trim().superRefine((s, ctx) => {
          if (s === '') return;
          const age = ageOn(s, today);
          if (age === null) return void ctx.addIssue({ code: 'custom', message: 'Enter a valid date' });
          if (age < (f.min ?? 0)) ctx.addIssue({ code: 'custom', message: `You must be at least ${f.min} years old` });
          if (age > (f.max ?? 120)) ctx.addIssue({ code: 'custom', message: 'Check the date of birth' });
        });
    }
  };
  return f.required ? base().pipe(req(`${f.label} is required`)) : base();
}

export type Errors = Record<string, string>;

/** Validates the visible fields of one step. Returns field name -> first message. */
export function validateStep(step: StepDef, v: Values, today?: Date): Errors {
  const errs: Errors = {};
  for (const f of step.fields) {
    if (!visible(f, v)) continue;
    const r = fieldSchema(f, today).safeParse(v[f.name] ?? '');
    if (!r.success) errs[f.name] = r.error.issues[0]?.message ?? 'Check this answer';
  }
  return errs;
}

const num = (s: string): number => Number(s.replace(/,/g, ''));

/** One field's answer in API form, or undefined when blank. */
export function fieldValue(f: FieldDef, raw: string): string | number | boolean | undefined {
  const s = (raw ?? '').trim();
  if (s === '') return undefined;
  switch (f.kind) {
    case 'rupees': { const r = parseRupees(s); return r === null ? undefined : rupeesToMinor(r); }
    case 'years': return Math.round(num(s) * 12);
    case 'percent': return Math.round(num(s) * 100);
    case 'int': return num(s);
    case 'radio':
    case 'select':
      return f.boolean ? s === 'YES' : f.number ? Number(s) : s;
    default: return s;
  }
}

/** Builds the exact POST /eligibility `profile` from the form values. Blank optional answers are omitted. */
export function toProfile(cat: CategoryDef, v: Values): Record<string, unknown> {
  const profile: Record<string, unknown> = { categoryKey: cat.key };
  const details: Record<string, string | number | boolean> = {};
  for (const step of stepsFor(cat))
    for (const f of step.fields) {
      if (!visible(f, v)) continue;
      const val = fieldValue(f, v[f.name] ?? '');
      if (val === undefined) continue;
      if (f.to.startsWith('details.')) details[f.to.slice(8)] = val;
      else profile[f.to] = val;
    }
  if (cat.amountFrom === 'outstanding' && typeof profile.currentOutstandingMinor === 'number') profile.amountMinor = profile.currentOutstandingMinor;
  if (Object.keys(details).length) profile.details = details;
  return profile;
}

/** The state-agnostic list of every answer-bearing field name for a category (used to prune stale saved drafts). */
export const fieldNames = (cat: CategoryDef): string[] => stepsFor(cat).flatMap((s) => s.fields.map((f) => f.name));
