# Port plan

Based on docs/port-analysis.md. This is a plan, not work done. Nothing below has been built yet. Phases are ordered so each one can be committed and checked on its own.

## Decisions needed before phase 1

1. Stack: port the concepts into this NestJS/Prisma/Vite app (plan below assumes this), or build a new Next.js/Mongo app.
2. Real data: who supplies provider data with source URLs? Until then the catalogue stays dev sample data and the completeness engine will score it as such.
3. Apply/quote gate: approve the consent wording and the "once per device" rule.

## Domain mapping (brief section 1)

| Card concept | Loan | Insurance | Where it lives now |
|---|---|---|---|
| product | loan product | policy | `Product` + `LoanProductDetails` / `InsuranceProductDetails` |
| bank | lender | insurer | `Partner` |
| fees | interest band, processing fee, foreclosure | premium by age band, GST, loading | `LoanProductFee`, `LoanRateSlab`, `premium_*` columns. Age-band premium table: missing |
| rewards | rate concession | riders, NCB, restoration | `InsuranceRider`, `ncb_bps`, `restoration_benefit`. Rate concession: missing |
| eligibility | FOIR, CIBIL, vintage, LTV | entry/exit age, waiting period, room-rent cap, IDV | columns exist; `ProductEligibilityRule` has 0 rows. FOIR rule: needs check in eligibility module |
| dropped | lounge, forex | | not present, nothing to drop |

Rule for every regulated figure: source URL plus verified date. "Not published" is stored as `NULL` with a visible state. A numeric eligibility field is never written as 0 to mean unknown.

## Admin information architecture (14 sections vs today)

| Section | Today | Work |
|---|---|---|
| Today queue | Overview dashboard | New: task queue from approvals, SLA breaches, stale data, failed jobs |
| Money | Finance group | Mostly exists; consolidate navigation |
| Traffic | Analytics, attribution | Exists; add SEO traffic after phase 4 |
| Offers | Campaigns, creatives, landing pages | Exists; advertisers = partners, publishers exist |
| Catalogue | Products, categories, partners | Exists |
| Product data | Import, export | New: completeness engine, fill-in screen, audit, change log |
| Partners | Partner portal admin | Exists |
| Applications | CRM | Exists |
| Payouts & disputes | Payouts; complaints | Disputes screen for partner payouts: missing |
| Pages & SEO | Content, redirects, glossary, rates | SEO tool: missing (phase 4) |
| Blog & news | Content (articles) | Exists; needs draft/accept flow |
| Reviews & FAQs | Reviews, FAQs | Exists |
| Audience | Customers, notifications | Segments: missing |
| System | Flags, audit, consent, users | Exists |

## Phases

Each phase ends with: `tsc -b`, `eslint`, vitest, relevant Playwright groups, real output pasted, and a commit. A failing check is reported as failing.

**Phase 1: Completeness engine and Fill-in screen.** Column spec files per category (which fields matter, grouped); scoring per product, per group and per catalogue (SQL counts, not estimates); keyboard-first fill-in screen with per-field save; per-field provenance in `ProductAttribute` (colon keys); workbook template with dry-run import (reuse `imports` module; fix comma split and percentage parsing there); data audit; change log using `ProductRevision` + audit log.

**Phase 2: Apply/quote gate and desks.** Guest name+email once per device; signed-in users skipped; influencer visitors get the same form; identity by random token, never name/email in a URL; redirects never blocked. Apply-clicks desk and leads desk (stages, dedupe exists, CSV export, handoff).

**Phase 3: Engines and chatbot alignment.** Eligibility (FOIR/EMI) check against current module; recommendation and value engines (total interest; cover per rupee with waiting periods); calculators reconciled with engines (a test that both give the same number); chatbot answers only from stored data and says "not published" for gaps (grounded BM25 bot already exists; measure it against real answers).

**Phase 4: SEO tool.** Page register, crawler (a crawler timeout is a warning, not critical), issues, broken links and redirects, index coverage, PageSpeed (needs API key), keywords and competitors (needs a data source), content-sheet import/export with diff, drafts with human accept, meta writer, gap analysis, internal-link inserter with a cap, suggestions queue, annotations, alerts, jobs with cron and run-now and interrupted marking. Figure-drift: a stats script plus idempotent correction passes over page body and meta. Meta currently empty on 75/75 products.

**Phase 5: Partner and money gaps.** Payout disputes, KYC/agreement states, partner view. Network API read-only until proven.

**Phase 6: UI standards.** One action-button class, one table shell, one KPI tile, skeletons, empty states, confirm dialogs, dark mode and mobile. The new design tokens in `web/src/styles/index.css` are the base; the redesign agents already moved most pages onto them.

**Phase 7: Controls for every public feature.** Admin control, SEO entity and analytics for each public feature. Audit list first, then fill.

## Definition of done (proposed, checkable)

1. `tsc -b`, `eslint`, vitest all pass.
2. Full Playwright suite passes (currently not fully green: f7 and f4 had known failures).
3. Completeness score per category computed from SQL, and the screen number equals the SQL number.
4. Every regulated figure shown on a public page has a source URL, or says "not published".
5. No numeric eligibility column holds 0 to mean unknown (SQL check returns 0 rows).
6. Import round-trip: export then import yields zero diffs.
7. Gate: guest sees the form once per device; signed-in never; no PII in any URL (a crawl test).
8. Every admin action writes an audit row.
9. Every public feature has an admin control (checklist from phase 7).
10. SEO jobs survive a restart (interrupted jobs marked).
11. Lighthouse run on the homepage and two product pages, scores recorded.
12. Docs updated; API OpenAPI regenerated.

## What I cannot do without you

Real provider data and sources, vendor keys, legal wording, and a keyword/competitor data source. Without them the tools can be built and tested on sample data only, and will be labelled that way.
