# Wave 2, agent A: document access, complaints, helpful votes, partner replies

Backend: `src/modules/cx/complaints.{service,controller}.ts`, `src/modules/cx/reviews.{service,controller}.ts`, `src/modules/applications/applications.{service,controller}.ts`, `src/modules/partner-portal/partner-reviews.controller.ts`.
Frontend: `web/src/features/complaints/`, `web/src/features/account/pages/ApplicationDocuments.tsx`, `web/src/features/public/components/ReviewsQa.tsx`, `web/src/features/partner-portal/pages/Reviews.tsx`, `web/src/features/admin-crm/ReviewsModerationPage.tsx`.
Tests: `test/e2e/wa-gaps.e2e-spec.ts`, `web/e2e/wa-gaps.spec.ts`. No schema change (frozen at `prd_wave2`).

A resource that is not yours answers 404, never 403.

## 1. Customer document download and delete

| Route (CUSTOMER) | Notes |
|---|---|
| `GET /me/applications/:id/documents` | The customer's own slots with `canDownload`, `canDelete`, `deleteBlockedReason`. Storage keys are never returned. |
| `GET /me/applications/:id/documents/:docId/download-url` | Short-lived signed link (`SignedUrlService`, `FILE_URL_TTL_SECONDS`), same mechanism as staff. Only `UPLOADED`/`VERIFIED` files (409 while quarantined/rejected, 404 when no file). Audited `document.download_url_issued`. |
| `DELETE /me/applications/:id/documents/:docId` | Audited `document.deleted_by_customer`. |

Delete rule (`ApplicationsService.customerDocumentState`): allowed only when the application is `STARTED`, `DOCUMENTS_PENDING` or `SUBMITTED` AND the document is `UPLOADED`, `PENDING_SCAN`, `REJECTED` or `INFECTED`. Never when the document is `VERIFIED` (staff-verified), and never once the application is `UNDER_REVIEW` or decided/closed: from then on the files are part of the record. Deleting resets the slot to `REQUESTED` (checklist stays, re-upload works), clears filename/mime/size/hash/key and deletes the blob best-effort after the DB commit. Optimistic guard on the document status prevents racing with a staff review.

UI: "Your uploaded files" card on `/account/applications/:id` (download opens the signed link; delete uses a confirm dialog; blocked reasons shown as text).

## 2. Complaint tracker

Status flow (DB enum `ComplaintStatus`): `OPEN` (shown "Received") -> `ACKNOWLEDGED` -> `IN_PROGRESS` ("Under investigation") -> `RESOLVED` / `REJECTED` ("Answered, not upheld") -> `CLOSED`; `ESCALATED` is entered from any open state (customer after the due date, or staff) or from an outcome within the reopening window. Allowed staff transitions: OPEN -> ACKNOWLEDGED, IN_PROGRESS, REJECTED; ACKNOWLEDGED -> IN_PROGRESS, RESOLVED, REJECTED; IN_PROGRESS/ESCALATED -> RESOLVED, REJECTED, (ESCALATED -> IN_PROGRESS); RESOLVED/REJECTED -> CLOSED. Anything else is 409. RESOLVED/REJECTED require a resolution text of 10+ characters.

Settings (`settings.registry.ts`): `complaints.sla_hours` (default 168), `complaints.reopen_days` (default 14), `complaints.grievance_officer` (`{name,email,phone,address}`, default blank: nothing is shown as a named officer until compliance fills it in).

Categories: `MIS_SELLING CHARGES SERVICE DELAY DATA_PRIVACY HARASSMENT CLAIM OTHER` (severity derived: 3 for mis-selling, privacy, harassment; 2 for charges, claims; else 1). Link to `productSlug`, `lenderId` (partner public id) and, for signed-in customers, `applicationId` (ownership checked, 404). Partner/product derived from the application or product when not given; mismatches are 400.

Privacy: subject and body are `subject` (clear, short, PAN/Aadhaar-looking numbers redacted) and `body_encrypted`; anonymous contact is `contact_encrypted` + `contact_hash` (HMAC). Event notes are encrypted. Staff list never contains the phone; `POST /admin/complaints/:id/reveal-contact` returns it and is audited (`complaint.contact_revealed`). Rate limits: 5/min per IP public, 5/hour per customer, and at most 5 complaints per phone or customer per 24h.

