import type { Values } from './verticals';

/** Browser storage is a convenience only: every access is guarded and the app works without it. */
const safe = <T,>(fn: () => T, fallback: T): T => { try { return fn(); } catch { return fallback; } };

const draftKey = (v: string) => `fin.quote.draft.${v}`;
export interface Draft { values: Values; step: number; savedAt: number }
const MAX_AGE_MS = 7 * 24 * 3_600_000;

/** Draft form answers for "resume". Contact details (name, mobile, email) are never stored. */
export const saveDraft = (vertical: string, values: Values, step: number) =>
  safe(() => localStorage.setItem(draftKey(vertical), JSON.stringify({ values, step, savedAt: Date.now() } satisfies Draft)), undefined);
export const loadDraft = (vertical: string): Draft | null =>
  safe(() => {
    const raw = localStorage.getItem(draftKey(vertical));
    if (!raw) return null;
    const d = JSON.parse(raw) as Draft;
    if (!d || typeof d !== 'object' || typeof d.step !== 'number' || !d.values || Date.now() - d.savedAt > MAX_AGE_MS) return null;
    return d;
  }, null);
export const clearDraft = (vertical: string) => safe(() => localStorage.removeItem(draftKey(vertical)), undefined);

/** Per-request access token (bearer for GET/select). Lives as long as the quote is valid. */
const tokenKey = (id: string) => `fin.quote.token.${id}`;
export const saveToken = (id: string, token: string) => safe(() => localStorage.setItem(tokenKey(id), token), undefined);
export const loadToken = (id: string): string | null => safe(() => localStorage.getItem(tokenKey(id)), null);

/** Contact entered on the form, kept in this tab only so the confirm dialog can prefill it. */
const contactKey = (id: string) => `fin.quote.contact.${id}`;
export const saveContact = (id: string, c: { name: string; mobile: string; email: string }) => safe(() => sessionStorage.setItem(contactKey(id), JSON.stringify(c)), undefined);
export const loadContact = (id: string): { name: string; mobile: string; email: string } | null => safe(() => { const r = sessionStorage.getItem(contactKey(id)); return r ? (JSON.parse(r) as { name: string; mobile: string; email: string }) : null; }, null);
