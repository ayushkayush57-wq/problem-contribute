# Part A - Public, Auth, Customer (/me), Account API contracts

Source of truth: controllers/DTOs/services under `src/modules/*`, `src/setup.ts`, `src/common/*`. Base URL: `{API}/api/v1` unless a route says "no prefix". Everything below was read from code; "UNVERIFIED" marks anything inferred.

---
## 0. Global behaviour

### 0.1 Pipeline (src/setup.ts, app.module.ts)
- Global prefix `api`, URI versioning default `v1` -> `/api/v1/...`. Excluded from prefix AND version-neutral: `GET /r/:code`, `GET /sitemap.xml`, `GET /robots.txt`, `GET /metrics`.
- `ValidationPipe({ whitelist:true, forbidNonWhitelisted:true, transform:true })`: **unknown body/query properties => 400** (e.g. do NOT forward `utm_*`, `fin_ref` etc. as query params to the API). Query numbers are coerced where DTO has `@Type(()=>Number)`.
- JSON body limit 200 KB (`JSON_BODY_LIMIT_KB`). Larger -> 413 `PAYLOAD_TOO_LARGE`; malformed JSON -> 400.
- Guards order: ThrottlerGuard -> JwtAuthGuard (Bearer) -> PermissionsGuard. Routes without `@Public()` need `Authorization: Bearer <accessToken>`.
- CORS: `origin = CORS_ORIGINS` (comma list env, explicit https in prod), `credentials:true`, other options default (request headers reflected; **no `exposedHeaders` configured**, so cross-origin JS cannot read `x-request-id`, `Retry-After`, `Cache-Control` etc.). Helmet defaults on; HSTS only in production.
- Every response carries `x-request-id` (echoed from request header if <=128 chars, else generated UUID). Same value is `correlationId` in errors.
- Rate limiting: global default **120 req/min per IP** (`THROTTLE_DEFAULT_PER_MINUTE`); per-route overrides noted. Shared across instances only if REDIS_URL set. Exceed => **429** problem body. Behind LB `TRUST_PROXY` hops define the IP.
- Money: DB BigInt minor units (paise, INR). **JSON serialises BigInt as decimal STRING** (e.g. `"500000000"`). Calculator endpoints instead use plain JSON **numbers** (integers, paise). Rates are basis points (1050 = 10.50%) integers.
- Dates: ISO-8601 UTC strings (`2026-10-24T10:00:00.000Z`).
- IDs: public API never exposes internal UUIDs for customer-facing objects; uses `publicId` strings (`lead_xxxxxxxxxxxx`, `app_...`, `cus_...`, partner `publicId`). Products identified by **slug**.

### 0.2 Success envelope - NOT uniform (important)
There is **no global response interceptor**. Each controller builds its own shape:
- Most JSON routes: `{ "data": <payload> }` (+ `"meta"` only on paginated lists).
- **Auth routes (`/auth/login`, `/auth/mfa/enroll`, `/auth/mfa/verify`, `/auth/refresh`, `/auth/step-up`) return the payload RAW (no `data` wrapper)**: e.g. `{ "accessToken": "...", "expiresIn": 600 }`.
- `POST /customer/auth/otp/verify` and `POST /portal/auth/login` ARE wrapped: `{ data: { accessToken, expiresIn, ... } }`. Frontend needs one adapter per flow.
- Health routes: raw `{ "status": "ok" }`. `GET /account/notification-preferences` returns `{ data: [...], note: "..." }` (`note` is a sibling of `data`, not in `meta`).
- 204 routes return empty body. `sitemap.xml` XML, `robots.txt` text, `media/:id`, `files/:token` binary, `r/:code` 302.
- Unavailable-by-design `POST /calculators/premium` returns a problem-shaped body with status 501.

### 0.3 Error envelope (src/common/filters/all-exceptions.filter.ts) - RFC7807-ish, every error
```json
{ "type":"about:blank", "title":"<exception message>", "status":409, "code":"CONFLICT",
  "correlationId":"<uuid>", "detail": <string | string[] | object> }
```
- `code` = Node HTTP status enum NAME of `status`: `BAD_REQUEST, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, PAYLOAD_TOO_LARGE, UNPROCESSABLE_ENTITY, TOO_MANY_REQUESTS, NOT_IMPLEMENTED, SERVICE_UNAVAILABLE, INTERNAL_SERVER_ERROR`. There is **no domain error code** except via `detail.code` (see STEP_UP_REQUIRED).
- `detail` omitted for >=500 (title forced to "Internal Server Error").
- `detail` shapes: validation failure => `string[]` of class-validator messages (e.g. `["phone must match /^[+0-9][0-9 ()-]{7,17}$/ regular expression","property foo should not exist"]`); plain exception => string (e.g. `"Invalid credentials"`, `"Unauthorized"`, `"Not Found"`); structured exception => object `{ message, ...extras }` (examples: consent drift `{ "message":"Consent text has changed; please review and accept again", "currentVersion":3 }`; step-up `{ "message":"Step-up authentication required", "code":"STEP_UP_REQUIRED" }` - **status 403, top-level code "FORBIDDEN"; detect via `detail.code === "STEP_UP_REQUIRED"`**).
- Pattern: 401 = missing/invalid/expired access token OR bad credentials; 403 = wrong principal type / missing permission / step-up; 404 also used to hide existence.

### 0.4 Pagination
- Offset style `?page=1&pageSize=N`. Response `{ data: [...], meta: { page, pageSize, total, sort? } }`.
- Public product list: pageSize default 20, max 50; `page` min 1 (no max). `meta.sort` is the sort key or the literal string `"featured order (editorial, not a quality ranking)"` when unspecified.
- `/me/*` lists are NOT paginated (fixed take 100 for leads/applications; saved-products & privacy-requests unbounded). FAQ list unpaginated.

### 0.5 Principal types
`UserType`: STAFF, CUSTOMER, AFFILIATE, INFLUENCER, SERVICE. Customers: phone-OTP login. Staff: email+password+TOTP MFA (mandatory). Affiliate/influencer: email+password (`POST /portal/auth/login`, no MFA). Any path `/api/v1/admin/**` is staff-only regardless of annotations.

---
## 1. Token & cookie lifecycle

