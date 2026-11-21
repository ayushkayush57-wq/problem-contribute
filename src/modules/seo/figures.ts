/**
 * Figures quoted in copy ("81 of the 129 products charge ...") go stale the moment a product is added. Copy marks a
 * quoted figure with a token that names the live number it comes from:
 *
 *     [[fig:products.total=129]]
 *
 * The part after "=" is the value last written into the stored text. Public pages never show a stale one: they render
 * the LIVE value. A correction pass rewrites the stored value in every store that holds copy (body, excerpt AND the meta
 * title and description, which are separate fields and were the ones that went uncorrected in the reference site).
 *
 * Two properties are required of the pass, and are tested:
 *  - idempotent: running it twice changes nothing the second time (a replacement whose "from" survives its own rewrite
 *    would duplicate text; a token rewrite cannot, because the token is replaced whole);
 *  - loud about misses: a token naming a figure that does not exist is reported, never silently skipped.
 */
export const FIGURE_RE = /\[\[fig:([a-z0-9_.:-]+)=([^\]]*)\]\]/g;

export type Live = Record<string, string>;

/** For readers: replace each token by the live value (the stored one only when the figure is unknown). */
export function renderFigures(text: string, live: Live): string {
  return text.replace(FIGURE_RE, (_m, name: string, stored: string) => live[name] ?? stored);
}

export interface Rewrite {
  text: string;
  /** Tokens whose stored value was out of date and has been updated. */
  changed: number;
  /** Tokens naming a figure that does not exist. They are left exactly as they were. */
  unknown: string[];
}

/** For the stores: bring every stored value up to the live one. */
export function rewriteFigures(text: string, live: Live): Rewrite {
  let changed = 0;
  const unknown: string[] = [];
  const out = text.replace(FIGURE_RE, (m, name: string, stored: string) => {
    const v = live[name];
    if (v === undefined) {
      unknown.push(name);
      return m;
    }
    if (v === stored) return m;
    changed += 1;
    return `[[fig:${name}=${v}]]`;
  });
  return { text: out, changed, unknown };
}

/** Tokens found in a text, for the stats screen. */
export function figuresIn(text: string): { name: string; stored: string }[] {
  return [...text.matchAll(FIGURE_RE)].map((m) => ({ name: m[1]!, stored: m[2]! }));
}
