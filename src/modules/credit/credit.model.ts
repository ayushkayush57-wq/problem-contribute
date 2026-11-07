import {
  bandFor,
  CanonicalCreditReport,
  CreditAccount,
  ScoreBand,
} from '../../integrations/credit/credit.port';

/**
 * Transparent, rule-based credit model used for the factor explainer, the what-if SCORE SIMULATOR and the IMPROVEMENT
 * PLAN. It is NOT a bureau's algorithm (those are proprietary): every number below is a documented assumption chosen to
 * be directionally right and monotonic, and every output is labelled an ESTIMATE. See docs/e5-credit.md.
 */
export const MODEL_VERSION = 'rules-v1';

export type FactorKey =
  'PAYMENT_HISTORY' | 'UTILISATION' | 'CREDIT_AGE' | 'CREDIT_MIX' | 'NEW_ENQUIRIES';

/** Approximate relative importance used for explanation (commonly cited ranges; bureau models differ). */
export const FACTOR_WEIGHTS: {
  key: FactorKey;
  label: string;
  weightPct: number;
  description: string;
}[] = [
  {
    key: 'PAYMENT_HISTORY',
    label: 'Payment history',
    weightPct: 35,
    description:
      'Whether you pay EMIs and card bills on time. Late payments stay visible for years.',
  },
  {
    key: 'UTILISATION',
    label: 'Credit utilisation',
    weightPct: 30,
    description: 'How much of your card limits you use. Staying under about 30% is a common guide.',
  },
  {
    key: 'CREDIT_AGE',
    label: 'Age of credit',
    weightPct: 15,
    description: 'How long your accounts have been open. Older, well-managed accounts help.',
  },
  {
    key: 'CREDIT_MIX',
    label: 'Credit mix',
    weightPct: 10,
    description: 'A healthy mix of secured and unsecured credit shows you can manage both.',
  },
  {
    key: 'NEW_ENQUIRIES',
    label: 'New credit enquiries',
    weightPct: 10,
    description:
      'Many applications in a short time can lower your score. Checking your own score does not.',
  },
];

export interface FactorView {
  key: FactorKey;
  label: string;
  weightPct: number;
  status: 'STRONG' | 'OK' | 'WEAK';
  value: string;
  tip: string;
}

const MONTHS = (iso: string, asOf: Date): number =>
  (asOf.getUTCFullYear() - Number(iso.slice(0, 4))) * 12 +
  (asOf.getUTCMonth() + 1 - Number(iso.slice(5, 7)));

export function computeFactors(r: CanonicalCreditReport, asOf = new Date()): FactorView[] {
  const w = (k: FactorKey): { label: string; weightPct: number } =>
    FACTOR_WEIGHTS.find((f) => f.key === k)!;
  const recentEnq = r.enquiries.filter((e) => MONTHS(e.date, asOf) <= 12).length;
  const types = new Set(r.accounts.map((a) => a.type)).size;
  const pay = r.paymentHistory.onTimePct;
  const util = r.utilisation.pct;
  const oldest = r.ageOfCredit.oldestMonths;
  return [
    {
      key: 'PAYMENT_HISTORY',
      ...w('PAYMENT_HISTORY'),
      status: r.dues.accountsWithDues > 0 || pay < 90 ? 'WEAK' : pay < 97 ? 'OK' : 'STRONG',
      value: `${pay}% of payments on time (last 24 months)`,
      tip: 'Automate EMIs and card minimums so no due date is missed.',
    },
    {
      key: 'UTILISATION',
      ...w('UTILISATION'),
      status: util > 50 ? 'WEAK' : util > 30 ? 'OK' : 'STRONG',
      value: `${util}% of card limits in use`,
      tip: 'Pay card bills before the statement date or ask for a higher limit, aiming under 30%.',
    },
    {
      key: 'CREDIT_AGE',
      ...w('CREDIT_AGE'),
      status: oldest >= 60 ? 'STRONG' : oldest >= 24 ? 'OK' : 'WEAK',
      value: `Oldest account ${Math.floor(oldest / 12)} yr ${oldest % 12} mo`,
      tip: 'Keep your oldest accounts open and in good standing.',
    },
    {
      key: 'CREDIT_MIX',
      ...w('CREDIT_MIX'),
      status: types >= 3 ? 'STRONG' : types === 2 ? 'OK' : 'WEAK',
      value: `${types} type${types === 1 ? '' : 's'} of credit`,
      tip: 'Only borrow when you need to; do not take credit just to improve the mix.',
    },
    {
      key: 'NEW_ENQUIRIES',
      ...w('NEW_ENQUIRIES'),
      status: recentEnq <= 1 ? 'STRONG' : recentEnq <= 3 ? 'OK' : 'WEAK',
      value: `${recentEnq} enquir${recentEnq === 1 ? 'y' : 'ies'} in the last 12 months`,
      tip: 'Space out loan and card applications and compare using soft checks first.',
    },
  ];
}

