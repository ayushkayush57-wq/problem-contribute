import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATEGORY_IMAGES, categoryImage } from './categoryImages';
import { providerColour, providerInitials } from './components/ProviderLogo';

const ALL_KEYS = [
  'personal_loan', 'home_loan', 'loan_against_property', 'business_loan', 'education_loan', 'car_loan',
  'two_wheeler_loan', 'gold_loan', 'loan_against_securities', 'home_loan_balance_transfer', 'credit_card',
  'health_insurance', 'term_insurance', 'car_insurance', 'two_wheeler_insurance', 'travel_insurance',
  'home_insurance', 'personal_accident_insurance', 'critical_illness_insurance', 'savings_insurance',
];

describe('category images', () => {
  it('maps every catalogue category to an image file that exists in web/public, with alt text', () => {
    for (const key of ALL_KEYS) {
      const img = (CATEGORY_IMAGES as Record<string, { src: string; alt: string }>)[key];
      expect(img, key).toBeDefined();
      expect(img!.alt.length, key).toBeGreaterThan(3);
      expect(existsSync(join(__dirname, '../../../public', img!.src)), img!.src).toBe(true);
    }
  });

  it('falls back to a generic image per vertical for unknown keys', () => {
    expect(categoryImage('mystery_loan', 'LOAN').src).toMatch(/^\//);
    expect(categoryImage('mystery_cover', 'INSURANCE').src).not.toBe(categoryImage('x', 'LOAN').src);
  });
});

describe('provider monogram fallback', () => {
  it('derives initials, ignoring markers and filler words', () => {
    expect(providerInitials('[DEV SAMPLE] Aster Insurance')).toBe('AI');
    expect(providerInitials('Northwind')).toBe('NO');
    expect(providerInitials('The Bank of Kestrel Ltd')).toBe('BK');
    expect(providerInitials('')).toBe('?');
  });
  it('is deterministic per name', () => {
    expect(providerColour('Aster Insurance')).toEqual(providerColour('Aster Insurance'));
  });
});
