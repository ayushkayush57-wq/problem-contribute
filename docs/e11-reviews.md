# E11: reviews, ratings, Q&A

PRD section 16. Backend: `src/modules/cx/reviews.{service,controller}.ts`, `content-filter.ts`. Frontend: `web/src/features/public/components/ReviewsQa.tsx`, `web/src/components/public/Stars.tsx`, `web/src/features/account/pages/Reviews.tsx`, `web/src/features/admin-crm/ReviewsModerationPage.tsx`.

## Principles

- A rating exists only if it is computed from approved reviews of customers who completed an application. No placeholder ratings, no seeded testimonials, no averages when the count is zero (`average: null`).
- `aggregateRatingEligible` (and therefore Product `aggregateRating` JSON-LD) is true only at **>= 5 approved reviews** (`MIN_REVIEWS_FOR_AGGREGATE`). The frontend emits JSON-LD only when the server says so.
- Nothing is public until a moderator approves it.

## Public (no login)

| Route | Response |
|---|---|
| `GET /products/:slug/reviews?page&pageSize&sort=recent|highest|lowest` | `{summary {count, average, distribution{1..5}, aggregateRatingEligible}, items[] {id, rating, title, body, verifiedPurchase, author, createdAt, reply}}`, `meta` |
| `GET /lenders/:lender/reviews` | Same plus `lender.name`. `:lender` is the partner public id or the slug of its display name (approved lenders only). Aggregates include reviews of that lender's products. |
| `GET /products/:slug/questions` | Approved questions with approved answers (`by`: "Provider" or "Fincaploan team"). |

`author` is the first name only (or "Verified customer"); customer ids are never exposed.

## Customer (OTP login)

| Route | Notes |
|---|---|
| `POST /me/reviews` | `{productSlug \| lenderId, rating 1..5, title?, body 20..2000}`. 5/hour and 5/day. |
| `GET /me/reviews` | Own reviews with status and rejection reason. |
| `GET /me/reviews/eligible` | Products from completed applications not yet reviewed. |
| `POST /products/:slug/questions` | `{body 10..500}`. 5/hour; max 5 pending. |

Eligibility: the customer must own an application for that product (or lender) in `DISBURSED`, `POLICY_ISSUED` or `COMPLETED`, otherwise 403. Such reviews are stored with `verified_purchase = true` and the application id. One live review per customer per product is enforced by the database partial unique index (409); a rejected review can be resubmitted. Lender-level reviews are limited to one per customer per lender in the service. Off-platform policies (`policy_ref`) are not accepted because no policy record exists to verify them.

Spam controls: link, email and phone-number detection, a small profanity list (English and common Hindi transliterations), repetition/gibberish check, per-customer rate limits, human moderation. The filter is deliberately basic.

## Moderation (`reviews:moderate`)

`GET /admin/reviews?status`, `POST /admin/reviews/:id/approve`, `/reject {reason 5..300}`, `/reply {body}` (approved reviews only; recorded as a partner reply by the moderating staff member); `GET /admin/questions?status`, `POST /admin/questions/:id/approve|reject`, `/answers {body}` (staff answers publish immediately on an approved question), `POST /admin/answers/:id/approve|reject` (for provider-submitted answers, which arrive with the partner portal).

Every decision is audited. The customer gets an in-app notification (published / not published with the reason).

## Not built

Helpful votes, community forum, complaint transparency page (counts and resolution times), partner-portal replies and provider-authored answers (the schema supports them; the portal owns the UI), reviewer-profile conflict-of-interest checks beyond "must have a completed application".

## Tests

`test/e2e/cx.e2e-spec.ts` (verified-only, uniqueness, filters, pending invisible, aggregate from rows, 5-review threshold, moderation permissions, Q&A flow), `web/src/features/public/components/ReviewsQa.test.tsx`, `web/e2e/e7-e11.spec.ts`.
