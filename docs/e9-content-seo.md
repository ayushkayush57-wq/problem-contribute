# E9: Content, SEO and programmatic pages

Implements PRD section 14. Rendering strategy (SSR/prerender) is in `docs/ssr-decision.md`.

## Public API (all unauthenticated, cacheable, PII-free)
| Endpoint | Purpose |
|---|---|
| `GET /lenders` | Approved lenders/insurers that have at least one visible product: slug, name, kind, description, product count, categories, `updatedOn`. |
| `GET /lenders/:slug` | Profile: legal name, licence numbers, website, customer care, grievance officer, cities, products (whitelisted brief), per-category rate ranges + `updatedOn`, eligibility summary (aggregated min/max across products with an explicit note), up to 10 de-duplicated product FAQs, optional editorial block (CMS page `lender-<slug>`), notice. Never returns contact person, internal notes or ratings. |
| `GET /cities[?category=]`, `GET /cities/:category/:city` | City coverage derived from the catalogue (`loan.supportedCities` and `partner.cities`). City page: products that serve the city explicitly, nationwide products (no city restriction) listed separately, rate range, lenders, FAQs, editorial block `city-<category>-<city>`, and `indexable`. |
| `GET /lender-comparisons/:a-vs-:b[?category=]` | Side-by-side lender facts in a shared category (rate range, amounts, tenure, fees, prepayment/foreclosure text, data dates). The pair is resolved server side (slugs may contain `-vs-`). 404 if either lender is unknown, they are the same lender, or they share no category. Editorial block `compare-<a>-vs-<b>`. |
| `GET /glossary[?locale&q]`, `GET /glossary/:slug[?locale]` | Published terms; a missing translation falls back to English (`fallback: true`, `availableLocales`). Related terms = other terms named in the definition. |
| `GET /content?type&category&author&q&page` | Existing listing extended: `category` = parent page slug, `author` = author slug; `meta.facets` returns `types[]`, `authors[]`, `categories[]` with counts. Still only PUBLISHED + indexable pages, no body. |
| `GET /content/*slug?locale=hi` | Existing; a PUBLISHED translation overlays title/excerpt/body, else the default language is served (`locale`, `availableLocales` in the payload). Unsupported locale = 400. |
| `GET /rates/:category`, `GET /rates/history` | See `docs/e10-tools.md`. |
| `GET /sitemap.xml`, `GET /robots.txt` | Extended, see below. |

All of the above are in the route-security allow-list with the reason "published, non-personal reference data".

## Admin API (permission enforced; audited)
| Endpoint | Permission |
|---|---|
| `GET/POST /admin/glossary`, `PUT/DELETE /admin/glossary/:id`, `POST /admin/glossary/seed-defaults` | `glossary:manage` (seed loads the 45 built-in original English definitions as PUBLISHED, idempotent, never overwrites edits) |
| `GET /admin/content/:id/translations`, `PUT/DELETE /admin/content/:id/translations/:locale` | `glossary:manage` (the permission documented for "glossary terms and content translations") |
| `GET /admin/lender-profiles/:partnerId`, `PATCH ...` | `partners:view` / `partners:edit`; edits the existing Partner profile columns only (strict DTO: https URLs, emails) |

Translation lifecycle: `DRAFT -> REVIEW -> PUBLISHED`; only PUBLISHED overlays the public page. Glossary terms use the same enum.

## Programmatic pages and the thin-content rules
- **City pages** `/loans/:category/in/:city`: generated from catalogue data, enriched by an optional editorial CMS block. `indexable` only when **at least 2 products explicitly list the city** (a product with no city restriction does not count, otherwise every city page would be the same page). Otherwise the page still renders for users but is `noindex, follow` and is excluded from the sitemap.
- **Comparison pages** `/compare/:a-vs-:b?category=`: only generated for lenders that really share a category; the category is part of the canonical URL; sitemap lists at most 8 lenders' pairs per category (<= 28 pages) to stay bounded.
- **Lender pages** appear only for APPROVED partners with a visible product.
- Every data block shows an "updated on / last verified" date and the data source; rates are always ranges labelled indicative; comparisons state they are not a ranking.
- Editorial blocks come from the CMS (author, sources, review workflow already exist) and render sanitised HTML.

