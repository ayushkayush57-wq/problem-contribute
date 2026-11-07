import { BadRequestException } from '@nestjs/common';

/** Deliberately small, conservative list; moderation (human) is the real control, this only stops the obvious. */
const BLOCKED = [
  'fuck',
  'shit',
  'bitch',
  'bastard',
  'asshole',
  'madarchod',
  'bhenchod',
  'behenchod',
  'chutiya',
  'gandu',
  'harami',
  'randi',
];

const URL_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|in|co|net|org|io|xyz|info|biz|me|ly|app)\b)/i;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const PHONE_RE = /(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/;

export type ScreenReason = 'LINK' | 'CONTACT_DETAILS' | 'PROFANITY' | 'GIBBERISH';

export function screenText(text: string): ScreenReason | null {
  const t = text.normalize('NFKC');
  if (URL_RE.test(t)) return 'LINK';
  if (EMAIL_RE.test(t) || PHONE_RE.test(t.replace(/\s{2,}/g, ' '))) return 'CONTACT_DETAILS';
  const squashed = t.toLowerCase().replace(/[^a-z]/g, '');
  if (BLOCKED.some((w) => squashed.includes(w))) return 'PROFANITY';
  if (/(.)\1{9,}/.test(t) || (t.length > 30 && new Set(t.toLowerCase()).size < 6))
    return 'GIBBERISH';
  return null;
}

const MESSAGE: Record<ScreenReason, string> = {
  LINK: 'Links are not allowed in reviews and questions.',
  CONTACT_DETAILS: 'Please do not include phone numbers or email addresses.',
  PROFANITY: 'Please keep the language respectful.',
  GIBBERISH: 'Please write a meaningful message.',
};

export function assertCleanText(...texts: (string | null | undefined)[]): void {
  for (const t of texts) {
    if (!t) continue;
    const r = screenText(t);
    if (r) throw new BadRequestException(MESSAGE[r]);
  }
}