| Item | Value |
|---|---|
| Access token | JWT HS256, claims `{sub,typ,sid,mfa,use:"access"}`. TTL `ACCESS_TOKEN_TTL_SECONDS` default **600s** (60-3600). Sent as `Authorization: Bearer`. Body field `expiresIn` = seconds. Token is NOT stored in cookie. |
| Refresh token | Opaque 48-byte random, stored hashed server-side. Cookie name **`refresh_token`**, `HttpOnly`, `Secure` only when NODE_ENV=production, **`SameSite=Strict`**, **`Path=/api/v1/auth`**, `Expires` = now + `REFRESH_TOKEN_TTL_SECONDS` (default **7 days**). No `Domain` attribute (host-only). Same cookie used for staff, customers, affiliates/influencers (all set the same name/path). |
| CSRF | No CSRF token. Defence = SameSite=Strict + path scope + refresh returns token in body only (cross-site pages cannot read it). **Consequence: the frontend must be SAME-SITE with the API** (e.g. `app.x.com` + `api.x.com`, or same-origin reverse proxy). A different registrable domain will never send the cookie. Fetch must use `credentials:"include"` (and CORS_ORIGINS must list the web origin). Dev over http works since Secure=false outside production. |
| Rotation | Every `POST /auth/refresh` rotates: old session row is marked rotated+REVOKED immediately and a new session (new `sid`) + new refresh cookie + new access token are issued. **The previous access token stops working right away** (JwtAuthGuard checks `session.revokedAt`) - swap the new token in atomically; in-flight requests carrying the old token get 401 and should retry once after refresh. |
| Reuse detection | Presenting an already-rotated/revoked refresh token => whole token family revoked + 401. **Two concurrent refreshes with the same cookie (two tabs, StrictMode double-effect) will log the user out.** Use a single-flight promise per tab and a cross-tab lock (`navigator.locks` / BroadcastChannel). |
| Session idle | None; absolute expiry = refresh cookie expiry (sliding: each rotation issues a fresh 7d). Disabled user (`status != ACTIVE`) => 401 on next request instantly. |
| Step-up | `mfaVerifiedAt` stored on session; claim `mfa` epoch secs. Step-up-gated routes require MFA age <= `STEP_UP_WINDOW_SECONDS` (default **300s**, 30-900). Refresh preserves original `mfaVerifiedAt` (window does NOT slide on refresh). |
| Boot sequence for SPA | On load: `POST /auth/refresh` (credentials include, empty body). 200 -> keep `accessToken` in memory only; 401 (no/expired cookie) -> unauthenticated. Then schedule refresh ~`expiresIn-60`s or on 401. Which principal you are is not returned by refresh: decode JWT claim `typ` (`STAFF|CUSTOMER|AFFILIATE|INFLUENCER`) or call `GET /me` (customer) / `GET /portal/me` (publisher). |
| Logout | `POST /auth/logout` requires a **valid** access token (refresh first if expired); revokes the session, clears cookie (`Path=/api/v1/auth`). `POST /auth/logout-all` revokes all sessions of the user. |

---
## 2. Authentication routes

Limits: all `/auth/*` POSTs below (except logout/logout-all) `@Throttle` **10/min per IP** (`THROTTLE_LOGIN_PER_MINUTE`).

### 2.1 Staff login flow states
```
POST /auth/login {email,password}
   -> 200 { mfaToken, mfa:"ENROLL" }   user has no confirmed TOTP
        -> POST /auth/mfa/enroll {mfaToken} -> {secret, otpauthUrl}  (show QR; user adds to authenticator)
        -> POST /auth/mfa/verify {mfaToken, code}  -> tokens + cookie   (first valid code CONFIRMS the factor)
   -> 200 { mfaToken, mfa:"VERIFY" }   user has confirmed TOTP
        -> POST /auth/mfa/verify {mfaToken, code}  -> tokens + cookie
```
There is NO state where login returns an access token directly: staff always pass MFA. `mfaToken` is a JWT (`use:"mfa"`), TTL **300s**, not usable as bearer.

#### POST /auth/login | public
- Body `{ email: string (valid email, <=254), password: string (1-200) }`. Email lowercased server-side; only `STAFF` users match (customers/affiliates cannot use this).
- 200 raw: `{ "mfaToken": "<jwt>", "mfa": "ENROLL" | "VERIFY" }`
- Errors: 400 validation; **401 `detail:"Invalid credentials"`** for wrong password, unknown user, disabled user and locked account alike (indistinguishable); 429. Lockout: `LOGIN_MAX_FAILURES` (5) consecutive failures (password or MFA) => locked `LOGIN_LOCK_SECONDS` (900s), reported as the same 401.

#### POST /auth/mfa/enroll | public (needs mfaToken)
- Body `{ mfaToken: string (<=2000) }`. 200 raw `{ "secret": "<base32>", "otpauthUrl": "otpauth://totp/FinMarketplace:<email>?secret=...&issuer=FinMarketplace&algorithm=SHA1&digits=6&period=30" }`.
- Each call regenerates the secret while unconfirmed (previous QR becomes invalid). Errors: 401 bad/expired mfaToken; **403 `MFA already enrolled`**; 429.

#### POST /auth/mfa/verify | public (needs mfaToken)
- Body `{ mfaToken: string, code: string /^\d{6}$/ }`. TOTP SHA1/6 digits/30s, window +-1 step, replay-protected (a code/time-step can be used once).
- 200 raw `{ "accessToken": string, "expiresIn": 600 }` + `Set-Cookie: refresh_token=...` (see section 1). Session created with `mfaVerifiedAt = now` (step-up satisfied for 300s).
- Errors: 401 `Invalid code` (counts toward lockout) / bad mfaToken / locked / disabled; 429.

#### POST /auth/refresh | public (cookie)
- No body, no Authorization. Reads cookie `refresh_token`. 200 raw `{ accessToken, expiresIn }` + rotated cookie. 401 if cookie absent/unknown/expired/reused/user inactive (no detail beyond "Unauthorized"). Works for all principal types.

#### POST /auth/step-up | any authenticated (Bearer)
- Body `{ code: /^\d{6}$/ }`. Requires a CONFIRMED TOTP factor (customers/affiliates have none -> always 401). 200 raw `{ accessToken, expiresIn }` - **a new access token with fresh `mfa` claim; refresh cookie is not re-issued**. Replace the in-memory token and retry the 403 STEP_UP_REQUIRED call. Wait for the next 30s TOTP code if you just used one in `mfa/verify` (replay guard => 401 `Invalid code`).
- Errors: 401 Invalid code; 429.

#### POST /auth/change-password | any authenticated with a password (staff, affiliate, influencer)
- Body `{ currentPassword: string(1-200), newPassword: string(12-128, must contain lower+upper+digit) }`. 204 empty. Revokes all OTHER sessions, keeps current one (keep using current access token).
- Errors: 401 `Invalid credentials` (wrong current; also always for customers - they have no password); 400 `New password must differ from the current one` or validation (`Password needs upper, lower and a digit`); 429.

#### POST /auth/logout , POST /auth/logout-all | Bearer (any type)
- No body. 204. Clears cookie. No explicit throttle beyond global.

#### POST /auth/password-reset/request | public | staff/affiliate/influencer only
- Body `{ email }`. Always **202** `{ "data": { "message": "If an account exists for that address, a reset link has been sent." } }`. Link emailed: `${PASSWORD_RESET_URL or PUBLIC_BASE_URL/reset-password}?token=<token>`; token TTL 30 min, max 3/h per user. 429 only via IP throttle.
#### POST /auth/password-reset/confirm | public
- Body `{ token: string(20-200), newPassword: (12-128, upper+lower+digit) }`. 204. 400 `This reset link is invalid or has expired`. Ends all sessions; MFA unchanged.

