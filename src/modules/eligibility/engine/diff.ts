export interface RuleDiffEntry {
  path: string;
  change: 'added' | 'removed' | 'changed';
  before?: unknown;
  after?: unknown;
}

function flatten(v: unknown, prefix: string, out: Map<string, unknown>): void {
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>))
      flatten(x, prefix ? `${prefix}.${k}` : k, out);
  } else out.set(prefix, v);
}

/** Leaf-level diff of two rule documents (arrays compared as a whole). Sorted by path for stable output. */
export function diffRules(before: unknown, after: unknown): RuleDiffEntry[] {
  const a = new Map<string, unknown>();
  const b = new Map<string, unknown>();
  flatten(before ?? {}, '', a);
  flatten(after ?? {}, '', b);
  const out: RuleDiffEntry[] = [];
  for (const path of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    if (!b.has(path)) out.push({ path, change: 'removed', before: a.get(path) });
    else if (!a.has(path)) out.push({ path, change: 'added', after: b.get(path) });
    else if (JSON.stringify(a.get(path)) !== JSON.stringify(b.get(path)))
      out.push({ path, change: 'changed', before: a.get(path), after: b.get(path) });
  }
  return out;
}
