# Port analysis (step 0)

Status: read-only analysis of the repo at commit c158d0d plus the uncommitted frontend redesign. Counts below were queried from the local dev database (`fin_dev`, container `fin-schema-pg`) on 2026-11-21. Nothing here was assumed from the brief.

## 0. Read this first: the brief and this repo differ

The brief describes a credit-card site on Next.js and MongoDB ("Mongo Map", `dynamicParams`, raw `updateOne`, build fetch-cache). This repository is a different stack:

| Brief assumes | This repo has |
|---|---|
| Next.js (SSR, `dynamicParams`, fetch cache) | React 19 + Vite 8 SPA, react-router 7. Pre-render script exists (`web/scripts/prerender.mjs`) but is not enabled in the Docker build (docs/ssr-decision.md) |
| MongoDB / Mongoose (Map fields, raw `updateOne`) | PostgreSQL 16 + Prisma 7 (148 models). JSON columns are `extra`, `category_details`, `add_ons`, `faqs` |
| Credit cards as the product | 20 product categories: 11 loan, 8 insurance, plus `credit_card` (3 products, no detail table) |
| A catalogue to fill from scratch | A working catalogue, but every row is dev sample data (see section 3) |

Consequence: the 16 landmines apply differently. Section 8 sorts them into applies / does not apply. The brief gives only the titles of the 16, not the detail, so I cannot confirm any of them against code I have not seen. I will only claim what I can check here.

## 1. Stack

- Backend: NestJS 11, Prisma 7, Postgres. 602 API operations (docs/api/openapi.json). Modules (src/modules): access-control, advisor, analytics, application-journey, applications, approvals, audit, auth, calculators, campaigns, chatbot, cms, co-applicant, commissions, comparisons, consent, credit, customers, cx, dashboard, discovery, eligibility, employer-verification, erasure, exports, feature-flags, fraud, glossary, health, imports, insurance-quotes, leads, locker, notifications, ops, partner-portal, partners, payouts, postbacks, product-analytics, products, publishers, rates, retention, settings, support, tracking, users, vault, webhooks.
- Auth: staff password plus MFA (dev flag `DEV_STAFF_PASSWORD_ONLY` skips it, refused in production), step-up MFA on sensitive actions, RBAC with permission strings (`campaigns:approve` etc.), maker-checker approvals, hash-chained audit log.
- Frontend: 242 `.tsx` files in `web/src`; admin = 60 pages in 9 sidebar groups (`web/src/app/layouts/adminNav.ts`).
- Integrations (src/integrations): credit, insurance-quotes, kyc, llm, messaging, ocr, sms. All are simulators in dev (`simulated: true`, refused in production by `validateEnv`). No real vendor is connected.

## 2. Admin screens today (60 pages, 9 groups)

Overview, Catalog, Customers & leads, Growth, Partner operations, Finance, Content & SEO, Operations, Security. Full per-page flows: docs/Fincaploan-Admin-Panel-Flows.pdf.

Existing in the brief's sense: Catalogue (products list/edit/workflow, import, export, categories, partners, lender profile), Offers (campaigns, creatives, landing pages, participants, links, commission rules), Partners (partner portal, feeds, SLA, invoices, statements, API keys), Applications and Leads (CRM, dedupe, risk signals), Payouts, Pages (CMS content, FAQs, redirects, glossary, translations, rates admin), Reviews, Analytics, System (flags, audit, consent versions, approvals).

## 3. Product data, real fill rates (dev DB)

Products: 75, all `PUBLISHED`, all `data_source = 'DEV SAMPLE DATA - not real provider terms'`. Names are prefixed `[DEV SAMPLE]`. Per category: 3 (6 for car, health, term, travel and two-wheeler insurance). Partners: 11.

Product-level (of 75): summary 75, description 60, benefits 60, last_verified_at 75, faqs 60, documents_required 60, **meta_title 0, meta_description 0, partner_apply_url 0**.

Related tables: loan_product_fees 180, loan_rate_slabs 99, **product_eligibility_rules 0**, insurance_riders 60, insurer_stats 8, **product_attributes 0**.

Loan details (33 rows). Filled 33/33: loan_type, amount min/max, rate min/max, apr, tenure min/max, processing fee bps min/max, age min/max, employment_types, apr min/max, kfs_url, sample_agreement_url, prepayment_policy, category_details. Partial: rate_type 24, max_ltv 21, digital_process 21, benchmark 15, instant 15, expected_tat_hours 15, min_credit_score 9, min_monthly_income 6, foreclosure_charge_bps 6, min_business_vintage 6, top_up 6, balance_transfer_eligible 6, disbursal_hours 3, max_age_at_maturity 3, min_turnover 3, moratorium 3. **Zero filled:** other_charges, supported_cities, repayment_frequency, prepayment_terms, foreclosure_terms, eligibility_notes, employer_categories, min_age_at_maturity, min_score_band, min_work_experience_months, part_payment_rules, pre_approved_available, segment_flags, spread_bps, extra.

Insurance details (42 rows). Filled 42/42: policy_type only. Cover min/max and entry age 33, free_look_days 33, premium_* / exclusions / add_ons / claim_process / renewal_terms / brochure / policy_wording / category_details 27, claim_settlement_ratio 21 (with csr_source and csr_year 21), idv 12, ncb 12, waiting_period_days 9, term years 9. **Zero filled:** deductible, solvency_ratio, extra.

"Not published" check (the zero rule): in the numeric eligibility columns, no row stores a literal 0 for min_credit_score, min_monthly_income, min_work_experience, min_business_vintage, min_turnover, waiting_period_days, claim_settlement_ratio or min_cover. Nulls are used for "unknown". `copay_percent = 0` appears on 2 insurance rows; 0 co-pay is a legitimate value, so that is not a violation but should be confirmed per row.

Caveat: these are fill rates of sample data, not of real provider data. They say how complete the schema can be filled by the importers, not how complete the real catalogue is. The real catalogue is 0 rows.

## 4. Lead flow

Lead (+ events, notes, follow-ups, assignment, workflow transitions, partner submissions, dedupe groups, fingerprints, risk signals, next action) -> Application (+ events, documents, info requests) -> Commission/Ledger -> Payout. Leads in dev DB: 0. Applications run through application-journey with simulated KYC, e-sign and mandate vendors.

