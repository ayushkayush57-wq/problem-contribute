export const VAULT_SHARE_PURPOSE = 'VAULT_DOCUMENT_SHARE';
export const VAULT_SHARE_DEV_TEXT =
  'I allow Fincaploan to attach this document from my vault to this one application and show it to the staff who review it and, where the application is shared with a lender, to that lender. I can withdraw this at any time and the copy will be removed from the application. This permission covers only this document and this application.';

export const VAULT_EXTRACT_PURPOSE = 'DOCUMENT_EXTRACTION';
export const VAULT_EXTRACT_DEV_TEXT =
  'I allow Fincaploan to read the text on documents I choose in my vault, using an automated extraction service, to suggest values I can check and correct. Nothing is used until I confirm it. I can withdraw this at any time.';

export const CO_APPLICANT_PURPOSE = 'CO_APPLICANT_CONSENT';
export const CO_APPLICANT_DEV_TEXT =
  'I agree to be added as a co-applicant on this loan application, and to Fincaploan using my name, mobile number, PAN and income band to assess eligibility and complete verification for this application. I can withdraw this at any time.';

/**
 * currentConsentText tolerant of the dev-only first-use publish racing with a concurrent request (two simultaneous
 * first calls both try to publish the placeholder; the loser reads the winner's version).
 */
export async function consentTextOrRetry(
  consent: import('../consent/consent.service').ConsentService,
  env: import('../../config/env').Env,
  purpose: string,
  devText: string,
) {
  const { currentConsentText } = await import('../consent/dev-consent');
  try {
    return await currentConsentText(consent, env, purpose, devText);
  } catch (e) {
    const cur = await consent.currentVersion(purpose);
    if (cur) return cur;
    throw e;
  }
}