#### (outside scope, for completeness) POST /portal/auth/login | public | affiliate & influencer
- Body `{ email, password(1-200) }` -> 200 `{ data:{ accessToken, expiresIn } }` + same cookie. 401 `Invalid credentials`. `POST /portal/register` (public, 10/min) exists; `GET /portal/me` returns publisher profile. Documented in the affiliate/influencer part.

### 2.2 Customer OTP auth (`/customer/auth/otp/*`, 10/min per IP each)
Customers are phone-number identities; account is auto-created on first successful OTP verify.

#### POST /customer/auth/otp/request | public
- Body `{ phone: string /^[+0-9][0-9 ()-]{7,17}$/ }`. Server normalises to Indian mobile: strip spaces/()-, optional `+`, optional `91` or `0` prefix, then must match `[6-9]\d{9}` else **400 `Invalid mobile number`**.
- 200 `{ "data": { "sent": true, "expiresInSeconds": 300 } }` (same answer for known/unknown number).
- Errors: **429 `Please wait before requesting another code`** (30s cooldown per phone); **429 `Too many codes requested. Try again later`** (5 per rolling hour per phone); IP throttle 429; **503 `SMS provider not configured` in production** (only `simulator` provider exists - OTP login cannot work in prod until a real SMS adapter is added; in dev the code is logged server-side at debug level). 6-digit code, valid 5 min.

#### POST /customer/auth/otp/verify | public
- Body `{ phone: string (same rule), code: /^\d{6}$/, name?: string(2-100) }`. `name` only used when the customer is created (isNew).
- 200 `{ "data": { "accessToken": string, "expiresIn": 600, "customer": { "publicId": "cus_xxxxxxxxxxxx", "isNew": boolean } } }` + `Set-Cookie: refresh_token` (same cookie). Session has no MFA.
- Errors: 401 `Invalid or expired code` (wrong code, expired, >=5 attempts per challenge, consumed, anonymised account); 401 `Account unavailable` (disabled); 400 `Invalid name`; 400 phone; 429.
- After login use `POST /auth/refresh` for rotation and `POST /auth/logout` to leave.

---
## 3. Catalog (public, `@Public`, global 120/min)

Visibility rule (all public catalog endpoints, lead creation by slug, comparisons): product `status=PUBLISHED && enabled && partner.status=APPROVED && category.active`, and **INSURANCE vertical products/categories are hidden unless setting `compliance.insurance_distribution_enabled` is true (default FALSE)**. Invisible => absent from lists / 404 on detail.

### GET /products | public | Cache-Control `public, max-age=60, s-maxage=300` (server also caches 5s per distinct query)
Query (all optional; unknown params => 400):
| param | type / validation |
|---|---|
| `category` | category key, `/^[a-z][a-z0-9_]{1,50}$/` (e.g. `personal_loan`) |
| `vertical` | enum `LOAN | INSURANCE | OTHER` |
| `partner` | provider public id string <=60 (matches `provider.id`) |
| `city` | string <=60; loans: kept if `supportedCities` empty or contains EXACT value (case-sensitive); non-loan products always pass |
| `amountMinor` | int >=0 (paise); loans only: keeps `maxAmountMinor` null or >= value; **products without loan details are EXCLUDED when this is set** |
| `q` | string <=100; case-insensitive substring on product `name` only |
| `sort` | `name` (A-Z) \| `rate_asc` (loan.minRateBps asc, nulls last) \| `updated` (updatedAt desc); invalid => 400. Default = `sortOrder asc, name asc` (editorial; not a quality ranking) |
| `page` | int >=1 (default 1) |
| `pageSize` | int 1-50 (default 20) |
Response: `{ "data": [PublicProduct...], "meta": { "page":1,"pageSize":20,"total":123,"sort":"name" | "featured order (editorial, not a quality ranking)" } }`

### GET /products/:slug | public | same Cache-Control
- `:slug` free string. 200 `{ "data": PublicProduct }`. **404** (`detail:"Not Found"`) if missing/not visible.

### PublicProduct schema (exact projection `toPublic`)
```jsonc
{
  "slug": "hdfc-personal-loan",           // string, URL id
  "name": "string",
  "summary": "string|null",               // <=400
  "description": "string|null",           // plain text/markdown-ish, <=10000, NOT sanitised html - treat as text
  "benefits": ["string"],                 // <=30
  "category": { "key":"personal_loan", "name":"Personal Loan", "vertical":"LOAN|INSURANCE|OTHER" },
  "provider": { "id":"<partner publicId>", "name":"<partner displayName>" },   // no logo/url field exists
  "faqs": [ { "q":"string", "a":"string" } ],     // JSON column, shape q/a (not question/answer)
  "disclaimers": ["string"],
  "documentsRequired": ["PAN","AADHAAR", ...],    // free strings; also become the application document checklist docType
  "seo": { "title":"metaTitle||name", "description":"metaDescription||summary" },
  "dataSource": "string|null",            // provenance of numbers
  "lastVerifiedAt": "ISO|null",
  "publishedAt": "ISO|null",
  "loan":      { ...LoanDetails },        // KEY ABSENT unless the product has loan details
  "insurance": { ...InsuranceDetails },   // KEY ABSENT unless insurance details exist
  "attributes": [ { "key":"string","value": number|string|boolean|null,"unit":"string|null","source":"string|null","verifiedAt":"ISO|null" } ],
  "notice": "Rates, charges and terms are supplied by the provider and are indicative. Final terms are subject to the provider's approval."
}
```
NOT exposed: product UUID, publicId, partnerApplyUrl, sortOrder, revision/author data, partner contacts. There is NO image/logo/thumbnail field, no rating, no price, no `featured` flag.

