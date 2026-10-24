import { z } from 'zod';
import { parseNumeric, toPaise } from '../calc/lib';

/** Mirrors the backend CreateLeadDto + LeadsService phone normalisation. */
export const PHONE_RE = /^[+0-9][0-9 ()-]{7,17}$/;
export const CLICK_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
export const PROMO_RE = /^[A-Za-z0-9_-]{3,32}$/;
export const IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const MAX_AMOUNT_MINOR = 1_000_000_000_000;

/** Returns the 10-digit Indian mobile or null. Strips spaces/()-, optional "+", optional 91 or 0 prefix. */
export function normalizeIndianMobile(input: string): string | null {
  let s = input.replace(/[\s()-]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (/^91\d{10}$/.test(s)) s = s.slice(2);
  else if (/^0\d{10}$/.test(s)) s = s.slice(1);
  return /^[6-9]\d{9}$/.test(s) ? s : null;
}

const emailOk = (v: string) => z.email().safeParse(v).success;

export const leadFormSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name (at least 2 characters)').max(100, 'Name must be 100 characters or fewer'),
  phone: z.string().trim()
    .regex(PHONE_RE, 'Enter a valid mobile number')
    .refine((p) => normalizeIndianMobile(p) !== null, 'Enter a valid 10-digit Indian mobile number'),
  email: z.string().trim().refine((v) => v === '' || (v.length <= 254 && emailOk(v)), 'Enter a valid email address'),
  city: z.string().trim().refine((v) => v === '' || (v.length >= 2 && v.length <= 80), 'City must be 2 to 80 characters'),
  /** Rupees, as typed. Converted to integer paise on submit. */
  requestedAmount: z.string().trim().refine((v) => {
    if (v === '') return true;
    const n = parseNumeric(v); if (n === null) return false;
    const p = toPaise(n); return p !== null && p >= 1 && p <= MAX_AMOUNT_MINOR;
  }, 'Enter an amount between ₹0.01 and ₹1,000 crore'),
  promoCode: z.string().trim().refine((v) => v === '' || PROMO_RE.test(v), 'Promo code must be 3-32 letters, numbers, - or _'),
});
export type LeadFormValues = z.infer<typeof leadFormSchema>;

export interface ConsentChoice { purpose: string; version: number; granted: boolean }
export interface LeadTarget { productSlug?: string; categoryKey?: string }

export interface LeadRequestBody {
  productSlug?: string; categoryKey?: string; name: string; phone: string; email?: string; city?: string;
  requestedAmountMinor?: number; consents: ConsentChoice[]; clickId?: string; promoCode?: string; landingPage?: string;
}

/** Build the exact POST /leads payload. Empty optionals are omitted (the API rejects unknown/invalid fields). */
export function buildLeadBody(v: LeadFormValues, target: LeadTarget, consents: ConsentChoice[], extras: { clickId?: string; landingPage?: string } = {}): LeadRequestBody {
  const body: LeadRequestBody = { name: v.name.trim(), phone: v.phone.trim(), consents };
  if (target.productSlug) body.productSlug = target.productSlug; else if (target.categoryKey) body.categoryKey = target.categoryKey;
  if (v.email.trim()) body.email = v.email.trim();
  if (v.city.trim()) body.city = v.city.trim();
  if (v.requestedAmount.trim()) { const n = parseNumeric(v.requestedAmount); const p = n === null ? null : toPaise(n); if (p !== null) body.requestedAmountMinor = p; }
  if (v.promoCode.trim()) body.promoCode = v.promoCode.trim();
  if (extras.clickId && CLICK_ID_RE.test(extras.clickId)) body.clickId = extras.clickId;
  if (extras.landingPage && /^\/[A-Za-z0-9\-._~/%]{0,200}$/.test(extras.landingPage)) body.landingPage = extras.landingPage;
  return body;
}

/** Stable JSON (sorted keys) so key reuse is independent of property order. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${stableStringify(x)}`).join(',')}}`;
  return JSON.stringify(v);
}

/** One Idempotency-Key per distinct body: stable across retries of an unchanged body, regenerated when the body changes. */
export class IdempotencyKeys {
  private lastBody: string | null = null;
  private key: string | null = null;
  constructor(private readonly gen: () => string = () => crypto.randomUUID()) {}
  keyFor(body: unknown): string {
    const s = stableStringify(body);
    if (this.key === null || s !== this.lastBody) { this.key = this.gen(); this.lastBody = s; }
    return this.key;
  }
  reset() { this.key = null; this.lastBody = null; }
}
