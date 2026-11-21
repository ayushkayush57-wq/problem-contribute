/**
 * What a crawler sees. Everything here reads the RAW server response: no JavaScript is executed, because that is
 * what a search engine's first pass gets. A single-page app that renders in the browser looks empty here, and that
 * is reported as the critical finding it is (`empty_shell`).
 */
export interface Parsed {
  titles: string[];
  metaDescription: string | null;
  canonical: string | null;
  robots: string | null;
  h1s: string[];
  wordCount: number;
  links: string[];
  emptyShell: boolean;
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
const strip = (s: string) =>
  decode(s.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? decode(m[2] ?? m[3] ?? '') : null;
}

export function parseHtml(html: string, origin?: string): Parsed {
  const head = /<head[\s>][\s\S]*?<\/head>/i.exec(html)?.[0] ?? html;
  const titles = [...head.matchAll(/<title[^>]*>([\s\S]*?)<\/title>/gi)]
    .map((m) => strip(m[1] ?? ''))
    .filter(Boolean);
  let metaDescription: string | null = null;
  let canonical: string | null = null;
  let robots: string | null = null;
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const name = attr(m[0], 'name')?.toLowerCase();
    if (name === 'description') metaDescription = attr(m[0], 'content');
    if (name === 'robots') robots = attr(m[0], 'content');
  }
  for (const m of head.matchAll(/<link\b[^>]*>/gi))
    if (attr(m[0], 'rel')?.toLowerCase() === 'canonical') canonical = attr(m[0], 'href');

  const body = html.replace(
    /<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>|<!--[\s\S]*?-->/gi,
    ' ',
  );
  const h1s = [...body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)]
    .map((m) => strip(m[1] ?? ''))
    .filter(Boolean);
  const text = strip(/<body[\s\S]*<\/body>/i.exec(body)?.[0] ?? body);
  const wordCount = text ? text.split(' ').length : 0;

  const links = new Set<string>();
  for (const m of body.matchAll(/<a\b[^>]*>/gi)) {
    const href = attr(m[0], 'href');
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) continue;
    try {
      const u = new URL(href, origin ?? 'http://local.invalid');
      const internal = origin ? u.origin === new URL(origin).origin : href.startsWith('/');
      if (internal) links.add(u.pathname.replace(/\/$/, '') || '/');
    } catch {
      /* unparseable href: ignore */
    }
  }
  // The empty app shell: a mount point with nothing inside and no heading.
  const emptyShell = h1s.length === 0 && /<div[^>]*id=["']root["'][^>]*>\s*<\/div>/i.test(body);
  return {
    titles,
    metaDescription,
    canonical,
    robots,
    h1s,
    wordCount,
    links: [...links],
    emptyShell,
  };
}

export type Severity = 'critical' | 'warning' | 'info';
export interface Finding {
  code: string;
  severity: Severity;
  detail: string;
}
export interface PageFacts {
  url: string;
  statusCode: number | null;
  error: string | null;
  ms: number | null;
  redirectHops: number;
  parsed: Parsed | null;
}

export const CODES: Record<string, { label: string; severity: Severity }> = {
  fetch_failed: { label: 'Page could not be fetched', severity: 'warning' },
  http_error: { label: 'Page returns an error status', severity: 'critical' },
  empty_shell: { label: 'Crawlers see an empty page (not prerendered)', severity: 'critical' },
  no_title: { label: 'No title', severity: 'critical' },
  title_short: { label: 'Title is very short', severity: 'warning' },
  title_long: { label: 'Title may be cut off in results', severity: 'warning' },
  title_duplicate: { label: 'Title shared with another page', severity: 'warning' },
  multiple_titles: { label: 'More than one title tag', severity: 'warning' },
  no_meta_description: { label: 'No meta description', severity: 'warning' },
  meta_short: { label: 'Meta description is very short', severity: 'info' },
  meta_long: { label: 'Meta description may be cut off', severity: 'info' },
  meta_duplicate: { label: 'Meta description shared with another page', severity: 'warning' },
  no_h1: { label: 'No H1 heading', severity: 'critical' },
  multiple_h1: { label: 'More than one H1', severity: 'warning' },
  thin_content: { label: 'Very little text on the page', severity: 'warning' },
  no_canonical: { label: 'No canonical link', severity: 'warning' },
  canonical_other_page: { label: 'Canonical points to a different page', severity: 'info' },
  noindex: { label: 'Page is set to noindex', severity: 'critical' },
  slow_response: { label: 'Slow server response', severity: 'warning' },
  redirect_chain: { label: 'Redirect chain', severity: 'warning' },
  broken_link: { label: 'Links to a page that does not exist', severity: 'warning' },
};

