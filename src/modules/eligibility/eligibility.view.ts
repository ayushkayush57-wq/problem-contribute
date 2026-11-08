import { Assessment } from './engine/evaluate';
import { Reason } from './engine/types';

const s = (n: number | null | undefined): string | null =>
  n === null || n === undefined ? null : String(n);

/** The customer-facing shape of one assessed product. Money is paise as strings, rates in bps. */
export interface OfferView {
  offerId: string;
  productSlug: string;
  productName: string;
  lender: { id: string; name: string };
  verdict: Assessment['verdict'];
  placement: Assessment['placement'];
  rank: number | null;
  matchScore: number;
  components: Assessment['components'];
  /** true for products with a commercial sponsorship; always labelled, never affects the verdict or score */
  sponsored: boolean;
  reasons: Reason[];
  amount: { indicativeMinor: string | null; maxMinor: string | null; limitedBy: string } | null;
  rate: {
    bps: number | null;
    label: string;
    minBps: number | null;
    maxBps: number | null;
    slabId: string | null;
  } | null;
  tenureMonths: number | null;
  emiMinor: string | null;
  aprBps: number | null;
  totalInterestMinor: string | null;
  totalCostMinor: string | null;
  totalPayableMinor: string | null;
  fees: {
    basis: string;
    upfrontMinor: string;
    gstMinor: string;
    platformMinor: string;
    lines: {
      kind: string;
      label: string;
      amountMinor: string;
      gstMinor: string;
      platform: boolean;
    }[];
  } | null;
  affordability: {
    emiToIncomeBps: number | null;
    totalObligationsBps: number | null;
    level: string;
    warning: string | null;
  } | null;
  assumptions: string[];
  ruleSource: { source: string; version: number | null };
  speed: { instant: boolean | null; tatHours: number | null };
  dataSource: string | null;
  lastVerifiedAt: string | null;
}

export function toOfferView(a: Assessment, offerId: string): OfferView {
  const c = a.calc;
  return {
    offerId,
    productSlug: a.product.slug,
    productName: a.product.name,
    lender: a.product.lender,
    verdict: a.verdict,
    placement: a.placement,
    rank: a.rank,
    matchScore: a.score,
    components: a.components,
    sponsored: a.product.sponsored,
    reasons: a.reasons,
    amount: c
      ? {
          indicativeMinor: s(c.amount.indicativeMinor),
          maxMinor: s(c.amount.maxMinor),
          limitedBy: c.amount.limitedBy,
        }
      : null,
    rate: c ? c.rate : null,
    tenureMonths: c?.tenureMonths ?? null,
    emiMinor: s(c?.emiMinor),
    aprBps: c?.aprBps ?? null,
    totalInterestMinor: s(c?.totalInterestMinor),
    totalCostMinor: s(c?.totalCostMinor),
    totalPayableMinor: s(c?.totalPayableMinor),
    fees: c
      ? {
          basis: c.fees.basis,
          upfrontMinor: String(c.fees.upfrontMinor),
          gstMinor: String(c.fees.gstMinor),
          platformMinor: String(c.fees.platformMinor),
          lines: c.fees.lines.map((l) => ({
            kind: l.kind,
            label: l.label,
            amountMinor: String(l.amountMinor),
            gstMinor: String(l.gstMinor),
            platform: l.platform,
          })),
        }
      : null,
    affordability: c ? c.affordability : null,
    assumptions: c?.assumptions ?? [],
    ruleSource: {
      source: a.product.ruleSource.source,
      version: a.product.ruleSource.source === 'RULE_VERSION' ? a.product.ruleSource.version : null,
    },
    speed: {
      instant: a.product.loan?.instant ?? null,
      tatHours: a.product.loan?.disbursalHours ?? a.product.loan?.expectedTatHours ?? null,
    },
    dataSource: a.product.dataSource,
    lastVerifiedAt: a.product.lastVerifiedAt,
  };
}
