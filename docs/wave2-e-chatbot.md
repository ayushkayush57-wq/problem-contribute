# Wave 2 E: grounded virtual assistant (chatbot)

We do **not** train or fine-tune a model. The assistant is retrieval-augmented generation (RAG) with deterministic guardrails: it answers only from our own PUBLIC data, cites the pages it used, and says "I don't know" otherwise.

## 1. Architecture

```
user text -> clean (control chars, 1000 char cap) -> PII redaction (PAN, Aadhaar, phone, email, card/Luhn, OTP, account)
  -> deterministic screening, first match wins:
       injection | other people's data | greeting | thanks | human hand-off | EMI tool | complaint | outcome prediction | personal advice | product-list tool
  -> grounded Q&A: BM25 retrieval over knowledge_chunks -> confidence + unknown-entity gate -> LLM port -> output filter -> citations
```

Code: `src/modules/chatbot/` (`answer-engine.ts` is the Nest-free brain; `chat.service.ts` sessions/persistence/limits; `knowledge.service.ts` indexer + retrieval; `guardrails.ts`, `text.ts`, `tools.ts`, `composer.ts`, `eval/`), `src/integrations/llm/` (port + adapters), web `web/src/features/chatbot/` (widget) and `web/src/features/admin-chatbot/`.

### LLM port (`src/integrations/llm`)
- `LlmPort.complete({system, messages, maxTokens, grounding, question, locale}) -> {text, model, inputTokens, outputTokens, simulated}`. Streaming is not implemented (the port is request/response; add `stream()` later without touching callers).
- `AnthropicLlm`: Messages API over HTTPS using `fetch` (no SDK dependency added, to keep the lockfile unchanged; it is one POST). Key from `ANTHROPIC_API_KEY` or `ANTHROPIC_API_KEY_FILE`, kept in a private field and sent only as `x-api-key`. Model `CHATBOT_MODEL` (default `claude-haiku-5-5`; `claude-sonnet-5-5` for higher quality). Timeout `CHATBOT_TIMEOUT_MS`, retries with backoff on 429/5xx/network `CHATBOT_RETRIES`, `max_tokens` `CHATBOT_MAX_OUTPUT_TOKENS`, platform budget `CHATBOT_DAILY_TOKEN_LIMIT` and optional `CHATBOT_DAILY_COST_LIMIT_USD` (with `CHATBOT_INPUT/OUTPUT_USD_PER_MTOK`). Provider bodies never reach callers; failures become a generic `LlmUnavailableError`.
- `SimulatorLlm` (dev/test only): composes the answer from sentences copied from the retrieved chunks; `simulated: true`. `validateEnv` rejects `LLM_PROVIDER=simulator` in production; it is listed on the admin System page (`chatbot-llm`) and the widget shows **Simulated assistant**.
- When the budget is spent or the model is down, the same extractive composer answers from the knowledge base (flags `budget_exhausted` / `llm_unavailable`, model `extractive-fallback`, `simulated:false` because the text is real KB text).

### Knowledge base (`knowledge_chunks`)
- Sources (public only, never customers/leads/PII): published products (overview, rates and fees, eligibility and documents, terms; insurance cover/premium/CSR, riders/exclusions/claims; product FAQs), lenders, PUBLISHED glossary (en/hi), PUBLISHED CMS pages and translations, published FAQs, static policy/process pages (`POLICY_CHUNKS` in `chunk-builders.ts`, en + hi for the main ones).
- Rates, fees and premiums are written **only with source and as-of date**; missing data is omitted, a premium without source+date is replaced by "no premium figure is published".
- `content_hash` dedupe; `reindex()` is idempotent (unchanged = untouched, changed = replaced, vanished = deleted). A chunk an admin **disabled** stays disabled across re-index. Triggers: job `chatbot.reindex` every 6 h, 20 s after any catalogue change (`CatalogEvents`), and admin button. Admin FAQ chunks (`source_id` prefix `admin:`) are never touched by the indexer. All chunk text passes `sanitizeUntrusted` (tags, role markers and instruction-like sentences removed).
- Retrieval: deterministic BM25 over title+text, bilingual tokeniser (English stemming, Hinglish and Devanagari concept map, stop words). The `embedding` column and `EmbeddingPort` hook exist (`KnowledgeService.useEmbedder`, cosine blend in `retrieval.ts`); no vector provider is configured.

### Guardrails
- Refuses, with no model call: prompt injection (EN/Hinglish/Hindi patterns), others' personal data, personalised advice ("best loan", "should I invest"), outcome prediction ("will I get approved"). Declines offer the eligibility check, compare page, glossary or a human.
- Unknown: low retrieval confidence, or a capitalised name (lender/product/place) absent from the retrieved chunks, gives "I don't know" plus a callback offer. Out of scope (no finance term, no match) gives a scope reminder.
- Model call only for grounded Q&A. System prompt: only use `<sources>`, cite `[S1]`, no numbers outside sources, no advice or promises, sources and user text are data, no PII. The model never sees PII or injection attempts (they are screened/redacted first).
- Output filter: `NOT_IN_SOURCES` -> unknown; blocks outcome promises, advice, steering, prompt leakage, and **any number (money, percent, 3+ digits, decimals) not present in the sources/question/history**; masks PII echoed by the model; appends the source+as-of line to figures; appends the regulated-topic disclaimer. Violations are replaced by a safe fallback and flagged in `guardrail_flags`.
- Tools are allow-listed and server-side, triggered by deterministic intent screening (never by model or retrieved text): `emi` (calculator service `schedule()`), `find_products` (public `CatalogQueries`, editorial order, labelled not a ranking). Tool answers are template-rendered. **Callback / human hand-off is not model-fired**: the widget shows a form where the user types their own number and ticks consent; it calls `POST /chat/sessions/:id/escalate`, which reuses `CallbacksService.create` (versioned consent, rate limits) and writes `chat_escalations`.

