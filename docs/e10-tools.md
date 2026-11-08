# E10: Tools and calculators

Implements PRD section 15. Backend: `src/modules/calculators/` (`calculators.ts` = original EMI family, `calculators.tools.ts` = E10 family, `calculators.tools.controller.ts` = routes). Web: `web/src/features/journeys/calc/`.

## Principles (unchanged from v1)
- Public, stateless, no PII, no persistence. Every route is in the route-security allow-list.
- Money is integer paise, rates are basis points (`...Minor`, `...Bps`). Arithmetic is `decimal.js` (precision 40, `ROUND_HALF_UP`); user-facing "never overstate" figures round down (eligibility, affordability).
- Every result carries `version` (e.g. `prepayment-v1`), `assumptions[]`, `disclaimer`. `GET /calculators/meta` lists all versions.
- Request bodies are validated with **strict zod schemas** (unknown properties rejected with 400, bounds on every field, integers only). Out-of-range or logically impossible input (`RangeError` in the maths) is a 400 with a plain message.
- Time-varying parameters are **admin settings** (versioned/audited by the Settings module), never code constants:
  | Setting | Used by | Notes |
  |---|---|---|
  | `calc.tax_old_regime` | tax-benefit | `year` label, 80C / 24(b) caps, optional 80E cap (null = uncapped), slabs, cess, 87A rebate. The year is echoed back as `taxYear` and in the assumptions. |
  | `calc.gst_on_fees_bps` | foreclosure, loan-comparison, debt-consolidation, gst-fee | GST on lender fees (default 1800). Interest is never GST-able. |
  | `calc.motor_depreciation` | motor-idv | Age-band depreciation table (<=6m 5% ... 5y 50%, older bands are indicative) and NCB slabs (20/25/35/45/50%). |
  | `calc.health_cover_model` | health-cover | Rule-of-thumb base cover per city tier, per extra adult/child, age uplifts, rounding, cap. |
- Constants that follow regulation and are versioned with the calculator (change = new version): home-loan LTV bands (90% to Rs 30 lakh, 80% to Rs 75 lakh, 75% above), max age at maturity 70, max home-loan tenure 30 years.
- Insurance premiums are **never estimated**. Health, HLV and motor tools output a cover/IDV/NCB figure and say so.

## Result shape for the E10 family
`{ version, ...domain fields, view, assumptions, disclaimer }` where `view` is a declarative presentation the web renders with one component:
`headline` + `stats[]` (metrics: `money | percentBps | months | number | text`), optional `verdict`, `chart` (`bar|line|area`, series, rows) and `table`. The domain fields are the stable contract for other clients; `view` is for the web UI.

## Endpoints (all `POST /api/v1/calculators/<slug>`, public)
| Slug | Purpose | Key inputs | Notes |
|---|---|---|---|
| `prepayment` | Part-payment: interest saved, reduce tenure vs reduce EMI | principal, rate, tenure, `monthsPaid`, `prepaymentMinor`, `mode`, `prepaymentFeeBps` | Part-payment applied right after the instalment of `monthsPaid`. Net saving = interest saved - fee. Full outstanding = loan closes. |
| `foreclosure` | Cost to close early | + `foreclosureChargeBps`, `floatingRateIndividual` (0/1), `otherChargesMinor` | Charge on outstanding + GST on charges. Flag zeroes the charge (RBI directions on floating-rate loans to individuals); lender statement is authoritative. |
| `loan-comparison` | 2-3 loans: EMI, interest, fees+GST, total cost, APR | `loans[]` (principal, rate, tenure, processingFeeBps, otherFeesMinor, label) | APR = monthly IRR of (loan - upfront fees) vs EMIs, x12. Not the lender-stated KFS APR. |
| `home-loan-eligibility` | Indicative eligible loan | age, income, co-applicant income, existing EMI, FOIR %, rate, tenure, optional property value | Min(income-based, LTV-based); tenure capped by age 70 and 30 years; reports the limiting factor and down payment. |
| `tax-benefit` | Old-regime 80C / 24(b) / 80E saving | taxable income, principal repaid, other 80C, interest, self-occupied, education interest | Caps from settings; slab tax + 87A + cess before and after; not tax advice, no regime comparison. |
| `debt-consolidation` | 1-3 debts into one loan | `debts[]`, new rate/tenure, fee | Warns when savings come from a longer tenure. Existing-loan foreclosure charges excluded (stated). |
| `emi-vs-rent` | Buy vs rent+invest net worth | price, down payment, loan rate/tenure, rent, rent growth, appreciation, upkeep %, investment return, horizon | Year-by-year series and break-even year; assumptions explicit, outcome flips with inputs (said so). No tax benefits, selling costs or investment tax. |
| `step-up-emi` | Step-up and flexi (interest-only) EMI | principal, rate, tenure, `stepUpBps`, `interestOnlyMonths` | Shows the extra interest of a lower starting EMI. |
| `health-cover` | Rule-of-thumb health cover and base/top-up split | city tier, adults, children, eldest age, existing cover | Settings model; no medical data; no premium. |
| `hlv` | Human life value term cover | ages, income, personal-expense %, growth, discount, liabilities, goals, existing cover, savings | Extends `term-cover` (kept). |
| `motor-idv` | Indicative IDV and NCB discount | listed price, age (months), accessories, claim-free years, own-damage premium (optional) | `indicative: true`; older vehicles flagged "agreed value". |
| `gst-fee` | Fee and GST illustration | loan, processing fee bps, flat/other fees, fees include GST? | Net disbursal and fee share. |