**LoanDetails** (`product.loan`; null = "not supplied", NEVER zero; BigInt fields are strings):
`loanType: string` (free text e.g. PERSONAL/HOME/GOLD/LAP/BUSINESS/AUTO - not an enum), `minAmountMinor: string|null`, `maxAmountMinor: string|null`, `minRateBps: int|null` (0-10000), `maxRateBps`, `aprBps`, `minTenureMonths: int|null` (1-480), `maxTenureMonths`, `processingFeeBpsMin: int|null` (0-2000), `processingFeeBpsMax`, `otherCharges: string|null`, `minAge: int|null` (18-100), `maxAge`, `employmentTypes: string[]` (free strings, e.g. SALARIED, SELF_EMPLOYED), `minMonthlyIncomeMinor: string|null`, `supportedCities: string[]` (empty = nationwide), `repaymentFrequency: string|null`, `prepaymentTerms|foreclosureTerms|eligibilityNotes: string|null`, `extra: object` (per-loan-type free JSON, e.g. LTV for gold, property type for LAP; keys not schema-enforced).
**InsuranceDetails** (`product.insurance`): `policyType: string` (free: TERM/HEALTH/...), `minCoverMinor|maxCoverMinor: string|null`, `minEntryAge|maxEntryAge: int|null` (0-100), `minTermYears|maxTermYears: int|null` (1-100), `premiumFrequencies: string[]`, `premiumNote: string|null` (indicative text only, never a quote), `waitingPeriodDays: int|null`, `copayPercent: int|null` (0-100), `deductibleMinor: string|null`, `roomRentLimit: string|null`, `exclusions: string[]`, `addOns: object[]` (free JSON), `claimProcess|renewalTerms: string|null`, `extra: object`.
**Category-specific attributes**: generic `attributes[]` key/value rows (key `/^[a-z][a-z0-9_]{1,50}$/`, max 60 per product). Each category has an admin-defined `attributeSchema` `[{key,label,type:'number'|'text'|'bool',unit?,comparable?}]` but it is **NOT exposed by any public endpoint** (only `GET /admin/product-categories`). So the frontend has no API source for attribute labels/units/types per category; use `unit` on each attribute and the key (comparisons endpoint uses the raw key as label). Dev seed categories: `personal_loan`, `home_loan` (LOAN), `term_insurance`, `health_insurance` (INSURANCE); categories are data, any key may exist.

### Categories / search endpoints
- **There is NO public category list endpoint** (no `GET /categories`, `/product-categories`, `/verticals`, no facets/counts, no search-suggest). Category keys must be hard-coded in the frontend or derived from `category` in product list results; sitemap implies page routes `/category/{key}` and `/products/{slug}` on the web app (these are frontend routes to build).

### POST /comparisons | public (200)
- Body `{ slugs: string[] }`: 2-4 items, unique, each `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`.
- Errors: 400 (validation; or `Only products in the same category can be compared`); **404** `One or more products are not available for comparison`.
- 200:
```jsonc
{ "data": {
  "category": "personal_loan",
  "products": [ { "slug","name","provider":"<displayName string>" } ],           // requested order
  "rows": [ { "key":"rate_min","label":"Interest rate (from)",
              "format":"money|bps|months|text|number|list|percent|days",
              "cells":[ { "slug","available":boolean,"value": string|number|string[]|null,"source":"string|null","verifiedAt":"ISO|null" } ] } ],
  "ranking": "Not applied...", "notice": "..." } }
```
Row keys LOAN: `rate_min, rate_max, apr, amount_min, amount_max, tenure_min, tenure_max, fee_min, fee_max, other_charges, min_income, employment, prepayment, foreclosure` (money = paise string; bps = int; months int; list = string[]). INSURANCE: `cover_min, cover_max, entry_age_min, entry_age_max, waiting, copay, deductible, room_rent, exclusions, renewal, claim`. OTHER vertical: no fixed rows. Then one row per distinct attribute key: `key:"attr_<key>"`, `label:<key>`, `format:"text"` (value number|string|bool|null). `available:false` means not supplied (never zero). Not cached (POST). Tip: requested order preserved.

---
## 4. Calculators (public, `/calculators/*`, global 120/min, no cache headers). All integers; money = paise as JSON **numbers** (<= 1e12 so exactly representable). Every success is `{ data: {...} }`. Out-of-range semantic errors from the maths layer => 400 with message (e.g. `principal out of range`, `invalid ages`).

Common constants (from `GET /calculators/meta`): `maxPrincipalMinor=1_000_000_000_000`, `maxTenureMonths=480`, `maxRateBps=10000`.

1. **POST /calculators/emi** (200) body `{ principalMinor:int 1..1e12, rateBps:int 0..10000, tenureMonths:int 1..480 }` -> `data: { version:"emi-v1", emiMinor, totalInterestMinor, totalPayableMinor, disclaimer }`.
2. **POST /calculators/schedule** (200) same body -> same as emi plus `rows:[{month,emiMinor,principalMinor,interestMinor,closingBalanceMinor}]` (up to 480 rows; last row absorbs rounding residue).
3. **POST /calculators/affordability** (200) body `{ monthlyIncomeMinor:int 1..1e12, existingEmiMinor:int 0..1e12, foirPercent:number 1..80, rateBps:int 0..10000, tenureMonths:int 1..480 }` -> `data:{ version:"affordability-v1", maxEmiMinor, maxPrincipalMinor, assumptions:string[], disclaimer }` (both 0 when no headroom; rounded DOWN).
4. **POST /calculators/balance-transfer** (200) body `{ outstandingMinor:int 1..1e12, remainingMonths:int 1..480, currentRateBps:int 0..10000, newRateBps:int 0..10000, newTenureMonths?:int 1..480, processingFeeBps:int 0..1000, otherChargesMinor:int 0..1e12 }` -> `data:{ version:"bt-v1", currentEmiMinor, newEmiMinor, currentTotalPayableMinor, newTotalPayableMinor, transferCostsMinor, netSavingsMinor (may be negative), worthConsidering:boolean, assumptions:string[], disclaimer }`.
5. **POST /calculators/term-cover** (200) body `{ age:int 18..80 (DTO max 80), retirementAge:int 19..75 (must be > age), annualIncomeMinor:int 1..1e12, liabilitiesMinor:int 0.., existingCoverMinor:int 0.., savingsMinor:int 0.., incomeMultiple:int 1..30 }` -> `data:{ version:"term-cover-v1", suggestedCoverMinor, incomeMultipleUsed, yearsToRetirement, assumptions:string[], disclaimer }`. (Does not depend on the insurance-distribution switch.)
6. **POST /calculators/premium** -> always **HTTP 501**, body `{ type,title:"Not available",status:501,code:"NOT_IMPLEMENTED",detail:"Premium estimates require an insurer-issued quote..." }` (no `correlationId`). Do not build UI that depends on it.
7. **GET /calculators/meta** -> `data:{ versions:{emi,affordability,balanceTransfer,termCover}, limits:{maxPrincipalMinor,maxTenureMonths,maxRateBps}, disclaimer, rounding }`.
(There are 7 routes incl. premium & meta; there is NO prepayment/part-payment, SIP, tax or eligibility calculator.) Validation errors (e.g. float for int field) => 400 with message array.

---
## 5. Leads (public capture)