## SEO mechanics
- `Seo` component (`web/src/features/public/components/Seo.tsx`): title, description, canonical, robots, Open Graph, JSON-LD, **hreflang** (`en`, `hi`, `x-default`) and `<html lang>`.
- Locale URLs: the language is selectable with `?lang=hi` so each language has its own crawlable URL; canonical of the Hindi view is itself, with alternates to English. (A path-prefix scheme would need server routing; documented in `docs/ssr-decision.md`.)
- JSON-LD (`features/discovery/ld.ts`), only facts we hold: `BreadcrumbList` on all new pages, `FAQPage` only when visible Q&A exist, `Organization` (name, legal name, URL, customer-care contact point) for lenders, `FinancialProduct` (name, summary, provider, category; **no rates/offers/ratings/reviews**), `DefinedTerm` for glossary. A unit test asserts no `aggregateRating|ratingValue|review|offers|price` ever appears.
- `sitemap.xml` additionally lists: `/lenders`, `/lenders/<slug>`, indexable `/loans/<cat>/in/<city>`, `/compare/<a>-vs-<b>?category=`, `/rates/<cat>`, `/glossary`, `/glossary/<slug>`, `/learn`, `/calculators` and every calculator. De-duplicated. (Single `urlset`; the sitemap-index split is not needed until > 50,000 URLs; `lastmod` uses data dates.)
- `robots.txt` adds `Disallow` for `/account`, `/login`, `/search`, `/enquire`, `/calculators/*?` (shared-calculation URLs).
- Breadcrumb UI on every new page; editorial policy / disclosure notice on lender, rate and comparison pages ("not financial advice", indicative data).

## Glossary
45 original plain-language definitions (`src/modules/glossary/glossary.seed.ts`, written for this product, no copied text, no lender/regulator quotes). Load them from Admin > Glossary > "Load starter terms" (or `POST /admin/glossary/seed-defaults`). Public pages: `/glossary` (A-Z, search, jump links), `/glossary/<slug>`.

## i18n (English + Hindi)
- No new dependency: `web/src/lib/i18n/` = typed translator (`t('nav.loans')` is a compile-time-checked key), English bundled, Hindi a **lazy chunk** (`locales/hi.json`, dynamic import) fetched only when selected; missing keys fall back to English.
- Persistence: `localStorage['fin_locale']` read/written inside try/catch; `?lang=` beats storage; `<html lang>` follows; language switcher in the header (desktop) and the drawer.
- Covered: header, mega-menu, footer, home hero, calculator hub/chrome, glossary/learn headings. Enquiry/eligibility labels are left to their epics.
- **Hindi quality gate**: every string in `hi.json` is `needsReview: true` with `meta.reviewStatus = DRAFT_NEEDS_HUMAN_REVIEW`. A human translator must verify and flip the flags; a unit test guarantees key parity and placeholder parity with English. Terms like EMI/APR/FOIR are intentionally kept in Latin script.
- CMS translations: `ContentTranslation` (table from wave 1) via the endpoints above; admin screen **Content & SEO > Translations**.

## Admin UI (Content & SEO group)
Glossary (CRUD, filters, starter terms), Translations (Hindi editor per page with status), Lender pages (profile editor with public-URL hint), Rate tracker (exactly what visitors see, plus history).

## Learn hub
`/learn` now has type, category and author filters from `meta.facets` (URL-backed, `noindex` when filtered or paginated). **Gap:** the CMS has no *tag* concept (no column), so tag filtering is not offered; requested in the final report.

## Tests
`test/e2e/e9-e10.e2e-spec.ts` (glossary CRUD/permissions/seed idempotency/fallback, translations overlay, listing filters + facets, lender/city/comparison data and indexability rule, sitemap, robots, lender profile editor audit, rates, alerts), vitest (`i18n.test.ts`, `ld.test.ts`, `defs-e10.test.ts`), Playwright `web/e2e/e9-e10.spec.ts` (+ entries in `a11y.spec.ts` and the 320/768/1280 `crawl-public.spec.ts`).
