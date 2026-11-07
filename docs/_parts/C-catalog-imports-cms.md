# C. Catalog, Partners, Imports, Exports, CMS - exact API contracts

Source of truth: `src/modules/{products,partners,imports,exports,cms,consent}`, `prisma/schema.prisma`, `src/setup.ts`, `src/common/**`. Base URL `/api/v1`. All routes below are Bearer-JWT (staff only: anything under `/admin` additionally rejects non-STAFF with 403).

## 0. Global conventions (apply to every route)

- **Success envelope**: `{ "data": ... }`; lists add `"meta": { "page", "pageSize", "total" }`. (No envelope for CSV/XML/robots responses.)
- **Status codes**: `POST` defaults to **201** unless noted `200`. `PUT/PATCH/GET` 200.
- **Money**: DTO accepts `*Minor` as JSON **integer** (paise, 0..10_000_000_000_000). Responses return BigInt columns as **decimal strings** (e.g. `"500000000"`). Rates are **bps integers** (1050 = 10.50%). Prisma `Decimal` (`attributes[].valueNum`) is serialized as a string in admin responses (public API converts to number).
- **Validation**: global `ValidationPipe({whitelist:true, forbidNonWhitelisted:true, transform:true})` -> unknown body fields => 400. UUID path params use `ParseUUIDPipe` (400 if not UUID). Query numbers coerced.
- **Error shape** (RFC7807-ish, all errors): `{ "type":"about:blank","title":<message>,"status":N,"code":"BAD_REQUEST|FORBIDDEN|NOT_FOUND|CONFLICT|TOO_MANY_REQUESTS|...","correlationId":"...","detail":<string | string[] | object> }`. `detail` omitted for 5xx. Class-validator failures: 400, `detail` = `string[]` of messages. Structured: publish-fail `detail = { message:"Product cannot be published", problems:string[] }`.
- **Step-up**: routes marked `stepUp` need MFA verified within `STEP_UP_WINDOW_SECONDS` (default 300s, 30..900). Failure: **403**, `code:"FORBIDDEN"`, `detail:{ message:"Step-up authentication required", code:"STEP_UP_REQUIRED" }`. Frontend must detect `detail.code==="STEP_UP_REQUIRED"`, run MFA step-up, retry. Missing permission: 403 `detail:"Missing permission"`.
- All permissions listed are ALL-required (AND). Four-eyes rules (submitter != approver) are enforced in services and return 403.
- Dates in bodies: ISO-8601 strings (`@Type(()=>Date) @IsDate`).

---
## 1. Product categories

| Route | perm / stepUp | Request | Response |
|---|---|---|---|
| `GET /admin/product-categories` | `products:view` / no | none (no pagination/filter) | `{data: ProductCategory[]}` sorted `sortOrder asc, key asc`. |
| `POST /admin/product-categories` | `categories:manage` / no | body `CategoryDto` | 201 `{data: ProductCategory, by: <actorUserId>}` |
| `PUT /admin/product-categories/:id` | `categories:manage` / no | body `CategoryDto` (**full DTO re-required**) | `{data: ProductCategory}` |

`CategoryDto`: `key` string REQUIRED regex `^[a-z][a-z0-9_]{1,50}$` (unique, immutable in practice); `name` REQUIRED 2..100; `vertical` REQUIRED enum `LOAN|INSURANCE|OTHER`; `parentId` uuid opt; `sortOrder` int 0..10000 opt (default 0); `active` bool opt (default true); `attributeSchema` array<=60 opt (default `[]`), each item **not validated server-side** but by convention `{key:string,label:string,type:'number'|'text'|'bool',unit?:string,comparable?:boolean}`.
- PUT quirk: body must still satisfy the full DTO (key, name, vertical required) but **only `name, sortOrder, active, attributeSchema` are persisted**; `key, vertical, parentId` are silently ignored.
- `ProductCategory` JSON: `{id, key, name, vertical, parentId|null, sortOrder, active, attributeSchema:[], createdAt, updatedAt}`.
- Errors: dup `key` on POST -> unhandled Prisma P2002 => **500** (no 409 mapping) - GAP. Unknown id on PUT -> 500 (P2025) - GAP.
- Seeded keys (scripts/seed-dev.ts, dev only): `personal_loan`, `home_loan` (LOAN); `term_insurance`, `health_insurance` (INSURANCE). Categories are admin-defined data; vertical drives validation (section 2).

---
## 2. Products

### 2.1 Data model (CreateProductDto / ProductBaseDto)

Create body = `ProductBaseDto` + `categoryId` (uuid REQUIRED) + `partnerId` (uuid REQUIRED). Update body = same minus `categoryId/partnerId` (**cannot change category or partner after creation**), all fields optional (`PartialType`).

**Common fields**
| field | type | req (create) | rules |
|---|---|---|---|
| `name` | string | YES | 3..150 |
| `slug` | string | no | regex `^[a-z0-9]+(?:-[a-z0-9]+)*$`, max 90; auto-generated from name (`slugify`, suffix `-2..-20`, then random) if omitted; dup => 409 "Slug already in use" |
| `summary` | string | no | <=400 |
| `description` | string | no | <=10000 (plain text/markdown, not rendered by API) |
| `benefits` | string[] | no | <=30 items, each <=300 |
| `sortOrder` | int | no | 0..100000 (default 0) |
| `dataSource` | string | no* | <=300. *Required to publish |
| `lastVerifiedAt` | date | no* | *Required to publish and must be within `catalog.max_data_age_days` (default 90, setting range 1..365) |
| `metaTitle` / `metaDescription` | string | no | <=70 / <=170 |
| `faqs` | `{q:string(3..300), a:string(3..3000)}[]` | no | <=30 |
| `disclaimers` | string[] | no* | <=20 items <=300 each. *>=1 required to publish |
| `documentsRequired` | string[] | no | <=40 items <=300 each |
| `partnerApplyUrl` | string | no | **https only** URL |
| `loan` | LoanDetailsDto | cond. | see below |
| `insurance` | InsuranceDetailsDto | cond. | see below |
| `attributes` | AttributeDto[] | no | <=60; **replace-all semantics on update** (delete all then re-insert) |

`AttributeDto`: `key` REQUIRED regex `^[a-z][a-z0-9_]{1,50}$` (unique per product); `valueNum` number (<=4 decimals); `valueText` <=500; `valueBool` bool; `unit` <=30; `source` <=300; `verifiedAt` date. At most one of the value fields is meaningful (not enforced). Keys are **not** checked against category `attributeSchema` (GAP). Public API returns `value = valueNum ?? valueText ?? valueBool`.

