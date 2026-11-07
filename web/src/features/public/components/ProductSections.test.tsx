import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CategoryDetailRows, CostIllustrationCard, CsrBlock, DisclosureLinks, Facts, FeesTable, LenderBlock, RateSlabTable, RidersTable, StaleWarning } from './ProductSections';
import type { CategoryField, CostIllustration, PublicProduct, PublicSlab } from '../types';

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

describe('StaleWarning', () => {
  it('shows for data older than 90 days or without a date, not for fresh data', () => {
    const { rerender } = render(<StaleWarning lastVerifiedAt={daysAgo(120)} />);
    expect(screen.getByTestId('stale-warning')).toHaveTextContent(/out of date/i);
    expect(screen.getByTestId('stale-warning')).toHaveTextContent('120 days ago');
    rerender(<StaleWarning lastVerifiedAt={null} />);
    expect(screen.getByTestId('stale-warning')).toHaveTextContent('no verification date');
    rerender(<StaleWarning lastVerifiedAt={daysAgo(10)} />);
    expect(screen.queryByTestId('stale-warning')).toBeNull();
    rerender(<StaleWarning lastVerifiedAt={daysAgo(200)} compact />);
    expect(screen.getByText('Check with provider')).toBeInTheDocument();
  });
});

describe('Facts', () => {
  it('renders missing values as Not supplied, never as zero', () => {
    render(<Facts rows={[['APR', null], ['Tenure', '12 to 60 months']]} />);
    expect(screen.getByText('APR').nextSibling).toHaveTextContent('Not supplied');
    expect(screen.getByText('12 to 60 months')).toBeInTheDocument();
  });
  it('hideMissing drops empty rows and says so when nothing is left', () => {
    render(<Facts hideMissing rows={[['A', null], ['B', undefined]]} />);
    expect(screen.getByText(/Not supplied by the provider/)).toBeInTheDocument();
  });
});

describe('FeesTable', () => {
  it('lists fees with GST and conditions, and is honest when there is no schedule', () => {
    const { rerender } = render(<FeesTable fees={[
      { kind: 'PROCESSING', label: 'Processing fee', flatMinor: null, percentBps: 50, minMinor: '1000000', maxMinor: '5000000', gstApplicable: true, appliesWhen: null, platformFee: false },
      { kind: 'OTHER', label: 'Convenience fee', flatMinor: '20000', percentBps: null, minMinor: null, maxMinor: null, gstApplicable: false, appliesWhen: 'on instant disbursal', platformFee: true },
    ]} />);
    const table = screen.getByRole('table', { name: 'Fees and charges' });
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('0.5% (min ₹10,000, max ₹50,000)');
    expect(rows[1]).toHaveTextContent('Extra');
    expect(rows[2]).toHaveTextContent('charged by the platform, not the lender');
    expect(rows[2]).toHaveTextContent('on instant disbursal');
    rerender(<FeesTable fees={[]} />);
    expect(screen.getByText(/has not supplied a fee schedule/)).toBeInTheDocument();
  });
});

const ill: CostIllustration = {
  label: 'Indicative illustration only. Not an offer or a quote.', indicative: true, sampleAmountMinor: '500000000', sampleTenureMonths: 240, gstAssumptionBps: 1800, method: 'Reducing-balance EMI.', feesSupplied: true,
  scenarios: [{ label: 'At the lowest published rate', annualRateBps: 850, emiMinor: '4339000', totalInterestMinor: '541360000', upfrontFeesMinor: '2500000', gstOnFeesMinor: '450000', totalPayableMinor: '1044310000', effectiveAprBps: 862 }],
  feeLines: [], notIncluded: { unquantifiedFees: [], contingentCharges: ['Late payment charge'] },
};
describe('CostIllustrationCard', () => {
  it('is labelled indicative and discloses sample inputs, GST assumption and what is excluded', () => {
    render(<CostIllustrationCard ill={ill} aprBps={890} />);
    const card = screen.getByTestId('cost-illustration');
    expect(card).toHaveTextContent('Indicative');
    expect(card).toHaveTextContent('Not an offer or a quote');
    expect(card).toHaveTextContent('240 months');
    expect(card).toHaveTextContent('Provider-stated APR: 8.9%');
    expect(card).toHaveTextContent('At the lowest published rate (8.5%)');
    expect(card).toHaveTextContent('Total you pay (indicative)');
    expect(card).toHaveTextContent('Effective annual cost incl. fees8.62%');
    expect(card).toHaveTextContent('GST assumed at 18%');
    expect(card).toHaveTextContent('Not included: Late payment charge');
  });
  it('does not claim fees when none were supplied', () => {
    render(<CostIllustrationCard ill={{ ...ill, feesSupplied: false }} aprBps={null} />);
    expect(screen.getByTestId('cost-illustration')).toHaveTextContent('No fees supplied');
    expect(screen.getByTestId('cost-illustration')).not.toHaveTextContent('Provider-stated APR');
  });
});

describe('RateSlabTable', () => {
  it('shows the customer profile for each rate', () => {
    const s: PublicSlab = { version: 1, effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: null, minScore: 750, maxScore: 900, minIncomeMinor: null, employerCategory: null, minLtvBps: null, maxLtvBps: null, minAmountMinor: null, maxAmountMinor: null, minTenureMonths: null, maxTenureMonths: null, rateBps: 850, feeBps: null };
    render(<RateSlabTable slabs={[s, { ...s, minScore: null, maxScore: null, rateBps: 1100, feeBps: 75 }]} />);
    const rows = within(screen.getByRole('table', { name: /Indicative interest rates by customer profile/ })).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Credit score 750 to 900');
    expect(rows[1]).toHaveTextContent('8.5%');
    expect(rows[1]).toHaveTextContent('Not supplied');
    expect(rows[2]).toHaveTextContent('All customers');
    expect(rows[2]).toHaveTextContent('0.75%');
  });
});

