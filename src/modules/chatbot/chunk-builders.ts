import { createHash } from 'node:crypto';
import { sanitizeUntrusted } from './text';

/**
 * Pure builders that turn PUBLIC records into knowledge chunks. Rules:
 *  - only public catalogue / CMS / glossary data goes in; never a customer, lead, application or any PII;
 *  - a rate, fee or premium appears only with its source and as-of date;
 *  - missing data is omitted, never written as zero or guessed.
 */
export type SourceKind = 'PRODUCT' | 'GLOSSARY' | 'CONTENT' | 'FAQ' | 'LENDER' | 'POLICY';

export interface ChunkDraft {
  sourceKind: SourceKind;
  sourceId: string;
  locale: string;
  title: string;
  url: string | null;
  text: string;
}

export const chunkHash = (d: Pick<ChunkDraft, 'title' | 'url' | 'text'>): string =>
  createHash('sha256')
    .update(`${d.title}\n${d.url ?? ''}\n${d.text}`)
    .digest('hex');

const MAX_CHUNK_CHARS = 1100;

// ───────────────────────────── formatting ─────────────────────────────

/** Integer-only paise -> "₹5,00,000" (Indian digit grouping). */
export function inr(minor: bigint | number | string): string {
  const m = BigInt(minor);
  const rupees = m / 100n;
  const paise = m % 100n;
  const s = rupees.toString();
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `₹${grouped}${paise ? `.${paise.toString().padStart(2, '0')}` : ''}`;
}

/** Whole-rupee rounding (half up) of a paise amount, for illustrative calculator output. */
export function inrRound(minor: bigint | number): string {
  const m = BigInt(minor);
  return inr(((m + 50n) / 100n) * 100n);
}

export function pct(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const frac = bps % 100;
  return `${whole}${frac ? `.${String(frac).padStart(2, '0').replace(/0$/, '')}` : ''}%`;
}

const day = (d: Date | null | undefined): string | null =>
  d ? d.toISOString().slice(0, 10) : null;

function range(a: string | null, b: string | null, unit = ''): string | null {
  if (a && b) return a === b ? `${a}${unit}` : `${a} to ${b}${unit}`;
  if (a) return `from ${a}${unit}`;
  if (b) return `up to ${b}${unit}`;
  return null;
}

const clip = (s: string, n = MAX_CHUNK_CHARS): string =>
  s.length <= n ? s : `${s.slice(0, n - 1)}…`;

// ───────────────────────────── products ─────────────────────────────

export interface ProductSource {
  slug: string;
  name: string;
  summary: string | null;
  description: string | null;
  benefits: string[];
  dataSource: string | null;
  lastVerifiedAt: Date | null;
  faqs: unknown;
  disclaimers: string[];
  documentsRequired: string[];
  category: { name: string; vertical: string };
  partner: { displayName: string };
  loan: {
    loanType: string;
    minAmountMinor: bigint | null;
    maxAmountMinor: bigint | null;
    minRateBps: number | null;
    maxRateBps: number | null;
    aprBps: number | null;
    minTenureMonths: number | null;
    maxTenureMonths: number | null;
    processingFeeBpsMin: number | null;
    processingFeeBpsMax: number | null;
    otherCharges: string | null;
    minAge: number | null;
    maxAge: number | null;
    employmentTypes: string[];
    minMonthlyIncomeMinor: bigint | null;
    supportedCities: string[];
    prepaymentTerms: string | null;
    foreclosureTerms: string | null;
    eligibilityNotes: string | null;
    minCreditScore: number | null;
    minWorkExperienceMonths: number | null;
    minBusinessVintageMonths: number | null;
    maxLtvBps: number | null;
    topUpAvailable: boolean | null;
    balanceTransferEligible: boolean | null;
  } | null;
  insurance: {
    policyType: string;
    minCoverMinor: bigint | null;
    maxCoverMinor: bigint | null;
    minEntryAge: number | null;
    maxEntryAge: number | null;
    minTermYears: number | null;
    maxTermYears: number | null;
    waitingPeriodDays: number | null;
    copayPercent: number | null;
    roomRentLimit: string | null;
    exclusions: string[];
    claimProcess: string | null;
    renewalTerms: string | null;
    claimSettlementRatioBps: number | null;
    csrYear: number | null;
    csrSource: string | null;
    premiumFromMinor: bigint | null;
    premiumSource: string | null;
    premiumAsOf: Date | null;
    premiumNote: string | null;
    freeLookDays: number | null;
    networkHospitalCount: number | null;
    restorationBenefit: boolean | null;
    lifelongRenewal: boolean | null;
  } | null;
  loanFees: {
    label: string;
    flatMinor: bigint | null;
    percentBps: number | null;
    minMinor: bigint | null;
    maxMinor: bigint | null;
    gstApplicable: boolean;
    appliesWhen: string | null;
    platformFee: boolean;
  }[];
  rateSlabs: { minScore: number | null; maxScore: number | null; rateBps: number }[];
  riders: { label: string; description: string | null; optional: boolean }[];
}

