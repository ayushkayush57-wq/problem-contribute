# E4 + E2: eligibility engine, offer matching and application start

Implements `docs/PRD.md` sections 7 (journeys) and 9 (engine). Code: `src/modules/eligibility/`, web `web/src/features/journeys/eligibility/` (public) and `web/src/features/admin-eligibility/` (ops).

## 1. What it does

1. A visitor answers a short, per-category form (no login, no OTP, no PAN) and consents to processing.
2. `POST /eligibility` evaluates **every published product of that category in-process** (pure functions, milliseconds) and returns ranked offers: `ELIGIBLE`, `MAYBE` or `NOT_ELIGIBLE`, each with human-readable reasons, an indicative amount, EMI, rate, APR, total cost and an affordability reading.
3. To save the result, share it or start an application the visitor signs in with mobile OTP. `POST /me/applications/start` turns a chosen offer into a **Lead** through the existing `LeadsService` (partner routing, `fin_ref` attribution, idempotency and consent drift behave exactly as for `POST /leads`) and a customer-owned, expiring, resumable **application draft**.
4. Ops edit versioned eligibility rules in the admin UI, with a test sandbox, version diff and maker-checker approval. Past decisions can be replayed.

Everything is indicative. Results are never presented as an offer, sanction or credit decision.

## 2. Engine layout (`src/modules/eligibility/engine/`, no Nest, no Prisma, no I/O)

| File | Responsibility |
|---|---|
| `rule.schema.ts` | The rule document (zod, strict), JSON Schema export |
| `profile.ts` | Applicant input schema, derived values (age, city tier, state, bands), reference data |
| `checks.ts` | Rule criteria that need only the applicant; rule-from-product-columns; `formatInr` |
| `offer.ts` | Tenure, slab rate selection, FOIR capacity, caps, EMI, fees, APR, affordability |
| `money.ts` | Integer maths: EMI, inverse EMI, APR, fees, GST |
| `evaluate.ts` | Verdict, ranking, sponsored slot; `evaluateAll()` |
| `diff.ts` | Leaf-level rule diff |

`evaluateAll(products, profile, config, now)` is deterministic: same inputs and `now` give byte-identical output, independent of input order. That property is what makes decisions replayable (section 8).

### Verdict

Each criterion yields a reason with a status: `pass`, `fail`, `unknown` (we lack the data), `near` (close, or the amount was capped).

- any `fail` -> `NOT_ELIGIBLE`
- else any `unknown` or `near` -> `MAYBE`
- else `ELIGIBLE`

Missing optional data never produces a rejection: an absent credit score gives `MAYBE` ("Credit score not provided: this lender looks for 700+") unless the rule sets `credit.required`.

### Where a product's rules come from

1. If the product has an **ACTIVE rule version**, that document is the complete rule (authoritative; columns are not merged in).
2. Otherwise the rule is **derived from the E1 columns of `loan_product_details`** (`minAge`, `maxAge`, `maxAgeAtMaturity`, `minMonthlyIncomeMinor`, `employmentTypes`, `supportedCities`, `minWorkExperienceMonths`, `minBusinessVintageMonths`, `minTurnoverMinor`, `minCreditScore`, `minScoreBand`, `employerCategories`, `maxLtvBps`, amount and tenure bounds). Null or empty columns add no restriction. A product with no `loan_product_details` row at all is evaluated as "no restrictions" and shows no figures.

## 3. Rule format (v1)

Stored in `ProductEligibilityRule.rule`. All sections and fields are optional ("missing = no restriction", never zero). Money in paise, shares in basis points, ages in years, durations in months. **Unknown keys are rejected** so a typo cannot silently disable a check. The JSON Schema is served at `GET /admin/eligibility/rule-schema`.

