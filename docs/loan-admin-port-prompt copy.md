# Port the CredSpy admin panel and SEO tool to a loans + insurance site

You are working in the repository of a **loans and insurance** comparison site that already has a
public frontend and an admin panel. Your job is to bring that admin panel and its SEO tooling up to
the same capability as a reference product called CredSpy (a credit-card comparison site), adapted
to loan and insurance products, **fully working** — no stubs, no placeholder screens, no "coming
soon".

Read this whole brief before you touch a file.

---

## 0. Analyse first. Write nothing until the analysis exists.

Produce `docs/port-analysis.md` in the repo covering:

1. **Stack** — framework and version, router style, server/client component split, styling system,
   state/data-fetching conventions, build and deploy mechanics (who builds, who restarts, where the
   process runs).
2. **Backend** — every route file and its endpoints, every model with its fields, auth and role
   model, middleware, rate limiting, caching, jobs/cron if any.
3. **Admin panel today** — every screen, what it can do, what is read-only, what is broken or
   half-built.
4. **Public site today** — every page family and every interactive tool (calculators, eligibility
   checkers, comparison, quote forms, city/lender landing pages).
5. **Product schema** — the loan product model and the insurance product model, field by field,
   with which fields are populated across real rows and which are empty. Count rows and report
   actual fill rates; do not estimate.
6. **Lead flow** — how an enquiry/application is captured today, where it is stored, who works it,
   what reaches a lender or insurer.
7. **Partner/affiliate state** — whether any affiliate, DSA, agent or influencer concept exists.
8. **SEO state** — sitemap, metadata, structured data, where page copy lives (code or database),
   any existing keyword/audit tooling, Search Console and analytics access.
9. **Integrations** — payment, KYC, bureau, lender APIs, insurer APIs, SMS/email, analytics.
10. **Gaps and questions** — a numbered list of every place where the reference feature has no
    equivalent in this schema and you need a decision. Group them as *blocking* and *assumption
    stated*. Proceed on stated assumptions; stop only on blocking ones.

Then produce `docs/port-plan.md`: the phases below, ordered for this codebase, each with the files
you will touch and the acceptance check you will run. Get the plan reviewed before Phase 2.

---

## 1. Domain mapping

Build this table in the analysis document and use it consistently in code, URLs and UI copy.

| Reference concept | Loans | Insurance |
|---|---|---|
| Card | Loan product (by type: home, personal, business, LAP, gold, education, auto) | Policy/plan (term, health, motor, travel, home, personal accident) |
| Bank / issuer | Lender (bank, NBFC, HFC, fintech) | Insurer (IRDAI-registered) |
| Category | Loan type, purpose, borrower type | Policy type, cover type, buyer segment |
| Card fees | Interest rate band, processing fee, prepayment/foreclosure charge, part-payment rules, legal/valuation fee, stamp duty | Premium (by age band, sum insured, term), GST treatment, loading, rider premium |
| Rewards | Rate concessions, insurance bundled, top-up eligibility, balance-transfer offers | Benefits, riders, add-ons, no-claim bonus, restoration, cumulative bonus |
| Eligibility | Age range, income (salaried/self-employed), employment type, CIBIL cutoff, FOIR, vintage, co-applicant rules, collateral, LTV, loan amount range, tenure range, disbursal time | Entry/exit age, medical tests, waiting periods (initial, pre-existing, specific disease, maternity), pre-policy health declaration, sub-limits, room-rent cap, IDV range, NCB slab |
| Lounge / forex | Not applicable — drop the field, do not repurpose it | Not applicable |
| Apply link | Lender application or quote handoff | Insurer quote/proposal handoff |
| Lead | Loan enquiry with amount, tenure, purpose, city, income | Quote request with cover, age, members, vehicle/property details |

Regulated-data rules, non-negotiable:

- Every numeric fact must be traceable to the lender's or insurer's own published document
  (rate card, MITC, brochure, policy wording, IRDAI filing). Record the source URL and the fact
  name per field.
- "Not published" is a valid stored state and must render as such. **Never** write `0` into a
  numeric eligibility or rate field to make a form look complete — a downstream eligibility engine
  reads `0` as "no requirement" and will silently produce wrong matches and wrong page counts.
- Claim settlement ratio, solvency ratio and persistency must carry the source year.

---

## 2. Admin panel information architecture

The reference panel has 40 screens organised into 14 sections, each section being one rail entry
with tabs beneath it, a breadcrumb, and a badge on the rail that shows a count of things waiting.
Reproduce that structure with loan/insurance naming. Nothing may be unreachable.

1. **Today** — a single queue of everything waiting on a human decision, with counts: payout
   requests, disputes, applications/enquiries, reviews, messages, data-quality failures, SEO alerts.
   Each row links to the screen that resolves it.