// ───────── what-if rule model ─────────

/** Score points lost at a given revolving utilisation, linear between these knots. */
const UTIL_KNOTS: [number, number][] = [
  [0, 0],
  [10, 0],
  [30, 25],
  [50, 60],
  [75, 100],
  [100, 120],
];
export function utilisationPenalty(pct: number): number {
  const u = Math.min(100, Math.max(0, pct));
  for (let i = 1; i < UTIL_KNOTS.length; i++) {
    const [x1, y1] = UTIL_KNOTS[i]!;
    const [x0, y0] = UTIL_KNOTS[i - 1]!;
    if (u <= x1) return y0 + ((y1 - y0) * (u - x0)) / (x1 - x0);
  }
  return 120;
}

/** Points regained by clearing an overdue account, by days-past-due bucket. */
export function duesRecovery(dpd: number): number {
  if (dpd <= 0) return 15;
  if (dpd <= 30) return 20;
  if (dpd <= 60) return 35;
  if (dpd <= 90) return 50;
  return 60;
}
/** Only part of the recovery shows immediately: bureaus update monthly and old lates remain visible. */
export const DUES_IMMEDIATE_FACTOR = 0.6;
export const DUES_RECOVERY_CAP = 120;

/** First new enquiry costs 6 points, each further one 4, capped at 25 in total. */
export function enquiryPenalty(count: number): number {
  const n = Math.max(0, Math.floor(count));
  return Math.min(25, n === 0 ? 0 : 6 + (n - 1) * 4);
}

export type SimAction =
  | { type: 'PAY_DOWN_UTILISATION'; targetPct: number }
  | { type: 'CLEAR_DUES' }
  | { type: 'NEW_ENQUIRY'; count: number }
  | { type: 'CLOSE_ACCOUNT'; accountId: string };

export interface SimStep {
  action: SimAction['type'];
  delta: number;
  rule: string;
  explanation: string;
}

export interface SimResult {
  label: 'ESTIMATE';
  modelVersion: string;
  currentScore: number;
  estimatedScore: number;
  delta: number;
  likelyRange: { min: number; max: number };
  currentBand: ScoreBand;
  estimatedBand: ScoreBand;
  bandChanged: boolean;
  steps: SimStep[];
  disclaimer: string;
}

export const SIM_DISCLAIMER =
  'This is an estimate from a simple, published rule model, not your bureau’s algorithm. Real results depend on the bureau, how fast lenders report, and your full history.';

interface State {
  accounts: CreditAccount[];
  pct: number;
}

function revolving(accts: CreditAccount[]): { limit: number; balance: number } {
  const rev = accts.filter((a) => a.status === 'ACTIVE' && a.limitMinor);
  return {
    limit: rev.reduce((s, a) => s + (a.limitMinor ?? 0), 0),
    balance: rev.reduce((s, a) => s + a.balanceMinor, 0),
  };
}
const pctOf = (limit: number, balance: number): number =>
  limit > 0 ? Math.min(100, Math.round((balance / limit) * 100)) : 0;

