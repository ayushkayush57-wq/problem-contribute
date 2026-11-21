import { describe, expect, it } from 'vitest';
import { featureFor, FEATURES } from './features';

describe('public feature path table', () => {
  it('maps paths to features', () => {
    expect(featureFor('/calculators/emi')?.key).toBe('calculators');
    expect(featureFor('/calculators')?.key).toBe('calculators');
    expect(featureFor('/check-eligibility/personal-loan')?.key).toBe('eligibility');
    expect(featureFor('/loans/personal_loan/in/mumbai')?.key).toBe('city_pages');
    expect(featureFor('/insurance/quote/health')?.key).toBe('insurance_quote');
    expect(featureFor('/complaints/track')?.key).toBe('complaints');
  });
  it('does not capture neighbours or unrelated pages', () => {
    expect(featureFor('/rates-and-more')).toBeUndefined();
    expect(featureFor('/loans')).toBeUndefined(); // the loans hub is not a city page
    expect(featureFor('/products/x')).toBeUndefined();
    expect(featureFor('/compare-loans')).toBeUndefined();
  });
  it('has unique keys', () => {
    expect(new Set(FEATURES.map((f) => f.key)).size).toBe(FEATURES.length);
  });
});
