import { formatInr } from './checks';
import {
  aprBps,
  emiMinor,
  feeAmount,
  FeeLike,
  flatEmiMinor,
  gstOn,
  principalForEmi,
  UPFRONT_FEE_KINDS,
} from './money';
import { Derived, Profile } from './profile';
import { EligibilityRule } from './rule.schema';
import { EngineConfig, PricingSlab, ProductInput, Reason } from './types';

export type RateLabel = 'ESTIMATED' | 'STARTING_AT' | 'UNKNOWN';
export type LimitedBy = 'REQUESTED' | 'INCOME' | 'PRODUCT_MAX' | 'COLLATERAL' | 'UNKNOWN';
export type AffordabilityLevel = 'COMFORTABLE' | 'WATCH' | 'HIGH' | 'UNKNOWN';

export interface FeeLine {
  kind: string;
  label: string;
  amountMinor: number;
  gstMinor: number;
  platform: boolean;
}

export interface OfferCalc {
  tenureMonths: number;
  amount: { indicativeMinor: number | null; maxMinor: number | null; limitedBy: LimitedBy };
  rate: {
    bps: number | null;
    label: RateLabel;
    minBps: number | null;
    maxBps: number | null;
    slabId: string | null;
  };
  emiMinor: number | null;
  /** APR including upfront fees and GST on them; null when it cannot be computed */
  aprBps: number | null;
  totalInterestMinor: number | null;
  fees: {
    basis: 'FEE_ROWS' | 'PRODUCT_COLUMNS' | 'UNKNOWN';
    upfrontMinor: number;
    gstMinor: number;
    platformMinor: number;
    lines: FeeLine[];
  };
  totalCostMinor: number | null;
  totalPayableMinor: number | null;
  affordability: {
    emiToIncomeBps: number | null;
    totalObligationsBps: number | null;
    level: AffordabilityLevel;
    warning: string | null;
  };
  assumptions: string[];
}

/** Typical tenure (months) assumed when the applicant did not choose one; always clamped to the product's range. */
export const DEFAULT_TENURE_MONTHS: Record<string, number> = {
  personal_loan: 36,
  home_loan: 240,
  loan_against_property: 120,
  business_loan: 36,
  education_loan: 84,
  car_loan: 60,
  two_wheeler_loan: 36,
  gold_loan: 12,
  balance_transfer: 180,
  credit_card: 12,
};

function slabApplies(
  s: PricingSlab,
  q: {
    score?: number;
    income?: number;
    employerCategory?: string;
    ltvBps?: number;
    amount?: number;
    tenure: number;
  },
): boolean {
  const range = (lo: number | null, hi: number | null, v: number | undefined): boolean => {
    if (lo === null && hi === null) return true;
    if (v === undefined) return false; // a dimension the slab needs but the applicant did not give: not applicable
    return (lo === null || v >= lo) && (hi === null || v <= hi);
  };
  if (!range(s.minScore, s.maxScore, q.score)) return false;
  if (!range(s.minIncomeMinor, null, q.income)) return false;
  if (!range(s.minLtvBps, s.maxLtvBps, q.ltvBps)) return false;
  if (!range(s.minAmountMinor, s.maxAmountMinor, q.amount)) return false;
  if (!range(s.minTenureMonths, s.maxTenureMonths, q.tenure)) return false;
  if (
    s.employerCategory !== null &&
    s.employerCategory.toUpperCase() !== q.employerCategory?.toUpperCase()
  )
    return false;
  return true;
}

function specificity(s: PricingSlab): number {
  return [
    s.minScore ?? s.maxScore,
    s.minIncomeMinor,
    s.employerCategory,
    s.minLtvBps ?? s.maxLtvBps,
    s.minAmountMinor ?? s.maxAmountMinor,
    s.minTenureMonths ?? s.maxTenureMonths,
  ].filter((x) => x !== null && x !== undefined).length;
}

/** The slab that applies: every non-null dimension must match; most specific wins, then the lowest rate, then id. */
export function pickSlab(
  slabs: PricingSlab[],
  q: Parameters<typeof slabApplies>[1],
): PricingSlab | null {
  const matches = slabs.filter((s) => slabApplies(s, q));
  matches.sort(
    (a, b) => specificity(b) - specificity(a) || a.rateBps - b.rateBps || a.id.localeCompare(b.id),
  );
  return matches[0] ?? null;
}

