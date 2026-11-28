import type { Vertical } from './types';

/**
 * PRESENTATION ONLY: product-category artwork, keyed by backend `category.key`. Files live in
 * `web/public` (square ~384px cut-outs; the three without existing artwork are SVGs in
 * `/categories`). The image illustrates the category, never a specific provider or offer.
 */
export interface CategoryImage {
  src: string;
  /** Describes the picture itself (decorative context is given by the surrounding card). */
  alt: string;
}

export const CATEGORY_IMAGES = {
  // Loans
  personal_loan: { src: '/explore-img/pl-instant.png', alt: 'Smiling man holding cash' },
  home_loan: { src: '/explore-img/ln-home.png', alt: 'Model house on stacks of banknotes' },
  loan_against_property: { src: '/explore-img/ln-lap.png', alt: 'Office tower resting on an open hand' },
  business_loan: { src: '/explore-img/ln-business.png', alt: 'Briefcase beside stacks of gold coins' },
  education_loan: { src: '/explore-img/ln-education.png', alt: 'Piggy bank wearing a graduation cap' },
  car_loan: { src: '/explore-img/ln-car.png', alt: 'White SUV' },
  two_wheeler_loan: { src: '/categories/two-wheeler-loan.svg', alt: 'Scooter with a rupee coin' },
  gold_loan: { src: '/explore-img/ln-gold.png', alt: 'Hands holding gold jewellery' },
  loan_against_securities: {
    src: '/categories/loan-against-securities.svg',
    alt: 'Share certificate with a rising chart and a padlock',
  },
  home_loan_balance_transfer: { src: '/explore-img/ln-transfer.png', alt: 'Money bag with coins and a growing plant' },
  credit_card: { src: '/explore-img/pl-debt.png', alt: 'Black credit card' },
  // Insurance
  health_insurance: { src: '/explore-img/in-health.png', alt: 'Stethoscope' },
  term_insurance: { src: '/explore-img/in-term.png', alt: 'Umbrella sheltering a family' },
  car_insurance: { src: '/explore-img/in-car.png', alt: 'Car and key held in a hand' },
  two_wheeler_insurance: { src: '/explore-img/in-bike.png', alt: 'Hands protecting a motorbike' },
  travel_insurance: { src: '/explore-img/in-travel.png', alt: 'Travel suitcase' },
  home_insurance: { src: '/explore-img/pl-renovation.png', alt: 'House resting on an open hand' },
  personal_accident_insurance: {
    src: '/categories/personal-accident-insurance.svg',
    alt: 'Shield with a medical cross protecting a person',
  },
  critical_illness_insurance: { src: '/explore-img/in-cover.png', alt: 'Medicines and a stethoscope' },
  savings_insurance: { src: '/explore-img/in-termcover.png', alt: 'Piggy bank with coins' },
} as const satisfies Record<string, CategoryImage>;

export type CategoryImageKey = keyof typeof CATEGORY_IMAGES;

const FALLBACK: Record<Vertical, CategoryImage> = {
  LOAN: { src: '/explore-img/ln-transfer.png', alt: 'Money bag with coins' },
  INSURANCE: { src: '/explore-img/in-term.png', alt: 'Umbrella sheltering a family' },
  OTHER: { src: '/explore-img/ln-compare.png', alt: 'Figure with a magnifying glass' },
};

/** Artwork for a category; unknown keys fall back to a generic image for the vertical. */
export function categoryImage(key: string, vertical: Vertical = 'OTHER'): CategoryImage {
  return (CATEGORY_IMAGES as Record<string, CategoryImage>)[key] ?? FALLBACK[vertical];
}

/** Soft background tint behind the cut-out, so cards read as one family per vertical. */
export function categoryTint(vertical: Vertical): string {
  return vertical === 'INSURANCE' ? 'cat-tint-ins' : vertical === 'LOAN' ? 'cat-tint-loan' : 'cat-tint-other';
}