## 5. Partner and money state

Partners 11 (all sample). Publishers 0, campaigns 0. Models exist for campaigns, advertisers (partners), publishers, tracking links, promo codes, click/attribution/conversion, commission rules, ledger, payout profiles/requests/batches/transactions, postbacks, partner users, API keys, SLA policies, invoices, statements, RateFeedRun. Partner network API is not connected to any real network; treat it as read-only until proven (matches the brief).

## 6. SEO state

Present: ContentPage + ContentRevision + Author + Redirect + Faq + ContentTranslation + GlossaryTerm models; 0 content pages, 0 redirects, 0 FAQs in dev DB; meta title/description empty on all 75 products; admin-seo UI has only Glossary, Lender pages, Rates admin and Translations; sitemap/robots handling exists in discovery and cms services.
Absent (no code found): crawler, issues list, broken-link checker, index coverage, PageSpeed, keyword research/rank tracking, competitor tracking, content-sheet import/export with diff, meta writer, internal-link inserter, SEO jobs/cron, figure-drift passes. The whole section 4 of the brief is new work, not a port.

## 7. Gaps

Blocking (cannot be built honestly without an input from the owner):
1. Real provider data. 75 sample products only. Every regulated figure needs a source URL; none can be invented.
2. Real vendor credentials (SMS, KYC, credit bureau, e-sign, LLM, PageSpeed, search-console, keyword/competitor data source). Each is a simulator today.
3. A decision on the stack mismatch (section 0): port the concepts into this NestJS/Prisma/Vite app (my assumption), or build a separate Next.js/Mongo app.
4. Consent/legal wording for the apply/quote gate (name+email capture, device-once rule).

Assumptions I would make if told to proceed:
- Port concepts into the existing app; reuse existing modules rather than adding a second backend.
- "Not published" becomes `NULL` plus an explicit `notPublished` marker in provenance; engines must treat `NULL` as unknown, never 0.
- Provenance per field lives in `ProductAttribute` (key, source, verifiedAt) with colon-separated keys, not dots.
- Existing RBAC, audit and approvals are reused for every new admin action.

## 8. The 16 landmines, as far as they apply here

Titles only, from the brief. Not verified against code unless noted.

| Landmine | Applies here? |
|---|---|
| payload-vs-timeout (empty catalogue invisible in logs) | Yes in principle. Check list endpoints return explicit errors on timeout |
| memoise (18.1s to 0.026s) | Unknown; no profiling done. Per-category stats are the likely candidate |
| silent pagination cap | Yes; list endpoints cap page size. Needs a check per endpoint |
| projection ate a UI field | Yes (Prisma `select`); the lead detail bug fixed in commit 6ba6c1c was this class |
| build fetch-cache | No (no Next.js) |
| 2-day-old process | Yes; I met this today (leaked vite and a stale API) |
| partial build = 502 | Yes for Docker deploys; the build must be atomic |
| Map dot keys | No (no Mongo). Analogue: JSON keys in `extra`/`category_details` and `ProductAttribute.key` |
| raw updateOne without defaults | No (Prisma applies defaults). Analogue: raw SQL in imports |
| default-false isActive | Check `enabled` on Product (default true) |
| isFeatured forcing | Not present as a field; featured order uses `sortOrder` |
| dynamicParams 404 | No |
| comma-join / comma-split shredding | Yes; CSV import of array columns (`loan-import.ts`, `insurance-import.ts`) |
| percentage-inside-number regex | Yes; import parsing of rates and fees |
| paged walk skipping ids | Yes; any offset pagination over a changing table |
| inventing regulated figures | Yes; the most important rule |

## 9. Verification state of the frontend redesign

Run today after the redesign: `tsc -b` clean, `eslint src` clean, `vitest` 275/275. A Playwright overflow check at 1440px and 390px found no horizontal overflow on `/`, `/products`, `/calculators`, `/login`, `/admin/login`. The full e2e suite was still running when this document was written; its result is not included here.

---

## Phase 0 facts (2026-11-21), each with the proof

Decision recorded: extend this app (NestJS + Postgres + Vite). Not rebuilt.

| Question | Answer | Proof |
|---|---|---|
| Public routes: SSR, prerendered or SPA? | **Client-rendered SPA.** Build-time prerender exists (`web/scripts/prerender.mjs`, nginx `try_files $uri $uri/index.html /index.html`) but is **not run** in the Docker build. A deployed image today serves the empty SPA shell to crawlers. | `web/Dockerfile` line 14 is `RUN pnpm build` only; `grep prerender web/Dockerfile` returns nothing; `docs/ssr-decision.md` ("Ship option C ... opt-in") |
| Consequence for the SEO phase | Per Decision 1, the first SEO task is the rendering model: turn the prerender on for product, lender/insurer, category and landing routes, with a freshness story for new rows | this table |
| New product after deploy | Missing from prerendered output until the next prerender run; falls back to the SPA shell (still works, but with no server-side title/meta). Must be documented and scheduled | `web/nginx.conf.template` lines 36-37 |
| ORM and migrations | Prisma 7, 17 checked-in migrations, deploy via `prisma migrate deploy` (Docker target `tools`). No `synchronize` and no `db push` anywhere in `src`/`package.json`/`Dockerfile` | `ls prisma/migrations \| wc -l` = 17; grep for `synchronize` and `db push` found nothing outside generated code |
| Where public page copy lives | Articles/pages: `ContentPage` table (0 rows in dev). Product copy: `Product` columns (summary, description, benefits, faqs, meta_title, meta_description). UI chrome strings: React components under `web/src/features/public`. Sitemap: `GET /sitemap.xml` built from `content.sitemapEntries()` + `discovery.sitemapEntries()` | `src/modules/cms/cms.controller.ts:556-562` |
| Search Console and PageSpeed access | **None configured.** No env var, service or key for either in `src`, `web/src` or `.env.example`. Phase 7 PageSpeed/GSC work will be built behind a key setting and will be unverified against the real API until a key is supplied | `grep -riE "pagespeed\|search_console\|gsc"` over `src web/src .env.example` returned nothing |
| GA4 | **None.** No `gtag`/`G-` measurement id. First-party analytics only (`AnalyticsEvent`, `AnalyticsDaily`, `web/src/lib/analytics.ts` posting to `/api/v1/events`) | grep for `gtag`/`GA4` returned nothing |
| Build, deploy, restart | Docker: root `Dockerfile` (stages base, build, tools, runtime), runtime `CMD node dist/main.js`, worker same image with `node dist/worker.js`; `docker-compose.yml` services postgres, redis, migrate, api, worker. Web is a separate nginx image (`web/Dockerfile`). Healthcheck `/api/v1/health/live` | `Dockerfile`, `docker-compose.yml`, `web/Dockerfile` |
| Cache headers on API responses | No `Cache-Control`/`s-maxage` set in `src` (to be checked per route in Phase 1) | grep returned nothing |