**Vertical rules (enforced in `validateRefs`, on create and every update)** - category must exist and `active`; partner must exist:
- Category vertical **LOAN**: body MUST contain `loan` and MUST NOT contain `insurance`; partner.type must be `LENDER` or `DISTRIBUTOR`. Else 400 ("Loan products need `loan` details only", "...need a LENDER or DISTRIBUTOR partner").
- Category vertical **INSURANCE**: MUST contain `insurance`, MUST NOT contain `loan`; partner.type `INSURER` or `DISTRIBUTOR`.
- Category vertical **OTHER**: no detail validation at all (no `loan`/`insurance` required/forbidden, no partner-type check; generic attributes only).
- On update: check uses `dto.loan ?? existing.loan`; sending the *other* vertical's block triggers 400 only if it makes both present.

**LoanDetailsDto** (`loan`) - all ints; money in paise integers, rates in bps
| field | type | req | range |
|---|---|---|---|
| `loanType` | string | **YES** | 2..60, free text (not an enum; seeded/imports use e.g. `PERSONAL`) |
| `minAmountMinor`,`maxAmountMinor` | int | no | 0..1e13 |
| `minRateBps`,`maxRateBps`,`aprBps` | int | no | 0..10000 |
| `minTenureMonths`,`maxTenureMonths` | int | no | 1..480 |
| `processingFeeBpsMin`,`processingFeeBpsMax` | int | no | 0..2000 |
| `otherCharges` | string | no | <=1000 |
| `minAge`,`maxAge` | int | no | 18..100 |
| `employmentTypes` | string[] | no | <=50 x <=300 (free strings, e.g. SALARIED/SELF_EMPLOYED) |
| `minMonthlyIncomeMinor` | int | no | 0..1e13 |
| `supportedCities` | string[] | no | <=200 x <=300; empty = all cities (public city filter treats empty as everywhere) |
| `repaymentFrequency` | string | no | <=100 |
| `prepaymentTerms`,`foreclosureTerms` | string | no | <=2000 |
| `eligibilityNotes` | string | no | <=2000 |
| `extra` | object | no | free JSON (e.g. LTV for gold loans, property type for LAP) |
Publish rule: loan details must have `maxAmountMinor` OR `minRateBps` non-null. No min<=max cross-validation on manual create/update (only in CSV import) - GAP.

**InsuranceDetailsDto** (`insurance`)
| field | type | req | range |
|---|---|---|---|
| `policyType` | string | **YES** | 2..60 free text (e.g. TERM, HEALTH) |
| `minCoverMinor`,`maxCoverMinor` | int | no | 0..1e13 |
| `minEntryAge`,`maxEntryAge` | int | no | 0..100 |
| `minTermYears`,`maxTermYears` | int | no | 1..100 |
| `premiumFrequencies` | string[] | no | <=12 x <=300 (free, e.g. MONTHLY/ANNUAL) |
| `premiumNote` | string | no | <=1000 (indicative only, never a quote) |
| `waitingPeriodDays` | int | no | 0..3650 |
| `copayPercent` | int | no | 0..100 |
| `deductibleMinor` | int | no | 0..1e13 |
| `roomRentLimit` | string | no | <=500 |
| `exclusions` | string[] | no* | <=100 x <=300. *>=1 required to publish |
| `addOns` | object[] | no | <=50, objects unvalidated |
| `claimProcess` | string | no | <=3000 |
| `renewalTerms` | string | no | <=2000 |
| `extra` | object | no | free JSON |
Insurance publish extras: setting `compliance.insurance_distribution_enabled` must be true (default false; changing it needs approval); exclusions >=1. Insurance products are also hidden from the public catalog whenever that switch is off.

**Update semantics**: `PATCH` with `loan`/`insurance` does an **upsert that overwrites every column of that block** (omitted optional fields become null/[]/{} - send the full block). Scalars omitted are untouched. Arrays like `benefits`, `disclaimers`, `faqs` are replaced when sent.

### 2.2 Status machine (`ProductStatus`: DRAFT, IN_REVIEW, PUBLISHED, ARCHIVED) + orthogonal `enabled` bool

```
create/duplicate -> DRAFT
DRAFT --submit--> IN_REVIEW  (submittedBy=actor)
IN_REVIEW --publish(now)--> PUBLISHED  (publishedAt=now)   [submitter != publisher]
IN_REVIEW --publish(publishAt future)--> stays IN_REVIEW with publishAt set; job flips to PUBLISHED at that time (rules re-checked then; silently no-op if edited/cancelled)
PUBLISHED|IN_REVIEW --revise--> DRAFT (unpublished; clears submittedBy/publishAt)
IN_REVIEW --PATCH(any edit)--> DRAFT (resets submit/schedule, version+1)
DRAFT --PATCH--> DRAFT
any --archive--> ARCHIVED (terminal; no unarchive route; PATCH on ARCHIVED/PUBLISHED => 409)
PATCH allowed only in DRAFT or IN_REVIEW. PUBLISHED edit path: revise -> PATCH -> submit -> publish.
enable/disable: toggles `enabled` in any status (publicly visible only if PUBLISHED && enabled && partner APPROVED && category active [&& insurance switch on]).
```
Publish preconditions (`assertPublishable`, 400 `problems[]` listing all failures): partner.status==APPROVED; `dataSource` set; `lastVerifiedAt` set and not older than max_data_age_days (message "data older than N days; re-verify"); >=1 disclaimer; loan -> amount or rate; insurance -> switch on + exclusions. `submit` itself does **no** completeness check.

### 2.3 Routes (all under `/api/v1/admin`)

| METHOD path | perm / stepUp | request | response | errors / notes |
|---|---|---|---|---|
| `GET /products` | `products:view` | query `status`(enum), `categoryId`(uuid), `partnerId`(uuid), `q`(<=100, name contains, case-insens.), `page`(>=1, def 1), `pageSize`(1..100, def 25) | `{data: ProductRow[], meta:{page,pageSize,total}}`; `ProductRow` = all Product scalars + `category:{key,vertical}` + `partner:{displayName}` (**no loan/insurance/attributes in list**). Sorted `updatedAt desc` | 400 bad query |
| `POST /products` | `products:create` | `CreateProductDto` | 201 `{data: FullProduct}` | 400 refs/vertical/partner-type; 409 slug. Creates revision v1 |
| `GET /products/:id` | `products:view` | - | `{data: FullProduct}` | 404 |
| `GET /products/:id/revisions` | `products:view` | - | `{data:[{id,version,changedBy,reason,createdAt}]}` version desc. **Snapshot body not returned** (list only) | |
| `PATCH /products/:id` | `products:edit` | `UpdateProductDto` | `{data: FullProduct}` (status forced DRAFT, `version`+1, revision "edited") | 409 "Product is X; call /revise..." if PUBLISHED/ARCHIVED; 400/409 as create |
| `POST /products/:id/submit` | `products:edit` | none | 200 `{data: FullProduct}` | 409 unless DRAFT |
| `POST /products/:id/publish` | `products:publish` + **stepUp** | `{publishAt?: ISO date}` (future => scheduled) | 200 `{data: FullProduct}` | 409 not IN_REVIEW; 403 "submitter cannot publish their own product"; 400 `problems[]` |
| `POST /products/:id/revise` | `products:publish` (no stepUp) | none | 200 FullProduct (DRAFT) | 409 unless PUBLISHED/IN_REVIEW |
| `POST /products/:id/enable` `/disable` | `products:publish` (no stepUp) | none | 200 FullProduct | |
| `POST /products/:id/archive` | `products:archive` + **stepUp** | none | 200 FullProduct (ARCHIVED) | any status incl. already archived |
| `POST /products/:id/duplicate` | `products:create` | none | 201 `{data: FullProduct}` DRAFT, name `"<name> (copy)"`, slug `<slug>-copy[-n]`, copies loan/insurance/attributes/faqs, same category+partner | |

