import { createHash } from 'node:crypto';
import {
  AccountType,
  BureauName,
  CanonicalCreditReport,
  CreditAccount,
  CreditBureauPort,
  CreditEnquiry,
  CreditPullIdentity,
  CreditPullOptions,
  PaymentMonth,
} from './credit.port';

/** Small deterministic PRNG (mulberry32) seeded from a sha256 digest. */
export function seededRng(seed: string): () => number {
  const h = createHash('sha256').update(seed).digest();
  let a = h.readUInt32BE(0);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (n: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, n));
const RUPEE = 100; // paise
const iso = (d: Date): string => d.toISOString().slice(0, 10);
const monthsBefore = (asOf: Date, m: number): Date =>
  new Date(
    Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth() - m, Math.min(asOf.getUTCDate(), 28)),
  );
const LENDERS = ['Lender A', 'Lender B', 'Lender C', 'Lender D', 'Lender E', 'Lender F'];
const TYPES: AccountType[] = [
  'CREDIT_CARD',
  'PERSONAL_LOAN',
  'AUTO_LOAN',
  'CONSUMER_LOAN',
  'HOME_LOAN',
  'GOLD_LOAN',
];

/**
 * Score used ONLY by the simulator, derived from the same five factor families that the explainer shows. A real
 * bureau's score comes from its own proprietary model; this keeps simulated reports internally consistent.
 */
export function simulatedScore(r: Omit<CanonicalCreditReport, 'score'>): number {
  const pay = r.paymentHistory.onTimePct / 100;
  const util = 1 - clamp((r.utilisation.pct - 10) / 80);
  const age = clamp(r.ageOfCredit.oldestMonths / 120);
  const types = new Set(r.accounts.map((a) => a.type)).size;
  const mix = clamp(types / 4);
  const last12 = r.enquiries.filter(
    (e) => e.date >= iso(monthsBefore(new Date(r.generatedAt), 12)),
  );
  const enq = 1 - clamp(last12.length / 6);
  const duesPenalty = clamp(r.dues.accountsWithDues * 0.08, 0, 0.3);
  const sum = 0.35 * pay + 0.3 * util + 0.15 * age + 0.1 * mix + 0.1 * enq - duesPenalty;
  return Math.round(clamp(300 + 600 * sum, 300, 900));
}