## Baseline after the redesign (recorded before phase 1)

- Frontend checks: `tsc -b` clean, `eslint src` clean, vitest 275/275.
- Full Playwright run (`/tmp/e2e-redesign.log`): group `core` finished with 54 passed, 1 failed (the failing test is identified in the Phase 1 commit notes). Remaining groups were still running when this was written.

---

## Phase 2: domain mapping and column specifications

### Mapping table (used in code, URLs and copy)

| Reference (credit card) | Loans | Insurance | Where it is stored |
|---|---|---|---|
| Card | Loan product (home, personal, business, LAP, gold, education, car, two-wheeler, balance transfer) | Policy/plan (term, health, motor, travel, home, personal accident, critical illness, savings) | `Product` + `LoanProductDetails` / `InsuranceProductDetails` |
| Bank / issuer | Lender (bank, NBFC, HFC, fintech) | Insurer (IRDAI-registered) | `Partner` (`lender_kind`, `rbi_licence_no`, `irdai_reg_no`) |
| Category | Loan type | Policy type | `ProductCategory` (`key`, `vertical`) |
| Fees | Interest band, processing fee, prepayment/foreclosure, part-payment, legal/valuation | Premium (age band, sum insured, term), GST, loading, rider premium | `LoanProductDetails.*Bps`, `LoanProductFee` rows, `LoanRateSlab`; `InsuranceProductDetails.premium*` (**age-band premium table: no equivalent, gap**) |
| Rewards | Rate concession, top-up, balance transfer | Riders, add-ons, NCB, restoration | `LoanProductDetails.topUpAvailable`, `balanceTransferEligible` (**rate concession: no equivalent, gap**); `InsuranceRider`, `ncbBps`, `restorationBenefit` |
| Eligibility | Age, income, employment, bureau score, FOIR, vintage, LTV | Entry/exit age, waiting periods, room-rent cap, IDV | typed columns on the two detail tables plus `ProductEligibilityRule.rule` JSON. FOIR is applied by the eligibility engine, not stored per product |
| Lounge / forex | dropped | dropped | no such field exists |
| Apply link | Lender hand-off | Insurer hand-off | `Product.partnerApplyUrl` (set on 0 of 75 sample rows) |

Regulated-data rule, as implemented in the specs: every numeric column carries `regulated: true`; claim-settlement, incurred-claim, solvency and persistency columns also carry `needsYear: true`. "Not published" is `NULL`; no spec example ever shows `0` as a placeholder.

### Specification files

`src/modules/catalog-data/column-specs/`: `loan.copy.ts`, `loan.structured.ts`, `insurance.copy.ts`, `insurance.structured.ts`, plus `shared.ts` (product-level columns), `structured.ts` (derives columns from the existing `category-schemas.ts` registry, so the two cannot disagree), `read-map.ts` (generated), `types.ts`, `index.ts`.

Design decisions:
- The copy sheet holds text, textarea, FAQ and prose-list columns; the structured sheet holds numbers, flags, enums, dates, urls and row sets (fee schedule, riders). The split is by column type.
- `publicRead` comes from a literal scan of source (`scripts/column-read-map.ts`): a field is "read" if its name occurs in public web code, a decision engine, the public serializer, the Apply redirect or the chatbot builder. A unit test re-runs the scan, so the committed map cannot go stale. Limit: a field read only through a dynamic key would not be seen; `categoryDetails` fields are treated as page-read because the product page renders every described one generically.
- "Verdict & USPs" has no home in the schema. `verdict`, `bestFor` and `watchOut` are stored as `ProductAttribute` rows (`copy:verdict` ...) and are **not scored** (`publicRead: false`) until a public page renders them.
- Provenance key convention: `<group>:<field>` with a colon (`fees:minRateBps`, `gives:categoryDetails:...`). Never a dot.

### Counts per group (real output of `scripts/column-spec-report.ts`)

Total columns / scored columns:

| Group | personal_loan | home_loan | gold_loan | health_ins. | term_ins. | car_ins. |
|---|---|---|---|---|---|---|
| Identity | 5 / 5 | 5 / 5 | 5 / 5 | 5 / 5 | 5 / 5 | 5 / 5 |
| Fees & rates | 23 / 23 | 25 / 25 | 24 / 24 | 10 / 10 | 10 / 10 | 10 / 10 |
| What the product gives | 14 / 14 | 18 / 18 | 15 / 15 | 43 / 43 | 22 / 22 | 24 / 24 |
| Eligibility & documents | 16 / 16 | 16 / 16 | 15 / 15 | 1 / 1 | 1 / 1 | 1 / 1 |
| Verdict & USPs | 3 / 0 | 3 / 0 | 3 / 0 | 8 / 5 | 8 / 5 | 8 / 5 |
| Questions | 1 / 1 | 1 / 1 | 1 / 1 | 1 / 1 | 1 / 1 | 1 / 1 |
| Page & SEO | 3 / 2 | 3 / 2 | 3 / 2 | 3 / 2 | 3 / 2 | 3 / 2 |
| Page body | 2 / 2 | 2 / 2 | 2 / 2 | 2 / 2 | 2 / 2 | 2 / 2 |
| **All** | 67 / 63 | 73 / 69 | 68 / 64 | 73 / 69 | 52 / 48 | 54 / 50 |

All 20 categories are covered by `test/unit/column-specs.spec.ts` (101 tests): unique keys, valid groups, every column mapped to an existing entity field, no dot in a provenance key, read map not stale.