### POST /leads | public | HTTP **202** | throttle `THROTTLE_LEAD_PER_MINUTE` default **20/min per IP**
Headers: `Idempotency-Key` optional, `/^[A-Za-z0-9_-]{8,64}$/` else 400 `Invalid Idempotency-Key`. Same key + same body => replays prior result (same `reference`, no new lead; response is identical/uniform). Same key + different body => **422** `Idempotency-Key reused with a different request`. Generate a UUID per form submission attempt and reuse on retries.
Body (unknown fields => 400):
| field | type | req | validation |
|---|---|---|---|
| productSlug | string | one of productSlug/categoryKey | `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`; wins over categoryKey |
| categoryKey | string | one of | `/^[a-z][a-z0-9_]{1,50}$/` (general category enquiry w/o product) |
| name | string | yes | length 2-100 |
| phone | string | yes | `/^[+0-9][0-9 ()-]{7,17}$/` AND must normalise to Indian mobile (`[6-9]\d{9}` after stripping +91/91/0) else 400 `Invalid mobile number` |
| email | string | no | valid email <=254 |
| city | string | no | 2-80 |
| requestedAmountMinor | int | no | 1..1_000_000_000_000 (paise; JSON number) |
| consents | array | yes | 1-6 items `{ purpose: /^[A-Z][A-Z0-9_]{2,60}$/, version: int>=1, granted: boolean }` |
| clickId | string | no | `/^[A-Za-z0-9_-]{6,64}$/` - value of `fin_ref` query param from affiliate redirect |
| promoCode | string | no | `/^[A-Za-z0-9_-]{3,32}$/` |
| landingPage | string | no | internal path `/^\/[A-Za-z0-9\-._~/%]{0,200}$/` |
Consent rules: must include `{purpose:"LEAD_SUBMISSION", granted:true, version:<current>}` (fetch via `GET /consent/LEAD_SUBMISSION/current`). Other purposes (e.g. `PARTNER_SHARING`, `MARKETING_COMMS`) must carry their current version too; `granted:false` is allowed for optional ones.
200-series response: **202** `{ "data": { "reference": "lead_xxxxxxxxxxxx", "message": "Your enquiry has been received." } }` - identical even for duplicates (duplicates are silently flagged DUPLICATE server-side; no existence leak).
Errors: 400 (validation; `productSlug or categoryKey is required`; `Consent to process your enquiry is required`; invalid phone; `Invalid Idempotency-Key`); **404** `Product not available` / `Category not available`; **409** consent drift -> `detail:{ message:"Consent text has changed; please review and accept again", currentVersion:n }` (or for other purpose `{message:"Consent text for X is unavailable or has changed", purpose:"X"}`) -> refetch consent text, re-show, resubmit; **422** idempotency mismatch; **503** `Consent text is not configured`; 429.
Notes: lead created with source `WEB`; works logged-out (no Bearer needed; a Bearer is ignored - leads from logged-in customers are NOT auto-linked to the customer, so `/me/leads` will not list leads created via this endpoint - **GAP**, see section 11). Customer-visible status mapping: see 8.3.

### GET /consent/:purpose/current | public | cached 3s server-side
- `:purpose` e.g. `LEAD_SUBMISSION`, `PARTNER_SHARING`, `MARKETING_COMMS` (seeded in dev; others admin-published via `/admin/consent-versions`).
- 200 `{ "data": { "purpose","version": int,"text": string,"effectiveAt":"ISO" } }` or `{ "data": null }` when no active text (HTTP 200, not 404 - check for null). No Cache-Control header set.

---
## 6. CMS / content / misc public

### GET /content/*slug | public | `Cache-Control: public, max-age=60, s-maxage=300`
- `slug` may contain `/` (nested, e.g. `/api/v1/content/guides/personal-loan-eligibility`). Slug pattern for authors: `[a-z0-9-]+(/[a-z0-9-]+)*`; reserved prefixes (admin, api, portal, me, r, files, sitemap, robots, customer, webhooks, health) cannot be created. Only status `PUBLISHED`. 404 `Not Found` otherwise.
- 200 `{ data }`:
```jsonc
{ "slug":"guides/x", "type":"PAGE|ARTICLE|LANDING|GLOSSARY|COMPARISON|CATEGORY",
  "title":"string", "excerpt":"string|null",
  "html":"<sanitised HTML>",            // markdown rendered + sanitised server-side; safe to inject; tags: h1-h4,p,ul,ol,li,strong,em,b,i,a,blockquote,code,pre,hr,br,table,thead,tbody,tr,th,td,img(https only),sup,sub; links get rel="noopener noreferrer nofollow"; raw HTML in markdown is escaped
  "author": { "name","slug","bio":"string|null","credentials":"string|null" } | null,
  "publishedAt":"ISO|null","updatedAt":"ISO",
  "sources":["string"],                 // citations for financial claims
  "breadcrumbs":[ {"name","path"} ],    // always starts {Home,"/"}, optional parent, then current ("/"+slug)
  "related":[ {"slug","title"} ],
  "seo": { "title","description":"string|null","canonical":"/path","robots":"index, follow|noindex, nofollow",
           "og":{ "title","description":"string|null","imageMediaId":"uuid|null" } },   // image URL = /api/v1/media/{imageMediaId}
  "structuredData":[ {schema.org BreadcrumbList}, {Article (type ARTICLE only)} ] }   // render as JSON-LD
```
No list/index endpoint for content (no blog listing, no by-type/by-category query, no search) - **GAP**. `type=CATEGORY`/`LANDING` pages are only retrievable by exact slug.

### GET /faqs | public | `Cache-Control: public, max-age=300`
- Query `category?: string` (exact match, no validation). 200 `{ data:[ { "question","answer","category":"string|null" } ] }` published only, ordered by sortOrder. Unpaginated. Note: separate from `product.faqs` ({q,a}). No endpoint listing FAQ categories.

### GET /redirects/resolve?path=/old-path | public | `Cache-Control: public, max-age=60`
- `path` must match `/^\/[A-Za-z0-9\-._~/%]*$/` else returns `{ data:null }` (no error). Trailing slashes stripped. 200 `{ data: { "to":"/new","status":301|302|... } | null }`. Intended for an edge/SSR middleware; query string not included in match.

### GET /media/:id | public | binary
- `:id` UUID (ParseUUIDPipe => 400 if invalid), 404 unknown. Headers: `Content-Type` (png/jpeg/webp), `Cache-Control: public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`. URL given by admin upload as `/api/v1/media/{id}`. No alt text endpoint: altText is only in the admin upload response (not available publicly - **GAP** for og:image/alt).

### GET /files/:token | public (signed link)
- Token = `base64url(payload).hmac` produced by staff-only `GET /admin/applications/:id/documents/:docId/download-url` (TTL `FILE_URL_TTL_SECONDS` default 300s). Not used by customer/affiliate frontends. 404 for any invalid/expired token. Headers: `Cache-Control: private, no-store`, `nosniff`, `Content-Disposition: attachment; filename="..."`.

### GET /health/live , /health/ready | public, unthrottled
- 200 `{ "status":"ok" }`; ready: 503 problem (`detail:"Not ready"`) if DB unreachable. Not in access logs.