2. **Money** — clicks to margin: conversions, revenue, payouts, network reconciliation.
3. **Traffic** — clicks and impressions by week and month, top pages, top queries, sources.
4. **Offers** — Campaigns (one product, one advertiser, one set of terms, and the apply link it
   generates), Advertisers, Publishers (company, contacts, tax, agreement, payout terms), Reports
   (clicks to margin by campaign/publisher/partner/product/day, with CSV).
5. **Catalogue** — Products (visibility, data health, campaign, pricing), Lenders & Insurers,
   Categories.
6. **Product data** — Upload workbook, **Fill in fields**, external feed sync, Data audit.
7. **Partners** — Directory, Controls, Partner's own view, Agent/DSA programme, legacy affiliates;
   plus one page per partner with everything about them.
8. **Applications** — new partner applications and partner-submitted content awaiting a decision.
9. **Payouts & disputes** — payout requests, disputes, and the lender/insurer approvals that
   release commission.
10. **Pages & SEO** — landing-page copy, compare pages, and the SEO work queue.
11. **Blog & news** — guides, explainers, rate-change and regulation news.
12. **Reviews & FAQs** — reader reviews to moderate, FAQs, testimonials.
13. **Audience** — Leads, Messages inbox, Subscribers.
14. **System** — Users & roles, Site settings, analytics tags, ad units.

Every list screen needs: server-side search, filters that match the data, sticky-header table,
pagination with a real total, CSV export, empty state, loading skeleton, and a confirm dialog on
anything destructive.

---

## 3. Product data completeness engine

This is the feature that makes the catalogue trustworthy. Build all of it.

- **Column specification files.** The reference has two: a copy sheet of ~100 columns grouped as
  *Identity, Fees & rates, What the product gives, Eligibility & documents, Verdict & USPs,
  Questions, Page & SEO, Page body*; and a structured sheet of ~97 columns of numbers and lists.
  Write the loan and insurance equivalents, grouped the same way, with per-column: key, label,
  group, type, whether a public page reads it, and an example value.
- **Completeness scoring.** A function that takes a product and returns one row per column with
  filled/empty, and a percentage. Show the score per product, per group, and as a catalogue
  average. Score on what the public pages actually read, not on every column in the database.
- **Fill in fields screen.** Products listed by score ascending, the per-field editor inline,
  group-by-group progress, keyboard-first, saves one field at a time without losing scroll
  position. This is where an operator spends hours; it must be fast and never lose work.
- **Provenance per field** — source URL plus the fact name, stored alongside the value. Mongo `Map`
  keys cannot contain a dot: use a colon convention (`fees:processingFee`).
- **Workbook upload** — xlsx in, template download out, per-row validation report that names the
  row and column of every rejection, and a dry run that writes nothing.
- **Data audit** — a screen that lists every product failing a rule: contradictory fields, a rate
  outside a sane band, a missing document link, a category with no products, an entity hidden from
  the public list but with a live URL.
- **Change log and impact** — every edit recorded with before/after and who made it, plus an
  "impact" view that names the public pages a pending edit will change.

---

## 4. SEO tool

The reference exposes 60 admin endpoints, 16 screens and 8 scheduled jobs. Build the equivalent.
Screens and capabilities:

- **Register & pages** — every URL the site owns, registered with its entity type, priority and
  owner; crawl status; last change.
- **Crawl** — nightly site crawl plus on-demand recrawl of named URLs after an edit. Records
  status, title, meta, H1s, word count, canonical, robots, internal links, response time.
- **Issues** — everything the crawl found, grouped by severity, each with the page and the fix.
  Suppress the false criticals: a crawler timeout is not a missing H1.
- **Broken links** — found links that 404, with a one-click redirect created from the screen.
- **Index coverage** — Search Console index status per URL, with the submitted-vs-indexed gap.
- **PageSpeed** — Core Web Vitals per template, run weekly, trended.
- **Keywords** — research (expand from seeds and from Search Console queries), assignment of a
  focus keyword per page, history per keyword, a keyword report, and URL-keyword alignment.
- **Competitors** — named competitor pages per topic, re-fetched weekly, with the gap against ours.
- **Content sheet** — export every page's copy as a sheet, edit it outside, import it back with a
  diff and a per-row accept.
- **Content drafts** — generate a draft for a page or a gap, review it, apply or reject; never
  publish generated copy without a human accept.
- **Meta writer** — proposed title and description per page, apply or reject, with length checks.
- **Gaps** — per entity and per page: which fields, sections, FAQs, internal links or schema
  blocks are missing, a gap sheet across the whole site, and a suggest action per gap.
- **Internal links** — a tool that inserts a contextual link into stored copy at a chosen anchor,
  with a per-page cap and a no-duplicate rule.
