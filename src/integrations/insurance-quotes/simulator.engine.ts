/**
 * SIMULATED rating tables. Every number here is invented for development and testing: it is NOT any insurer's
 * rate, NOT actuarially derived and must never be shown as a real premium. The output is deterministic so tests
 * and demos are reproducible: the same request and insurer always give the same premium.
 */
import { createHash } from 'node:crypto';
import {
  ageOn,
  type HealthInputs,
  type MotorInputs,
  type QuoteInputs,
  type QuoteVertical,
  type TermInputs,
  type TravelInputs,
} from './request-schemas';
import type { AdapterOutcome, AdapterPlan, CatalogPlan } from './types';

export const SIMULATED_GST_BPS = 1800;

/** Stable pseudo-random number in [0,1) from any string. */
export function unit(seed: string): number {
  return createHash('sha256').update(seed).digest().readUInt32BE(0) / 0x1_0000_0000;
}
/** Insurer-level price factor 0.90..1.12 (or an explicit override in basis points for tests). */
export function insurerFactor(partnerPublicId: string, overrideBps?: number): number {
  return overrideBps !== undefined
    ? overrideBps / 10_000
    : 0.9 + unit(`insurer:${partnerPublicId}`) * 0.22;
}
const planFactor = (code: string): number => 0.92 + unit(`plan:${code}`) * 0.25;
const paise = (rupees: number): bigint => BigInt(Math.max(0, Math.round(rupees * 100)));

export interface SimInput {
  vertical: QuoteVertical;
  inputs: QuoteInputs;
  partnerPublicId: string;
  displayName: string;
  catalogue: CatalogPlan[];
  factorBps?: number;
  now?: Date;
}

type RiderSpec = {
  key: string;
  label: string;
  description: string;
  rupees: number;
  selected: boolean;
};

interface Rated {
  baseRupees: number;
  sumInsuredMinor: bigint | null;
  termYears: number | null;
  riders: RiderSpec[];
  discounts: { key: string; label: string; rupees: number }[];
}
type RateResult = Rated | { decline: string; refer?: boolean };

// ---------------------------------------------------------------- health
function rateHealth(v: HealthInputs, tierMult: number): RateResult {
  if (v.members.some((m) => m.preExisting.includes('cancer')))
    return { decline: 'Declared condition needs manual underwriting', refer: true };
  const covFactor = Math.pow(v.sumInsuredMinor / 100 / 1_000_000, 0.45);
  const per = v.members.map((m) => {
    let p = 3000 + m.age * m.age * 4.5;
    if (m.age < 18) p = 2500 + m.age * 150;
    const ped = Math.min(0.6, 0.12 * m.preExisting.length);
    return p * (1 + ped);
  });
  per.sort((a, b) => b - a);
  const base =
    v.policyStructure === 'floater'
      ? per.reduce((a, p, i) => a + (i === 0 ? p : p * 0.5), 0)
      : per.reduce((a, p) => a + p, 0);
  const cover = base * covFactor * tierMult;
  const hasMaternityAge = v.members.some((m) => m.gender === 'F' && m.age >= 21 && m.age <= 45);
  const riders: RiderSpec[] = [
    {
      key: 'critical_illness',
      label: 'Critical illness cover',
      description: 'Lump sum on diagnosis of listed illnesses',
      rupees: cover * 0.08,
      selected: false,
    },
    {
      key: 'opd',
      label: 'OPD consultations',
      description: 'Doctor visits and diagnostics without hospitalisation',
      rupees: cover * 0.06,
      selected: false,
    },
  ];
  if (hasMaternityAge)
    riders.push({
      key: 'maternity',
      label: 'Maternity and newborn',
      description: 'Delivery and newborn expenses after the waiting period',
      rupees: cover * 0.1,
      selected: false,
    });
  return {
    baseRupees: cover,
    sumInsuredMinor: BigInt(v.sumInsuredMinor),
    termYears: 1,
    riders,
    discounts: [],
  };
}

