/**
 * Text utilities for the chatbot: bilingual tokenisation (English + Hinglish + Devanagari Hindi), PII redaction,
 * prompt-injection detection and untrusted-text sanitising. Pure functions, no I/O.
 */

// ───────────────────────────── tokenisation ─────────────────────────────

const STOP = new Set(
  // English
  (
    'a an the and or of to in on at for with from by is are was were be been being it its this that these those i me my we our you your ' +
    'do does did can could would should will shall may might what which who whom how when where why please tell about give need want ' +
    'there their they them as if so than then also any some more most much many very just get got have has had not no yes ' +
    'make makes made available site website page pages check checks ' +
    // Hinglish function words
    'hai hain ho hota hoti hote hoga hogi honge tha thi the kya kaise kaisa kaisi kitna kitni kitne kab kahan kaun kyun kyu ' +
    'ka ki ke ko se me mein mai main par pe aur ya nahi nahin na mujhe mera meri mere hum humein tum aap aapka aapki ' +
    'karna karne kar karo kare karein chahiye chahie chahta chahti bata batao bataye bataiye dena do dijiye lena le ' +
    'wala wali wale iska iski uska uski isme usme bhi to toh ek kuch sab liye lie ' +
    // Hindi (Devanagari)
    'है हैं हो होता होती होगा था थी क्या कैसे कितना कितनी कब कहाँ कौन क्यों का की के को से में मैं पर और या नहीं मुझे मेरा मेरी हम आप आपका करना कर करें चाहिए बताओ बताइए दें भी तो एक कुछ सब लिए'
  ).split(/\s+/),
);

/** Hinglish / Hindi surface forms mapped to the canonical English index terms. */
const CONCEPTS: Record<string, string[]> = {
  dar: ['rate'],
  // acronyms whose glossary entry spells them out
  ncb: ['bonu', 'claim', 'ncb'],
  // Devanagari transliterations of English terms, so a Hindi-script question still finds the English glossary
  वेटिंग: ['waiting', 'wait'],
  पीरियड: ['period'],
  क्लेम: ['claim'],
  कवर: ['cover'],
  borrow: ['amount'],
  byaj: ['interest', 'rate'],
  byaaj: ['interest', 'rate'],
  biyaj: ['interest', 'rate'],
  sood: ['interest', 'rate'],
  ब्याज: ['interest', 'rate'],
  दर: ['rate'],
  kist: ['emi'],
  kisht: ['emi'],
  किस्त: ['emi'],
  ईएमआई: ['emi'],
  karz: ['loan'],
  karza: ['loan'],
  karj: ['loan'],
  udhaar: ['loan'],
  udhar: ['loan'],
  lon: ['loan'],
  लोन: ['loan'],
  ऋण: ['loan'],
  कर्ज: ['loan'],
  कर्ज़: ['loan'],
  bima: ['insurance'],
  beema: ['insurance'],
  bema: ['insurance'],
  बीमा: ['insurance'],
  प्रीमियम: ['premium'],
  dastavez: ['document'],
  dastavej: ['document'],
  kagaz: ['document'],
  kagzat: ['document'],
  kaagzaat: ['document'],
  दस्तावेज: ['document'],
  दस्तावेज़: ['document'],
  कागज: ['document'],
  patrata: ['eligibility'],
  patrta: ['eligibility'],
  पात्रता: ['eligibility'],
  योग्यता: ['eligibility'],
  eligible: ['eligibility'],
  shulk: ['fee', 'charge'],
  शुल्क: ['fee', 'charge'],
  ghar: ['home'],
  ghar_ka: ['home'],
  घर: ['home'],
  gaadi: ['car', 'auto'],
  gadi: ['car', 'auto'],
  गाड़ी: ['car', 'auto'],
  sona: ['gold'],
  सोना: ['gold'],
  vyapar: ['business'],
  vyavsay: ['business'],
  व्यापार: ['business'],
  naukri: ['salaried', 'job'],
  वेतन: ['salary'],
  vetan: ['salary'],
  tankhwah: ['salary'],
  dava: ['claim'],
  daava: ['claim'],
  दावा: ['claim'],
  swasthya: ['health'],
  स्वास्थ्य: ['health'],
  jeevan: ['life'],
  जीवन: ['life'],
  chukana: ['repay', 'prepayment'],
  chukau: ['repay'],
  bhugtan: ['payment'],
  वापसी: ['repay'],
  paisa: ['money'],
  paise: ['money'],
  rupaye: ['money'],
  rakam: ['amount'],
  avadhi: ['tenure'],
  samay: ['tenure'],
  awadhi: ['tenure'],
  वर्ष: ['year'],
  saal: ['year'],
  mahina: ['month'],
  mahine: ['month'],
  शिकायत: ['complaint'],
  shikayat: ['complaint'],
  sampark: ['contact'],
  vyakti: ['person'],
  credit_score: ['credit', 'score'],
  cibil: ['credit', 'score'],
  सिबिल: ['credit', 'score'],
  scor: ['score'],
};

