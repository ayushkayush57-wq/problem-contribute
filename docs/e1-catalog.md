# E1 catalogue depth (loans) and E3 static insurance catalogue

Scope: PRD epic E1 (typed loan catalogue, fees, rate slabs, lender master, cost illustration) and the static part of E3
(typed insurance plans, riders, CSR with year and source). The eligibility rule engine, quote engine and credit features are other
epics: this epic only exposes eligibility rule **metadata** (read-only) in the admin product detail.

Schema: all tables and columns come from migration `prd_wave1` (`docs/data-model-wave1.md`). No schema changes were made.

## 1. Principles

- **Never fabricate.** A value the provider did not supply is `null` in the API and "Not supplied" in the UI, never zero, never a guess. Cost illustrations are computed only from supplied data, are labelled indicative, and are `null` when there is no rate.
- **One source of field metadata.** `src/modules/products/category-schemas.ts` defines every typed field (key, label, type, unit, required, help, options, applicability per category). The admin form, server validation of `categoryDetails`, the publish "required" rule and the public pages' labels all derive from it.
- **Units.** Money = integer paise (strings in JSON for bigint columns), rates and ratios = integer basis points, durations in the unit named by the field. The admin UI converts rupees and percent to and from these, with string maths (no floats on money).
- **Maker-checker unchanged.** Drafts are edited by one person, a different person publishes. Rate feed imports need a second person to commit and can be rolled back.

## 2. Category field schema

`GET /admin/product-categories/:id/field-schema` (permission `products:view`) returns

```
{ data: { categoryKey, vertical, schemaKey|null, defaultType|null,
          sections: [ { key, label, target: 'loan'|'insurance'|'categoryDetails',
                        fields: [ { key, label, type, unit?, required?, help?, options?: [{value,label}], min?, max? } ] } ] } }
```

Field `type`: `text, textarea, int, money (paise), percent (bps), bool, enum, list, intlist, url, date`.
`target` tells where the value is stored: `loan` / `insurance` are typed columns of `loan_product_details` / `insurance_product_details`;
`categoryDetails` is the validated JSON column. `required` means *required to publish* (drafts may be partial). Core fields that do not apply to a category
(for example business vintage on a home loan) are not offered.

Category key to schema key (aliases are in `resolveSchemaKey`):

| Vertical | Schema keys (category keys that map to them) |
|---|---|
| LOAN | `personal` (personal_loan), `home` (home_loan), `lap` (loan_against_property), `business` (business_loan), `education` (education_loan), `car` (car_loan), `two_wheeler` (two_wheeler_loan), `gold` (gold_loan), `securities` (loan_against_securities), `balance_transfer` (home_loan_balance_transfer, personal_loan_balance_transfer), `credit_card` (credit_card) |
| INSURANCE | `health` (health_insurance), `term` (term_insurance), `car` (car_insurance), `two_wheeler` (two_wheeler_insurance), `travel` (travel_insurance), `home` (home_insurance), `personal_accident` (personal_accident_insurance), `critical_illness` (critical_illness_insurance), `savings` (savings_insurance) |

A category whose key matches nothing has no `categoryDetails` fields: only the common typed columns, and a non-empty `categoryDetails` is rejected.
`categoryDetails` is validated strictly (unknown keys, wrong types, out-of-range numbers and bad enum values are a 400 with `detail.problems[]` naming the field label).

Public `GET /categories` now also carries `fields: [{ key, label, type, unit, target, options }]` per category so public pages can label typed values.

## 3. Product write API (admin)

`POST /admin/products` and `PATCH /admin/products/:id` accept, besides the previous fields:

