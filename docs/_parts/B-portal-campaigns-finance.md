# API contracts B: portal, campaigns, publishers, tracking, commissions, payouts, approvals

Source of truth: controllers/DTOs/services read directly (src/modules/{publishers,campaigns,tracking,commissions,payouts,approvals}, common/guards, common/filters, prisma/schema.prisma). Nothing was executed; items marked (derived) are inferred from code semantics.
Portal route count actually present in these modules: 21 (4 publishers + 10 tracking + 2 commissions + 5 payouts). `/portal/tickets/*` (support) is out of scope.

## 0. Global conventions

- Base `/api/v1`. Exception: public redirect `GET /r/:code` has NO `/api` prefix and no version (see section 6).
- Auth: `Authorization: Bearer <accessToken>` (HS256 JWT, TTL `ACCESS_TOKEN_TTL_SECONDS` default 600). Every route is authenticated unless marked public. Session is re-checked in DB per request (revocation instant; user.status must be ACTIVE).
- Refresh: `POST /api/v1/auth/refresh` (no body, httpOnly cookie `refresh_token`, SameSite=Strict, Path=/api/v1/auth, so call with `credentials:'include'`). Returns RAW `{accessToken, expiresIn}` (NOT in `data`). Cookie rotated each time.
- `/admin/**` is STAFF only (hard guard on URL prefix, regardless of annotations). Permission check = ALL listed permissions required; role `super_admin` has `*`. Non-staff on admin or wrong principal type: `403 {detail:"Forbidden"}`. Missing permission: `403 {detail:"Missing permission"}`.
- Principal types: STAFF, AFFILIATE, INFLUENCER (portal), CUSTOMER, SERVICE. Portal routes use `@UserTypes('AFFILIATE','INFLUENCER')`; the publisher is always derived from the token (no publisherId ever accepted from client).
- Envelope: success is `{ "data": ..., "meta"?: {page,pageSize,total} }`. Exceptions where body is NOT enveloped: `GET /portal/links/:id/qr` (raw SVG text), and all `/auth/*` token endpoints (`/auth/login` returns raw `{mfaToken, mfa:"ENROLL"|"VERIFY"}`; `/auth/mfa/verify`, `/auth/refresh`, `/auth/step-up` return raw `{accessToken, expiresIn}`); 204 endpoints return empty body. Portal login IS enveloped (`{data:{accessToken,expiresIn}}`).
- Pagination: `page` (>=1, default 1), `pageSize` (1..100, default 25). `meta = {page,pageSize,total}`. Lists WITHOUT pagination are noted per route.
- Money: all amounts are INR minor units (paise). BigInt columns serialize as DECIMAL STRINGS in responses (`"125000"` = INR 1250.00; use BigInt/decimal lib, never Number for display math beyond 2^53). Request bodies take plain JSON integers (`budgetMinor`, `fixedMinor`, `amountMinor`...). Exception inside JSON blobs: `commission.calc.basisMinor` is a string; `ledger.id` and `reversesEntryId` are strings; approval payload for adjustments carries `amountMinor` as a string, for rules as numbers.
- Dates: ISO-8601 UTC strings. Request dates parse via `new Date()` (send ISO with `Z`). Exception: commission-rule `effectiveFrom/effectiveTo` are free strings (not validated as dates at DTO level; invalid string => likely 500 at approval time, derived).
- IDs: UUIDv7 for `id` everywhere. Public ids: publisher `publicId` `aff_xxxxxxxxxxxx`/`inf_...`; campaign `cmp_...`; payout `pay_...` (portal uses the payout publicId as `id`; admin payout routes use the UUID `id`). Path params typed UUID return `400` on malformed ids (ParseUUIDPipe), except `POST /portal/payouts/:id/cancel` which takes the `pay_...` publicId.
- Validation: global `ValidationPipe({whitelist, forbidNonWhitelisted, transform})`: UNKNOWN BODY FIELDS => 400. Numeric strings in query are coerced. `@IsOptional` accepts `null` too (passes validation) but sending `null` for BigInt-backed fields (e.g. `budgetMinor:null`) will 500 (derived), so omit instead of null.
- HTTP status: POST without explicit code returns 201; ones with `@HttpCode(200)` return 200. Stated per route below ("201"/"200").
- Error body (RFC7807-ish, all errors):
  `{ "type":"about:blank","title":string,"status":number,"code":string,"correlationId":string,"detail"?: string | string[] | object }`
  `code` = HTTP status name uppercased: `BAD_REQUEST, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, TOO_MANY_REQUESTS, PAYLOAD_TOO_LARGE, INTERNAL_SERVER_ERROR` (5xx has no `detail`). Validation failure: `status 400`, `detail` = string[] of messages. Plain business errors: `detail` = the message string and `title` = same message. Structured: `detail = {message, ...extra}` (campaign submit: `detail:{message:"Campaign is incomplete", problems:string[]}`; step-up below).
- Throttle: default 120 req/min per client. Tighter: register, portal login 10/min (env THROTTLE_LOGIN_PER_MINUTE); `POST /portal/links` 30/min; `POST /portal/payout-profile` 5/min; `/r/:code` 600/min. 429 `TOO_MANY_REQUESTS`.
- CORS: origins from env CORS_ORIGINS with credentials.

### Step-up (STEP_UP_REQUIRED) from the UI side
Routes tagged `stepUp` need the session's last MFA verification to be younger than `STEP_UP_WINDOW_SECONDS` (default 300, range 30..900). Staff login (`POST /auth/login` -> `mfaToken` -> `POST /auth/mfa/verify {mfaToken, code}`) sets mfaVerifiedAt = now, so the first 5 minutes after login pass. When stale the server responds:
`403 { status:403, code:"FORBIDDEN", title:"Step-up authentication required", detail:{ message:"Step-up authentication required", code:"STEP_UP_REQUIRED" } }`
Detect with `err.status===403 && err.detail?.code==="STEP_UP_REQUIRED"` (top-level `code` is "FORBIDDEN", NOT the step-up code). UI: open a TOTP prompt, `POST /api/v1/auth/step-up {code:"123456"}` (Bearer; `^\d{6}$`; raw response `{accessToken,expiresIn}`; failure 401 "Invalid code" and counts toward lockout), then replay the original request. The timestamp lives on the server session, so the old access token also works after step-up (swap in the new one anyway). Step-up checks run AFTER the permission check (a user lacking permission gets plain 403 first) and, because guards run before the ValidationPipe, a stale step-up returns 403 even if the body is invalid. Do not retry-loop: if the replay again returns STEP_UP_REQUIRED the code was wrong/expired.
Portal users have no MFA and no step-up routes; sensitive portal change (payout profile) re-asks the password in the body.

---
## 1. State machines