// ---------------------------------------------------------------- term
function rateTerm(v: TermInputs, now: Date): RateResult {
  const age = ageOn(v.dob, now);
  if (age + v.termYears > 85) return { decline: 'Cover would extend beyond age 85' };
  if (v.coverMinor > v.annualIncomeMinor * 25)
    return {
      decline: 'Cover is more than 25x annual income: financial underwriting required',
      refer: true,
    };
  const lakhs = v.coverMinor / 100 / 100_000;
  let perLakh = 40 * Math.exp(0.065 * (age - 25));
  if (v.smoker) perLakh *= 1.7;
  if (v.gender === 'F') perLakh *= 0.85;
  perLakh *= 1 + (v.termYears - 20) * 0.004;
  if (v.education === 'below_graduate') perLakh *= 1.05;
  if (v.occupation === 'other') perLakh *= 1.08;
  let base = perLakh * lakhs * Math.pow(Math.max(lakhs, 1) / 100, -0.04);
  if (v.paymentType === 'limited') base *= 1.25;
  if (v.paymentType === 'single') base *= 4.5;
  return {
    baseRupees: base,
    sumInsuredMinor: BigInt(v.coverMinor),
    termYears: v.termYears,
    riders: [
      {
        key: 'accidental_death',
        label: 'Accidental death benefit',
        description: 'Additional sum assured on accidental death',
        rupees: base * 0.06,
        selected: false,
      },
      {
        key: 'critical_illness',
        label: 'Critical illness rider',
        description: 'Lump sum on diagnosis of listed illnesses',
        rupees: base * 0.15,
        selected: false,
      },
      {
        key: 'waiver_of_premium',
        label: 'Waiver of premium',
        description: 'Future premiums waived on disability',
        rupees: base * 0.04,
        selected: false,
      },
    ],
    discounts: [],
  };
}

// ---------------------------------------------------------------- motor
const DEP = (age: number): number =>
  age < 0.5
    ? 0.05
    : age < 1
      ? 0.15
      : age < 2
        ? 0.2
        : age < 3
          ? 0.3
          : age < 4
            ? 0.4
            : age < 5
              ? 0.5
              : Math.max(0.2, 0.5 - 0.05 * (age - 5));
const ADDON_PRICING: Record<
  string,
  { label: string; description: string; idvPct: number; carOnly?: boolean }