Not built, on purpose: loan-vs-FD style comparisons (not clearly educational without product-specific assumptions), loan-vs-lease (needs asset-specific tax treatment), SIP/PPF/FD/RD. The credit-score simulator belongs to the credit epic.

## Web
- Declarative definitions in `calc/defs.ts` (`CALCULATORS`), one entry per calculator: fields (money / percent / int / select / optional / **sections** for repeated groups such as Loan A/B/C), `build()` converting UI units to API integers with client-side bounds (`convert`). Server remains the authority.
- Generic result view `calc/GenericView.tsx` renders the server `view` (stats, accessible chart with text alternative, table). Legacy five calculators keep their bespoke views.
- **Share link**: every input is mirrored into the query string (`?principal=..&rate=..`), restored on load; "Copy share link" button. Calculator pages are `robots: index` at the clean URL; `robots.txt` disallows `/calculators/*?`.
- **Print**: "Print result" uses the browser print dialog; `@media print` hides header/footer/inputs and prints the URL and the result with assumptions and disclaimer.
- Hub (`/calculators`) groups tools (Loan planning, Compare and switch, Property, Tax and fees, Insurance cover) and links the rate tracker. Header mega-menu and footer link the main tools.
- i18n: hub/page chrome (titles of groups, result, share, print, assumptions) is translatable (English + Hindi); calculator field labels are English for now.

## Rate tracker and price alerts (also E10, "interest-rate tracker with alerts")
- Table `rate_snapshots` (append-only). Job `rates.snapshot` (recurring every 6h, idempotent): for each visible loan product it writes a row when none exists in the last 23h or the range changed; the catalogue publish path may also write rows (`source` distinguishes).
- Public: `GET /rates/:category` (per-lender current range + `updatedOn` + data sources + 180-day series), `GET /rates/history?category=&lender=&days=` (daily min/max series; `lender` is the lender slug).
- Alerts (customer only, ownership enforced; foreign id = 404): `POST /me/price-alerts {productSlug|categoryKey, thresholdBps 5..500, channel?}`, `GET /me/price-alerts` (alerts + last 20 price-alert notifications), `POST /me/price-alerts/notifications/read`, `DELETE /me/price-alerts/:id`. Max 20 active alerts, duplicates 409.
- Semantics: an alert fires when the **lowest advertised rate** (range start) of the watched product (or best across the category) falls by at least `thresholdBps` since the last reference point (creation, then each notification). No schema change was needed: the reference rate is read from the snapshot at that time; creating an alert first writes a baseline snapshot. A fired alert inserts an `in_app_notifications` row (`kind = PRICE_ALERT`, deep link) and sets `last_notified_at`. The `channel` is stored for the CX epic's dispatcher; this epic delivers in-app only.
- Honest labelling: ranges are lender-advertised, "updated on" is shown everywhere, and the table is sorted by rate with an explicit "not a recommendation" note.

## Tests
`test/unit/calculators-tools.spec.ts` (edge cases: zero rate, full pay-off, bounds, caps, LTV bands, age ceiling, GST inclusive/exclusive, APR vs rate), `test/e2e/e9-e10.e2e-spec.ts` (routes, strictness, settings, rates, alerts end to end), `web/src/features/journeys/calc/defs-e10.test.ts`, Playwright `web/e2e/e9-e10.spec.ts`.
