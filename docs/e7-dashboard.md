# E7: customer dashboard, application tracker, callbacks, referrals

PRD section 12. Backend: `src/modules/cx/` (tracker, callbacks, referrals). Frontend: `web/src/features/account/`, `web/src/components/public/RequestCallback.tsx`, `web/src/features/admin-crm/CallbacksPage.tsx`.

All `/me/*` routes are `CUSTOMER`-only. A resource that is not yours answers 404, never 403.

## Application tracker

| Route | Notes |
|---|---|
| `GET /me/applications` | List, newest first (max 100). Adds `product {slug,name,category,vertical}`, `lender {name}`, `updatedAt`, `statusSummary {title, explanation, nextStep}`, `pendingActions`. Keeps the old fields (`documents`, `openRequests`, `rejectionReason`). |
| `GET /me/applications/:id` | Detail by public id. Adds `lender.customerCare {phone,email,url}` (from the lender profile, null when unpublished), `sla {expectedTatHours, text}`, `documentChecklist[]`, `openRequests[] {id,message,createdAt}`, `timeline[]`. |
| `GET /me/tasks` | Open work items: `UPLOAD_DOCUMENT`, `ANSWER_INFO_REQUEST` (open applications) and `REVIEW_EXPERIENCE` (completed applications with no live review). Only real rows; nothing is invented. |

Customer-safe wording

- `statusSummary` and timeline titles come from a fixed map (`STATUS_COPY` in `tracker.service.ts`); staff `evidence` strings and actor ids never leave the server.
- The timeline merges `lead_events` (only `STATUS_CHANGE`, mapped through `customerStatus()` and collapsed when the customer-visible label does not change) and `application_events` and info requests. Entries are sorted by time.
- Document `rejectionReason`: the reviewer note, with e-mail addresses and digit runs of 6+ replaced by `[removed]`, max 300 chars; a generic sentence when no note exists. `INFECTED` shows a fixed "failed our security check" message (the scanner signature is never shown).
- SLA text uses the product's `expectedTatHours` only when the provider supplied it, worded as an expectation; otherwise it says no turnaround is published.

Fixes the gaps listed in `docs/frontend-gaps-and-backend-changes.md` (Customer account): product/provider info, per-application timeline, `updatedAt`, `GET /me/applications/:id`, document rejection reason.

Still open: customer document download/delete.

## Frontend

- `/account` overview: "Your to-do list" strip from `GET /me/tasks`.
- `/account/applications`: product, lender, one-line next step and a link per card.
- `/account/applications/:id`: status explanation, what happens next, SLA text, info requests, document checklist with upload and rejection reason, dated timeline, provider contact, cancel, review link.
- Not built because the data does not exist: EMI/renewal reminders, loan wallet, policy wallet (no table feeds them yet). These are intentionally absent rather than faked.

## Callbacks (`CallbackRequest`)

| Route | Principal | Notes |
|---|---|---|
| `POST /callbacks` | public | 5/min per IP (`THROTTLE_CX_PER_MINUTE` overrides in tests). |
| `POST /me/callbacks` | customer | Same body; `phone` optional (defaults to the account number); links `customerId`. |
| `GET /me/callbacks`, `DELETE /me/callbacks/:id` | customer | Own only; cancel allowed while open (409 once closed). |
| `GET /admin/callbacks` | `callbacks:work` | Filters `status` (`OPEN` default), `assigned=me|unassigned|any`; paginated; sorted by deadline. Phone masked. |
| `GET /admin/callbacks/:id` | `callbacks:work` | Includes `history` from the audit chain. |
| `POST /admin/callbacks/:id/reveal-phone` | `callbacks:work` | Returns the number; audited (`callback.phone_revealed`). |
| `POST /admin/callbacks/:id/assign` | `callbacks:work` | Body `{userId?}`; default self; assignee must hold `callbacks:work`. |
| `POST /admin/callbacks/:id/attempts` | `callbacks:work` | `{outcome, note?}`; increments `attempts`, status `ATTEMPTED`; logged to the audit chain (`callback.attempt`). |
| `POST /admin/callbacks/:id/disposition` | `callbacks:work` | `DONE`, `CANCELLED` or `RESCHEDULE` (+ new window → `SCHEDULED`). |

Request body: `phone`, `language` (en, hi, ta, te, kn, ml, mr, gu, bn, pa, or), `topic` (`LOAN_ENQUIRY`, `INSURANCE_ENQUIRY`, `APPLICATION_HELP`, `ELIGIBILITY_HELP`, `OTHER`), optional `productSlug`, `note`, optional window, and `consent: true` (required).

Rules

- Phone: AES-GCM encrypted + HMAC blind index + last 4. Never logged.
- Consent: a versioned `CALLBACK_CONTACT` consent text is created on first use if compliance has not published one (editable under Consent texts); the `ConsentRecord` id is stored on the request (`consent_record_id`). Subject is the phone's blind index.
- Window: both ends or neither (ASAP). Same IST day, 15 minutes to 4 hours long, not in the past, at most `maxDaysAhead` days out, inside `callbacks.allowed_hours` (default 09:00-20:00 IST).
- Abuse: max 3 requests per number per 24h (429); an open request for the same number and topic is returned instead of duplicated.
- NDNC: a callback the customer asks for is a service call, not promotional, so it is not blocked by DND registration. The response and UI say so, and the consent text states it is not used for marketing. (Counsel should confirm this reading.)
- SLA: due = window end, else creation + `callbacks.sla_minutes` (default 120). States `ON_TRACK`, `DUE_SOON` (<30 min), `BREACHED`, `CLOSED`.
- Job `callbacks.expire_stale` (every 15 min): open requests whose window ended more than 24h ago, or ASAP requests older than 72h, become `CANCELLED` with a system note and an audit entry.
- No `EXPIRED` enum value exists in the frozen schema and there is no attempts table, so attempts live in the audit log and `attempts` counter.

`<RequestCallback />` (default export, self-contained, in `web/src/components/public/RequestCallback.tsx`) props: `productSlug?`, `topic?`, `label?`, `className?`, `variant?`. It is on the product page and the enquiry page. Eligibility and quote pages (other agents) can import it the same way.

## Referrals

- `GET /me/referral`: code (`FIN` + 6 characters), share URL, counts, `alreadyReferred`, and a reward ledger with `amount: null`.
- `POST /me/referral/apply {code}`: once per customer, not your own code, within 14 days of account creation.
- `POST /customer/auth/otp/verify` accepts an optional `referralCode`; it is applied only when the verification creates the account and a bad code never blocks login.
- Storage: one master row per customer carries the shareable code; each referred customer gets a row coded `<master>~<their public id>` because the schema allows one `referred_customer_id` per row.
- **No reward is ever paid or computed.** `reward_minor` stays null, nothing calls the payout path, and the UI states that rewards are not paid. Offering rewards needs a finance and legal decision first (amount, tax treatment, eligibility, abuse limits). `QUALIFIED`/`REWARDED` are reachable only by a future staff workflow.

## Tests

`test/e2e/cx.e2e-spec.ts` (tracker, callbacks, referrals sections), `web/e2e/e7-e11.spec.ts`, `web/src/lib/callbackSlots.test.ts`.