export class SimInputError extends Error {}

export function simulateScore(r: CanonicalCreditReport, actions: SimAction[]): SimResult {
  const state: State = {
    accounts: r.accounts.map((a) => ({ ...a })),
    pct: r.utilisation.pct,
  };
  const steps: SimStep[] = [];
  let total = 0;
  let enquiriesAdded = 0;

  for (const act of actions) {
    if (act.type === 'PAY_DOWN_UTILISATION') {
      const { limit, balance } = revolving(state.accounts);
      if (limit === 0) throw new SimInputError('You have no active credit card limits to pay down');
      const target = Math.min(100, Math.max(0, act.targetPct));
      const cur = pctOf(limit, balance);
      if (target >= cur) {
        steps.push({
          action: act.type,
          delta: 0,
          rule: 'utilisation-penalty',
          explanation: `Target ${target}% is not below current utilisation (${cur}%), so no change.`,
        });
        continue;
      }
      const targetBal = Math.round((limit * target) / 100);
      const factor = balance > 0 ? targetBal / balance : 0;
      for (const a of state.accounts)
        if (a.status === 'ACTIVE' && a.limitMinor)
          a.balanceMinor = Math.round(a.balanceMinor * factor);
      const gain = Math.round(utilisationPenalty(cur) - utilisationPenalty(target));
      total += gain;
      state.pct = target;
      steps.push({
        action: act.type,
        delta: gain,
        rule: 'utilisation-penalty',
        explanation: `Utilisation ${cur}% to ${target}%: penalty falls from ${Math.round(utilisationPenalty(cur))} to ${Math.round(utilisationPenalty(target))} points.`,
      });
    } else if (act.type === 'CLEAR_DUES') {
      const due = state.accounts.filter((a) => a.overdueMinor > 0);
      if (due.length === 0) {
        steps.push({
          action: act.type,
          delta: 0,
          rule: 'dues-recovery',
          explanation: 'You have no overdue amounts to clear.',
        });
        continue;
      }
      const raw = Math.min(
        DUES_RECOVERY_CAP,
        due.reduce((s, a) => s + duesRecovery(a.dpd), 0),
      );
      const gain = Math.round(raw * DUES_IMMEDIATE_FACTOR);
      for (const a of due) {
        a.overdueMinor = 0;
        a.dpd = 0;
      }
      total += gain;
      steps.push({
        action: act.type,
        delta: gain,
        rule: 'dues-recovery',
        explanation: `Clearing ${due.length} overdue account${due.length > 1 ? 's' : ''} is worth up to ${raw} points; about ${Math.round(DUES_IMMEDIATE_FACTOR * 100)}% is reflected quickly, the rest builds over following months.`,
      });
    } else if (act.type === 'NEW_ENQUIRY') {
      const n = Math.max(0, Math.min(10, Math.floor(act.count)));
      const before = enquiryPenalty(enquiriesAdded);
      enquiriesAdded += n;
      const loss = -(enquiryPenalty(enquiriesAdded) - before);
      total += loss;
      steps.push({
        action: act.type,
        delta: loss,
        rule: 'enquiry-penalty',
        explanation: `${n} new hard enquir${n === 1 ? 'y' : 'ies'}: about ${Math.abs(loss)} points, fading over roughly 12 months.`,
      });
    } else {
      const acct = state.accounts.find((a) => a.id === act.accountId);
      if (!acct || acct.status !== 'ACTIVE')
        throw new SimInputError('Choose one of your active accounts to close');
      const before = revolving(state.accounts);
      const beforePct = pctOf(before.limit, before.balance);
      let delta = 0;
      const parts: string[] = [];
      acct.status = 'CLOSED';
      if (acct.limitMinor) {
        const after = revolving(state.accounts);
        const afterPct = pctOf(after.limit, after.balance);
        const d = Math.round(utilisationPenalty(beforePct) - utilisationPenalty(afterPct));
        delta += d;
        parts.push(`utilisation ${beforePct}% to ${afterPct}% (${d >= 0 ? '+' : ''}${d})`);
      }
      const active = state.accounts.filter((a) => a.status === 'ACTIVE');
      const oldestActive = [...active, acct].sort((a, b) =>
        a.openedOn.localeCompare(b.openedOn),
      )[0];
      if (oldestActive?.id === acct.id) {
        delta -= 4;
        parts.push('it is your oldest active account (-4)');
      } else {
        delta -= 2;
        parts.push('lower account count (-2)');
      }
      if (!active.some((a) => a.type === acct.type)) {
        delta -= 5;
        parts.push('you would have no account of this type (-5)');
      }
      total += delta;
      steps.push({
        action: act.type,
        delta,
        rule: 'close-account',
        explanation: `Closing ${acct.accountMasked}: ${parts.join('; ')}.`,
      });
    }
  }

  const estimated = Math.min(900, Math.max(300, r.score + total));
  return {
    label: 'ESTIMATE',
    modelVersion: MODEL_VERSION,
    currentScore: r.score,
    estimatedScore: estimated,
    delta: estimated - r.score,
    likelyRange: { min: Math.max(300, estimated - 10), max: Math.min(900, estimated + 10) },
    currentBand: bandFor(r.score),
    estimatedBand: bandFor(estimated),
    bandChanged: bandFor(r.score) !== bandFor(estimated),
    steps,
    disclaimer: SIM_DISCLAIMER,
  };
}

