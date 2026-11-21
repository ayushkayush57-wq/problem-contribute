import { duplicateFindings, findingsFor, parseHtml } from '../../src/modules/seo/seo.rules';

const GOOD = `<!doctype html><html><head><title>Personal loan from a lender | Fincaploan</title>
<meta name="description" content="${'Compare personal loan rates, fees and eligibility from lenders in one place. '.repeat(1)}Updated often.">
<link rel="canonical" href="https://site.example/products/a"></head>
<body><h1>Personal loan</h1><p>${'word '.repeat(200)}</p><a href="/products/b">B</a><a href="https://other.example/x">out</a><a href="#top">top</a></body></html>`;

describe('parseHtml', () => {
  it('reads title, description, canonical, H1, words and internal links from the raw response', () => {
    const p = parseHtml(GOOD, 'https://site.example');
    expect(p.titles).toEqual(['Personal loan from a lender | Fincaploan']);
    expect(p.metaDescription).toContain('Compare personal loan rates');
    expect(p.canonical).toBe('https://site.example/products/a');
    expect(p.h1s).toEqual(['Personal loan']);
    expect(p.wordCount).toBeGreaterThan(190);
    expect(p.links).toEqual(['/products/b']); // external and fragment links are not internal links
    expect(p.emptyShell).toBe(false);
  });

  it('does not count script, style or comments as words', () => {
    const p = parseHtml(
      '<html><head><title>t</title></head><body><h1>H</h1><script>var a=1 2 3 4 5</script><!-- hidden words here -->two words</body></html>',
    );
    expect(p.wordCount).toBe(3); // H, two, words
  });

  it('recognises the empty single-page-app shell', () => {
    const p = parseHtml(
      '<html><head><title>App</title></head><body><div id="root"></div><script src="/a.js"></script></body></html>',
    );
    expect(p.emptyShell).toBe(true);
  });
});

describe('findingsFor', () => {
  const facts = (over: Partial<Parameters<typeof findingsFor>[0]> = {}) => ({
    url: '/products/a',
    statusCode: 200,
    error: null,
    ms: 120,
    redirectHops: 0,
    parsed: parseHtml(GOOD, 'https://site.example'),
    ...over,
  });

  it('a healthy page has no findings', () => {
    expect(findingsFor(facts())).toEqual([]);
  });

  it('a crawler timeout is a warning about the crawl, never a missing-H1 verdict', () => {
    const f = findingsFor(facts({ statusCode: null, error: 'timeout', parsed: null }));
    expect(f).toEqual([{ code: 'fetch_failed', severity: 'warning', detail: 'timeout' }]);
  });

  it('an empty app shell is ONE critical finding, not four copies of the same root cause', () => {
    const shell = parseHtml(
      '<html><head><title>App</title></head><body><div id="root"></div></body></html>',
    );
    const f = findingsFor(facts({ parsed: shell }));
    expect(f.map((x) => x.code)).toEqual(['empty_shell']);
    expect(f[0]!.severity).toBe('critical');
  });

  it('flags error statuses as critical and does not also run content rules', () => {
    const f = findingsFor(facts({ statusCode: 404, parsed: null }));
    expect(f).toEqual([{ code: 'http_error', severity: 'critical', detail: 'Status 404' }]);
  });

  it('reports missing and over-long metadata, no H1, thin content and noindex', () => {
    const p = parseHtml(
      `<html><head><title>${'x'.repeat(80)}</title><meta name="robots" content="noindex,follow"></head><body><p>few words</p></body></html>`,
    );
    const codes = findingsFor(facts({ parsed: p })).map((x) => x.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'title_long',
        'no_meta_description',
        'no_h1',
        'thin_content',
        'no_canonical',
        'noindex',
      ]),
    );
  });

  it('flags a slow response and a redirect chain', () => {
    const codes = findingsFor(facts({ ms: 4000, redirectHops: 2 })).map((x) => x.code);
    expect(codes).toEqual(expect.arrayContaining(['slow_response', 'redirect_chain']));
  });

  it('does not flag a single redirect', () => {
    expect(findingsFor(facts({ statusCode: 301, parsed: null }))).toEqual([]);
  });
});

describe('duplicateFindings', () => {
  it('flags the same title and description across pages, case-insensitively', () => {
    const d = duplicateFindings([
      { url: '/a', title: 'Same Title', meta: 'unique a' },
      { url: '/b', title: 'same title', meta: 'unique b' },
      { url: '/c', title: 'Other', meta: 'unique a' },
    ]);
    expect(
      d
        .get('/a')!
        .map((x) => x.code)
        .sort(),
    ).toEqual(['meta_duplicate', 'title_duplicate']);
    expect(d.get('/b')!.map((x) => x.code)).toEqual(['title_duplicate']);
    expect(d.get('/c')!.map((x) => x.code)).toEqual(['meta_duplicate']);
  });
});
