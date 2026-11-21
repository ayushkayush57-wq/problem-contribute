import { figuresIn, renderFigures, rewriteFigures } from '../../src/modules/seo/figures';

const live = { 'products.total': '129', 'products.loan': '81', 'category.home_loan.count': '14' };

describe('quoted figures in copy', () => {
  it('readers always see the live value, never the stale stored one', () => {
    expect(
      renderFigures(
        'We list [[fig:products.total=100]] products, [[fig:products.loan=40]] of them loans.',
        live,
      ),
    ).toBe('We list 129 products, 81 of them loans.');
  });

  it('falls back to the stored value for an unknown figure rather than printing a token', () => {
    expect(renderFigures('About [[fig:nope.total=7]] things', live)).toBe('About 7 things');
  });

  it('rewrites a stale stored value and counts it', () => {
    const r = rewriteFigures('[[fig:products.total=100]] and [[fig:products.loan=81]]', live);
    expect(r.text).toBe('[[fig:products.total=129]] and [[fig:products.loan=81]]');
    expect(r.changed).toBe(1);
    expect(r.unknown).toEqual([]);
  });

  it('is idempotent: a second pass changes nothing', () => {
    const once = rewriteFigures(
      '[[fig:products.total=1]] [[fig:category.home_loan.count=2]]',
      live,
    );
    const twice = rewriteFigures(once.text, live);
    expect(twice.text).toBe(once.text);
    expect(twice.changed).toBe(0);
  });

  it('reports a figure it cannot find and leaves the token exactly as it was', () => {
    const r = rewriteFigures('[[fig:ghost.count=5]] and [[fig:products.total=129]]', live);
    expect(r.unknown).toEqual(['ghost.count']);
    expect(r.text).toBe('[[fig:ghost.count=5]] and [[fig:products.total=129]]');
    expect(r.changed).toBe(0);
  });

  it('lists the figures a text quotes', () => {
    expect(figuresIn('a [[fig:products.total=9]] b [[fig:products.loan=3]]')).toEqual([
      { name: 'products.total', stored: '9' },
      { name: 'products.loan', stored: '3' },
    ]);
  });
});
