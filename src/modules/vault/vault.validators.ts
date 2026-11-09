/** Pure validators for the document vault (no Nest, no DB), unit tested. */

export const VAULT_KINDS = [
  'PAN',
  'AADHAAR_MASKED',
  'SALARY_SLIP',
  'BANK_STATEMENT',
  'ITR',
  'FORM16',
  'ADDRESS_PROOF',
  'PHOTO',
  'POLICY',
  'OTHER',
] as const;
export type VaultKind = (typeof VAULT_KINDS)[number];

export const VAULT_MAX_BYTES = 5 * 1024 * 1024;
export const VAULT_MAX_LIVE_DOCS = 50;
/** A document expiring within this window is flagged "expires soon". */
export const EXPIRING_SOON_DAYS = 30;

const MAGIC: [string, Buffer][] = [
  ['application/pdf', Buffer.from('%PDF')],
  ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff])],
  ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
];
const EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

/** Content sniffing: the client-declared type and the file extension are never trusted. */
export function detectMime(buf: Buffer): string | null {
  return MAGIC.find(([, sig]) => buf.subarray(0, sig.length).equals(sig))?.[0] ?? null;
}
export const extensionFor = (mime: string): string => EXT[mime] ?? 'bin';

export type FileCheck = { ok: true; mime: string } | { ok: false; message: string };

/** Size + magic-byte check. PHOTO must be an image. */
export function checkFile(kind: VaultKind, buf: Buffer): FileCheck {
  if (buf.length === 0 || buf.length > VAULT_MAX_BYTES)
    return { ok: false, message: 'File must be between 1 byte and 5 MB' };
  const mime = detectMime(buf);
  if (!mime) return { ok: false, message: 'Only PDF, JPEG and PNG files are accepted' };
  if (kind === 'PHOTO' && mime === 'application/pdf')
    return { ok: false, message: 'A photo must be a JPEG or PNG image' };
  return { ok: true, mime };
}

// Verhoeff checksum: a real Aadhaar number passes it, a random 12-digit number usually does not.
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
export function verhoeffValid(num: string): boolean {
  let c = 0;
  const digits = num.split('').reverse();
  for (let i = 0; i < digits.length; i++) {
    c = D[c]![P[i % 8]![Number(digits[i])]!]!;
  }
  return c === 0;
}

/** True when the text contains something that looks like a full 12-digit Aadhaar number (first digit 2-9, Verhoeff valid). */
export function containsFullAadhaar(text: string): boolean {
  const re = /(?<!\d)([2-9]\d{3})[\s-]?(\d{4})[\s-]?(\d{4})(?!\d)/g;
  for (const m of text.matchAll(re)) {
    if (verhoeffValid(`${m[1]}${m[2]}${m[3]}`)) return true;
  }
  return false;
}

/**
 * Best-effort screening for a full Aadhaar number: the label, the filename and (for PDFs) the raw text layer. Scanned
 * images cannot be read here, which is why an AADHAAR_MASKED upload also needs the customer's explicit attestation.
 */
export function screenForAadhaar(parts: {
  label?: string;
  filename?: string;
  data?: Buffer;
}): boolean {
  if (parts.label && containsFullAadhaar(parts.label)) return true;
  if (parts.filename && containsFullAadhaar(parts.filename)) return true;
  if (parts.data && parts.data.subarray(0, 4).toString('latin1') === '%PDF')
    return containsFullAadhaar(parts.data.toString('latin1'));
  return false;
}

export function warningsFor(kind: VaultKind): string[] {
  const w: string[] = [];
  if (kind === 'AADHAAR_MASKED')
    w.push(
      'Upload only a masked Aadhaar (first 8 digits hidden, only the last 4 visible). We never store a full Aadhaar number.',
    );
  if (kind === 'ADDRESS_PROOF')
    w.push(
      'If your address proof is an Aadhaar card, hide the first 8 digits of the number before uploading.',
    );
  if (kind === 'OTHER' || kind === 'PHOTO')
    w.push('Do not upload documents showing a full Aadhaar number.');
  return w;
}

/** Safe display label (control chars removed, length capped). */
export function cleanLabel(s: string | undefined): string | undefined {
  const v = s
    ?.split('')
    .filter((ch) => ch.charCodeAt(0) > 31 && ch.charCodeAt(0) !== 127 && ch !== '<' && ch !== '>')
    .join('')
    .trim()
    .slice(0, 80);
  return v ? v : undefined;
}

/** Safe stored filename (never used to build a path). */
export function cleanFilename(name: string): string {
  return name.replace(/[^\w.\- ]/g, '_').slice(0, 120) || 'document';
}

export function expiryState(
  expiresAt: Date | null,
  now: Date,
): 'NONE' | 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' {
  if (!expiresAt) return 'NONE';
  if (expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  if (expiresAt.getTime() - now.getTime() <= EXPIRING_SOON_DAYS * 86_400_000)
    return 'EXPIRING_SOON';
  return 'VALID';
}

/** Customer-confirmed extraction fields -> eligibility form patch (opt-in prefill; nothing is persisted). */
export function prefillPatch(
  kind: string,
  fields: Record<string, string>,
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  const money = (v: string | undefined): number | undefined => {
    if (!v || !/^\d{1,15}$/.test(v)) return undefined;
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : undefined;
  };
  if (kind === 'SALARY_SLIP') {
    if (fields.employerName) out.employerName = fields.employerName;
    const net = money(fields.netMonthlyMinor);
    if (net !== undefined) out.netMonthlyIncomeMinor = net;
  }
  if (kind === 'PAN' && fields.fullName) out.name = fields.fullName;
  if (kind === 'AADHAAR_MASKED') {
    if (fields.pincode) out.pincode = fields.pincode;
  }
  if (kind === 'ADDRESS_PROOF') {
    if (fields.pincode) out.pincode = fields.pincode;
    if (fields.city) out.city = fields.city;
  }
  return out;
}
