const KEY = 'fin_recent_searches_v1';
const MAX = 5;
export function getRecent(): string[] {
  try {
    const p: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(p) ? p.filter((x): x is string => typeof x === 'string').slice(0, MAX) : [];
  } catch { return []; }
}
export function addRecent(term: string): void {
  const t = term.trim().slice(0, 100); if (!t) return;
  try { localStorage.setItem(KEY, JSON.stringify([t, ...getRecent().filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, MAX))); } catch { /* storage unavailable */ }
}
export function clearRecent(): void { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }
