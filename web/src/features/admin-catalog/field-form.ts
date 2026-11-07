/**
 * Metadata-driven form helpers: converts between API values (paise ints, bps ints, string[]) and the strings an
 * input holds, and back again with validation. The field metadata comes from GET /admin/product-categories/:id/field-schema,
 * the same source the public pages use for labels.
 */
import { bpsToPercentText, intOrNull, paiseToRupeeText, percentToBps, rupeesToPaiseInt } from './convert';
import type { CategoryFieldSchema, FieldDef, FieldSection } from './types';

export type FieldValue = string | string[];
export type FormErrors = Record<string, string>;
const MONEY_MAX = 10_000_000_000_000;

export const isOptionList = (d: FieldDef): boolean => d.type === 'list' && !!d.options?.length;
export const allFields = (s: CategoryFieldSchema | null | undefined): FieldDef[] => (s?.sections ?? []).flatMap((x) => x.fields);
export const sectionsFor = (s: CategoryFieldSchema | null | undefined, target: FieldSection['target']): FieldSection[] => (s?.sections ?? []).filter((x) => x.target === target);

const lines = (v: string): string[] => v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

/** API value -> what the input shows. */
export function toFormValue(d: FieldDef, v: unknown): FieldValue {
  if (v === null || v === undefined) return isOptionList(d) ? [] : '';
  switch (d.type) {
    case 'money': return paiseToRupeeText(v as string | number);
    case 'percent': return bpsToPercentText(v as number | string);
    case 'bool': return v === true ? 'true' : v === false ? 'false' : '';
    case 'list':
      if (d.key === 'addOns' && Array.isArray(v)) return (v as unknown[]).map((x) => (x && typeof x === 'object' ? String((x as Record<string, unknown>).label ?? (x as Record<string, unknown>).name ?? '') : String(x))).filter(Boolean).join('\n');
      if (isOptionList(d)) return Array.isArray(v) ? v.map(String) : [];
      return Array.isArray(v) ? v.map(String).join('\n') : '';
    case 'intlist': return Array.isArray(v) ? v.map(String).join(', ') : '';
    case 'date': return typeof v === 'string' ? v.slice(0, 10) : '';
    default: return String(v);
  }
}

/** Form string -> API value. `undefined` = leave out. Pushes a message to `errs[path]` when invalid. */
export function fromFormValue(d: FieldDef, raw: FieldValue | undefined, errs: FormErrors, path: string): unknown {
  const text = typeof raw === 'string' ? raw : '';
  const bad = (m: string) => { errs[path] = `${d.label}: ${m}`; return undefined; };
  switch (d.type) {
    case 'money': {
      const v = rupeesToPaiseInt(text);
      if (v === null) return undefined;
      if (Number.isNaN(v)) return bad('enter rupees, up to 2 decimals');
      return v > (d.max ?? MONEY_MAX) ? bad('too large') : v;
    }
    case 'percent': {
      const v = percentToBps(text);
      if (v === null) return undefined;
      if (Number.isNaN(v)) return bad('enter a percent, up to 2 decimals');
      const max = d.max ?? 10000;
      return v > max || v < (d.min ?? 0) ? bad(`must be between ${(d.min ?? 0) / 100}% and ${max / 100}%`) : v;
    }
    case 'int': {
      const v = intOrNull(text);
      if (v === null) return undefined;
      if (Number.isNaN(v)) return bad('enter a whole number');
      return v < (d.min ?? 0) || v > (d.max ?? 1_000_000) ? bad(`must be between ${d.min ?? 0} and ${d.max ?? 1_000_000}`) : v;
    }
    case 'bool': return text === 'true' ? true : text === 'false' ? false : undefined;
    case 'enum': return text === '' ? undefined : text;
    case 'list': {
      if (isOptionList(d)) { const a = Array.isArray(raw) ? raw : []; return a.length ? a : undefined; }
      const l = lines(text);
      if (d.key === 'addOns') return l.length ? l.map((label) => ({ label })) : undefined;
      if (l.length > 60) return bad('at most 60 entries');
      return l.length ? l : undefined;
    }
    case 'intlist': {
      const parts = text.split(/[,\s]+/).filter(Boolean);
      if (!parts.length) return undefined;
      if (parts.some((x) => !/^\d{1,3}$/.test(x))) return bad('whole numbers separated by commas');
      return parts.map(Number);
    }
    case 'url': {
      const t = text.trim();
      if (!t) return undefined;
      return /^https:\/\/\S+\.\S+$/i.test(t) ? t : bad('must be an https:// URL');
    }
    case 'date': {
      const t = text.trim();
      if (!t) return undefined;
      return Number.isNaN(new Date(t).getTime()) ? bad('invalid date') : new Date(t).toISOString();
    }
    case 'textarea': { const t = text.trim(); return t ? (t.length > 3000 ? bad('at most 3000 characters') : t) : undefined; }
    default: { const t = text.trim(); return t ? (t.length > 300 ? bad('at most 300 characters') : t) : undefined; }
  }
}

/** Initial form state for every field of a target (core `loan`/`insurance` block or `categoryDetails`). */
export function blockToForm(fields: FieldDef[], block: Record<string, unknown> | null | undefined): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {};
  for (const d of fields) out[d.key] = toFormValue(d, block?.[d.key]);
  return out;
}

/** Collects typed values for the given fields. Keys with no value are omitted. */
export function formToBlock(fields: FieldDef[], values: Record<string, FieldValue> | undefined, errs: FormErrors, prefix: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of fields) {
    const v = fromFormValue(d, values?.[d.key], errs, `${prefix}.${d.key}`);
    if (v !== undefined) out[d.key] = v;
  }
  return out;
}

/** Required (publish-time) fields that are empty, for the client-side checklist. */
export function missingRequiredFields(schema: CategoryFieldSchema | null | undefined, core: Record<string, unknown> | null | undefined, details: Record<string, unknown> | null | undefined): string[] {
  const out: string[] = [];
  for (const s of schema?.sections ?? []) {
    const src = s.target === 'categoryDetails' ? details : core;
    for (const d of s.fields) {
      const v = src?.[d.key];
      const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
      if (d.required && empty && d.key !== 'loanType' && d.key !== 'policyType') out.push(d.label);
    }
  }
  return out;
}
