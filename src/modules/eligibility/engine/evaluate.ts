import { ruleChecks } from './checks';
import { OfferCalc, priceOffer } from './offer';
import { derive, Derived, Profile, requestedAmount } from './profile';
import { EngineConfig, ProductInput, Reason, Verdict } from './types';

export const ENGINE_VERSION = 1;

export interface Assessment {
  product: ProductInput;
  verdict: Verdict;
  reasons: Reason[];
  calc: OfferCalc | null;
  score: number;
  components: { fit: number; rate: number; cost: number; speed: number; features: number };
  placement: 'SPONSORED_SLOT' | 'ORGANIC' | 'NOT_ELIGIBLE';
  /** 1-based position among organic eligible/maybe offers; null for the sponsored slot and ineligible products */
  rank: number | null;
}

/** NOT_ELIGIBLE if any hard failure; else MAYBE if anything is unknown or capped; else ELIGIBLE. */
export function verdictOf(reasons: Reason[]): Verdict {
  if (reasons.some((r) => r.status === 'fail')) return 'NOT_ELIGIBLE';
  if (reasons.some((r) => r.status === 'unknown' || r.status === 'near')) return 'MAYBE';
  return 'ELIGIBLE';
}

/** Pure: one product against one applicant. Scores/ranks are filled in by evaluateAll. */
export function assess(
  product: ProductInput,
  profile: Profile,
  d: Derived,
  cfg: EngineConfig,
): Pick<Assessment, 'product' | 'verdict' | 'reasons' | 'calc'> {
  const requested = requestedAmount(profile);
  const base = ruleChecks(product.rule, { profile, derived: d, requested });
  const priced = priceOffer(product, product.rule, profile, d, requested, cfg);
  const reasons = [...base, ...priced.reasons];
  return { product, verdict: verdictOf(reasons), reasons, calc: priced.calc };
}

// ───────── ranking ─────────
const clamp = (n: number): number => Math.max(0, Math.min(100, n));

/** Higher is better; min-max over the candidates, unknown values get a neutral-low 40. */
function normalise(values: (number | null)[], lowerIsBetter: boolean): number[] {
  const known = values.filter((v): v is number => v !== null);
  if (known.length === 0) return values.map(() => 40);
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  return values.map((v) => {
    if (v === null) return 40;
    if (hi === lo) return 100;
    const t = (v - lo) / (hi - lo);
    return clamp(Math.round((lowerIsBetter ? 1 - t : t) * 100));
  });
}

function speedScore(p: ProductInput): number {
  const l = p.loan;
  if (!l) return 40;
  if (l.instant) return 100;
  const h = l.disbursalHours ?? l.expectedTatHours;
  if (h === null) return 40;
  return h <= 2 ? 95 : h <= 24 ? 85 : h <= 72 ? 60 : h <= 168 ? 35 : 15;
}

function featureScore(p: ProductInput, calc: OfferCalc | null): number {
  const l = p.loan;
  const flags = [
    l?.digitalProcess === true,
    l?.preApprovedAvailable === true,
    l?.prepaymentPolicy === 'FREE',
    l?.foreclosureChargeBps === 0,
    l?.instant === true,
    calc?.fees.basis === 'FEE_ROWS',
  ];
  return Math.round((flags.filter(Boolean).length / flags.length) * 100);
}

function fitScore(reasons: Reason[], verdict: Verdict): number {
  if (verdict === 'ELIGIBLE') return 100;
  if (verdict === 'NOT_ELIGIBLE') return 0;
  const near = reasons.filter((r) => r.status === 'near').length;
  const unknown = reasons.filter((r) => r.status === 'unknown').length;
  return clamp(70 - 8 * near - 5 * unknown);
}

/**
 * Evaluates every product for one applicant and ranks the result. Pure and deterministic: the same inputs
 * (including `now`) always give the same output, which is what makes decisions replayable.
 *
 * score = round( (w.fit*fit + w.rate*rate + w.cost*cost + w.speed*speed + w.features*features) / sum(w) )
 * Sponsorship is NOT an input to the score or to the verdict. Sponsored products that are eligible/maybe
 * occupy a separate, labelled slot (at most cfg.sponsoredSlots, best organic score first).
 */
export function evaluateAll(
  products: ProductInput[],
  profile: Profile,
  cfg: EngineConfig,
  now: Date,
): Assessment[] {
  const d = derive(profile, now);
  const base = products.map((p) => assess(p, profile, d, cfg));
  const live = base.filter((a) => a.verdict !== 'NOT_ELIGIBLE');
  const rateN = normalise(
    live.map((a) => a.calc?.rate.bps ?? null),
    true,
  );
  const costN = normalise(
    live.map((a) =>
      a.calc?.totalCostMinor != null && a.calc.amount.indicativeMinor
        ? Math.floor((a.calc.totalCostMinor * 10_000) / a.calc.amount.indicativeMinor)
        : null,
    ),
    true,
  );
  const w = cfg.weights;
  const wSum = w.fit + w.rate + w.cost + w.speed + w.features || 1;
  const scored = new Map<string, Pick<Assessment, 'score' | 'components'>>();
  live.forEach((a, i) => {
    const components = {
      fit: fitScore(a.reasons, a.verdict),
      rate: rateN[i]!,
      cost: costN[i]!,
      speed: speedScore(a.product),
      features: featureScore(a.product, a.calc),
    };
    const score = Math.round(
      (w.fit * components.fit +
        w.rate * components.rate +
        w.cost * components.cost +
        w.speed * components.speed +
        w.features * components.features) /
        wSum,
    );
    scored.set(a.product.productId, { score, components });
  });
  const order = (a: Assessment, b: Assessment): number =>
    b.score - a.score ||
    (a.calc?.rate.bps ?? Infinity) - (b.calc?.rate.bps ?? Infinity) ||
    a.product.productId.localeCompare(b.product.productId);

  const all: Assessment[] = base.map((a) => ({
    ...a,
    ...(scored.get(a.product.productId) ?? {
      score: 0,
      components: { fit: 0, rate: 0, cost: 0, speed: 0, features: 0 },
    }),
    placement: a.verdict === 'NOT_ELIGIBLE' ? 'NOT_ELIGIBLE' : 'ORGANIC',
    rank: null,
  }));
  const ranked = all.filter((a) => a.verdict !== 'NOT_ELIGIBLE').sort(order);
  const slot = ranked.filter((a) => a.product.sponsored).slice(0, Math.max(0, cfg.sponsoredSlots));
  for (const a of slot) a.placement = 'SPONSORED_SLOT';
  ranked
    .filter((a) => a.placement === 'ORGANIC')
    .forEach((a, i) => {
      a.rank = i + 1;
    });
  // final order: sponsored slot, organic by rank, then ineligible (stable by name)
  const rest = all
    .filter((a) => a.verdict === 'NOT_ELIGIBLE')
    .sort(
      (a, b) =>
        a.product.name.localeCompare(b.product.name) ||
        a.product.productId.localeCompare(b.product.productId),
    );
  return [...slot, ...ranked.filter((a) => a.placement === 'ORGANIC'), ...rest];
}
