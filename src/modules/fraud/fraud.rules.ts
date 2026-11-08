/**
 * Pure fraud/duplicate heuristics (no I/O). These produce review signals, never decisions: nothing here rejects a
 * customer or lead. Scores are 0..100 and mean "how much a human should look", not a probability of fraud.
 */

/** Small, deliberately conservative list of throw-away mailbox domains. Extend through code review, not at runtime. */
export const DISPOSABLE_DOMAINS: ReadonlySet<string> = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.net',
  '10minutemail.com',
  '10minutemail.net',
  'tempmail.com',
  'temp-mail.org',
  'throwawaymail.com',
  'yopmail.com',
  'trashmail.com',
  'getnada.com',
  'sharklasers.com',
  'maildrop.cc',
  'dispostable.com',
  'fakeinbox.com',
  'mintemail.com',
  'mohmal.com',
  'emailondeck.com',
]);

export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  return at > 0
    ? email
        .slice(at + 1)
        .trim()
        .toLowerCase()
    : null;
}

export function isDisposableEmail(email: string): boolean {
  const d = emailDomain(email);
  return !!d && DISPOSABLE_DOMAINS.has(d);
}

/** Lower-cased e-mail with plus-addressing and (for gmail) dots removed, so trivial variants collide. */
export function canonicalEmail(email: string): string {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  let local = e.slice(0, at);
  const domain = e.slice(at + 1);
  local = local.split('+')[0]!;
  if (domain === 'gmail.com' || domain === 'googlemail.com') local = local.replace(/\./g, '');
  return `${local}@${domain === 'googlemail.com' ? 'gmail.com' : domain}`;
}

/** IPv4 /24 or IPv6 /48 prefix. Coarse on purpose: a neighbourhood, not a person. */
export function coarseIp(ip: string | undefined): string | null {
  if (!ip) return null;
  const v4 = ip.replace(/^::ffff:/i, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) return v4.split('.').slice(0, 3).join('.') + '.0/24';
  if (ip.includes(':')) {
    const parts = ip.toLowerCase().split(':');
    return parts.slice(0, 3).join(':') + '::/48';
  }
  return null;
}

/** Browser family without version numbers: digits collapsed so an auto-update does not change the fingerprint. */
export function coarseUserAgent(ua: string | undefined): string | null {
  if (!ua) return null;
  return ua.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 120) || null;
}

const tokens = (n: string) =>
  n
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

/** True only when both names have tokens and share none (initials-only or partial overlaps are not a conflict). */
export function namesConflict(a: string, b: string): boolean {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length) return false;
  return !ta.some((t) => tb.some((u) => u === t || u.startsWith(t) || t.startsWith(u)));
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** Same phone seen on `n` other recent leads. */
export const scoreDuplicatePhone = (n: number): number => (n <= 0 ? 0 : clamp(25 + 15 * n));
/** Same e-mail used with `n` other phone numbers. */
export const scoreDuplicateEmail = (n: number): number => (n <= 0 ? 0 : clamp(40 + 15 * (n - 1)));
/** Same coarse device on `n` other leads with different phones (3+ people on one device is the signal). */
export const scoreDuplicateDevice = (n: number): number => (n < 2 ? 0 : clamp(45 + 10 * (n - 2)));
/** `n` leads (including this one) from one coarse IP in the last hour against a threshold. */
export const scoreIpVelocity = (n: number, threshold: number): number =>
  n <= threshold ? 0 : clamp(40 + 8 * (n - threshold));
/** Same phone submitted `n` times (including this one) in 24 hours. */
export const scorePhoneVelocity = (n: number): number => (n < 3 ? 0 : clamp(45 + 10 * (n - 3)));
export const SCORE_DISPOSABLE_EMAIL = 50;
export const SCORE_NAME_MISMATCH = 30;
/** Same PAN fingerprint with a different phone number. */
export const SCORE_PAN_REUSE = 60;

export function riskLevel(score: number): 'LOW' | 'MEDIUM' | 'HIGH' {
  return score >= 70 ? 'HIGH' : score >= 40 ? 'MEDIUM' : 'LOW';
}