Open question: "scored" is 92 to 95 percent of columns, which is high because the literal scan counts a field as read if any public code, engine or the chatbot mentions it. That is a ceiling, not proof that every page shows the value. Phase 3 should score a field on whether the *public API actually returns a non-null value the page renders*; this needs a rendered-page check that does not exist yet.

---

## Phase 3: completeness engine, Fill in fields, workbook, audit, change log

Built in `src/modules/catalog-data` (backend) and `web/src/features/admin-catalog` (screens), under the existing `products:view` / `products:edit` permissions.

| Capability | Endpoint | Screen |
|---|---|---|
| Score per product, per group, catalogue and per-category average | `GET /admin/product-data/completeness` | Fill in fields (left list, lowest first) |
| Per-field rows with value, filled, source, example | `GET /admin/product-data/products/:id/fields` | Fill in fields (editor) |
| One-field save with source and optimistic version check | `PATCH /admin/product-data/products/:id/field` | Fill in fields |
| Impact of editing a field on public pages | `GET .../products/:id/impact?key=` | "Impact" button per field |
| Workbook template / export, dry-run and apply import | `GET .../workbook/template`, `POST .../workbook/import` | Workbook |
| Data audit (8 rules) | `GET /admin/product-data/audit` | Data audit |
| Field change log with before/after | `GET /admin/product-data/changes` | Change log |

Rules that are enforced by code, not by convention:
- A numeric column refuses `0` unless the field legitimately takes it (`zeroOk`: nil foreclosure charge, no co-pay, newborn entry age...). Blank means "not published".
- A regulated figure needs a source URL on save (and a year for claim-settlement, solvency, incurred-claim). A sample product may carry a note instead, because its figures are invented.
- Provenance is stored in `products.field_sources` (JSONB, GIN index), keyed `group:field` with a colon.
- Lists split on newlines, never commas. FAQs are `question | answer` lines.
- Editing is allowed only on DRAFT / IN_REVIEW products, the same rule as the full editor (any edit sends the product back to DRAFT, and the submitter cannot publish their own). A published product shows a "Revise to edit" confirmation: it is withdrawn from public pages until published again.
- The workbook import is one transaction: a dry run executes the real writes and rolls them back, so it validates exactly what apply would do; any error at all refuses the whole upload. An empty cell leaves a field unchanged; `[clear]` records "not published".
- A save that would create a contradiction (minimum above maximum, APR below the lowest rate) is rejected and rolled back.
- Scores are memoised for 15 seconds and busted on any catalogue write; the catalogue is read in keyset pages of 200.

Not done in this phase (stated, not hidden):
- Fee-schedule rows (`LoanProductFee`) are not editable in Fill in fields or the workbook; they stay in the full product editor. Rider rows are editable in Fill in fields but not in the workbook.
- The impact view lists pages by what a field's readers are (page, engine, chatbot). It does not render the public page to confirm the value appears.
- Per-field saves bump the product version and write an audit row (before/after) but do not write a full `ProductRevision` snapshot each time; revisions still come from the full editor.
- No integration test drives the endpoints against a database in CI yet; they were exercised by hand (below) and by 15 unit tests on scoring, codec and audit rules.

### Acceptance check (real run, dev database)

Product: `[DEV SAMPLE] Aster Trip Guard` (travel insurance), brought from 25% to 100% through the endpoints the panel uses, plus the panel itself for the revise and a field save.

- Start: 25% (13 of 51 scored fields). Catalogue average 62%.
- Revise: PUBLISHED to DRAFT (confirmation in the UI).
- Refused as designed: `0` for minimum cover ("0 is not accepted..."), and a cover figure without a source ("A regulated figure needs a source URL").
- One field with a sample note: 27%.
- Workbook dry run of the filled sheet: 36 changes, 0 errors, and the score stayed at 27% afterwards (a dry run writes nothing).
- Workbook apply: 36 changes, score 80%. Nine category-detail fields did not stick: a bug where several keys of the same JSON column were written in turn from the original value, so only the last survived. Fixed (the in-memory product is updated after each key); re-applied: 9 changes, no errors.
- Riders through the field editor: 100% (51 of 51). Catalogue average 63%.
- Round trip: exporting `travel_insurance` with data and importing it unchanged gave 0 changes, 0 errors.
- Audit after the run: 0 contradictions, 0 out-of-band rates, 0 zeros-as-unknown, 1,006 unsourced regulated figures (every sample figure; expected), 14 missing document links.

Honest caveat on the acceptance product: every value added is invented and labelled `DEV SAMPLE`. It proves the tooling, not the catalogue. The catalogue still has no real provider data.

---

## Phase 5: apply / quote gate, apply-clicks desk

### Finding that shaped the design

The public site had **no provider hand-off at all**: the product page offered "Enquire" (the lead form) and "Check eligibility", and `Product.partnerApplyUrl` was read by nothing (0 of 75 filled, and the completeness scan correctly scored it as unread). So this phase adds the hand-off rather than gating an existing one. A product shows "Continue to the lender / insurer" only when it has a `partnerApplyUrl`; the URL itself is never sent to the browser.

### How it works