export const LIMITS = {
  titleMin: 20,
  titleMax: 60,
  metaMin: 70,
  metaMax: 160,
  thinWords: 150,
  slowMs: 2000,
};

/**
 * Findings for one page. A crawler timeout is a warning about the CRAWL, never a verdict on the content: when the
 * page could not be fetched, no content rule runs (a missing H1 cannot be claimed about a page that never loaded).
 */
export function findingsFor(f: PageFacts): Finding[] {
  const out: Finding[] = [];
  const add = (code: string, detail: string) =>
    out.push({ code, severity: CODES[code]!.severity, detail });
  if (f.error || f.statusCode === null) {
    add('fetch_failed', f.error ?? 'No response');
    return out;
  }
  if (f.redirectHops >= 2)
    add('redirect_chain', `${f.redirectHops} redirects before the final page`);
  if (f.statusCode >= 400) {
    add('http_error', `Status ${f.statusCode}`);
    return out;
  }
  if (f.statusCode >= 300) return out; // a single redirect is not a defect; the target is crawled in its own right
  if (f.ms !== null && f.ms > LIMITS.slowMs) add('slow_response', `${f.ms} ms to first response`);
  const p = f.parsed;
  if (!p) return out;
  if (p.emptyShell) {
    add(
      'empty_shell',
      'The server response has no heading or body text; the content only appears after JavaScript runs',
    );
    return out; // title/H1/word-count findings would all be the same root cause
  }
  if (p.titles.length === 0) add('no_title', 'No <title> in the server response');
  else {
    if (p.titles.length > 1) add('multiple_titles', `${p.titles.length} title tags`);
    const t = p.titles[0]!;
    if (t.length < LIMITS.titleMin) add('title_short', `${t.length} characters`);
    if (t.length > LIMITS.titleMax)
      add('title_long', `${t.length} characters (limit about ${LIMITS.titleMax})`);
  }
  if (!p.metaDescription) add('no_meta_description', 'No meta description');
  else if (p.metaDescription.length < LIMITS.metaMin)
    add('meta_short', `${p.metaDescription.length} characters`);
  else if (p.metaDescription.length > LIMITS.metaMax)
    add('meta_long', `${p.metaDescription.length} characters (limit about ${LIMITS.metaMax})`);
  if (p.h1s.length === 0) add('no_h1', 'No H1 in the server response');
  if (p.h1s.length > 1) add('multiple_h1', `${p.h1s.length} H1 headings`);
  if (p.wordCount < LIMITS.thinWords) add('thin_content', `${p.wordCount} words`);
  if (!p.canonical) add('no_canonical', 'No canonical link');
  else {
    try {
      const c = new URL(p.canonical, 'http://x.invalid').pathname.replace(/\/$/, '') || '/';
      const me = f.url.replace(/\/$/, '') || '/';
      if (c !== me) add('canonical_other_page', `Canonical is ${c}`);
    } catch {
      /* ignore */
    }
  }
  if (p.robots && /noindex/i.test(p.robots)) add('noindex', `robots meta is "${p.robots}"`);
  return out;
}

/** Cross-page findings: the same title or description on more than one page. Page urls grouped by normalised text. */
export function duplicateFindings(
  pages: { url: string; title: string | null; meta: string | null }[],
): Map<string, Finding[]> {
  const out = new Map<string, Finding[]>();
  const group = (pick: (p: (typeof pages)[number]) => string | null, code: string) => {
    const by = new Map<string, string[]>();
    for (const p of pages) {
      const v = pick(p)?.trim().toLowerCase();
      if (v) by.set(v, [...(by.get(v) ?? []), p.url]);
    }
    for (const urls of by.values())
      if (urls.length > 1)
        for (const u of urls)
          out.set(u, [
            ...(out.get(u) ?? []),
            { code, severity: CODES[code]!.severity, detail: `Same text on ${urls.length} pages` },
          ]);
  };
  group((p) => p.title, 'title_duplicate');
  group((p) => p.meta, 'meta_duplicate');
  return out;
}