> = {
  zero_dep: {
    label: 'Zero depreciation',
    description: 'Claim without deduction for depreciation on parts',
    idvPct: 0.004,
  },
  engine_protect: {
    label: 'Engine protect',
    description: 'Engine and gearbox damage from water ingress or oil leakage',
    idvPct: 0.0015,
  },
  return_to_invoice: {
    label: 'Return to invoice',
    description: 'Invoice value on total loss or theft',
    idvPct: 0.0012,
  },
  consumables: {
    label: 'Consumables cover',
    description: 'Nuts, bolts, oil and similar consumables',
    idvPct: 0.0008,
  },
  roadside_assistance: {
    label: 'Roadside assistance',
    description: 'Towing and breakdown help',
    idvPct: 0.0005,
  },
  key_replacement: {
    label: 'Key and lock replacement',
    description: 'Replacement of lost or stolen keys',
    idvPct: 0.0004,
  },
  ncb_protect: {
    label: 'NCB protect',
    description: 'Keep your no-claim bonus after one claim',
    idvPct: 0.0006,
  },
  passenger_cover: {
    label: 'Passenger cover',
    description: 'Personal accident cover for passengers',
    idvPct: 0.0005,
  },
};
function rateMotor(vertical: 'car' | 'two_wheeler', v: MotorInputs, now: Date): RateResult {
  const car = vertical === 'car';
  const age = Math.max(
    0,
    now.getUTCFullYear() - v.registrationYear + (now.getUTCMonth() >= 6 ? 0.5 : 0),
  );
  if (age > 15) return { decline: 'Vehicle is older than 15 years', refer: true };
  if (v.previousPolicy) {
    const lapsedDays =
      (now.getTime() - Date.parse(`${v.previousPolicy.expiryDate}T00:00:00Z`)) / 86_400_000;
    if (lapsedDays > 90)
      return {
        decline: 'Policy lapsed for over 90 days: vehicle inspection required',
        refer: true,
      };
  }
  const exShowroom = car
    ? 400_000 + unit(`veh:${v.make}|${v.model}|${v.variant}`) * 1_600_000
    : 60_000 + unit(`veh:${v.make}|${v.model}|${v.variant}`) * 190_000;
  const recommended = exShowroom * (1 - DEP(age));
  const idvRupees =
    v.idv.mode === 'recommended'
      ? recommended
      : v.idv.mode === 'lowest'
        ? recommended * 0.9
        : v.idv.mode === 'highest'
          ? recommended * 1.1
          : (v.idv.customMinor ?? 0) / 100;
  if (idvRupees < recommended * 0.7 || idvRupees > recommended * 1.3)
    return { decline: 'Requested IDV is outside the acceptable range for this vehicle' };
  const tp = car
    ? 3500 + Math.floor(unit(`tp:${v.model}`) * 3) * 2200
    : 700 + Math.floor(unit(`tp:${v.model}`) * 3) * 450;
  let od = idvRupees * (car ? 0.028 : 0.018) * (1 + 0.012 * age);
  const ncbPct =
    v.previousPolicy && !v.previousPolicy.claimLastYear ? v.previousPolicy.ncbPercent : 0;
  const discounts: Rated['discounts'] = [];
  if (ncbPct > 0)
    discounts.push({ key: 'ncb', label: `No claim bonus ${ncbPct}%`, rupees: od * (ncbPct / 100) });
  const odNet = od - (discounts[0]?.rupees ?? 0);
  od = odNet;
  const pa = v.ownerDriverPa ? 330 : 0;
  const base =
    v.planType === 'third_party' ? tp + pa : v.planType === 'own_damage' ? od : od + tp + pa;
  const riders: RiderSpec[] =
    v.planType === 'third_party'
      ? []
      : Object.entries(ADDON_PRICING).map(([key, a]) => ({
          key,
          label: a.label,
          description: a.description,
          rupees: idvRupees * a.idvPct * (car ? 1 : 0.7),
          selected: (v.addOns as string[]).includes(key),
        }));
  return { baseRupees: base, sumInsuredMinor: paise(idvRupees), termYears: 1, riders, discounts };
}

// ---------------------------------------------------------------- travel
function rateTravel(v: TravelInputs): RateResult {
  if (v.travellers.some((t) => t.age > 80))
    return { decline: 'Travellers above 80 are not covered' };
  const days =
    v.tripType === 'annual_multi'
      ? 45
      : (Date.parse(v.endDate) - Date.parse(v.startDate)) / 86_400_000 + 1;
  const dest = v.destinations.join(' ').toLowerCase();
  const region = /usa|united states|canada|america/.test(dest)
    ? 3
    : /europe|schengen|france|germany|italy|spain|uk|united kingdom/.test(dest)
      ? 1.7
      : /india|domestic/.test(dest)
        ? 0.3
        : 1;
  const covMult = Math.pow(v.medicalCoverUsd / 50_000, 0.5);
  let base = 0;
  for (const t of v.travellers)
    base += (t.age > 60 ? 2.5 : t.age < 12 ? 0.7 : 1) * days * 55 * region * covMult;
  if (v.tripType === 'annual_multi') base *= 2.4;
  const riskLoad = 1 + 0.25 * v.activities.length;
  base *= riskLoad;
  const riders: RiderSpec[] = [
    {
      key: 'trip_cancellation',
      label: 'Trip cancellation',
      description: 'Non-refundable costs if you must cancel for a covered reason',
      rupees: base * 0.12,
      selected: false,
    },
    {
      key: 'baggage_delay',
      label: 'Baggage delay and loss',
      description: 'Compensation for delayed or lost checked baggage',
      rupees: base * 0.07,
      selected: false,
    },
  ];
  return {
    baseRupees: Math.max(base, 150),
    sumInsuredMinor: null,
    termYears: null,
    riders,
    discounts: [],
  };
}