function flatPrincipalForEmi(emi: number, rateBps: number, months: number): number {
  return Number(
    (BigInt(emi) * BigInt(months) * 120_000n) / (120_000n + BigInt(rateBps) * BigInt(months)),
  );
}

export function computeFees(
  product: ProductInput,
  principal: number,
): { basis: OfferCalc['fees']['basis']; lines: FeeLine[] } {
  const rows = product.fees.filter(
    (f: FeeLike) =>
      UPFRONT_FEE_KINDS.has(f.kind) && (f.percentBps !== null || f.flatMinor !== null),
  );
  if (rows.length > 0)
    return {
      basis: 'FEE_ROWS',
      lines: rows.map((f) => {
        const amountMinor = feeAmount(f, principal);
        return {
          kind: f.kind,
          label: f.label,
          amountMinor,
          gstMinor: f.gstApplicable ? gstOn(amountMinor) : 0,
          platform: f.platformFee,
        };
      }),
    };
  const bps = product.loan?.processingFeeBpsMax ?? null;
  if (bps !== null) {
    const amountMinor = feeAmount(
      {
        kind: 'PROCESSING',
        label: 'Processing fee (up to)',
        flatMinor: null,
        percentBps: bps,
        minMinor: null,
        maxMinor: null,
        gstApplicable: true,
        platformFee: false,
      },
      principal,
    );
    return {
      basis: 'PRODUCT_COLUMNS',
      lines: [
        {
          kind: 'PROCESSING',
          label: 'Processing fee (up to)',
          amountMinor,
          gstMinor: gstOn(amountMinor),
          platform: false,
        },
      ],
    };
  }
  return { basis: 'UNKNOWN', lines: [] };
}

export interface PriceResult {
  calc: OfferCalc | null;
  reasons: Reason[];
}

const rs = (code: string, status: Reason['status'], message: string): Reason => ({
  code,
  status,
  passed: status === 'pass',
  message,
});

/**
 * Money-dependent part of an assessment: tenure, rate (slab or "starting at"), income-based capacity (FOIR), caps,
 * EMI, fees, APR, total cost and affordability. Returns extra reasons (capacity / obligations / amount bounds).
 */
