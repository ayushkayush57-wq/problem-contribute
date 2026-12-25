import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { LIMITS, schedule } from '../calculators/calculators';
import { DiscoveryService } from '../discovery/discovery.service';
import { CatalogQueries } from '../products/catalog.public';
import { activeSlabWhere } from '../products/rate-slabs';
import { catalogAnswer, CatalogReply, CatalogSnapshot, toCatProduct } from './catalog-answers';
import { inr, inrRound, pct } from './chunk-builders';
import { Locale, T } from './guardrails';
import { factAnswer, FactProduct, nameWords, pickFact } from './product-facts';
import { tokenize } from './text';

/**
 * Server-side, allow-listed tools. They are triggered by deterministic intent screening of the user's message, never by
 * model output or by retrieved text, so prompt injection cannot invoke them. Tool results are rendered with templates
 * (no model involved), so their numbers are exact. Callback and human hand-off are NOT tools the assistant can fire: they
 * need the user's own confirmation and consent through the dedicated endpoints.
 */
export interface ToolResult {
  tool: 'emi' | 'emi_missing' | 'find_products' | 'product_fact';
  /** product_fact only: whether the provider published the value asked about. */
  published?: boolean;
  text: string;
  /** Text the number-support check may draw from (the rendered text itself). */
  citations: { kind: string; id: string; url: string; title: string }[];
}

export interface EmiInput {
  principalMinor?: number;
  rateBps?: number;
  months?: number;
}

const LAKH = 100_000;
const CRORE = 10_000_000;

/** Parses an amount, a yearly rate and a tenure from free text ("5 lakh at 10.5% for 3 years"). Money in paise. */
/** Category words that appear in many product names; on their own they never name one product. */
const GENERIC_NAME_WORDS = new Set(
  (
    'health insurance policy plan plans loan loans personal home car bike two wheeler term life travel motor ' +
    'accident accidental critical illness savings gold business education property cover family senior citizen ' +
    'citizens individual floater top up super the a an my our in on of for with'
  ).split(' '),
);

export function parseEmiInput(text: string): EmiInput {
  const t = text.normalize('NFKC').toLowerCase();
  const out: EmiInput = {};

  const rate = t.match(/(\d+(?:\.\d+)?)\s*(?:%|percent|per\s?cent|pc\b|प्रतिशत)/);
  if (rate) out.rateBps = Math.round(Number(rate[1]) * 100);

  const years = t.match(/(\d+(?:\.\d+)?)\s*(?:years?|yrs?|yr\b|saal|sal\b|वर्ष|साल)/);
  const months = t.match(/(\d+)\s*(?:months?|mths?|mahine|mahina|महीने|महीना|माह)/);
  if (months) out.months = Number(months[1]);
  else if (years) out.months = Math.round(Number(years[1]) * 12);

  const amt = [
    ...t.matchAll(
      /(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|lac\b|crores?|cr\b|k\b|thousand|हज़ार|हजार|लाख|करोड़)?/g,
    ),
  ];
  for (const m of amt) {
    const raw = Number(m[1]!.replace(/,/g, ''));
    if (!Number.isFinite(raw)) continue;
    const after = t.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 14);
    if (
      /^\s*(?:%|percent|per\s?cent|years?|yrs?|yr\b|months?|mths?|saal|sal\b|mahine|महीने|साल|वर्ष|प्रतिशत)/.test(
        after,
      )
    )
      continue;
    const unit = m[2];
    let rupees = raw;
    if (unit) {
      if (/^(?:lakhs?|lacs?|lac|लाख)$/.test(unit)) rupees = raw * LAKH;
      else if (/^(?:crores?|cr|करोड़)$/.test(unit)) rupees = raw * CRORE;
      else rupees = raw * 1000;
    } else if (raw < 1000) continue; // a bare small number is a rate/tenure, not an amount
    out.principalMinor = Math.round(rupees * 100);
    break;
  }
  return out;
}

