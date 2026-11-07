/**
 * Client-side replica of the backend publish rules (docs/e1-catalog.md). It gives instant feedback while editing;
 * the authoritative list is GET /admin/products/:id/readiness (shown beside it) and publish itself.
 * Newer inputs are optional: a rule is only evaluated when its input is supplied.
 */
export interface ReadinessInput {
  partner?: { status: string } | null;
  dataSource: string | null;
  lastVerifiedAt: string | null;
  disclaimers: string[] | null;
  loan?: {
    maxAmountMinor: string | number | null; minRateBps: number | null; maxRateBps?: number | null; loanType?: string | null;
    aprBps?: number | null; aprMinBps?: number | null; kfsUrl?: string | null; rateType?: string | null; benchmark?: string | null;
  } | null;
  /** Number of fee rows on the product. */
  feeCount?: number;
  insurance?: {
    exclusions: string[] | null; policyType?: string | null; uin?: string | null; claimSettlementRatioBps?: number | null; csrYear?: number | null; csrSource?: string | null;
    premiumFromMinor?: string | number | null; premiumSource?: string | null; premiumAsOf?: string | null;
  } | null;
  /** Labels of required category fields that are empty (from the field schema). */
  missingRequired?: string[];
}
export interface ReadinessItem { id: string; label: string; ok: boolean; detail?: string; advisory?: boolean }

export const DEFAULT_MAX_DATA_AGE_DAYS = 90;
/** Loan types the cost illustration knows how to sample (mirrors the server). */
const ILLUSTRATABLE = ['PERSONAL', 'HOME', 'LAP', 'BUSINESS', 'EDUCATION', 'AUTO', 'TWO_WHEELER', 'GOLD', 'SECURITIES', 'BALANCE_TRANSFER'];
const DAY = 86_400_000;

export function checkReadiness(p: ReadinessInput, now: Date = new Date(), maxAgeDays: number = DEFAULT_MAX_DATA_AGE_DAYS): ReadinessItem[] {
  const out: ReadinessItem[] = [];
  out.push({ id: 'partner', label: 'Partner is approved', ok: p.partner?.status === 'APPROVED', detail: p.partner ? `Partner status: ${p.partner.status}` : 'Partner unknown' });
  out.push({ id: 'dataSource', label: 'Data source is set', ok: !!p.dataSource?.trim() });
  let fresh = false; let detail = 'Last verified date is missing';
  if (p.lastVerifiedAt) {
    const t = new Date(p.lastVerifiedAt).getTime();
    if (Number.isNaN(t)) detail = 'Last verified date is invalid';
    else {
      const age = Math.floor((now.getTime() - t) / DAY);
      fresh = age <= maxAgeDays; detail = fresh ? `Verified ${Math.max(age, 0)} day(s) ago (limit ${maxAgeDays})` : `Data older than ${maxAgeDays} days; re-verify`;
    }
  }
  out.push({ id: 'fresh', label: `Verified within ${maxAgeDays} days`, ok: fresh, detail });
  out.push({ id: 'disclaimer', label: 'At least one disclaimer', ok: (p.disclaimers?.length ?? 0) > 0 });
  if (p.loan) {
    const l = p.loan;
    out.push({ id: 'loan', label: 'Loan has a maximum amount or a minimum rate', ok: l.maxAmountMinor != null && l.maxAmountMinor !== '' || l.minRateBps != null });
    if (p.feeCount !== undefined && p.feeCount > 0 && l.aprBps !== undefined)
      out.push({ id: 'apr', label: 'APR is given because fees are listed', ok: l.aprBps != null || l.aprMinBps != null, detail: `${p.feeCount} fee row(s) listed` });
    if (l.kfsUrl !== undefined) {
      const canIllustrate = (l.minRateBps != null || l.maxRateBps != null) && ILLUSTRATABLE.includes((l.loanType ?? '').toUpperCase());
      out.push({ id: 'kfs', label: 'Key Fact Statement link, or enough data for a cost illustration', ok: !!l.kfsUrl || canIllustrate, detail: l.kfsUrl ? 'KFS link present' : canIllustrate ? 'A cost illustration can be computed from the rate' : 'Add a KFS URL or a rate' });
    }
    if (l.rateType === 'FLOATING') out.push({ id: 'benchmark', label: 'Floating-rate loans name their benchmark', ok: !!l.benchmark?.trim() });
  }
  if (p.insurance) {
    out.push({ id: 'exclusions', label: 'Insurance lists at least one exclusion', ok: (p.insurance.exclusions?.length ?? 0) > 0 });
    const i = p.insurance;
    const pt = (i.policyType ?? '').toUpperCase();
    if (i.uin !== undefined && (pt === 'HEALTH' || pt === 'TERM')) {
      out.push({ id: 'uin', label: 'IRDAI UIN is given (health and term)', ok: !!i.uin?.trim() });
      if (i.claimSettlementRatioBps != null) out.push({ id: 'csr', label: 'Claim settlement ratio carries its year and source', ok: !!i.csrYear && !!i.csrSource?.trim() });
    }
    if (i.premiumFromMinor != null && i.premiumFromMinor !== '') out.push({ id: 'premium', label: 'Indicative premium carries its source and date', ok: !!i.premiumSource?.trim() && !!i.premiumAsOf });
    out.push({ id: 'insSwitch', label: 'Insurance distribution switch is on (setting compliance.insurance_distribution_enabled)', ok: true, advisory: true, detail: 'Cannot be checked from here; publish reports it if off.' });
  }
  if (p.missingRequired !== undefined) out.push({ id: 'required', label: 'Required category fields are filled in', ok: p.missingRequired.length === 0, detail: p.missingRequired.length ? `Missing: ${p.missingRequired.join(', ')}` : undefined });
  return out;
}
export const isReady = (items: ReadinessItem[]) => items.every((i) => i.ok || i.advisory);