/** Pure and deterministic: same identity + refreshSeq + asOf => same report. Exposed for unit tests. */
export function simulateReport(
  id: CreditPullIdentity,
  refreshSeq: number,
  asOf: Date,
  bureau: BureauName,
): CanonicalCreditReport {
  const base = `${id.name.trim().toLowerCase()}|${id.dob}|${id.pan.toUpperCase()}|${id.mobile}`;
  const rng = seededRng(`base|${base}`);
  const q = Math.pow(rng(), 0.8); // profile quality 0..1
  const nAccounts = 2 + Math.floor(rng() * 5);

  const accounts: CreditAccount[] = [];
  for (let i = 0; i < nAccounts; i++) {
    const type = i === 0 ? 'CREDIT_CARD' : TYPES[Math.floor(rng() * TYPES.length)]!;
    const ageMonths = 6 + Math.floor(rng() * 110);
    const opened = monthsBefore(asOf, ageMonths);
    const closed = rng() < 0.15 && i > 0;
    const revolving = type === 'CREDIT_CARD';
    const sanctioned =
      Math.round(revolving ? 50_000 + rng() * 450_000 : 100_000 + rng() * 1_900_000) * RUPEE;
    const utilFrac = clamp((1 - q) * 0.95 + (rng() - 0.5) * 0.2, 0.02, 0.98);
    const balance = closed ? 0 : Math.round(sanctioned * (revolving ? utilFrac : utilFrac * 0.8));
    accounts.push({
      id: `acc_${i + 1}`,
      type,
      lender: LENDERS[i % LENDERS.length]!,
      status: closed ? 'CLOSED' : 'ACTIVE',
      openedOn: iso(opened),
      ...(closed ? { closedOn: iso(monthsBefore(asOf, Math.floor(rng() * ageMonths * 0.5))) } : {}),
      sanctionedMinor: sanctioned,
      ...(revolving ? { limitMinor: sanctioned } : {}),
      balanceMinor: balance,
      overdueMinor: 0,
      ...(revolving ? {} : { emiMinor: Math.round(sanctioned / 48 / RUPEE) * RUPEE }),
      dpd: 0,
      accountMasked: `xxxx${String(1000 + Math.floor(rng() * 8999))}`,
    });
  }

  // Delinquency only for weaker profiles.
  if (q < 0.4 && rng() < 0.75) {
    const a = accounts.find((x) => x.status === 'ACTIVE' && x.id !== 'acc_1') ?? accounts[0]!;
    if (a.status === 'ACTIVE') {
      a.dpd = [30, 60, 90][Math.floor(rng() * 3)]!;
      a.overdueMinor = Math.max(RUPEE * 500, Math.round(a.balanceMinor * 0.08));
    }
  }

  // Enquiries (last 12 months).
  const enquiries: CreditEnquiry[] = [];
  const nEnq = Math.round((1 - q) * 6 * rng());
  for (let i = 0; i < nEnq; i++) {
    enquiries.push({
      id: `enq_${i + 1}`,
      date: iso(monthsBefore(asOf, Math.floor(rng() * 12))),
      purpose: rng() < 0.5 ? 'PERSONAL_LOAN' : 'CREDIT_CARD',
      lender: LENDERS[Math.floor(rng() * LENDERS.length)]!,
    });
  }

  // Refresh drift: a fixed, deterministic function of (base, refreshSeq).
  if (refreshSeq > 0) {
    const d = seededRng(`drift|${base}|${refreshSeq}`);
    for (const a of accounts)
      if (a.status === 'ACTIVE' && a.limitMinor) {
        a.balanceMinor = Math.min(a.limitMinor, Math.round(a.balanceMinor * (0.85 + d() * 0.5)));
      }
    enquiries.push({
      id: `enq_new_${refreshSeq}`,
      date: iso(asOf),
      purpose: 'PERSONAL_LOAN',
      lender: LENDERS[Math.floor(d() * LENDERS.length)]!,
    });
    if (d() < 0.34)
      accounts.push({
        id: `acc_new_${refreshSeq}`,
        type: 'CONSUMER_LOAN',
        lender: LENDERS[Math.floor(d() * LENDERS.length)]!,
        status: 'ACTIVE',
        openedOn: iso(asOf),
        sanctionedMinor: 60_000 * RUPEE,
        balanceMinor: 55_000 * RUPEE,
        overdueMinor: 0,
        emiMinor: 5_500 * RUPEE,
        dpd: 0,
        accountMasked: `xxxx${String(1000 + Math.floor(d() * 8999))}`,
      });
  }

  // Payment history (24 months), worse profiles miss more.
  const months: PaymentMonth[] = [];
  for (let m = 23; m >= 0; m--) {
    const x = rng();
    const missP = Math.pow(1 - q, 2) * 0.45;
    const status: PaymentMonth['status'] =
      x > missP
        ? 'ON_TIME'
        : x > missP * 0.55
          ? 'LATE_30'
          : x > missP * 0.25
            ? 'LATE_60'
            : 'LATE_90';
    months.push({ month: monthsBefore(asOf, m).toISOString().slice(0, 7), status });
  }
  const onTime = months.filter((m) => m.status === 'ON_TIME').length;

  const active = accounts.filter((a) => a.status === 'ACTIVE');
  const rev = active.filter((a) => a.limitMinor);
  const revLimit = rev.reduce((s, a) => s + (a.limitMinor ?? 0), 0);
  const revBal = rev.reduce((s, a) => s + a.balanceMinor, 0);
  const ages = accounts.map(
    (a) =>
      (asOf.getUTCFullYear() - Number(a.openedOn.slice(0, 4))) * 12 +
      (asOf.getUTCMonth() + 1 - Number(a.openedOn.slice(5, 7))),
  );
  const withDues = accounts.filter((a) => a.overdueMinor > 0);

  const partial: Omit<CanonicalCreditReport, 'score'> = {
    bureau,
    simulated: true,
    generatedAt: asOf.toISOString(),
    accounts,
    enquiries,
    paymentHistory: { onTimePct: Math.round((onTime / months.length) * 100), months },
    utilisation: {
      revolvingLimitMinor: revLimit,
      revolvingBalanceMinor: revBal,
      pct: revLimit ? Math.round((revBal / revLimit) * 100) : 0,
    },
    ageOfCredit: {
      oldestMonths: Math.max(0, ...ages),
      averageMonths: Math.round(ages.reduce((s, a) => s + a, 0) / Math.max(1, ages.length)),
    },
    dues: {
      totalOverdueMinor: withDues.reduce((s, a) => s + a.overdueMinor, 0),
      accountsWithDues: withDues.length,
    },
  };
  return { ...partial, score: simulatedScore(partial) };
}

/** DEV/TEST ONLY. Selecting it in production is refused by validateEnv. Never calls a network. */
export class SimulatorCreditBureau implements CreditBureauPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;
  constructor(readonly bureau: BureauName = 'CIBIL') {}

  pull(identity: CreditPullIdentity, opts: CreditPullOptions): Promise<CanonicalCreditReport> {
    return Promise.resolve(simulateReport(identity, opts.refreshSeq, new Date(), this.bureau));
  }
}
