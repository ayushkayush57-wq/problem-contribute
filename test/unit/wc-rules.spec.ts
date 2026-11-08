import { CLAIM_GUIDES, claimGuideFor } from '../../src/modules/locker/claim-guides';
import {
  addDays,
  dedupeKey,
  emiDateIn,
  emiOccurrences,
  groupKey,
  isMuteKey,
  isOfferKey,
  istDate,
  muteKey,
  offerLeadDay,
  plan,
  safeVar,
  sendInstant,
  whenLabel,
} from '../../src/modules/locker/reminder.rules';
import {
  canonicalEmail,
  coarseIp,
  coarseUserAgent,
  isDisposableEmail,
  namesConflict,
  riskLevel,
  scoreDuplicateDevice,
  scoreDuplicateEmail,
  scoreDuplicatePhone,
  scoreIpVelocity,
  scorePhoneVelocity,
} from '../../src/modules/fraud/fraud.rules';
import {
  compareWork,
  DISPOSITIONS,
  redactSensitive,
  slaState,
} from '../../src/modules/advisor/advisor.rules';

describe('reminder rules', () => {
  it('clamps EMI day 29-31 to the month end, including leap years', () => {
    expect(emiDateIn(2026, 2, 31)).toBe('2026-02-28');
    expect(emiDateIn(2028, 2, 30)).toBe('2028-02-29');
    expect(emiDateIn(2026, 4, 31)).toBe('2026-04-30');
    expect(emiDateIn(2026, 12, 5)).toBe('2026-12-05');
  });

  it('lists EMI occurrences in range, rolls over the year and stops at the tenure end', () => {
    expect(emiOccurrences(5, '2026-12-01', '2027-02-10')).toEqual([
      '2026-12-05',
      '2027-01-05',
      '2027-02-05',
    ]);
    expect(emiOccurrences(31, '2027-01-20', '2027-03-31')).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
    ]);
    expect(emiOccurrences(5, '2026-12-01', '2027-02-10', '2027-01-10')).toEqual([
      '2026-12-05',
      '2027-01-05',
    ]);
    expect(emiOccurrences(5, '2026-12-06', '2026-12-31')).toEqual([]);
  });

  it('computes IST dates and the 09:00 IST send instant', () => {
    expect(istDate(new Date('2026-11-08T19:00:00Z'))).toBe('2026-11-09'); // 00:30 IST next day
    expect(sendInstant('2026-11-09').toISOString()).toBe('2026-11-09T03:30:00.000Z');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('plans only lead times whose send moment is current, never late catch-ups', () => {
    const now = new Date(sendInstant('2026-11-10').getTime() + 3_600_000); // 10:00 IST on 10 Nov
    const p = plan(['2026-11-17'], [30, 15, 7, 1], now);
    expect(p.map((x) => x.leadDays)).toEqual([7]); // 30 and 15 are long past, 1 is 6 days away
    expect(p[0]!.notifyAt.toISOString()).toBe(sendInstant('2026-11-10').toISOString());
    expect(plan(['2026-11-11'], [3], now)).toEqual([]);
    // within the horizon the next day's reminder is created ahead of time
    expect(plan(['2026-11-12'], [1], now).map((x) => x.leadDays)).toEqual([1]);
    // duplicates in the rule collapse
    expect(plan(['2026-11-17'], [7, 7], now)).toHaveLength(1);
  });

  it('builds stable dedupe keys; offer and mute keys are recognisable', () => {
    const k = dedupeKey('EMI_DUE', 'abc', '2026-12-05', 3, 'SMS');
    expect(k).toBe('EMI_DUE:abc:2026-12-05:3:SMS');
    expect(dedupeKey('POLICY_RENEWAL', 'p', '2026-12-05', 30, 'EMAIL', true)).toBe(
      'POLICY_RENEWAL:p:2026-12-05:30:EMAIL:OFFER',
    );
    expect(isOfferKey('POLICY_RENEWAL:p:2026-12-05:30:EMAIL:OFFER')).toBe(true);
    expect(isOfferKey(k)).toBe(false);
    expect(isMuteKey(muteKey('EMI_DUE', 'abc'))).toBe(true);
    expect(groupKey('POLICY_RENEWAL:p:2026-12-05:30:EMAIL:OFFER')).toBe(
      'POLICY_RENEWAL:p:2026-12-05:30',
    );
  });

  it('only a lead time of 15+ days may carry the renewal offer', () => {
    expect(offerLeadDay([30, 15, 7, 1])).toBe(30);
    expect(offerLeadDay([7, 1])).toBeNull();
    expect(offerLeadDay([15])).toBe(15);
  });

  it('labels, and strips template-unsafe characters', () => {
    expect(whenLabel(0)).toBe('today');
    expect(whenLabel(1)).toBe('tomorrow');
    expect(whenLabel(7)).toBe('in 7 days');
    expect(safeVar('A<b>{{x}}\nBank')).not.toMatch(/[<>{}\n]/);
    expect(safeVar('x'.repeat(100))).toHaveLength(40);
    expect(safeVar('   ')).toBe('-');
  });

  it('has an original claim guide for every policy type with steps, documents and the disclaimer-style tips', () => {
    for (const t of [
      'HEALTH',
      'TERM_LIFE',
      'LIFE_SAVINGS',
      'MOTOR_CAR',
      'MOTOR_TWO_WHEELER',
      'TRAVEL',
      'HOME',
      'PERSONAL_ACCIDENT',
      'OTHER',
    ]) {
      const g = CLAIM_GUIDES[t]!;
      expect(g.steps.length).toBeGreaterThanOrEqual(3);
      expect(g.documents.length).toBeGreaterThanOrEqual(3);
      expect(g.tips.join(' ')).toMatch(/policy wording|Ombudsman/);
      expect(JSON.stringify(g)).not.toMatch(/\d{4,}/); // no phone numbers or invented timelines/amounts
    }
    expect(claimGuideFor('NOPE').type).toBe('OTHER');
  });
});

