import { Prisma } from '../../generated/prisma/client';

type Db = Prisma.TransactionClient;

/** Slabs that are in force at `at`: ACTIVE, started, and not yet ended. */
export const activeSlabWhere = (at: Date): Prisma.LoanRateSlabWhereInput => ({
  status: 'ACTIVE',
  effectiveFrom: { lte: at },
  OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
});

/**
 * Ends ACTIVE slabs of an older version once a newer version exists. An older slab ends when the new one starts
 * (or one second after it started, to satisfy effective_to > effective_from). It is only flagged RETIRED once that
 * moment has passed, so a scheduled (future-dated) rate card never hides the rates that are still in force.
 */
export async function retireOlderSlabs(
  db: Db,
  productId: string,
  newVersion: number,
  newFrom: Date,
): Promise<number> {
  const old = await db.loanRateSlab.findMany({
    where: { productId, status: 'ACTIVE', version: { lt: newVersion } },
  });
  const now = Date.now();
  for (const s of old) {
    const end =
      s.effectiveTo ??
      (newFrom.getTime() > s.effectiveFrom.getTime()
        ? newFrom
        : new Date(s.effectiveFrom.getTime() + 1000));
    await db.loanRateSlab.update({
      where: { id: s.id },
      data: { effectiveTo: end, status: end.getTime() <= now ? 'RETIRED' : 'ACTIVE' },
    });
  }
  return old.length;
}

/** Publishing a product makes its DRAFT slab version live and retires older versions. */
export async function activateDraftSlabs(
  db: Db,
  productId: string,
  actor: string,
): Promise<number> {
  const drafts = await db.loanRateSlab.findMany({ where: { productId, status: 'DRAFT' } });
  if (drafts.length === 0) return 0;
  const version = Math.max(...drafts.map((d) => d.version));
  const from = new Date(Math.min(...drafts.map((d) => d.effectiveFrom.getTime())));
  await retireOlderSlabs(db, productId, version, from);
  await db.loanRateSlab.updateMany({
    where: { productId, status: 'DRAFT' },
    data: { status: 'ACTIVE', approvedBy: actor },
  });
  return drafts.length;
}

/**
 * Appends a row to the immutable rate_snapshots history. Uses the in-force slab range when slabs exist,
 * otherwise the product's headline min/max rate. Writes nothing when no rate is known.
 */
export async function snapshotRates(db: Db, productId: string, source: string): Promise<boolean> {
  const p = await db.product.findUnique({
    where: { id: productId },
    select: {
      id: true,
      partnerId: true,
      categoryId: true,
      loan: { select: { minRateBps: true, maxRateBps: true } },
    },
  });
  if (!p?.loan) return false;
  const slabs = await db.loanRateSlab.findMany({
    where: { productId, ...activeSlabWhere(new Date()) },
    select: { rateBps: true },
  });
  let min = p.loan.minRateBps;
  let max = p.loan.maxRateBps;
  if (slabs.length) {
    min = Math.min(...slabs.map((s) => s.rateBps));
    max = Math.max(...slabs.map((s) => s.rateBps));
  }
  if (min === null && max === null) return false;
  await db.rateSnapshot.create({
    data: {
      productId: p.id,
      partnerId: p.partnerId,
      categoryId: p.categoryId,
      rateMinBps: min,
      rateMaxBps: max,
      source: source.slice(0, 300),
    },
  });
  return true;
}