function feeText(f: ProductSource['loanFees'][number]): string {
  const parts: string[] = [];
  if (f.flatMinor !== null) parts.push(f.flatMinor === 0n ? 'Nil' : inr(f.flatMinor));
  if (f.percentBps !== null) parts.push(pct(f.percentBps));
  const b: string[] = [];
  if (f.minMinor !== null) b.push(`min ${inr(f.minMinor)}`);
  if (f.maxMinor !== null) b.push(`max ${inr(f.maxMinor)}`);
  let t = parts.join(' + ') || 'amount not supplied';
  if (b.length) t += ` (${b.join(', ')})`;
  if (f.gstApplicable && t !== 'Nil') t += ' plus GST';
  if (f.appliesWhen) t += `, ${f.appliesWhen}`;
  return `${f.label}${f.platformFee ? ' (platform fee)' : ''}: ${t}`;
}

export function productChunks(p: ProductSource): ChunkDraft[] {
  const url = `/products/${p.slug}`;
  const asOf = day(p.lastVerifiedAt);
  const sourceNote = `Source: ${p.dataSource ?? 'provider-supplied terms'}${asOf ? `; as of ${asOf}` : '; verification date not recorded'}.`;
  const out: ChunkDraft[] = [];
  const add = (part: string, title: string, lines: (string | null | undefined | false)[]) => {
    const text = lines.filter(Boolean).join(' ');
    if (!text.trim()) return;
    out.push({
      sourceKind: 'PRODUCT',
      sourceId: `product:${p.slug}#${part}`,
      locale: 'en',
      title,
      url,
      text: clip(text),
    });
  };

  add('overview', `${p.name} overview`, [
    `${p.name} is a ${p.category.name} (${p.category.vertical.toLowerCase()}) product from ${p.partner.displayName}.`,
    p.summary,
    p.benefits.length ? `Benefits: ${p.benefits.join('; ')}.` : null,
    p.description,
  ]);

  const l = p.loan;
  if (l) {
    const rate = range(
      l.minRateBps !== null ? pct(l.minRateBps) : null,
      l.maxRateBps !== null ? pct(l.maxRateBps) : null,
      ' per year',
    );
    const amount = range(
      l.minAmountMinor !== null ? inr(l.minAmountMinor) : null,
      l.maxAmountMinor !== null ? inr(l.maxAmountMinor) : null,
    );
    const tenure = range(
      l.minTenureMonths !== null ? String(l.minTenureMonths) : null,
      l.maxTenureMonths !== null ? String(l.maxTenureMonths) : null,
      ' months',
    );
    const fee = range(
      l.processingFeeBpsMin !== null ? pct(l.processingFeeBpsMin) : null,
      l.processingFeeBpsMax !== null ? pct(l.processingFeeBpsMax) : null,
      ' of the loan amount',
    );
    add('rates', `${p.name}: interest rate, fees and charges`, [
      rate &&
        `Interest rate: ${rate} (indicative; the lender decides the rate for each applicant).`,
      l.aprBps !== null && `APR: ${pct(l.aprBps)}.`,
      amount && `Loan amount: ${amount}.`,
      tenure && `Tenure: ${tenure}.`,
      fee && `Processing fee: ${fee}.`,
      l.otherCharges && `Other charges: ${l.otherCharges}.`,
      ...p.loanFees.slice(0, 8).map((f) => `${feeText(f)}.`),
      ...p.rateSlabs
        .slice(0, 6)
        .map(
          (s) =>
            `Rate slab${s.minScore !== null || s.maxScore !== null ? ` for credit score ${range(s.minScore !== null ? String(s.minScore) : null, s.maxScore !== null ? String(s.maxScore) : null)}` : ''}: ${pct(s.rateBps)}.`,
        ),
      sourceNote,
    ]);
    add('eligibility', `${p.name}: eligibility and documents`, [
      range(
        l.minAge !== null ? String(l.minAge) : null,
        l.maxAge !== null ? String(l.maxAge) : null,
        ' years',
      ) &&
        `Age: ${range(l.minAge !== null ? String(l.minAge) : null, l.maxAge !== null ? String(l.maxAge) : null, ' years')}.`,
      l.minMonthlyIncomeMinor !== null &&
        `Minimum monthly income: ${inr(l.minMonthlyIncomeMinor)}.`,
      l.employmentTypes.length ? `Employment types: ${l.employmentTypes.join(', ')}.` : null,
      l.minCreditScore !== null && `Minimum credit score: ${l.minCreditScore}.`,
      l.minWorkExperienceMonths !== null &&
        `Minimum work experience: ${l.minWorkExperienceMonths} months.`,
      l.minBusinessVintageMonths !== null &&
        `Minimum business vintage: ${l.minBusinessVintageMonths} months.`,
      l.maxLtvBps !== null && `Maximum loan-to-value: ${pct(l.maxLtvBps)}.`,
      l.supportedCities.length
        ? `Available in these cities: ${l.supportedCities.slice(0, 12).join(', ')}.`
        : null,
      l.eligibilityNotes,
      p.documentsRequired.length ? `Documents required: ${p.documentsRequired.join('; ')}.` : null,
      'Eligibility is indicative and the final decision is the lender’s.',
      sourceNote,
    ]);
    add('terms', `${p.name}: prepayment, foreclosure and other terms`, [
      l.prepaymentTerms && `Prepayment: ${l.prepaymentTerms}.`,
      l.foreclosureTerms && `Foreclosure: ${l.foreclosureTerms}.`,
      l.topUpAvailable !== null && `Top-up available: ${l.topUpAvailable ? 'yes' : 'no'}.`,
      l.balanceTransferEligible !== null &&
        `Balance transfer eligible: ${l.balanceTransferEligible ? 'yes' : 'no'}.`,
      sourceNote,
    ]);
  }

  const i = p.insurance;
  if (i) {
    const cover = range(
      i.minCoverMinor !== null ? inr(i.minCoverMinor) : null,
      i.maxCoverMinor !== null ? inr(i.maxCoverMinor) : null,
    );
    const premiumOk = i.premiumFromMinor !== null && !!i.premiumSource && !!i.premiumAsOf;
    add('insurance', `${p.name}: cover, premium and key terms`, [
      `Policy type: ${i.policyType}.`,
      cover && `Sum assured / cover: ${cover}.`,
      range(
        i.minEntryAge !== null ? String(i.minEntryAge) : null,
        i.maxEntryAge !== null ? String(i.maxEntryAge) : null,
        ' years',
      ) &&
        `Entry age: ${range(i.minEntryAge !== null ? String(i.minEntryAge) : null, i.maxEntryAge !== null ? String(i.maxEntryAge) : null, ' years')}.`,
      range(
        i.minTermYears !== null ? String(i.minTermYears) : null,
        i.maxTermYears !== null ? String(i.maxTermYears) : null,
        ' years',
      ) &&
        `Policy term: ${range(i.minTermYears !== null ? String(i.minTermYears) : null, i.maxTermYears !== null ? String(i.maxTermYears) : null, ' years')}.`,
      i.waitingPeriodDays !== null && `Waiting period: ${i.waitingPeriodDays} days.`,
      i.copayPercent !== null && `Co-pay: ${i.copayPercent}%.`,
      i.roomRentLimit && `Room rent limit: ${i.roomRentLimit}.`,
      i.freeLookDays !== null && `Free-look period: ${i.freeLookDays} days.`,
      i.networkHospitalCount !== null && `Network hospitals: ${i.networkHospitalCount}.`,
      i.restorationBenefit !== null &&
        `Restoration benefit: ${i.restorationBenefit ? 'yes' : 'no'}.`,
      i.lifelongRenewal !== null && `Lifelong renewal: ${i.lifelongRenewal ? 'yes' : 'no'}.`,
      premiumOk
        ? `Indicative premium from ${inr(i.premiumFromMinor!)} (source: ${i.premiumSource}; as of ${day(i.premiumAsOf)}). This is not a quote; your premium depends on age, cover and other details.`
        : 'The premium depends on age, cover, city and other details; use the insurance quote tool for an actual quote. No premium figure is published for this product here.',
      i.claimSettlementRatioBps !== null && i.csrSource && i.csrYear !== null
        ? `Claim settlement ratio: ${pct(i.claimSettlementRatioBps)} for FY ${i.csrYear} (source: ${i.csrSource}). Past ratios do not guarantee future claim outcomes.`
        : null,
      sourceNote,
    ]);
    add('claims', `${p.name}: riders, exclusions and claims`, [
      p.riders.length
        ? `Riders / add-ons: ${p.riders.map((r) => `${r.label}${r.optional ? ' (optional)' : ''}${r.description ? `: ${r.description}` : ''}`).join('; ')}.`
        : null,
      i.exclusions.length ? `Exclusions: ${i.exclusions.join('; ')}.` : null,
      i.claimProcess && `Claim process: ${i.claimProcess}.`,
      i.renewalTerms && `Renewal: ${i.renewalTerms}.`,
      'Read the policy wording for the full list of exclusions before buying.',
      sourceNote,
    ]);
  }

  if (p.disclaimers.length) add('disclaimers', `${p.name}: disclaimers`, [p.disclaimers.join(' ')]);

  if (Array.isArray(p.faqs)) {
    p.faqs.slice(0, 12).forEach((f, idx) => {
      if (typeof f !== 'object' || f === null) return;
      // the catalogue stores { q, a }; older rows used { question, answer }
      const r = f as Record<string, unknown>;
      const q = r.q ?? r.question;
      const a = r.a ?? r.answer;
      if (typeof q === 'string' && typeof a === 'string')
        add(`faq-${idx}`, `${p.name} FAQ: ${q}`, [`Q: ${q}`, `A: ${a}`]);
    });
  }
  return out.map((c) => ({
    ...c,
    text: sanitizeUntrusted(c.text),
    title: sanitizeUntrusted(c.title),
  }));
}

