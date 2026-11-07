import type { Values } from './config';

/**
 * Form progress is autosaved in sessionStorage (this tab only, gone when the tab closes). Every access is wrapped:
 * storage can be unavailable (private mode, blocked site data) and the form must work without it.
 */
const key = (slug: string) => `fin_elig_form_v1:${slug}`;
export interface SavedForm { values: Values; step: number; savedAt: number }

export function loadForm(slug: string, now = Date.now(), maxAgeMs = 24 * 3_600_000): SavedForm | null {
  try {
    const raw = sessionStorage.getItem(key(slug));
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<SavedForm>;
    if (!p || typeof p !== 'object' || typeof p.values !== 'object' || p.values === null || typeof p.step !== 'number' || typeof p.savedAt !== 'number') return null;
    if (now - p.savedAt > maxAgeMs) return null;
    const values: Values = {};
    for (const [k, v] of Object.entries(p.values)) if (typeof v === 'string') values[k] = v;
    return { values, step: Math.max(0, Math.floor(p.step)), savedAt: p.savedAt };
  } catch { return null; }
}
export function saveForm(slug: string, state: { values: Values; step: number }, now = Date.now()): boolean {
  try { sessionStorage.setItem(key(slug), JSON.stringify({ ...state, savedAt: now })); return true; } catch { return false; }
}
export function clearForm(slug: string): void {
  try { sessionStorage.removeItem(key(slug)); } catch { /* storage unavailable: nothing to clear */ }
}