- `loan` and `insurance` blocks with all wave-1 typed columns (see DTOs `LoanDetailsDto`, `InsuranceDetailsDto`) plus `categoryDetails`. The block is still a full replacement on PATCH.
- `fees[]` (loan): `{ kind, label, flatMinor? | percentBps?, minMinor?, maxMinor?, gstApplicable?, appliesWhen?, platformFee?, sortOrder? }`. A fee must have a flat amount or a percentage (flat 0 means "nil"). When `fees` is present it replaces all fee rows.
- `rateSlabs[]` (loan): `{ effectiveFrom, effectiveTo?, minScore?, maxScore?, minIncomeMinor?, employerCategory?, minLtvBps?, maxLtvBps?, minAmountMinor?, maxAmountMinor?, minTenureMonths?, maxTenureMonths?, rateBps, feeBps? }`. This is the **next version** of the rate card: it replaces this product's `DRAFT` slabs only; `ACTIVE` and `RETIRED` versions are history and are never edited. The server assigns `version = highest existing + 1`.
- `riders[]` (insurance): `{ key, label, description?, optional?, premiumNote?, sortOrder? }`; replaces rider rows.
- Range violations (min > max, effectiveTo before effectiveFrom, CSR without year and source, premium without source and date...) are a 400 with `detail.problems[]`, not a database error.

`GET /admin/products/:id` additionally returns `loanFees`, `rateSlabs` (all versions, newest first), `riders` and `eligibilityRules` (read-only metadata: version, status, effectiveFrom, note, rule document; the rule engine is owned by the eligibility service).

`GET /admin/products/:id/readiness` (permission `products:view`) returns `{ ready, problems[] }` using exactly the publish rules below.

Insurer statistics (CSR with year and source): `GET /admin/partners/:partnerId/insurer-stats`, `PUT /admin/partners/:partnerId/insurer-stats` (upsert on partner + year + source; permission `partners:edit`; `source` mandatory), `DELETE /admin/insurer-stats/:id`.

Partner lender profile: `PATCH /admin/partners/:id` (and create) accept `lenderKind, rbiLicenceNo, irdaiRegNo, description, websiteUrl (https), cities[], grievanceOfficerName/Email/Phone, customerCarePhone/Email/Url, logoMediaId, ratingValue (0..5), ratingCount, ratingSource, ratingAsOf`. A rating without source and date is rejected.

## 4. Publish rules (re-checked at publish and at scheduled publish)

Unchanged: partner APPROVED, `dataSource`, `lastVerifiedAt` within `catalog.max_data_age_days`, at least one disclaimer, loan has an amount or rate, insurance distribution switch on and at least one exclusion.

New:

| Vertical | Rule |
|---|---|
| Loan | If fees are listed, an APR (`aprBps` or `aprMinBps`) is required. |
| Loan | A KFS URL (`kfsUrl`) **or** enough data for a cost illustration (a rate and a known loan type) is required. |
| Loan | A floating-rate loan names its `benchmark`. |
| Loan, insurance | Every `required` field of the category schema is filled in (for example property types on home loans, destination on education loans, plan variant on health plans). |
| Insurance health, term | The IRDAI `uin` is required. |
| Insurance health, term | A claim settlement ratio, when given, carries `csrYear` and `csrSource` (also enforced on save for every insurance category). |
| Insurance | An indicative premium (`premiumFromMinor`) carries `premiumSource` and `premiumAsOf` (also enforced on save). |

On publish, in one transaction: the `DRAFT` rate slab version becomes `ACTIVE` (approvedBy = publisher), older `ACTIVE` versions end at the new version's start and become `RETIRED` once that moment has passed (a future-dated card never hides rates still in force), and a row is appended to `rate_snapshots` (slab range when slabs exist, else headline min/max rate; nothing is written when no rate is known).

## 5. Public API

`GET /products`, `GET /products/:slug` (same visibility rules as before: published, enabled, partner approved, insurance only while distribution is on) now include:

- all typed `loan` / `insurance` columns and `categoryDetails` (null = not supplied);
- `fees[]`, `rateSlabs[]` (only `ACTIVE` slabs that are in force now), `riders[]`, `insurerStats[]` (latest six, each with year, source, optional sourceUrl);
- `provider`: `kind, logoUrl, rbiLicenceNo, irdaiRegNo, description, websiteUrl, cities, grievanceOfficer{name,email,phone}|null, customerCare{phone,email,url}|null, rating{value,count,source,asOf}|null` (partner contact details and internal notes are never exposed);
- `freshness`: `{ lastVerifiedAt, ageDays, stale, staleAfterDays: 90 }`; clients show a stale-data warning when `stale` is true;
- `costIllustration` (loans; `null` when no rate). Shape: `{ label, indicative: true, sampleAmountMinor, sampleTenureMonths, gstAssumptionBps, method, feesSupplied, scenarios[{label, annualRateBps, emiMinor, totalInterestMinor, upfrontFeesMinor, gstOnFeesMinor, totalPayableMinor, effectiveAprBps}], feeLines[], notIncluded{unquantifiedFees[], contingentCharges[]} }`.

