import { Derived, Profile, bandFloor } from './profile';
import { EMPLOYMENT_TYPES, EligibilityRule } from './rule.schema';
import { CheckStatus, LoanTerms, Reason } from './types';

/** "₹1,25,000" Indian digit grouping from paise (whole rupees; paise are dropped for display). */
export function formatInr(minor: number): string {
  const rupees = Math.floor(Math.abs(minor) / 100);
  const s = String(rupees);
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${minor < 0 ? '-' : ''}₹${grouped}`;
}

const EMP_LABEL: Record<string, string> = {
  SALARIED: 'salaried',
  SELF_EMPLOYED_PROFESSIONAL: 'self-employed professional',
  SELF_EMPLOYED_BUSINESS: 'self-employed business',
  SELF_EMPLOYED: 'self-employed',
};

/**
 * Builds the rule that product columns imply, used when a product has no ACTIVE rule version.
 * Null/empty columns add no restriction. Employment types outside the known vocabulary are ignored.
 */
export function ruleFromColumns(l: LoanTerms | null): EligibilityRule {
  const rule: EligibilityRule = { schemaVersion: 1 };
  if (!l) return rule;
  const set = <K extends keyof EligibilityRule>(k: K, v: EligibilityRule[K]): void => {
    rule[k] = v;
  };
  const clean = <T extends object>(o: T): T | undefined =>
    Object.values(o).some((v) => v !== undefined && !(Array.isArray(v) && v.length === 0))
      ? (Object.fromEntries(
          Object.entries(o).filter(
            ([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0),
          ),
        ) as T)
      : undefined;
  const age = clean({
    min: l.minAge ?? undefined,
    max: l.maxAge ?? undefined,
    maxAtMaturity: l.maxAgeAtMaturity ?? undefined,
  });
  if (age) set('age', age);
  const income = clean({
    minMonthlyNetMinor: l.minMonthlyIncomeMinor ?? undefined,
    minAnnualTurnoverMinor: l.minTurnoverMinor ?? undefined,
  });
  if (income) set('income', income);
  const types = l.employmentTypes.filter((t): t is (typeof EMPLOYMENT_TYPES)[number] =>
    (EMPLOYMENT_TYPES as readonly string[]).includes(t),
  );
  const employment = clean({
    types: types.length ? types : undefined,
    employerCategories: l.employerCategories,
    minWorkExperienceMonths: l.minWorkExperienceMonths ?? undefined,
    minBusinessVintageMonths: l.minBusinessVintageMonths ?? undefined,
  });
  if (employment) set('employment', employment);
  const location = clean({ cities: l.supportedCities });
  if (location) set('location', location);
  const credit = clean({
    minScore: l.minCreditScore ?? undefined,
    minScoreBand: l.minScoreBand ?? undefined,
  });
  if (credit) set('credit', credit);
  const property = clean({ maxLtvBps: l.maxLtvBps ?? undefined });
  if (property) set('property', property);
  const loan = clean({
    minAmountMinor: l.minAmountMinor ?? undefined,
    maxAmountMinor: l.maxAmountMinor ?? undefined,
    minTenureMonths: l.minTenureMonths ?? undefined,
    maxTenureMonths: l.maxTenureMonths ?? undefined,
  });
  if (loan) set('loan', loan);
  return rule;
}

export interface CheckContext {
  profile: Profile;
  derived: Derived;
  /** requested amount, paise (may be unknown) */
  requested: number | undefined;
}

const r = (code: string, status: CheckStatus, message: string): Reason => ({
  code,
  status,
  passed: status === 'pass',
  message,
});

/**
 * Criteria that depend only on the applicant and the rule document (no pricing). Pure and deterministic.
 * Money-dependent criteria (obligations, amount capacity, tenure) are evaluated in assess.ts.
 */
export function ruleChecks(rule: EligibilityRule, c: CheckContext): Reason[] {
  const { profile: p, derived: d } = c;
  const out: Reason[] = [];
  const salaried = p.employmentType === 'SALARIED';

  if (rule.age) {
    const a = rule.age;
    if (a.min !== undefined)
      out.push(
        d.ageYears >= a.min
          ? r('AGE_MIN', 'pass', `Age ${d.ageYears} meets the minimum of ${a.min} years`)
          : r('AGE_MIN', 'fail', `Age ${d.ageYears} is below the minimum of ${a.min} years`),
      );
    if (a.max !== undefined)
      out.push(
        d.ageYears <= a.max
          ? r('AGE_MAX', 'pass', `Age ${d.ageYears} is within the maximum of ${a.max} years`)
          : r('AGE_MAX', 'fail', `Age ${d.ageYears} is above the maximum of ${a.max} years`),
      );
  }

  if (rule.income) {
    const inc = rule.income;
    const tierMin = inc.byCityTierMinor?.[d.cityTier] ?? inc.minMonthlyNetMinor;
    if (tierMin !== undefined) {
      const have = d.monthlyIncomeMinor;
      const scope = inc.byCityTierMinor?.[d.cityTier] !== undefined ? ' for this city tier' : '';
      if (have === undefined)
        out.push(
          r(
            'INCOME_MIN',
            'unknown',
            `Add your monthly income: this lender needs at least ${formatInr(tierMin)}${scope}`,
          ),
        );
      else if (have >= tierMin)
        out.push(
          r(
            'INCOME_MIN',
            'pass',
            `Income ${formatInr(have)} meets the ${formatInr(tierMin)} minimum${scope}`,
          ),
        );
      else if (have * 10_000 >= tierMin * (10_000 - (inc.nearMissBps ?? 0)))
        out.push(
          r(
            'INCOME_MIN',
            'near',
            `Income ${formatInr(have)} is just below ${formatInr(tierMin)}${scope}; the lender may still consider it`,
          ),
        );
      else
        out.push(
          r(
            'INCOME_MIN',
            'fail',
            `Income below ${formatInr(tierMin)}${scope} (yours: ${formatInr(have)})`,
          ),
        );
    }
    if (!salaried) {
      if (inc.minAnnualTurnoverMinor !== undefined) {
        const t = p.annualTurnoverMinor;
        out.push(
          t === undefined
            ? r(
                'TURNOVER_MIN',
                'unknown',
                `Add your annual turnover: at least ${formatInr(inc.minAnnualTurnoverMinor)} is needed`,
              )
            : t >= inc.minAnnualTurnoverMinor
              ? r(
                  'TURNOVER_MIN',
                  'pass',
                  `Turnover ${formatInr(t)} meets the ${formatInr(inc.minAnnualTurnoverMinor)} minimum`,
                )
              : r(
                  'TURNOVER_MIN',
                  'fail',
                  `Annual turnover below ${formatInr(inc.minAnnualTurnoverMinor)} (yours: ${formatInr(t)})`,
                ),
        );
      }
      if (inc.minAnnualProfitMinor !== undefined) {
        const t = p.annualNetProfitMinor;
        out.push(
          t === undefined
            ? r(
                'PROFIT_MIN',
                'unknown',
                `Add your annual net profit: at least ${formatInr(inc.minAnnualProfitMinor)} is needed`,
              )
            : t >= inc.minAnnualProfitMinor
              ? r(
                  'PROFIT_MIN',
                  'pass',
                  `Net profit ${formatInr(t)} meets the ${formatInr(inc.minAnnualProfitMinor)} minimum`,
                )
              : r(
                  'PROFIT_MIN',
                  'fail',
                  `Annual net profit below ${formatInr(inc.minAnnualProfitMinor)} (yours: ${formatInr(t)})`,
                ),
        );
      }
    }
  }

  if (rule.employment) {
    const e = rule.employment;
    if (e.types && e.types.length > 0) {
      const ok =
        e.types.includes(p.employmentType) ||
        (p.employmentType !== 'SALARIED' && e.types.includes('SELF_EMPLOYED'));
      out.push(
        ok
          ? r('EMPLOYMENT_TYPE', 'pass', `Lends to ${EMP_LABEL[p.employmentType]} applicants`)
          : r(
              'EMPLOYMENT_TYPE',
              'fail',
              `Not available for ${EMP_LABEL[p.employmentType]} applicants (lends to ${e.types.map((t) => EMP_LABEL[t] ?? t).join(', ')})`,
            ),
      );
    }
    if (salaried && e.employerCategories && e.employerCategories.length > 0) {
      const have = p.employerCategory?.toUpperCase();
      const want = e.employerCategories.map((x) => x.toUpperCase());
      out.push(
        have === undefined
          ? r(
              'EMPLOYER_CATEGORY',
              'unknown',
              `Tell us your employer category: this lender prefers ${e.employerCategories.join(', ')}`,
            )
          : want.includes(have)
            ? r('EMPLOYER_CATEGORY', 'pass', `Employer category ${p.employerCategory} is accepted`)
            : r(
                'EMPLOYER_CATEGORY',
                'fail',
                `Employer category ${p.employerCategory} is not accepted (accepts ${e.employerCategories.join(', ')})`,
              ),
      );
    }
    if (salaried && e.minWorkExperienceMonths !== undefined) {
      const have = p.workExperienceMonths;
      const need = e.minWorkExperienceMonths;
      out.push(
        have === undefined
          ? r(
              'WORK_EXPERIENCE',
              'unknown',
              `Add your work experience: at least ${need} months is needed`,
            )
          : have >= need
            ? r(
                'WORK_EXPERIENCE',
                'pass',
                `Work experience of ${have} months meets the ${need}-month minimum`,
              )
            : r('WORK_EXPERIENCE', 'fail', `Work experience below ${need} months (yours: ${have})`),
      );
    }
    if (!salaried && e.minBusinessVintageMonths !== undefined) {
      const have = p.businessVintageMonths;
      const need = e.minBusinessVintageMonths;
      out.push(
        have === undefined
          ? r(
              'BUSINESS_VINTAGE',
              'unknown',
              `Add your business vintage: at least ${need} months is needed`,
            )
          : have >= need
            ? r(
                'BUSINESS_VINTAGE',
                'pass',
                `Business vintage of ${have} months meets the ${need}-month minimum`,
              )
            : r(
                'BUSINESS_VINTAGE',
                'fail',
                `Business vintage below ${need} months (yours: ${have})`,
              ),
      );
    }
  }

  if (rule.location) {
    const l = rule.location;
    if (l.cityTiers && l.cityTiers.length > 0)
      out.push(
        l.cityTiers.includes(d.cityTier)
          ? r('CITY_TIER', 'pass', `Available in ${d.cityTier} cities`)
          : r(
              'CITY_TIER',
              'fail',
              `Not available in ${d.cityTier} cities (available in ${l.cityTiers.join(', ')})`,
            ),
      );
    if (l.cities && l.cities.length > 0) {
      const city = p.city?.trim().toLowerCase();
      out.push(
        city === undefined
          ? r('CITY', 'unknown', 'Add your city: this lender serves selected cities only')
          : l.cities.some((x) => x.toLowerCase() === city)
            ? r('CITY', 'pass', `Serves ${p.city}`)
            : r('CITY', 'fail', `Does not serve ${p.city}`),
      );
    }
    if (l.states && l.states.length > 0) {
      out.push(
        d.state === undefined
          ? r(
              'STATE',
              'unknown',
              'We could not tell your state from the pincode; the lender serves selected states only',
            )
          : l.states.map((s) => s.toUpperCase()).includes(d.state)
            ? r('STATE', 'pass', `Serves ${d.state.replace(/_/g, ' ').toLowerCase()}`)
            : r('STATE', 'fail', `Does not serve ${d.state.replace(/_/g, ' ').toLowerCase()}`),
      );
    }
    if (l.excludedPincodePrefixes?.some((x) => p.pincode.startsWith(x)))
      out.push(
        r('PINCODE_EXCLUDED', 'fail', `Pincode ${p.pincode} is outside this lender's service area`),
      );
    else if (l.pincodePrefixes && l.pincodePrefixes.length > 0)
      out.push(
        l.pincodePrefixes.some((x) => p.pincode.startsWith(x))
          ? r('PINCODE', 'pass', `Pincode ${p.pincode} is serviceable`)
          : r('PINCODE', 'fail', `Pincode ${p.pincode} is outside this lender's service area`),
      );
  }

  if (rule.credit) {
    const cr = rule.credit;
    const score = p.creditScore;
    const floor = cr.minScore ?? bandFloor(cr.minScoreBand);
    if (floor !== undefined) {
      if (score === undefined)
        out.push(
          cr.required
            ? r(
                'CREDIT_SCORE',
                'fail',
                `A credit score of ${floor}+ is required and none was provided`,
              )
            : r(
                'CREDIT_SCORE',
                'unknown',
                `Credit score not provided: this lender looks for ${floor}+. Add it to see a firmer result`,
              ),
        );
      else
        out.push(
          score >= floor
            ? r(
                'CREDIT_SCORE',
                'pass',
                `Credit score ${score} meets the ${floor}+ requirement (self-declared)`,
              )
            : r(
                'CREDIT_SCORE',
                'fail',
                `Credit score ${score} is below the ${floor} this lender looks for`,
              ),
        );
    }
  }

  if (rule.property) {
    const pr = rule.property;
    if (pr.minValueMinor !== undefined) {
      const v = p.propertyValueMinor;
      out.push(
        v === undefined
          ? r(
              'PROPERTY_VALUE',
              'unknown',
              `Add the property value: at least ${formatInr(pr.minValueMinor)} is needed`,
            )
          : v >= pr.minValueMinor
            ? r(
                'PROPERTY_VALUE',
                'pass',
                `Property value ${formatInr(v)} meets the ${formatInr(pr.minValueMinor)} minimum`,
              )
            : r(
                'PROPERTY_VALUE',
                'fail',
                `Property value below ${formatInr(pr.minValueMinor)} (yours: ${formatInr(v)})`,
              ),
      );
    }
    if (pr.propertyTypes && pr.propertyTypes.length > 0) {
      const t = p.propertyType?.toUpperCase();
      out.push(
        t === undefined
          ? r(
              'PROPERTY_TYPE',
              'unknown',
              `Tell us the property type: accepts ${pr.propertyTypes.join(', ')}`,
            )
          : pr.propertyTypes.map((x) => x.toUpperCase()).includes(t)
            ? r('PROPERTY_TYPE', 'pass', `Property type ${p.propertyType} is accepted`)
            : r(
                'PROPERTY_TYPE',
                'fail',
                `Property type ${p.propertyType} is not accepted (accepts ${pr.propertyTypes.join(', ')})`,
              ),
      );
    }
  }

  if (rule.segments) {
    const flags = new Set(d.segmentFlags);
    const s = rule.segments;
    const hit = s.exclude?.find((x) => flags.has(x));
    if (hit)
      out.push(
        r(
          'SEGMENT_EXCLUDED',
          'fail',
          `Not available for the ${hit.replace(/_/g, ' ').toLowerCase()} segment`,
        ),
      );
    if (s.requireAny && s.requireAny.length > 0)
      out.push(
        s.requireAny.some((x) => flags.has(x))
          ? r('SEGMENT', 'pass', 'Meets the segment requirement for this product')
          : r(
              'SEGMENT',
              'fail',
              `For ${s.requireAny.map((x) => x.replace(/_/g, ' ').toLowerCase()).join(' / ')} applicants only`,
            ),
      );
  }
  return out;
}