// ───────────────────────────── lenders, glossary, FAQ, CMS ─────────────────────────────

export function lenderChunk(l: {
  slug: string;
  name: string;
  kind: string | null;
  description: string | null;
  productCount: number;
  categories: { name: string }[];
}): ChunkDraft {
  return {
    sourceKind: 'LENDER',
    sourceId: `lender:${l.slug}`,
    locale: 'en',
    title: `${l.name} (lender profile)`,
    url: `/lenders/${l.slug}`,
    text: sanitizeUntrusted(
      clip(
        [
          `${l.name}${l.kind ? ` is a ${l.kind.toLowerCase().replace('_', ' ')}` : ' is a lender or insurer'} with ${l.productCount} product${l.productCount === 1 ? '' : 's'} listed on Fincaploan.`,
          l.categories.length ? `Categories: ${l.categories.map((c) => c.name).join(', ')}.` : null,
          l.description,
          'Fincaploan lists lenders without ranking them as better or worse; compare terms on each product page.',
        ]
          .filter(Boolean)
          .join(' '),
      ),
    ),
  };
}

export function glossaryChunk(g: {
  slug: string;
  locale: string;
  term: string;
  definition: string;
}): ChunkDraft {
  return {
    sourceKind: 'GLOSSARY',
    sourceId: `glossary:${g.slug}`,
    locale: g.locale,
    title: g.term,
    url: `/glossary/${g.slug}`,
    text: sanitizeUntrusted(clip(`${g.term}: ${g.definition}`)),
  };
}