describe('fraud rules', () => {
  it('detects throw-away e-mail domains and canonicalises trivial variants', () => {
    expect(isDisposableEmail('x@Mailinator.com')).toBe(true);
    expect(isDisposableEmail('x@gmail.com')).toBe(false);
    expect(isDisposableEmail('no-at-sign')).toBe(false);
    expect(canonicalEmail('A.s.h.a+promo@Gmail.com')).toBe('asha@gmail.com');
    expect(canonicalEmail('first.last+x@corp.example')).toBe('first.last@corp.example');
  });

  it('coarsens IP and user agent', () => {
    expect(coarseIp('203.0.113.77')).toBe('203.0.113.0/24');
    expect(coarseIp('::ffff:203.0.113.77')).toBe('203.0.113.0/24');
    expect(coarseIp('2001:db8:abcd:12::1')).toBe('2001:db8:abcd::/48');
    expect(coarseIp(undefined)).toBeNull();
    expect(coarseIp('garbage')).toBeNull();
    expect(coarseUserAgent('Mozilla/5.0 Chrome/120.0.1')).toBe(
      coarseUserAgent('Mozilla/5.0 Chrome/121.4.9'),
    );
    expect(coarseUserAgent(undefined)).toBeNull();
  });

  it('name conflict needs two names with no shared token', () => {
    expect(namesConflict('Asha Verma', 'Zoltan Quimby')).toBe(true);
    expect(namesConflict('Asha Verma', 'Asha K Verma')).toBe(false);
    expect(namesConflict('Asha Verma', 'A. Verma')).toBe(false);
    expect(namesConflict('Asha', '')).toBe(false);
    expect(namesConflict('Asha Verma', 'Ash')).toBe(false); // prefix match
  });

  it('scores rise with evidence, stay within 0..100 and are zero below the trigger', () => {
    expect(scoreDuplicatePhone(0)).toBe(0);
    expect(scoreDuplicatePhone(1)).toBe(40);
    expect(scoreDuplicatePhone(2)).toBeGreaterThan(scoreDuplicatePhone(1));
    expect(scoreDuplicatePhone(99)).toBe(100);
    expect(scoreDuplicateEmail(1)).toBe(40);
    expect(scoreDuplicateDevice(1)).toBe(0);
    expect(scoreDuplicateDevice(2)).toBe(45);
    expect(scoreIpVelocity(5, 5)).toBe(0);
    expect(scoreIpVelocity(6, 5)).toBe(48);
    expect(scoreIpVelocity(500, 5)).toBe(100);
    expect(scorePhoneVelocity(2)).toBe(0);
    expect(scorePhoneVelocity(3)).toBe(45);
    expect(riskLevel(70)).toBe('HIGH');
    expect(riskLevel(40)).toBe('MEDIUM');
    expect(riskLevel(39)).toBe('LOW');
  });
});

