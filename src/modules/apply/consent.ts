import { createHash } from 'node:crypto';

/**
 * The consent line shown directly above the Continue button, and recorded verbatim with every gate record.
 *
 * Rules that must keep holding: no pre-ticked box, the purpose stated in plain language, no sharing beyond the
 * named provider without a fresh consent, and a withdrawal path that works (POST /apply/withdraw).
 *
 * CHANGING THIS WORDING REQUIRES BUMPING APPLY_CONSENT_VERSION. Otherwise, in six months, a record saying
 * "version 1" would point at text the person never saw. test/unit/apply-consent.spec.ts pins the hash of the text
 * for the current version and fails when the text changes without a bump.
 */
export const APPLY_CONSENT_VERSION = 1;

export const applyConsentText = (site: string): string =>
  `By continuing you agree that ${site} may use your name and email to progress this enquiry, and that ${site} or the lender/insurer you choose may contact you about it. You can withdraw this at any time — see our Privacy Policy.`;

export const consentHash = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

/** Button label, chosen from the product type. */
export const buttonLabel = (vertical: 'LOAN' | 'INSURANCE'): string =>
  vertical === 'INSURANCE' ? 'Continue to the insurer' : 'Continue to the lender';
