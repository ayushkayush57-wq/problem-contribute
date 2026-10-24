/**
 * Client-side replica of the backend `assertPublishable` rules (docs/_parts/C section 2.2).
 * There is no dry-run endpoint, so this is advisory; publish still returns the authoritative `problems[]`.
 */
export interface ReadinessInput {
  partner?: { status: string } | null;
  dataSource: string | null;
  lastVerifiedAt: string | null;
  disclaimers: string[] | null;
  loan?: { maxAmountMinor: string | number | null; minRateBps: number | null } | null;
  insurance?: { exclusions: string[] | null } | null;
}
export interface ReadinessItem { id: string; label: string; ok: boolean; detail?: string; advisory?: boolean }

export const DEFAULT_MAX_DATA_AGE_DAYS = 90;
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
  if (p.loan) out.push({ id: 'loan', label: 'Loan has a maximum amount or a minimum rate', ok: p.loan.maxAmountMinor != null && p.loan.maxAmountMinor !== '' || p.loan.minRateBps != null });
  if (p.insurance) {
    out.push({ id: 'exclusions', label: 'Insurance lists at least one exclusion', ok: (p.insurance.exclusions?.length ?? 0) > 0 });
    out.push({ id: 'insSwitch', label: 'Insurance distribution switch is on (setting compliance.insurance_distribution_enabled)', ok: true, advisory: true, detail: 'Cannot be checked from here; publish reports it if off.' });
  }
  return out;
}
export const isReady = (items: ReadinessItem[]) => items.every((i) => i.ok || i.advisory);