### GET /sitemap.xml , /robots.txt | public | NO `/api` prefix (served at API root host). `Cache-Control: public, max-age=3600`.
- Sitemap `<loc>` values use `PUBLIC_BASE_URL` + `/` + content slug, `/products/{slug}`, `/category/{key}` (active categories; includes insurance categories even when insurance distribution is off - UNVERIFIED nuance: category query has no vertical filter), plus home `/`. Only published, non-noindex pages. `Content-Type: application/xml`.
- robots.txt disallows `/admin /portal /me /customer /api/ /r/ /files /*?*fin_ref= /*?*utm_`, `Allow: /`, `Sitemap: {PUBLIC_BASE_URL}/sitemap.xml`. If the web app is on a different host than the API these must be proxied/duplicated by the frontend (PUBLIC_BASE_URL is the *frontend* URL used inside the files).

### GET /r/:code | public | NO `/api` prefix | throttle `THROTTLE_REDIRECT_PER_MINUTE` default 600/min
- Affiliate/influencer tracking redirect. `:code` must be `/^[A-Za-z0-9]{8,16}$/`, else (or unknown/expired/inactive link/campaign/publisher) **302 to `PUBLIC_BASE_URL/`**. Valid: **302** to `PUBLIC_BASE_URL + landingPath` with query: configured utm params, `product=<slug>` (if link has product) and `fin_ref=<clickId>`. Frontend landing must read `fin_ref` (and `product`, utm_*) and later send `fin_ref` as `clickId` in `POST /leads` (and persist it, e.g. first-party storage).
- Sets cookie `fin_vid` (HttpOnly, SameSite=Lax, Path=/, 90 days) ONLY if request cookie `fin_cc=1` (frontend must set a readable cookie `fin_cc=1` after tracking-consent) and header `Sec-GPC` != 1. Cookie is set on the API host. Response headers: `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`. HEAD => 302 to preview without recording.

### GET /portal/terms | public
- 200 `{ "data": { "version": "2026-01", "note": "Publisher terms and compliance guidelines are maintained by the business and must be reviewed by counsel before launch." } }`. No terms text is served; `version` must be sent as `termsVersion` in `POST /portal/register`.

---
## 7. Customer routes `/me/*` (UserTypes CUSTOMER; Bearer; global 120/min)
Non-customer token => 403. Customer anonymised/deleted => 404 (empty detail "Not Found"). All wrapped `{data}`.

### GET /me
`data: { id:"cus_...", fullName:string|null, phone:"******1234" (masked), email:string|null (decrypted), city:string|null, marketingOptIn:boolean }`.
### PATCH /me
Body (all optional, no other fields): `fullName` 2-100, `city` 2-80, `email` valid email. Empty body allowed (no-op). 200 `{data: same shape as GET /me}`. Phone cannot be changed.
### GET /me/consents
`data: [ { purpose, version:int, granted:boolean, at:"ISO" } ]` latest record per purpose for this USER (only purposes the user acted on via `POST /me/consents`; lead-form consents are not included).
### POST /me/consents (200 default? **201** - Nest default for POST without @HttpCode)
Body `{ purpose: /^[A-Z][A-Z0-9_]{2,60}$/, granted: boolean, version: int>=1 }`. Success status **201** `{ data:{ purpose, granted, version } }`. `purpose==="MARKETING_COMMS"` also sets `marketingOptIn`. Errors: 404 `Unknown consent purpose`; **409** `detail:{message:"Consent text has changed", currentVersion:n}`; 404 if customer missing.
### POST /me/privacy-requests (201)
Body `{ type: "ACCESS"|"CORRECTION"|"DELETION"|"WITHDRAW_CONSENT", details?: string<=1000 }`. 201 `{ data:{ id:uuid, type, status:"OPEN", dueAt:"ISO (+30 days)" } }`. **409** `You already have an open request of this type` (OPEN/IN_PROGRESS of same type).
### GET /me/privacy-requests
`data:[ { id, type, status:"OPEN"|"IN_PROGRESS"|"COMPLETED"|"REJECTED", dueAt, createdAt, completedAt:"ISO|null" } ]` newest first, unpaginated. (resolution text not exposed.)
### GET /me/saved-products
`data:[ { slug, name } ]` - only products still PUBLISHED+enabled (partner/insurance visibility NOT re-checked); newest-saved-first ordering is NOT guaranteed (order comes from the product query). To render cards the frontend must call `GET /products/:slug` per item (or `POST /comparisons`) - **GAP**: no batch product fetch.
### PUT /me/saved-products/:slug (200)
Idempotent. 200 `{data:{ok:true}}`; 404 if slug not published+enabled. 
### DELETE /me/saved-products/:slug (200)
Idempotent, 200 `{data:{ok:true}}` even if absent. (There is no per-product "is saved" check endpoint; derive from the list.)
### GET /me/leads
`data:[ { id:"lead_...", product:{slug,name}|null, status:<CustomerLeadStatus>, createdAt } ]` newest first, max 100. Only leads linked to this customer (see Gap about web-form leads).
### GET /me/applications
`data:[ { id:"app_...", reference:"APP-2026-ABCDEF0123", status:<ApplicationStatus>, rejectionReason:string|null, documents:[ {id:uuid, docType:string, status:<DocStatus>} ], openRequests:[ {id:uuid, message:string} ], createdAt } ]` newest first, max 100. No product name/provider in this payload (**GAP**: only ids hidden - there is no product info per application).
There is **no GET /me/applications/:id** and **no customer endpoint to create an application** (applications are created server-side when a partner event arrives for a lead: `PARTNER_ACCEPTED/APPLICATION_STARTED` path via partner webhook).

### POST /me/applications/:id/documents/:docType | multipart/form-data | HTTP 201
- `:id` = application `publicId` (`app_...`, not the UUID); `:docType` = one of that application's checklist docTypes (from `documents[].docType`, originally `product.documentsRequired`).
- Form: single file part named **`file`** (other field names => 400 `Unexpected field`). Max **5 MB** (multer -> 413 `PAYLOAD_TOO_LARGE`), files:1. Content sniffed by magic bytes: only **PDF, JPEG, PNG** (declared mime/extension ignored) else 400 `Only PDF, JPEG and PNG files are accepted`. Empty file => 400. Re-upload replaces the previous file.
- 201 `{ data:{ docType, status:"UPLOADED"|"PENDING_SCAN" } }` (PENDING_SCAN if malware scanner unavailable; quarantined).
- Errors: 400 `file is required`; 400 `File rejected by security scan` (doc status becomes INFECTED); 404 application not owned / `Unknown document type for this application`; **409 `Application is closed`** when status in REJECTED, CANCELLED, EXPIRED, COMPLETED, DISBURSED, POLICY_ISSUED.
- No download endpoint for customers; no delete.
### POST /me/applications/:id/info-requests/:requestId/fulfil (200)
`:requestId` UUID (from `openRequests[].id`; ParseUUIDPipe => 400). Marks request FULFILLED (client says "I've provided it"; no payload). `{data:{ok:true}}`; 404 if not found / not OPEN / not owned.
### POST /me/applications/:id/cancel (200)
200 `{data:{ok:true}}`. Allowed only from STARTED, DOCUMENTS_PENDING, SUBMITTED, UNDER_REVIEW, APPROVED -> else **409** `Cannot move X -> CANCELLED`; already cancelled => 409 `Already in that status`.

