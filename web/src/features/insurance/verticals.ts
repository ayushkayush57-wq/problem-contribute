import { z } from 'zod';
import type { Vertical } from './types';

/**
 * Declarative quote forms (PRD 8.3). Each vertical is a list of steps; each step has fields (rendered by
 * StepFields) and a zod schema over the form values. `toRequest` maps form values (strings, as typed) to the
 * API's canonical request. The server validates again with its own strict schema.
 */
export type Values = Record<string, unknown>;
export interface Option { value: string; label: string }
type Base = { name: string; label: string; hint?: string; showIf?: (v: Values) => boolean };
export type FieldDef =
  | (Base & { kind: 'text' | 'number' | 'date' | 'tel'; inputMode?: 'numeric' | 'decimal' | 'text'; autoComplete?: string; placeholder?: string; maxLength?: number })
  | (Base & { kind: 'select'; options: Option[] })
  | (Base & { kind: 'radio'; options: Option[] })
  | (Base & { kind: 'checks'; options: Option[] })
  | (Base & { kind: 'toggle' })
  | { kind: 'members' | 'ped' | 'travellers'; name: string; label: string; showIf?: (v: Values) => boolean }
  | { kind: 'reg'; name: string; label: string; showIf?: (v: Values) => boolean };
export interface StepDef { id: string; title: string; blurb?: string; fields: FieldDef[]; schema: z.ZodType<unknown> }
export interface VerticalDef {
  key: Vertical;
  title: string;
  blurb: string;
  category: string;
  steps: StepDef[];
  defaults: () => Values;
  toRequest: (v: Values) => object;
}

