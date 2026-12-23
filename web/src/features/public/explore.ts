/**
 * Curated "explore" groups for the homepage category rows and the /explore/:group pages.
 * Cut-out photos live in /public/explore-img (from Unsplash, Unsplash License: free for commercial use, no attribution).
 * Every `to` is an existing route; use-case tiles (wedding, travel...) land on the matching category page.
 */
export interface ExploreItem {
  label: string;
  to: string;
  /** File name in /public/explore, without extension. */
  img: string;
  /** Image is a full photo (not a cut-out): fill the tile edge to edge. */
  cover?: boolean;
  /** Image has a white (not transparent) background: blend it into the tile colour. */
  blend?: boolean;
  /** One line for the full page (real text for search). */
  desc: string;
}

export interface ExploreGroup {
  slug: string;
  title: string;
  /** Text of the homepage link to the full page. */
  viewAll: string;
  /** Short call to action beside the heading on the homepage. */
  cta: { label: string; to: string };
  /** Heading and intro for the full page; written for search. */
  pageTitle: string;
  intro: string;
  items: ExploreItem[];
}

export const EXPLORE_GROUPS: ExploreGroup[] = [
  {
    slug: 'personal-loans',
    title: 'Personal Loans',
    viewAll: 'View all personal loans',
    cta: { label: 'Check Eligibility', to: '/check-eligibility' },
    pageTitle: 'Personal Loans for Every Need',
    intro:
      'Compare instant personal loans from verified banks and NBFCs for weddings, travel, medical bills, home renovation and more. Check eligibility online and plan your EMI before you apply.',
    items: [
      { label: 'Instant Personal Loan', to: '/loans/personal_loan', img: 'pl-instant', desc: 'Unsecured loans for salaried and self-employed applicants, with online approval.' },
      { label: 'Wedding Loan', to: '/loans/personal_loan', img: 'pl-wedding', desc: 'Fund venues, jewellery, outfits and celebrations without dipping into savings.' },
      { label: 'Travel Loan', to: '/loans/personal_loan', img: 'pl-travel', desc: 'Cover flights, stays and holiday packages in India or abroad with easy EMIs.' },
      { label: 'Medical Emergency Loan', to: '/loans/personal_loan', img: 'pl-medical', desc: 'Quick funds for hospital bills, surgery and treatment when you need them most.' },
      { label: 'Home Renovation Loan', to: '/loans/personal_loan', img: 'pl-renovation', blend: true, desc: 'Upgrade your kitchen, repaint or repair your home with a personal loan.' },
      { label: 'Personal Loan for Self-Employed', to: '/loans/personal_loan', img: 'pl-self', desc: 'Personal loans for professionals and business owners based on income proof.' },
      { label: 'Check Eligibility', to: '/check-eligibility', img: 'pl-eligibility', desc: 'See which lenders you may qualify with before applying, in a few minutes.' },
      { label: 'Personal Loan EMI Calculator', to: '/calculators/emi', img: 'pl-emi', desc: 'Work out your monthly EMI, total interest and total payable.' },
      { label: 'Debt Consolidation', to: '/calculators/debt-consolidation', img: 'pl-debt', desc: 'Check whether combining loans and card balances into one lowers what you pay.' },
    ],
  },
  {
    slug: 'loans',
    title: 'All Loans',
    viewAll: 'View all loan types',
    cta: { label: 'Compare Offers', to: '/loans' },
    pageTitle: 'All Types of Loans',
    intro:
      'Home loans, car loans, business loans, education loans, gold loans and loans against property from verified lenders, compared side by side on rates, fees and tenure.',
    items: [
      { label: 'Home Loan', to: '/loans/home_loan', img: 'ln-home', desc: 'Buy, build or renovate a home. Compare home loan interest rates and tenures.' },
      { label: 'Car Loan', to: '/loans/car_loan', img: 'ln-car', desc: 'Finance for new and used cars with flexible repayment tenures.' },
      { label: 'Business Loan', to: '/loans/business_loan', img: 'ln-business', desc: 'Working capital and MSME loans to run and grow your business.' },
      { label: 'Education Loan', to: '/loans/education_loan', img: 'ln-education', desc: 'Fund tuition, living costs and travel for studies in India and abroad.' },
      { label: 'Gold Loan', to: '/loans/gold_loan', img: 'ln-gold', desc: 'Borrow against gold jewellery you already own, with quick disbursal.' },
      { label: 'Loan Against Property', to: '/loans/loan_against_property', img: 'ln-lap', desc: 'Larger amounts secured by residential or commercial property.' },
      { label: 'Home Loan Balance Transfer', to: '/calculators/balance-transfer', img: 'ln-transfer', desc: 'See if moving your home loan to a lower rate saves you money.' },
      { label: 'Compare Loans', to: '/compare', img: 'ln-compare', desc: 'Put offers side by side on rate, fees and total cost before you decide.' },
    ],
  },
  {
    slug: 'insurance',
    title: 'Insurance',
    viewAll: 'View all insurance',
    cta: { label: 'Compare Plans', to: '/insurance' },
    pageTitle: 'Insurance Plans for You and Your Family',
    intro:
      'Compare health insurance, term life insurance, car, two-wheeler and travel insurance plans from leading insurers, and estimate the cover you need with free calculators.',
    items: [
      { label: 'Health Insurance', to: '/insurance/health_insurance', img: 'in-health', desc: 'Cover for hospitalisation, surgery and medical expenses.' },
      { label: 'Term Life Insurance', to: '/insurance/term_insurance', img: 'in-term', desc: 'Pure life cover that protects your family’s future at an affordable premium.' },
      { label: 'Car Insurance', to: '/insurance/car_insurance', img: 'in-car', desc: 'Comprehensive and third-party car insurance with no-claim bonus.' },
      { label: 'Two-Wheeler Insurance', to: '/insurance/two_wheeler_insurance', img: 'in-bike', cover: true, desc: 'Protect your bike or scooter against accidents, theft and damage.' },
      { label: 'Travel Insurance', to: '/insurance/travel_insurance', img: 'in-travel', blend: true, desc: 'Cover for medical emergencies, trip delays and lost baggage when you travel.' },
      { label: 'Family Health Insurance', to: '/insurance/health_insurance', img: 'in-family', desc: 'One floater plan that covers your spouse, children and parents.' },
      { label: 'Health Cover Estimator', to: '/calculators/health-cover', img: 'in-cover', desc: 'A rule-of-thumb health cover for your family and city.' },
      { label: 'Term Cover Estimate', to: '/calculators/term-cover', img: 'in-termcover', desc: 'Estimate how much life cover your family would need.' },
      { label: 'Motor IDV Estimator', to: '/calculators/motor-idv', img: 'in-idv', desc: 'Indicative insured declared value and no-claim bonus for your vehicle.' },
    ],
  },
];

export const exploreGroup = (slug: string | undefined) => EXPLORE_GROUPS.find((g) => g.slug === slug);
export const exploreImg = (img: string) => `/explore-img/${img}.png`;
