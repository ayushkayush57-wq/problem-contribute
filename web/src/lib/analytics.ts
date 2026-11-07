/**
 * Privacy-safe product analytics client (E16).
 *
 * - Does nothing unless the visitor pressed "Accept" in the cookie banner (and never when the browser sends Do-Not-Track).
 * - No PII: a flat map of short scalars; the server also scrubs. Names come from the PRD taxonomy.
 * - Batches in memory and ships with sendBeacon on page hide; no third-party scripts, no cookies set here.
 */
import { useEffect, useState } from 'react';
import { API_BASE, get } from '@/lib/api/client';
import { getCookieChoice } from '@/features/public/attribution';

export const EVENT_NAMES = [
  'visit', 'search', 'category_view', 'product_view', 'compare_add', 'calculator_use', 'eligibility_start', 'otp_sent',
  'otp_verified', 'consent_given', 'eligibility_complete', 'offer_view', 'offer_select', 'application_start', 'kyc_complete',
  'doc_upload', 'application_submit', 'partner_status', 'disbursal', 'policy_issued', 'renewal_due', 'support_contact',
  'complaint', 'experiment_exposure',
] as const;
export type EventName = (typeof EVENT_NAMES)[number];
export type Props = Record<string, string | number | boolean>;
interface QueuedEvent { name: EventName; props: Props }

const AID_KEY = 'fp_aid';
const FLUSH_AT = 10;
const FLUSH_MS = 4000;
const MAX_QUEUE = 100;
/** Areas that handle personal or account data are never instrumented. */
const SKIP_PATH = /^\/(admin|partner|portal|account|login|reset-password)(\/|$)/;

let queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

export const hasConsent = (): boolean => {
  if (typeof navigator !== 'undefined' && (navigator.doNotTrack === '1' || (window as unknown as { doNotTrack?: string }).doNotTrack === '1')) return false;
  return getCookieChoice() === 'accepted';
};

/** Random per-browser id, created lazily and only once the visitor has consented. */
export function anonId(): string | null {
  if (!hasConsent()) return null;
  try {
    let v = localStorage.getItem(AID_KEY);
    if (!v || !/^[A-Za-z0-9_-]{16,64}$/.test(v)) {
      const b = new Uint8Array(18);
      crypto.getRandomValues(b);
      v = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      localStorage.setItem(AID_KEY, v);
    }
    return v;
  } catch { return null; }
}

/** Clears the id (call when the visitor rejects tracking later). */
export function forgetAnonId(): void { try { localStorage.removeItem(AID_KEY); } catch { /* storage unavailable */ } queue = []; }

function send(batch: QueuedEvent[], useBeacon: boolean): void {
  const id = anonId();
  if (!id || batch.length === 0) return;
  const body = JSON.stringify({ anonId: id, consent: 'ANALYTICS', events: batch });
  const url = `${API_BASE}/events`;
  try {
    if (useBeacon && typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return;
    void fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true, credentials: 'omit' }).catch(() => undefined);
  } catch { /* analytics must never break the app */ }
}

export function flush(useBeacon = false): void {
  clearTimeout(timer);
  timer = undefined;
  const batch = queue.splice(0, 25);
  send(batch, useBeacon);
  if (queue.length) timer = setTimeout(() => flush(), FLUSH_MS);
}

/** Typed, fire-and-forget. Safe to call anywhere: it is a no-op without consent. */
export function track(name: EventName, props: Props = {}): void {
  if (!hasConsent()) return;
  if (queue.length >= MAX_QUEUE) queue.shift();
  queue.push({ name, props });
  if (queue.length >= FLUSH_AT) flush();
  else timer ??= setTimeout(() => flush(), FLUSH_MS);
}

const SOURCE_RE = /^[A-Za-z0-9_.-]{1,40}$/;
/** Router-level page view: path only (never the query string, which can carry tokens). */
export function trackPageView(pathname: string, search = ''): void {
  if (SKIP_PATH.test(pathname)) return;
  const src = new URLSearchParams(search).get('utm_source');
  track('visit', { path: pathname.slice(0, 60), ...(src && SOURCE_RE.test(src) ? { source: src } : {}) });
}

interface RouterLike { state: { location: { pathname: string; search: string } }; subscribe: (fn: (s: { location: { pathname: string; search: string } }) => void) => () => void }
export function initAnalytics(router: RouterLike): void {
  let last = '';
  const onNav = (loc: { pathname: string; search: string }) => { if (loc.pathname !== last) { last = loc.pathname; trackPageView(loc.pathname, loc.search); } };
  onNav(router.state.location);
  router.subscribe((s) => onNav(s.location));
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(true); });
    window.addEventListener('pagehide', () => flush(true));
  }
}

// ───────────── experiments ─────────────
const exposed = new Set<string>();
interface Assignment { key: string; variant: string; running: boolean }

/**
 * Stable assignment from the server (hash of the anonymous id). Without consent there is no id, so the visitor always sees
 * `fallback` (the control) and nothing is stored. Exposure is tracked once per page load, only for running experiments.
 */
export function useExperiment(key: string, fallback = 'control'): { variant: string; ready: boolean } {
  const id = anonId();
  const [assigned, setAssigned] = useState<{ key: string; variant: string } | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    get<Assignment>(`/experiments/${encodeURIComponent(key)}/assignment`, { anonId: id, consent: 'ANALYTICS' })
      .then((a) => {
        if (!live) return;
        setAssigned({ key, variant: a.running ? a.variant : fallback });
        if (a.running && !exposed.has(key)) { exposed.add(key); track('experiment_exposure', { experiment: key, variant: a.variant }); }
      })
      .catch(() => { if (live) setAssigned({ key, variant: fallback }); });
    return () => { live = false; };
  }, [key, fallback, id]);
  // No consent => no id => always the control, immediately; otherwise ready once the server answered for this key.
  if (!id) return { variant: fallback, ready: true };
  return assigned?.key === key ? { variant: assigned.variant, ready: true } : { variant: fallback, ready: false };
}

/** Test helper. */
export const __resetForTests = () => { queue = []; exposed.clear(); clearTimeout(timer); timer = undefined; };
export const __queued = () => queue.length;
