/**
 * Original plain-language glossary definitions (written for this product; not copied from any lender or regulator).
 * Seeded as PUBLISHED English terms by `seedGlossary` (idempotent, never overwrites an edited term).
 */
export interface SeedTerm {
  slug: string;
  term: string;
  definition: string;
}

export const GLOSSARY_SEED: SeedTerm[] = [
  {
    slug: 'emi',
    term: 'EMI (Equated Monthly Instalment)',
    definition:
      'The fixed amount you pay your lender every month until a loan is cleared. Each EMI is a mix of interest and principal; early on most of it is interest, later most of it is principal.',
  },
  {
    slug: 'principal',
    term: 'Principal',
    definition:
      'The amount you actually borrow, before any interest or fees are added. Interest is charged on the part of the principal you have not yet repaid.',
  },
  {
    slug: 'interest-rate',
    term: 'Interest rate',
    definition:
      'The yearly price of borrowing, shown as a percentage of the amount outstanding. A lower rate means you pay less interest, but fees and tenure also change what the loan really costs.',
  },
  {
    slug: 'apr',
    term: 'APR (Annual Percentage Rate)',
    definition:
      'A yearly figure that folds the interest rate and most upfront fees into one number, so two loans can be compared on a like-for-like basis. It is usually higher than the plain interest rate.',
  },
  {
    slug: 'tenure',
    term: 'Tenure',
    definition:
      'The length of time over which you repay a loan or hold a policy, usually counted in months or years. A longer loan tenure lowers the EMI but raises the total interest paid.',
  },
  {
    slug: 'amortisation',
    term: 'Amortisation schedule',
    definition:
      'A month-by-month table showing how each EMI is split between interest and principal, and how much you still owe after each payment.',
  },
  {
    slug: 'foreclosure',
    term: 'Foreclosure',
    definition:
      'Repaying the entire outstanding loan before the planned end date. Some lenders charge a fee for this; rules differ by loan type and by whether the rate is fixed or floating.',
  },
  {
    slug: 'part-payment',
    term: 'Part-payment',
    definition:
      'Paying an extra lump sum towards the loan in addition to your EMI. It can either shorten the loan or lower the EMI, and in both cases it reduces total interest.',
  },
  {
    slug: 'prepayment-charge',
    term: 'Prepayment charge',
    definition:
      'A fee some lenders apply when you repay all or part of a loan early. Check your loan agreement, as the charge depends on the product and on the borrower type.',
  },
  {
    slug: 'processing-fee',
    term: 'Processing fee',
    definition:
      'A one-time charge a lender takes for handling your application, often a percentage of the loan. It is usually deducted before the money reaches you, and GST applies on it.',
  },
  {
    slug: 'credit-score',
    term: 'Credit score',
    definition:
      'A three-digit number, generally between 300 and 900, that summarises how reliably you have handled credit in the past. A higher score usually helps you get approved and may help you get a lower rate.',
  },
  {
    slug: 'credit-report',
    term: 'Credit report',
    definition:
      'A record, kept by a credit bureau, of your loans and cards, your repayment history and recent applications. Lenders read it before deciding on your application, and you can check it for mistakes.',
  },
  {
    slug: 'credit-utilisation',
    term: 'Credit utilisation',
    definition:
      'The share of your total card limit that you are using. Keeping it low, for example well under half of your limit, is generally seen as a healthier sign.',
  },
  {
    slug: 'foir',
    term: 'FOIR (Fixed Obligation to Income Ratio)',
    definition:
      'The portion of your monthly income that goes to fixed repayments such as EMIs. Lenders use it to judge how much more debt you can comfortably carry.',
  },
  {
    slug: 'ltv',
    term: 'LTV (Loan to Value)',
    definition:
      'The loan amount as a percentage of the value of the asset it is secured on. If a lender offers 80% LTV on a property, you fund the remaining 20% yourself.',
  },
  {
    slug: 'collateral',
    term: 'Collateral',
    definition:
      'An asset such as property, gold or a vehicle that you pledge to secure a loan. If you fail to repay, the lender can use the collateral to recover its money.',
  },
  {
    slug: 'secured-loan',
    term: 'Secured loan',
    definition:
      'A loan backed by collateral. Because the lender has less risk, secured loans often carry lower rates than unsecured loans.',
  },
  {
    slug: 'unsecured-loan',
    term: 'Unsecured loan',
    definition:
      'A loan with no collateral, such as most personal loans. The lender relies on your income and credit history, so rates are usually higher.',
  },
  {
    slug: 'fixed-rate',
    term: 'Fixed interest rate',
    definition:
      'An interest rate that stays the same for the agreed period, so your EMI does not change during that time.',
  },
  {
    slug: 'floating-rate',
    term: 'Floating interest rate',
    definition:
      'An interest rate linked to a benchmark that can move up or down over time. Your EMI or your tenure changes when the rate changes.',
  },
  {
    slug: 'benchmark-rate',
    term: 'Benchmark rate',
    definition:
      'A reference rate, such as one linked to the central bank policy rate, to which a floating loan rate is tied. The lender adds its own margin on top.',
  },
  {
    slug: 'moratorium',
    term: 'Moratorium',
    definition:
      'A period at the start of a loan, common with education loans, when you do not have to pay full EMIs. Interest usually still builds up and is added to what you owe.',
  },
  {
    slug: 'balance-transfer',
    term: 'Balance transfer',
    definition:
      'Moving your outstanding loan to a different lender, typically to get a lower rate. Weigh the savings against the new lender fees and any charge for closing the old loan.',
  },
  {
    slug: 'top-up-loan',
    term: 'Top-up loan',
    definition:
      'An additional amount a lender gives you on top of an existing loan, usually at a rate close to that loan, based on how well you have repaid so far.',
  },
  {
    slug: 'co-applicant',
    term: 'Co-applicant',
    definition:
      'A second person who applies with you and shares responsibility for repaying the loan. Their income can help you qualify for a bigger amount.',
  },
  {
    slug: 'guarantor',
    term: 'Guarantor',
    definition:
      'Someone who promises to repay the loan if the borrower cannot. Unlike a co-applicant, a guarantor does not usually share ownership of what is financed.',
  },
  {
    slug: 'kyc',
    term: 'KYC (Know Your Customer)',
    definition:
      'The identity and address checks that financial companies must complete before dealing with you. You typically provide identity and address proof, and sometimes a live photo or video.',
  },
  {
    slug: 'e-mandate',
    term: 'E-mandate (auto-debit)',
    definition:
      'A standing instruction that lets a lender collect your EMI from your bank account on the due date. Keep enough balance on that date to avoid a failed payment.',
  },
  {
    slug: 'emi-bounce',
    term: 'EMI bounce',
    definition:
      'When an EMI payment fails because the account lacks funds or the mandate has a problem. It can lead to a penalty and may lower your credit score.',
  },
  {
    slug: 'sanction-letter',
    term: 'Sanction letter',
    definition:
      'The lender document that states the loan amount, rate, tenure and conditions it has approved. Read it fully before accepting.',
  },
  {
    slug: 'disbursement',
    term: 'Disbursement',
    definition:
      'The moment the lender releases the loan money, either to you or directly to a seller or builder.',
  },
  {
    slug: 'key-fact-statement',
    term: 'Key Fact Statement (KFS)',
    definition:
      'A short standard sheet that sets out the key costs and terms of a loan in plain form, including the APR and all charges, so that you can understand them before signing.',
  },
  {
    slug: 'sum-insured',
    term: 'Sum insured',
    definition:
      'The maximum amount an insurance policy will pay out in a policy year for covered claims, as stated in the policy.',
  },
  {
    slug: 'premium',
    term: 'Premium',
    definition:
      'The amount you pay to keep an insurance policy active, monthly, yearly or in one go. It depends on the insurer and on factors such as age, cover and health.',
  },
  {
    slug: 'deductible',
    term: 'Deductible',
    definition:
      'The part of a claim you pay yourself before the insurer starts paying. A higher deductible generally means a lower premium.',
  },
  {
    slug: 'co-payment',
    term: 'Co-payment',
    definition:
      'A fixed share of every claim that you pay out of pocket, such as 10%, with the insurer paying the rest.',
  },
  {
    slug: 'waiting-period',
    term: 'Waiting period',
    definition:
      'The time after buying a policy during which certain claims are not covered, for example for pre-existing conditions. The length is stated in the policy.',
  },
  {
    slug: 'no-claim-bonus',
    term: 'No-claim bonus',
    definition:
      'A reward for a claim-free year, either a discount on the next premium or extra cover at no cost, depending on the policy type.',
  },
  {
    slug: 'idv',
    term: 'IDV (Insured Declared Value)',
    definition:
      'The agreed value of your vehicle for motor insurance. It is the most the insurer pays if the vehicle is stolen or damaged beyond repair, and it falls as the vehicle ages.',
  },
  {
    slug: 'claim-settlement-ratio',
    term: 'Claim settlement ratio',
    definition:
      'The share of claims an insurer settled out of those it received in a period. Look at the year and source, and remember it does not tell you how any single claim will go.',
  },
  {
    slug: 'rider',
    term: 'Rider',
    definition:
      'An optional add-on to an insurance policy, such as critical illness cover, that you pay extra for.',
  },
  {
    slug: 'free-look-period',
    term: 'Free-look period',
    definition:
      'A short window after you receive a policy during which you can cancel it and get your premium back, less small permitted deductions, if you do not like the terms.',
  },
  {
    slug: 'cashless-claim',
    term: 'Cashless claim',
    definition:
      'A health claim where the insurer pays the hospital directly, so you do not need to pay the covered amount upfront. It usually works at network hospitals.',
  },
  {
    slug: 'pre-existing-disease',
    term: 'Pre-existing disease',
    definition:
      'A health condition you already have when you buy a policy. Insurers usually exclude it for an initial waiting period, so declare it honestly on the proposal form.',
  },
  {
    slug: 'term-insurance',
    term: 'Term insurance',
    definition:
      'A life insurance policy that pays your family a fixed amount if you die within the policy term. It has no maturity payout, which is why premiums are usually low for the cover offered.',
  },
];
