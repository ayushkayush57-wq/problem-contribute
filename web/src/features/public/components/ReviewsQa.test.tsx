import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RatingSummary, type RatingSummaryData } from '@/components/public/Stars';
import { aggregateRatingLd } from './ReviewsQa';

const sum = (count: number, average: number | null, eligible = count >= 5): RatingSummaryData => ({ count, average, distribution: { '1': 0, '2': 0, '3': 0, '4': count, '5': 0 }, aggregateRatingEligible: eligible });

describe('aggregateRatingLd', () => {
  it('is null with no data, below 5 reviews, or when the server says not eligible', () => {
    expect(aggregateRatingLd('X', undefined)).toBeNull();
    expect(aggregateRatingLd('X', sum(0, null))).toBeNull();
    expect(aggregateRatingLd('X', sum(4, 4))).toBeNull();
    expect(aggregateRatingLd('X', sum(9, 4, false))).toBeNull();
  });
  it('emits real figures at 5 or more', () => {
    expect(aggregateRatingLd('Loan', sum(5, 4.2))).toMatchObject({ '@type': 'FinancialProduct', name: 'Loan', aggregateRating: { ratingValue: 4.2, reviewCount: 5 } });
  });
});

describe('RatingSummary', () => {
  it('shows an honest empty state at zero reviews (no invented rating)', () => {
    render(<RatingSummary summary={sum(0, null)} />);
    expect(screen.getByText(/No reviews yet/)).toBeInTheDocument();
    expect(screen.queryByTestId('rating-summary')).toBeNull();
  });
  it('shows the average, the count and an accessible distribution', () => {
    render(<RatingSummary summary={sum(3, 4)} />);
    expect(screen.getByText('4.0')).toBeInTheDocument();
    expect(screen.getByText('3 verified reviews')).toBeInTheDocument();
    expect(screen.getByLabelText('Rating distribution')).toBeInTheDocument();
  });
});
