import { API_BASE, http, installAuthBridge } from '@/lib/api/client';
import axios from 'axios';

export type PrincipalType = 'STAFF' | 'CUSTOMER' | 'AFFILIATE' | 'INFLUENCER' | 'PARTNER';
export interface Principal { id: string; type: PrincipalType; mfaAt: number | null }

interface Claims { sub: string; typ: PrincipalType; mfa: number | null; exp: number }
let accessToken: string | null = null;
let principal: Principal | null = null;
const listeners = new Set<() => void>();
let stepUpHandler: (() => Promise<string | null>) | null = null;
let lostHandler: (() => void) | null = null;

/**
 * Non-sensitive hint ("a session may exist") so anonymous visitors never call /auth/refresh: that route shares the strict
 * per-IP auth throttle (10/min) and would otherwise be hit on every page load of every visitor behind a shared IP.
 * Holds no token and no identity; the httpOnly cookie remains the only credential.
 */
const HINT = 'fp_session_hint';
const hint = {
  get: () => { try { return localStorage.getItem(HINT) === '1'; } catch { return false; } },
  set: (on: boolean) => { try { if (on) localStorage.setItem(HINT, '1'); else localStorage.removeItem(HINT); } catch { /* storage unavailable */ } },
};
export const getToken = () => accessToken;
export const getPrincipal = () => principal;
export const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function decode(token: string): Claims | null {
  try {
    const b = token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(b)))) as Claims;
  } catch { return null; }
}
let timer: ReturnType<typeof setTimeout> | undefined;
export function setToken(t: string | null) {
  accessToken = t;
  if (t) hint.set(true);
  clearTimeout(timer);
  const c = t ? decode(t) : null;
  principal = c ? { id: c.sub, type: c.typ, mfaAt: c.mfa ?? null } : null;
  if (c) timer = setTimeout(() => { void refresh(); }, Math.max(15_000, c.exp * 1000 - Date.now() - 60_000));
  listeners.forEach((l) => l());
}

/** Response shapes differ per flow: /auth/refresh is RAW, portal & customer logins are wrapped in {data}. */
export function adoptTokenResponse(body: { accessToken?: string; data?: { accessToken?: string } }) {
  const t = body.accessToken ?? body.data?.accessToken ?? null;
  setToken(t);
  return t;
}

let inflight: Promise<string | null> | null = null;
/** Single-flight per tab + cross-tab lock: concurrent refreshes with one cookie revoke the whole session family. */
export function refresh(opts: { boot?: boolean } = {}): Promise<string | null> {
  if (inflight) return inflight;
  if (opts.boot && !hint.get()) return Promise.resolve(null);
  const run = async (): Promise<string | null> => {
    try {
      // bare axios: must not recurse through our interceptors
      const r = await axios.post<{ accessToken: string }>(`${API_BASE}/auth/refresh`, undefined, { withCredentials: true, timeout: 15_000 });
      setToken(r.data.accessToken);
      return r.data.accessToken;
    } catch (e) {
      if (axios.isAxiosError(e) && e.response?.status === 401) { hint.set(false); setToken(null); }
      return null;
    }
  };
  const locked = typeof navigator !== 'undefined' && 'locks' in navigator
    ? navigator.locks.request('fincaploan-refresh', async () => {
        // another tab may have rotated while we waited — our cookie is current, so just run.
        return run();
      })
    : run();
  inflight = (locked as Promise<string | null>).finally(() => { inflight = null; });
  return inflight;
}

export async function logout() {
  try { await http.post('/auth/logout', undefined, { skipAuthRefresh: true } as never); } catch { /* session may already be gone */ }
  hint.set(false);
  setToken(null);
}

export const onSessionLost = (fn: () => void) => { lostHandler = fn; };
export const setStepUpHandler = (fn: () => Promise<string | null>) => { stepUpHandler = fn; };

installAuthBridge({
  getToken,
  refresh,
  onSessionLost: () => { hint.set(false); setToken(null); lostHandler?.(); },
  stepUp: async () => (stepUpHandler ? stepUpHandler() : null),
});

export async function submitStepUp(code: string): Promise<string> {
  const r = await http.post<{ accessToken: string }>('/auth/step-up', { code }, { skipAuthRefresh: true, _stepped: true } as never);
  setToken(r.data.accessToken);
  return r.data.accessToken;
}
