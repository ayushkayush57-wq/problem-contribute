import { GroundingChunk } from '../../integrations/llm/llm.port';
import { T, Locale } from './guardrails';
import { tokenize } from './text';

const sentences = (t: string): string[] =>
  t
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Question words that say little about WHICH sentence answers it. */
const WEAK = new Set([
  'maximum',
  'minimum',
  'max',
  'min',
  'long',
  'high',
  'low',
  'highest',
  'lowest',
  'many',
  'much',
  'per',
  'work',
  'apply',
]);

/**
 * Builds an answer purely from retrieved chunk sentences (no model). Used by the dev SIMULATOR adapter and as the
 * degraded mode when the real model is unavailable or the daily budget is spent. Because every sentence is copied
 * verbatim from a chunk, every number in the output is supported by the sources. A chunk's "Source: ...; as of ..."
 * sentence is always carried along with the figures it qualifies.
 *
 * Sentences are ranked across ALL retrieved chunks by the summed rarity (idf over the retrieved sentences) of the
 * question terms they contain, so "maximum tenure" picks the tenure sentence rather than any sentence that merely
 * mentions the product name.
 */
export function composeExtractive(
  question: string,
  grounding: GroundingChunk[],
  locale: Locale,
  maxSentences = 3,
): string {
  const q = new Set(tokenize(question).terms);
  interface S {
    c: number;
    i: number;
    s: string;
    terms: Set<string>;
  }
  const all: S[] = [];
  const sources = new Map<number, string>();
  grounding.forEach((g, c) => {
    // Definitions and FAQ answers read badly when cut into sentences: keep them whole.
    const units = g.kind === 'FAQ' || g.kind === 'GLOSSARY' ? [g.text] : sentences(g.text);
    units.forEach((s, i) => {
      if (/^Source:/i.test(s)) sources.set(c, s);
      else all.push({ c, i, s, terms: new Set(tokenize(s).terms) });
    });
  });
  const df = new Map<string, number>();
  for (const x of all) for (const t of x.terms) df.set(t, (df.get(t) ?? 0) + 1);
  const n = Math.max(1, all.length);
  const score = (x: S) => {
    let v = 0;
    for (const t of q) {
      if (!x.terms.has(t)) continue;
      const idf = Math.log(1 + n / (df.get(t) ?? 1));
      v += WEAK.has(t) ? idf * 0.25 : idf;
    }
    return v;
  };
  const ranked = all
    .map((x) => ({ x, v: score(x) }))
    .filter((r) => r.v > 0)
    .sort((a, b) => b.v - a.v || a.x.c - b.x.c || a.x.i - b.x.i);
  const perChunk = new Map<number, number>();
  const picked: S[] = [];
  for (const r of ranked) {
    if (picked.length >= maxSentences) break;
    if ((perChunk.get(r.x.c) ?? 0) >= 2) continue;
    perChunk.set(r.x.c, (perChunk.get(r.x.c) ?? 0) + 1);
    picked.push(r.x);
  }
  if (picked.length === 0 && all[0])
    picked.push(...all.filter((x) => x.c === all[0]!.c).slice(0, 2));
  const byChunk = new Map<number, S[]>();
  for (const p of picked.sort((a, b) => a.c - b.c || a.i - b.i))
    byChunk.set(p.c, [...(byChunk.get(p.c) ?? []), p]);
  const lines: string[] = [];
  for (const [c, ss] of byChunk) {
    const body = ss.map((x) => x.s).join(' ');
    const src = /[%₹]|\d{3,}/.test(body) ? sources.get(c) : undefined;
    lines.push(`- ${body}${src ? ` ${src}` : ''} [${grounding[c]!.ref}]`);
  }
  return `${T[locale].sourcePrefix}\n${lines.join('\n')}`;
}
