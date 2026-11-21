import { insertInternalLink, internalLinkCount } from '../../src/modules/seo/seo.links';

describe('internal-link inserter', () => {
  it('links the first plain occurrence of the anchor', () => {
    const r = insertInternalLink(
      'Compare a personal loan today. A personal loan is flexible.',
      'personal loan',
      '/category/personal_loan',
      5,
    );
    expect(r.inserted).toBe(true);
    expect(r.text).toBe(
      'Compare a [personal loan](/category/personal_loan) today. A personal loan is flexible.',
    );
  });

  it('keeps the original capitalisation of the matched text', () => {
    expect(insertInternalLink('Personal Loan rates', 'personal loan', '/p', 5).text).toBe(
      '[Personal Loan](/p) rates',
    );
  });

  it('never links inside an existing link, a code span, a code block, a heading or a bare URL', () => {
    const md = [
      '# Personal loan guide',
      '',
      'See [our personal loan page](/x) and `personal loan` code.',
      '',
      '```',
      'personal loan',
      '```',
      '',
      'https://x.example/personal loan',
      'Finally a personal loan here.',
    ].join('\n');
    const r = insertInternalLink(md, 'personal loan', '/category/personal_loan', 9);
    expect(r.inserted).toBe(true);
    expect(r.text.endsWith('Finally a [personal loan](/category/personal_loan) here.')).toBe(true);
    expect(r.text.match(/\(\/category\/personal_loan\)/g)).toHaveLength(1);
  });

  it('refuses a duplicate destination on the same page, even with different anchor text', () => {
    const r = insertInternalLink(
      'Read [our guide](/learn/emi) first. EMI explained.',
      'EMI',
      '/learn/emi/',
      5,
    );
    expect(r).toMatchObject({ inserted: false, reason: 'already_linked' });
  });

  it('stops at the per-page cap', () => {
    const md = '[a](/a) [b](/b) [c](/c) and a gold loan';
    expect(internalLinkCount(md)).toBe(3);
    expect(insertInternalLink(md, 'gold loan', '/g', 3)).toMatchObject({
      inserted: false,
      reason: 'cap_reached',
    });
    expect(insertInternalLink(md, 'gold loan', '/g', 4).inserted).toBe(true);
  });

  it('does not count or accept external destinations', () => {
    expect(internalLinkCount('[x](https://other.example) [y](//cdn.example/z)')).toBe(0);
    expect(insertInternalLink('gold loan', 'gold loan', 'https://other.example', 5)).toMatchObject({
      reason: 'bad_destination',
    });
    expect(insertInternalLink('gold loan', 'gold loan', '//evil.example', 5)).toMatchObject({
      reason: 'bad_destination',
    });
  });

  it('only matches whole words and reports a missing anchor', () => {
    expect(insertInternalLink('A cargold loans note', 'gold loan', '/g', 5)).toMatchObject({
      inserted: false,
      reason: 'anchor_not_found',
    });
  });
});