### 1.1 Publisher status (`PublisherStatus`)
Enum: `REGISTERED, VERIFICATION_PENDING, UNDER_REVIEW, APPROVED, REJECTED, ACTIVE, SUSPENDED, TERMINATED`. New registrations start in `VERIFICATION_PENDING` (REGISTERED is never produced by code).
Legal transitions (service TRANSITIONS table; illegal => 409 `Cannot move publisher from X to Y`):
```
REGISTERED -> VERIFICATION_PENDING                 (no endpoint)
VERIFICATION_PENDING -> UNDER_REVIEW (start-review) | REJECTED (reject)
UNDER_REVIEW -> APPROVED (approve) | REJECTED (reject) | VERIFICATION_PENDING (no endpoint)
APPROVED -> ACTIVE (activate) | SUSPENDED | TERMINATED
ACTIVE -> SUSPENDED (suspend) | TERMINATED (terminate)
SUSPENDED -> ACTIVE (activate) | TERMINATED
REJECTED, TERMINATED: final
```
Guards: start-review requires an IDENTITY verification row to exist (any status) else 400 `Record an IDENTITY verification before review`; sets `reviewedBy`. approve requires IDENTITY VERIFIED (+ SOCIAL VERIFIED if INFLUENCER) else 400 `Verification incomplete: IDENTITY, SOCIAL`, and approver != reviewedBy else 403 `The reviewer cannot also approve this publisher`; sets approvedBy/approvedAt. reject/suspend/terminate require a non-empty `reason` (DTO optional, service 400 `A reason is required`). Side effects: SUSPENDED/TERMINATED revoke ALL the publisher's ACTIVE tracking links (permanent: re-activating does NOT restore them; publisher must create new links); TERMINATED also revokes all sessions. SUSPENDED users can still log in and read; writes (links, payout profile, payouts, apply) require ACTIVE. Portal login is refused (generic 401 "Invalid credentials") only for REJECTED/TERMINATED or user.status != ACTIVE or lockout. `activate` sends the `publisher.activated` email.
Maker-checker: reviewer (publishers:review) vs approver (publishers:approve); the approve/reject/activate/suspend/terminate actions all need step-up.
`canGenerateLinks` on `/portal/me` is `status==="ACTIVE"`.

### 1.2 Campaign status (`CampaignStatus`)
`DRAFT, PENDING_APPROVAL, SCHEDULED, ACTIVE, PAUSED, COMPLETED, CANCELLED, ARCHIVED`.
```
DRAFT -> PENDING_APPROVAL (submit) | CANCELLED (cancel)
PENDING_APPROVAL -> SCHEDULED|ACTIVE (approve; SCHEDULED if startsAt>now else ACTIVE) | DRAFT (send-back) | CANCELLED
SCHEDULED -> ACTIVE (auto tick at startsAt, every 60s) | PAUSED (pause) | CANCELLED
ACTIVE -> PAUSED (pause) | COMPLETED (auto after endsAt; no endpoint) | CANCELLED
PAUSED -> ACTIVE (resume) | COMPLETED (auto) | CANCELLED
COMPLETED -> ARCHIVED (archive) ; CANCELLED -> ARCHIVED (archive) ; ARCHIVED final
```
Auto-clock job: SCHEDULED->ACTIVE when startsAt<=now<endsAt; ACTIVE/PAUSED/SCHEDULED -> COMPLETED when endsAt<=now.
Rules: PATCH and PUT products only in DRAFT (else 409 `Only DRAFT campaigns can be edited...`). Landing pages can be added in any non-closed status (not COMPLETED/CANCELLED/ARCHIVED, else 409 `Campaign is closed`); creatives in any status. Submit requires: >=1 product, >=1 landing page, `complianceNotes` set, `endsAt` in future; else 400 with `detail:{message:"Campaign is incomplete", problems:["select at least one product","add at least one approved landing page","compliance notes are required","end date is in the past"]}`; records submittedBy. Approve requires status PENDING_APPROVAL (409 `Campaign is not awaiting approval`), approver != submittedBy (403 `The submitter cannot approve their own campaign`), endsAt future (400 `End date is in the past`). Resume of a paused campaign sets ACTIVE (does not re-check startsAt; links still only resolve inside the window). Cancel => new conversions on it become REJECTED reason `CAMPAIGN_CANCELLED`; links stop resolving (campaign must be ACTIVE and in window to resolve). Transition errors: 409 `Cannot move campaign from X to Y`; concurrent: 409 `Campaign changed concurrently`.

### 1.3 Campaign participant status (string column)
`INVITED, APPLIED, APPROVED, REJECTED, REMOVED`.
- Admin invite (`POST campaigns/:id/participants`): publisher must be ACTIVE (400 `Publisher must be ACTIVE`), campaign not closed (409), creates/re-sets to `INVITED` (also re-invites REJECTED/REMOVED); if already INVITED/APPLIED/APPROVED => 409 `Already <STATUS>`.
- Publisher apply (`POST /portal/campaigns/:id/apply`): campaign must be ACTIVE or SCHEDULED (else 404), publisher ACTIVE (403 `Your account is not active`); new => `APPLIED`; INVITED => `APPLIED` (this is how a publisher "accepts" an invite; still needs admin approval); APPLIED/APPROVED => 409 `Already X`; REJECTED/REMOVED => 403 `You cannot re-apply to this campaign`.
- Admin decision (`participants/:participantId/decision`): APPROVED only from APPLIED or INVITED (409 `Cannot approve a X participant`), publisher must be ACTIVE (400), campaign not closed (409). REJECTED/REMOVED allowed from any current status. Any non-APPROVED decision immediately REVOKES that participant's active links. 409 `Changed concurrently` on races.
- Links can only be created when participant is APPROVED; link resolves only while participant APPROVED.
- `terms` JSON: only meaningful key read by the commission engine is `fixedPerConversionMinor` (number >=0). If set it OVERRIDES commission rules for that participant's conversions.

### 1.4 Content submission status (string)
`SUBMITTED -> APPROVED | REJECTED | REVISION_REQUESTED` (one-shot; resubmit = new row). Review 409 `Submission is not awaiting review` otherwise. Notes required unless APPROVED (400). `publishedUrl` settable only when APPROVED.
Campaign flag `requiresContentApproval=true` blocks link creation (403 `This campaign needs approved content before you can generate links`) until >=1 APPROVED submission exists for that participant.