---
## 8. Enums & timelines

### 8.1 ApplicationStatus
`STARTED, DOCUMENTS_PENDING, SUBMITTED, UNDER_REVIEW, APPROVED, REJECTED, DISBURSED, POLICY_ISSUED, CANCELLED, EXPIRED, COMPLETED`.
Allowed transitions (non-partner actors): STARTED->{DOCUMENTS_PENDING,SUBMITTED,CANCELLED,EXPIRED,REJECTED,APPROVED}; DOCUMENTS_PENDING->{STARTED,SUBMITTED,CANCELLED,EXPIRED}; SUBMITTED->{UNDER_REVIEW,APPROVED,REJECTED,CANCELLED,DOCUMENTS_PENDING}; UNDER_REVIEW->{APPROVED,REJECTED,DOCUMENTS_PENDING,CANCELLED}; APPROVED->{DISBURSED,POLICY_ISSUED,CANCELLED,COMPLETED}; DISBURSED->{COMPLETED}; POLICY_ISSUED->{COMPLETED}; REJECTED/CANCELLED/EXPIRED/COMPLETED terminal. Partner-sourced events can bypass the table. SUBMITTED/UNDER_REVIEW/APPROVED/REJECTED/DISBURSED/POLICY_ISSUED/COMPLETED can only be set by partner (or evidenced admin override); customers can only cancel. Typical display timeline: STARTED -> (DOCUMENTS_PENDING) -> SUBMITTED -> UNDER_REVIEW -> APPROVED -> DISBURSED (loan) / POLICY_ISSUED (insurance) -> COMPLETED; side exits REJECTED (has `rejectionReason`), CANCELLED, EXPIRED. The customer API exposes NO event history/timestamps beyond `createdAt` (no `updatedAt`, no per-status dates) - **GAP** for a timeline UI.
### 8.2 Document status (string, not Prisma enum)
`REQUESTED` (placeholder, nothing uploaded), `PENDING_SCAN`, `UPLOADED`, `VERIFIED`, `REJECTED` (reviewer note exists but not exposed to customers), `INFECTED`. Application info request: `OPEN | FULFILLED | CANCELLED` (customer sees only OPEN).
### 8.3 Customer-visible lead status (`GET /me/leads`)
`RECEIVED` (NEW, CONSENT_PENDING, CONSENT_VERIFIED, QUALIFIED, ASSIGNED, DUPLICATE, INVALID), `IN_PROGRESS` (CONTACT_ATTEMPTED, CONTACTED, FOLLOW_UP_REQUIRED, INTERESTED), `WITH_PROVIDER` (PARTNER_SUBMITTED, PARTNER_ACCEPTED, APPLICATION_STARTED, APPLICATION_COMPLETED), `PROCESSED` (APPROVED_BY_PARTNER, DISBURSED, POLICY_ISSUED, CONVERTED), `DECLINED_BY_PROVIDER` (REJECTED_BY_PARTNER), `CLOSED` (LOST, CLOSED and anything else).
### 8.4 Saved products
No status; a saved item disappears from the list if the product is unpublished/disabled. No timestamp or sort control returned.
### 8.5 Misc enums
Vertical: LOAN|INSURANCE|OTHER. ContentType/ContentStatus (public only sees PUBLISHED). PrivacyRequestType/Status above. Notification prefs below.

---
## 9. /account/notification-preferences (CUSTOMER, AFFILIATE, INFLUENCER; Bearer)
### GET /account/notification-preferences
`{ "data":[ { "userId":"uuid","channel":"EMAIL|SMS|WHATSAPP","category":"TRANSACTIONAL|MARKETING","enabled":boolean } ], "note":"Security messages are always delivered and cannot be switched off." }` - only rows that were explicitly set; **absent row = default enabled** (frontend must default-merge all 3x2 combos). Marketing additionally requires `marketingOptIn` consent (see `POST /me/consents` with `MARKETING_COMMS`) regardless of this table.
### PUT /account/notification-preferences (200)
Body `{ channel:"EMAIL"|"SMS"|"WHATSAPP", category:"TRANSACTIONAL"|"MARKETING", enabled:boolean }` (one pair per call, upsert). `{data:{ok:true}}`. SECURITY category cannot be set (400).

