/**
 * Internal-link inserter for stored markdown. Rules (all tested):
 *  - the anchor must appear as plain text; text already inside a link, a code span, a code block or a heading is skipped;
 *  - one link per destination per page (no duplicates), and never above the per-page cap;
 *  - only the first suitable occurrence is linked;
 *  - a destination must be a same-site path.
 */
export interface InsertResult {
  text: string;
  inserted: boolean;
  reason?: 'anchor_not_found' | 'already_linked' | 'cap_reached' | 'bad_destination';
}

const MD_LINK = /\[[^\]]*\]\(([^)\s]+)[^)]*\)/g;

export function internalLinkCount(markdown: string): number {
  let n = 0;
  for (const m of markdown.matchAll(MD_LINK))
    if (m[1]!.startsWith('/') && !m[1]!.startsWith('//')) n += 1;
  return n;
}

/** Character ranges in which an anchor must NOT be linked: existing links, code, headings. */
function protectedRanges(md: string): [number, number][] {
  const r: [number, number][] = [];
  for (const m of md.matchAll(/\[[^\]]*\]\([^)]*\)/g)) r.push([m.index!, m.index! + m[0].length]);
  for (const m of md.matchAll(/```[\s\S]*?```/g)) r.push([m.index!, m.index! + m[0].length]);
  for (const m of md.matchAll(/`[^`\n]*`/g)) r.push([m.index!, m.index! + m[0].length]);
  for (const m of md.matchAll(/^#{1,6}[^\n]*$/gm)) r.push([m.index!, m.index! + m[0].length]);
  for (const m of md.matchAll(/https?:\/\/\S+/g)) r.push([m.index!, m.index! + m[0].length]);
  return r;
}

export function insertInternalLink(
  markdown: string,
  anchor: string,
  destination: string,
  cap: number,
): InsertResult {
  if (!/^\/[A-Za-z0-9\-._~/%]*$/.test(destination) || destination.startsWith('//'))
    return { text: markdown, inserted: false, reason: 'bad_destination' };
  const dest = destination.replace(/\/$/, '') || '/';
  for (const m of markdown.matchAll(MD_LINK))
    if ((m[1]!.replace(/\/$/, '') || '/') === dest)
      return { text: markdown, inserted: false, reason: 'already_linked' };
  if (internalLinkCount(markdown) >= cap)
    return { text: markdown, inserted: false, reason: 'cap_reached' };
  const escaped = anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![\\w\\[])${escaped}(?![\\w\\]])`, 'i');
  const prot = protectedRanges(markdown);
  let from = 0;
  for (;;) {
    const hit = re.exec(markdown.slice(from));
    if (!hit) return { text: markdown, inserted: false, reason: 'anchor_not_found' };
    const start = from + hit.index;
    const end = start + hit[0].length;
    if (!prot.some(([a, b]) => start < b && end > a)) {
      return {
        text: `${markdown.slice(0, start)}[${hit[0]}](${destination})${markdown.slice(end)}`,
        inserted: true,
      };
    }
    from = end;
  }
}