// ───────── improvement plan ─────────

export interface PlanAction {
  id: string;
  priority: number;
  title: string;
  why: string;
  howTo: string;
  expectedImpact: { minPoints: number; maxPoints: number; timeframe: string };
  /** Suggested reminder delay (days) for the "remind me" button. */
  suggestedReminderDays: number;
}

const range = (est: number): { minPoints: number; maxPoints: number } => ({
  minPoints: Math.max(0, Math.round(est * 0.6)),
  maxPoints: Math.round(est * 1.2),
});

export function buildPlan(r: CanonicalCreditReport, asOf = new Date()): PlanAction[] {
  const items: Omit<PlanAction, 'priority'>[] = [];

  if (r.dues.accountsWithDues > 0) {
    const est = simulateScore(r, [{ type: 'CLEAR_DUES' }]).delta;
    items.push({
      id: 'clear-dues',
      title: 'Clear overdue amounts',
      why: `${r.dues.accountsWithDues} account(s) show overdue amounts, the single biggest drag on your score.`,
      howTo: 'Pay the overdue amount to each lender, then ask for a no-dues confirmation.',
      expectedImpact: { ...range(est), timeframe: '1 to 3 months to reflect fully' },
      suggestedReminderDays: 3,
    });
  }
  if (r.utilisation.pct > 30 && r.utilisation.revolvingLimitMinor > 0) {
    const est = simulateScore(r, [{ type: 'PAY_DOWN_UTILISATION', targetPct: 30 }]).delta;
    const payDown = Math.max(
      0,
      r.utilisation.revolvingBalanceMinor - Math.round(r.utilisation.revolvingLimitMinor * 0.3),
    );
    items.push({
      id: 'reduce-utilisation',
      title: 'Bring card utilisation under 30%',
      why: `You use ${r.utilisation.pct}% of your card limits.`,
      howTo: `Paying about Rs ${Math.round(payDown / 100).toLocaleString('en-IN')} across your cards (or raising limits) gets you to 30%.`,
      expectedImpact: { ...range(est), timeframe: 'Next 1 to 2 statement cycles' },
      suggestedReminderDays: 7,
    });
  }
  if (r.paymentHistory.onTimePct < 95) {
    const est = Math.min(40, Math.round((95 - r.paymentHistory.onTimePct) * 0.5));
    items.push({
      id: 'pay-on-time',
      title: 'Never miss a due date',
      why: `${r.paymentHistory.onTimePct}% of payments were on time over the last 24 months.`,
      howTo: 'Set up auto-debit for EMIs and at least the minimum due on cards.',
      expectedImpact: { ...range(est), timeframe: 'Builds gradually over 6 to 12 months' },
      suggestedReminderDays: 14,
    });
  }
  const recent = r.enquiries.filter((e) => MONTHS(e.date, asOf) <= 6).length;
  if (recent >= 2) {
    const est = Math.min(15, 3 * recent);
    items.push({
      id: 'pause-applications',
      title: 'Pause new credit applications',
      why: `${recent} credit enquiries in the last 6 months.`,
      howTo:
        'Wait before applying again; compare offers using soft checks, which do not affect your score.',
      expectedImpact: { ...range(est), timeframe: 'Enquiries fade over about 12 months' },
      suggestedReminderDays: 30,
    });
  }
  const types = new Set(r.accounts.map((a) => a.type)).size;
  if (types < 2) {
    items.push({
      id: 'credit-mix',
      title: 'Build a healthier credit mix (only if you need to borrow)',
      why: 'Your report shows a single type of credit.',
      howTo:
        'Do not borrow only to improve your score. If you genuinely need a second kind of credit, manage it carefully.',
      expectedImpact: { ...range(8), timeframe: '6 to 12 months' },
      suggestedReminderDays: 60,
    });
  }
  const oldestActive = r.accounts
    .filter((a) => a.status === 'ACTIVE')
    .sort((a, b) => a.openedOn.localeCompare(b.openedOn))[0];
  if (oldestActive && MONTHS(oldestActive.openedOn, asOf) >= 36) {
    items.push({
      id: 'keep-old-accounts',
      title: 'Keep your oldest accounts open',
      why: `Your account ${oldestActive.accountMasked} is ${Math.floor(MONTHS(oldestActive.openedOn, asOf) / 12)} years old and supports your credit age.`,
      howTo: 'Avoid closing it; use it lightly and pay on time.',
      expectedImpact: { minPoints: 0, maxPoints: 0, timeframe: 'Protects your current score' },
      suggestedReminderDays: 90,
    });
  }
  // Highest expected gain first; protective items (0) naturally land last.
  items.sort((a, b) => b.expectedImpact.maxPoints - a.expectedImpact.maxPoints);
  return items.map((it, i) => ({ ...it, priority: i + 1 }));
}