---
## 10. Route index (quick)
| Method Path | Access | Status | Wrapper |
|---|---|---|---|
| GET /products, /products/:slug | public | 200 | data(+meta) |
| POST /comparisons | public | 200 | data |
| POST /calculators/{emi,schedule,affordability,balance-transfer,term-cover} | public | 200 | data |
| POST /calculators/premium | public | 501 | problem |
| GET /calculators/meta | public | 200 | data |
| GET /content/*slug | public | 200 | data |
| GET /faqs | public | 200 | data |
| POST /leads | public (Idempotency-Key) | 202 | data |
| GET /consent/:purpose/current | public | 200 | data|null |
| GET /redirects/resolve | public | 200 | data|null |
| GET /media/:id | public | 200 | binary |
| GET /files/:token | public(signed) | 200 | binary |
| GET /health/live, /health/ready | public | 200/503 | raw |
| GET /sitemap.xml, /robots.txt (no prefix) ; GET /r/:code (no prefix) | public | 200 / 302 | xml/text/redirect |
| GET /portal/terms | public | 200 | data |
| POST /auth/login, /auth/mfa/enroll, /auth/mfa/verify, /auth/refresh, /auth/step-up | public / public / public / cookie / bearer | 200 | RAW |
| POST /auth/change-password, /auth/logout, /auth/logout-all, /auth/password-reset/confirm | bearer/bearer/bearer/public | 204 | - |
| POST /auth/password-reset/request | public | 202 | data |
| POST /customer/auth/otp/request, /otp/verify | public | 200 | data |
| GET,PATCH /me ; GET,POST /me/consents ; GET,POST /me/privacy-requests ; GET /me/saved-products ; PUT,DELETE /me/saved-products/:slug ; GET /me/leads ; GET /me/applications | customer | 200 (POST consents/privacy-requests 201) | data |
| POST /me/applications/:id/documents/:docType | customer | 201 | data |
| POST /me/applications/:id/info-requests/:requestId/fulfil, /:id/cancel | customer | 200 | data |
| GET,PUT /account/notification-preferences | customer/affiliate/influencer | 200 | data (+note) |

---
## 11. GAPS (needed by a public website, no endpoint / data exists)
1. **No product-category list** (`GET /categories`/verticals with key, name, vertical, sortOrder, counts, and `attributeSchema`). Only admin endpoint. Frontend must hard-code category keys/labels or scrape from `/products`. Category attribute labels/units/comparable flags are unavailable publicly.
2. No search suggest / global search (products only support `q` substring on name; no content search, no provider search; no facets/aggregations like min/max rate, available cities, employment types).
3. No provider list (`/providers`) or provider logos; product has no image/logo/thumbnail/rating/popularity/"featured" fields; `provider` is `{id,name}` only.
4. No insurance quote/premium flow: `/calculators/premium` is hard 501; insurance products only show `premiumNote`; insurance is invisible entirely unless `compliance.insurance_distribution_enabled` is on (default off) and the public API gives no way to learn that flag (`GET` of settings/feature-flags/maintenance_mode is admin-only; no public config/flags endpoint).
5. No batch product fetch (saved products, compare tray, recently viewed): detail is per-slug; `/me/saved-products` returns only `{slug,name}`.
6. No content listing/search (blog index, glossary index, per-type or per-category queries, tags); only exact slug. No navigation/menu/homepage-blocks/banners/testimonials/site-settings endpoints. FAQ categories list missing. Media alt text not retrievable publicly.
7. Web-form leads are not tied to a logged-in customer: `POST /leads` ignores Bearer, so `/me/leads` will not show them (only `customerId`-linked leads, which the code never sets for public submissions). No public lead-status lookup by `reference` either. `reference` from POST /leads is `lead_...` publicId only.
8. No customer-initiated application creation, no `GET /me/applications/:id`, no application product/provider info, no event timeline or `updatedAt`, no customer document download/delete/replace listing with review notes, no way to see doc rejection reason.
9. Customer profile: no email/phone change flow (phone change impossible), no account deletion except `POST /me/privacy-requests {type:DELETION}`; no `GET /me/privacy-requests/:id` detail/resolution text.
10. OTP SMS provider is simulator-only; in production `POST /customer/auth/otp/request` returns 503 until a real SMS adapter exists. No email-OTP or social login. `customer` has no password, so `/auth/change-password` and `/auth/step-up` are inapplicable.
11. Auth ergonomics: refresh response doesn't state principal type/profile; no `/auth/me` for staff (staff identity/permissions endpoint, if any, is outside this part - UNVERIFIED); CORS exposes no response headers (cannot read `Retry-After`/`x-request-id` cross-origin); refresh cookie path `/api/v1/auth` + SameSite=Strict requires same-site deployment; concurrent refresh = forced logout (reuse detection).
12. Consent: `GET /consent/:purpose/current` has no list-all-purposes endpoint; frontend must know purpose names (`LEAD_SUBMISSION`, `PARTNER_SHARING`, `MARKETING_COMMS` in seed). No cookie-consent record endpoint (`fin_cc` cookie is frontend-set).
13. Sitemap lists `/category/{key}` for ALL active categories even if insurance distribution is off (UNVERIFIED impact), and uses frontend route conventions (`/products/{slug}`, `/category/{key}`) that the web app must implement.
14. Terms: `GET /portal/terms` returns only version/note; no terms text, no privacy policy/ T&C endpoints other than CMS pages (create `PAGE` content with slugs like `privacy-policy`, `terms`).
15. Response-shape inconsistency to wrap in an API client: raw auth responses vs `{data}`; `note` beside `data`; 501/health raw; empty 204s; 202 on lead create; 201 on some POSTs (`/me/consents`, `/me/privacy-requests`, document upload).


## E1 update (PRD wave 1): public catalogue shape additions. Full contract: `docs/e1-catalog.md`

`GET /products`, `GET /products/:slug` (PublicProduct) add, on top of the schema above (all additive; `null` = not supplied):

- `loan` / `insurance`: every wave-1 typed column (`rateType, benchmark, spreadBps, aprMinBps, aprMaxBps, maxLtvBps, prepaymentPolicy, kfsUrl, sampleAgreementUrl, categoryDetails, ...` for loans; `uin, claimSettlementRatioBps, csrYear, csrSource, networkHospitalCount, riders-related flags, premiumFromMinor + premiumSource + premiumAsOf, brochureUrl, policyWordingUrl, categoryDetails, ...` for insurance).
- `fees[]`, `rateSlabs[]` (ACTIVE and in force only), `costIllustration` (loans; `null` without a rate; always `indicative: true` with a label), `riders[]`, `insurerStats[]` (year, CSR/ICR/solvency, source, sourceUrl).
- `provider`: now `{ id, name, kind, logoUrl, rbiLicenceNo, irdaiRegNo, description, websiteUrl, cities, grievanceOfficer, customerCare, rating }` (no private contact data).
- `freshness`: `{ lastVerifiedAt, ageDays, stale, staleAfterDays }` (stale after 90 days).

`GET /categories`: each category adds `fields[]` (`key, label, type, unit, target, options`) for labelling typed values.

`POST /comparisons`: rows add `group`, formats `boolean | hours | years`, and many more rows (fees by kind, APR range, eligibility, process flags, CSR with per-cell source, network, benefits, riders, category-specific `detail_*` rows). `products[]` adds `freshness`.
---
## E4/E2 addendum - eligibility, offers and application start (full contract: `docs/e4-eligibility.md`)

Public (no auth, rate limited, `THROTTLE_ELIGIBILITY_PER_MINUTE` default 30/min/client):
- `POST /eligibility` `{ profile, consents:[{purpose:'ELIGIBILITY_PROCESSING',version,granted:true}] }` -> 201 `{ data:{ id:'elg_...', accessToken, sponsored[], offers[], ineligible[], meta, ... } }`. Strict profile (PAN/phone/unknown keys -> 400); stale consent version -> 409 `{currentVersion}`. Money paise strings, rates bps.
- `GET /eligibility/:publicId` with header `X-Eligibility-Token` -> same body without `accessToken`; wrong token / unknown / expired -> 404.

Customer (`/me`, CUSTOMER only):
- `GET /me/eligibility`, `GET /me/eligibility/:publicId` (own only, else 404).
- `POST /me/eligibility/:publicId/claim` `{ token, consents:[ELIGIBILITY_PROCESSING] }` -> saves the result to the account.
- `POST /me/applications/start` `{ eligibilityId, productSlug, consents:[LEAD_SUBMISSION, PARTNER_SHARING], clickId?, landingPage? }` -> 201 `{ draft, resumeToken|null, replayed }`; creates the Lead through `LeadsService.create` (idempotent) and an encrypted, expiring draft. 400 without PARTNER_SHARING, 422 for a NOT_ELIGIBLE offer, 409 on consent drift.
- `GET /me/application-drafts`, `GET|PATCH /me/application-drafts/:id` (`stage` forward-only, `data` <= 32 KB), `POST /me/application-drafts/resume` `{ token }` (owner only, token stored hashed).
