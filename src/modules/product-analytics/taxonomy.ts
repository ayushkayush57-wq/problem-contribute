/** PRD appendix B event taxonomy, plus `experiment_exposure` (experimentation) which is documented in docs/e16-analytics.md. */
export const EVENT_NAMES = [
  'visit',
  'search',
  'category_view',
  'product_view',
  'compare_add',
  'calculator_use',
  'eligibility_start',
  'otp_sent',
  'otp_verified',
  'consent_given',
  'eligibility_complete',
  'offer_view',
  'offer_select',
  'application_start',
  'kyc_complete',
  'doc_upload',
  'application_submit',
  'partner_status',
  'disbursal',
  'policy_issued',
  'renewal_due',
  'support_contact',
  'complaint',
  'experiment_exposure',
] as const;
export type EventName = (typeof EVENT_NAMES)[number];

/** Funnel order used by the admin report (a subset of the taxonomy that forms a customer journey). */
export const FUNNEL_STEPS: EventName[] = [
  'visit',
  'product_view',
  'eligibility_start',
  'otp_verified',
  'offer_view',
  'offer_select',
  'application_submit',
  'disbursal',
];

/** Property keys that must never be stored, whatever the value. */
export const PII_KEY =
  /(^|_)(phone|mobile|email|mail|name|pan|aadhaar|aadhar|dob|birth|address|otp|token|password|pin|account|card|ifsc|upi|salary|income)(_|$)/i;
const EMAIL_LIKE = /@/;
const LONG_DIGITS = /\d{9,}/;
const SAFE_KEY = /^[a-z][a-z0-9_]{0,31}$/;

/**
 * Props are a flat map of short scalars. Anything that looks like personal data is dropped (never stored), and the
 * number dropped is reported so a client bug is visible without echoing the value.
 */
export function sanitizeProps(input: unknown): {
  props: Record<string, string | number | boolean>;
  dropped: number;
} {
  const props: Record<string, string | number | boolean> = {};
  let dropped = 0;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { props, dropped };
  for (const [k, v] of Object.entries(input as Record<string, unknown>).slice(0, 16)) {
    if (!SAFE_KEY.test(k) || PII_KEY.test(k)) {
      dropped++;
      continue;
    }
    if (typeof v === 'number' && Number.isFinite(v)) props[k] = v;
    else if (typeof v === 'boolean') props[k] = v;
    else if (typeof v === 'string') {
      if (v.length > 64 || EMAIL_LIKE.test(v) || LONG_DIGITS.test(v)) dropped++;
      else props[k] = v;
    } else dropped++;
  }
  return { props, dropped };
}