// ───────── static guidance ─────────

export const DISPUTE_GUIDE = {
  intro:
    'If something on your credit report looks wrong, you have the right to have it checked and corrected. Fincaploan does not edit bureau data; disputes are raised with the bureau and the lender that reported the entry.',
  steps: [
    {
      title: 'Identify the error',
      body: 'Note the account, the field that is wrong (balance, status, late payment, account you do not recognise) and keep supporting proof such as statements or a no-dues certificate.',
    },
    {
      title: 'Raise a dispute with the bureau',
      body: 'Use the dispute or "report an error" option on the credit bureau’s website or app. Describe the error, attach proof, and note the reference number you receive.',
    },
    {
      title: 'Contact the lender',
      body: 'Write to the lender that reported the entry and ask them to correct it with the bureau. Keep their acknowledgement.',
    },
    {
      title: 'Follow the timelines',
      body: 'Under RBI rules credit information companies and lenders must resolve a dispute within 30 days, and may owe compensation for delays beyond that (verify current rules for your case).',
    },
    {
      title: 'Escalate if needed',
      body: 'If unresolved, escalate to the lender’s grievance officer and then to the RBI Integrated Ombudsman (cms.rbi.org.in).',
    },
  ],
  note: 'This guide is general information, not legal advice. Check the current rules with the bureau or the RBI.',
} as const;
