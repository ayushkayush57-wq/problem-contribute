import type { AdapterPlan } from './types';

/** All money is integer paise (bigint). GST is applied once, on base premium plus selected riders. */
export function gstOn(amountMinor: bigint, gstBps: number): bigint {
  return (amountMinor * BigInt(gstBps) + 5000n) / 10000n;
}

export interface PriceBreakdown {
  basePremiumMinor: bigint;
  ridersMinor: bigint;
  discountsMinor: bigint;
  subtotalMinor: bigint;
  gstMinor: bigint;
  totalMinor: bigint;
}

/** Total payable for a plan with the given optional riders selected. Discounts are already reflected in the base. */
export function priceFor(
  plan: Pick<AdapterPlan, 'basePremiumMinor' | 'gstBps' | 'riders'>,
  selectedKeys: ReadonlySet<string> | readonly string[],
): PriceBreakdown {
  const sel = selectedKeys instanceof Set ? selectedKeys : new Set(selectedKeys);
  const ridersMinor = plan.riders
    .filter((r) => sel.has(r.key))
    .reduce((a, r) => a + r.premiumMinor, 0n);
  const subtotalMinor = plan.basePremiumMinor + ridersMinor;
  const gstMinor = gstOn(subtotalMinor, plan.gstBps);
  return {
    basePremiumMinor: plan.basePremiumMinor,
    ridersMinor,
    discountsMinor: 0n,
    subtotalMinor,
    gstMinor,
    totalMinor: subtotalMinor + gstMinor,
  };
}
