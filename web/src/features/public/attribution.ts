/**
 * Landing attribution: fin_ref (affiliate click id), product, utm_*.
 * fin_ref is stored first-party in sessionStorage and for 30 days in localStorage.
 * Cookie `fin_cc=1` is only ever set after the visitor accepts the cookie banner.
 */
export const CLICK_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const SS_CLICK = 'fin_ref';
const LS_CLICK = 'fin_ref_v1';
const SS_ATTR = 'fin_attr_v1';
const LS_CONSENT = 'fin_cookie_choice';
export const CLICK_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface Attribution { clickId?: string; product?: string; utm?: Record<string, string> }
export type CookieChoice = 'accepted' | 'rejected';

function safe<T>(fn: () => T, fallback: T): T { try { return fn(); } catch { return fallback; } }

export function captureAttribution(search: string = typeof window === 'undefined' ? '' : window.location.search, now: number = Date.now()): Attribution {
  const sp = new URLSearchParams(search);
  const out: Attribution = {};
  const ref = sp.get('fin_ref');
  if (ref && CLICK_ID_RE.test(ref)) {
    out.clickId = ref;
    safe(() => sessionStorage.setItem(SS_CLICK, ref), undefined);
    safe(() => localStorage.setItem(LS_CLICK, JSON.stringify({ v: ref, exp: now + CLICK_TTL_MS })), undefined);
  }
  const product = sp.get('product');
  if (product && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(product)) out.product = product;
  const utm: Record<string, string> = {};
  sp.forEach((v, k) => { if (/^utm_[a-z_]{1,30}$/.test(k) && v) utm[k] = v.slice(0, 120); });
  if (Object.keys(utm).length) out.utm = utm;
  if (out.product || out.utm) {
    const prev = getAttribution();
    safe(() => sessionStorage.setItem(SS_ATTR, JSON.stringify({ ...prev, product: out.product ?? prev.product, utm: out.utm ?? prev.utm })), undefined);
  }
  return out;
}

export function getAttribution(): Attribution {
  const raw = safe(() => sessionStorage.getItem(SS_ATTR), null);
  let a: Attribution = {};
  if (raw) { try { a = JSON.parse(raw) as Attribution; } catch { a = {}; } }
  const c = getClickId();
  return c ? { ...a, clickId: c } : a;
}

/** Click id to send as `clickId` in POST /leads, or undefined. */
export function getClickId(now: number = Date.now()): string | undefined {
  const s = safe(() => sessionStorage.getItem(SS_CLICK), null);
  if (s && CLICK_ID_RE.test(s)) return s;
  const raw = safe(() => localStorage.getItem(LS_CLICK), null);
  if (!raw) return undefined;
  try {
    const p = JSON.parse(raw) as { v?: unknown; exp?: unknown };
    if (typeof p.v === 'string' && typeof p.exp === 'number' && p.exp > now && CLICK_ID_RE.test(p.v)) return p.v;
    safe(() => localStorage.removeItem(LS_CLICK), undefined);
  } catch { safe(() => localStorage.removeItem(LS_CLICK), undefined); }
  return undefined;
}

export function getCookieChoice(): CookieChoice | null {
  const v = safe(() => localStorage.getItem(LS_CONSENT), null);
  return v === 'accepted' || v === 'rejected' ? v : null;
}
export function setCookieChoice(choice: CookieChoice): void {
  safe(() => localStorage.setItem(LS_CONSENT, choice), undefined);
  if (typeof document === 'undefined') return;
  if (choice === 'accepted') {
    const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `fin_cc=1; Path=/; Max-Age=${365 * 24 * 3600}; SameSite=Lax${secure}`;
  } else {
    document.cookie = 'fin_cc=; Path=/; Max-Age=0; SameSite=Lax';
  }
}