export function emiAnswer(inp: EmiInput, locale: Locale): { text: string } | null {
  const { principalMinor, rateBps, months } = inp;
  if (!principalMinor || rateBps === undefined || !months) return null;
  if (
    principalMinor > LIMITS.maxPrincipalMinor ||
    principalMinor < 100_000 ||
    rateBps > LIMITS.maxRateBps ||
    months < 1 ||
    months > LIMITS.maxTenureMonths
  )
    return null;
  const s = schedule(principalMinor, rateBps, months);
  const tenure = months % 12 === 0 ? `${months} months (${months / 12} years)` : `${months} months`;
  const text =
    locale === 'hi'
      ? `${inr(principalMinor)} के लोन पर ${pct(rateBps)} सालाना ब्याज और ${tenure} की अवधि के लिए EMI लगभग ${inrRound(s.emiMinor)} प्रति माह बनती है। पूरी अवधि में कुल भुगतान लगभग ${inrRound(s.totalPayableMinor)} होगा, जिसमें लगभग ${inrRound(s.totalInterestMinor)} ब्याज है। ${T.hi.emiDisclaimer}`
      : `For a loan of ${inr(principalMinor)} at ${pct(rateBps)} a year over ${tenure}, the EMI works out to about ${inrRound(s.emiMinor)} per month. Over the full term you would pay about ${inrRound(s.totalPayableMinor)} in total, of which about ${inrRound(s.totalInterestMinor)} is interest. ${T.en.emiDisclaimer}`;
  return { text };
}

interface Cat {
  key: string;
  name: string;
  vertical: string;
}

/** The category whose every name word appears in the message (most specific wins). */
export function matchCategory(message: string, cats: Cat[]): Cat | null {
  const have = new Set(tokenize(message).terms);
  let best: { c: Cat; n: number } | null = null;
  for (const c of cats) {
    const need = [...new Set(tokenize(c.name).terms)];
    if (need.length === 0 || !need.every((n) => have.has(n))) continue;
    if (!best || need.length > best.n) best = { c, n: need.length };
  }
  return best?.c ?? null;
}

interface ListedProduct {
  slug: string;
  name: string;
  provider: { name: string };
  dataSource: string | null;
  lastVerifiedAt: Date | null;
  loan?: { minRateBps: number | null; maxRateBps: number | null };
  insurance?: { policyType: string };
}

const SNAPSHOT_TTL_MS = 60_000;

@Injectable()
export class ChatTools {
  private snap: { at: number; value: Promise<CatalogSnapshot> } | null = null;
  private loader: (() => Promise<CatalogSnapshot>) | null = null;

  constructor(
    private readonly catalog: CatalogQueries,
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly discovery?: DiscoveryService,
  ) {}

  /** Replaces the database snapshot loader (the offline eval harness serves fixture products this way). */
  useSnapshot(loader: () => Promise<CatalogSnapshot>): void {
    this.loader = loader;
    this.snap = null;
  }

  invalidateSnapshot(): void {
    this.snap = null;
  }

  /** The public catalogue (same visibility rules as the product pages), cached briefly. */
  snapshot(): Promise<CatalogSnapshot> {
    if (this.snap && Date.now() - this.snap.at < SNAPSHOT_TTL_MS) return this.snap.value;
    const value = (this.loader ?? (() => this.loadSnapshot()))();
    this.snap = { at: Date.now(), value };
    value.catch(() => {
      if (this.snap?.value === value) this.snap = null;
    });
    return value;
  }

