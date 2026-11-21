import {
  APPLY_CONSENT_VERSION,
  applyConsentText,
  buttonLabel,
  consentHash,
} from '../../src/modules/apply/consent';

describe('apply gate consent wording', () => {
  // If this fails you changed the wording. Bump APPLY_CONSENT_VERSION and update BOTH constants below, so a stored
  // "version N" always points at the exact text the person saw.
  const PINNED = {
    version: 1,
    sha256: 'c83c25b4ab9aec1e0d257858db5ab60613618cc2f58f4d9350082370608a9d5a',
  };

  it('is pinned to the current version: changing the text requires a version bump', () => {
    expect(APPLY_CONSENT_VERSION).toBe(PINNED.version);
    expect(consentHash(applyConsentText('Fincaploan'))).toBe(PINNED.sha256);
  });

  it('states the purpose, the named parties and the right to withdraw in plain words', () => {
    const t = applyConsentText('Acme');
    expect(t).toContain('use your name and email to progress this enquiry');
    expect(t).toContain('Acme or the lender/insurer you choose may contact you');
    expect(t).toContain('withdraw this at any time');
    expect(t).toContain('Privacy Policy');
  });

  it('chooses the button label from the product type', () => {
    expect(buttonLabel('LOAN')).toBe('Continue to the lender');
    expect(buttonLabel('INSURANCE')).toBe('Continue to the insurer');
  });
});
