# E3 - Insurance quote engine and journeys (PRD 8.3-8.6)

The LIVE quote side of E3: an adapter-based quote engine, public quote API, and the stepwise quote journey.
The static typed catalogue (plan columns, riders, CSR admin and public detail pages) is a separate piece of work; this engine only *reads* it.

## 1. What is real and what is simulated

| Piece | Status |
|---|---|
| Port/adapter architecture, fan-out, timeouts, caching, persistence, expiry, ranking, filters, select -> lead | Real |
| `GenericHttpQuoteAdapter` (adapter key `http`) | Real, production-shaped skeleton. Not exercised against a real insurer (none signed). Tested against a local HTTP server |
| `SimulatorQuoteAdapter` (adapter key `simulator`) | **Simulator.** Deterministic, invented rating tables for health, term, car, two-wheeler, travel. Every quote row has `simulated: true`; the UI shows a "Simulated quote" badge on cards, the compare table and the confirmation |
| `SimulatorVehicleLookup` (registration -> make/model) | **Simulator.** Plate-derived invented vehicle; plates ending `0000` return "not found" |
| Insurer disclosures / solicitation text | Real text, shown on every results page |

Simulated premiums are never described as verified rates, and `simulated` quotes are never counted in any "verified" claim.

## 2. Architecture (`src/integrations/insurance-quotes/`)

- `types.ts` - canonical model. `InsuranceQuotePort { key, isSimulator, supports(vertical), quote(vertical, inputs, insurer, ctx) }` returns `AdapterOutcome` = `QUOTED { plans[] }` | `DECLINED` | `REFERRED`. `VehicleLookupPort` for registration lookup.
- `request-schemas.ts` - strict zod schema per vertical (unknown keys rejected), band derivation, category/policy-type maps.
- `registry.ts` - `QuoteAdapterRegistry.resolve(adapterKey, integrationMode)`. A simulator resolves only if the row's `mode` is `SIMULATOR` **and** `INSURANCE_QUOTE_ADAPTERS=simulator` **and** `NODE_ENV != production`. A live adapter never serves a `SIMULATOR`-mode row.
- `http.adapter.ts` - config (non-secret, `PartnerIntegration.config`): `endpoint` (public https hostname only), `authScheme` (`bearer`|`header`), `authHeader`, `retries` (default 1, max 2; only network errors, 429, 5xx - never 4xx/auth/bad-response), `breakerThreshold`/`breakerOpenMs` (per-insurer circuit breaker), `timeoutMs`, `verticals` allow-list, `requestMapper`/`mapper` (names of registered mapping hooks). Credential comes from `PartnerIntegration.secretRef`, resolved by `envSecretResolver()` from env `QUOTE_SECRET_<REF>` (mount from the secrets manager); never from config or code. The default wire format is the canonical shape; per-insurer mappers are registered through `HttpAdapterOptions.requestMappers/responseMappers`. `Idempotency-Key` is sent on every call.
- `simulator.engine.ts` / `simulator.adapter.ts` - the simulator family. Integration `config.simulate` = `ok|fail|timeout|slow|decline|refer` (+ `delayMs`, `factorBps`) drives failure testing.
- `normalise.ts` - maps `InsuranceProductDetails` + `InsuranceRider` + latest verified `InsurerStats` (CSR fallback) onto `CanonicalFeatures`. Missing values stay `null` and are listed in `notSupplied`; nothing is guessed. Live-response `features` override the catalogue.
- `pricing.ts` - `priceFor(plan, selectedRiderKeys)`: GST applied once to (base + selected riders), half-up, integer paise. The frontend mirrors this to re-price add-ons.

Adapter selection: for each approved `INSURER` partner with an **enabled** `PartnerIntegration(kind=QUOTE)`, the integration's `adapter` + `mode` pick the adapter. Catalogue plans (`PUBLISHED`, enabled, matching category key or `policyType`) are passed to the adapter; the adapter returns plans keyed by `planCode`, matched back to the catalogue by slug / publicId / UIN to attach canonical features and `productId`.

## 3. Engine behaviour (`src/modules/insurance-quotes/`)

