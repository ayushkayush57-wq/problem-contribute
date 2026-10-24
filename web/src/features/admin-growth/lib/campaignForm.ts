import { z } from 'zod';
import { minorToRupeesInput, rupeesToMinor } from './converters';
import type { Campaign } from '../types';

const optInt = (min: number, max: number, label: string) => z.string().trim().refine((v) => v === '' || (/^\d+$/.test(v) && Number(v) >= min && Number(v) <= max), `${label} must be a whole number from ${min} to ${max}`);

export const campaignSchema = z.object({
  code: z.string().trim(),
  name: z.string().trim().min(3, 'At least 3 characters').max(150, 'At most 150 characters'),
  description: z.string().max(3000, 'At most 3000 characters'),
  startsAt: z.string().min(1, 'Start is required'),
  endsAt: z.string().min(1, 'End is required'),
  geo: z.string(),
  audience: z.string().max(500, 'At most 500 characters'),
  requiresContentApproval: z.boolean(),
  attributionWindowDays: optInt(1, 365, 'Window'),
  attributionModel: z.enum(['FIRST_TOUCH', 'LAST_TOUCH']),
  qualifyingEvent: z.enum(['LEAD', 'QUALIFIED_LEAD', 'APPLICATION', 'PARTNER_CONFIRMED', 'DISBURSED_OR_ISSUED']),
  budget: z.string().trim().refine((v) => { if (v === '') return true; const m = rupeesToMinor(v); return m !== null && m >= 0 && m <= 1e12; }, 'Enter rupees like 500000 or 500000.50 (max ₹10,000,000,000)'),
  maxConversions: optInt(1, 1e7, 'Max conversions'),
  dailyConversionCap: optInt(1, 1e6, 'Daily cap'),
  promoTerms: z.string().max(5000, 'At most 5000 characters'),
  complianceNotes: z.string().max(5000, 'At most 5000 characters'),
});
export type CampaignFormValues = z.infer<typeof campaignSchema>;

export const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,30}$/;

/** Cross-field checks that zod object-level refine would hide behind field errors. */
export function crossFieldErrors(v: CampaignFormValues, mode: 'create' | 'edit'): Partial<Record<keyof CampaignFormValues, string>> {
  const e: Partial<Record<keyof CampaignFormValues, string>> = {};
  if (mode === 'create' && !CODE_RE.test(v.code)) e.code = 'Use 3–31 characters: A–Z, 0–9, "_" or "-", starting with a letter or digit. Cannot be changed later.';
  const s = new Date(v.startsAt); const en = new Date(v.endsAt);
  if (v.startsAt && Number.isNaN(s.getTime())) e.startsAt = 'Invalid date';
  if (v.endsAt && Number.isNaN(en.getTime())) e.endsAt = 'Invalid date';
  if (!e.startsAt && !e.endsAt && v.startsAt && v.endsAt && en <= s) e.endsAt = 'End must be after start';
  return e;
}

/** Local datetime-local value <-> ISO. */
export const toLocalInput = (iso: string): string => {
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const fromLocalInput = (v: string): string => new Date(v).toISOString();

export function campaignToForm(c: Campaign): CampaignFormValues {
  return {
    code: c.code, name: c.name, description: c.description ?? '', startsAt: toLocalInput(c.startsAt), endsAt: toLocalInput(c.endsAt), geo: c.geo.join(', '), audience: c.audience ?? '',
    requiresContentApproval: c.requiresContentApproval, attributionWindowDays: String(c.attributionWindowDays), attributionModel: c.attributionModel, qualifyingEvent: c.qualifyingEvent,
    budget: minorToRupeesInput(c.budgetMinor), maxConversions: c.maxConversions?.toString() ?? '', dailyConversionCap: c.dailyConversionCap?.toString() ?? '', promoTerms: c.promoTerms ?? '', complianceNotes: c.complianceNotes ?? '',
  };
}
export const emptyCampaignForm = (): CampaignFormValues => ({
  code: '', name: '', description: '', startsAt: '', endsAt: '', geo: '', audience: '', requiresContentApproval: false, attributionWindowDays: '30', attributionModel: 'LAST_TOUCH', qualifyingEvent: 'PARTNER_CONFIRMED',
  budget: '', maxConversions: '', dailyConversionCap: '', promoTerms: '', complianceNotes: '',
});

/** Request body. Edit mode omits `code`/`audience` (PATCH rejects them) and empty optional fields (null is unsupported). */
export function campaignToBody(v: CampaignFormValues, mode: 'create' | 'edit'): Record<string, unknown> {
  const b: Record<string, unknown> = {
    name: v.name.trim(), startsAt: fromLocalInput(v.startsAt), endsAt: fromLocalInput(v.endsAt), requiresContentApproval: v.requiresContentApproval,
    attributionModel: v.attributionModel, qualifyingEvent: v.qualifyingEvent,
  };
  if (mode === 'create') { b.code = v.code.trim(); if (v.audience.trim()) b.audience = v.audience.trim(); }
  if (v.description.trim()) b.description = v.description.trim();
  const geo = v.geo.split(',').map((g) => g.trim()).filter(Boolean); if (geo.length) b.geo = geo;
  if (v.attributionWindowDays.trim()) b.attributionWindowDays = Number(v.attributionWindowDays);
  if (v.budget.trim()) b.budgetMinor = rupeesToMinor(v.budget);
  if (v.maxConversions.trim()) b.maxConversions = Number(v.maxConversions);
  if (v.dailyConversionCap.trim()) b.dailyConversionCap = Number(v.dailyConversionCap);
  if (v.promoTerms.trim()) b.promoTerms = v.promoTerms.trim();
  if (v.complianceNotes.trim()) b.complianceNotes = v.complianceNotes.trim();
  return b;
}