  private async loadSnapshot(): Promise<CatalogSnapshot> {
    if (!this.prisma) return { products: [], categories: [] };
    const [rows, cats, lenders] = await Promise.all([
      this.prisma.product.findMany({
        where: await this.catalog.visibleWhere(),
        include: {
          category: true,
          partner: true,
          loan: true,
          insurance: true,
          loanFees: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
          rateSlabs: {
            where: activeSlabWhere(new Date()),
            orderBy: [{ minScore: 'asc' }, { rateBps: 'asc' }],
          },
          riders: { orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }] },
        },
        orderBy: [{ sortOrder: 'asc' }, { slug: 'asc' }],
      }),
      this.catalog.categories(),
      this.discovery ? this.discovery.lenders().catch(() => ({ data: [] })) : { data: [] },
    ]);
    const slugByName = new Map(lenders.data.map((l) => [l.name, l.slug]));
    return {
      products: rows.map((r) =>
        toCatProduct(
          r as unknown as Record<string, unknown>,
          slugByName.get(r.partner.displayName) ?? null,
        ),
      ),
      categories: cats.data.map((c) => ({ key: c.key, name: c.name, vertical: c.vertical })),
    };
  }

  /** Structured catalogue answers (rankings, lists, comparisons, per-product facts). Null when not a catalogue question. */
  async catalogAnswer(
    message: string,
    previousUser: string | null,
    opts: { advice: boolean; locale: Locale },
  ): Promise<CatalogReply | null> {
    if (opts.locale !== 'en') return null;
    const snap = await this.snapshot();
    return catalogAnswer(message, snap, { previousUser, advice: opts.advice });
  }

  emi(message: string, previousUser: string | null, locale: Locale): ToolResult {
    const merged: EmiInput = { ...parseEmiInput(previousUser ?? ''), ...parseEmiInput(message) };
    const ans = emiAnswer(merged, locale);
    const cite = [
      { kind: 'POLICY', id: 'tool:emi', url: '/calculators/emi', title: 'EMI calculator' },
    ];
    if (!ans) return { tool: 'emi_missing', text: T[locale].emiAsk, citations: cite };
    return { tool: 'emi', text: ans.text, citations: cite };
  }

  async findProducts(message: string, locale: Locale): Promise<ToolResult | null> {
    const cats = (await this.catalog.categories()).data;
    const cat = matchCategory(message, cats);
    if (!cat) return null;
    const res = await this.catalog.list({ category: cat.key, page: 1, pageSize: 5 });
    const items = res.data as unknown as ListedProduct[];
    const t = T[locale];
    if (items.length === 0)
      return {
        tool: 'find_products',
        text: t.noProducts,
        citations: [
          {
            kind: 'PRODUCT',
            id: `category:${cat.key}`,
            url: `/category/${cat.key}`,
            title: cat.name,
          },
        ],
      };
    const lines = items.map((p) => {
      const l = p.loan;
      const rate =
        l && l.minRateBps !== null && l.maxRateBps !== null
          ? `: interest ${pct(l.minRateBps)} to ${pct(l.maxRateBps)} a year (source: ${p.dataSource ?? 'provider-supplied'}${p.lastVerifiedAt ? `; as of ${p.lastVerifiedAt.toISOString().slice(0, 10)}` : ''})`
          : p.insurance
            ? `: ${p.insurance.policyType.toLowerCase().replace(/_/g, ' ')} insurance`
            : '';
      return `- ${p.name} by ${p.provider.name}${rate}`;
    });
    return {
      tool: 'find_products',
      text: `${t.productsIntro} (${cat.name}):\n${lines.join('\n')}\n${t.productsNote}`,
      citations: items.map((p) => ({
        kind: 'PRODUCT',
        id: `product:${p.slug}`,
        url: `/products/${p.slug}`,
        title: p.name,
      })),
    };
  }

  /**
   * "What is the processing fee of the Instant Personal Loan?" Resolves ONE product from the words of the question and ONE
   * fact, then reads the stored value. Returns null (so normal retrieval runs) unless both a product and a fact are
   * identified; never answers from a different product or a nearby fact.
   */
  async productFact(message: string, locale: Locale): Promise<ToolResult | null> {
    if (locale !== 'en') return null;
    // "what is co-payment in health insurance?" is a definition (glossary), not a fact of the one plan named "... Health
    // Insurance Policy"; and a run of category words never names a product
    if (
      /^\s*(?:what(?:'s| is| are| does)|whats|define|explain)\b/i.test(message) &&
      !/\b(?:of|for|in|on|under|with|from|by)\s+(?:the\s+|my\s+|a\s+)?[A-Z]/.test(message)
    )
      return null;
    const words = nameWords(message);
    if (words.length < 2 || !pickFact(message, null)) return null;
    if (words.every((w) => GENERIC_NAME_WORDS.has(w))) return null;
    // try the longest run of name words first, then shorter ones, so "instant personal loan" beats "loan"
    let found: { name: string; slug: string }[] = [];
    for (let n = Math.min(words.length, 5); n >= 2 && found.length === 0; n--)
      for (let i = 0; i + n <= words.length && found.length === 0; i++) {
        const phrase = words.slice(i, i + n).join(' ');
        const res = await this.catalog.list({ q: phrase, page: 1, pageSize: 5 });
        found = (res.data as unknown as { name: string; slug: string }[]).filter((p) =>
          words.slice(i, i + n).every((w) => p.name.toLowerCase().includes(w)),
        );
      }
    if (found.length !== 1) return null; // none, or ambiguous: ask retrieval rather than pick one
    const [p] = await this.catalog.bySlugs([found[0]!.slug]);
    if (!p) return null;
    const fp = p as unknown as FactProduct & { category: { vertical: 'LOAN' | 'INSURANCE' } };
    const fact = pickFact(message, fp.category.vertical);
    if (!fact) return null;
    const a = factAnswer(fp, fact);
    return {
      tool: 'product_fact',
      published: a.published,
      text: a.text,
      citations: [
        { kind: 'PRODUCT', id: `product:${fp.slug}`, url: `/products/${fp.slug}`, title: fp.name },
      ],
    };
  }
}
