export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

/** ABCDE1234F -> ABCxxxx34F. Display-safe; never log or store the unmasked value outside an encrypted payload. */
export function maskPan(pan: string): string {
  const p = pan.toUpperCase();
  return p.length === 10 ? `${p.slice(0, 3)}xxxx${p.slice(7)}` : 'xxxxxxxxxx';
}

/** "Asha Kumar" -> "A*** K****". */
export function maskName(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w[0]}${'*'.repeat(Math.min(6, Math.max(0, w.length - 1)))}`)
    .join(' ');
}

/** 1234567890 -> xxxx7890 */
export function maskAccount(acct: string): string {
  return `xxxx${acct.slice(-4)}`;
}