// ───────────── shared helpers ─────────────
export const parseRupees = (s: unknown): number | null => {
  if (typeof s !== 'string' && typeof s !== 'number') return null;
  const t = String(s).replace(/[,\s₹]/g, '');
  const n = t === '' ? NaN : Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const paise = (s: unknown): number => Math.round((parseRupees(s) ?? 0) * 100);
const rupees = (label: string, min: number, max: number) =>
  z.string().trim().refine((s) => { const n = parseRupees(s); return n !== null && n >= min && n <= max; }, `${label} must be between ₹${min.toLocaleString('en-IN')} and ₹${max.toLocaleString('en-IN')}`);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date').refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), 'Enter a valid date');
const PIN = z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Enter a valid 6-digit pincode');
const REG = /^(?:[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$/;
export const normaliseReg = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();
const today = () => new Date().toISOString().slice(0, 10);
export const ageFromDob = (dob: string, now = new Date()): number => {
  const d = new Date(`${dob}T00:00:00Z`);
  let a = now.getUTCFullYear() - d.getUTCFullYear();
  const m = now.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) a--;
  return a;
};
const GENDERS: Option[] = [{ value: 'M', label: 'Male' }, { value: 'F', label: 'Female' }, { value: 'O', label: 'Other' }];
const COVER_OPTIONS = (vals: [number, string][]): Option[] => vals.map(([r, l]) => ({ value: String(r), label: l }));

// ───────────── health ─────────────
export interface Member { relation: string; age: string; gender: string; preExisting: string[] }
export const RELATIONS: Option[] = [{ value: 'self', label: 'Self' }, { value: 'spouse', label: 'Spouse' }, { value: 'son', label: 'Son' }, { value: 'daughter', label: 'Daughter' }, { value: 'father', label: 'Father' }, { value: 'mother', label: 'Mother' }];
export const PED_OPTIONS: Option[] = [{ value: 'diabetes', label: 'Diabetes' }, { value: 'hypertension', label: 'High blood pressure' }, { value: 'heart_disease', label: 'Heart disease' }, { value: 'asthma', label: 'Asthma' }, { value: 'thyroid', label: 'Thyroid' }, { value: 'cancer', label: 'Cancer' }, { value: 'kidney_disease', label: 'Kidney disease' }, { value: 'other', label: 'Other condition' }];
const memberSchema = z.object({
  relation: z.string().min(1),
  age: z.string().trim().refine((s) => /^\d{1,2}$/.test(s), 'Enter age in years'),
  gender: z.enum(['M', 'F', 'O'], 'Select gender'),
  preExisting: z.array(z.string()),
});
const membersSchema = z.array(memberSchema).min(1, 'Add at least one member').max(8)
  .superRefine((ms, ctx) => {
    if (!ms.some((m) => Number(m.age) >= 18)) ctx.addIssue({ code: 'custom', message: 'At least one adult (18+) is required' });
    for (const r of ['self', 'spouse', 'father', 'mother']) if (ms.filter((m) => m.relation === r).length > 1) ctx.addIssue({ code: 'custom', message: `Only one ${r} can be added` });
  });

const health: VerticalDef = {
  key: 'health', title: 'Health insurance', category: 'health_insurance', blurb: 'Compare family floater and individual health plans.',
  defaults: () => ({ members: [{ relation: 'self', age: '', gender: '', preExisting: [] }], pincode: '', sumInsured: '1000000', policyStructure: 'floater' }),
  steps: [
    { id: 'members', title: 'Who needs cover?', blurb: 'Add everyone to be insured with their age and gender.', fields: [{ kind: 'members', name: 'members', label: 'Members' }], schema: z.object({ members: membersSchema }) },
    { id: 'cover', title: 'Where and how much?', fields: [
      { kind: 'text', name: 'pincode', label: 'Pincode', inputMode: 'numeric', maxLength: 6, autoComplete: 'postal-code', hint: 'Premiums depend on where you live.' },
      { kind: 'select', name: 'sumInsured', label: 'Sum insured', options: COVER_OPTIONS([[300000, '₹3 lakh'], [500000, '₹5 lakh'], [1000000, '₹10 lakh'], [2500000, '₹25 lakh'], [5000000, '₹50 lakh'], [10000000, '₹1 crore']]) },
      { kind: 'radio', name: 'policyStructure', label: 'Policy type', options: [{ value: 'floater', label: 'Family floater (shared cover)' }, { value: 'individual', label: 'Individual (each member has own cover)' }] },
    ], schema: z.object({ pincode: PIN, sumInsured: z.string().min(1), policyStructure: z.enum(['floater', 'individual']) }) },
    { id: 'conditions', title: 'Existing conditions', blurb: 'Select any condition a member already has. This changes eligibility and price; answering honestly avoids claim problems later.', fields: [{ kind: 'ped', name: 'members', label: 'Pre-existing conditions' }], schema: z.object({ members: z.array(memberSchema) }) },
  ],
  toRequest: (v) => ({
    members: (v.members as Member[]).map((m) => ({ relation: m.relation, age: Number(m.age), gender: m.gender, preExisting: m.preExisting })),
    pincode: String(v.pincode).trim(), sumInsuredMinor: paise(v.sumInsured), policyStructure: v.policyStructure,
  }),
};

// ───────────── term ─────────────
const term: VerticalDef = {
  key: 'term', title: 'Term life insurance', category: 'term_insurance', blurb: 'Pure protection for your family, priced on your age and habits.',
  defaults: () => ({ dob: '', gender: '', smoker: 'no', income: '', education: 'graduate', occupation: 'salaried', cover: '10000000', termYears: '30', paymentType: 'regular' }),
  steps: [
    { id: 'about', title: 'About you', fields: [
      { kind: 'date', name: 'dob', label: 'Date of birth', autoComplete: 'bday', hint: 'Term cover is available for ages 18 to 65.' },
      { kind: 'radio', name: 'gender', label: 'Gender', options: GENDERS },
      { kind: 'radio', name: 'smoker', label: 'Do you smoke or use tobacco?', options: [{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }] },
    ], schema: z.object({ dob: isoDate.refine((s) => { const a = ageFromDob(s); return a >= 18 && a <= 65; }, 'Term cover is available between ages 18 and 65'), gender: z.enum(['M', 'F', 'O'], 'Select gender'), smoker: z.enum(['yes', 'no']) }) },
    { id: 'work', title: 'Income and work', blurb: 'Insurers use income to decide how much cover you qualify for.', fields: [
      { kind: 'number', name: 'income', label: 'Annual income (₹)', inputMode: 'numeric', hint: 'Before tax.' },
      { kind: 'select', name: 'education', label: 'Education', options: [{ value: 'below_graduate', label: 'Below graduate' }, { value: 'graduate', label: 'Graduate' }, { value: 'postgraduate', label: 'Postgraduate' }, { value: 'doctorate', label: 'Doctorate' }] },
      { kind: 'select', name: 'occupation', label: 'Occupation', options: [{ value: 'salaried', label: 'Salaried' }, { value: 'self_employed', label: 'Self-employed' }, { value: 'business', label: 'Business owner' }, { value: 'professional', label: 'Professional' }, { value: 'other', label: 'Other' }] },
    ], schema: z.object({ income: rupees('Annual income', 100000, 5_000_000_000), education: z.string().min(1), occupation: z.string().min(1) }) },
    { id: 'cover', title: 'Cover you want', fields: [
      { kind: 'select', name: 'cover', label: 'Life cover', options: COVER_OPTIONS([[2500000, '₹25 lakh'], [5000000, '₹50 lakh'], [10000000, '₹1 crore'], [20000000, '₹2 crore'], [50000000, '₹5 crore']]) },
      { kind: 'number', name: 'termYears', label: 'Cover till / policy term (years)', inputMode: 'numeric', hint: 'For example 30 years.' },
      { kind: 'radio', name: 'paymentType', label: 'How do you want to pay?', options: [{ value: 'regular', label: 'Regular (every year for the whole term)' }, { value: 'limited', label: 'Limited pay' }, { value: 'single', label: 'Single payment' }] },
    ], schema: z.object({ cover: z.string().min(1), termYears: z.string().refine((s) => /^\d{1,2}$/.test(s) && Number(s) >= 5 && Number(s) <= 60, 'Term must be 5 to 60 years'), paymentType: z.enum(['regular', 'limited', 'single']) }) },
  ],
  toRequest: (v) => ({
    dob: v.dob, gender: v.gender, smoker: v.smoker === 'yes', annualIncomeMinor: paise(v.income), education: v.education, occupation: v.occupation,
    coverMinor: paise(v.cover), termYears: Number(v.termYears), paymentType: v.paymentType,
  }),
};

// ───────────── motor ─────────────
export const MOTOR_ADDON_OPTIONS: Option[] = [{ value: 'zero_dep', label: 'Zero depreciation' }, { value: 'engine_protect', label: 'Engine protect' }, { value: 'return_to_invoice', label: 'Return to invoice' }, { value: 'consumables', label: 'Consumables' }, { value: 'roadside_assistance', label: 'Roadside assistance' }, { value: 'key_replacement', label: 'Key replacement' }, { value: 'ncb_protect', label: 'NCB protect' }, { value: 'passenger_cover', label: 'Passenger cover' }];
const thisYear = new Date().getFullYear();
function motor(key: 'car' | 'two_wheeler'): VerticalDef {
  const car = key === 'car';
  return {
    key, title: car ? 'Car insurance' : 'Two-wheeler insurance', category: car ? 'car_insurance' : 'two_wheeler_insurance', blurb: car ? 'Renew or buy comprehensive and third-party car cover.' : 'Renew or buy cover for your bike or scooter.',
    defaults: () => ({ registrationNumber: '', make: '', model: '', variant: '', registrationYear: String(thisYear - 3), city: '', hasPrevious: 'yes', ncbPercent: '0', expiryDate: '', claimLastYear: 'no', planType: 'comprehensive', idvMode: 'recommended', idvCustom: '', addOns: [], ownerDriverPa: true, ownershipTransfer: false }),
    steps: [
      { id: 'vehicle', title: car ? 'Your car' : 'Your vehicle', blurb: 'Enter the registration number to fetch details, or fill them in yourself.', fields: [
        { kind: 'reg', name: 'registrationNumber', label: 'Registration number' },
        { kind: 'text', name: 'make', label: 'Make', maxLength: 60 }, { kind: 'text', name: 'model', label: 'Model', maxLength: 60 }, { kind: 'text', name: 'variant', label: 'Variant', maxLength: 80 },
        { kind: 'number', name: 'registrationYear', label: 'Registration year', inputMode: 'numeric' }, { kind: 'text', name: 'city', label: 'City of registration', maxLength: 80, autoComplete: 'address-level2' },
      ], schema: z.object({ registrationNumber: z.string().transform(normaliseReg).pipe(z.string().regex(REG, 'Enter a valid registration number, e.g. KA01AB1234')), make: z.string().trim().min(1, 'Enter the make'), model: z.string().trim().min(1, 'Enter the model'), variant: z.string().trim().min(1, 'Enter the variant'), registrationYear: z.string().refine((s) => /^\d{4}$/.test(s) && Number(s) >= 1995 && Number(s) <= thisYear, `Enter a year between 1995 and ${thisYear}`), city: z.string().trim().min(1, 'Enter the city') }) },
      { id: 'previous', title: 'Previous policy', blurb: 'Your no-claim bonus can lower the premium.', fields: [
        { kind: 'radio', name: 'hasPrevious', label: 'Do you have a previous policy?', options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No / new vehicle' }] },
        { kind: 'select', name: 'ncbPercent', label: 'No-claim bonus earned', options: ['0', '20', '25', '35', '45', '50'].map((p) => ({ value: p, label: `${p}%` })), showIf: (v) => v.hasPrevious === 'yes' },
        { kind: 'date', name: 'expiryDate', label: 'Previous policy expiry date', showIf: (v) => v.hasPrevious === 'yes' },
        { kind: 'radio', name: 'claimLastYear', label: 'Did you claim in the last policy year?', options: [{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }], showIf: (v) => v.hasPrevious === 'yes' },
      ], schema: z.object({ hasPrevious: z.enum(['yes', 'no']), ncbPercent: z.string(), expiryDate: z.string(), claimLastYear: z.string() }).superRefine((v, ctx) => { if (v.hasPrevious === 'yes' && !isoDate.safeParse(v.expiryDate).success) ctx.addIssue({ code: 'custom', path: ['expiryDate'], message: 'Enter the expiry date of your previous policy' }); }) },
      { id: 'cover', title: 'Cover and add-ons', fields: [
        { kind: 'select', name: 'planType', label: 'Plan type', options: [{ value: 'comprehensive', label: 'Comprehensive (own damage + third party)' }, { value: 'third_party', label: 'Third-party only' }, { value: 'own_damage', label: 'Own damage only' }] },
        { kind: 'select', name: 'idvMode', label: 'Insured declared value (IDV)', options: [{ value: 'recommended', label: 'Recommended' }, { value: 'lowest', label: 'Lowest (cheaper premium, lower payout)' }, { value: 'highest', label: 'Highest (higher premium, higher payout)' }, { value: 'custom', label: 'I will enter my own' }] },
        { kind: 'number', name: 'idvCustom', label: 'Your IDV (₹)', inputMode: 'numeric', showIf: (v) => v.idvMode === 'custom' },
        { kind: 'checks', name: 'addOns', label: 'Add-ons you want priced in', options: MOTOR_ADDON_OPTIONS, hint: 'You can change add-ons on the results page and the price updates.' },
        { kind: 'toggle', name: 'ownerDriverPa', label: 'Include owner-driver personal accident cover (mandatory unless you already hold one)' },
        { kind: 'toggle', name: 'ownershipTransfer', label: 'This vehicle was bought second-hand (ownership transfer)' },
      ], schema: z.object({ planType: z.string(), idvMode: z.string(), idvCustom: z.string(), addOns: z.array(z.string()) }).superRefine((v, ctx) => { if (v.idvMode === 'custom' && parseRupees(v.idvCustom) === null) ctx.addIssue({ code: 'custom', path: ['idvCustom'], message: 'Enter your IDV in rupees' }); }) },
    ],
    toRequest: (v) => ({
      registrationNumber: normaliseReg(String(v.registrationNumber)), make: String(v.make).trim(), model: String(v.model).trim(), variant: String(v.variant).trim(),
      registrationYear: Number(v.registrationYear), city: String(v.city).trim(), planType: v.planType,
      previousPolicy: v.hasPrevious === 'yes' ? { ncbPercent: Number(v.ncbPercent), expiryDate: v.expiryDate, claimLastYear: v.claimLastYear === 'yes' } : null,
      idv: v.idvMode === 'custom' ? { mode: 'custom', customMinor: paise(v.idvCustom) } : { mode: v.idvMode },
      addOns: v.addOns, ownerDriverPa: v.ownerDriverPa === true, ownershipTransfer: v.ownershipTransfer === true,
    }),
  };
}

// ───────────── travel ─────────────
export const ACTIVITY_OPTIONS: Option[] = [{ value: 'adventure_sports', label: 'Adventure sports' }, { value: 'winter_sports', label: 'Winter sports / skiing' }, { value: 'scuba_diving', label: 'Scuba diving' }, { value: 'trekking', label: 'High-altitude trekking' }];
const travel: VerticalDef = {
  key: 'travel', title: 'Travel insurance', category: 'travel_insurance', blurb: 'Medical and trip cover for international and domestic travel.',
  defaults: () => ({ destinations: '', startDate: '', endDate: '', tripType: 'single', travellers: [{ age: '' }], medicalCoverUsd: '100000', activities: [] }),
  steps: [
    { id: 'trip', title: 'Your trip', fields: [
      { kind: 'text', name: 'destinations', label: 'Destination(s)', hint: 'Separate several with commas, e.g. France, Italy.', maxLength: 200 },
      { kind: 'date', name: 'startDate', label: 'Start date' }, { kind: 'date', name: 'endDate', label: 'Return date' },
      { kind: 'radio', name: 'tripType', label: 'Trip type', options: [{ value: 'single', label: 'Single trip' }, { value: 'annual_multi', label: 'Annual multi-trip' }] },
    ], schema: z.object({ destinations: z.string().trim().min(2, 'Enter at least one destination'), startDate: isoDate.refine((s) => s >= today(), 'Start date cannot be in the past'), endDate: isoDate, tripType: z.string() }).superRefine((v, ctx) => {
      if (isoDate.safeParse(v.startDate).success && isoDate.safeParse(v.endDate).success) {
        const d = (Date.parse(v.endDate) - Date.parse(v.startDate)) / 86_400_000 + 1;
        if (d < 1) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Return date must be on or after the start date' });
        if (d > 365) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'A trip can be at most 365 days' });
      }
    }) },
    { id: 'travellers', title: 'Who is travelling?', fields: [{ kind: 'travellers', name: 'travellers', label: 'Travellers' }], schema: z.object({ travellers: z.array(z.object({ age: z.string().refine((s) => /^\d{1,2}$/.test(s), 'Enter age in years') })).min(1).max(10) }) },
    { id: 'cover', title: 'Cover and activities', fields: [
      { kind: 'select', name: 'medicalCoverUsd', label: 'Medical cover', options: [{ value: '50000', label: 'USD 50,000' }, { value: '100000', label: 'USD 100,000' }, { value: '250000', label: 'USD 250,000' }, { value: '500000', label: 'USD 500,000' }] },
      { kind: 'checks', name: 'activities', label: 'Planned activities', options: ACTIVITY_OPTIONS, hint: 'Leave empty if none. Risky activities raise the premium and may need a special plan.' },
    ], schema: z.object({ medicalCoverUsd: z.string(), activities: z.array(z.string()) }) },
  ],
  toRequest: (v) => ({
    destinations: String(v.destinations).split(',').map((s) => s.trim()).filter(Boolean), startDate: v.startDate, endDate: v.endDate,
    travellers: (v.travellers as { age: string }[]).map((t) => ({ age: Number(t.age) })), tripType: v.tripType, medicalCoverUsd: Number(v.medicalCoverUsd), activities: v.activities,
  }),
};

export const VERTICAL_DEFS: Record<Vertical, VerticalDef> = { health, term, car: motor('car'), two_wheeler: motor('two_wheeler'), travel };

/** Contact + consent step shared by all verticals. */
export const contactSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name').max(100),
  mobile: z.string().trim().refine((s) => /^(?:\+?91|0)?[6-9]\d{9}$/.test(s.replace(/[\s()-]/g, '')), 'Enter a valid 10-digit Indian mobile number'),
  email: z.string().trim().refine((s) => s === '' || z.email().safeParse(s).success, 'Enter a valid email address'),
});

/** Runs a step schema and returns a field-name -> message map (first message per field). */
export function validateStep(schema: z.ZodType<unknown>, values: Values): Record<string, string> {
  const r = schema.safeParse(values);
  if (r.success) return {};
  const out: Record<string, string> = {};
  for (const i of r.error.issues) {
    const k = i.path.map(String).join('.') || '_';
    out[k] ??= i.message;
  }
  return out;
}
