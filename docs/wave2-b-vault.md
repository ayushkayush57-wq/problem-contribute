# Wave 2 B: document vault, OCR, co-applicant, employer verification

PRD section 11 (document vault, OCR/validation, co-applicant, employer verification). Tables (frozen at `prd_wave2`, no schema change):
`customer_vault_documents`, `vault_document_shares`, `document_extractions`, `co_applicants`, `employer_verifications`.
Code: `src/modules/vault`, `src/modules/co-applicant`, `src/modules/employer-verification`, `src/integrations/ocr`; web
`web/src/features/vault`, `web/src/features/admin-vault`, `web/src/features/journey/{CoApplicantSection,EmployerSection}.tsx`.

All customer routes are `@UserTypes('CUSTOMER')`, `Cache-Control: no-store`, DTOs whitelisted and forbid unknown fields. Not-yours is always 404.
`:id` on `/me/applications/:id/...` is the application `publicId`; vault documents are addressed by `vdoc_...` public ids.

## Document vault (`/me/vault`)

| Method + path | Behaviour |
|---|---|
| `GET /me/vault/documents` | live (not deleted, not erased) documents with status, expiry state, live shares |
| `POST /me/vault/documents` (multipart `file` + `kind`, `label?`, `issuedAt?`, `expiresAt?`, `attestMasked?`) | validate, scan, store; 201 `{duplicate, document, warnings}` |
| `GET/PATCH/DELETE /me/vault/documents/:id` | read; edit label/dates; soft delete (revokes live shares) |
| `GET /me/vault/documents/:id/download-url` | audited signed URL (`/api/v1/files/:token`, 300 s). 404 for deleted/erased, 409 for quarantined/infected |
| `GET/POST /me/vault/consents` | versioned `DOCUMENT_EXTRACTION` consent (standing, withdrawable); `VAULT_DOCUMENT_SHARE` text is shown but consent is per share |
| `POST /me/vault/documents/:id/extract` | OCR (needs extraction consent). `GET .../extractions` lists the last 5 |
| `POST /me/vault/extractions/:eid/review` | `{action: CONFIRM | CORRECT | REJECT, fields?}` |
| `POST /me/vault/extractions/:eid/prefill` | opt-in prefill hook (below) |

Kinds: `PAN, AADHAAR_MASKED, SALARY_SLIP, BANK_STATEMENT, ITR, FORM16, ADDRESS_PROOF, PHOTO, POLICY, OTHER` (`POLICY` is for the policy locker).

* **File checks** (`vault.validators.ts`): 1 byte to 5 MB; type from magic bytes only (PDF, JPEG, PNG; the declared type and extension are ignored); `PHOTO` must be an image; at most 50 live documents per customer; label/filename sanitised.
* **Aadhaar**: we never store a full Aadhaar number. `AADHAAR_MASKED` requires `attestMasked=true`. Best-effort screening refuses (400) an Aadhaar-shaped 12-digit number (first digit 2-9, Verhoeff valid) in the label, filename and a PDF's text layer. Scanned images cannot be inspected, which is why the attestation and the UI warnings exist (also for `ADDRESS_PROOF`, `OTHER`, `PHOTO`). `warnings[]` carries the guidance back to the UI.
* **Malware scan**: existing `MalwareScannerPort` (`SCANNER_PORT`, simulator adapter detects the EICAR string). INFECTED => 400 and nothing stored (audited `vault.infected`); UNAVAILABLE => `PENDING_SCAN`, not downloadable or shareable, re-scanned by the hourly `vault.maintenance` job.
* **Storage**: the blob goes through the existing `STORAGE_PORT`; the object key (`storage_ref_encrypted`) and original filename (`filename_encrypted`) are AES-GCM encrypted columns and never returned to clients except the owner's own filename. Production should bind an encrypted object store to `STORAGE_PORT` (existing readiness warning).
* **Dedupe**: sha256 per customer among non-deleted documents. Re-uploading identical bytes returns 201 `duplicate:true` with the existing document (no second blob); a concurrent race resolves through the partial unique index. Soft delete frees the hash.
* **Expiry**: `expiresAt` optional; `expiry` is `NONE | VALID | EXPIRING_SOON (30 days) | EXPIRED`. Status is effective-expired immediately; the hourly job and list reads persist `EXPIRED`. Expired documents cannot be shared; moving the date out revives them.
* **Soft delete / erasure**: `deleted_at` + status `DELETED`; live shares are withdrawn (the application copies are removed). The blob is removed and `erased_at` set by the erasure / retention job (agent D); an erased document is invisible and not downloadable (tested by setting `erased_at`).

## Sharing into an application (`/me/applications/:id/vault-shares`)

`GET .../consent` (current versioned text), `GET` list, `POST {documentId, consent:true, consentVersion}`, `DELETE /:shareId`.