export function priceOffer(
  product: ProductInput,
  rule: EligibilityRule,
  profile: Profile,
  d: Derived,
  requested: number | undefined,
  cfg: EngineConfig,
): PriceResult {
  const loan = product.loan;
  const reasons: Reason[] = [];
  const assumptions: string[] = [];
  if (!loan) return { calc: null, reasons };

  // ── tenure ──
  const minT = rule.loan?.minTenureMonths ?? loan.minTenureMonths ?? 1;
  const maxT = rule.loan?.maxTenureMonths ?? loan.maxTenureMonths ?? 480;
  const matLimit = rule.age?.maxAtMaturity;
  const ageCap = matLimit !== undefined ? matLimit * 12 - d.ageMonths : undefined;
  const effMax = ageCap !== undefined ? Math.min(maxT, ageCap) : maxT;
  if (matLimit !== undefined) {
    if (effMax < minT)
      reasons.push(
        rs(
          'AGE_AT_MATURITY',
          'fail',
          `Even the shortest tenure (${minT} months) would take you past age ${matLimit} at the last EMI`,
        ),
      );
    else
      reasons.push(
        rs(
          'AGE_AT_MATURITY',
          'pass',
          `Tenure up to ${Math.floor(effMax / 12)} years keeps you within age ${matLimit} at maturity`,
        ),
      );
  }
  if (effMax < minT) return { calc: null, reasons };
  const desired = profile.tenureMonths ?? DEFAULT_TENURE_MONTHS[profile.categoryKey] ?? 36;
  const tenure = Math.min(Math.max(desired, minT), effMax);
  if (profile.tenureMonths !== undefined && tenure !== profile.tenureMonths)
    assumptions.push(
      `Tenure adjusted from ${profile.tenureMonths} to ${tenure} months to fit this lender's limits`,
    );
  else if (profile.tenureMonths === undefined)
    assumptions.push(`Tenure of ${tenure} months assumed (you can change it)`);

  // ── income capacity ──
  const foir = rule.obligations?.foirBps ?? cfg.defaultFoirBps;
  const income = d.monthlyIncomeMinor;
  const existing = profile.existingEmiMinor;
  const availableEmi =
    income !== undefined ? Math.floor((income * foir) / 10_000) - existing : undefined;
  if (income !== undefined && availableEmi !== undefined && availableEmi <= 0)
    reasons.push(
      rs(
        'OBLIGATIONS',
        'fail',
        `Existing EMIs of ${formatInr(existing)} already use ${Math.round((existing * 100) / Math.max(income, 1))}% of your income; lenders usually allow up to ${Math.round(foir / 100)}%`,
      ),
    );

  const flat = loan.rateType === 'FLAT';
  const rateFor = (amountProbe: number | undefined) => {
    const slab = pickSlab(product.slabs, {
      score: profile.creditScore,
      income,
      employerCategory: profile.employerCategory,
      ltvBps: d.requestedLtvBps,
      amount: amountProbe,
      tenure,
    });
    if (slab)
      return {
        bps: slab.rateBps,
        label: 'ESTIMATED' as RateLabel,
        slabId: slab.id,
        feeBps: slab.feeBps,
      };
    const base = loan.minRateBps ?? loan.maxRateBps;
    return {
      bps: base,
      label: (base === null ? 'UNKNOWN' : 'STARTING_AT') as RateLabel,
      slabId: null,
      feeBps: null,
    };
  };

  const minAmount = rule.loan?.minAmountMinor ?? loan.minAmountMinor;
  const productMax = rule.loan?.maxAmountMinor ?? loan.maxAmountMinor;
  const ltv = rule.property?.maxLtvBps ?? loan.maxLtvBps;
  const base =
    profile.propertyValueMinor ?? profile.collateralValueMinor ?? profile.vehiclePriceMinor;
  const collateralCap =
    ltv !== null && base !== undefined ? Math.floor((base * ltv) / 10_000) : undefined;

  const solve = (rateBps: number | null) => {
    const caps: { v: number; by: LimitedBy }[] = [];
    if (productMax !== null) caps.push({ v: productMax, by: 'PRODUCT_MAX' });
    if (collateralCap !== undefined) caps.push({ v: collateralCap, by: 'COLLATERAL' });
    if (availableEmi !== undefined && rateBps !== null)
      caps.push({
        v:
          availableEmi <= 0
            ? 0
            : flat
              ? flatPrincipalForEmi(availableEmi, rateBps, tenure)
              : principalForEmi(availableEmi, rateBps, tenure),
        by: 'INCOME',
      });
    caps.sort((a, b) => a.v - b.v);
    const lim = caps[0];
    const maxMinor = lim ? lim.v : null;
    const indicative =
      requested !== undefined
        ? maxMinor === null
          ? requested
          : Math.min(requested, maxMinor)
        : maxMinor;
    const limitedBy: LimitedBy =
      requested !== undefined && (maxMinor === null || requested <= maxMinor)
        ? 'REQUESTED'
        : (lim?.by ?? 'UNKNOWN');
    return { maxMinor, indicative, limitedBy };
  };

  let rate = rateFor(requested ?? minAmount ?? undefined);
  let s = solve(rate.bps);
  const second = rateFor(s.indicative ?? undefined);
  if (second.bps !== rate.bps || second.slabId !== rate.slabId) {
    rate = second;
    s = solve(rate.bps);
  }

  // ── amount reasons ──
  if (requested !== undefined && minAmount !== null && requested < minAmount)
    reasons.push(
      rs(
        'AMOUNT_MIN',
        'fail',
        `Requested ${formatInr(requested)} is below this lender's minimum of ${formatInr(minAmount)}`,
      ),
    );
  else if (
    s.maxMinor !== null &&
    minAmount !== null &&
    s.maxMinor < minAmount &&
    s.limitedBy !== 'REQUESTED'
  )
    reasons.push(
      rs(
        'AMOUNT_CAPACITY',
        'fail',
        `The most you could borrow here (${formatInr(s.maxMinor)}) is below this lender's minimum of ${formatInr(minAmount)}`,
      ),
    );
  else if (requested !== undefined && s.maxMinor !== null && requested > s.maxMinor) {
    const why =
      s.limitedBy === 'INCOME'
        ? `your income and existing EMIs (limit ${Math.round(foir / 100)}% of income)`
        : s.limitedBy === 'COLLATERAL'
          ? `the lender's ${Math.round((ltv ?? 0) / 100)}% loan-to-value limit`
          : `this lender's maximum`;
    reasons.push(
      rs(
        'AMOUNT_CAP',
        'near',
        `You asked for ${formatInr(requested)}; based on ${why} the indicative amount is up to ${formatInr(s.maxMinor)}`,
      ),
    );
  } else if (requested !== undefined)
    reasons.push(
      rs(
        'AMOUNT',
        'pass',
        `${formatInr(requested)} is within the indicative limit for this product`,
      ),
    );
  if (availableEmi !== undefined && availableEmi > 0) {
    reasons.push(
      rs(
        'OBLIGATIONS_OK',
        'pass',
        `Existing EMIs leave room within a ${Math.round(foir / 100)}% obligations limit`,
      ),
    );
  }
  if (income === undefined)
    assumptions.push('Income not provided: the amount is not limited by your income');
  else
    assumptions.push(
      `Amount limited so that EMIs (existing + new) stay within ${Math.round(foir / 100)}% of income`,
    );

  const P = s.indicative;
  const emi =
    P !== null && rate.bps !== null && P > 0
      ? flat
        ? flatEmiMinor(P, rate.bps, tenure)
        : emiMinor(P, rate.bps, tenure)
      : null;
  const fees =
    P !== null && P > 0
      ? computeFees(product, P)
      : { basis: 'UNKNOWN' as const, lines: [] as FeeLine[] };
  const upfront = fees.lines.reduce((a, l) => a + l.amountMinor, 0);
  const gst = fees.lines.reduce((a, l) => a + l.gstMinor, 0);
  const platform = fees.lines
    .filter((l) => l.platform)
    .reduce((a, l) => a + l.amountMinor + l.gstMinor, 0);
  const apr = P !== null && emi !== null ? aprBps(P, upfront + gst, emi, tenure) : null;
  const interest = P !== null && emi !== null ? emi * tenure - P : null;
  if (rate.label === 'STARTING_AT')
    assumptions.push(
      "Rate shown is the lender's starting rate; your final rate depends on their assessment",
    );
  if (rate.label === 'ESTIMATED')
    assumptions.push(
      "Estimated rate for your profile from the lender's rate card; final rate is set by the lender",
    );
  if (fees.basis === 'PRODUCT_COLUMNS')
    assumptions.push(
      'Fees: maximum processing fee from the product listing, plus 18% GST; other charges not included',
    );
  if (fees.basis === 'UNKNOWN')
    assumptions.push(
      'Fees not available: APR excludes fees. Ask the lender for the key facts statement',
    );
  if (flat) assumptions.push('Flat-rate product: interest is charged on the original loan amount');

  let level: AffordabilityLevel = 'UNKNOWN';
  let warning: string | null = null;
  let emiToIncome: number | null = null;
  let totalObl: number | null = null;
  if (income !== undefined && income > 0 && emi !== null) {
    emiToIncome = Math.floor((emi * 10_000) / income);
    totalObl = Math.floor(((emi + existing) * 10_000) / income);
    level = totalObl <= 4000 ? 'COMFORTABLE' : totalObl <= 5000 ? 'WATCH' : 'HIGH';
    if (level !== 'COMFORTABLE')
      warning = `This EMI plus your existing EMIs would be ${Math.round(totalObl / 100)}% of your net monthly income. Borrowing this much leaves less room for other expenses; consider a smaller amount or a longer tenure.`;
  }

  return {
    reasons,
    calc: {
      tenureMonths: tenure,
      amount: { indicativeMinor: P, maxMinor: s.maxMinor, limitedBy: s.limitedBy },
      rate: {
        bps: rate.bps,
        label: rate.label,
        minBps: loan.minRateBps,
        maxBps: loan.maxRateBps,
        slabId: rate.slabId,
      },
      emiMinor: emi,
      aprBps: apr,
      totalInterestMinor: interest,
      fees: {
        basis: fees.basis,
        upfrontMinor: upfront,
        gstMinor: gst,
        platformMinor: platform,
        lines: fees.lines,
      },
      totalCostMinor: interest !== null ? interest + upfront + gst : null,
      totalPayableMinor: P !== null && interest !== null ? P + interest + upfront + gst : null,
      affordability: { emiToIncomeBps: emiToIncome, totalObligationsBps: totalObl, level, warning },
      assumptions,
    },
  };
}
