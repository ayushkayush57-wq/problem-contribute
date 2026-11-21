import { FlaskConical } from 'lucide-react';
import { Badge } from '@/components/ui/primitives';
import { titleCase } from '@/lib/formatting';

export function SimulatedExtractionBadge() {
  return (
    <Badge
      tone="warning"
      data-testid="simulated-extraction-badge"
      title="These values come from a development simulator, not a real document reader"
    >
      <FlaskConical className="size-3.5" aria-hidden />
      Simulated extraction
    </Badge>
  );
}

const STATUS_TONE = {
  ACTIVE: 'success',
  PENDING_SCAN: 'info',
  INFECTED: 'danger',
  EXPIRED: 'warning',
  DELETED: 'neutral',
} as const;
/** Status is always a text label, never colour alone. */
export function DocStatusBadge({ status }: { status: keyof typeof STATUS_TONE | string }) {
  const label =
    status === 'PENDING_SCAN'
      ? 'Being scanned'
      : status === 'INFECTED'
        ? 'Blocked by security scan'
        : titleCase(status);
  return (
    <Badge
      tone={
        (STATUS_TONE as Record<string, 'success' | 'info' | 'danger' | 'warning' | 'neutral'>)[
          status
        ] ?? 'neutral'
      }
    >
      {label}
    </Badge>
  );
}

export function ExpiryNote({ expiry, expiresAt }: { expiry: string; expiresAt: string | null }) {
  if (expiry === 'NONE' || !expiresAt) return null;
  const d = new Date(expiresAt).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  if (expiry === 'EXPIRED') return <Badge tone="warning">Expired on {d}</Badge>;
  if (expiry === 'EXPIRING_SOON') return <Badge tone="warning">Expires soon, {d}</Badge>;
  return <span className="text-xs text-muted">Valid until {d}</span>;
}

export const fmtSize = (n: number): string =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;
export const confidenceLabel = (bps: number): string => `${Math.round(bps / 100)}%`;

const FIELD_LABELS: Record<string, string> = {
  panNumber: 'PAN',
  fullName: 'Name',
  dobYear: 'Birth year',
  aadhaarLast4: 'Aadhaar, last 4 digits',
  state: 'State',
  pincode: 'Pincode',
  city: 'City',
  employerName: 'Employer',
  month: 'Month',
  grossMonthlyMinor: 'Gross monthly pay',
  netMonthlyMinor: 'Net monthly pay',
  accountLast4: 'Account, last 4 digits',
  bankName: 'Bank',
  periodFrom: 'Period from',
  periodTo: 'Period to',
  avgBalanceMinor: 'Average balance',
  assessmentYear: 'Assessment year',
  netMonthlyIncomeMinor: 'Net monthly income',
  name: 'Name',
  grossTotalIncomeMinor: 'Gross total income',
  grossSalaryMinor: 'Gross salary',
};
export const fieldLabel = (n: string): string => FIELD_LABELS[n] ?? titleCase(n);

/** Money fields travel as paise strings; the customer edits them in rupees. */
export const isMoneyField = (n: string): boolean => n.endsWith('Minor');
export const toEditValue = (n: string, v: string): string =>
  isMoneyField(n) && /^\d+$/.test(v) ? String(Number(v) / 100) : v;
export const fromEditValue = (n: string, v: string): string =>
  isMoneyField(n) ? String(Math.round(Number(v) * 100)) : v.trim();