// ---------------------------------------------------------------- public
export function simulateQuote(input: SimInput): AdapterOutcome {
  const now = input.now ?? new Date();
  const tier = (pin?: string): number =>
    pin && ['110', '400', '560', '600', '700', '500', '411', '380'].some((p) => pin.startsWith(p))
      ? 1.1
      : 1;
  let rated: RateResult;
  switch (input.vertical) {
    case 'health': {
      const h = input.inputs as HealthInputs;
      rated = rateHealth(h, tier(h.pincode));
      break;
    }
    case 'term':
      rated = rateTerm(input.inputs as TermInputs, now);
      break;
    case 'car':
    case 'two_wheeler':
      rated = rateMotor(input.vertical, input.inputs as MotorInputs, now);
      break;
    default:
      rated = rateTravel(input.inputs as TravelInputs);
  }
  if ('decline' in rated)
    return { status: rated.refer ? 'REFERRED' : 'DECLINED', reason: rated.decline };

  const iFactor = insurerFactor(input.partnerPublicId, input.factorBps);
  const bounds = (p: CatalogPlan): boolean => {
    const si = rated.sumInsuredMinor;
    if (si === null) return true;
    if (input.vertical === 'car' || input.vertical === 'two_wheeler')
      return (
        (p.idvMinMinor === null || si >= p.idvMinMinor) &&
        (p.idvMaxMinor === null || si <= p.idvMaxMinor)
      );
    return (
      (p.minCoverMinor === null || si >= p.minCoverMinor) &&
      (p.maxCoverMinor === null || si <= p.maxCoverMinor)
    );
  };
  const ageOk = (p: CatalogPlan): boolean => {
    let max = 0;
    if (input.vertical === 'health')
      max = Math.max(...(input.inputs as HealthInputs).members.map((m) => m.age));
    else if (input.vertical === 'term') max = ageOn((input.inputs as TermInputs).dob, now);
    else if (input.vertical === 'travel')
      max = Math.max(...(input.inputs as TravelInputs).travellers.map((t) => t.age));
    return (
      (p.maxEntryAge === null || max <= p.maxEntryAge) &&
      (p.minEntryAge === null || max >= p.minEntryAge)
    );
  };
  const eligible = input.catalogue.filter((p) => bounds(p) && ageOk(p));
  if (input.catalogue.length > 0 && eligible.length === 0)
    return {
      status: 'DECLINED',
      reason: 'No plan of this insurer fits the requested cover or ages',
    };

  const targets: { code: string; name: string }[] =
    eligible.length > 0
      ? eligible.map((p) => ({ code: p.slug, name: p.name }))
      : [
          {
            code: `sim-${input.vertical}`,
            name: `${input.displayName} ${input.vertical.replace('_', ' ')} plan (simulated)`,
          },
        ];

  const plans: AdapterPlan[] = targets.map((t) => {
    const f = iFactor * planFactor(t.code);
    const riders = rated.riders.map((r) => ({
      key: r.key,
      label: r.label,
      description: r.description,
      premiumMinor: paise(r.rupees * f),
      selected: r.selected,
    }));
    const discounts = rated.discounts.map((d) => ({
      key: d.key,
      label: d.label,
      amountMinor: paise(d.rupees * f),
    }));
    const plan: AdapterPlan = {
      planCode: t.code,
      planName: t.name,
      sumInsuredMinor: rated.sumInsuredMinor,
      termYears: rated.termYears,
      basePremiumMinor: paise(rated.baseRupees * f),
      gstBps: SIMULATED_GST_BPS,
      riders,
      discounts,
      responseRef: `sim-${createHash('sha256')
        .update(`${input.partnerPublicId}|${t.code}|${JSON.stringify(input.inputs)}`)
        .digest('hex')
        .slice(0, 16)}`,
    };
    return plan;
  });
  return { status: 'QUOTED', plans };
}
