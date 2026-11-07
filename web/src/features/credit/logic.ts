import { z } from 'zod';
import type { ScoreBand } from './types';

export const SCORE_MIN = 300;
export const SCORE_MAX = 900;

export const BAND_META: Record<ScoreBand, { label: string; color: string; range: string; message: string }> = {
  POOR: { label: 'Needs work', color: '#dc2626', range: '300 to 549', message: 'Your score is low right now. The improvement plan below shows the quickest ways to move it up.' },
  FAIR: { label: 'Fair', color: '#ea580c', range: '550 to 649', message: 'You are building your credit. A few steady habits can lift you into the good range.' },
  GOOD: { label: 'Good', color: '#ca8a04', range: '650 to 749', message: 'A good score. Lenders will generally consider you, and small improvements can unlock better terms.' },
  VERY_GOOD: { label: 'Very good', color: '#16a34a', range: '750 to 799', message: 'A strong score. Keep up your on-time payments and low utilisation.' },
  EXCELLENT: { label: 'Excellent', color: '#15803d', range: '800 to 900', message: 'An excellent score. Protect it by keeping accounts in good standing.' },
};
export const BAND_ORDER: ScoreBand[] = ['POOR', 'FAIR', 'GOOD', 'VERY_GOOD', 'EXCELLENT'];

/** 0..1 position of a score on the gauge. */
export function scoreFraction(score: number): number {
  return Math.min(1, Math.max(0, (score - SCORE_MIN) / (SCORE_MAX - SCORE_MIN)));
}

/** Point on a semicircle gauge (left=0, right=1). Angle in radians sweeps PI..0 through the top. */
export function gaugePoint(frac: number, cx: number, cy: number, r: number): { x: number; y: number } {
  const a = Math.PI * (1 - frac);
  return { x: cx + r * Math.cos(a), y: cy - r * Math.sin(a) };
}

export function arcPath(f0: number, f1: number, cx: number, cy: number, r: number): string {
  const p0 = gaugePoint(f0, cx, cy, r);
  const p1 = gaugePoint(f1, cx, cy, r);
  const large = f1 - f0 > 0.5 ? 1 : 0;
  return `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
}

export const rupees = (paise: number): string =>
  `₹${new Intl.NumberFormat('en-IN').format(Math.round(paise / 100))}`;

const ageYears = (dob: string, now = new Date()): number => (now.getTime() - new Date(`${dob}T00:00:00Z`).getTime()) / (365.25 * 86_400_000);

export const pullSchema = z.object({
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Enter a valid PAN, for example ABCDE1234F'),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth').refine((d) => { const a = ageYears(d); return a >= 18 && a <= 100; }, 'You must be 18 or older'),
  name: z.string().trim().min(2, 'Enter your full name as on your PAN').max(100),
});
export type PullForm = z.input<typeof pullSchema>;

export const ALERT_COPY: Record<string, { title: string; body: (p: Record<string, unknown>) => string }> = {
  SCORE_DROP: { title: 'Score dropped', body: (p) => `Your score fell by ${String(p.points)} points (${String(p.from)} to ${String(p.to)}).` },
  NEW_ENQUIRY: { title: 'New enquiry', body: (p) => `${String(p.count)} new credit enquiry on your report. If you did not apply, review it and see the dispute guide.` },
  NEW_ACCOUNT: { title: 'New account', body: () => 'A new account appeared on your report. If it is not yours, see the dispute guide.' },
};
