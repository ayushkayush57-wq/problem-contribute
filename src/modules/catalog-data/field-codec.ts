import { ColumnSpec } from './column-specs';

export type Parsed = { ok: true; value: unknown } | { ok: false; error: string };
const fail = (error: string): Parsed => ({ ok: false, error });

const URL_OK = (s: string): boolean => {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
};

/**
 * Turns an operator's input into the canonical stored value for a column, or says why not.
 * Empty input (null, '' or whitespace) means "not published" and always parses to null.
 *
 * Conventions: money is integer paise, percent is integer basis points, lists are one item per LINE
 * (a comma split once shredded prose into fragments across 77 rows), FAQs are `question | answer` per line.
 * A literal 0 is refused on numeric columns where zero would be read as "no requirement"; see ColumnSpec.zeroOk.
 */
export function parseInput(col: ColumnSpec, raw: unknown): Parsed {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw === 'string' && raw.trim() === '') return { ok: true, value: null };

  switch (col.type) {
    case 'text':
    case 'textarea': {
      if (typeof raw !== 'string') return fail('expected text');
      const s = raw.trim();
      const max = col.type === 'text' ? 300 : 3000;
      return s.length > max ? fail(`longer than ${max} characters`) : { ok: true, value: s };
    }
    case 'int':
    case 'money':
    case 'percent': {
      const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[,\s_]/g, ''));
      if (!Number.isFinite(n) || !Number.isInteger(n))
        return fail(
          col.type === 'money'
            ? 'whole number of paise (INR x 100)'
            : col.type === 'percent'
              ? 'whole number of basis points (10.5% = 1050)'
              : 'whole number',
        );
      if (n < 0) return fail('cannot be negative');
      if (n === 0 && !col.zeroOk)
        return fail(
          '0 is not accepted: clear the field to record "not published" (the eligibility engine reads 0 as "no requirement")',
        );
      if (col.min !== undefined && n < col.min) return fail(`must be at least ${col.min}`);
      if (col.max !== undefined && n > col.max) return fail(`must be at most ${col.max}`);
      return { ok: true, value: n };
    }
    case 'bool': {
      if (typeof raw === 'boolean') return { ok: true, value: raw };
      const s = String(raw).trim().toLowerCase();
      if (['true', 'yes', 'y', '1'].includes(s)) return { ok: true, value: true };
      if (['false', 'no', 'n'].includes(s)) return { ok: true, value: false };
      return fail('expected yes or no');
    }
    case 'enum': {
      const s = String(raw).trim();
      const allowed = col.options?.map((o) => o.value) ?? [];
      return allowed.length && !allowed.includes(s)
        ? fail(`one of: ${allowed.join(', ')}`)
        : { ok: true, value: s };
    }
    case 'list': {
      const items = (Array.isArray(raw) ? raw.map(String) : String(raw).split(/\r?\n/))
        .map((x) => x.trim())
        .filter(Boolean);
      if (!items.length) return { ok: true, value: null };
      const allowed = col.options?.map((o) => o.value);
      const bad = allowed ? items.filter((i) => !allowed.includes(i)) : [];
      return bad.length ? fail(`not allowed: ${bad.join(', ')}`) : { ok: true, value: items };
    }
    case 'intlist': {
      const items = (Array.isArray(raw) ? raw.map(String) : String(raw).split(/\r?\n/))
        .map((x) => x.trim())
        .filter(Boolean);
      const nums = items.map(Number);
      if (nums.some((n) => !Number.isInteger(n) || n <= 0))
        return fail('one positive whole number per line');
      return { ok: true, value: nums };
    }
    case 'url': {
      const s = String(raw).trim();
      return URL_OK(s) ? { ok: true, value: s } : fail('expected an http(s) URL');
    }
    case 'date': {
      const s = String(raw).trim();
      const d = new Date(s);
      return Number.isNaN(d.getTime())
        ? fail('expected a date like 2026-04-01')
        : { ok: true, value: d.toISOString() };
    }
    case 'faqs': {
      const lines = (
        Array.isArray(raw)
          ? raw.map((x) =>
              typeof x === 'object' && x
                ? `${(x as { q: string }).q} | ${(x as { a: string }).a}`
                : String(x),
            )
          : String(raw).split(/\r?\n/)
      )
        .map((x) => x.trim())
        .filter(Boolean);
      const out: { q: string; a: string }[] = [];
      for (const l of lines) {
        const i = l.indexOf(' | ');
        if (i < 1) return fail('each line must be "question | answer"');
        const q = l.slice(0, i).trim();
        const a = l.slice(i + 3).trim();
        if (!q || !a) return fail('each line must be "question | answer"');
        out.push({ q, a });
      }
      return out.length ? { ok: true, value: out } : { ok: true, value: null };
    }
    case 'rows': {
      // Only rider rows are editable here: "key | label | optional premium note", one per line.
      if (col.target.model !== 'InsuranceRider')
        return fail('the fee schedule is edited in the full product editor, not here');
      const lines = (Array.isArray(raw) ? raw.map(String) : String(raw).split(/\r?\n/))
        .map((x) => x.trim())
        .filter(Boolean);
      const out: { key: string; label: string; premiumNote: string | null }[] = [];
      for (const l of lines) {
        const [k, label, ...note] = l.split(' | ').map((x) => x.trim());
        if (!k || !label || !/^[a-z][a-z0-9_]{1,40}$/.test(k))
          return fail('each line must be "key | label | note" with a lowercase_key');
        out.push({ key: k, label, premiumNote: note.join(' | ') || null });
      }
      return out.length ? { ok: true, value: out } : { ok: true, value: null };
    }
  }
}

/** Display form of a stored value, the inverse of parseInput (lists back to lines, FAQs to "q | a"). */
export function formatValue(col: ColumnSpec, v: unknown): string {
  if (v === null || v === undefined) return '';
  if (col.type === 'faqs' && Array.isArray(v))
    return v.map((x: { q: string; a: string }) => `${x.q} | ${x.a}`).join('\n');
  if (col.type === 'rows' && Array.isArray(v))
    return v
      .map((r: { key?: string; label?: string; premiumNote?: string | null; kind?: string }) =>
        r.kind
          ? `${r.kind} | ${r.label}`
          : [r.key, r.label, r.premiumNote].filter(Boolean).join(' | '),
      )
      .join('\n');
  if (Array.isArray(v)) return v.join('\n');
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (col.type === 'date' && typeof v === 'string') return v.slice(0, 10);
  return String(v);
}
