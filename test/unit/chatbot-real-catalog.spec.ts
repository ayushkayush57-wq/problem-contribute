/**
 * The assistant's structured catalogue answers against the REAL catalogue (scripts/real-loans and
 * scripts/real-insurance), so a change to the matcher or to the data that makes it answer with the wrong product is
 * caught before deploy.
 */
import {
  catalogAnswer,
  CatalogSnapshot,
  toCatProduct,
} from '../../src/modules/chatbot/catalog-answers';
import { insuranceColumns, loadRealInsurance, riderRows } from '../../scripts/real-insurance/seed';
import { feeRows, loadRealLoans, loanColumns } from '../../scripts/real-loans/seed';

const CAT_NAMES: Record<string, string> = {
  personal_loan: 'Personal Loan',
  home_loan: 'Home Loan',
  loan_against_property: 'Loan Against Property',
  business_loan: 'Business Loan',
  education_loan: 'Education Loan',
  car_loan: 'Car Loan',
  two_wheeler_loan: 'Two-Wheeler Loan',
  gold_loan: 'Gold Loan',
  loan_against_securities: 'Loan Against Securities',
  home_loan_balance_transfer: 'Balance Transfer',
  health_insurance: 'Health Insurance',
  term_insurance: 'Term Insurance',
  car_insurance: 'Car Insurance',
  two_wheeler_insurance: 'Two-Wheeler Insurance',
  travel_insurance: 'Travel Insurance',
  home_insurance: 'Home Insurance',
  personal_accident_insurance: 'Personal Accident Insurance',
  critical_illness_insurance: 'Critical Illness Insurance',
  savings_insurance: 'Savings and Guaranteed Plans',
};

function snapshot(): CatalogSnapshot {
  const loans = loadRealLoans().items.map((d) =>
    toCatProduct({
      slug: d.slug,
      name: d.name,
      partner: { displayName: d.lender.displayName },
      category: { key: d.category, name: CAT_NAMES[d.category], vertical: 'LOAN' },
      summary: d.summary,
      benefits: d.benefits ?? [],
      documentsRequired: d.documentsRequired ?? [],
      faqs: d.faqs ?? [],
      lastVerifiedAt: new Date(d.verifiedOn),
      dataSource: `${d.lender.displayName} official website`,
      loan: loanColumns(d),
      loanFees: feeRows(d),
      rateSlabs: [],
      riders: [],
    }),
  );
  const plans = loadRealInsurance().items.map((d) =>
    toCatProduct({
      slug: d.slug,
      name: d.name,
      partner: { displayName: d.insurer.displayName },
      category: { key: d.category, name: CAT_NAMES[d.category], vertical: 'INSURANCE' },
      summary: d.summary,
      benefits: d.benefits ?? [],
      documentsRequired: d.documentsRequired ?? [],
      faqs: d.faqs ?? [],
      lastVerifiedAt: new Date(d.verifiedOn),
      dataSource: `${d.insurer.displayName} official website`,
      insurance: insuranceColumns(d),
      riders: riderRows(d),
    }),
  );
  return {
    products: [...loans, ...plans],
    categories: Object.entries(CAT_NAMES).map(([key, name]) => ({
      key,
      name,
      vertical: key.endsWith('_insurance') ? 'INSURANCE' : 'LOAN',
    })),
  };
}

describe('catalogue answers on the real catalogue', () => {
  const snap = snapshot();
  const ask = (q: string, prev: string | null = null) =>
    catalogAnswer(q, snap, { previousUser: prev, advice: false });
  const slugs = (q: string) => (ask(q)?.citations ?? []).map((c) => c.id.replace(/^product:/, ''));

  it('loads all 100 real products', () => {
    expect(snap.products).toHaveLength(100);
  });

  it('names the asked product, not a look-alike of another brand', () => {
    expect(slugs('HDFC ERGO Optima Secure maximum sum insured')).toEqual([
      'hdfc-ergo-optima-secure',
    ]);
    expect(slugs('Compare Care Supreme and Niva Bupa ReAssure 2.0').sort()).toEqual([
      'care-health-care-supreme',
      'niva-bupa-reassure-2',
    ]);
    expect(slugs('exclusions of Tata AIG travel guard plus')).toEqual([
      'tata-aig-travel-insurance-international-plus',
    ]);
    expect(ask('Does Digit car insurance offer zero depreciation?')!.text).toMatch(
      /Zero depreciation: available/,
    );
  });

  it('answers waiting periods, maternity and add-ons from the plan data', () => {
    const ped = ask(
      'What is the waiting period for pre-existing diseases in Star Health Comprehensive?',
    )!;
    expect(ped.text).toMatch(/months for pre-existing diseases/);
    expect(ask('What is the PED waiting period of Star Family Health Optima?')!.text).toMatch(
      /months for pre-existing diseases/,
    );
    // a superlative after a plan question ranks the catalogue instead of answering about the previous plan
    expect(
      ask(
        'Which insurer has the highest claim settlement ratio?',
        'What is the PED waiting period of Star Family Health Optima?',
      )!.text,
    ).toMatch(/PNB MetLife/);
    expect(
      ask('Which insurer has the highest claim settlement ratio?', 'Cheapest car insurance')!.text,
    ).toMatch(/PNB MetLife/);
    expect(ask('Which one has the lowest interest rate?', 'Show me personal loans')!.text).toMatch(
      /Axis Bank/,
    );
    const mat = ask('Does ICICI Lombard Elevate cover maternity?')!;
    expect(mat.text).toMatch(/Maternity cover/i);
    const add = ask('HDFC ERGO car insurance add-ons')!;
    expect(add.text).toMatch(/Zero Depreciation/);
  });

  it('keeps brand families apart (HDFC Bank / HDFC ERGO / HDFC Life)', () => {
    const r = ask('HDFC car insurance')!;
    expect(r.text).toMatch(/HDFC ERGO/);
    expect(r.text).not.toMatch(/HDFC Bank/);
  });

  it('ranks loans by published rate and says when a provider is not listed', () => {
    expect(ask('Which personal loan has the lowest interest rate?')!.text).toMatch(
      /Axis Bank Personal Loan/,
    );
    expect(ask('What is the rate of Paytm personal loan?')!.intent).toBe('provider_not_listed');
    expect(ask('Paytm personal loan interest rate')!.intent).toBe('provider_not_listed');
    for (const q of [
      'Best home loan rates',
      'Cheapest car insurance',
      'Instant personal loan options',
      'Top health insurance plans',
    ])
      expect(ask(q)?.intent).not.toBe('provider_not_listed');
  });
});