```json
{
  "schemaVersion": 1,
  "age":        { "min": 21, "max": 58, "maxAtMaturity": 65 },
  "income":     { "minMonthlyNetMinor": 2500000,
                  "byCityTierMinor": { "T1": 3500000, "T2": 3000000, "T3": 2500000 },
                  "minAnnualTurnoverMinor": 120000000, "minAnnualProfitMinor": 12000000,
                  "nearMissBps": 500 },
  "employment": { "types": ["SALARIED", "SELF_EMPLOYED_PROFESSIONAL", "SELF_EMPLOYED_BUSINESS", "SELF_EMPLOYED"],
                  "employerCategories": ["GOVT", "MNC"], "minWorkExperienceMonths": 12, "minBusinessVintageMonths": 24 },
  "location":   { "cityTiers": ["T1", "T2"], "cities": ["Pune"], "states": ["KARNATAKA"],
                  "pincodePrefixes": ["560"], "excludedPincodePrefixes": ["5600"] },
  "credit":     { "minScore": 700, "minScoreBand": "700-749", "required": false },
  "obligations":{ "foirBps": 5500 },
  "property":   { "maxLtvBps": 7500, "minValueMinor": 500000000, "propertyTypes": ["RESIDENTIAL"] },
  "loan":       { "minAmountMinor": 5000000, "maxAmountMinor": 250000000, "minTenureMonths": 12, "maxTenureMonths": 60 },
  "segments":   { "requireAny": ["WOMEN"], "exclude": ["GOVT_EMPLOYEE"] },
  "notes": "free text"
}
```

| Section | Semantics |
|---|---|
| `age` | `min`/`max` on age now; `maxAtMaturity`: the tenure is shortened so the age at the last EMI does not exceed it; if even the minimum tenure exceeds it the product is `NOT_ELIGIBLE` |
| `income.minMonthlyNetMinor` / `byCityTierMinor` | Combined (applicant + co-applicant) net monthly income. The tier value overrides the general one. `nearMissBps`: an income within that share below the minimum is `near` (MAYBE), not `fail` |
| `income.minAnnualTurnoverMinor`, `minAnnualProfitMinor` | Self-employed only |
| `employment.types` | `SELF_EMPLOYED` matches both self-employed kinds |
| `employment.employerCategories`, `minWorkExperienceMonths` | Salaried only. `minBusinessVintageMonths`: self-employed only |
| `location` | Tier is derived from pincode/city (heuristic, below); state from the first two pincode digits where unambiguous (unknown state -> `unknown`) |
| `credit` | Self-declared or bureau-verified score. Band floor is parsed from `"700-749"`, `"750+"` or names (`GOOD`=700) |
| `obligations.foirBps` | Existing EMIs + the new EMI may not exceed this share of net income. Default from setting `eligibility.default_foir_bps` (5000) |
| `property.maxLtvBps` | Caps the indicative amount at value x LTV (property, gold value or vehicle price). Requesting more gives `near` and a reduced amount |
| `loan` | Overrides product amount/tenure columns |
| `segments` | Flags come from the applicant (`WOMEN` from gender, `GOVT_EMPLOYEE` from employer category, plus declared flags) |

City tier (documented approximation, `profile.ts`): T1 = Delhi/NCR core, Mumbai, Bengaluru, Chennai, Kolkata, Hyderabad, Pune, Ahmedabad (by 3-digit pincode prefix or city name); T2 = a list of ~50 large cities; everything else T3. Lenders define tiers differently; encode a lender's own list with `location.cities` when it matters.

## 4. Offer calculation

- **Tenure**: requested, else a category default (`DEFAULT_TENURE_MONTHS`, e.g. personal 36, home 240), clamped to the product range and to the age-at-maturity limit. Any adjustment is listed under assumptions.
- **Rate**: the active `LoanRateSlab` rows effective now. A slab applies when every non-null dimension matches (score, income, employer category, LTV, amount, tenure); a dimension the applicant did not provide does not match. Most specific slab wins, then lowest rate. The rate is labelled `ESTIMATED` ("your estimated rate"). With no matching slab the product's minimum rate is used and labelled `STARTING_AT`; with no rate at all it is `UNKNOWN`.
- **Max amount**: minimum of product maximum, collateral cap (LTV), and the FOIR capacity `(income x foir - existing EMIs)` converted back to a principal. `limitedBy` says which one bound. Unknown income: the amount is not income-limited and says so.
- **EMI/APR/cost** (integers only; BigInt fixed point 1e18): reducing-balance EMI (flat-rate products use the flat formula). Upfront fees come from `LoanProductFee` rows of upfront kinds (processing, documentation, stamp duty, legal, valuation, insurance, CERSAI, other), GST 18% where `gstApplicable`; fees flagged `platformFee` are summed separately. With no fee rows the product's maximum `processingFeeBpsMax` (+GST) is used and labelled. APR is the rate at which the discounted EMIs equal the amount received (principal less upfront costs and GST), solved by integer bisection.
- **Affordability**: all EMIs (existing + new) / net income. `<= 40%` comfortable, `<= 50%` watch, above that high, with a plain-language warning.