### Cost illustration maths (`src/modules/products/cost-illustration.ts`)

- Sample amount and tenure come from a per-loan-type default (for example personal 5,00,000 over 36 months), clamped into the product's own min/max, and are always disclosed in the response.
- EMI: reducing-balance, fixed-point BigInt maths (scale 1e18), rounded half up to paise; zero rate divides evenly. No float on money.
- Upfront fees: processing, documentation, stamp duty, legal, valuation, CERSAI, bundled insurance. Percent fees are clamped to min/max; GST (18% assumption, stated in the response) is added where the fee is GST-applicable. Contingent charges (late, bounce, prepayment, foreclosure, part-payment, conversion) are listed under `notIncluded`, not summed.
- `totalPayable = EMI x tenure + upfront fees + GST on fees`.
- `effectiveAprBps` is a numeric root-find of the monthly rate that equates net disbursal to the EMI stream (a rate, not money), rounded to whole bps.
- One scenario at the lowest published rate and, if different, one at the highest.

### Comparison (`POST /comparisons`)

Rows are grouped (`group`) and use extra formats `boolean, hours, years`. Loan rows add rate type, benchmark, spread, APR range, effective annual cost (illustrative), rate-by-profile summary, fee rows per kind (processing, prepayment, foreclosure, part-payment, late, bounce, other), LTV, moratorium, age and age at maturity, credit score, experience, vintage, turnover, employer categories, process flags and KFS presence. Insurance rows add UIN, premium payment terms, payout options, indicative premium (with source and date), CSR (cell `source` carries "source (FY year)"), insurer-level CSR, incurred claim and solvency ratios, network hospitals and garages, benefits (pre/post hospitalisation, day care, restoration, bonus, AYUSH, OPD, maternity, NCB, zero-dep, IDV), riders, add-ons, renewal. Category-specific rows (`detail_<key>`) are generated from the same field schema. Not supplied is `available: false`, never zero; no ranking.

## 6. Imports

All imports go through `/admin/imports`: upload (dry run and validation), preview rows, four-eyes commit (the uploader cannot commit), retry failed, rollback.

- **PRODUCTS**: the original 21 columns are unchanged; optional wave-1 columns follow in the template: `rateType, benchmark, spreadBps, aprBps, aprMinBps, aprMaxBps, minAge, maxAge, minMonthlyIncomeMinor, employmentTypes, minCreditScore, minWorkExperienceMonths, minBusinessVintageMonths, instant, preApprovedAvailable, digitalProcess, expectedTatHours, maxLtvBps, prepaymentPolicy, foreclosureChargeBps, moratoriumMonths, topUpAvailable, balanceTransferEligible, kfsUrl, sampleAgreementUrl` and flat fee columns `fee_processing_pct, fee_processing_min_minor, fee_processing_max_minor, fee_prepayment_pct, fee_foreclosure_pct, fee_documentation_flat_minor, fee_late_payment_flat_minor, fee_bounce_flat_minor` (`*_pct` is decimal percent, `1.5` = 1.50%). Fee columns create structured fee rows. Files written for the old template remain valid. `categoryDetails` and slabs are not part of this file (edit in the form / use RATE_SLABS).
- **INSURANCE_PRODUCTS**: optional columns appended: `uin, claimSettlementRatioBps, csrYear, csrSource, incurredClaimRatioBps, solvencyRatioBps, networkHospitalCount, networkGarageCount, preHospDays, postHospDays, dayCareCount, restorationBenefit, ayushCovered, opdCovered, maternityCovered, lifelongRenewal, freeLookDays, premiumPaymentTerms (; separated years), payoutOptions, smokerDifferentiated, tripType, geography, idvMinMinor, idvMaxMinor, zeroDepAvailable, ncbBps, noClaimBonusBps, premiumFromMinor, premiumSource, premiumAsOf, brochureUrl, policyWordingUrl, riders (labels separated by ;)`. A CSR needs year and source; a premium needs source and date.
- **RATE_SLABS** (new): template `GET /admin/imports/templates/rate_slabs`, columns `productSlug, version, effectiveFrom, minScore, maxScore, minIncome, employerCategory, minAmount, maxAmount, minTenure, maxTenure, rateBps, feeBps`. `minIncome`, `minAmount`, `maxAmount` are **whole rupees** (converted to paise). Required: `productSlug, version, effectiveFrom, rateBps`. Validation: product exists, is a loan, is not archived; `version` is strictly higher than the product's highest existing slab version; ranges are ordered; text cells starting with `= + - @` are rejected; duplicates (same product, version, profile) within a file are marked DUPLICATE. Commit creates `ACTIVE` slabs (approvedBy = committer), ends older versions at the new `effectiveFrom`, and appends one `rate_snapshots` row per touched product. Rollback deletes the slabs this import created and re-opens the version they replaced (where it ended exactly when the rolled-back slab started); snapshots already written stay (they are immutable history).