describe('DisclosureLinks', () => {
  it('only renders supplied links, in a new tab with a screen-reader hint', () => {
    const { rerender } = render(<DisclosureLinks links={[{ label: 'Key Fact Statement (KFS)', href: 'https://x.test/kfs.pdf' }, { label: 'Sample loan agreement', href: null }]} />);
    const a = screen.getByRole('link', { name: /Key Fact Statement/ });
    expect(a).toHaveAttribute('href', 'https://x.test/kfs.pdf');
    expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('link', { name: /Sample loan agreement/ })).toBeNull();
    rerender(<DisclosureLinks links={[{ label: 'KFS', href: null }]} />);
    expect(screen.getByText(/has not supplied a Key Fact Statement/)).toBeInTheDocument();
  });
});

describe('LenderBlock', () => {
  it('shows licence, grievance officer, customer care and a sourced rating; marks the rest not supplied', () => {
    render(<LenderBlock kind="LOAN" provider={{ id: 'prt_1', name: 'Sample Bank', kind: 'BANK', rbiLicenceNo: 'RBI-123', grievanceOfficer: { name: 'A Officer', email: 'go@x.test', phone: null }, customerCare: null, rating: { value: 4.2, count: 1200, source: 'Test source', asOf: '2026-10-01T00:00:00Z' } }} />);
    expect(screen.getByRole('heading', { name: 'About Sample Bank' })).toBeInTheDocument();
    expect(screen.getByText('RBI-123')).toBeInTheDocument();
    expect(screen.getByText('A Officer, go@x.test')).toBeInTheDocument();
    expect(screen.getByText('Customer care').nextSibling).toHaveTextContent('Not supplied');
    expect(screen.getByText(/4\.2 \/ 5/)).toBeInTheDocument();
    expect(screen.getByText(/Source: Test source/)).toBeInTheDocument();
  });
  it('uses the IRDAI registration for insurers', () => {
    render(<LenderBlock kind="INSURANCE" provider={{ id: 'prt_2', name: 'Sample Insurer', irdaiRegNo: 'IRDAI-9' }} />);
    expect(screen.getByText('IRDAI registration')).toBeInTheDocument();
    expect(screen.getByText('IRDAI-9')).toBeInTheDocument();
  });
});

const baseProduct = { insurance: { claimSettlementRatioBps: null, csrYear: null, csrSource: null }, insurerStats: [] } as unknown as PublicProduct;
describe('CsrBlock', () => {
  it('never shows a CSR without its year and source; says so when none was supplied', () => {
    const { rerender } = render(<CsrBlock product={baseProduct} />);
    expect(screen.getByText(/No claim settlement ratio has been supplied/)).toBeInTheDocument();
    rerender(<CsrBlock product={{ ...baseProduct, insurance: { ...baseProduct.insurance!, claimSettlementRatioBps: 9810, csrYear: 2024, csrSource: 'IRDAI annual report' }, insurerStats: [{ year: 2024, csrIndividualBps: 9810, csrGroupBps: null, icrBps: null, solvencyRatioBps: 20500, source: 'IRDAI annual report', sourceUrl: 'https://irdai.example.test/ar.pdf', verifiedAt: null }] }} />);
    expect(screen.getByTestId('plan-csr')).toHaveTextContent('98.1% claim settlement ratio for this plan, FY 2024-25. Source: IRDAI annual report');
    const row = within(screen.getByRole('table')).getAllByRole('row')[1]!;
    expect(row).toHaveTextContent('FY 2024-25');
    expect(row).toHaveTextContent('Not supplied'); // incurred claim ratio missing
    expect(within(row).getByRole('link', { name: /IRDAI annual report/ })).toHaveAttribute('href', 'https://irdai.example.test/ar.pdf');
    expect(screen.getByText('What does claim settlement ratio mean?')).toBeInTheDocument();
  });
});

describe('RidersTable', () => {
  it('distinguishes optional from included riders', () => {
    render(<RidersTable riders={[{ key: 'ci', label: 'Critical illness rider', description: null, optional: true, premiumNote: 'Extra premium applies' }, { key: 'pa', label: 'Accident cover', description: 'Built in', optional: false, premiumNote: null }]} />);
    const rows = within(screen.getByRole('table', { name: 'Riders' })).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Optional');
    expect(rows[2]).toHaveTextContent('Included');
    expect(rows[2]).toHaveTextContent('Ask the insurer');
  });
});

describe('CategoryDetailRows', () => {
  const fields: CategoryField[] = [
    { key: 'propertyTypes', label: 'Property types financed', type: 'list', unit: null, target: 'categoryDetails', options: [{ value: 'READY', label: 'Ready to move' }] },
    { key: 'pmayEligible', label: 'PMAY subsidy supported', type: 'bool', unit: null, target: 'categoryDetails', options: null },
    { key: 'loanType', label: 'Loan type code', type: 'text', unit: null, target: 'loan', options: null },
  ];
  it('labels values from the shared metadata and ignores core fields', () => {
    render(<CategoryDetailRows details={{ propertyTypes: ['READY'] }} fields={fields} />);
    expect(screen.getByText('Property types financed').nextSibling).toHaveTextContent('Ready to move');
    expect(screen.getByText('PMAY subsidy supported').nextSibling).toHaveTextContent('Not supplied');
    expect(screen.queryByText('Loan type code')).toBeNull();
  });
});