## 5. Ranking (transparent formula)

```
score = round( (wFit*fit + wRate*rate + wCost*cost + wSpeed*speed + wFeatures*features) / sum(w) )   // each component 0..100
```

| Component | Definition |
|---|---|
| fit | ELIGIBLE 100; MAYBE `70 - 8*near - 5*unknown` (min 0); NOT_ELIGIBLE excluded from ranking |
| rate | min-max over the candidates, lower rate better; unknown = 40 |
| cost | min-max of total cost of credit per rupee borrowed (interest + fees + GST); unknown = 40 |
| speed | instant = 100; by disbursal/TAT hours: <=2 95, <=24 85, <=72 60, <=168 35, else 15; unknown = 40 |
| features | share of: digital process, pre-approved, free prepayment, no foreclosure charge, instant, itemised fee rows |

Weights come from setting `eligibility.ranking_weights` (default 35/25/20/10/10; changes need maker-checker approval). Ties break on lower rate, then product id, so order is stable. The weights and formula are returned with every result and shown in the UI.

**Sponsored** (`loan_product_details.segment_flags` contains `SPONSORED`, until E1 adds a typed flag): sponsorship is **not an input** to the score or the verdict. Only products that are already ELIGIBLE or MAYBE can occupy the sponsored slot (at most `eligibility.sponsored_slots`, default 1, best organic score first; 0 disables). They are returned in a separate `sponsored` array with `placement: "SPONSORED_SLOT"`, `rank: null`, and rendered with a visible "Sponsored" label. An ineligible product can never appear eligible. These properties are covered by unit and property tests.

## 6. API contracts

Envelope `{ "data": ... }`. Money fields are paise strings; rates bps integers. Errors are the platform's RFC 7807 bodies.

### Public

`POST /eligibility` (rate limited: `THROTTLE_ELIGIBILITY_PER_MINUTE`, default 30 per client per minute; counted even for invalid bodies)

```json
{ "profile": { "categoryKey": "personal_loan", "amountMinor": 50000000, "tenureMonths": 36,
               "name": "Asha Verma", "dob": "1990-05-10", "pincode": "560001", "city": "Bengaluru",
               "employmentType": "SALARIED", "netMonthlyIncomeMinor": 8000000, "existingEmiMinor": 0,
               "workExperienceMonths": 48, "details": { "designation": "Engineer" } },
  "consents": [ { "purpose": "ELIGIBILITY_PROCESSING", "version": 1, "granted": true } ] }
```

- Profile keys: strict. `pan`, `phone`, `aadhaar` and any unknown key -> 400. Optional: `purpose`, `gender`, `employerName`, `employerCategory`, `annualTurnoverMinor`, `annualNetProfitMinor`, `businessVintageMonths`, `coApplicantMonthlyIncomeMinor`, `residenceType`, `creditScore` (self-declared), `propertyValueMinor`, `propertyType`, `collateralValueMinor`, `vehiclePriceMinor`, `downPaymentMinor`, `segmentFlags`, balance-transfer and education fields, and `details` (<= 25 scalar answers kept for the application, never used by the engine).
- Consent: `ELIGIBILITY_PROCESSING` must be granted and match the **current** text version. A stale version -> **409** with `currentVersion`; missing text -> 503. `PARTNER_SHARING` may also be sent (recorded with its own artefact). Any other purpose -> 400.
- **201** -> `{ id: "elg_...", accessToken, category, saved: false, expiresAt, evaluatedAt, profile, sponsored: [Offer], offers: [Offer], ineligible: [Offer], meta: { productsEvaluated, ranking: { weights, formula }, disclaimer } }`.
- `Offer`: `offerId, productSlug, productName, lender{id,name}, verdict, placement, rank, matchScore, components{fit,rate,cost,speed,features}, sponsored, reasons[{code,message,passed,status}], amount{indicativeMinor,maxMinor,limitedBy}, rate{bps,label,minBps,maxBps,slabId}, tenureMonths, emiMinor, aprBps, totalInterestMinor, totalCostMinor, totalPayableMinor, fees{basis,upfrontMinor,gstMinor,platformMinor,lines[]}, affordability{emiToIncomeBps,totalObligationsBps,level,warning}, assumptions[], ruleSource{source,version}, speed, dataSource, lastVerifiedAt`.
- Anonymous results expire after `eligibility.anonymous_ttl_hours` (24). Claimed results live `eligibility.saved_ttl_days` (30).