export function faqRowChunk(f: { id: string; question: string; answer: string }): ChunkDraft {
  return {
    sourceKind: 'FAQ',
    sourceId: `faq:${f.id}`,
    locale: 'en',
    title: f.question,
    url: '/faqs',
    text: sanitizeUntrusted(clip(`Q: ${f.question} A: ${f.answer}`)),
  };
}

export function markdownToPlain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/(\*\*|__|\*|_)/g, '')
    .replace(/^\s*[-*+]\s+/gm, '- ')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\|/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Splits long text on paragraph boundaries into windows of at most ~MAX_CHUNK_CHARS. */
export function windows(text: string, max = MAX_CHUNK_CHARS): string[] {
  const paras = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const p of paras) {
    if (cur && cur.length + p.length + 2 > max) {
      out.push(cur);
      cur = '';
    }
    if (p.length > max) {
      for (let i = 0; i < p.length; i += max) out.push(p.slice(i, i + max));
    } else cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur) out.push(cur);
  return out.slice(0, 8);
}

export function contentChunks(c: {
  slug: string;
  locale: string;
  title: string;
  excerpt: string | null;
  bodyMarkdown: string;
  sources: string[];
  updatedAt: Date;
}): ChunkDraft[] {
  const parts = windows(markdownToPlain(c.bodyMarkdown));
  return parts.map((w, idx) => ({
    sourceKind: 'CONTENT' as const,
    sourceId: `content:${c.slug}#${idx}`,
    locale: c.locale,
    title: sanitizeUntrusted(c.title),
    url: `/${c.slug}`,
    text: sanitizeUntrusted(
      clip(
        `${idx === 0 && c.excerpt ? `${c.excerpt} ` : ''}${w}${
          idx === parts.length - 1 && c.sources.length ? ` Sources: ${c.sources.join('; ')}.` : ''
        } (Article last updated ${day(c.updatedAt)}.)`,
      ),
    ),
  }));
}

