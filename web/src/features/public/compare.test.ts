import { beforeEach, describe, expect, it } from 'vitest';
import { _resetTrayForTests, classifyRow, formatCell, groupRows, nextTray, parseSlugs, summariseRows, type TrayItem } from './compare';
import type { CompareCell } from './types';

const cell = (slug: string, value: CompareCell['value'], available = true): CompareCell => ({ slug, available, value, source: null, verifiedAt: null });

describe('classifyRow', () => {
  it('common when all equal', () => expect(classifyRow({ cells: [cell('a', 1050), cell('b', 1050)] })).toBe('common'));
  it('different when values differ', () => expect(classifyRow({ cells: [cell('a', 1050), cell('b', 1100)] })).toBe('different'));
  it('different when only some supplied', () => expect(classifyRow({ cells: [cell('a', 1), cell('b', null, false)] })).toBe('different'));
  it('missing when none supplied', () => expect(classifyRow({ cells: [cell('a', null, false), cell('b', null, false)] })).toBe('missing'));
  it('lists compare irrespective of order', () => expect(classifyRow({ cells: [cell('a', ['X', 'Y']), cell('b', ['Y', 'X'])] })).toBe('common'));
  it('summarises', () => expect(summariseRows([{ key: 'k', label: 'k', format: 'text', cells: [cell('a', 1), cell('b', 1)] }, { key: 'j', label: 'j', format: 'text', cells: [cell('a', 1), cell('b', 2)] }])).toEqual({ common: 1, different: 1, missing: 0 }));
});
describe('formatCell', () => {
  it('not supplied', () => expect(formatCell('bps', cell('a', null, false))).toBe('Not supplied'));
  it('bps', () => expect(formatCell('bps', cell('a', 1050))).toBe('10.5%'));
  it('months/list', () => { expect(formatCell('months', cell('a', 12))).toBe('12 months'); expect(formatCell('list', cell('a', ['A', 'B']))).toBe('A, B'); });
});
describe('formatCell (E1 formats)', () => {
  it('booleans, hours, years; list rows and not-supplied stay honest', () => {
    expect(formatCell('boolean', cell('a', true))).toBe('Yes');
    expect(formatCell('boolean', cell('a', false))).toBe('No');
    expect(formatCell('boolean', cell('a', null, false))).toBe('Not supplied');
    expect(formatCell('hours', cell('a', 24))).toBe('24 hours');
    expect(formatCell('hours', cell('a', 1))).toBe('1 hour');
    expect(formatCell('years', cell('a', 65))).toBe('65 years');
    expect(formatCell('text', cell('a', '0.50% + GST'))).toBe('0.50% + GST');
  });
});
describe('groupRows', () => {
  it('keeps order and starts a new group when the heading changes', () => {
    const g = groupRows([{ key: 'a', group: 'Rate' }, { key: 'b', group: 'Rate' }, { key: 'c', group: 'Fees' }, { key: 'd', group: null }, { key: 'e' }]);
    expect(g.map((x) => [x.group, x.rows.map((r) => r.key)])).toEqual([['Rate', ['a', 'b']], ['Fees', ['c']], [null, ['d', 'e']]]);
  });
});
describe('tray', () => {
  beforeEach(() => { sessionStorage.clear(); _resetTrayForTests(); });
  const it1 = (n: number, category = 'personal_loan'): TrayItem => ({ slug: `p${n}`, name: `P${n}`, category });
  it('adds, dedupes', () => { const r = nextTray([it1(1)], it1(1)); expect(r.items).toHaveLength(1); expect(r.error).toBeUndefined(); });
  it('rejects other category', () => expect(nextTray([it1(1)], it1(2, 'home_loan')).error).toBe('CATEGORY'));
  it('caps at 4', () => expect(nextTray([it1(1), it1(2), it1(3), it1(4)], it1(5)).error).toBe('FULL'));
  it('parseSlugs validates and dedupes', () => expect(parseSlugs('a-b,a-b,BAD slug,c1,d,e,f')).toEqual(['a-b', 'c1', 'd', 'e']));
});