### 1.5 Conversion status (`ConversionStatus`)
`VALID, REJECTED, REVERSED`. Types (`ConversionType`): `LEAD, QUALIFIED_LEAD, APPLICATION, PARTNER_CONFIRMED, DISBURSED_OR_ISSUED`. Created at creation as VALID or REJECTED (reason: lead's `fraudFlag` e.g. `SELF_REFERRAL`, `CAMPAIGN_CANCELLED`, `CAP_REACHED`, `DAILY_CAP_REACHED`). VALID -> REVERSED only via admin reverse (or partner cancellation); frees campaign cap. One conversion per (lead, type). `isQualifying` = type equals campaign.qualifyingEvent; only qualifying VALID conversions generate commissions. `source`: SYSTEM|PARTNER|ADMIN. `LEAD` conversion auto-created at attribution; QUALIFIED_LEAD from lead statuses QUALIFIED/CONTACTED/INTERESTED (any provenance); APPLICATION/PARTNER_CONFIRMED/DISBURSED_OR_ISSUED only from partner or admin-evidence provenance.

### 1.6 Commission status (`CommissionStatus`)
`PENDING, UNDER_VALIDATION, CONFIRMED, REJECTED, REVERSED, PAYABLE, APPROVED_FOR_PAYOUT, PROCESSING, PAID`.
```
(create from qualifying VALID conversion) -> PENDING (amount computed, budget reserved)
                                            | UNDER_VALIDATION (statusReason NO_RULE | BASIS_MISSING | RULE_INVALID; amount 0)
                                            | REJECTED (BUDGET_EXHAUSTED)
PENDING -> CONFIRMED  automatically if trigger in {APPLICATION, PARTNER_CONFIRMED, DISBURSED_OR_ISSUED};
           manually (validate) for LEAD / QUALIFIED_LEAD triggers
PENDING|UNDER_VALIDATION -> CONFIRMED (POST validate) | REJECTED (POST reject, reason)
UNDER_VALIDATION -> (POST recalculate: stays UNDER_VALIDATION, recomputed amount, then validate)
CONFIRMED -> PAYABLE   (job every 60s once holdUntil<=now; hold = setting commissions.hold_days default 30)
PAYABLE -> APPROVED_FOR_PAYOUT (payout approve) -> PROCESSING (batch dispatch) -> PAID (provider webhook)
payout cancel/reject/provider-FAILED: commissions go back to PAYABLE, payoutId cleared
any of PENDING..PAID -> REVERSED (conversion reversed; if already in/after APPROVED_FOR_PAYOUT it is a clawback => publisher payable balance may go negative)
REJECTED, REVERSED final
```
Reject only for PENDING/UNDER_VALIDATION (else 409 `Only unconfirmed commissions can be rejected; reverse confirmed ones`). Validate/confirm 409 `Commission is not awaiting confirmation`; confirming UNDER_VALIDATION may 409 `Campaign budget exhausted`. Recalculate only UNDER_VALIDATION (409), 400 `No rule applies yet` / `Cannot compute: <reason>`. Caution: `validate` on an UNDER_VALIDATION commission with amount 0 (NO_RULE) confirms a zero commission: UI should force "Recalculate" first and warn.
Ledger buckets (`LedgerBucket`): `PENDING` (= confirmed, in hold; portal calls it confirmedHeld) and `PAYABLE`. entryType: `CONFIRMATION, HOLD_RELEASE, REVERSAL, ADJUSTMENT, PAYOUT_RESERVE, PAYOUT_RELEASE`. Balances derived by sum, never stored. Unconfirmed (PENDING/UNDER_VALIDATION) commissions are NOT in any balance.

### 1.7 Payout status (`PayoutStatus`)
`REQUESTED, UNDER_REVIEW, APPROVED, REJECTED, PROCESSING, PAID, FAILED, CANCELLED`.
```
(publisher POST /portal/payouts) -> REQUESTED   [entire PAYABLE balance reserved; commissions linked]
REQUESTED -> CANCELLED (publisher cancel; releases) | UNDER_REVIEW (admin review; reviewedBy=actor) | REJECTED
UNDER_REVIEW -> APPROVED (approver != reviewer; payout profile must be VERIFIED and same version as at request) | REJECTED
APPROVED -> PROCESSING (payout-batches; executor != reviewer & approver when setting payouts.require_separate_executor=true, default true) | REJECTED
PROCESSING -> PAID | FAILED  ONLY via signed provider webhook (/webhooks/payments/:provider). FAILED releases money back to PAYABLE.
REJECTED/CANCELLED/FAILED/PAID final (publisher may request a new payout afterwards)
```
Only one open payout (REQUESTED/UNDER_REVIEW/APPROVED/PROCESSING) per publisher: else 409 `You already have a payout in progress`. Payout bound to `profileVersion`; if the publisher edits payout details after requesting, approve/batch/retry fail with 409 `Beneficiary details changed after the request; reject and have the publisher re-request`. Unknown dispatch outcome: payout stays PROCESSING with no providerRef; admin uses retry-dispatch (same idempotency key). Stuck >3 days appears in reconciliation `PAYOUT_STUCK_PROCESSING`.

### 1.8 Payout profile verification (string)
`UNVERIFIED -> VERIFIED | REJECTED` (admin verify; any publisher edit resets to UNVERIFIED and bumps `version`). Payout request requires VERIFIED.

### 1.9 Approval request status (`ApprovalStatus`)
`PENDING -> APPROVED | REJECTED | CANCELLED`.

---
## 2. Maker-checker approvals and separation-of-duties rules

Generic table `approval_requests`: maker creates a PENDING request through a normal endpoint (response `{approvalId, status:"PENDING_APPROVAL"}`, nothing is applied yet); a different staff user with `approvals:decide` AND the handler's own permission approves (step-up) which applies the change atomically in the same DB transaction (if execution throws, the approval stays PENDING and the error is returned).
Handler types in scope: `commission_rule.create` (needs `commissions:manage_rules`), `commission.adjustment` (needs `commissions:adjust`); also `setting.change` (out of scope; needs `settings:manage`). A pending request for the same `entityType+entityId` is unique: for rules entityId is `<trigger>:<name>` so proposing the same trigger+name twice while pending => 409 `A pending request already exists for this item`; adjustments get a random key (no clash).
Rules enforced: decider != requester (403 `You cannot decide your own request`; DB CHECK too); approve additionally needs handler permission (403 `Missing permission to approve this request type`); atomic claim, loser gets 409 `Request is no longer pending`; only the requester can cancel (404 `No pending request of yours with this id` otherwise).
Other SoD rules (all return 403 with the message shown, except where noted):
| Flow | Rule |
|---|---|
| Publisher | approve: approver != the user who started review (`The reviewer cannot also approve this publisher`) |
| Campaign | approve: approver != submitter (`The submitter cannot approve their own campaign`) |
| Payout | approve: approver != reviewer (`The reviewer cannot also approve this payout`); batch execute: executor != reviewer and != approver when setting on (per item, appears inside batch `results[].error` = `Executor must differ from reviewer and approver`, HTTP stays 201) |
| Approvals | decider != requester |
| Commission rule / adjustment | maker proposes, a different user decides via approvals |
| Not maker-checked | publisher verifications, commission validate/reject/recalculate, ending a rule, payout-profile verify, content review, conversion reverse (these are permission + step-up only, no second person) |
`super_admin` (`*`) is still bound by all of these. Default roles: affiliate_manager/influencer_manager (review, suspend), publisher_approver (approve publishers+campaigns), marketing_manager (create/edit campaigns, participants, content), finance_manager (validate, propose rules/adjust, payout review, verify profile, reports), finance_approver (approvals:decide, payouts:approve, propose too), payout_executor (execute). Note finance_manager lacks `approvals:decide` and finance_approver lacks `payouts:review` by design.

---
## 3. Portal routes (all `/api/v1/portal/...`, principal AFFILIATE or INFLUENCER unless public)

Affiliate vs influencer in the API: single code path, same endpoints and shapes. Differences only: (a) `type` field; (b) registration: INFLUENCER must send >=1 `socialProfiles` (400 `Influencers must submit at least one social profile`); (c) approval requires SOCIAL verification VERIFIED in addition to IDENTITY; (d) the id prefix `aff_` vs `inf_`; (e) content submission/approval is campaign-flag driven (`requiresContentApproval`), not type-driven, so affiliates can submit content too. Portal login/endpoints accept either type.

### GET /portal/terms | public
Response 200: `{data:{version:"2026-01", note:string}}`. Use `version` as `termsVersion` in register (must equal exactly).

### POST /portal/register | public | throttle 10/min | 201
Body: `type` AFFILIATE|INFLUENCER (req); `email` email<=254 (req); `password` 12..128 with >=1 lower, upper, digit (req); `displayName` 2..120 (req); `legalName?` 2..200; `phone` regex `^[+0-9][0-9 ()-]{7,17}$` (req); `orgType?` <=60; `website?` http/https URL; `socialProfiles?` max 10 of `{platform:string 2..40 (req), url: https URL (req), followers?:int 0..1e9}`; `trafficSources?` string[<=10] each <=60; `promoMethods?` same; `contentCategory?` <=60; `acceptTerms` boolean (req, must be true); `termsVersion` string<=20 (req, must be `2026-01`).
Response: `{data:{publicId:"aff_...", status:"VERIFICATION_PENDING"}}`.
Errors: 400 `You must accept the current publisher terms`; 400 influencer w/o social; 409 `Unable to register with these details` (email OR phone already used; intentionally vague); 400 validation list; 429. No email verification step exists; the user can log in immediately.

### POST /portal/auth/login | public | throttle | 200
Body `{email, password}` (email valid, password 1..200). Response `{data:{accessToken, expiresIn}}` + `Set-Cookie refresh_token` (httpOnly, Path=/api/v1/auth). Errors: 401 `Invalid credentials` for every failure (bad creds, locked after LOGIN_MAX_FAILURES=5 for 900s, REJECTED/TERMINATED publisher, disabled user, or staff accounts: staff must use `/auth/login`). Logout: `POST /auth/logout` (204), `POST /auth/change-password {currentPassword,newPassword}` (204), password reset `POST /auth/password-reset/request {email}` (202 enveloped message) and `/confirm {token,newPassword}` (204) work for portal users.

### GET /portal/me | affiliate/influencer
Response: `{data:{ id, publicId, type, status, displayName, orgType|null, website|null, trafficSources:string[], promoMethods:string[], contentCategory|null, createdAt, approvedAt|null, verifications:[{kind:"IDENTITY"|"BUSINESS"|"SOCIAL"|"BANK", status:"PENDING"|"VERIFIED"|"REJECTED"}], canGenerateLinks:boolean }}`. Not returned: email, legalName, socialProfiles, statusReason (rejection/suspension reason is NOT visible to the publisher), phone. 404 if no publisher row.

### GET /portal/campaigns | affiliate/influencer
Lists ALL campaigns with status ACTIVE or SCHEDULED and endsAt>now (not filtered to invited ones; unpaginated; ordered startsAt asc).
Response: `{data:[{ id, code, name, description|null, status:"ACTIVE"|"SCHEDULED", startsAt, endsAt, requiresContentApproval:boolean, promoTerms|null, landingPages:[{id,path,label}], productIds:uuid[], creatives:[{kind:"BANNER"|"BRIEF"|"COPY"|"VIDEO", title, ref}] (approved only), myParticipation:{id:uuid, status:"INVITED"|"APPLIED"|"APPROVED"|"REJECTED"|"REMOVED"}|null }]}`.
`myParticipation.id` is the participantId used by content submission. No commission/payout terms, budget or caps exposed to publishers.

### POST /portal/campaigns/:id/apply | affiliate/influencer | 201
Path `id` campaign uuid. Body `{pitch?: string<=1000}`. Response `{data:{id: participantId, status:"APPLIED"}}`. Errors: 403 `Your account is not active`; 404 campaign missing/not ACTIVE|SCHEDULED; 409 `Already APPLIED|APPROVED`; 403 `You cannot re-apply to this campaign`.

### POST /portal/participations/:id/content | affiliate/influencer | 201
Path `id` = participantId (must be yours and APPROVED, else 404). Body: `kind` POST|REEL|VIDEO|ARTICLE|STORY|OTHER (req); `contentRef` string 3..2000 (req; URL or description); `disclosureIncluded` boolean (req; false => 400 `Required advertising disclosure must be included`).
Response: raw row `{data:{id, participantId, kind, contentRef, disclosureIncluded:true, status:"SUBMITTED", reviewNotes:null, reviewedBy:null, publishedUrl:null, createdAt}}`.

### POST /portal/content/:id/published-url | affiliate/influencer | 200
Path `id` = submission id (yours, status APPROVED, else 404). Body `{url: https URL}`. Response: updated submission row (same shape as above).

### POST /portal/links | affiliate/influencer | throttle 30/min | 201
Body: `campaignId` uuid (req); `landingPageId` uuid (req, must belong to the campaign); `productId?` uuid (must be in campaign products); `utm?` object, allowed keys only `utm_source, utm_medium, utm_campaign, utm_term, utm_content`, values `^[A-Za-z0-9_.-]{1,60}$`; `expiresAt?` ISO date <= campaign.endsAt.
Defaults added: `utm_source = publisher.publicId`, `utm_campaign = campaign.code.toLowerCase()`.
Response: `{data:{ id, url:"<PUBLIC_BASE_URL>/r/<code>", code:"<10 base62 chars>", campaignId, status:"ACTIVE", expiresAt|null, createdAt, utm:{...} }}`.
Errors: 403 `Your account is not active`; 403 `You are not approved for this campaign`; 409 `Campaign is not active` (status!=ACTIVE or outside window); 403 content-approval-needed; 400 `Landing page is not approved for this campaign` | `Product is not part of this campaign` | `Link cannot outlive the campaign` | `Invalid UTM parameter <key>`; 409 `Link limit reached` (50 ACTIVE links per participant); 409 `Could not allocate a link code`.

### GET /portal/links | affiliate/influencer
Last 200 links incl. REVOKED, newest first, no pagination, no click stats. Response `{data:[ same link object as above ]}`; `status` is "ACTIVE"|"REVOKED" (expiry is NOT reflected in status: compare `expiresAt` client-side).

### DELETE /portal/links/:id | affiliate/influencer | 200
Response `{data:{ok:true}}`; 404 if not yours or not ACTIVE. Redirect stops within ~15s (cache).

### GET /portal/links/:id/qr | affiliate/influencer | 200
RAW (not enveloped) `image/svg+xml` string, 256px, margin 1, encodes the link `url`. `Cache-Control: private, max-age=300`. Requires Bearer header so it cannot be used directly as `<img src>`; fetch with auth then inline the SVG / blob URL. 404 if link revoked or not yours (does not check expiresAt).

### GET /portal/reports/summary | affiliate/influencer
Query: `from?`, `to?` ISO dates (default last 30 days; from<to else 400 `from must be before to`; max 366 days else 400), `campaignId?` uuid. Scope forced to caller. Response:
```
{data:{ range:{from,to,timeZone:"UTC"},
  clicks:{ raw:int, valid:int, suspectedBot:int, uniqueConsentedVisitors:int },
  attributedLeads:int,
  conversions:{ LEAD|QUALIFIED_LEAD|APPLICATION|PARTNER_CONFIRMED|DISBURSED_OR_ISSUED : {valid:int, rejected:int, reversed:int} },
  definitions:{ raw,valid,uniqueConsentedVisitors,attributedLeads,conversions,source : string } }}
```
All counts, no money, no per-day or per-link breakdown.

### GET /portal/reports/leads | affiliate/influencer
Same `from/to/campaignId` query. Max 500 rows, newest first, no pagination, no personal data. Response:
`{data:[{ leadRef:string (lead publicId), attributedAt, method:"CLICK"|"PROMO_CODE", flagged:boolean, stage:"CONFIRMED"|"CLOSED"|"IN_PROGRESS", conversions:[{type:ConversionType, status:ConversionStatus, reason:string|null}] }]}`.

### GET /portal/commissions | affiliate/influencer
Query: `status?` CommissionStatus, `campaignId?` uuid, `page`, `pageSize` (a `publisherId` param is accepted by validation but ignored). Response:
`{data:[{ id, campaignId, amountMinor:"string", currency:"INR", status:CommissionStatus, statusReason:string|null (only for REJECTED/REVERSED), holdUntil:ISO|null, createdAt }], meta:{page,pageSize,total}}`. Rule/calc internals hidden. Includes PENDING/UNDER_VALIDATION (estimates).

### GET /portal/balance | affiliate/influencer
`{data:{ currency:"INR", confirmedHeldMinor:"string", payableMinor:"string", note:string }}`. confirmedHeld = ledger PENDING bucket (confirmed, in hold); payable = ledger PAYABLE (already net of money reserved by an open payout; can be negative after clawbacks). Does not include unconfirmed estimates. Minimum payout threshold is NOT exposed anywhere in portal.

### GET /portal/payout-profile | affiliate/influencer
`{data: null | { method:"BANK"|"UPI", beneficiaryName, last4, verification:"UNVERIFIED"|"VERIFIED"|"REJECTED", version:int, updatedAt }}`. Full account/UPI never returned. PAN last4 not returned.

### POST /portal/payout-profile | affiliate/influencer | throttle 5/min | 201
Body: `method` BANK|UPI (req); `beneficiaryName` 2..100 (req); `account?` <=30 (BANK: regex `^\d{9,18}$`); `ifsc?` <=15 (BANK: `^[A-Z]{4}0[A-Z0-9]{6}$`, uppercase); `upi?` <=100 (UPI: `^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9]{2,32}$`); `panLast4?` `^[A-Z0-9]{4}$`; `password` 1..200 (req, current password re-auth).
Response: same view as GET (verification reset to "UNVERIFIED", version incremented on update). Errors: 403 (publisher not ACTIVE, empty detail); 401 `Password is incorrect` (counts toward lockout; NOTE a 401 here must not trigger the UI's global "session expired -> refresh/logout" handler); 400 `Invalid bank account or IFSC` | `Invalid UPI id`.

### POST /portal/payouts | affiliate/influencer | 201
No body. Withdraws the ENTIRE current payable balance. Response `{data:{ id:"pay_...", amountMinor:"string", status:"REQUESTED" }}`.
Errors: 403 `Your account is not active`; 409 `Your payout details are not verified yet`; 409 `Payable balance is below the minimum payout of <N> paise` (setting `payouts.min_threshold_minor`, default 100000 = INR 1000); 409 `You already have a payout in progress`.

### GET /portal/payouts | affiliate/influencer
Last 100, newest first, no pagination. `{data:[{ id:"pay_...", amountMinor:"string", currency:"INR", status:PayoutStatus, invoiceRef:string|null, createdAt, settledAt:ISO|null, utr:string|null }]}`. (rejection/failure note `decisionNote` is not exposed.)

### POST /portal/payouts/:id/cancel | affiliate/influencer | 200
`:id` = `pay_...` publicId (not UUID). Only from REQUESTED; response `{data:{ok:true}}`; 404 if not yours; 409 `Payout is not in a state that allows this (expected REQUESTED)`.

---
## 4. Admin: publishers (`/api/v1/admin/publishers`, STAFF)

Publisher view object `PV` = `{ id, publicId, type, status, displayName, orgType|null, website|null, trafficSources[], promoMethods[], contentCategory|null, createdAt, approvedAt|null }`.

### GET /admin/publishers | publishers:view
Query: `type?` AFFILIATE|INFLUENCER, `status?` PublisherStatus, `q?` <=80 (case-insensitive contains on displayName ONLY), `page`, `pageSize`. Response `{data:PV[], meta}`; newest first. No email, counts, or last-activity in rows.

### GET /admin/publishers/:id | publishers:view
Response `{data:{...PV, email:string, socialProfiles:[{platform,url,followers?}], verifications:[{id,publisherId,kind,status,reference|null,notes|null,reviewedBy|null,reviewedAt|null,createdAt}], statusReason:string|null }}`. 404. (legalName, phone, termsVersion, reviewedBy/approvedBy not returned.)

### POST /admin/publishers/:id/verifications | publishers:review | 201
Body `kind` IDENTITY|BUSINESS|SOCIAL|BANK (req); `status` PENDING|VERIFIED|REJECTED (req); `reference?` <=200; `notes?` <=500. Upsert per (publisher, kind). Response `{data: <verification row as above>}`. 409 `Publisher is closed` (REJECTED/TERMINATED). No SoD, no step-up. Never put document numbers in `reference`.

### POST /admin/publishers/:id/start-review | publishers:review | 200
No body. -> UNDER_REVIEW. Response `{data:PV}`. Errors: 400 no IDENTITY verification; 409 illegal.
### POST /admin/publishers/:id/approve | publishers:approve + stepUp | 200
No body. -> APPROVED. `{data:PV}`. 400 `Verification incomplete: ...`; 403 reviewer==approver.
### POST /admin/publishers/:id/reject | publishers:approve + stepUp | 200
Body `{reason: string 5..500}` (DTO optional but service requires it: 400 `A reason is required`). Legal only from VERIFICATION_PENDING / UNDER_REVIEW. `{data:PV}`.
### POST /admin/publishers/:id/activate | publishers:approve + stepUp | 200
No body. APPROVED->ACTIVE or SUSPENDED->ACTIVE. `{data:PV}`.
### POST /admin/publishers/:id/suspend | publishers:suspend + stepUp | 200
Body `{reason 5..500}` required in practice. From APPROVED/ACTIVE. Revokes all active links. `{data:PV}`.
### POST /admin/publishers/:id/terminate | publishers:suspend + stepUp | 200
Body `{reason}`. From APPROVED/ACTIVE/SUSPENDED. Revokes links and sessions. `{data:PV}`.
Common errors: 404, 409 `Cannot move publisher from X to Y` / `Publisher changed concurrently`, 400 non-uuid id.

### GET /admin/publishers/:id/ledger | commissions:view  (lives in commissions controller)
Response `{data:{ balances:{pendingMinor:"str", payableMinor:"str"}, entries:[{ id:"str", publisherId, currency, bucket:"PENDING"|"PAYABLE", entryType, amountMinor:"signed str", commissionId|null, payoutId|null, reversesEntryId:"str"|null, groupId, reason|null, createdBy|null, idempotencyKey, createdAt }] }}` newest first, fixed at last 200 entries (no paging/filters).

---
## 5. Admin: campaigns (`/api/v1/admin/campaigns`, STAFF)

Campaign row `C` (raw DB row): `{ id, publicId, code, name, description|null, categoryId|null, status, ownerId, startsAt, endsAt, geo:string[], audience|null, requiresContentApproval:bool, attributionWindowDays:int, attributionModel:"FIRST_TOUCH"|"LAST_TOUCH", qualifyingEvent:ConversionType, budgetMinor:"str"|null, committedMinor:"str", maxConversions:int|null, dailyConversionCap:int|null, conversionsUsed:int, promoTerms|null, complianceNotes|null, submittedBy|null, approvedBy|null, approvedAt|null, createdAt, updatedAt }`. Defaults: window 30, LAST_TOUCH, qualifyingEvent PARTNER_CONFIRMED.
Detail `CD` = `C` + `products:[{campaignId,productId}]`, `landingPages:[{id,campaignId,path,label}]`, `creatives:[{id,campaignId,kind,title,ref,approved}]`, `_count:{participants:int, links:int}`.

### GET /admin/campaigns | campaigns:view
Query `status?` CampaignStatus, `page`, `pageSize`. `{data:C[], meta}` newest first. No search by name/code, no date filter, no counts.
### POST /admin/campaigns | campaigns:create | 201
Body: `code` regex `^[A-Z0-9][A-Z0-9_-]{2,30}$` (req, unique, immutable); `name` 3..150 (req); `description?` <=3000; `categoryId?` uuid; `startsAt` ISO (req); `endsAt` ISO (req, > startsAt); `geo?` string[<=100] each <=40; `audience?` <=500; `requiresContentApproval?` bool; `attributionWindowDays?` int 1..365; `attributionModel?` FIRST_TOUCH|LAST_TOUCH; `qualifyingEvent?` ConversionType; `budgetMinor?` int 0..1e12; `maxConversions?` int 1..1e7; `dailyConversionCap?` int 1..1e6; `promoTerms?` <=5000; `complianceNotes?` <=5000.
Response `{data:C}` (status DRAFT). Errors 409 `Campaign code already exists`; 400 `endsAt must be after startsAt`.
### GET /admin/campaigns/:id | campaigns:view -> `{data:CD}`; 404.
### PATCH /admin/campaigns/:id | campaigns:create
Body: any subset of create fields EXCEPT `code`, `categoryId`, `audience` (unknown fields => 400): name, description, startsAt, endsAt, geo, requiresContentApproval, attributionWindowDays, attributionModel, qualifyingEvent, budgetMinor, maxConversions, dailyConversionCap, promoTerms, complianceNotes. Only DRAFT (409 otherwise). 200 `{data:C}`. Cannot clear an optional field (null unsupported).
### PUT /admin/campaigns/:id/products | campaigns:create | 200
Body `{productIds: uuid[] (max 100)}` replaces the whole set; DRAFT only; 400 `Unknown product`. Response `{data:{ok:true}}`. (Product ids from `GET /admin/products`.)
### POST /admin/campaigns/:id/landing-pages | campaigns:create | 201
Body `{path: internal path regex ^/[A-Za-z0-9\-._~/%]{0,200}$ (req), label: 2..100 (req)}`. Response `{data:{id,campaignId,path,label}}`. 400 `Duplicate or invalid landing path`; 409 closed. No delete/edit endpoint.
### POST /admin/campaigns/:id/creatives | campaigns:create | 201
Body `{kind: BANNER|BRIEF|COPY|VIDEO, title 2..100, ref 1..2000, approved?: bool}`. Response `{data:{id,campaignId,kind,title,ref,approved}}`. Only `approved:true` creatives are shown to publishers; there is no endpoint to approve/edit/delete later.
### POST /admin/campaigns/:id/submit | campaigns:create | 200 -> `{data:C}` (PENDING_APPROVAL). 400 incomplete (see 1.2).
### POST /admin/campaigns/:id/approve | campaigns:approve + stepUp | 200 -> `{data:C}` (SCHEDULED|ACTIVE). 403 submitter==approver.
### POST /admin/campaigns/:id/send-back | campaigns:approve | 200
Body `{reason?: 3..300}`. PENDING_APPROVAL -> DRAFT. `{data:C}`. (Reason is only written to audit log; it is not stored on the campaign or shown back to the submitter.)
### POST /admin/campaigns/:id/pause | campaigns:edit | 200  body `{reason?}` -> `{data:C}` (from SCHEDULED/ACTIVE)
### POST /admin/campaigns/:id/resume | campaigns:edit | 200  no body -> `{data:C}` (PAUSED->ACTIVE)
### POST /admin/campaigns/:id/cancel | campaigns:edit + stepUp | 200  body `{reason?}` -> `{data:C}`
### POST /admin/campaigns/:id/archive | campaigns:edit | 200  no body -> `{data:C}` (COMPLETED|CANCELLED only)
All transition errors: 409 `Cannot move campaign from X to Y`, 404.

### GET /admin/campaigns/:id/participants | campaigns:view
Unpaginated. `{data:[{ id, campaignId, publisherId, status, pitch|null, terms:object, decidedBy|null, decidedAt|null, createdAt, publisher:{publicId,displayName,type,status}, submissions:[ContentSubmission] }]}` newest first.
### POST /admin/campaigns/:id/participants | campaigns:participants | 201
Body `{publisherId: uuid (req), terms?: object}` (`terms.fixedPerConversionMinor` number overrides commission rules). Response `{data: participantRow}` (raw, status INVITED). Errors 400 `Publisher must be ACTIVE`; 409 closed / `Already X`.
### POST /admin/campaigns/participants/:participantId/decision | campaigns:participants | 200
Body `{decision: APPROVED|REJECTED|REMOVED (req), terms?: object}` (terms replaces existing when supplied). Response `{data: participantRow}` raw `{id,campaignId,publisherId,status,pitch,terms,decidedBy,decidedAt,createdAt}`. Errors per 1.3.
### POST /admin/campaigns/content/:submissionId/review | content:review | 200
Body `{verdict: APPROVED|REJECTED|REVISION_REQUESTED (req), notes?: <=500 (required unless APPROVED)}`. Response `{data:{ok:true}}`. Errors 400 `Notes are required when not approving`; 409 `Submission is not awaiting review`. Path conflicts: this is `/admin/campaigns/content/<uuid>/review` (3 segments), no clash with `:id/...`.
### DELETE /admin/campaigns/links/:linkId | campaigns:participants | 200
Revokes one ACTIVE link; `{data:{ok:true}}`; 404 if not ACTIVE. (No endpoint lists links, see gaps.)

---
## 6. Tracking links, click ids, QR, attribution

- Link URL: `${PUBLIC_BASE_URL}/r/{code}`; code = 10 chars `[0-9A-Za-z]` (redirect accepts 8..16 alnum). `PUBLIC_BASE_URL` is the PUBLIC SITE origin (also the base for landing paths), so `/r/*` must be routed to this backend at that origin (reverse proxy), outside `/api`.
- `GET /r/:code` (public, 302, no-store, noindex): bad/revoked/expired link or inactive campaign/participant/publisher => 302 to site root `/` (never an error page). Destination is built only from the stored landing page: `PUBLIC_BASE_URL + landing.path` with the link's `utm_*` params, `product=<slug>` (if link has productId) and `fin_ref=<clickId>`. HEAD requests redirect with `fin_ref=preview` and record nothing.
- clickId: 16 chars `[0-9a-z]` generated per hit, appended as `fin_ref`. The landing-page frontend must capture `fin_ref` and send it as `clickId` (regex `^[A-Za-z0-9_-]{6,64}$`) when creating a lead (leads API), or `promoCode` (`^[A-Za-z0-9_-]{3,32}$`). Attribution runs on lead creation (retries up to 10 min until the click is flushed). No promo-code creation endpoint exists (PromoCode table only).
- Visitor cookie `fin_vid` (httpOnly, 90d) is set only if cookie `fin_cc=1` (consent) present and request has no `Sec-GPC: 1`; used for unique-visitor counts and FIRST_TOUCH.
- Click classification: `VALID` or `SUSPECTED_BOT` (no/short UA, bot-like UA, >30 clicks/min from one IP per link). Clicks are buffered and flushed asynchronously.
- Attribution record `{id, leadId (unique), linkId|null, publisherId, campaignId, clickId|null, method:"CLICK"|"PROMO_CODE", model:"FIRST_TOUCH"|"LAST_TOUCH", fraudFlag:string|null ("SELF_REFERRAL" = lead phone hash equals publisher phone hash), evidence:object, attributedAt}`. One per lead, never overwritten. Valid only if click class VALID, within campaign.attributionWindowDays (click -> lead; lead may precede click by <=60s), participant APPROVED, publisher ACTIVE. fraudFlag set => resulting conversions are REJECTED with that reason.
- Link revocation sources: publisher DELETE, admin DELETE, participant decision != APPROVED, publisher suspended/terminated. Server cache lag <=15s on other instances.
- Link `status` enum: ACTIVE | REVOKED. Max 50 ACTIVE per participant.
- QR: see GET /portal/links/:id/qr (SVG of the same short URL).

---
## 7. Admin: conversions and attribution

### GET /admin/conversions | conversions:view
Query: `publisherId?` uuid, `campaignId?` uuid, `status?` VALID|REJECTED|REVERSED, `type?` ConversionType, `page`, `pageSize`. No date range, no lead search.
Response `{data:[{ id, leadId, publisherId, campaignId, type, status, reason|null, amountMinor:"str"|null, source:"SYSTEM"|"PARTNER"|"ADMIN", externalRef, isQualifying:bool, occurredAt, reversedAt|null, reversedBy|null, createdAt, lead:{publicId, status:LeadStatus} }], meta}` newest first. Publisher/campaign names NOT included (resolve client-side).
### POST /admin/conversions/:id/reverse | conversions:reverse + stepUp | 200
Body `{reason: 5..300}`. Response `{data:{reversed:int}}` (1). 404 `No valid conversion to reverse` (not VALID or unknown id); 409 `Already reversed`. Async effect: commission becomes REVERSED and ledger gets a negative entry.
### GET /admin/attribution/:leadId | conversions:view
`:leadId` lead UUID. `{data:{attribution: AttributionRecord|null, conversions: ConversionEvent[] (raw, no lead include)}}`.
### GET /admin/attribution-report | conversions:view
Query `from?`, `to?`, `campaignId?`, `publisherId?`. Response = same shape as portal `reports/summary` but scoped by given filters (all publishers if omitted). KNOWN DEFECT (derived from code): the handler's query type is `RangeQuery & {publisherId?}` (a TS intersection, which compiles to `Object`), so the ValidationPipe does NOT transform/validate it; `from`/`to` stay strings and `range()` then calls `.getTime()` on a string => 500 whenever `from` or `to` is supplied; `publisherId`/`campaignId` are unvalidated and a non-uuid value would 500 in Prisma. Safe usage until fixed: call with NO date params (defaults last 30 days) and valid uuids only. Report this to backend.

---
## 8. Admin: commissions, rules, adjustments, finance

Commission row `CM` (raw): `{ id, publisherId, campaignId, conversionId, ruleId|null, amountMinor:"str", currency:"INR", status:CommissionStatus, calc:object, statusReason|null, holdUntil|null, confirmedAt|null, payableAt|null, payoutId|null, createdAt, updatedAt }`. `calc` = `{source:"participant_terms"|"rule"|"none", ruleId?, ruleCreatedAt?, model?, basisMinor?:"str"|null, monthCount?, tier?, capped?:true, error?, recalculatedBy?, fixedPerConversionMinor?}`.

### GET /admin/commission-rules | commissions:view
Unpaginated, ordered trigger asc, effectiveFrom desc. `{data:[{ id, name, trigger:ConversionType, model:"FIXED"|"PERCENT"|"HYBRID"|"TIERED", categoryId|null, productId|null, campaignId|null, publisherId|null, fixedMinor:"str"|null, percentBps:int|null (0..10000, 100 bps = 1%), tiers:[{minCount,fixedMinor?,percentBps?}], maxPerConversionMinor:"str"|null, currency, priority:int, effectiveFrom, effectiveTo|null, active:bool, createdBy, approvedBy|null, createdAt }]}`. Pending proposals are NOT here (see approvals). Precedence: publisher+campaign > campaign > publisher > product > category > global, then lower `priority`, then newer effectiveFrom.
### POST /admin/commission-rules | commissions:manage_rules + stepUp | 201
Body: `name` 3..120 (req); `trigger` ConversionType (req); `model` FIXED|PERCENT|HYBRID|TIERED (req); scope `categoryId?|productId?|campaignId?|publisherId?` uuid; `fixedMinor?` int 0..1e11 (required for FIXED/HYBRID); `percentBps?` int 0..10000 (required for PERCENT/HYBRID); `tiers?` max 20 of `{minCount:int>=1 (req), fixedMinor?:int>=0, percentBps?:int 0..10000}` (required non-empty for TIERED; minCount = qualifying conversions this month incl. this one); `maxPerConversionMinor?` int>=0; `priority?` int 1..10000 (default 100); `effectiveFrom` string ISO (req); `effectiveTo?` string ISO (> effectiveFrom).
Response `{data:{approvalId:uuid, status:"PENDING_APPROVAL"}}`. Rule exists only after another user approves in `/admin/approvals/:id/approve`. 400 validation messages `fixedMinor required` etc.; 409 duplicate pending trigger+name.
### POST /admin/commission-rules/:id/end | commissions:manage_rules + stepUp | 200
Body `{at: ISO date}` must be > rule.effectiveFrom (400). Immediate (NOT maker-checker). `{data:{ok:true}}`. No way to edit a rule or set `active=false`; ending is the only change.
### GET /admin/commissions | commissions:view
Query `publisherId?`, `campaignId?` uuid, `status?` CommissionStatus, `page`, `pageSize`. `{data:CM[], meta}` newest first. No date/amount filters.
### GET /admin/commissions/:id | commissions:view
`{data:{...CM, rule: CommissionRule|null, ledger:[LedgerEntry (shape in section 4 ledger), oldest first]}}`.
### POST /admin/commissions/:id/validate | commissions:validate | 200 -> `{data:CM}` (CONFIRMED, holdUntil=now+hold_days).
### POST /admin/commissions/:id/reject | commissions:validate | 200
Body `{reason: 5..300}` -> `{data:{ok:true}}`.
### POST /admin/commissions/:id/recalculate | commissions:validate | 200 -> `{data:CM}`.
### POST /admin/commission-adjustments | commissions:adjust + stepUp | 201
Body: `publisherId` uuid (req); `amountMinor` int -1e11..1e11, non-zero, signed (req); `bucket` PENDING|PAYABLE (req); `reason` 5..300 (req). Response `{data:{approvalId, status:"PENDING_APPROVAL"}}`. On approval a ledger `ADJUSTMENT` entry (createdBy = maker) is appended; no balance-floor check.
### GET /admin/finance/liability | finance:reports
`{data:{ currency:"INR", estimatedMinor:"str", confirmedHeldMinor:"str", payableMinor:"str", payoutsInFlightMinor:"str", payoutsInFlightCount:int, paidMinor:"str", paidCount:int, commissionsByStatus:{ <CommissionStatus>:{count:int, amountMinor:"str"} } (only statuses present), definitions:{estimated,confirmedHeld,payable,payoutsInFlight,paid,source:string} }}`.
### GET /admin/finance/reconciliation | finance:reports
`{data:{ checkedAt:ISO, ok:boolean, issues:[{kind, ref, detail}] }}`; `kind` in `CONVERSION_WITHOUT_COMMISSION, REVERSED_CONVERSION_STILL_PAYABLE, CONFIRMATION_TOTAL_MISMATCH, RELEASE_TOTAL_MISMATCH, PAID_WITHOUT_PROVIDER_CONFIRMATION, RESERVE_MISMATCH, PAYOUT_STUCK_PROCESSING`; `ref` = entity uuid or "all". Heavy SQL; do not poll.

---
## 9. Admin: payouts

PayoutRequest row `PR`: `{ id (uuid), publicId, publisherId, amountMinor:"str", currency, status, profileVersion:int, invoiceRef|null, taxMetadata:{panLast4?}, reviewedBy|null, approvedBy|null, executedBy|null, decisionNote|null, createdAt, updatedAt }`.

### GET /admin/payouts | payouts:view
Query `status?` PayoutStatus, `publisherId?` uuid, `page`, `pageSize`. `{data:[{...PR, transactions:[{status:"INITIATED"|"PAID"|"FAILED", providerRef|null, settledAt|null}], _count:{commissions:int}}], meta}` newest first. No publisher name or payout-profile info in rows; no `GET /admin/payouts/:id`.
### POST /admin/payouts/:id/review | payouts:review | 200 (no body) REQUESTED->UNDER_REVIEW; `{data:{ok:true}}`; 409 `Payout is not in a state that allows this (expected REQUESTED)`.
### POST /admin/payouts/:id/approve | payouts:approve + stepUp | 200
Body `{invoiceRef?: <=100}`. `{data:{ok:true}}`. 409 `Payout must be UNDER_REVIEW`; 403 reviewer==approver; 409 `Beneficiary is not verified` / `Beneficiary details changed after the request...`.
### POST /admin/payouts/:id/reject | payouts:review + stepUp | 200
Body `{note: 5..300}`. From REQUESTED/UNDER_REVIEW/APPROVED; releases reserved funds. `{data:{ok:true}}`. (Note: `payouts:approve` holders without `payouts:review` cannot reject.)
### POST /admin/payout-batches | payouts:execute + stepUp | 201
Body `{payoutIds: uuid[] (1..100, deduped)}`. Response `{data:{ batchId, results:[{payoutId, ok:boolean, error?:string, providerRef?:string}] }}`. HTTP 201 even when items fail: inspect each `ok`. `ok:true` without `providerRef` = dispatch outcome unknown (payout is PROCESSING; use retry). Per-item errors: `not found`, `status is <X>`, `Executor must differ from reviewer and approver`, beneficiary errors. Final PAID/FAILED arrives later through the provider webhook (UI must refresh).
### POST /admin/payouts/:id/retry-dispatch | payouts:execute + stepUp | 200
`{data:{providerRef:string|null}}`; 404 `No in-flight payout transaction`.
### POST /admin/payout-profiles/:publisherId/verify | payouts:verify_profile + stepUp | 200
Path is the PUBLISHER uuid. Body `{verdict: VERIFIED|REJECTED}`. `{data:{ok:true}}`; 404 if no profile. The admin cannot see the profile (beneficiary, last4, method, version) through any endpoint to decide on (see gaps).
(Out of scope but related: `POST /webhooks/payments/:provider` public HMAC-signed `x-signature: t=<unix>,v1=<hex>`; body `{eventId, providerRef, status:"PAID"|"FAILED", amountMinor?, utr?, reason?}`; 202 `{data:{result:"APPLIED"|"DUPLICATE"|"IGNORED"|"REJECTED"|"STALE"}}`.)

---
## 10. Admin: approvals (`/api/v1/admin/approvals`)

Approval row `AR`: `{ id, type:string ("commission_rule.create"|"commission.adjustment"|"setting.change"), entityType, entityId, payload:object, status:"PENDING"|"APPROVED"|"REJECTED"|"CANCELLED", requestedBy:uuid, decidedBy|null, decisionNote|null, requestedAt, decidedAt|null }`. Payload for rules = the original request body (numbers); for adjustments = `{publisherId, amountMinor:"str", bucket, reason, approvalKey}`. Users are ids only (no names).
### GET /admin/approvals | approvals:view  query `status?` ApprovalStatus, `page`, `pageSize` -> `{data:AR[], meta}` newest first (no `type`/`requestedBy` filters).
### GET /admin/approvals/:id | approvals:view -> `{data:AR}`; 404.
### POST /admin/approvals/:id/approve | approvals:decide + stepUp | 201 (no HttpCode set)
Body `{note?: <=500}`. Response `{data:AR}` (status APPROVED, effect applied). Errors: 403 own request; 403 `Missing permission to approve this request type`; 409 not pending; 400 handler validation (e.g. `Invalid adjustment`, `fixedMinor required`); 404; 400 `Unknown approval type X`.
### POST /admin/approvals/:id/reject | approvals:decide + stepUp | 201
Body `{note: 5..500 (req)}`. `{data:AR}` (REJECTED).
### POST /admin/approvals/:id/cancel | approvals:view | 201
No body, only the requester. `{data:{ok:true}}`; 404 `No pending request of yours with this id`.
(Note: approve/reject/cancel here return HTTP 201, unlike most other action endpoints which are 200.)

---
## 11. Quick lookup: access & status code table

| Route | Access | Code |
|---|---|---|
| GET portal/terms; POST portal/register; POST portal/auth/login | public | 200; 201; 200 |
| GET portal/me, campaigns, links, reports/*, commissions, balance, payout-profile, payouts | portal | 200 |
| POST portal/campaigns/:id/apply, participations/:id/content, links, payout-profile, payouts | portal | 201 |
| POST portal/content/:id/published-url, payouts/:id/cancel; DELETE portal/links/:id | portal | 200 |
| GET portal/links/:id/qr | portal | 200 image/svg+xml |
| admin publishers: GET list/one; POST verifications 201; start-review/approve/reject/activate/suspend/terminate 200 | see section 4 | |
| admin campaigns: POST create/landing-pages/creatives/participants 201; PATCH/PUT/submit/approve/send-back/pause/resume/cancel/archive/decision/review/DELETE link 200 | see section 5 | |
| admin conversions reverse 200; commissions validate/reject/recalculate 200; commission-rules POST 201, end 200; commission-adjustments 201 | section 7/8 | |
| admin payouts review/approve/reject/retry-dispatch/verify 200; payout-batches 201 | section 9 | |
| admin approvals approve/reject/cancel 201 | section 10 | |

---
## 12. GAPS (what a full admin / portal UI needs but the API lacks or does badly)

Admin gaps
1. No admin list/read of tracking links (campaign or publisher) although `DELETE /admin/campaigns/links/:linkId` exists; link ids are unobtainable by staff. Also no per-link/per-click stats, no click listing.
2. No publisher profile edit (displayName, legalName, phone, website, socials), no GET of legalName/phone/termsVersion/reviewedBy/approvedBy, no publisher password/MFA admin, no email/phone change, no way to move UNDER_REVIEW back to VERIFICATION_PENDING (transition exists, endpoint doesn't), no document upload/viewing for KYC (verification is only a reference string), no list of verification history/audit per publisher in this module (use audit API).
3. `GET /admin/payouts/:id` missing; payout list has no publisherName, no profile snapshot; no admin read of payout profile (method/beneficiary/last4/version/verification) so `payout-profiles/:publisherId/verify` is blind; no payout transaction detail/failureReason/utr list (only status, providerRef, settledAt); no payout-batch list/detail endpoint; no payouts date filter/amount filter/CSV export in these modules.
4. Conversions list lacks filters: date range, lead id/publicId, source, isQualifying, reason; no publisher/campaign names; no conversion detail by id; `attribution-report` is unusable with dates (defect, section 7) and has no grouping (by day/campaign/publisher).
5. Commissions list lacks filters: date range, amount range, payoutId, conversionId; no totals row; no bulk validate/reject; no admin edit of commission hold.
6. Commission rules: no GET by id, no pending-proposals view (must filter approvals by type client-side from payload), no edit/deactivate (`active` flag unchangeable), `end` bypasses maker-checker, no `type`/`requestedBy` filter on approvals, no user directory in approvals (ids only; join with users API).
7. Campaigns: no search/q, date or counts in list; no creative approve/edit/delete; no landing-page edit/delete; no product list for a campaign with names (only ids); no campaign complete/budget-adjust endpoint (budget editable only in DRAFT); no send-back reason persisted/returned; no way to edit non-DRAFT campaign fields (caps, end date) except pause/recreate; no campaign stats endpoint (committedMinor/conversionsUsed are in the row only); participants list unpaginated, includes no link counts/earnings; no cross-campaign content-review queue (must read each campaign's participants.submissions); no promo-code create/list API though attribution supports PROMO_CODE.
8. No admin bulk/CSV exports in these modules (use exports module separately), no staff view of a publisher's portal-style balance beyond `/admin/publishers/:id/ledger` (fixed 200 entries, no paging/filters).
9. Participant `terms` is a free JSON object with only `fixedPerConversionMinor` honored; no typed contract.

Portal gaps
1. No GET for own content submissions (only the POST response and admin side) and no list of own participations other than `myParticipation` inside `/portal/campaigns`; no way to see submission review status/notes.
2. Publisher cannot see rejection/suspension `statusReason`, payout `decisionNote`/failure reason, commission rates/terms, campaign budget/caps, or the minimum payout threshold.
3. No profile edit, no email/phone change, no resubmission of verification/KYC info, no document upload.
4. `/portal/links` has no pagination and no per-link click/lead stats; reports/summary has no time series (no per-day), no per-campaign breakdown (must call once per `campaignId`); no earnings report/CSV.
5. No QR as PNG or with auth-free URL; no link edit/rename.
6. Portal payout request is all-or-nothing (no amount); no payout detail endpoint.
7. Portal `payouts/:id/cancel` uses public `pay_` id, admin uses UUID: keep both (portal list `id` = publicId only; UUID is never exposed to publishers).

API consistency issues to tell backend
- Mixed enveloping on `/auth/*` token responses (raw) vs everything else (`data`).
- Approvals approve/reject/cancel return 201; most action endpoints return 200.
- `GET /admin/attribution-report` from/to defect (section 7).
- `POST /portal/payout-profile` wrong password returns 401 (collides with session-expiry handling).
- Reason fields optional in DTO but required by service for publisher reject/suspend/terminate (error comes as 400 `A reason is required`, not a field-level validation message).
- Commission-rule `effectiveFrom/To` not date-validated at DTO level.
- `validate` allows confirming a zero-amount UNDER_VALIDATION commission.