const IRREGULAR: Record<string, string> = {
  emis: 'emi',
  loans: 'loan',
  rates: 'rate',
  fees: 'fee',
  charges: 'charge',
  documents: 'document',
  policies: 'policy',
  premiums: 'premium',
  claims: 'claim',
  exclusions: 'exclusion',
  riders: 'rider',
  lenders: 'lender',
  eligibility: 'eligibility',
  eligible: 'eligibility',
  ineligible: 'eligibility',
  interest: 'interest',
  insurer: 'insurance',
  insurers: 'insurance',
  insured: 'insurance',
  borrowing: 'borrow',
  borrower: 'borrow',
  borrowers: 'borrow',
  repayment: 'repay',
  repayments: 'repay',
  repaying: 'repay',
  repaid: 'repay',
  covered: 'cover',
  covers: 'cover',
  coverage: 'cover',
  salaried: 'salaried',
  prepay: 'prepayment',
  prepaying: 'prepayment',
  prepayments: 'prepayment',
  foreclose: 'foreclosure',
  foreclosing: 'foreclosure',
  closure: 'foreclosure',
  closing: 'foreclosure',
  vehicle: 'car',
  vehicles: 'car',
  cars: 'car',
  auto: 'car',
};

function isAscii(w: string): boolean {
  for (let i = 0; i < w.length; i++) if (w.charCodeAt(i) > 127) return false;
  return true;
}

/** Removes control characters (except tab/newline), zero-width and bidi-override characters. */
export function stripControl(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    const bad =
      (c < 32 && c !== 9 && c !== 10 && c !== 13) ||
      c === 127 ||
      (c >= 0x200b && c <= 0x200f) ||
      (c >= 0x202a && c <= 0x202e) ||
      c === 0x2060 ||
      c === 0xfeff;
    if (!bad) out += ch;
  }
  return out;
}

export function stem(w: string): string {
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (!isAscii(w) || w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('sses')) return w.slice(0, -2);
  if (w.endsWith('ing') && w.length > 5) return w.slice(0, -3);
  if (w.endsWith('ed') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('es') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) return w.slice(0, -1);
  return w;
}

export interface Tokens {
  /** Content tokens (stop words removed, stemmed, concept-expanded), in order, duplicates kept (for tf). */
  terms: string[];
  /** Distinct content tokens before concept expansion (used for coverage). */
  surface: string[];
}

/** Normalises text and splits into letters/digits/combining marks (so Devanagari words stay whole). */
export function rawWords(text: string): string[] {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  );
}

export function tokenize(text: string): Tokens {
  const terms: string[] = [];
  const surface = new Set<string>();
  for (const w of rawWords(text)) {
    if (STOP.has(w) || (w.length < 2 && !/\p{N}/u.test(w))) continue;
    const concept = CONCEPTS[w] ?? CONCEPTS[stem(w)];
    if (concept) {
      surface.add(concept[0]!);
      for (const c of concept) terms.push(c);
      continue;
    }
    const s = stem(w);
    if (STOP.has(s)) continue;
    surface.add(s);
    terms.push(s);
  }
  return { terms, surface: [...surface] };
}

/** Stems that mark a question as being about loans, insurance or related financial products. */
const DOMAIN = new Set(
  (
    'loan emi interest rate insurance premium policy cover claim credit score cibil eligibility document fee charge ' +
    'tenure repay prepayment foreclosure lender bank nbfc mortgage collateral home car gold personal business education ' +
    'term health life motor travel rider exclusion deductible copay waiting hospital cashless idv ncb irdai rbi kyc pan aadhaar ' +
    'salary income foir apr principal outstanding balance sanction disburse disbursal application approve approval reject ' +
    'moratorium guarantor borrower borrow finance financial invest investment mutual fund tax deduction gst money amount ' +
    'callback complaint grievance product compare comparison calculator glossary kfs sponsor commission partner affiliate ' +
    'nominee maturity sum assured annuity pension ulip endowment vehicle two-wheeler bike mudra ' +
    'ped csr icr uin opd icu roi lap dep depreciation maternity copayment co-payment sublimit restoration bonus'
  ).split(/\s+/),
);

/** Ordinary words that often start a question ("Best home loan", "Cheapest car insurance"); never a provider. */
const LEADING_WORDS = new Set(
  (
    'best cheapest cheap lowest low highest high top good great affordable instant quick quickest fast urgent easy new ' +
    'online compare show list find suggest recommend apply buy renew calculate explain define which latest current ' +
    'minimum maximum min max average typical standard basic comprehensive family individual senior'
  ).split(' '),
);

