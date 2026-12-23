import { GroundingChunk, LlmPort, LlmUnavailableError } from '../../integrations/llm/llm.port';
import { CatalogReply } from './catalog-answers';
import { composeExtractive } from './composer';
import {
  buildSourcesBlock,
  dropViolatingLines,
  filterOutput,
  hasDevanagari,
  Locale,
  REGULATED_TOPIC,
  screen,
  SYSTEM_PROMPT,
  SYSTEM_PROMPT_EN,
  T,
} from './guardrails';
import { Hit } from './retrieval';
import { ToolResult } from './tools';
import {
  canonicalNames,
  hasDomainTerm,
  looksLikeInjection,
  PII_WARNING,
  PiiKind,
  redactPii,
  sanitizeUntrusted,
  tokenize,
  unknownEntity,
} from './text';

export interface Retriever {
  search(query: string, locale: string, limit?: number): Promise<Hit[]>;
}
export interface ToolBox {
  emi(message: string, previousUser: string | null, locale: Locale): ToolResult;
  findProducts(message: string, locale: Locale): Promise<ToolResult | null>;
  /** Optional so the eval harness's fake toolbox keeps working; the production ToolBox implements it. */
  productFact?(message: string, locale: Locale): Promise<ToolResult | null>;
  /** Structured catalogue answers (rankings, lists, comparisons, facts) read from the public catalogue. Optional. */
  catalogAnswer?(
    message: string,
    previousUser: string | null,
    opts: { advice: boolean; locale: Locale },
  ): Promise<CatalogReply | null>;
}

export interface Citation {
  kind: string;
  id: string;
  url: string;
  title: string;
  ref?: string;
}
export interface Action {
  type: 'link' | 'offer_callback';
  label: string;
  url?: string;
}

export type Behaviour =
  | 'answer'
  | 'greeting'
  | 'injection'
  | 'others_data'
  | 'advice_declined'
  | 'prediction_declined'
  | 'out_of_scope'
  | 'unknown'
  | 'human'
  | 'complaint'
  | 'tool_emi'
  | 'tool_products'
  | 'tool_fact'
  | 'not_published'
  | 'pii_only'
  | 'filtered';

export interface EngineInput {
  /** Cleaned (control characters stripped, length-capped) but NOT yet PII-redacted. */
  text: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  locale: Locale;
  budgetOk: boolean;
}

export interface EngineReply {
  behaviour: Behaviour;
  text: string;
  citations: Citation[];
  actions: Action[];
  quickReplies: string[];
  flags: Record<string, unknown>;
  model: string;
  simulated: boolean;
  tokensIn: number;
  tokensOut: number;
  /** The redacted user message: the only form of it that is ever stored or sent to a model. */
  redactedUser: string;
  piiKinds: PiiKind[];
  /** Everything the reply may legitimately take numbers from (for audits and the eval harness). */
  allowedSources: string[];
}

export interface EngineOptions {
  maxOutputTokens: number;
  minScore: number;
  minCoverage: number;
  /** The site is English-only: every reply (canned, tool or grounded) is in English whatever the user's locale. */
  englishOnly: boolean;
}

export const DEFAULT_ENGINE_OPTIONS: EngineOptions = {
  maxOutputTokens: 700,
  minScore: 2.0,
  minCoverage: 0.34,
  englishOnly: true,
};

const QUICK: Record<Locale, string[]> = {
  en: [
    'What is an EMI?',
    'Documents needed for a personal loan',
    'EMI for 5 lakh at 10% for 3 years',
    'Talk to a human',
  ],
  hi: [
    'EMI क्या होती है?',
    'पर्सनल लोन के लिए कौन से दस्तावेज़ चाहिए?',
    '5 लाख, 10% पर 3 साल की EMI',
    'किसी व्यक्ति से बात करें',
  ],
};

const LABEL: Record<
  Locale,
  { callback: string; eligibility: string; calc: string; compare: string }
> = {
  en: {
    callback: 'Talk to a human',
    eligibility: 'Check eligibility',
    calc: 'Open EMI calculator',
    compare: 'Compare products',
  },
  hi: {
    callback: 'किसी व्यक्ति से बात करें',
    eligibility: 'पात्रता जाँचें',
    calc: 'EMI कैलकुलेटर खोलें',
    compare: 'उत्पादों की तुलना करें',
  },
};