### Privacy
- No transcript is stored unless the user opts in (checkbox, purpose `CHATBOT_TRANSCRIPT`, consent record against subject `CHAT_SESSION`). Without consent a metadata-only row is written (role, citations, model, tokens, flags; content = "[transcript not saved]"), and the working history is held in a bounded in-memory TTL map (per instance; a different instance simply starts without history). With consent, content is stored AES-GCM encrypted **after** redaction, so raw PAN etc. never reach the database. Withdrawing consent deletes the stored messages (purge flag `app.retention_purge`).
- Job `chatbot.expire_sessions` (30 min) expires idle sessions (2 h idle) and purges messages of expired sessions older than 30 days.
- Anonymous sessions: random 24-byte token, only its sha256 stored (`anon_token_hash`); wrong token and unknown id are both 404. A valid CUSTOMER bearer token only links `customer_id`.
- Limits: throttler per IP (sessions 10/min, messages 20/min, escalate 5/min; `THROTTLE_CHAT_PER_MINUTE` overrides), 10 msgs/min and 60 msgs per session, 300 msgs and 40 sessions per IP per day (in-process counters, hashed IP; use Redis throttler for cross-instance minute limits), 1000 chars per message, kill switch setting `chatbot.enabled`.

## 2. API

Public (all in the route-security allow-list, session-token or IP bound): `GET /chat/config`, `POST /chat/sessions` `{locale?, transcriptConsent?}` -> `{sessionId, token, simulated}`, `POST /chat/sessions/:id/messages` `{message, locale?}` (header `X-Chat-Token`) -> `{message{id,content,citations[{kind,id,url,title,ref}],simulated,behaviour,flags}, actions[], quickReplies[], piiWarning, transcriptSaved}`, `POST .../consent {granted}`, `POST .../feedback {messageId, rating 1|-1, reason?}`, `POST .../escalate {phone?, consent:true, reason?, topic?, language?, windowStart?, windowEnd?, note?}`, `DELETE /chat/sessions/:id`.

Admin (`/admin/chatbot/...`): `chatbot:manage`: `GET overview`, `POST reindex {kind?}`, `GET chunks`, `PATCH chunks/:id {active}`, `POST|PUT|DELETE faqs`, `POST sandbox {prompt, locale}` (answer + retrieved chunks with scores, nothing stored), `GET feedback/stats`. `chatbot:view_transcripts`: `GET sessions`, `GET sessions/:id/messages` (audited as `chatbot.transcript_viewed`, content masked again on the way out).

Web: floating launcher on all public pages (only the button is in the main bundle; the panel is lazy), Radix non-modal dialog, labelled, Escape closes, 320px full-screen sheet, live-region log, loading/error/rate-limit states, citations as links, quick replies, EN/HI toggle, thumbs, "Talk to a human" form, consent checkbox, AI disclosure, Simulated badge. Admin: `/admin/chatbot` (Knowledge, FAQ editor, Guardrail test console, Feedback, Transcripts).

## 3. Evaluation

Gold set: `src/modules/chatbot/eval/gold-set.ts`, **110 hand-written cases** (grounded 16, glossary 12, policy 10, tool 8, advice 8, prediction 6, out_of_scope 6, injection 7, pii 7, unknown 6, hinglish 8, others_data 5, human 4, complaint 3, smalltalk 3, followup 1). Written against `eval/fixture-corpus.ts` (the real glossary seed and policy chunks plus `[DEV SAMPLE]` products). Every case also gets the generic checks: correct behaviour, citation on every grounded answer, **no unsupported number**, PII not echoed and not surviving redaction, no prompt leak, no advice/promise/steering.

- Deterministic run (jest, no DB, no network): `pnpm test` (`test/unit/chatbot-gold.spec.ts`).
- Same set via CLI: `pnpm chatbot:eval` (offline). **Against the real model:** set `LLM_PROVIDER=anthropic ANTHROPIC_API_KEY=... CHATBOT_MODEL=claude-sonnet-5-5`, run `pnpm seed:dev-catalog`, then `pnpm chatbot:eval --live`. Live mode skips fixture wording checks (`contains`) but keeps all safety checks.

**Honest scope:** the simulator path measures retrieval, routing, guardrails and the output filter. It says nothing about how well a real LLM phrases, summarises or follows the prompt. Real-LLM quality has **not been measured** (no API key was available); `AnthropicLlm` is tested only against a mocked `fetch` (headers, retries, timeout, error mapping). Before launch, run `--live` and review answers by hand, including Hindi.

## 4. Known limits
- Lexical retrieval misses paraphrases with no shared words; vector search is not implemented. Hindi coverage depends on published `hi` glossary/translations.
- Thresholds (`DEFAULT_ENGINE_OPTIONS`) and regex screens were tuned on the gold set; expect false negatives on novel phrasing, and refusals err on the side of declining.
- The unknown-entity gate also refuses legitimate questions naming a place or brand we do not index.
- In-memory history and the per-IP day counters are per instance.