`FullProduct` JSON: `{id, publicId("prd_..."), slug, categoryId, partnerId, name, summary, description, benefits[], status, enabled, sortOrder, dataSource, lastVerifiedAt, publishAt, publishedAt, metaTitle, metaDescription, faqs[{q,a}], disclaimers[], documentsRequired[], partnerApplyUrl, version, submittedBy, createdBy, updatedBy, createdAt, updatedAt, loan:{productId, loanType, minAmountMinor:"str", ... extra}|null, insurance:{...}|null, attributes:[{id,productId,key,valueNum:"str"|null,valueText,valueBool,unit,source,verifiedAt}], category:{full category row}, partner:{id,publicId,displayName,type,status}}`.
Note: no endpoint to read a revision snapshot, restore, or diff (GAP). `submittedBy/createdBy/updatedBy` are raw user UUIDs (no names).

### 2.4 Public product shape (reference for preview UI) - `GET /products`, `GET /products/:slug`, `POST /comparisons`
Public `toPublic`: `{slug,name,summary,description,benefits,category:{key,name,vertical},provider:{id:partnerPublicId,name},faqs,disclaimers,documentsRequired,seo:{title,description},dataSource,lastVerifiedAt,publishedAt,loan?:{all loan cols except productId, money as strings},insurance?:{...},attributes:[{key,value,unit,source,verifiedAt}],notice}`. Public list query (`PublicListQuery`): `category`(key), `vertical`, `partner`(partner publicId), `city`, `amountMinor`(int), `q`, `sort`(`name|rate_asc|updated`), `page`, `pageSize`(1..50). Compare table rows have `format` in `money|bps|months|text|number|list|percent|days` (see `catalog.public.ts` LOAN_ROWS/INS rows) - display format hints.

---
## 3. Partners (`/admin/partners`)

Enums: `PartnerType`: LENDER, INSURER, DISTRIBUTOR, LEAD_BUYER, AFFILIATE_NETWORK, SERVICE_PROVIDER. `PartnerStatus`: DRAFT, PENDING_REVIEW, APPROVED, SUSPENDED, REJECTED, ARCHIVED. `IntegrationMode`: SIMULATOR, SANDBOX, LIVE.

`PartnerView` JSON: `{id, publicId("prt_..."), legalName, displayName, type, status, contactName, contactEmail, contactPhone, coverage:string[], internalNotes, approvedAt, statusReason, createdAt, updatedAt}`.

**Status machine** (`TRANSITIONS`, else 409 "Cannot move partner from X to Y"):
```
DRAFT -> PENDING_REVIEW | ARCHIVED
PENDING_REVIEW -> APPROVED | REJECTED | DRAFT   (no route for ->DRAFT except nothing; REJECTED->DRAFT also has no route)
APPROVED -> SUSPENDED | ARCHIVED
SUSPENDED -> APPROVED (reinstate) | ARCHIVED
REJECTED -> DRAFT | ARCHIVED   (only ARCHIVED reachable via a route; no "back to draft" route - GAP)
ARCHIVED -> (terminal, read-only)
```
Side effects: submit-review requires `contactEmail`, `coverage.length>0`, >=1 contract (else 400 "Needs contact email, coverage and at least one contract before review"); approve: submitter cannot approve own (403); reject/suspend need `reason` (400); suspend/archive disable all that partner's integrations; any transition clears catalog cache (products of non-APPROVED partners vanish from public).