| Route | Principal | Notes |
|---|---|---|
| `GET /complaints/meta` | public | categories, SLA hours, reopening days, grievance officer (null when blank). |
| `GET /complaints/transparency` | public | PII-free aggregates, see below. |
| `POST /complaints` | public | `{category, subject, body, phone, consent:true, productSlug?, lenderId?}`; versioned `COMPLAINT_CONTACT` consent artefact (auto-created text). Returns the reference `cmp_...` and due date. |
| `POST /complaints/track` | public | `{reference, phone}` both must match, otherwise 404. Only customer-visible events; internal notes never leave. 10/min per IP. |
| `GET/POST /me/complaints`, `GET /me/complaints/:id` | customer | Own only. Detail includes timeline, `canMessage/canReopen/canEscalate/canRate`, grievance officer once escalated or overdue. |
| `POST /me/complaints/:id/messages` | customer | Only while open (409 otherwise). |
| `POST /me/complaints/:id/reopen` | customer | Within `reopen_days` of the outcome. Resets the due date. |
| `POST /me/complaints/:id/escalate` | customer | When overdue, or within the reopening window after an outcome. Notifies via inbox, shows the grievance officer. |
| `POST /me/complaints/:id/rating` | customer | CSAT 1..5 once after RESOLVED/CLOSED. |
| `GET /admin/complaints`, `/summary`, `/:id` | `complaints:manage` | Filters status (default open), category, `assigned=me\|unassigned`, `breached`. Sorted by due date. Detail view is audited. |
| `POST /admin/complaints/:id/assign` `/status` `/notes` `/escalate` `/reveal-contact` | `complaints:manage` | All audited. Assignee must hold `complaints:manage`. Notes can be internal or customer-visible replies. |

`complaint_events` is append-only (DB trigger). Customer notifications (status change, staff reply) go through `OrchestratorService.notifyUser` as in-app inbox entries (`kind=COMPLAINT`, link to `/account/complaints/:id`); no SMS/e-mail template exists for complaints yet, so there is no external-channel delivery (anonymous complainants receive nothing and use the track page).

Jobs: `complaints.sla_scan` (every 15 min) flags open complaints past `sla_due_at` (`sla_breached`, internal `SLA_BREACHED` event, audit); resolving after the due date also sets the flag. `complaints.rollup` (hourly) rebuilds `complaint_stats_daily` for the trailing 400 days from `complaints`: one platform row (partner null) and one row per partner, per day and category, counts and sums only. Definitions: `opened` by open day; `resolved` = complaints with a final response (RESOLVED or not-upheld) by resolution day; `sla_breached` = of those, resolved after the due date; `% on time = (resolved - sla_breached)/resolved`; average resolution = minutes sum / resolved; reopened complaints drop out of `resolved`.

Transparency (`/complaints/transparency`): platform rows only, last 12 months: totals, by category, by month, plus live counts of currently open/overdue complaints. Nothing per customer or per complaint; the page contains no references, phones or free text.

## 3. Review helpful votes

`POST /me/reviews/:id/helpful` (idempotent) and `DELETE /me/reviews/:id/helpful`, customer only, 30/min. 404 unless the review is published; 403 on your own review. The row is locked (`SELECT ... FOR UPDATE`), the vote inserted/deleted and `reviews.helpful_count` set to the real vote count in one transaction (so concurrent votes cannot drift). `GET /me/reviews/helpful-votes?ids=a,b` returns which of the listed reviews you voted on (toggle state). Public lists accept `sort=helpful` and return `helpfulCount`. The product page shows counts to everyone and a toggle button (`aria-pressed`) to signed-in customers; the author's own button is refused by the server (toast), the public list cannot know the viewer.

## 4. Partner replies and answers

Partner portal (`PARTNER` principal, partner derived from the token only; VIEWER is read-only 403):

| Route | Notes |
|---|---|
| `GET /partner/reviews` | Published reviews of the partner (reply state PENDING/PUBLISHED). |
| `POST /partner/reviews/:id/reply` | `{body 10..1000}`. One reply per review (409), content filter (no links/phones/e-mail/profanity), 404 for other partners' reviews. Stored with `partner_replied_at = NULL`, which means "awaiting moderation": not public and not shown to the customer. |
| `GET /partner/questions`, `POST /partner/questions/:id/answers` | Published questions on the partner's products; one live answer per partner per question; stored as `product_answers` `answered_by_type=PARTNER`, `status=PENDING`. |

Moderation (`reviews:moderate`): `POST /admin/reviews/:id/reply/approve` sets `partner_replied_at` (publishes), `.../reply/reject` clears the reply so the partner can write another; existing `POST /admin/answers/:id/approve|reject` moderate partner answers. The admin list shows `replyStatus`. A staff reply on a review with a pending partner reply is refused (409). Public output labels replies "Reply from <lender display name>" (`reply.by`, answers `byName`). All steps audited (`review.partner_reply_submitted|approved|rejected`, `question.partner_answer_submitted`).

## Public route allow-list additions
`GET /complaints/meta`, `GET /complaints/transparency`, `POST /complaints`, `POST /complaints/track`.

## Known gaps
- No SMS/e-mail/WhatsApp template for complaints (in-app only); anonymous complainants are not notified.
- Anonymous complainants can track but not message or reopen (needs OTP login).
- A review author sees a Helpful button on their own review; the server refuses.
- No CAPTCHA on the public complaint form (rate limits only).
- Rejected partner replies keep no rejection reason except in the audit metadata.