`GET /eligibility/:publicId` with header `X-Eligibility-Token: <accessToken>` (rate limited). Wrong token, unknown id and expired result are all **404**. The token is an HMAC of the public id (nothing stored); keep it out of logs and referrers (the web pages send `no-referrer`).

### Customer (`/me/*`, CUSTOMER principals only; staff tokens get 403)

| Route | Notes |
|---|---|
| `GET /me/eligibility`, `GET /me/eligibility/:publicId` | Own saved results. Someone else's -> 404 |
| `POST /me/eligibility/:publicId/claim` `{ token, consents:[ELIGIBILITY_PROCESSING] }` | Attaches an anonymous result to the signed-in customer (needs the token **and** a fresh consent; recorded against the user). Idempotent for the owner; for anyone else 404 |
| `POST /me/applications/start` `{ eligibilityId, productSlug, consents:[LEAD_SUBMISSION, PARTNER_SHARING], clickId?, landingPage? }` | `PARTNER_SHARING` must be granted (400 otherwise). ELIGIBLE/MAYBE offers only (422 for NOT_ELIGIBLE). Calls `LeadsService.create` with a deterministic idempotency key, so retries never create a second lead. Returns `{ draft, resumeToken, replayed }`; `resumeToken` is shown once (null on replays) |
| `GET /me/application-drafts`, `GET /me/application-drafts/:id` | Own, unexpired drafts only |
| `PATCH /me/application-drafts/:id` `{ stage?, data? }` | Forward-only stages (`DETAILS, KYC, DOCUMENTS, REVIEW`) or `ABANDONED`; data merged, <= 32 KB, encrypted; each save extends expiry |
| `POST /me/application-drafts/resume` `{ token }` | Only the owning customer can resume; the server stores only `sha256(token)` |

The draft stores `{ leadPublicId, data: { eligibilityId, prefill: <profile.details>, ...later steps } }` encrypted in `draft_encrypted`, so the application never asks again for what the check already collected.

### Admin (`/admin/eligibility/*`)

| Route | Permission |
|---|---|
| `GET rule-schema`, `GET rules` (filters `productId,status,page,pageSize`), `GET rules/:id`, `GET rules/:id/diff?against=` | `eligibility:rules_view` |
| `POST sandbox` `{ rule, productId?, profile }` | `rules_view` (evaluates, stores nothing) |
| `POST replay/:publicId?mode=snapshot\|current` | `rules_view` (audited as `eligibility.replayed`; response contains no applicant data) |
| `POST products/:productId/rules` `{ rule?, note?, cloneFromId? }`, `PUT rules/:id`, `DELETE rules/:id`, `POST rules/:id/submit`, `POST rules/:id/retire` | `eligibility:rules_manage` |
| approve/reject the resulting request | `/admin/approvals/:id/approve` needs `approvals:decide` **and** `eligibility:rules_approve`, step-up MFA |

## 7. Rule lifecycle (maker-checker)

`DRAFT` (editable, deletable, max 5 per product) -> `submit` opens approval `eligibility_rule.activate` -> a **different** user with `rules_approve` approves -> `ACTIVE` -> (new version approved, or retirement approved) -> `RETIRED`.

- The approval payload carries a SHA-256 of the rule. If the draft changed after submission the approval fails with 409 ("submit it again"). While an approval is pending, the draft is locked (409 on edit/submit/delete).
- The approver may not be the draft's author, in addition to the platform rule that requester != approver.
- Activating retires the previous ACTIVE version for the product in the same transaction (at most one ACTIVE).
- Non-DRAFT versions are frozen by the database trigger `protect_eligibility_rule_versions`: `rule`, `version`, `product_id` cannot change and the row cannot be deleted. A "change" is always a new version (`cloneFromId` copies one).
- Retirement is also an approval (`eligibility_rule.retire`). A product with no ACTIVE version falls back to its catalogue columns.