- **Suggestions** — a queue of proposed changes, each apply/reject, with what changed on apply.
- **Annotations** — dated notes on the timeline so a traffic change can be explained later.
- **Alerts** — daily checks that raise: a page that lost its H1, a title that got truncated, a
  keyword that dropped, an index status that regressed, a figure in copy that no longer matches the
  catalogue. Each dismissible with a reason.
- **Progress, overview, report** — what moved this week, the current state, and an exportable
  report.
- **Jobs** — the scheduler's registry visible in the panel, each job with its cron line, last run,
  duration, result, and a "run now". Mark interrupted jobs on boot; never let two runs overlap.
- **Settings** — Search Console property, PageSpeed key, crawl concurrency, scheduler mode.

Scheduled jobs (times staggered, one timezone, documented):
site crawl nightly; Search Console ingest daily; keyword research weekly; competitor refresh
weekly; PageSpeed weekly; alerts daily; a weekly report; and a recrawl-after-edit job triggered by
content writes.

Integrations to wire for real: Search Console OAuth, PageSpeed Insights API key, GA4. The scheduler
must be switchable by environment variable and must not run twice when the app runs in more than
one process.

**Figures in copy.** Stored page copy will quote catalogue counts ("eighty-one of the one hundred
and twenty-nine products charge…"). Those sentences go stale the moment a product is added. Build:

- a stats script that recomputes every quoted figure from the live data through the same scorers
  the pages render from;
- correction passes that rewrite the stored copy by exact-string pairs, report every pair that
  matched nothing, and are idempotent — a pair whose `from` survives its own rewrite will duplicate
  text on a second run;
- and remember there are **two** stores to correct: the page body *and* the meta title/description
  that search results show. In the reference, the meta store had never been corrected and was
  quoting a figure sixty products out of date.

---

## 5. Enquiry capture and the apply path

- **Apply/quote gate.** A visitor who is not signed in and presses Apply or Get quote is shown a
  short form — name and email — and then sent on. Once per device, not once per product. A
  signed-in visitor is never asked. Someone who arrived on a partner's link gets the same form, and
  the partner's attribution survives it.
- The identity reaches the click as a **random token** that maps to a server-side row. Never put a
  name or an email in a query string: it travels to the network and into the destination's referrer
  log.
- If the site authenticates with a bearer token in storage, a plain navigation carries no identity
  at all — register the identity ahead of the click and attach the token, or every signed-in
  application will record as anonymous.
- The redirect must never be blocked by tracking. If the identity cannot be saved, say so once and
  offer to continue.
- **Apply clicks desk** — per row: product, when, applicant (account name/email/PAN where signed
  in; name and email from the form where not, labelled as such), the partner who sent them, device,
  IP, campaign, publisher, and the conversion once a postback matches.
- **Leads desk** — stages with history, assignment, notes, duplicate detection, CSV export, and a
  hand-off to a lender/insurer or a DSA. For loans capture amount, tenure, purpose, city, income,
  employment; for insurance capture cover, members and ages, vehicle or property details, existing
  policy.

---

## 6. Partner, affiliate and money

Campaigns, advertisers, publishers, generated links, link bundles, click logs, postback ingestion,
conversions, payout requests, disputes, invoices, KYC and agreement lifecycle, partner analytics,
per-product partner metrics, and a partner-facing dashboard the admin can view as the partner.

If an affiliate network is in use, treat its API as read-only unless proven otherwise: in the
reference, campaign writes answered 405 and a campaign had to be made public in the network's own
dashboard before a click would resolve. Store the publisher id on the campaign row and stamp the
campaign and publisher onto every click at click time, so last quarter's report still agrees with
what was invoiced.

---

## 7. Chatbot and the decision engines

- **Chatbot** that answers from stored product data only. Loose profile normalisation on the way in
  (several form generations post several names for the same fact), a knowledge builder that
  pre-digests each product's prose, scoped retrieval, and a ranked answer with the products named.
  It must say "not published" rather than guess, and must never state a rate or a premium it cannot
  cite. Store sessions and analytics, and surface trending questions in the panel.
- **Eligibility engine** — for loans: age, income, employment, bureau score, FOIR and EMI
  affordability, co-applicant; for insurance: entry age, medical declaration, waiting periods,
  sub-limits. Public eligibility pages must count products through the same engine the chat uses.
- **Recommendation / match / value engines** — rank by what the borrower or buyer actually gains:
  total interest over tenure for loans, cover per rupee of premium with the waiting periods and
  sub-limits counted for insurance.
- **Calculators** that agree with the engines: EMI, eligibility, prepayment saving, balance
  transfer, premium estimate, cover-need estimate.

---

## 8. Every public feature needs admin control

Inventory every interactive feature on the public site and, for each one, deliver: admin-managed
copy and configuration, an SEO entity so it is crawled and tracked, and analytics so its usage is
visible on the Traffic screen. Nothing on the public site may be configurable only in code. List
them in the analysis document and tick them off.

---

## 9. UI standards

One design system for the panel: a single action-button class, one table shell, one KPI tile, one
panel card, one form field. Dark mode and mobile both work. Headings must not inherit a colour
that makes them invisible on a dark panel. Loading states are skeletons, not spinners on blank
pages. Empty states say what to do next. Destructive actions confirm. Long tables keep their header
and support keyboard navigation. Every screen is reachable from the rail in at most two clicks.

---

## 10. Landmines found the hard way — do not repeat them

1. **List payload versus fetch timeout.** An unprojected list endpoint grew to 2.3 MB; the
   frontend's fetch gave up at twelve seconds; every caller had `.catch(() => [])`, so the home page
   and the listing rendered as an *empty catalogue* with nothing in the logs. Project list
   responses, keep them under the framework's data-cache ceiling, and measure the database link
   before blaming the query — in the reference, 130 full documents took **36 seconds** from the
   cluster while a two-field projection of the same rows took **171 ms**.
2. **Memoise the catalogue read.** The same read, cached in process with a short TTL and a bust on
   write, went from 18.1 s to 0.026 s. Cache only the unfiltered request; send filtered and searched
   queries straight to the database so nothing stale can be served.
3. **A silent pagination cap.** The list endpoint clamped `limit` to 100 while the listing asked for
   250, so the page could never show more than a hundred products and nobody noticed.
4. **A projection that stripped a field the UI read.** Dropping a verdict object removed the score
   the listing's rating pill reads, so every row showed no score; the page had been "fixed" by
   asking for the full document instead, which is how it came to download 27 KB a row. Strip prose,
   keep the scalar.
5. **Build caches hide new data.** The framework's fetch cache persists across builds, so a deploy
   whose purpose was to publish new rows rendered the previous hour's data. Clear it in the deploy.
6. **A process that never restarted.** Source and build were current on the server for two days
   while the running process served an old build — which also produced 404s for JS chunks the new
   build had replaced. Verify process uptime after every deploy, not just that the build ran.
7. **A half-finished build is worse than none.** A build that died partway left the output without
   its prerender manifest; the old process masked it, and the site answered 502 the moment it was
   restarted. Check for the manifest before restarting, and keep the previous build until the new
   one is verified.
8. **Mongo `Map` keys cannot contain a dot.** Use a colon convention.
9. **Schema defaults do not apply to a raw `collection.updateOne`.** A field written that way
   arrives without its default and the readers that depend on it silently drop the row.
10. **A default-false `isActive` hides an entity** from the list, the sitemap and the prerender
    while its own URL still renders — invisible unless you compare the list against the counts.
11. **A public filter that forces a flag** (`isFeatured = true` for non-staff) makes a row exist in
    the database and nowhere on the site.
12. **Static params plus `dynamicParams = false`** means a new row 404s until the next build.
13. **Arrays joined on a comma and split on a comma** shredded prose into fragments across 77 rows.
    Join and split on a newline.
14. **A percentage regex that matched inside a number** turned "1.25% back" into "25% rewards" on
    five live pages. Use a lookbehind.
15. **Ids from a paged API walk can skip rows.** Five products carried a campaign id belonging to a
    different offer because two walks of the same account returned different sets. Verify every id
    individually against the single-record endpoint.
16. **Do not invent regulated figures.** Where a lender or insurer does not publish something,
    store nothing and render "not published". The reference refused to write zeroes into income and
    age fields for exactly this reason, and said so in the report.

---

## 11. How to work

- Phase by phase, each phase independently working and committed on its own. No phase may leave the
  site in a worse state than it found it.
- Before each phase: read the code you are about to change, in full, including the comments.
- After each phase: typecheck, build, and run the acceptance check you wrote in the plan. Paste the
  real output. If something fails, say so with the output rather than reporting success.
- Comments explain *why*, including the bug that motivated the code. Match the surrounding style.
- Never fabricate product data, counts, or verification results. If a figure is quoted anywhere in
  copy, it must be computed from the live data.
- Report at the end of each phase: what works, what is partial, what is blocked, and the exact
  commands you ran to prove it.

## 12. Definition of done

- Every section and tab in §2 exists, is reachable, and performs real reads and writes.
- The completeness engine reports a real score per product, and an operator can take a product from
  low to high entirely inside the panel.
- All 60-odd SEO capabilities in §4 work against live data, with the scheduler running and job
  history visible.
- The apply/quote gate, the apply-clicks desk and the leads desk work end to end, verified with a
  real click that lands on the desk with an identity attached.
- The chatbot answers from stored data with no invented figures.
- Every public feature has admin control, an SEO entity and analytics.
- Typecheck and production build pass; the deployed process is confirmed to be serving the new
  build.