describe('advisor rules', () => {
  it('redacts PAN, Aadhaar-shaped, card-shaped numbers and OTPs but keeps ordinary text', () => {
    const r = redactSensitive(
      'Customer PAN abcde1234f, aadhaar 1234 5678 9012, card 4111-1111-1111-1111, otp is 482913, cvv: 123. Loan of 5 lakh, call at 4 pm.',
    );
    expect(r.redacted).toBe(true);
    expect(r.text).not.toMatch(/abcde1234f|1234 5678 9012|4111|482913|cvv: 123/i);
    expect(r.text).toContain('Loan of 5 lakh, call at 4 pm.');
    const clean = redactSensitive('Asked for a call back after salary day.');
    expect(clean).toEqual({ text: 'Asked for a call back after salary day.', redacted: false });
    expect(redactSensitive('pin code of the office is nearby').redacted).toBe(false);
  });

  it('SLA states and work ordering put breached first, then by due time', () => {
    const now = new Date('2026-11-08T10:00:00Z');
    expect(slaState(new Date('2026-11-08T09:59:00Z'), now)).toBe('BREACHED');
    expect(slaState(new Date('2026-11-08T10:20:00Z'), now)).toBe('DUE_SOON');
    expect(slaState(new Date('2026-11-08T12:00:00Z'), now)).toBe('ON_TRACK');
    expect(slaState(null, now)).toBe('NONE');
    const items = [
      { id: 'a', sla: 'ON_TRACK' as const, dueAt: new Date('2026-11-08T12:00:00Z') },
      { id: 'b', sla: 'BREACHED' as const, dueAt: new Date('2026-11-08T09:00:00Z') },
      { id: 'c', sla: 'BREACHED' as const, dueAt: new Date('2026-11-08T08:00:00Z') },
      { id: 'd', sla: 'NONE' as const, dueAt: null },
    ];
    expect([...items].sort(compareWork).map((i) => i.id)).toEqual(['c', 'b', 'a', 'd']);
  });

  it('dispositions never assert partner-owned statuses', () => {
    const forbidden = [
      'PARTNER_ACCEPTED',
      'APPROVED_BY_PARTNER',
      'DISBURSED',
      'POLICY_ISSUED',
      'CONVERTED',
      'PARTNER_SUBMITTED',
      'REJECTED_BY_PARTNER',
    ];
    for (const d of Object.values(DISPOSITIONS))
      for (const s of d.steps) expect(forbidden).not.toContain(s);
    expect(DISPOSITIONS.CONVERTED.steps).toEqual([]);
    expect(DISPOSITIONS.DO_NOT_CONTACT.suppressMarketing).toBe(true);
    for (const o of ['CONNECTED_NOT_INTERESTED', 'WRONG_NUMBER', 'DO_NOT_CONTACT'] as const)
      expect(DISPOSITIONS[o].reason).toBeTruthy();
  });
});