| METHOD path | perm / stepUp | request | response | errors / notes |
|---|---|---|---|---|
| `GET /` | `partners:view` | query `type`, `status` (enums), `q` (<=100; legalName/displayName contains), `page`, `pageSize`(<=100, def 25) | `{data: PartnerView[], meta}` createdAt desc | |
| `POST /` | `partners:create` | `legalName`* 2..200, `displayName`* 2..100, `type`* enum, `contactName` <=100, `contactEmail` email, `contactPhone` `^\+?[0-9]{8,15}$`, `coverage` string[]<=200 each `^[A-Za-z0-9 _-]{2,40}$` (state/city codes or `IN`), `internalNotes` <=2000 | 201 `{data: PartnerView}` (status DRAFT) | no dup check on manual create |
| `GET /:id` | `partners:view` | | `{data: PartnerView & {contracts: PartnerContract[], integrations: IntegrationView[], offers: (PartnerProduct & {product:{slug,name}})[]}}` | 404 |
| `PATCH /:id` | `partners:edit` | same fields as create **minus `type`**, all optional | `{data: PartnerView}` | 409 if ARCHIVED. `type` change impossible. whitelist rejects `type` (400) |
| `POST /:id/submit-review` | `partners:edit` | none | 200 PartnerView | see preconditions |
| `POST /:id/approve` | `partners:approve` + **stepUp** | none | 200 PartnerView | 403 self-approve |
| `POST /:id/reject` | `partners:approve` + **stepUp** | `{reason?: 5..500}` (**effectively required**, 400 if missing) | 200 | |
| `POST /:id/suspend` | `partners:suspend` + **stepUp** | `{reason}` same | 200 | |
| `POST /:id/reinstate` | `partners:approve` + **stepUp** | none | 200 (SUSPENDED->APPROVED) | |
| `POST /:id/archive` | `partners:suspend` + **stepUp** | none | 200 | |
| `POST /:id/contracts` | `partners:edit` | `reference`* 2..80 (unique per partner), `effectiveFrom`* date, `effectiveTo` date (must be > from), `terms` object (free; e.g. dailyLeadCap, minLeadQuality, payoutModel), `documentRef` <=300 | 201 `{data: PartnerContract{id,partnerId,reference,effectiveFrom,effectiveTo,terms,documentRef,createdBy,createdAt}}` | 400 date order; 409 dup reference. **No list/update/delete contract routes**; contracts appear in `GET /:id` |
| `PUT /:id/integrations/:kind` | `credentials:manage` + **stepUp** | path `kind` free string, uppercased (conventional: `LEAD_SUBMISSION`,`QUOTE`,`POSTBACK`; **not validated**); body `adapter`* `^[a-z][a-z0-9_-]{1,40}$`, `mode`* enum, `config` object (non-secret), `secretRef` `^[A-Za-z0-9/_.:-]{3,200}$` (secrets-manager pointer), `webhookSecret` string 24..200 (write-only) | 200 `{data: IntegrationView}` = `{id,kind,adapter,mode,enabled,config,activatedAt,updatedAt}` (**secretRef/webhookSecret never returned**) | Every PUT resets `enabled=false`, `activatedBy/At=null`. `mode=SIMULATOR` rejected 400 in production |
| `POST /:id/integrations/:kind/activate` | `integrations:activate` + **stepUp** (+ `integrations:activate_live` for `mode=LIVE`, else 403) | none | 200 IntegrationView (enabled true) | 409 partner not APPROVED; 404 no integration; 400 LIVE w/o secretRef (can't tell from API whether secretRef set - GAP) |
| `DELETE /:id/integrations/:kind/activate` | `integrations:activate` (no stepUp) | none | 200 `{data:{ok:true}}` | 404 |
| `PUT /:id/products/:productId` | `partners:edit`; if `approved:true` also `partners:approve` (403 otherwise) | `approved`* bool, `dailyCap` int 1..1_000_000, `terms` object | 200 `{data: PartnerProduct{id,partnerId,productId,approved,dailyCap,terms,createdAt}}` | 404 product; 409 approve when partner not APPROVED. Upsert (overwrites dailyCap/terms to null/{} if omitted). No DELETE (withdraw = approved:false) |

---
## 4. Imports (`/admin/imports`)

**Kinds: `PARTNERS`, `PRODUCTS` and `INSURANCE_PRODUCTS`** (case-insensitive in path/field; uppercased). Only **CSV** (.csv extension, UTF-8, BOM ok, header row required). XLSX unsupported and deliberately not added (`xlsx` has unpatched advisories; `exceljs` pulls a vulnerable `uuid` and failed `pnpm audit --prod`): 400 "Only .csv files are accepted"; zip/XLSX magic bytes (`PK\x03\x04`) => 400 "looks like an Excel/zip file. Export it as CSV (UTF-8)"; NUL bytes => 400 "Binary files are not accepted". Max **5 MB**, max **5000 data rows**. Parser: `csv-parse`, `trim:true`, `skip_empty_lines`, `relax_column_count:false` (ragged rows -> job FAILED with parser message), max record 50 KB. List cells use `;` separator (`pan;salary_slip`), empty cell == absent. Row numbers are CSV line-like: header = 1, first data row = 2.

| METHOD path | perm / stepUp | request | response | notes |
|---|---|---|---|---|
| `GET /templates/:kind` | `imports:manage` | path kind | `text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="<kind-with-dashes>-import-template.csv"` (e.g. `insurance-products-import-template.csv`), body = header line + one example row, CSV-escaped (formula-injection hardened: cells starting `= + - @ \t \r` get a `'` prefix) | 404 for unknown kind. Frontend should fetch with auth header and blob it (not a plain `<a href>`) |
| `POST /` | `imports:manage` (no stepUp) | `multipart/form-data`: `file` (required, field name exactly `file`, 1 file) + `kind` text field (PARTNERS\|PRODUCTS) | 201 `{data:{id, status:"UPLOADED"}}` | 400: "file is required", "Unsupported import kind", size/binary/extension. Multer limit 5MB beyond -> 413/400. Validation runs async in job queue (poll GET /:id). Uploads are always a dry-run |
| `GET /` | `imports:manage` | query `kind`, `status`, `page`, `pageSize` (1..100, def 50) | `{data: ImportJob[], meta:{page,pageSize,total}}` newest first | |
| `GET /:id/history` | `imports:manage` | | `{data:[{id,action,actorType,actorId,actorEmail,actorName,metadata,createdAt}]}` audit trail in order: `import.uploaded`, `import.validated` (system), `import.committed`, `import.retry_failed`, `import.completed` (system), `import.rolled_back` | 404 |
| `GET /:id` | `imports:manage` | | `{data: ImportJob}` | 404 |
| `GET /:id/rows` | `imports:manage` | query `status` in `VALID\|INVALID\|DUPLICATE\|APPLIED\|FAILED`, `page`, `pageSize`(1..200, def 50) | `{data: ImportRow[], meta}` ordered rowNumber asc | |
| `GET /:id/errors.csv` | `imports:manage` | | `text/csv`, `filename="errors.csv"`, columns `row,status,errors` (errors joined with ` | `) **followed by the original header and cells of the uploaded file** for rows with status INVALID/DUPLICATE/FAILED (max 5000). Read back from the stored upload, formula-hardened on output. To fix and re-upload: delete the first three columns | |
| `POST /:id/commit` | `imports:commit` + **stepUp** | `{skipInvalid?: boolean}` | 200 `{data:{ok:true}}` (async apply) | 409 not PREVIEW_READY; **403 uploader cannot commit own import** (four-eyes); 400 invalid rows exist and !skipInvalid; 400 no valid rows |
| `POST /:id/retry-failed` | `imports:commit` (no stepUp) | none | 200 `{data:{ok:true}}` | 409 unless COMPLETED; 400 no failed rows. FAILED rows -> VALID, job -> COMMITTING |
| `POST /:id/rollback` | `imports:commit` + **stepUp** | none | 200 `{data:{archived:n, keptBecauseProgressed:n}}` | 409 unless COMPLETED. Archives created products (via products.archive) / partners (->ARCHIVED) **only if still DRAFT**; others kept. Job -> ROLLED_BACK. No cancel route though `CANCELLED` is in the comment (unused) |

`ImportJob` JSON: `{id, kind, status, filename, totalRows, validRows, invalidRows, appliedRows, failedRows, error|null, createdBy, createdByEmail|null, createdByName|null, committedBy|null, committedByEmail|null, committedByName|null, createdAt, updatedAt}` (`storageKey` is no longer returned).
`ImportRow` JSON: `{id, jobId, rowNumber, status, errors:string[], data:object, entityId|null}` - `data` = zod-parsed normalised row on VALID/DUPLICATE (arrays split, numbers coerced), or the **raw string record** if schema failed.

**Status machine (job)**: `UPLOADED -> VALIDATING -> PREVIEW_READY | FAILED`; `PREVIEW_READY -> COMMITTING -> COMPLETED`; `COMPLETED -> COMMITTING` (retry-failed) `-> COMPLETED`; `COMPLETED -> ROLLED_BACK`. `FAILED` (header mismatch, too many rows, parse error; message in `error`, <=500 chars) is terminal - re-upload. Progress: while VALIDATING nothing incremental (counts set at the end: `totalRows, validRows, invalidRows`; `invalidRows` counts INVALID+DUPLICATE). While COMMITTING `appliedRows`/`failedRows` update every 50-row chunk -> poll `GET /:id` (suggest 2s) until COMPLETED. Row status: `VALID|INVALID|DUPLICATE` after validation; `APPLIED|FAILED` after commit.
Edge: a header-only file is now header-checked (wrong header => FAILED); a correct header-only file yields PREVIEW_READY with totalRows 0 (commit then 400 "No valid rows"). Duplicate header names are also rejected.

**Header validation**: first data row's keys must contain all required columns and contain no unknown column -> else job FAILED `"Header mismatch. Missing: [..] Unexpected: [..]"`. Extra/unknown columns are rejected, also each row `.strict()`.

### 4.1 Kind PARTNERS - template
Headers (in order): `legalName,displayName,type,contactEmail,contactPhone,coverage,internalNotes`
Example: `Example Finance Pvt Ltd,Example Finance,LENDER,ops@example.test,+911234567890,IN,`
| column | req | rule |
|---|---|---|
| legalName | YES | 2..200 |
| displayName | YES | 2..100 |
| type | YES | enum LENDER,INSURER,DISTRIBUTOR,LEAD_BUYER,AFFILIATE_NETWORK,SERVICE_PROVIDER |
| contactEmail | no | email |
| contactPhone | no | `^\+?[0-9]{8,15}$` |
| coverage | no | `;`-separated, <=50 items each <=300 (note: stricter `^[A-Za-z0-9 _-]{2,40}$` of manual DTO is NOT applied here) |
| internalNotes | no | <=2000 |
Dedupe: DB check (case-insensitive `legalName` + same `type` already exists -> INVALID "a partner with this legal name and type already exists"); in-file key `lower(legalName)|type` (second occurrence -> status DUPLICATE, error "duplicate of an earlier row in this file"). Commit creates partners via `partners.create` -> **DRAFT** (contactName not importable; contract still needed before review).

### 4.2 Kind PRODUCTS - template
Headers (21, in order): `categoryKey,partnerPublicId,name,slug,summary,dataSource,lastVerifiedAt,disclaimers,documentsRequired,loanType,minAmountMinor,maxAmountMinor,minRateBps,maxRateBps,minTenureMonths,maxTenureMonths,policyType,minCoverMinor,maxCoverMinor,waitingPeriodDays,exclusions`
Example: `personal_loan,prt_xxxxxxxx,Example Personal Loan,,Unsecured loan,Partner rate card 2026-01,2026-01-15,Rates are indicative,pan;salary_slip,PERSONAL,5000000,500000000,1050,2400,12,60,,,,,`
Required columns: `categoryKey, partnerPublicId, name, dataSource, lastVerifiedAt` (+ conditional below).
| column | req | rule |
|---|---|---|
| categoryKey | YES | existing category `key` (else "unknown categoryKey") - note inactive categories pass validation but fail at commit |
| partnerPublicId | YES | existing partner `publicId` (e.g. `prt_...`), min len 4 |
| name | YES | 3..150 |
| slug | no | lowercase kebab regex, <=90; if already used -> INVALID "slug already in use"; blank => auto |
| summary | no | <=400 |
| dataSource | YES | 3..300 |
| lastVerifiedAt | YES | `YYYY-MM-DD` or ISO datetime with offset |
| disclaimers | no | `;`-list (publish needs >=1 later) |
| documentsRequired | no | `;`-list |
| loanType | YES if category vertical LOAN | <=60 |
| minAmountMinor, maxAmountMinor | no | int 0..1e13 paise; min<=max enforced |
| minRateBps, maxRateBps | no | int 0..10000; min<=max enforced |
| minTenureMonths, maxTenureMonths | no | int 1..480 (no cross-check) |
| policyType | YES if INSURANCE | <=60 |
| minCoverMinor, maxCoverMinor | no | int 0..1e13 (no cross-check) |
| waitingPeriodDays | no | 0..3650 |
| exclusions | no | `;`-list |
Cross rules: LOAN category -> insurance columns `policyType/minCoverMinor/maxCoverMinor` must be empty; INSURANCE -> `loanType/minRateBps/maxRateBps` must be empty. Category vertical OTHER: falls into the insurance branch at apply time (cannot be imported meaningfully - requires policyType? no: apply builds `insurance{policyType: undefined}` -> row FAILED at commit) - GAP. Fields NOT importable: description, benefits, faqs, aprBps, fees, ages, employmentTypes, cities, attributes, metaTitle/Description, partnerApplyUrl, all other insurance fields.
Dedupe key: in-file `partnerPublicId|lower(name)` (later rows -> DUPLICATE). No DB-level name dedupe (only slug). Partner status / type compatibility NOT checked in validation; incompatible partner type (e.g. insurer on loan) fails at commit as row FAILED with the product-service message (`errors:[msg<=300 chars]`).
Row error format: `string[]`, zod issues as `"<column>: <message>"` (e.g. `"type: Invalid enum value..."`, `"row: Unrecognized key(s)..."`), plus business-rule strings above. Commit: per-row independent (no all-or-nothing), chunks of 50, each goes through the normal service (revisions + audit as the **uploader** `createdBy`), products are always created **DRAFT**; success row -> `APPLIED` with `entityId` (product/partner UUID) else `FAILED`.

### 4.3 Kind INSURANCE_PRODUCTS - template
Headers (30, in order): `categoryKey,partnerPublicId,name,slug,summary,description,policyType,minCoverMinor,maxCoverMinor,minEntryAge,maxEntryAge,minTermYears,maxTermYears,premiumFrequencies,premiumNote,waitingPeriodDays,copayPercent,deductibleMinor,roomRentLimit,exclusions,claimProcess,renewalTerms,documentsRequired,disclaimers,benefits,partnerApplyUrl,metaTitle,metaDescription,dataSource,lastVerifiedAt`, plus any number (max 60) of optional `attr_<key>` columns. Template = header + one clearly fake example row (`EXAMPLE ONLY ...`, `prt_xxxxxxxx`) that fails validation until replaced. A separate "guide" file is not served; the frontend column guide and this section document the columns.
Required: `categoryKey, partnerPublicId, name, policyType, dataSource, lastVerifiedAt`. Everything else optional (empty = absent, never 0).
| column | rule |
|---|---|
| categoryKey | existing, **active, vertical INSURANCE** category (loan/other => "is a LOAN category, not INSURANCE") |
| partnerPublicId | existing partner whose type is **INSURER or DISTRIBUTOR** (else "partner type X cannot offer insurance") |
| name | 3..150; DB duplicate = same partner + case-insensitive name on a non-ARCHIVED product => INVALID |
| slug | kebab regex <=90; blank = auto; already used in DB => INVALID |
| summary / description | <=400 / <=10000 |
| policyType | 2..60 |
| minCoverMinor, maxCoverMinor, deductibleMinor | integer paise, digits only (no decimals/signs), 0..1e13; min<=max |
| minEntryAge, maxEntryAge | integer 0..100; min<=max |
| minTermYears, maxTermYears | integer 1..100; min<=max |
| premiumFrequencies | `;` list, <=12 items each <=40 |
| premiumNote | <=1000, indicative text only (premiums are never imported as numbers) |
| waitingPeriodDays | 0..3650; copayPercent 0..100 |
| roomRentLimit <=500; claimProcess <=3000; renewalTerms <=2000 | text |
| exclusions <=100, documentsRequired <=40, disclaimers <=20, benefits <=30 | `;` lists, items <=300 |
| partnerApplyUrl | https only, no credentials, <=500 |
| metaTitle / metaDescription | <=70 / <=170 |
| dataSource | 3..300 |
| lastVerifiedAt | `YYYY-MM-DD` or ISO datetime with offset; real date, not more than 1 day in the future |
| attr_&lt;key&gt; | key must be declared in the category `attributeSchema`; value parsed by its type (number >=0 up to 4 decimals / text <=500 / true,false,yes,no,1,0); stored as ProductAttribute with `source=dataSource`, `verifiedAt=lastVerifiedAt` and the schema unit. Undeclared key => row INVALID |
Rules: header = all required present, only known columns or `attr_<key>`, no duplicates. Rows are `.strict()`. **Formula-injection input hardening**: any text cell (or `;` list item) starting with `= + - @` (or tab/CR) => INVALID `"<col>: must not start with = + - @ ..."` (output is also escaped in errors.csv). Dedupe keys: in-file `partnerPublicId|lower(name)` and `slug|<slug>` (later rows => DUPLICATE); DB name+partner and DB slug => INVALID. Row errors are `"<column>: <message>"`.
Commit: per-row through `ProductsService.create` as the uploader (DRAFT, version 1 revision, `product.created` audit), so all service rules (active category, partner type) are re-checked; failures become FAILED rows and can be fixed (e.g. reactivate category) then `retry-failed`. Rollback archives still-DRAFT products (any non-PARTNERS kind). Publishing still requires the normal workflow (APPROVED partner, exclusions, disclaimer, fresh `lastVerifiedAt`, compliance switch).

---
## 5. Exports (`/admin/exports`) - not catalog data
Kinds only `LEADS|COMMISSIONS|PAYOUTS|CONVERSIONS` (no product/partner export - GAP).
| METHOD path | perm | request | response |
|---|---|---|---|
| `POST /admin/exports` (throttle 10/min) | `data:export` + per-kind perm: LEADS `leads:view_all`, COMMISSIONS `commissions:view`, PAYOUTS `payouts:view`, CONVERSIONS `conversions:view` (else 403 "Exporting X needs Y"); no stepUp | `{kind*, purpose* 10..300, filters?:{from?:ISO, to?:ISO(exclusive), status?:string(raw enum of the target entity), vertical?:LOAN\|INSURANCE\|OTHER (LEADS only)}}` | 201 `{data:{id,status:"QUEUED",containsPii}}`; 429 if >=5 QUEUED/RUNNING; `containsPii` true only for LEADS when user has `sensitive:view` (else PII masked) |
| `GET /admin/exports` | `data:export` | none | `{data:[{id,kind,purpose,status,containsPii,rowCount,requestedBy,createdAt,expiresAt,error}]}` latest 50; own only unless `exports:view_all` |
| `GET /admin/exports/:id/download-url` | `data:export` | | `{data: <SignedUrlService.sign result>}` (shape in signed-url.service.ts - not part of this scope; likely `{url,expiresAt}`); 409 not COMPLETED/expired; 403 PII export without `sensitive:view`; 404 not owner |
Export status: QUEUED -> RUNNING -> COMPLETED | FAILED; COMPLETED -> EXPIRED after 24h (hourly cleanup). Row cap 200,000 (exceed => FAILED "Export exceeds ..."). Output CSV (columns: leads `lead_ref,created_at,status,vertical,source,category,name,phone,email,city`; commissions `commission_id,created_at,publisher_id,campaign_id,amount_minor,currency,status`; payouts `payout_ref,created_at,publisher_id,amount_minor,currency,status,invoice_ref`; conversions `conversion_id,created_at,publisher_id,campaign_id,type,status,reason`). No delete/cancel.

---
## 6. CMS (`/admin/*`, perms `cms:*`)

Enums: `ContentType`: PAGE, ARTICLE, LANDING, GLOSSARY, COMPARISON, CATEGORY. `ContentStatus`: DRAFT, IN_REVIEW, SCHEDULED, PUBLISHED, ARCHIVED.

### 6.1 Content pages
Create `ContentDto`: `type`* enum; `slug`* 2..120 (`^[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*)*$` - nested path allowed, **reserved first segments** admin|api|portal|me|r|files|sitemap|robots|customer|webhooks|health -> 400 "Invalid or reserved slug"); `title`* 3..200; `bodyMarkdown`* 1..100000; `excerpt` <=500; `authorId` uuid; `metaTitle` <=70; `metaDescription` <=170; `canonicalPath` <=200 internal path `^/[A-Za-z0-9\-._~/%]*$`; `ogTitle` <=100; `ogDescription` <=200; `ogImageMediaId` uuid (**accepted on create but NOT in UpdateContentDto**; cannot be changed after create - GAP); `noindex` bool; `parentSlug` <=120; `relatedSlugs` string[]<=20; `containsFinancialClaims` bool; `sources` string[]<=30 x <=300.
Update `UpdateContentDto`: all of the above optional **except `type` and `ogImageMediaId` (not updatable)**.

| METHOD path | perm / stepUp | request | response | errors |
|---|---|---|---|---|
| `GET /admin/content` | `cms:view` | `status`,`type`,`q`(title contains),`page`,`pageSize`<=100 def 25 | `{data:[{id,publicId,type,slug,title,status,publishAt,updatedAt,noindex}],meta}` | |
| `POST /admin/content` | `cms:edit` | ContentDto | 201 `{data: ContentPage}` (DRAFT, v1) | 409 slug in use; 400 slug/path rules |
| `GET /admin/content/:id` | `cms:view` | | `{data: ContentPage + author:{id,slug,name,bio,credentials,createdAt}|null}` | 404 |
| `GET /admin/content/:id/revisions` | `cms:view` | | `{data:[{id,version,changedBy,createdAt}]}` (no snapshot) | |
| `PATCH /admin/content/:id` | `cms:edit` | UpdateContentDto | `{data: ContentPage}`: status forced **DRAFT**, clears submit/review/schedule, version+1 | 409 if PUBLISHED or ARCHIVED ("Unpublish before editing"); note SCHEDULED/IN_REVIEW are editable (falls to DRAFT) |
| `POST /admin/content/:id/submit` | `cms:edit` | none | 200 `{data:{ok:true}}` -> IN_REVIEW | 409 not DRAFT; 400 financial claims w/o sources |
| `POST /admin/content/:id/review` | `cms:review` | `{verdict*: "APPROVED"\|"CHANGES_REQUESTED"}` | 200 `{ok:true}`. APPROVED sets reviewedBy/At (status stays IN_REVIEW); CHANGES_REQUESTED -> DRAFT | 409 not IN_REVIEW; 403 reviewer == creator/submitter/last updater |
| `POST /admin/content/:id/publish` | `cms:publish` + **stepUp** | `{publishAt?: date}` | 200 `{data: ContentPage}` PUBLISHED, or SCHEDULED if publishAt future | 400 not reviewed / no sources for financial claims / missing metaTitle+metaDescription; 409 not IN_REVIEW; 403 reviewer cannot also publish |
| `POST /admin/content/:id/unpublish` | `cms:publish` | none | 200 `{ok:true}` PUBLISHED\|SCHEDULED -> DRAFT (clears review) | 409 |
| `POST /admin/content/:id/archive` | `cms:publish` | none | 200 `{ok:true}` any -> ARCHIVED (terminal; no restore) | 404 |

Content machine: `DRAFT -submit-> IN_REVIEW -review(APPROVED, other person)-> (reviewed) -publish(other than reviewer)-> PUBLISHED | SCHEDULED -job-> PUBLISHED`; `CHANGES_REQUESTED -> DRAFT`; `PUBLISHED|SCHEDULED -unpublish-> DRAFT`; any `-archive-> ARCHIVED`. Three distinct people needed (author, reviewer, publisher). `ContentPage` JSON: `{id,publicId("pg_..."),type,slug,title,excerpt,bodyMarkdown,authorId,status,publishAt,publishedAt,metaTitle,metaDescription,canonicalPath,ogTitle,ogDescription,ogImageMediaId,noindex,parentSlug,relatedSlugs[],containsFinancialClaims,sources[],submittedBy,reviewedBy,reviewedAt,version,createdBy,updatedBy,createdAt,updatedAt}`. Body is markdown (raw HTML escaped; allowed rendered tags h1-4,p,ul,ol,li,strong,em,b,i,a,blockquote,code,pre,hr,br,table*,img(https only),sup,sub; links forced `rel=noopener noreferrer nofollow`). No preview endpoint (GAP: render markdown client-side or publish to see).

### 6.2 Authors
| `GET /admin/authors` | `cms:view` | | `{data: Author[]}` name asc `{id,slug,name,bio,credentials,createdAt}` |
| `POST /admin/authors` | `cms:edit` | `slug`* `^[a-z0-9]+(-[a-z0-9]+)*$`, `name`* 2..100, `bio` <=1000, `credentials` <=300 | 201 `{data: Author}`; 409 "Author slug exists" |
No update/delete author (GAP).

### 6.3 FAQs (global FAQ library, distinct from per-product `faqs` JSON)
| `GET /admin/faqs` | `cms:view` | | `{data: Faq[]}` `{id,question,answer,category,sortOrder,published,updatedBy,createdAt,updatedAt}` ordered category, sortOrder |
| `POST /admin/faqs` | `cms:edit` | `question`* 5..300, `answer`* 5..5000, `category` <=60, `sortOrder` 0..10000, `published` (accepted but **ignored; always created unpublished**) | 201 `{data: Faq}` |
| `PUT /admin/faqs/:id` | `cms:edit` | same DTO (question & answer required each time); persists question,answer,category,sortOrder (published ignored) | `{data: Faq}`; unknown id -> 500 (P2025, GAP). Editing a published FAQ stays live with no re-approval |
| `POST /admin/faqs/:id/publish` | `cms:publish` (no stepUp) | `{published?: boolean}` (default true; **body not validated**, send `{published:false}` to unpublish) | 200 `{data:{ok:true}}` |
No delete FAQ (GAP).

### 6.4 Redirects
| `GET /admin/redirects` | `seo:manage` | | `{data: Redirect[]}` `{id,fromPath,toPath,statusCode,active,createdBy,createdAt}` fromPath asc (includes inactive) |
| `POST /admin/redirects` | `seo:manage` | `fromPath`* `^/[A-Za-z0-9\-._~/%]*$`; `toPath`* `^/[A-Za-z0-9\-._~/%?=&]*$`; `statusCode` in 301,302,307,308 (def 301) | 201 `{data: Redirect}`. Trailing slashes trimmed; 400 from "/" or from==to, reserved prefixes (admin api portal me r customer webhooks files), `//` or `..`; 409 a PUBLISHED page lives at that slug, loop detected (chain <=10 hops), duplicate fromPath (even if inactive) |
| `DELETE /admin/redirects/:id` | `seo:manage` | | 200 `{data:{ok:true}}` - soft delete (`active=false`); cannot reactivate; cannot recreate same fromPath (unique) - GAP |
| (public) `GET /redirects/resolve?path=/x` | public | | `{data: {to,status}|null}` cache 60s |

### 6.5 Media
| `POST /admin/media` | `media:manage` | multipart: `file` (<=2 MB, 1 file; magic-byte check PNG/JPEG/WebP only, SVG refused) + `altText` text (REQUIRED, >=3 chars, truncated to 200) | 201 `{data:{id,url:"/api/v1/media/<id>",mime,altText}}`; 400 messages |
| (public) `GET /media/:id` | public | | raw image, `Cache-Control: public, max-age=31536000, immutable`, nosniff, CSP sandbox |
No list/delete/search of media; no media metadata endpoint (filename, size, sha256 stored but unreadable) (GAP). `ogImageMediaId` references media id.

### 6.6 Consent versions
| `POST /admin/consent-versions` | `consent:manage` + **stepUp** | `purpose`* `^[A-Z][A-Z0-9_]{2,60}$` (e.g. LEAD_SUBMISSION, PARTNER_SHARING, MARKETING_SMS), `text`* 20..20000 | 201 `{data:{id,purpose,version,}}` auto-increments version per purpose, retires previous (`retiredAt`), effective immediately | 409 "Text identical to current version" |
| (public) `GET /consent/:purpose/current` | public | | `{data:{purpose,version,text,effectiveAt}|null}` |
**No admin GET/list** of consent versions or purposes, no history, no scheduled effectiveAt (GAP).

### 6.7 Public CMS (no auth)
- `GET /content/<slug path with slashes>` (cache 60/300s) -> `{data:{slug,type,title,excerpt,html,author:{name,slug,bio,credentials}|null,publishedAt,updatedAt,sources[],breadcrumbs:[{name,path}],related:[{slug,title}],seo:{title,description,canonical,robots:"index, follow"|"noindex, nofollow",og:{title,description,imageMediaId}},structuredData:[JSON-LD objects]}}`; 404 unless PUBLISHED. Only PUBLISHED visible (SCHEDULED hidden).
- `GET /faqs?category=x` (cache 300s) -> `{data:[{question,answer,category}]}` published only, ordered by sortOrder.
- Non-versioned: `GET /sitemap.xml`, `GET /robots.txt` (outside `/api`).

---
## 7. Permission strings used (for UI gating)
products: `products:view|create|edit|publish|archive`; `categories:manage`; partners: `partners:view|create|edit|approve|suspend`, `credentials:manage`, `integrations:activate`, `integrations:activate_live`; imports: `imports:manage|commit`; exports: `data:export`, `exports:view_all`, `sensitive:view` (+ per-kind); cms: `cms:view|edit|review|publish`, `seo:manage`, `media:manage`, `consent:manage`. The UI can obtain the user's permission set from the auth/me endpoint (not in this scope).
StepUp routes: product publish/archive; partner approve/reject/suspend/reinstate/archive/integration PUT/activate; import commit/rollback; content publish; consent publish. NOT stepUp: product revise/enable/disable/submit, content unpublish/archive, import retry-failed, integration deactivate, FAQ publish, redirects.

## 8. GAPS vs a complete admin UI
1. No `GET /admin/product-categories/:id`, no delete/deactivate-with-checks, POST dup key and unknown id give 500 not 409/404; PUT silently ignores `key/vertical/parentId`; `attributeSchema` unvalidated and never enforced against product `attributes`.
2. Product: no revision snapshot read/diff/restore; list lacks loan/insurance summary columns (rate, amount) and partner id/publicId; cannot change category/partner; no unarchive/unpublish-to-draft except `revise`; no schedule cancel route (edit or revise cancels); `GET` doesn't expose per-product readiness; no dry-run "publish check" endpoint (UI must replicate rules or call publish to get `problems[]`); no min<=max validation on manual create; loanType/policyType and employmentTypes/premiumFrequencies are free text (no enum list endpoint); no endpoint listing creator/updater names.
3. Partner: no contract list/update/delete; no reject->draft/pending-review->draft routes though machine allows; `integrations/:kind` kind unvalidated (no registry of kinds/adapters endpoint, adapter list not discoverable); integration view omits `secretRef` presence and webhook-secret-set flag; no partner-product offers list (only inside `GET /:id`); no partner audit history endpoint in scope; manual create has no duplicate detection.
4. Imports: only PARTNERS and PRODUCTS; CSV only (no XLSX); template filename always `template.csv` and no per-kind column metadata endpoint (UI must hardcode columns above); list has no pagination/filter, leaks `storageKey`; no cancel; no download of original file; errors.csv lacks original row values; no streaming progress for VALIDATING; products import can't carry loan/insurance depth, attributes, benefits, faqs; OTHER-vertical categories unsupported; partner-type/approval compatibility not checked pre-commit; `createdBy` shown as UUID only. Uploader cannot commit => UI needs second user flow.
5. Exports: no product/partner/import kinds; no cancel/delete; download-url response shape lives in signed-url service.
6. CMS: no media list/delete; no author update/delete; no FAQ delete or FAQ-category list; FAQ publish has no stepUp/4-eyes; `ogImageMediaId` and `type` not editable after create; no content preview, no revision snapshot read/restore; no content "restore from archive"; redirect no reactivate/edit/pagination; consent versions have no admin list/GET (purposes undiscoverable); no admin endpoint to list content by slug/author; content list lacks author/reviewer names.
7. Cross-cutting: no ETag/If-Match optimistic concurrency on edits (only `version` field informational); user IDs returned without names (needs a users lookup); no bulk endpoints; no standard field-level validation error shape (detail is a string array of messages like `"loan.loanType must be longer than or equal to 2 characters"`, so map via path prefix parsing).


## 9. E1 update (PRD wave 1): typed catalogue depth. Full contract: `docs/e1-catalog.md`

Changed or added contracts (everything above still holds unless stated here):

- `GET /admin/product-categories/:id/field-schema` (`products:view`): typed field metadata for the category (sections, fields with label/type/unit/required/help/options). Drives the admin form and public labels.
- Product `loan` / `insurance` blocks accept the wave-1 typed columns plus `categoryDetails` (strictly validated per category, 400 with `detail.problems[]`). New top-level arrays on create/update: `fees[]` (loan), `rateSlabs[]` (loan; replaces DRAFT slabs only, server assigns the next version), `riders[]` (insurance). Range violations are 400s with `detail.problems[]`.
- `GET /admin/products/:id` also returns `loanFees`, `rateSlabs` (all versions), `riders`, `eligibilityRules` (read-only metadata).
- `GET /admin/products/:id/readiness` (`products:view`) returns `{ ready, problems[] }` (same code path as publish).
- Publish rules added: APR when fees exist; KFS URL or cost-illustration data for loans; benchmark for floating rate; required category fields; UIN for health/term; CSR needs year and source; premium needs source and date. On publish the DRAFT slab version goes ACTIVE (older versions RETIRED) and a `rate_snapshots` row is appended.
- Insurer stats: `GET|PUT /admin/partners/:partnerId/insurer-stats` (PUT upserts on year + source; `partners:edit`), `DELETE /admin/insurer-stats/:id`.
- Partner create/update accept the lender profile fields (`lenderKind, rbiLicenceNo, irdaiRegNo, description, websiteUrl, cities, grievanceOfficer*, customerCare*, logoMediaId, rating*`); a rating needs `ratingSource` and `ratingAsOf`.
- Imports: PRODUCTS and INSURANCE_PRODUCTS templates gain optional trailing wave-1 columns (old files stay valid); new kind `RATE_SLABS` (see e1-catalog.md section 6; rupees for money columns; version must exceed the product's latest). `GET /admin/imports?kind=` accepts `RATE_SLABS`. Rollback response for RATE_SLABS: `{ archived: <slabs removed>, keptBecauseProgressed: 0, reopened }`.