1. `POST /insurance/quotes` validates, requires the current `QUOTE_PROCESSING` consent (409 on stale version, 503 if no text published), writes `insurance_quote_requests` (inputs AES-GCM encrypted with the PII envelope; only coarse `ageBand`/`coverBand`/`cityTier` in clear), one `PENDING` `insurance_quotes` row per insurer, and returns immediately (202).
2. Background parallel fan-out. Each adapter call has its own deadline (`config.timeoutMs`, else `QUOTE_FANOUT_TIMEOUT_MS`, default 6 s) and an `AbortSignal`; late answers after a timeout are dropped. Failures become `ERROR` rows with a generic customer-safe message (`The insurer did not respond in time` / `could not provide a quote`); internals are never returned.
3. Request status: `PENDING` -> `QUOTED` (no errors), `PARTIAL` (some quoted, some errors), `FAILED` (no quote and an error, or no insurer configured). Declined/referred insurers count as responded.
4. Identical requests (hash of vertical + canonical inputs, per insurer/adapter) are served from an in-memory cache for `QUOTE_CACHE_TTL_SECONDS` (default 300). Errors are never cached. Each request still gets its own persisted rows.
5. Expiry: requests live `QUOTE_VALIDITY_MINUTES` (default 60) or the insurer's `validUntil`, whichever is sooner; reads flip them to `EXPIRED` and selection returns 409.
6. A fan-out orphaned by a process restart is reaped on the next read (>35 s old -> pending rows become `ERROR`).

## 4. API

All four are public (`@Public`), rate limited (`THROTTLE_QUOTE_PER_MINUTE`, default 20/min for writes; `THROTTLE_QUOTE_READ_PER_MINUTE`, default 240/min for reads), DTO-validated with whitelist/forbid-unknown. The feature is invisible (404) while setting `compliance.insurance_distribution_enabled` is false.

### `POST /api/v1/insurance/quotes` -> 202
Body: `{ vertical: 'health'|'term'|'car'|'two_wheeler'|'travel', inputs: {...}, contact?: { name?, mobile?, email? }, consents: [{ purpose: 'QUOTE_PROCESSING', version, granted: true }] }`.
`inputs` (money = integer paise, dates `YYYY-MM-DD`):
- health: `members[1..8] {relation, age, gender M|F|O, preExisting[]}`, `pincode`, `sumInsuredMinor`, `policyStructure floater|individual`, optional `annualIncomeMinor`, `tobacco`, `annualPremiumBudgetMinor`.
- term: `dob`, `gender`, `smoker`, `annualIncomeMinor`, `education`, `occupation`, `coverMinor`, `termYears 5..60`, `paymentType regular|limited|single`, optional `pincode`. Age 18-65.
- car / two_wheeler: `registrationNumber` (`KA01AB1234` or Bharat series `22BH1234AA`, normalised upper-case), `make`, `model`, `variant`, `registrationYear`, `city`, `planType`, `previousPolicy {insurer?, ncbPercent 0|20|25|35|45|50, expiryDate, claimLastYear} | null`, `idv {mode recommended|lowest|highest|custom, customMinor?}`, `addOns[]`, `ownerDriverPa`, `ownershipTransfer`, optional `pincode`.
- travel: `destinations[1..6]`, `startDate`, `endDate` (<=365 days, not in the past), `travellers[1..10] {age}`, `tripType single|annual_multi`, `medicalCoverUsd 50000|100000|250000|500000`, `activities[]`.

Response `{ data: { publicId, token, status, insurersTotal, expiresAt } }`. **`token` is the bearer for this request** (HMAC of the publicId with the server secret; nothing stored). Keep it client-side; it is required on read and select.

### `GET /api/v1/insurance/quotes/:publicId` (header `X-Quote-Token`)
Wrong/missing token or unknown id -> 404 (indistinguishable). Query: `insurer` (csv of insurer publicIds), `minCover`/`maxCover`/`minPremium`/`maxPremium` (paise digits), `minCsrBps`, `minNetwork`, `features` (csv: `cashless,restoration,opd,maternity,ayush,zero_dep,lifelong_renewal,no_copay`), `sort` (`premium_asc` default, `premium_desc`, `csr`, `popularity`, `cover`).
Returns `status`, `progress {total, responded, quoted, failed}` ("n of m insurers responded"), per-insurer `insurers[{id,name,state,message}]`, `quotes[]` (each: insurer, planName, `product {slug}` when catalogue-backed, `premium {totalMinor, basePremiumMinor, gstMinor, gstBps, riders[{key,label,premiumMinor,selected}], discounts[]}`, `sumInsuredMinor`, `termYears`, `features` (canonical, with `csr {bps, year, source}` and `notSupplied[]`), `simulated`, `expiresAt`, `selected`), `ranking {sort, note, sponsoredPlacements:false}`, `disclosures {solicitation, simulated}`.
Ranking is transparent: the ordering is exactly the chosen sort; `popularity` is the editorial catalogue order (not sales); plans without a supplied CSR sort last under `csr`; there are no sponsored or advertising slots.