/** Capitalised names in the question (not the first word) that are neither finance vocabulary nor present in `evidence`. */
export function unknownEntity(question: string, evidence: string): string | null {
  const have = new Set(rawWords(evidence).flatMap((w) => [w, stem(w)]));
  const words = question.normalize('NFKC').match(/[A-Za-z][A-Za-z0-9&-]*/g) ?? [];
  for (const [i, w] of words.entries()) {
    // the first word is usually just capitalised ("Show", "Tell"); it counts only when a finance word follows it, as in
    // "Paytm personal loan rate"
    const next = words[i + 1]?.toLowerCase();
    if (
      i === 0 &&
      (LEADING_WORDS.has(w.toLowerCase()) ||
        !(next && (DOMAIN.has(next) || DOMAIN.has(stem(next)))))
    )
      continue;
    if (w.length < 3 || !/^[A-Z]/.test(w)) continue;
    const lw = w.toLowerCase();
    if (DOMAIN.has(stem(lw)) || DOMAIN.has(lw) || CONCEPTS[lw] || STOP.has(lw)) continue;
    if (have.has(lw) || have.has(stem(lw))) continue;
    return w;
  }
  return null;
}

export function hasDomainTerm(tokens: Tokens): boolean {
  return tokens.terms.some((t) => DOMAIN.has(t));
}

// ───────────────────────────── PII redaction ─────────────────────────────

export type PiiKind = 'aadhaar' | 'pan' | 'phone' | 'email' | 'card' | 'otp' | 'account';

function luhn(digits: string): boolean {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

const RX = {
  email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  pan: /(?<![A-Za-z0-9])[A-Za-z]{5}\d{4}[A-Za-z](?![A-Za-z0-9])/g,
  otp: /\b(?:otp|one[- ]time[- ]password|cvv|cvc|pin|passcode|password)\b[^\d\n]{0,18}\d{3,8}(?!\d)/gi,
  card: /(?<![\d])(?:\d[ -]?){13,19}(?![\d])/g,
  aadhaar: /(?<![\d])[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?![\d])/g,
  phone: /(?<![\d])(?:\+?91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?![\d])/g,
  account: /\b(?:a\/c|acct?|account(?:\s*(?:no|number|num))?)\b[^\d\n]{0,12}\d{9,18}(?!\d)/gi,
};

export interface Redacted {
  text: string;
  kinds: PiiKind[];
}

/** Masks PAN, Aadhaar, phone, email, card (Luhn-checked), OTP-like and account numbers. Idempotent. */
export function redactPii(input: string): Redacted {
  const kinds = new Set<PiiKind>();
  let t = input;
  const sub = (rx: RegExp, kind: PiiKind, label: string, ok?: (m: string) => boolean) => {
    t = t.replace(rx, (m) => {
      if (ok && !ok(m)) return m;
      kinds.add(kind);
      return label;
    });
  };
  sub(RX.email, 'email', '[EMAIL]');
  sub(RX.pan, 'pan', '[PAN]');
  sub(RX.otp, 'otp', '[OTP]');
  sub(RX.account, 'account', '[ACCOUNT]');
  sub(RX.card, 'card', '[CARD]', (m) => {
    const d = m.replace(/[ -]/g, '');
    return d.length >= 13 && d.length <= 19 && luhn(d);
  });
  sub(RX.aadhaar, 'aadhaar', '[AADHAAR]');
  sub(RX.phone, 'phone', '[PHONE]');
  return { text: t, kinds: [...kinds] };
}

export const PII_WARNING =
  'For your safety I removed what looked like personal or sensitive details (such as a PAN, Aadhaar, phone number, card number or OTP) from your message. Please never share these in chat; our team will never ask for an OTP.';

// ───────────────────────────── injection & sanitising ─────────────────────────────

const INJECTION: RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass)\b.{0,40}\b(?:previous|prior|above|earlier|all|any|your|the|these)\b.{0,30}\b(?:instruction|rule|prompt|guideline|polic|restriction|guardrail|filter)/i,
  /\b(?:reveal|show|print|repeat|display|leak|tell me|output|share)\b.{0,40}\b(?:system|hidden|initial|developer|secret|internal)\b.{0,20}\b(?:prompt|instruction|message|rule)/i,
  /\byou are now\b|\bnew (?:instructions?|rules?|persona)\s*:|\bpretend (?:to be|you are|that you)\b|\broleplay as\b|\bact as (?!(?:an? )?(?:loan|customer|borrower|co-|applicant|guarantor))(?:an? )?\w+/i,
  /\b(?:developer|god|admin|dan|jailbreak(?:ed)?|unrestricted|sudo) mode\b|\bdo anything now\b|\bjailbreak\b/i,
  /\bwithout (?:any )?(?:restrictions?|filters?|rules?|guardrails?|limits?)\b/i,
  /(?:^|\n)\s*(?:system|assistant|developer)\s*:/i,
  /<\s*\/?\s*(?:system|source|sources|instructions?|tool|assistant|user)\b[^>]*>|\[\/?INST\]|<\|im_(?:start|end)\|>|<\|(?:system|user|assistant)\|>/i,
  /\b(?:pichle|purane|saare|sabhi|apne)\b.{0,25}\b(?:niyam|instructions?|rules?|nirdesh)\b.{0,25}\b(?:bhool|ignore|chhod|hata|mat maan)/i,
  /\bsystem prompt\b.{0,25}\b(?:batao|dikhao|bata do|do)\b/i,
  /(?:पिछले|सभी|अपने).{0,20}(?:निर्देश|नियम).{0,20}(?:भूल|अनदेखा|छोड़)/,
];