## 8. Audit and replay

Each request stores, encrypted (`inputs_encrypted`): the profile, the engine config used (weights, FOIR default, sponsored slots, engine version, timestamp), a snapshot of every product input (terms, fees, slabs, the exact rule document and its version id) and the rendered results. Each product also gets an append-only `eligibility_offers` row (verdict, reasons, amount, rate, APR, EMI, tenure, score, rank, sponsored flag, `rule_version_id`).

`POST /admin/eligibility/replay/:publicId`:
- `mode=snapshot` (default) re-runs the engine on the stored snapshot and compares with what was shown: `identical: true` proves the decision is reproducible. `ruleIntegrity` additionally checks each rule document used against the frozen database row.
- `mode=current` re-runs against today's catalogue, rules and settings and lists what would change.

## 9. Consent and privacy

- Purposes: `ELIGIBILITY_PROCESSING` (required to evaluate), `PARTNER_SHARING` (required to start an application), `LEAD_SUBMISSION` (required by the lead service). `CREDIT_BUREAU_SOFTPULL` belongs to the credit module. Texts are published through the existing consent versioning (`POST /admin/consent-versions`); `scripts/seed-dev.ts` publishes a placeholder for development only.
- Artefacts: evaluation consent is recorded against the request (`subject_type = ELIGIBILITY`), claim consent against the user, lead consents against the lead. Checkboxes are never pre-ticked; the UI shows the exact current text and version.
- Inputs are AES-GCM encrypted; only non-PII bands (`income_band`, `age_band`, `score_band`, `city_tier`) are stored in clear. The IP is stored for abuse handling like other consent artefacts.
- PAN, Aadhaar and phone are not part of the eligibility profile and are rejected by the API. Nothing is shared with a lender before `POST /me/applications/start`.

### Credit module extension point

`ELIGIBILITY_CREDIT_SIGNAL` (exported from `eligibility.service.ts`) is an optional provider `{ signalFor(customerId): Promise<{ score, creditConsentId } | null> }`. When the credit module provides it, scores for customer-bound evaluations come from the bureau (stored with `credit_consent_id`) instead of the self-declared field. On the web, `CreditConsentSlot.tsx` marks where the separate, unticked CREDIT_BUREAU_SOFTPULL consent step belongs; `isValidPan` (`inputs.ts`) is ready for it.

## 10. Settings

| Key | Default | Approval |
|---|---|---|
| `eligibility.ranking_weights` | `{fit:35,rate:25,cost:20,speed:10,features:10}` | yes |
| `eligibility.default_foir_bps` | 5000 | yes |
| `eligibility.sponsored_slots` | 1 | yes |
| `eligibility.anonymous_ttl_hours` | 24 | no |
| `eligibility.saved_ttl_days` | 30 | no |
| `eligibility.draft_ttl_days` | 30 | no |

Env: `THROTTLE_ELIGIBILITY_PER_MINUTE` (30), `THROTTLE_ELIGIBILITY_READ_PER_MINUTE` (120).

## 11. Web

Public (`PublicLayout`): `/check-eligibility` (hub), `/check-eligibility/:category` (personal, home, lap, business, education, car, two-wheeler, gold, balance-transfer, credit-card), `/check-eligibility/results/:id?t=`, `/check-eligibility/continue/:id/:slug?t=`, `/check-eligibility/resume?token=`. Journeys are declared in `config.ts` (steps, fields, option lists, where each answer goes in the payload); `schema.ts` derives validation and the payload from it. Progress autosaves to `sessionStorage` (all access wrapped in try/catch). Entry points: home hero button and a link on loan product pages.

Admin: `/admin/eligibility` (list, new version) and `/admin/eligibility/:id` (schema-aware form generated from `ruleForm.ts`, JSON tab, sandbox, version compare, history, submit/retire/delete with confirmation).

## 12. Known limits

- Fees on conditional events (prepayment, late, bounce) are listed by the catalogue, not folded into APR.
- State/tier derivation is heuristic reference data (section 3).
- Gold loan amount needs an applicant-supplied value estimate; no gold price feed is assumed.
- Expired anonymous requests are not purged by a job yet (offers rows are append-only; a retention purge job should delete them under `app.retention_purge`).
- Pre-approved offers (PRD 9.4) and the ML approval-likelihood model are out of scope here.
