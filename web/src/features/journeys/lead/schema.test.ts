import { describe, expect, it } from 'vitest';
import { buildLeadBody, IDEMPOTENCY_RE, IdempotencyKeys, leadFormSchema, normalizeIndianMobile } from './schema';

const ok = { name: 'Asha Rao', phone: '98765 43210', email: '', city: '', requestedAmount: '', promoCode: '' };

describe('normalizeIndianMobile', () => {
  it.each([['9876543210', '9876543210'], ['+91 98765 43210', '9876543210'], ['919876543210', '9876543210'], ['09876543210', '9876543210'], ['(98765)-43210', '9876543210']])('%s', (i, o) => expect(normalizeIndianMobile(i)).toBe(o));
  it.each(['5876543210', '12345', '98765432', '+1 9876543210', '98765432101', '0919876543210'])('rejects %s', (i) => expect(normalizeIndianMobile(i)).toBeNull());
});

describe('leadFormSchema', () => {
  it('accepts minimal valid input', () => expect(leadFormSchema.safeParse(ok).success).toBe(true));
  it('name 2-100', () => {
    expect(leadFormSchema.safeParse({ ...ok, name: 'A' }).success).toBe(false);
    expect(leadFormSchema.safeParse({ ...ok, name: ' A ' }).success).toBe(false);
    expect(leadFormSchema.safeParse({ ...ok, name: 'x'.repeat(101) }).success).toBe(false);
    expect(leadFormSchema.safeParse({ ...ok, name: 'x'.repeat(100) }).success).toBe(true);
  });
  it('phone must match regex AND normalise', () => {
    expect(leadFormSchema.safeParse({ ...ok, phone: 'abcdefghij' }).success).toBe(false);
    expect(leadFormSchema.safeParse({ ...ok, phone: '1234567890' }).success).toBe(false);
  });
  it('optional email/city/amount', () => {
    expect(leadFormSchema.safeParse({ ...ok, email: 'nope' }).success).toBe(false);
    expect(leadFormSchema.safeParse({ ...ok, email: 'a@b.co' }).success).toBe(true);
    expect(leadFormSchema.safeParse({ ...ok, city: 'A' }).success).toBe(false);
    expect(leadFormSchema.safeParse({ ...ok, requestedAmount: '0' }).success).toBe(false);
    expect(leadFormSchema.safeParse({ ...ok, requestedAmount: '1e11' }).success).toBe(false);
    expect(leadFormSchema.safeParse({ ...ok, requestedAmount: '5,00,000' }).success).toBe(true);
    expect(leadFormSchema.safeParse({ ...ok, promoCode: 'a' }).success).toBe(false);
  });
});

describe('buildLeadBody', () => {
  const consents = [{ purpose: 'LEAD_SUBMISSION', version: 3, granted: true }];
  it('converts rupees to paise and omits empties', () => {
    const b = buildLeadBody({ ...ok, requestedAmount: '2,50,000', promoCode: 'SAVE10' }, { productSlug: 'hdfc-pl' }, consents, { clickId: 'abc12345' });
    expect(b).toEqual({ name: 'Asha Rao', phone: '98765 43210', productSlug: 'hdfc-pl', requestedAmountMinor: 25_000_000, promoCode: 'SAVE10', clickId: 'abc12345', consents });
  });
  it('drops malformed clickId and prefers product over category', () => {
    const b = buildLeadBody(ok, { productSlug: 'p', categoryKey: 'personal_loan' }, consents, { clickId: 'bad id!' });
    expect(b.clickId).toBeUndefined(); expect(b.categoryKey).toBeUndefined();
  });
});

describe('IdempotencyKeys', () => {
  it('is stable for an unchanged body (any key order) and regenerates on change', () => {
    let n = 0; const k = new IdempotencyKeys(() => `key-${++n}-aaaaaaaa`);
    const a = k.keyFor({ a: 1, b: 2 });
    expect(k.keyFor({ b: 2, a: 1 })).toBe(a);
    const b = k.keyFor({ a: 1, b: 3 });
    expect(b).not.toBe(a);
    expect(k.keyFor({ a: 1, b: 3 })).toBe(b);
  });
  it('real generator satisfies the API pattern', () => expect(IDEMPOTENCY_RE.test(new IdempotencyKeys().keyFor({}))).toBe(true));
});