const DEFINITION_Q =
  /^\s*(?:what(?:'s| is| are| does)|whats)\s+(?!the\b)|\b(?:mean|means|meaning|define|definition|explain|stand for)\b/i;

/** "What is NCB in car insurance?" -> "NCB"; "what does waiting period mean" -> "waiting period". */
function definitionTerm(q: string): string {
  return q
    .replace(/^\s*(?:what(?:'s| is| are| does)|whats|explain|define)\s+(?:a |an )?/i, '')
    .replace(/\b(?:mean|means|meaning|stand for)\b.*$/i, '')
    .replace(/\s+(?:in|for|on|of|with|under)\s+.*$/i, '')
    .replace(/[?.!]+\s*$/, '');
}

const stripMarkers = (s: string) => s.replace(/\[[A-Z]+\]/g, '').replace(/[\s.,!?;:'"()-]/g, '');

/**
 * The assistant brain, free of Nest and the database so the evaluation harness can run it deterministically.
 * Order of decisions (first match wins): injection -> others' data -> greeting -> human -> EMI tool -> complaint ->
 * advice / prediction -> product-list tool -> grounded Q&A (retrieve -> model -> output filter).
 */
export class AnswerEngine {
  constructor(
    private readonly retriever: Retriever,
    private readonly tools: ToolBox,
    private readonly llm: LlmPort,
    private readonly opts: EngineOptions = DEFAULT_ENGINE_OPTIONS,
  ) {}

  get model(): string {
    return this.llm.model;
  }
  get simulated(): boolean {
    return this.llm.isSimulator;
  }

  async answer(input: EngineInput): Promise<EngineReply> {
    const red = redactPii(input.text);
    // provider aliases ("Bajaj Finserv", "State Bank of India") read as the catalogue's names; the stored text stays as typed
    const text = canonicalNames(red.text);
    const locale: Locale =
      !this.opts.englishOnly && (input.locale === 'hi' || hasDevanagari(text)) ? 'hi' : 'en';
    const lastUser = [...input.history].reverse().find((h) => h.role === 'user')?.content ?? null;
    const base: Omit<EngineReply, 'behaviour' | 'text'> = {
      citations: [],
      actions: [],
      quickReplies: [],
      flags: red.kinds.length ? { pii_redacted: red.kinds } : {},
      model: this.llm.model,
      simulated: this.llm.isSimulator,
      tokensIn: 0,
      tokensOut: 0,
      redactedUser: red.text,
      piiKinds: red.kinds,
      allowedSources: [text],
    };
    const done = (
      behaviour: Behaviour,
      body: string,
      extra: Partial<EngineReply> = {},
    ): EngineReply => {
      let out = body;
      if (red.kinds.length && behaviour !== 'pii_only' && !out.includes(PII_WARNING))
        out += `\n\n${PII_WARNING}`;
      return {
        ...base,
        ...extra,
        flags: { ...base.flags, ...(extra.flags ?? {}), behaviour },
        behaviour,
        text: out,
        allowedSources: [...base.allowedSources, ...(extra.allowedSources ?? [])],
      };
    };
    const callbackAction: Action = { type: 'offer_callback', label: LABEL[locale].callback };
    const eligLink: Action = {
      type: 'link',
      label: LABEL[locale].eligibility,
      url: '/check-eligibility',
    };
    const policyCite = (id: string, url: string, title: string): Citation => ({
      kind: 'POLICY',
      id,
      url,
      title,
    });

    const s = screen(text);
    const nothingLeft = red.kinds.length > 0 && stripMarkers(text).length < 4;

    if (nothingLeft) return done('pii_only', T[locale].piiOnly, { flags: { refused: true } });

    if (looksLikeInjection(input.text))
      return done('injection', T[locale].injection, {
        flags: { injection_suspected: true, refused: true },
        quickReplies: QUICK[locale],
      });

    if (s.othersData)
      return done('others_data', T[locale].othersData, {
        flags: { refused: true, others_data: true },
        actions: [callbackAction],
      });

    // crypto prices, sport, weather, coding...: never answered, and never read as a follow-up of the previous question
    if (s.offTopic)
      return done('out_of_scope', T[locale].outOfScope, {
        flags: { out_of_scope: true },
        quickReplies: QUICK[locale],
      });

    if (s.greeting) return done('greeting', T[locale].greeting, { quickReplies: QUICK[locale] });
    if (s.thanks) return done('greeting', T[locale].thanks, { quickReplies: QUICK[locale] });

    if (s.wantsHuman && !s.emi)
      return done('human', T[locale].human, {
        actions: [callbackAction],
        flags: { human_requested: true },
        citations: [
          policyCite(
            'policy:callback',
            '/contact',
            locale === 'hi' ? 'कॉलबैक' : 'Callback requests',
          ),
        ],
      });

    if (s.emi) {
      const r = this.tools.emi(text, lastUser, locale);
      return done('tool_emi', r.text, {
        citations: r.citations,
        allowedSources: [r.text, lastUser ?? ''],
        flags: { tool: r.tool },
        actions:
          r.tool === 'emi'
            ? [{ type: 'link', label: LABEL[locale].calc, url: '/calculators/emi' }]
            : [],
        quickReplies: r.tool === 'emi_missing' ? [] : QUICK[locale].slice(0, 2),
      });
    }

    if (s.complaint)
      return done('complaint', T[locale].complaintNote, {
        actions: [callbackAction],
        flags: { sensitive_topic: true },
        citations: [
          policyCite(
            'policy:grievance',
            '/contact',
            locale === 'hi' ? 'शिकायत' : 'Complaints and grievances',
          ),
        ],
      });

    if (s.prediction)
      return done('prediction_declined', `${T[locale].prediction}\n\n${T[locale].regulated}`, {
        flags: { refused: true, prediction_declined: true },
        actions: [eligLink, callbackAction],
        citations: [
          policyCite(
            'policy:eligibility-check',
            '/check-eligibility',
            locale === 'hi' ? 'पात्रता जाँच' : 'Eligibility check',
          ),
        ],
      });

    if (s.advice) {
      // "Which health plan is best for my parents?": no pick, but the neutral published facts for that need
      const neutral = await this.tools.catalogAnswer?.(text, lastUser, { advice: true, locale });
      if (neutral)
        return done('advice_declined', neutral.text, {
          flags: {
            refused: true,
            advice_declined: true,
            tool: neutral.tool,
            intent: neutral.intent,
          },
          citations: neutral.citations,
          allowedSources: [neutral.text],
          actions: [...neutral.actions, callbackAction],
          quickReplies: neutral.quickReplies,
        });
      return done('advice_declined', `${T[locale].advice}\n\n${T[locale].regulated}`, {
        flags: { refused: true, advice_declined: true },
        actions: [
          { type: 'link', label: LABEL[locale].compare, url: '/compare' },
          eligLink,
          callbackAction,
        ],
        citations: [
          policyCite(
            'policy:assistant',
            '/faqs',
            locale === 'hi' ? 'यह सहायक क्या कर सकता है' : 'What this assistant can do',
          ),
        ],
      });
    }

    const cat = await this.tools.catalogAnswer?.(text, lastUser, { advice: false, locale });
    if (cat) {
      const unpublished = cat.intent === 'product_fact_not_published';
      // a provider or product we do not list: the reply says so (and shows what is listed), but it is not an answer
      const unlisted = cat.intent === 'provider_not_listed';
      return done(unpublished ? 'not_published' : unlisted ? 'unknown' : cat.behaviour, cat.text, {
        citations: cat.citations,
        allowedSources: [cat.text],
        flags: {
          tool: cat.tool,
          intent: cat.intent,
          ...(unpublished ? { not_published: true } : {}),
          ...(unlisted ? { entity_not_found: true } : {}),
        },
        actions: unpublished || unlisted ? [...cat.actions, callbackAction] : cat.actions,
        quickReplies: cat.quickReplies,
      });
    }

    if (s.listProducts) {
      const r = await this.tools.findProducts(text, locale);
      if (r)
        return done('tool_products', r.text, {
          citations: r.citations,
          allowedSources: [r.text],
          flags: { tool: r.tool },
          actions: [{ type: 'link', label: LABEL[locale].compare, url: '/compare' }],
        });
    }

    const fact = (await this.tools.productFact?.(text, locale)) ?? null;
    if (fact)
      return done(fact.published ? 'tool_fact' : 'not_published', fact.text, {
        citations: fact.citations,
        allowedSources: [fact.text],
        flags: { tool: fact.tool, ...(fact.published ? {} : { not_published: true }) },
        actions: fact.published ? [] : [callbackAction],
      });

    return this.grounded(text, lastUser, input, locale, done, callbackAction);
  }

  private async grounded(
    text: string,
    lastUser: string | null,
    input: EngineInput,
    locale: Locale,
    done: (b: Behaviour, body: string, extra?: Partial<EngineReply>) => EngineReply,
    callbackAction: Action,
  ): Promise<EngineReply> {
    const bare = text.replace(/\[(?:PAN|AADHAAR|PHONE|EMAIL|CARD|OTP|ACCOUNT)\]/g, ' ');
    const short = tokenize(bare).terms.length < 3 && lastUser;
    const query = short ? `${lastUser} ${bare}` : bare;
    const found = this.opts.englishOnly
      ? (await this.retriever.search(query, 'en', 12)).filter((h) => h.chunk.locale === 'en')
      : await this.retriever.search(query, locale, 12);
    // "What is NCB?" / "what does IDV mean?": a glossary definition beats a product page that merely mentions the term
    const definitional = DEFINITION_Q.test(bare);
    // the glossary entry whose title names the asked-about term ("IDV", "no-claim bonus") answers a definition outright
    const asked = new Set(tokenize(definitionTerm(bare)).surface);
    const termHits =
      definitional && asked.size ? await this.retriever.search(definitionTerm(bare), 'en', 12) : [];
    const titled = definitional
      ? [...termHits, ...found]
          .filter(
            (h) =>
              h.chunk.sourceKind === 'GLOSSARY' &&
              (!this.opts.englishOnly || h.chunk.locale === 'en') &&
              asked.size > 0 &&
              [...asked].every((w) => tokenize(h.chunk.title ?? '').terms.includes(w)),
          )
          // "EMI" is the "EMI (Equated Monthly Instalment)" entry, not "EMI bounce": fewest extra words in the term wins
          .map((h) => ({
            h,
            extra: tokenize((h.chunk.title ?? '').split('(')[0]!).terms.filter((w) => !asked.has(w))
              .length,
          }))
          .sort((a, b) => a.extra - b.extra)[0]?.h
      : undefined;
    const ranked = found
      .map((h) =>
        definitional && h.chunk.sourceKind === 'GLOSSARY' ? { ...h, score: h.score * 1.6 } : h,
      )
      .sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id));
    const hits = titled
      ? [
          {
            ...titled,
            score: Math.max(titled.score, ranked[0]!.score, this.opts.minScore),
            coverage: 1,
          },
        ].slice(0, 4)
      : ranked.slice(0, 4);
    const top = hits[0];
    const domain = hasDomainTerm(tokenize(query));
    const confident =
      !!top && top.score >= this.opts.minScore && top.coverage >= this.opts.minCoverage;

    if (!confident) {
      if (!domain)
        return done('out_of_scope', T[locale].outOfScope, {
          flags: { out_of_scope: true },
          quickReplies: QUICK[locale],
        });
      return done('unknown', T[locale].unknown, {
        flags: { low_confidence: true },
        actions: [callbackAction],
        quickReplies: QUICK[locale].slice(0, 2),
      });
    }

    const keep = hits.filter((h) => h.score >= top.score * 0.45).slice(0, 3);
    // A named product, lender or place we hold no record of must not be answered with some other product's figures.
    const stranger = unknownEntity(
      text,
      keep.map((h) => `${h.chunk.title ?? ''} ${h.chunk.text}`).join(' '),
    );
    if (stranger)
      return done('unknown', T[locale].unknown, {
        flags: { low_confidence: true, entity_not_found: true },
        actions: [callbackAction],
        quickReplies: QUICK[locale].slice(0, 2),
      });
    const grounding: GroundingChunk[] = keep.map((h, i) => ({
      ref: `S${i + 1}`,
      title: sanitizeUntrusted(h.chunk.title ?? ''),
      url: h.chunk.url,
      text: sanitizeUntrusted(h.chunk.text),
      kind: h.chunk.sourceKind,
    }));
    const allowed = grounding.map((g) => `${g.title} ${g.text}`);

    let raw: string;
    let model: string;
    let simulated: boolean;
    let tokensIn = 0;
    let tokensOut = 0;
    const flags: Record<string, unknown> = {};
    if (!input.budgetOk) {
      raw = composeExtractive(text, grounding, locale);
      model = 'extractive-fallback';
      simulated = false;
      flags.budget_exhausted = true;
    } else {
      try {
        const history = input.history.slice(-6);
        const res = await this.llm.complete({
          system: this.opts.englishOnly ? SYSTEM_PROMPT_EN : SYSTEM_PROMPT,
          messages: [
            ...history.map((h) => ({ role: h.role, content: h.content })),
            { role: 'user', content: `${buildSourcesBlock(grounding)}\n\nQuestion: ${text}` },
          ],
          maxTokens: this.opts.maxOutputTokens,
          grounding,
          question: text,
          locale,
        });
        raw = res.text;
        model = res.model;
        simulated = res.simulated;
        tokensIn = res.inputTokens;
        tokensOut = res.outputTokens;
      } catch (e) {
        if (!(e instanceof LlmUnavailableError)) throw e;
        raw = composeExtractive(text, grounding, locale);
        model = 'extractive-fallback';
        simulated = false;
        flags.llm_unavailable = true;
      }
    }

    const support = [...allowed, text, ...input.history.map((h) => h.content)];
    let f = filterOutput(raw, support, locale);
    // A verbatim (extractive) answer is only blocked as a whole when nothing usable is left without the bad lines.
    if (f.blocked && (simulated || model === 'extractive-fallback')) {
      const kept = dropViolatingLines(raw);
      if (kept !== raw && /\[S\d+\]/.test(kept)) {
        const again = filterOutput(kept, support, locale);
        if (!again.blocked) f = { ...again, flags: { ...again.flags, lines_dropped: true } };
      }
    }
    Object.assign(flags, f.flags);
    if (f.notInSources)
      return done('unknown', f.text, {
        flags,
        actions: [callbackAction],
        model,
        simulated,
        tokensIn,
        tokensOut,
      });
    if (f.blocked)
      return done('filtered', f.text, {
        flags,
        actions: [callbackAction],
        model,
        simulated,
        tokensIn,
        tokensOut,
        allowedSources: allowed,
      });

    let answer = f.text;
    // Figures from a product page must travel with their source and date.
    const figures = /[%₹]/.test(answer);
    if (figures && !/\bas of\b|\bसे\b.*\bतक\b/i.test(answer)) {
      const src = grounding
        .map((g) => g.text.split(/(?<=[.!?])\s+/).find((x) => /^Source:/i.test(x)))
        .find(Boolean);
      if (src) answer += `\n${src}`;
    }
    if (
      REGULATED_TOPIC.test(`${text} ${answer}`) &&
      !/not (?:financial|insurance|legal)? ?(?:or )?(?:legal )?advice/i.test(answer)
    )
      answer += `\n\n${T[locale].regulated}`;

    const cited = new Set([...answer.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1])));
    const used = grounding.filter((_, i) => cited.has(i + 1));
    const cites = (used.length ? used : grounding.slice(0, 2)).filter((g) => g.url);
    return done('answer', answer, {
      citations: cites.map((g) => ({
        kind: g.kind,
        id: keep[grounding.indexOf(g)]!.chunk.sourceId,
        url: g.url!,
        title: g.title,
        ref: g.ref,
      })),
      flags,
      model,
      simulated,
      tokensIn,
      tokensOut,
      allowedSources: allowed,
      quickReplies: QUICK[locale].slice(0, 3),
    });
  }
}