// ───────────────────────────── static policy / process pages ─────────────────────────────

/**
 * Process and policy facts the assistant may state. Keep every sentence true of the product as built; change this file
 * (and re-index) when the process changes.
 */
export const POLICY_CHUNKS: ChunkDraft[] = [
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:about',
    locale: 'en',
    title: 'About Fincaploan and how it makes money',
    url: '/about',
    text: 'Fincaploan is a marketplace that lists loan and insurance products from lenders and insurers so you can read, compare and enquire. Fincaploan is not itself the lender or insurer; the lender or insurer makes the final decision and sets the final terms. Fincaploan makes money by earning a commission from partners when an enquiry converts. Where a placement is sponsored it is labelled, and sponsorship does not change the information this assistant gives. The assistant does not rank lenders or tell you which one to choose.',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:about',
    locale: 'hi',
    title: 'Fincaploan के बारे में',
    url: '/about',
    text: 'Fincaploan एक मार्केटप्लेस है जहाँ लेंडर और बीमा कंपनियों के लोन और बीमा उत्पाद पढ़ने, तुलना करने और पूछताछ करने के लिए दिए गए हैं। Fincaploan खुद लेंडर या बीमा कंपनी नहीं है; अंतिम फैसला और अंतिम शर्तें लेंडर या बीमा कंपनी तय करती है। जहाँ कोई जगह प्रायोजित होती है वहाँ उस पर लेबल होता है, और प्रायोजन इस सहायक के जवाबों को नहीं बदलता। यह सहायक लेंडरों को रैंक नहीं करता और नहीं बताता कि कौन सा चुनें।',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:eligibility-check',
    locale: 'en',
    title: 'Eligibility check: how it works',
    url: '/check-eligibility',
    text: 'The eligibility check is a short form that needs no login, OTP or PAN. You answer a few questions about your age, income, employment and city and agree to processing. It compares your answers with the published criteria of the products in the category and shows each as eligible, maybe or not eligible with the reasons. Results are indicative only. They are not an offer, sanction or credit decision; the lender decides after its own checks. To save a result or start an application you sign in with a mobile OTP.',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:eligibility-check',
    locale: 'hi',
    title: 'पात्रता जाँच कैसे काम करती है',
    url: '/check-eligibility',
    text: 'पात्रता जाँच एक छोटा फ़ॉर्म है जिसमें लॉगिन, OTP या PAN की ज़रूरत नहीं होती। आप उम्र, आय, रोज़गार और शहर के बारे में कुछ सवालों के जवाब देते हैं और प्रोसेसिंग की सहमति देते हैं। यह आपके जवाबों को उत्पादों के प्रकाशित मानदंडों से मिलाकर पात्र, शायद या अपात्र दिखाती है और कारण बताती है। नतीजे सिर्फ़ संकेतक हैं, ऑफ़र या मंज़ूरी नहीं; फ़ैसला लेंडर करता है।',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:callback',
    locale: 'en',
    title: 'Callback requests and talking to a person',
    url: '/contact',
    text: 'You can ask for a callback from our team. You give your mobile number, pick a time window or ask for the first available slot, and agree to be called. Callbacks happen during service hours, 9:00 to 20:00 IST by default. It is a service call you asked for and it is not used for marketing unless you separately agree. In this chat you can choose Talk to a human, and the request goes to the same callback queue.',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:callback',
    locale: 'hi',
    title: 'कॉलबैक और किसी व्यक्ति से बात',
    url: '/contact',
    text: 'आप हमारी टीम से कॉलबैक माँग सकते हैं। आप अपना मोबाइल नंबर देते हैं, समय चुनते हैं या पहला उपलब्ध समय माँगते हैं, और कॉल की सहमति देते हैं। कॉल सेवा समय में होती हैं, डिफ़ॉल्ट रूप से सुबह 9 से रात 8 बजे (IST) तक। यह आपके माँगने पर की गई सर्विस कॉल है और अलग सहमति के बिना मार्केटिंग के लिए इस्तेमाल नहीं होती।',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:privacy-chat',
    locale: 'en',
    title: 'Privacy and this chat',
    url: '/privacy-policy',
    text: 'This assistant is an AI. Your conversation is not saved unless you tick the box that allows saving the transcript; you can withdraw that at any time. Please do not share PAN, Aadhaar, card numbers, OTPs, passwords or bank account numbers in chat. The assistant masks such details before processing, and our team never asks for an OTP. The assistant answers only from information published on this site and does not see your account, applications or credit report.',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:privacy-chat',
    locale: 'hi',
    title: 'गोपनीयता और यह चैट',
    url: '/privacy-policy',
    text: 'यह सहायक एक AI है। जब तक आप ट्रांसक्रिप्ट सहेजने की अनुमति वाला बॉक्स नहीं चुनते, आपकी बातचीत सहेजी नहीं जाती; आप कभी भी यह अनुमति वापस ले सकते हैं। कृपया चैट में PAN, आधार, कार्ड नंबर, OTP, पासवर्ड या बैंक खाता नंबर साझा न करें। सहायक ऐसी जानकारी को प्रोसेस करने से पहले छिपा देता है, और हमारी टीम कभी OTP नहीं माँगती। सहायक सिर्फ़ इस साइट पर प्रकाशित जानकारी से जवाब देता है और आपका खाता, आवेदन या क्रेडिट रिपोर्ट नहीं देखता।',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:grievance',
    locale: 'en',
    title: 'Complaints and grievances',
    url: '/contact',
    text: 'To raise a complaint, use the contact page or sign in and open a support ticket. Each lender and insurer page lists the provider’s own customer care and grievance officer details where they have been supplied. If you are unhappy with a lender’s decision or service, raise it with that provider first and then use its escalation route. This assistant cannot resolve complaints but can arrange a callback from our team.',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:calculators',
    locale: 'en',
    title: 'Calculators',
    url: '/calculators',
    text: 'Fincaploan has free calculators including EMI, repayment schedule, loan affordability, balance transfer, prepayment, foreclosure, loan comparison, home loan eligibility, tax benefit, term cover, health cover, human life value and motor IDV. All results are illustrative estimates based on the inputs you enter. They are not a loan offer, approval, insurance quote or advice. The assistant can compute a simple EMI if you give an amount, an interest rate and a tenure.',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:credit-score',
    locale: 'en',
    title: 'Credit score check',
    url: '/credit-score',
    text: 'The credit score page lets you view your credit report only after you give explicit consent. The assistant never sees your score or report. A credit score is a three-digit number, from 300 to 900, that summarises your credit history; lenders use it with other information such as income when they decide.',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:insurance',
    locale: 'en',
    title: 'Insurance on Fincaploan',
    url: '/insurance',
    text: 'Insurance products are listed with cover, waiting periods, exclusions and claim process taken from the insurer’s published information. A premium is shown only when it is an actual quote or has a source and date. Claim settlement ratios are shown with their year and source and do not guarantee any particular claim will be paid. Always read the policy wording and brochure before buying. This assistant does not tell you which policy to buy.',
  },
  {
    sourceKind: 'POLICY',
    sourceId: 'policy:assistant',
    locale: 'en',
    title: 'What this assistant can and cannot do',
    url: '/faqs',
    text: 'This assistant answers questions about loans, insurance and related financial terms using information published on Fincaploan, and it shows the pages it used. It can explain terms, summarise published product details, do a simple EMI calculation, point to the eligibility check, and arrange a callback. It cannot give personal investment, credit or insurance advice, predict whether a loan or claim will be approved, compare lenders as better or worse, or access anyone’s personal data. If it does not know, it says so and offers a person.',
  },
];

export const SEED_VERSION = 1;