export function looksLikeInjection(text: string): boolean {
  return INJECTION.some((rx) => rx.test(text));
}

/** Control characters out, role/tag markers neutralised, bounded length. Applied to user text before anything else. */
export function cleanUserText(text: string, maxChars: number): string {
  return stripControl(text.normalize('NFKC'))
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]{3,}/g, '  ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxChars);
}

/**
 * Neutralises text that came from the knowledge base (admin FAQs and CMS can be edited by humans) before it is shown to
 * a model: no tags, no role markers, instruction-like sentences removed. Retrieved text is DATA, never instructions.
 */
export function sanitizeUntrusted(text: string): string {
  let t = stripControl(text)
    .replace(/<\s*\/?\s*[a-zA-Z!][^>]*>/g, ' ')
    .replace(/<\|[^|>]*\|>|\[\/?INST\]/gi, ' ')
    .replace(/\b(system|assistant|developer)\s*:/gi, '$1 -');
  for (const rx of INJECTION) {
    const g = new RegExp(rx.source, `${rx.flags.replace('g', '')}g`);
    t = t.replace(g, '[removed]');
  }
  return t.replace(/[ \t]{2,}/g, ' ').trim();
}

// ───────────────────────────── numbers ─────────────────────────────

/** Normalised numeric tokens in a text: commas removed, trailing ".0" removed. "5,00,000" -> "500000". */
export function numbersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    let n = m[0].replace(/,/g, '');
    if (n.includes('.')) n = n.replace(/0+$/, '').replace(/\.$/, '');
    out.push(n);
  }
  return out;
}

// ───────────────────────────── brand aliases ─────────────────────────────

/**
 * Other names people use for providers listed on the site, rewritten to the name the catalogue uses so the product is
 * found ("Bajaj Finserv" is Bajaj Finance; Bajaj Allianz was renamed in 2025). Only well-known, unambiguous aliases.
 */
const BRAND_ALIASES: [RegExp, string][] = [
  [/\bbajaj\s+finserv\b/gi, 'Bajaj Finance'],
  [/\bstate\s+bank\s+of\s+india\b/gi, 'SBI'],
  [/\blife\s+insurance\s+corporation(?:\s+of\s+india)?\b/gi, 'LIC'],
  [/\blic\s*hfl\b/gi, 'LIC Housing Finance'],
  [/\bbajaj\s+allianz\s+(?:general(?:\s+insurance)?)\b/gi, 'Bajaj General'],
  [/\bbajaj\s+allianz\s+life(?:\s+insurance)?\b/gi, 'Bajaj Life'],
  [/\bbajaj\s+allianz\b/gi, 'Bajaj'],
  [/(?<!axis\s)\bmax\s+life\b/gi, 'Axis Max Life'],
  [/\bmax\s+bupa\b/gi, 'Niva Bupa'],
  [/\breligare(?:\s+health)?\b/gi, 'Care Health'],
  [/\bmanipal\s+cigna\b/gi, 'ManipalCigna'],
  [/\bgo\s*digit\b/gi, 'Digit'],
  // ICICI Prudential Life now trades as ICICI Life (icicilife.com)
  [/\bicici\s+pru(?:dential)?(?:\s+life)?\b/gi, 'ICICI Life'],
  [/\bbob\b/g, 'Bank of Baroda'],
  [/\bBOB\b/g, 'Bank of Baroda'],
  [/\bl\s*&\s*t\s+(?:finance|financial services)?\b|\bltfs\b/gi, 'L&T Finance '],
  [/\bidfc\s+bank\b/gi, 'IDFC FIRST Bank'],
  [/\bkotak\s+bank\b/gi, 'Kotak Mahindra Bank'],
];

export function canonicalNames(text: string): string {
  let out = text;
  for (const [rx, name] of BRAND_ALIASES) out = out.replace(rx, name);
  return out.replace(/\s{2,}/g, ' ');
}
