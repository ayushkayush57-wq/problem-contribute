import type { RuleModel, RuleTier } from '../types';

/** Decimal-string parsing without floats: "12.5" -> 1250. Returns null when invalid. */
export function rupeesToMinor(input: string): number | null {
  const s = input.trim().replace(/,/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const neg = s.startsWith('-');
  const [w = '0', f = ''] = s.replace('-', '').split('.');
  const n = Number(w) * 100 + Number(f.padEnd(2, '0'));
  return Number.isSafeInteger(n) ? (neg ? -n : n) : null;
}
/** "12.5" (percent) -> 1250 bps (max 2 decimals). */
export function percentToBps(input: string): number | null {
  const s = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [w = '0', f = ''] = s.split('.');
  return Number(w) * 100 + Number(f.padEnd(2, '0'));
}
export const bpsToPercent = (bps: number): string => { const v = (bps / 100).toFixed(2); return v.replace(/\.?0+$/, ''); };
/** paise string -> editable rupee string ("125000" -> "1250"). */
export function minorToRupeesInput(minor: string | null | undefined): string {
  if (minor === null || minor === undefined || !/^-?\d+$/.test(minor)) return '';
  const neg = minor.startsWith('-'); const d = minor.replace('-', '').padStart(3, '0');
  const w = d.slice(0, -2); const f = d.slice(-2);
  return `${neg ? '-' : ''}${w}${f === '00' ? '' : `.${f}`}`;
}

export interface TierDraft { minCount: string; fixed: string; percent: string }

/** Validate and convert tier editor rows. Returns messages (empty = valid) and parsed tiers. */
export function validateTiers(rows: TierDraft[]): { errors: string[]; tiers: RuleTier[] } {
  const errors: string[] = []; const tiers: RuleTier[] = [];
  if (rows.length === 0) errors.push('Add at least one tier.');
  if (rows.length > 20) errors.push('At most 20 tiers are allowed.');
  let prev = 0;
  rows.forEach((r, i) => {
    const label = `Tier ${i + 1}`;
    const min = /^\d+$/.test(r.minCount.trim()) ? Number(r.minCount) : NaN;
    if (!Number.isInteger(min) || min < 1) { errors.push(`${label}: minimum count must be a whole number of at least 1.`); return; }
    if (min <= prev) errors.push(`${label}: minimum count must be greater than the previous tier (${prev}).`);
    prev = Math.max(prev, min);
    const t: RuleTier = { minCount: min };
    if (r.fixed.trim() !== '') { const f = rupeesToMinor(r.fixed); if (f === null || f < 0) errors.push(`${label}: fixed amount must be a rupee value like 150 or 150.50.`); else t.fixedMinor = f; }
    if (r.percent.trim() !== '') { const p = percentToBps(r.percent); if (p === null || p > 10000) errors.push(`${label}: percent must be between 0 and 100.`); else t.percentBps = p; }
    if (t.fixedMinor === undefined && t.percentBps === undefined) errors.push(`${label}: enter a fixed amount, a percent, or both.`);
    tiers.push(t);
  });
  return { errors, tiers };
}

export interface RuleFormValues {
  name: string; trigger: string; model: RuleModel | ''; scopeKind: '' | 'categoryId' | 'productId' | 'campaignId' | 'publisherId'; scopeId: string;
  fixed: string; percent: string; maxPer: string; priority: string; effectiveFrom: string; effectiveTo: string; tiers: TierDraft[];
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toIso = (v: string) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

/** Conditional-required validation per model; returns the exact request body on success. */
export function buildRuleBody(v: RuleFormValues): { errors: Partial<Record<string, string>>; body?: Record<string, unknown> } {
  const errors: Record<string, string> = {};
  if (v.name.trim().length < 3 || v.name.trim().length > 120) errors.name = 'Name must be 3 to 120 characters.';
  if (!v.trigger) errors.trigger = 'Choose a trigger.';
  if (!v.model) errors.model = 'Choose a model.';
  const body: Record<string, unknown> = { name: v.name.trim(), trigger: v.trigger, model: v.model };
  if (v.scopeKind) { if (!UUID.test(v.scopeId.trim())) errors.scopeId = 'Pick or paste a valid id for the scope.'; else body[v.scopeKind] = v.scopeId.trim(); }
  const needFixed = v.model === 'FIXED' || v.model === 'HYBRID';
  const needPct = v.model === 'PERCENT' || v.model === 'HYBRID';
  if (needFixed) { const f = rupeesToMinor(v.fixed); if (f === null || f < 0 || f > 1e11) errors.fixed = 'Enter a fixed amount in rupees (e.g. 250 or 250.50).'; else body.fixedMinor = f; }
  if (needPct) { const p = percentToBps(v.percent); if (p === null || p > 10000) errors.percent = 'Enter a percent between 0 and 100 (max 2 decimals).'; else body.percentBps = p; }
  if (v.model === 'TIERED') { const t = validateTiers(v.tiers); if (t.errors.length) errors.tiers = t.errors.join(' '); else body.tiers = t.tiers; }
  if (v.maxPer.trim() !== '') { const m = rupeesToMinor(v.maxPer); if (m === null || m < 0) errors.maxPer = 'Enter a rupee amount.'; else body.maxPerConversionMinor = m; }
  if (v.priority.trim() !== '') { const p = Number(v.priority); if (!Number.isInteger(p) || p < 1 || p > 10000) errors.priority = 'Priority must be a whole number from 1 to 10000.'; else body.priority = p; }
  const from = v.effectiveFrom ? toIso(v.effectiveFrom) : null;
  if (!from) errors.effectiveFrom = 'Choose a valid effective-from date.'; else body.effectiveFrom = from;
  if (v.effectiveTo) { const to = toIso(v.effectiveTo); if (!to) errors.effectiveTo = 'Invalid date.'; else if (from && to <= from) errors.effectiveTo = 'Must be after effective-from.'; else body.effectiveTo = to; }
  return Object.keys(errors).length ? { errors } : { errors, body };
}