* Explicit consent **per share**: `consent` must be `true` (else 403 `CONSENT_REQUIRED`), `consentVersion` must be the current version (else 409 with `currentVersion`). Each share writes its own `consent_records` row (purpose `VAULT_DOCUMENT_SHARE`, `granted:true`), referenced by `vault_document_shares.consent_record_id`. Revoking writes a `granted:false` record for the same version, sets `revoked_at`, and is audited (`vault.shared`, `vault.share_revoked`).
* One live share per document + application (partial unique index; 409). Only ACTIVE, unexpired documents; only open applications.
* The application gets its **own copy** of the blob (`apps/<appId>/...`) in the matching `application_documents` slot (kind matched to `doc_type` ignoring case/punctuation; a slot is created if the product did not list it). A slot already holding an uploaded/verified/pending document => 409. The stored filename is `<kind>-from-vault.<ext>` (never the customer's filename). Revoking resets a required slot to `REQUESTED` (or deletes a slot the share created) and deletes the copy.
* **Staff**: the shared document is in the normal application documents list (`GET /admin/applications/:id` and the existing review/download routes, download needs `applications:documents` and is audited as `document.download_url_issued`). Additionally `GET /admin/applications/:id/vault-shares` (`vault:view_meta`, audited) lists share metadata (kind, mime, size, expiry, shared/revoked time, document slot id): no filenames, labels, keys or contents.

## OCR / extraction (`src/integrations/ocr`)

`OcrPort.extract({kind, mime, data, referenceId}) -> {provider, simulated, fields[{name,value,confidenceBps}], overallConfidenceBps}`. `sanitizeOcrFields` (applied to every adapter) keeps only the per-kind allow-listed field names with validated values and drops anything Aadhaar-shaped; Aadhaar comes back only as `aadhaarLast4`.

| `OCR_PROVIDER` | Adapter |
|---|---|
| `simulator` (default) | **dev/test only.** Deterministic from the file hash + kind; never reads content; `simulated:true`; employer names are prefixed `[SIMULATED]` |
| `http_generic` | production-shaped skeleton: `POST {OCR_BASE_URL}/v1/ocr/extract {kind, mime, contentBase64, referenceId}` -> `{fields:[{name,value,confidenceBps}], overallConfidenceBps?}`; needs `OCR_BASE_URL` (https) and `OCR_API_KEY` or `OCR_API_KEY_FILE`; reply validated with zod. **Not verified against a live vendor** |

`validateEnv` refuses `OCR_PROVIDER=simulator` in production and requires the https URL and key for `http_generic`. The adapter is listed on Admin > System status as kind `document-ocr` (with the production simulator warning). The UI shows a "Simulated extraction" badge on every simulated result.

Results are stored in `document_extractions` with `fields_encrypted` (AES-GCM JSON, per-field confidence and source `OCR|USER`) and overall `confidence_bps`. Views mask the PAN. **Never auto-trusted**: the customer must `CONFIRM` (as read), `CORRECT` (edited values, validated per field, source `USER`, confidence 10000) or `REJECT` (the stored fields are wiped). A reviewed extraction cannot be reviewed again (409).

**Prefill hook (opt-in, documented):** `POST /me/vault/extractions/:eid/prefill` works only for CONFIRMED/CORRECTED extractions and returns `{target:'ELIGIBILITY_PROFILE', applied:false, simulated, patch}` using the eligibility profile's field names (`SALARY_SLIP` -> `employerName`, `netMonthlyIncomeMinor`; `PAN` -> `name`; `ADDRESS_PROOF` -> `pincode`, `city`; `AADHAAR_MASKED` -> `pincode`). Nothing is stored or applied server side and it is audited (`vault.prefill_issued`, key names only). The web app keeps the patch in `sessionStorage` key `fincaploan.vault.prefill.v1` (`{patch, simulated, at}`) for the eligibility form to read when it opts in; wiring that read into the eligibility form is left to the eligibility owner.

## Co-applicant (`/me/applications/:id/co-applicants`)

`GET` (masked), `POST {relation, fullName, phone, email?, pan?, incomeBand?}`, `PATCH /:coId`, `DELETE /:coId`, `POST /:coId/reinvite`, `GET /income-hint`.

* Relations `SPOUSE|PARENT|CHILD|SIBLING|PARTNER|OTHER|GUARANTOR`; income bands `LT_25K|25K_50K|50K_1L|1L_2L|GT_2L` (the eligibility `IncomeBand` values). Max 3 active per application; cannot use the applicant's own number; (application, phone) unique, a removed/declined person can be invited again.
* Name, phone, email, PAN are encrypted; blind indexes `phone_hash`, `email_hash`, `pan_hash`, `phone_last4`. Views show `M**** S*****`, `******0001`, `ABCxxxx34F`.
* **Own consent**: `POST` returns a single-use invite URL `/co-applicant/respond#t=<token>` once (only the sha256 is stored, 7 day expiry). Delivery is `MANUAL` (the applicant sends the link; no SMS is sent yet). The co-applicant answers on the public page, which calls `POST /co-applicant-invites/lookup {token}` and `POST /co-applicant-invites/respond {token, granted, version}` (public routes, throttled, token in the body, generic 404 for any bad/used/expired token; listed in the route-security allow-list). Consent purpose `CO_APPLICANT_CONSENT` (subject type `CO_APPLICANT`); the status becomes `CONSENTED` or `DECLINED`. Removing a consented co-applicant records a withdrawal.
* **Eligibility hook** (nothing in `src/modules/eligibility` was changed): `CoApplicantService.incomeForApplication(applicationId): Promise<number | null>` (exported from `CoApplicantModule`) returns the sum of the **lower bound** of each consented co-applicant's band in paise (null if none or only `LT_25K`). `GET .../income-hint` exposes the same to the customer UI, which shows it so they can enter it as `coApplicantMonthlyIncomeMinor` in the eligibility profile. Only `CONSENTED / KYC_PENDING / KYC_DONE` count; the number is indicative.
* Co-applicant KYC (`KYC_PENDING/KYC_DONE`, `kyc_record_id`) reuses the E6 journey later; this delivery covers invite, consent, status and income.

## Employer verification

Customer: `GET/POST /me/applications/:id/employer-verification` (`{employerName, method, hrEmail?}`; methods `PAYSLIP|HR_EMAIL|BANK_CREDIT|EPFO|GST`; `HR_EMAIL` needs an email, stored encrypted + blind index; one open request at a time; none after VERIFIED). The customer sees status and, once decided, the team's message, never evidence or staff identity.

Staff (`employer:verify`, granted to support_agent, support_manager and super_admin; seeded by `seedSystemRoles`): `GET /admin/employer-verifications?status&page&pageSize` (default: open requests, oldest first, masked HR contact) and `POST /admin/employer-verifications/:id/decision {status, method?, evidenceRef?, note?}`. State machine `PENDING -> IN_PROGRESS|VERIFIED|FAILED|WAIVED`, `IN_PROGRESS -> VERIFIED|FAILED|WAIVED`, terminal otherwise (compare-and-set, 409 on a race). `VERIFIED` needs an opaque `evidenceRef` (`[A-Za-z0-9][A-Za-z0-9_:.-]{2,79}`; an id-shaped value must be one of this application's documents or KYC records); `FAILED`/`WAIVED` need a note (shown to the customer: no personal data). Audited as `employer.verification_requested|in_progress|verified|failed|waived`. Verification is manual (no HRMS/EPFO API integration yet; `simulated` is always false, `API` method unused).

## Web

* Customer: `/account/vault` (upload, kind-specific Aadhaar guidance, list, download, read values, edit, delete); `ExtractionDialog` (consent gate, Simulated extraction badge, per-field confidence, confirm/correct/discard, opt-in prepare-for-eligibility); `VaultShareSection` on `/account/applications/:id` (share dialog with versioned consent, withdraw); co-applicant and employer sections on `/account/applications/:id/journey`; public `/co-applicant/respond` (token in the URL fragment, never in a path or query).
* Admin: `/admin/vault` (metadata, filters, `vault:view_meta`) and `/admin/employer-verification` (queue + decision dialog, `employer:verify`); both in `ADMIN_NAV` under Customers & leads.

## Audit actions

`vault.uploaded|infected|updated|deleted|download_url_issued|extract_consent_granted|extract_consent_withdrawn|extracted|extraction_reviewed|prefill_issued|shared|share_revoked|admin_viewed|admin_shares_viewed`, `coapplicant.added|updated|removed|reinvited|consented|declined`, `employer.verification_*`. Metadata carries ids, kinds and statuses only, never filenames, values or identifiers.

## Honest limits / gaps

* No real OCR vendor mapper; `http_generic` is an unverified skeleton. No real malware scanner beyond the port + simulator (production needs a real adapter bound to `SCANNER_PORT`).
* Blob storage is the existing local-disk adapter (blob not envelope-encrypted by the app); production needs an encrypted object store.
* Aadhaar screening cannot read scanned images (attestation + warnings only).
* Co-applicant invites are not sent by SMS/WhatsApp automatically; co-applicant KYC is not yet linked to the journey steps; staff have no co-applicant view yet.
* Employer verification is manual (no HRMS / EPFO / HR-email OTP automation).
* The eligibility form does not yet read the prefill patch or the co-applicant income hint itself (hooks are exported/documented).
* Retention/erasure of vault blobs and `erased_at` is agent D's job; reminders for `DOC_EXPIRY` are agent C's (the `expires_at` column and `expiryState` are ready).
* New env: `OCR_PROVIDER`, `OCR_BASE_URL`, `OCR_API_KEY`, `OCR_API_KEY_FILE`. New permission: `employer:verify`. New job queue: `vault.maintenance` (hourly).