### `POST /api/v1/insurance/quotes/:publicId/select` (header `X-Quote-Token`) -> 201
Body: `{ quoteId?, addOnKeys?, advisor?, name?, phone?, email?, city?, consents[] }`. Either `quoteId` or `advisor: true`.
- Needs consents: `QUOTE_PROCESSING` (current version) and `LEAD_SUBMISSION`; choosing a plan also needs `PARTNER_SHARING` granted. Name/phone fall back to the `contact` given at quote time.
- Creates a lead through `LeadsService.create` (category `health_insurance|term_insurance|car_insurance|two_wheeler_insurance|travel_insurance`, or the catalogue product when the quote references one), so dedupe, assignment, consent records and partner routing all apply. A `lead_events` row (`type SYSTEM`) carries `metadata.topic = INSURANCE_QUOTE_SELECTED | INSURANCE_ADVISOR_CALL`, quote id, add-ons, total and `simulatedQuote`.
- Records the choice in the quote's `breakdown.selection` (no schema change). Re-posting the same choice returns the same reference (`replayed: true`).
- Add-on keys must exist on the quote (400 otherwise); the total is recomputed server-side.
- Response `{ reference, advisor, quote, simulated, whatNext[] }`. A simulated quote creates an enquiry only; the copy says nothing will be issued.
- "Talk to an advisor" is this same endpoint with `advisor: true` (a lead flagged by the topic). The dedicated `POST /insurance/callbacks` hand-off belongs to the callback module.

### `POST /api/v1/insurance/vehicle-lookup`
`{ vertical: 'car'|'two_wheeler', registrationNumber }` -> `{ found, vehicle|null }` (`vehicle.simulated: true` today). Refuses with 503 in production while only the simulator is bound.

## 5. Environment and guard rails

| Variable | Default | Notes |
|---|---|---|
| `INSURANCE_QUOTE_ADAPTERS` | `simulator` (dev/test), `live` (production) | `simulator` is rejected by `validateEnv` in production |
| `QUOTE_FANOUT_TIMEOUT_MS` | 6000 | per-insurer default deadline |
| `QUOTE_CACHE_TTL_SECONDS` | 300 | 0 disables |
| `QUOTE_VALIDITY_MINUTES` | 60 | request/quote validity |
| `THROTTLE_QUOTE_PER_MINUTE`, `THROTTLE_QUOTE_READ_PER_MINUTE` | 20 / 240 | read lazily |
| `QUOTE_SECRET_<REF>` | - | credential for `PartnerIntegration.secretRef` |

The admin System page (`GET /admin/system/status`) lists the quote adapters; in production simulators are not even listed as active, and the registry refuses them.

## 6. Frontend (`web/src/features/insurance/`)

- `/insurance/quote/:vertical` - declarative steps (`verticals.ts`: fields + zod schema per step + `toRequest`), contact and consent last. Answers autosave to `localStorage` (no contact details) and "Continue where you left off?" offers resume. Reg-number "Fetch details" calls the vehicle lookup and falls back to manual entry.
- `/insurance/quote/:vertical/results/:publicId` - polls every second while `PENDING`; "n of m insurers responded" with `role=progressbar`; plan cards (premium incl. GST, cover/IDV, CSR with FY and source, network, cashless, highlights, "Not supplied" where unknown, add-ons that re-price client-side exactly like the server); server-side filters/sort kept in the URL; compare tray up to 4 with a canonical diff table ("Not supplied", differing rows labelled); Continue -> consent dialog -> reference + "What happens next"; "Talk to an advisor". The token lives in `localStorage` under the request id; opening the link elsewhere shows "We cannot open this quote".
- Entry points: a "Get a personalised quote" strip on `/insurance*` listings and a button on insurance product pages whose policy type maps to a vertical.
- Tests: `web/src/features/insurance/insurance.test.ts` (vitest), `web/e2e/e3-quotes.spec.ts` (Playwright: health, term, car, travel, advisor, resume, 320 px + axe).

## 7. Dev data

`pnpm seed:dev-quotes` (also run by `web/scripts/e2e-stack.sh`) creates five insurance categories, a placeholder `QUOTE_PROCESSING` consent text, three `[DEV SAMPLE]` insurers wired to the simulator, and sample catalogue plans (`dataSource: DEV SAMPLE DATA - not real provider terms`). All numbers are invented.

## 8. Not done / follow-ups

- No real insurer is integrated; `http` adapter needs per-insurer mapper hooks and credentials when partners sign.
- Buy hand-off (embedded proposal / redirect + issuance webhook, PRD 8.4) and policy servicing (8.5) are out of scope here.
- Real vehicle lookup (VAHAN or partner) needs a `VehicleLookupPort` implementation.
- Quote cache is per process (fine for one instance; use Redis for several).
- `QUOTE_PROCESSING` consent wording needs counsel (the dev seed text is a placeholder).
