import Decimal from 'decimal.js';
import { ConversionType } from '../../generated/prisma/client';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export interface RuleLite {
  id: string;
  model: 'FIXED' | 'PERCENT' | 'HYBRID' | 'TIERED';
  trigger: ConversionType;
  categoryId: string | null;
  productId: string | null;
  campaignId: string | null;
  publisherId: string | null;
  fixedMinor: bigint | null;
  percentBps: number | null;
  tiers: unknown;
  maxPerConversionMinor: bigint | null;
  currency: string;
  priority: number;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  active: boolean;
  createdAt: Date;
}

export interface SelectCtx {
  type: ConversionType;
  categoryId: string | null;
  productId: string | null;
  campaignId: string;
  publisherId: string;
  at: Date;
}

/** publisher+campaign > campaign > publisher > product > category > global */
export function specificity(
  r: Pick<RuleLite, 'categoryId' | 'productId' | 'campaignId' | 'publisherId'>,
): number {
  if (r.publisherId && r.campaignId) return 7;
  if (r.campaignId) return 4;
  if (r.publisherId) return 3;
  if (r.productId) return 2;
  if (r.categoryId) return 1;
  return 0;
}

/** Picks the commercial agreement that was in force when the conversion happened. */
export function selectRule(rules: RuleLite[], c: SelectCtx): RuleLite | null {
  const ok = rules.filter(
    (r) =>
      r.active &&
      r.trigger === c.type &&
      r.effectiveFrom <= c.at &&
      (!r.effectiveTo || r.effectiveTo > c.at) &&
      (!r.categoryId || r.categoryId === c.categoryId) &&
      (!r.productId || r.productId === c.productId) &&
      (!r.campaignId || r.campaignId === c.campaignId) &&
      (!r.publisherId || r.publisherId === c.publisherId),
  );
  ok.sort(
    (a, b) =>
      specificity(b) - specificity(a) ||
      a.priority - b.priority ||
      b.effectiveFrom.getTime() - a.effectiveFrom.getTime() ||
      a.id.localeCompare(b.id),
  );
  return ok[0] ?? null;
}

export interface Tier {
  minCount: number;
  fixedMinor?: number;
  percentBps?: number;
}

export type CalcResult =
  | { ok: true; amountMinor: bigint; inputs: Record<string, unknown> }
  | { ok: false; reason: 'BASIS_MISSING' | 'RULE_INVALID' };

const pct = (basis: bigint, bps: number): Decimal =>
  new Decimal(basis.toString()).mul(bps).div(10_000);
const toMinor = (d: Decimal): bigint =>
  BigInt(d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0));

/** All arithmetic in decimal.js, rounded half-up to whole paise, then capped. Never negative. */
export function compute(
  rule: RuleLite,
  ctx: { basisMinor: bigint | null; monthCount: number },
): CalcResult {
  let fixed: bigint = rule.fixedMinor ?? 0n;
  let bps: number | null = rule.percentBps;
  const inputs: Record<string, unknown> = {
    model: rule.model,
    basisMinor: ctx.basisMinor?.toString() ?? null,
    monthCount: ctx.monthCount,
  };

  if (rule.model === 'TIERED') {
    const tiers = (Array.isArray(rule.tiers) ? (rule.tiers as Tier[]) : [])
      .filter((t) => Number.isInteger(t.minCount) && t.minCount >= 1)
      .sort((a, b) => a.minCount - b.minCount);
    const hit = [...tiers].reverse().find((t) => ctx.monthCount >= t.minCount);
    if (!hit) return { ok: false, reason: 'RULE_INVALID' };
    fixed = BigInt(hit.fixedMinor ?? 0);
    bps = hit.percentBps ?? null;
    inputs.tier = hit;
  }
  const usesPercent =
    rule.model === 'PERCENT' ||
    rule.model === 'HYBRID' ||
    (rule.model === 'TIERED' && bps !== null);
  let amount = 0n;
  if (rule.model === 'FIXED' || rule.model === 'HYBRID' || rule.model === 'TIERED') amount += fixed;
  if (usesPercent) {
    if (bps === null) return { ok: false, reason: 'RULE_INVALID' };
    if (ctx.basisMinor === null) return { ok: false, reason: 'BASIS_MISSING' }; // never assume a basis
    amount += toMinor(pct(ctx.basisMinor, bps));
  }
  if (rule.model === 'FIXED' && rule.fixedMinor === null)
    return { ok: false, reason: 'RULE_INVALID' };
  if (rule.maxPerConversionMinor !== null && amount > rule.maxPerConversionMinor) {
    inputs.capped = true;
    amount = rule.maxPerConversionMinor;
  }
  if (amount < 0n) amount = 0n;
  return { ok: true, amountMinor: amount, inputs };
}