1. `GET /apply/config?product=&deviceId=` says whether a hand-off exists and whether this device still has to give name and email. The server owns the consent wording and returns it.
2. Guest: the visitor fills name and email in a dialog; the consent line is printed as plain text directly above the button, with no checkbox (so none can be pre-ticked). `POST /apply/intent` stores the identity and returns a random token. Name and email are encrypted at rest; email has a blind index.
3. Signed-in customer: `POST /me/apply/intent`, nothing asked. A plain navigation carries no bearer token, so identity is registered ahead of the click and looked up server-side from the token.
4. The browser navigates to `/api/v1/go/<token>`. The server records the click (identity, device, IP, publisher and campaign stamped from the visitor's `fin_ref` click at click time) and answers 302 to the stored `partnerApplyUrl` with `fin_click=<our click id>` appended. The destination comes only from the product row, so it cannot be used as an open redirect.
5. Tracking never blocks the redirect: the click write is wrapped, a failure is logged, and the visitor is still redirected; an unknown or expired token redirects to the site. If registering the intent fails, the page says so once and offers "Continue without saving" (`/go/direct/:slug`, logged as `DIRECT`).
6. Partner-referred visitors get the same form; their `fin_ref` rides in the intent, not in the URL.
7. Withdrawal: `POST /apply/withdraw` (page: `/privacy/withdraw`) marks every identity for that email withdrawn, erases name and email, deletes pending tokens, and keeps the consent record (text, version, time) as proof. The answer is uniform whether or not the address was known.

### Consent record (Decision 3)

Stored with each guest identity: the exact text shown, `consentVersion`, timestamp, IP, user agent, and the product and provider in context. The wording is pinned by hash in `test/unit/apply-consent.spec.ts`: changing the text without bumping `APPLY_CONSENT_VERSION` fails the test. A form submitted against an older version is refused (`CONSENT_CHANGED`).

### Desk

`/admin/apply-clicks` (Applications section): per click the product and provider, applicant (account, or typed into the form, labelled), masked PAN from KYC when one exists, consent version/date/IP, the publisher and campaign that sent them, device, IP, outcome, conversion. New permissions: `apply:view` (name and email masked) and `apply:reveal` (full values and CSV; every unmasked view and export is audited). CSV cells that start with `= + - @` are neutralised.

### Real run (dev database, API with samples enabled, `partnerApplyUrl` set on one sample product)

- Guest: no name and email gave `409 GATE_REQUIRED`; stale wording gave `409 CONSENT_CHANGED`; with a name and email, `/go/<token>` answered `302 Location: https://lender.example/apply?src=fincaploan&fin_click=apc_zqchbpmvxs2vdk`; the same device then needed no gate.
- Signed-in customer (dev OTP): `POST /me/apply/intent` with no name or email; `GET /go/<token>` with no Authorization header answered `302 ... fin_click=apc_73g4xvv1rtkdli`.
- Desk, both rows: `applicantKind: account`, name Rohan Mehta, outcome REDIRECTED, device DESKTOP; and `applicantKind: form`, Asha Verma, asha.verma@example.com, consent v1 with IP 127.0.0.1 and the full text, device MOBILE, outcome REDIRECTED. The CSV export contains both rows.
- Browser (Playwright): the dialog shows the consent text as a paragraph above the button, 0 checkboxes; after submitting, the page landed on the provider URL with `fin_click` and no name or email in the URL; a second click on the same device went straight through.
- Stored identity: name and email are ciphertext, only the email hash is readable, the consent text, version 1, IP and user agent are present, and the product context is recorded.
- Tests: 19 unit tests (including "redirects even when saving the click fails") and 7 database-backed e2e tests (all pass).

### Not done, stated plainly

- **Lead capture fields.** The enquiry form still captures name, phone, email, city and amount only. Tenure, purpose, income, employment (loans) and cover, members, vehicle or property, existing policy (insurance) are not captured; `Lead` has no column for them. Not started.
- The Leads desk is the existing one (stages with history, assignment, notes, duplicate detection, CSV export through the exports module, hand-off to a partner). I reviewed that those exist; I did not change it.
- Conversion on an apply click (`convertedAt`) has a column and a desk badge but nothing sets it yet; matching a provider postback back to the click is Phase 6.
- The gate is only on the product detail page; the quote flow results page and product cards do not have the button yet.
- The real-click check used one sample product whose `partnerApplyUrl` I set to a placeholder (`lender.example`); no real provider URL is involved. The test rows (5 clicks, 3 identities) are left in the dev database.
- IP is stored in clear on the click and identity rows (the desk needs it). Retention and the privacy notice should say so; no purge job covers these tables yet.

---

## Phase 6: partner and money

### What already existed (read, not rebuilt)

Campaigns (create, approve with step-up, creatives, landing pages, participants), advertisers (these are the lenders and insurers in `Partner`), publishers (verification, status lifecycle), tracking links with QR, publisher click logging with campaign and publisher stamped on every `ClickEvent`, outbound publisher postbacks, conversions with reversal, commission rules and ledger, payout profiles, requests, batches and transactions, invoices and statements, partner users, API keys and SLA policies, a publisher portal, and a partner portal. None of that was changed.

### Added

1. **Provider postback matched back to the click.** `POST /webhooks/partners/:partnerPublicId/apply-clicks`, same HMAC scheme, replay window and event-id idempotency as the lead webhooks. Body: `eventId`, `clickId` (the `fin_click` id we append to the provider's URL), `type` CONVERTED or REVERSED, optional `amountMinor` and `reference`. A click that belongs to a different provider is `IGNORED` and gives no hint it exists; a repeated event id is `DUPLICATE`; a bad signature is 401. The desk shows converted, the amount, and reversed.
2. **Click stamping, proven.** The publisher's `fin_ref` rides in the apply intent; at click time the apply click row stores `publisherId`, `campaignId`, `trackingLinkId` and `clickRef` as columns, so a later edit to a campaign cannot rewrite what was stamped (tested by renaming the campaign afterwards).
3. **Payout disputes.** New `payout_disputes` table, a publisher portal page (raise, list, withdraw) and an admin Disputes page (list, take into review, decide). Permissions `disputes:view` (finance manager and approver) and `disputes:decide` (approver). Raising is limited to your own payouts and ten open disputes. **A decision records the outcome and a reason the publisher sees; it never writes the ledger** (tested: the ledger row count is unchanged). An upheld dispute is corrected by a commission adjustment, which keeps its own permission, step-up and maker-checker; the adjustment reference is noted on the dispute. The Today queue counts open disputes only for someone who can see them.

### Verification (real output)

`TEST_DATABASE_URL=...fin_test npx jest --selectProjects e2e --runInBand --testPathPatterns "apply-money"`:

```
Tests:       6 passed, 6 total
```

The six cover: stamping and desk display; a signed postback that applies, is idempotent, and is reversed; a bad signature (401) and another provider's click (IGNORED); a dispute raised, refused to a manager who may not decide, decided by an approver without touching the ledger, and refused a second decision (409); refusing someone else's payout; the Today count visible to finance and hidden from an auditor. Combined with the Phase 5 run, `apply.e2e-spec.ts` is 7 of 7.

### Not done

- **Link bundles** (a set of tracking links shared as one) do not exist and were not built.
- **Clicks to margin.** There is no report joining click, conversion, payout cost and margin. The apply click carries the conversion amount the provider reported; nothing computes margin.
- **Invoice disputes** are not covered; only payout and commission disputes.
- **Network API read-only rule.** No external affiliate network is integrated, so there is nothing to apply it to. The rule stays a design constraint.
- **Agreement lifecycle** exists as `PartnerContract` / `PublisherVerification`; I did not add expiry reminders or a renewal flow.
- The postback can only be exercised end to end by a provider that has a webhook secret configured; the dev database has none, so the proof above is the database-backed test, not a live provider.
- Phase 5's commit shipped two test files with TypeScript errors that `tsc` over `test/` would have caught (jest does not type-check them). They are fixed in this commit.

---

## Phase 7: the SEO tool

### 7.0 Rendering model (answered before anything else was built)

**The public site was a client-rendered SPA; prerendering existed as a script but was not part of the build.** Measured with the tool built here, crawling the built SPA as a search engine's first pass sees it (raw server response, no JavaScript): **all 172 registered pages were `empty_shell`, 172 critical, one root cause.** With the prerendered set served first, the same crawl reported **0 critical, 98 warnings, 54 notes**, and the per-page checks showed real title, meta description, canonical, H1 and 469 to 1,262 words of body text on the home page, a product, a category, the lenders index and a city landing page.

Decision: prerender on a schedule (not per-request SSR), served from a volume swapped atomically. Wiring: `web/scripts/prerender.mjs --out`, `web/scripts/prerender-publish.sh`, `web/nginx.conf.template`, `web/Dockerfile.prerender`, `web/scripts/serve-dist.mjs`; written up in `docs/frontend-deployment.md`. Stated trade-off: a page added since the last run is served as the SPA shell until the next run, which the Pages screen shows as `empty shell`.

Verified here: the prerender script over 172 routes (200 s), the nginx lookup order via `serve-dist.mjs`, the publish script (a successful run moves `live` to the newest set on macOS; a failed prerender exits non-zero and leaves `live` untouched). **Not verified:** the Docker image and its compose wiring were not built; the GNU `mv -T` branch of the publish script was not exercised (only the BSD branch ran).

### 7.1 What was built

Backend `src/modules/seo`, screens in `web/src/features/admin-seo/SeoScreens.tsx`, permissions `seo:view` / `seo:run` / `seo:manage`, 14 screens under "Pages & SEO".

| Brief item | State |
|---|---|
| Register & pages | Done. Sync from the real sitemap plus hubs; add a URL by hand; entity type, priority, last crawl, status, title, words, issue counts |
| Crawl + recrawl after edit | Done. Raw fetch, manual redirects, 10 s timeout, concurrency setting. Recrawl-after-edit finds pages whose product or content was edited since their last crawl (on a debounced edit event, and by the job) |
| Issues | Done. 21 rule codes by severity, one row per page and problem, dismissable with a reason, resolved automatically when the cause is gone. A crawler timeout is `fetch_failed`, a warning; no content rule runs on a page that did not load. An empty app shell is one critical finding, not four |
| Broken links | Done. Internal link targets checked, listed with the pages that link to them, one-click permanent redirect (refuses duplicates and loops) |
| Index coverage | **Not built.** Needs Search Console OAuth credentials that do not exist here. The overview says "not connected"; no number is shown |
| PageSpeed | Client written (Google PageSpeed Insights, optional key). **Not verified against the live API**: in the run below all 5 measurements failed because Google cannot reach `127.0.0.1`, and they are recorded as failures, not as numbers |
| Keywords | Partial. Terms, page assignment, and an alignment check (is the term in the assigned page's title, H1 and description from the latest crawl). **Research, history and rank are not built**: they need Search Console data |
| Competitors | Done for what a fetch can show: named URLs, weekly refresh, title, H1, word count, gap against our page. No ranking data |
| Content sheet | Done. Export every page, import with a per-row diff, apply only the accepted rows; body edits only on DRAFT/IN_REVIEW, meta on any page |
| Content drafts (generated) | **Not built.** There is no generated-copy path, so there is nothing to accept or reject. Nothing generated is ever published |
| Meta writer | Done, deliberately rule-based: proposals are cut from the entity's own name, summary or excerpt, never invented, and a product with no summary gets no description proposal. Accept re-checks the text has not changed since |
| Gaps + gap sheet + suggest | Done (missing meta, body, benefits, FAQs, excerpt, internal links, orphan pages; xlsx export; meta gaps can be proposed) |
| Internal-link inserter | Done. First plain-text occurrence only; never inside an existing link, code, heading or bare URL; no duplicate destination; per-page cap setting; same-site destinations only |
| Suggestions queue | Done. Accept or reject, nothing applied without a person |
| Annotations, alerts | Done. Daily regression checks: lost H1, title grew past 60, status regressed, newly noindex, figure drift; dismissal needs a reason; no duplicate open alert |
| Progress, overview, report | Done: this week's new and resolved issues, open alerts, integrations status, CSV of open issues |
| Jobs | Done. Registry with cron line, last run, duration, result, Run now; one scheduler in IST with staggered times (02:10 crawl, 02:40 Search Console, 03:00 figures, 03:30 alerts, Sunday 04:00/04:20/04:40, Monday 06:00 report); `SEO_SCHEDULER=on|off`; a RUNNING row blocks overlap; orphaned runs are marked INTERRUPTED on boot; runs are claimed from the database so several processes still run each job once |
| Settings | Crawl concurrency, page cap, internal-link cap, Search Console property name; the scheduler switch, crawl origin and PageSpeed key are environment variables |

### 7.2 Figures in copy

Quoted numbers are tokens in stored copy, `[[fig:products.total=129]]` (figures: total, loan, insurance, provider count, and one per category). Readers and search engines always get the **live** value: public content (title, excerpt, body, meta title and description) and the public product response (summary, description, meta title and description) substitute it. A correction pass rewrites the stored value in **both stores**, the body/excerpt/title and the meta title/description, for content pages and products. It is a dry run by default, idempotent, and lists every token that matched nothing. A daily job raises an alert on drift. A unit test and an e2e test cover: live value shown, both stores corrected, second pass changes nothing, unknown figure reported and left alone, and a quoted count changing when a product is added. Limit: the public product response is cached for up to 5 minutes at a CDN (`s-maxage=300`), so a live figure can lag by that long.

### 7.3 Real run, dev database

Crawl base = the built SPA with prerendering off, then on (172 pages each):

```
SPA shell only   : crawl 172 ok, 0 failed | critical 172 | by issue: empty_shell 172
Prerendered      : crawl 172 ok, 0 failed | critical 0, warning 98, info 54
                   meta_duplicate 72, meta_short 42, meta_long 12, title_long 12,
                   no_meta_description 11, title_duplicate 2, title_short 1
```

The 152 findings on the prerendered site are real defects of the pages as they stand (duplicate and missing descriptions, mostly on category and city pages). They are not fixed here.

Every job run once from the panel's endpoint:

```
site_crawl         OK       172 pages, 172 ok
gsc_ingest         SKIPPED  Search Console is not configured; nothing was ingested
figures_check      OK       0 quoted figures in stored copy
alerts             OK       0 raised
keyword_research   SKIPPED  no keyword data source is configured; nothing was researched
competitor_refresh OK       0 competitors
pagespeed          OK       measured 0, failed 5 (Google cannot reach 127.0.0.1)
weekly_report      OK       pages 172, critical 0, warning 98, info 54
recrawl_edited     SKIPPED  no page was edited since its last crawl
```

### 7.4 Tests

11 unit tests (crawl rules), 6 (figures), 7 (link inserter), and 14 database-backed e2e tests against a local fixture site: raw-response findings once per root cause; timeout is a warning not a verdict; fix resolves and dismissal persists; broken link to redirect; alert on lost H1 without duplicates; figures end to end; meta proposals applied only on accept and refused when stale; no invented description; link suggestion inserted only on accept; recrawl of only edited pages; job runs, overlap and INTERRUPTED marking; content sheet diff with body edits refused on a published page; permissions and honest integration status.

### 7.5 Not done in this phase

Search Console (index coverage, query ingest, keyword research and history), generated content drafts, live PageSpeed verification, the figure tokens being adopted in real copy (no stored copy uses them yet: the stats screen reads 0), fixing the 152 findings, and the prerender image build. The Phase 3 completeness engine does not yet score the `[[fig:...]]` convention or the new SEO fields.

---

## Phase 8: chatbot and decision engines

### What I found by asking the real assistant seven questions (samples visible, knowledge reindexed)

Before the change, against the stored rows:

| Question | Answer | Verdict |
|---|---|---|
| Interest rate of Instant Personal Loan | 10.5% to 24% | matches the row (1050 to 2400 bps) |
| Processing fee of Instant Personal Loan | 1.5% to 2% | matches (150 to 200 bps) |
| Min and max amount of Salaried Flex Personal Loan | listed **employment types** instead | **wrong fact** |
| Minimum age of Instant Personal Loan | 21 to 60 | matches |
| Foreclosure charges of Instant Personal Loan | repeated the product overview, **never said the figure is missing** | **should say "not published"** |
| Claim settlement ratio of Aster Trip Guard | "I don't have reliable published information" | correct, but because that product is now a draft |
| GST rate on gold | answered with gold-loan interest rates | **off-topic answer** |

### Changed

`src/modules/chatbot/product-facts.ts` and `ChatTools.productFact`: when a question names exactly one visible product and one fact, the answer is read straight from the stored row (rate, processing fee, amount, tenure, age, minimum income, credit score, foreclosure; claim settlement with its year, waiting period, co-pay, room rent, cover, premium with source and date, entry age), with the source and the verified date. A fact the provider did not publish is answered as **not published**, in those words, with no number and an offer of a callback. Zero stays distinct from unpublished (a real 0-day waiting period is a published fact). A claim settlement ratio with no year says the year is not published. It steps aside (normal retrieval runs) when no product is named, two products match, or the message is not English. The behaviour is recorded as `tool_fact` or `not_published`.

After, the same questions: rate, fee, amount (`₹50,000 to ₹40,00,000`, from 5,000,000 to 400,000,000 paise), and age answered from the stored rows; foreclosure answered `not published`.

### Value engine

`POST /compare/value` (`src/modules/products/value.ts`): for loans, EMI, total interest, processing fee and total cost at the lowest and highest published rate for a stated amount and tenure; for insurance, cover per 1,000 of premium and the same figure adjusted for the waiting period. It reuses the calculator's functions: for 5,00,000 over 36 months at 10.5%, the comparison and `POST /calculators/emi` both return EMI 1,625,122 paise and interest 8,504,400 paise. Missing inputs return a reason, never a zero; a premium "from" figure is assumed to price the minimum cover and the response says so. There is no ranking and no "best" label, in line with the compliance rule already stated on the compare endpoint.

### Tests

16 new unit tests (fact answers, not-published, zero vs unpublished, claim year, ambiguity, date format, value engine and its agreement with the calculator); the existing chatbot gold set (73 tests across 3 suites) still passes.

### Not done

- **"GST rate on gold" still returns gold-loan interest rates.** It is an out-of-scope question matched on the word "gold". Retrieval relevance was not tuned; this is a known defect.
- The assistant's quality with a real language model is unmeasured: every run here used the extractive simulator.
- Hindi questions do not use the fact path.
- Loose profile normalisation (several form generations posting different names for one fact) was not built; the existing normalisation was not reviewed.
- Public eligibility pages are not proven to count products through the same engine the chat uses (the chat does not run eligibility).
- The knowledge builder and trending-question screens already exist and were not changed.
- The value engine has an endpoint but no screen uses it yet.

---

## Phase 9: admin control for every public feature

### What was built

- `src/modules/public-features/registry.ts`: the inventory of 12 interactive public features, each with its SEO pattern, its analytics event and where its copy is managed.
- A **kill switch per feature**: setting `features.disabled` (validated against the registry), public `GET /config/features`, and the public layout shows "<feature> is not available right now" instead of the page. A failed lookup never hides anything. The same path table (`web/src/features/public/features.ts`) decides which analytics event a visit records, so the gate and the tracking cannot disagree. Switch changes reach a visitor within about 30 seconds (HTTP cache) plus up to a minute on an already-open tab.
- **Analytics that were defined but never sent.** The event taxonomy listed `calculator_use`, `eligibility_start`, `search`, `compare_add`, `category_view` and others, but the site emitted only `visit`, `product_view`, `offer_view`, `experiment_exposure` and `consent_given`. The layout now sends the matching event on a visit to each feature's page (consent-gated, as before, no personal data: the only property is the feature key). Verified in a browser: visiting `/calculators/emi` with consent sent `calculator_use` carrying `feature: calculators`.
- Admin screen **Public features** (System): per feature the switch, where its copy is managed, how many SEO pages are registered, and the 30-day usage count, with gaps shown as gaps.

### The inventory, as the live endpoint reports it (dev database)

| Feature | Switch | Copy managed in | SEO pages | Usage event (30 days) |
|---|---|---|---|---|
| Calculators | yes | Pages & articles (copy), Settings (limits) | 18 | calculator_use: 6 |
| Eligibility checker | yes | Eligibility rules, Consent texts | 0 | eligibility_start: 0 |
| Enquiry form | yes | Consent texts | 0 | support_contact: 0 |
| Compare products | yes | NONE | 0 | compare_add: 0 |
| Product search | yes | NONE | 0 | search: 0 |
| Credit score check | yes | Consent texts | 0 | no event defined |
| Insurance quotes | yes | Integrations, Consent texts | 0 | no event defined |
| Glossary | yes | Glossary | 1 | no event defined |
| Rate tracker | yes | Rate tracker | 12 | no event defined |
| Lender and insurer pages | yes | Lender pages | 12 | no event defined |
| City landing pages | yes | Categories, Products | 33 | category_view: 0 |
| Complaints | yes | Complaints, Consent texts | 0 | complaint: 0 |

### Honest reading of that table

- The **switch** is the only column that is now complete for all 12.
- **Copy control**: 10 of 12 have a place in the admin where their text or rules are managed. **Compare** and **Product search** have none (their text is in code).
- **SEO entity**: calculators (18), rate tracker (12), lender pages (12), city pages (33) and the glossary index (1) are registered. **Eligibility, enquiry, compare, search, credit score, insurance quotes and complaints have 0 registered pages**: they are not in the sitemap, so the register never learns of them. They are mostly forms that need no ranking, but the brief asks for an entity for each, and it is not met.
- **Analytics**: 7 features now have an event that fires (calculators show 6 uses from the browser check above); **credit score, insurance quotes, glossary, rate tracker and lender pages have no event in the taxonomy at all**, so nothing can be recorded for them until the taxonomy is extended. Zero for the others means nothing has been used on this dev database, not that the event is broken.

### Not done

- Features that are components inside pages rather than routes (callback request, reviews and Q&A, save for later, price alerts, the apply hand-off, the chatbot launcher) are **not** in the inventory or the switch, except the chatbot, which already has `chatbot.enabled`.
- The extra SEO pages (eligibility, enquiry, compare, search, credit score, insurance quotes, complaints) were not registered, and the missing events (credit score, quotes, glossary, rates, lender pages) were not added to the taxonomy.
- The Traffic screen was not changed; the usage counts appear on the Public features screen.
- No screen manages the copy of Compare and Product search.

---

## Phase 10: UI pass

### Findings first

- **Dark mode could not be reached.** `styles/index.css` carried a full dark palette under `:root[data-theme='dark']`, and 20+ files had been restyled for it, but nothing in the app ever set that attribute and there was no `prefers-color-scheme` rule. Every earlier dark-mode claim was untestable. (My first dark screenshots showed a white page for exactly this reason.)
- Status colours (success, warning, danger) fell below 4.5:1 on the dark surface.
- Three KPI tile components in the admin, growth and partner-portal screens were near-identical copies.

### Changed

- `web/src/lib/theme.ts` and `ThemeToggle`: light, dark or follow-the-device, stored per browser, applied before first render so there is no flash. A toggle sits in the public header and the admin header; its label says what pressing it will do. 3 unit tests.
- Dark-mode status colours re-tuned (`--success #4ade80`, `--warning #fbbf24`, `--danger #f87171`).
- One `KpiTile` in `components/admin/kit.tsx`; the growth `Tile` and partner-portal `Stat` are now one-line aliases to it.

### Checked (real browser, 390 px wide, light and dark)

Six admin screens (Products, Apply clicks, Data audit, Fill in fields, Workbook, Disputes) and the public home page, in both themes: **0 px of horizontal overflow on all 14 views**; the dark body background resolved to `rgb(10, 18, 38)` (light `rgb(255, 255, 255)`). Screenshots read: dark Fill in fields and dark Data audit show correct contrast, the tab strip scrolls horizontally instead of overflowing, and the rail collapses behind the menu button. `web` totals after this phase: `tsc -b` and `eslint src` clean, vitest 287 of 287.

### The standards, measured rather than asserted

| Standard from the brief | State |
|---|---|
| One action-button class | Yes: `Button` (`components/ui/button.tsx`) with variants |
| One table shell | **Partly**: `DataTable` is used on 68 files, but 33 files still hand-write a `<table>` |
| One KPI tile | Yes for admin, growth and partner portal. The customer-facing stat blocks (account overview, complaints transparency, offer cards, calculators) are separate components with different content and were left alone |
| One form field | **Partly**: the `Input`/`TextField` primitives are used in 87 files; 17 files still use a bare `<input>` |
| Dark mode and mobile | Now reachable and checked on the screens above; **not** checked on every page |
| Skeletons, not spinners | **Partly**: `PageSpinner` remains as the route-level fallback in 16 files; data views use skeletons |
| Empty states say what to do next | Present on the new screens; not audited on the old ones |
| Confirm dialogs on destructive actions | `ConfirmDialog` is used in 49 files; **not audited** for any destructive action that lacks one |
| Sticky headers and keyboard navigation | Sticky headers are in `DataTable`; keyboard navigation inside tables was not tested |

### Not done

Migrating the 33 hand-written tables and 17 bare inputs, an audit of destructive actions for missing confirmations, replacing the route-level spinner, a keyboard-navigation pass, and screenshots of every screen (only 14 views were captured).