## 7. Admin UI (`web/src/features/admin-catalog`)

- Product form is category-driven: choosing a category loads its field schema; sections and typed inputs (rupees, percent, enum, option checkboxes, lists, bool, date, url) come from the schema; category specifics appear in their own section; required fields are starred.
- Tabs: **Details** (all sections), **Fees** (loan), **Rate slabs** (loan; draft version editable, history read-only, "start from live version"), **Riders** (insurance), **Eligibility** (read-only facts and rule versions).
- The publish checklist shows the client-side mirror of the rules and, beneath it, the server's authoritative `readiness` result.
- Partner page: **Public lender profile** (licence, grievance officer, customer care, sourced rating) and, for insurers, **Claim settlement ratio and solvency** rows with year and source.
- Imports page: RATE_SLABS kind with column guide, commit and rollback wording.

## 8. Public UI (`web/src/features/public`)

Product detail renders: rates (type, benchmark, APR or "ask lender"), the indicative cost illustration, rates by profile, fees table (with GST and conditions), eligibility, process flags, category specifics (labels from the shared field metadata), documents checklist, disclosure links (KFS, sample agreement, brochure, policy wording), and the lender block (licence, grievance officer, customer care, sourced rating). Insurance adds the claims record (plan CSR with FY and source, insurer table with sources, plain-language definition), network, benefits and waiting periods, riders table, add-ons and exclusions. Listing cards show APR, processing fee, amount and tenure (loans) or CSR with FY, cover and network (insurance); APR missing shows "Ask lender". Data older than 90 days (or without a date) shows a stale-data warning on the page, a badge on cards and a badge in the compare header. The compare page renders grouped rows with the new formats.

## 9. Seed data

`pnpm seed:dev-catalog` (refuses `NODE_ENV=production`; `-- --refresh` retires and recreates the `[DEV SAMPLE]` products): 4 sample lenders (bank, NBFC, HFC, fintech) and 4 sample insurers with fake licence numbers and `[DEV SAMPLE]` names; at least 3 products for each of the 11 loan categories (fees, rate slabs, documents, FAQs, valid `categoryDetails`) and each of the 9 insurance verticals (riders, add-ons, UIN placeholders, CSR rows whose source reads "DEV SAMPLE DATA - not a real CSR", sample premiums labelled as sample). Terms are realistic in shape but invented. No sample ratings are created.

## 10. Tests

- `test/unit/cost-illustration.spec.ts`: EMI, fee clamps, GST, effective rate, clamping, no-rate null.
- `test/e2e/e1-catalog.e2e-spec.ts`: field schema, per-category validation (all 20 categories), range errors as 400, publish rules, slab versioning and rate snapshots, public shapes (no leaks), comparison rows, insurer stats, lender profile, PRODUCTS / INSURANCE_PRODUCTS / RATE_SLABS imports including four-eyes and rollback.
- Web vitest: field conversion, payload building, readiness, import guides, server error mapping, public formatting, compare formats.
- Playwright `web/e2e/e1-catalog.spec.ts`: admin creates a home loan with fees and a slab, a second admin publishes, public detail shows fee table and APR and the indicative illustration, compare shows the new rows, axe on the new public content.
