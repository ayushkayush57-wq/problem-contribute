# Frontend gaps and required backend changes

Everything below is something the UI needs and the backend does not provide (or provides inconsistently). The frontend implements the real contract only; where an endpoint is missing the feature is omitted or labelled unavailable. **No fake data is used in production code paths.**

## Fixed during this work (backend)

- Added `GET /api/v1/admin/me` (id, email, fullName, roles, permissions, mfaAt): the staff UI had no way to learn permissions.
- Fixed `GET /admin/attribution-report`: its query type was a TS intersection, so the ValidationPipe skipped it and `from`/`to` caused a 500.
- Added dev-only `scripts/seed-dev-catalog.ts` (`pnpm seed:dev-catalog`): labelled `[DEV SAMPLE]` categories, partners and products so screens can be exercised. Refuses to run in production.
- Regenerated `docs/api/openapi.json` and `AUTHORIZATION_MATRIX.md` (they were stale: `/admin/me`, `reset-mfa`, `retention/*` were missing). `pnpm openapi` needs the API env vars set (it exits silently otherwise).

- Added public `GET /api/v1/categories` (active categories with `key,name,vertical,sortOrder,attributes[{key,label,unit,comparable}],productCount` and `meta.insuranceEnabled`; same visibility rules as `/products`, cacheable). The SPA derives category lists, nav and footer from it and hides Insurance unless `insuranceEnabled`.
- Added public `GET /api/v1/content?type&q&page&pageSize` (published, indexable pages: slug,title,excerpt,type,publishedAt,author.name). Used by Home "Learn" and the new `/learn` page.
- Added `GET /api/v1/admin/campaigns/:id/links` (`campaigns:view`; filters `status`, `publisherId`, paging; per-link `clicks`/`validClicks`). CampaignDetail Links tab is now a table with revoke buttons.
- Added `GET /api/v1/admin/payout-profiles/:publisherId` (`payouts:verify_profile`, not `payouts:view`: only people who decide on a beneficiary may see its name; non-secret fields only, read is audit-logged as `payout_profile.read`). Shown on the Publisher "Payout profile" tab.

## Found and fixed during production-readiness verification
- **Missing email templates:** `auth.password_reset`, `auth.password_changed` and `auth.mfa_reset` were never defined in the notification defaults, so password-reset emails were silently never sent (`notify()` swallows a missing template). Added to `notifications.service.ts` DEFAULTS.
- **Vulnerable dependencies:** `pnpm audit --prod` reported two high advisories (multer < 2.5, body-parser < 2.4). Fixed with `multer ^2.5.0` and `pnpm-workspace.yaml` overrides for both; audit is now clean.
- **Enquiries not linked to customers:** web-form leads (and their applications) never appeared under the signed-in customer. Leads are now linked by phone hash on creation and earlier leads/applications are linked at OTP login (`leads.service.ts`, `customer-auth.service.ts`, test in `customers.e2e-spec.ts`). **Review:** linking at creation attaches an anonymous submission to an existing customer with the same phone; the customer sees an enquiry they did not make if someone else typed their number. Linking only at OTP login (proof of the phone) would be stricter; decide which you want.
- **Security audit fixes (SA-1..SA-4):** admin-path guard was case-sensitive; signed file URLs were logged; `//host` accepted as landing/canonical path (500 / open-redirect-adjacent). See `docs/security/SECURITY_REVIEW.md`.
- **Backend e2e did not exit** (open handle); `test:e2e` now passes `--forceExit`. Root cause of the open handle was not investigated.
- **Frontend:** admin pages had no route-level permission gate (now `Forbidden` in `AdminLayout`); reset-password link target did not exist; Vite dev proxy `/r` swallowed `/reset-password`; 320 px overflow on calculators, enquiry stepper, teams, workflow, product edit; fonts self-hosted; layout shift on product detail; queue labels on System page.

## Open decisions (not changed on purpose)
1. **MFA reset policy** (`users.controller.ts resetMfa`): refuses any target holding a permission the actor lacks, so `security_admin` cannot reset a `sales_agent`. The existing e2e test `recovery.e2e-spec.ts › MFA reset` expects that to be allowed and fails (the only failing backend test). Choose: relax the rule to admin-grade permissions only, or change the test. I did not weaken a security control on my own.
2. **Public cache lag:** `/content/*`, `/faqs`, `/redirects/resolve` send `max-age=60, s-maxage=300`; unpublishing or deleting can lag up to 60 s in browsers and 300 s on a CDN.
3. **Account enumeration oracles** accepted by the security audit: `/portal/register` 409 on known email; password-reset timing.
4. **No staff reset-password screen**: a staff reset link lands on the portal page.

## Still unverified (see docs/production-readiness-report.md)
Live SMS provider, live email provider, live partner/lender adapters (only simulators), payment provider payouts, real devices, 100k-concurrency, k6 journeys, CDN/TLS/nginx in front of the SPA (config written, container not built or run).

## Cross-cutting backend recommendations

- **Throttle on `/auth/refresh`:** it shares the 10/min/IP auth limit. The SPA now only refreshes when a session hint exists, but staff/customers behind one NAT can still hit it; consider a separate, higher limit for refresh.
- **Same-site deployment is mandatory** (refresh cookie `SameSite=Strict; Path=/api/v1/auth`). Serve SPA and API from one origin (see `docs/frontend-deployment.md`).
- **CORS exposes no response headers** (`x-request-id`, `Retry-After`); irrelevant when same-origin.
- **Inconsistent envelopes:** `/auth/*` token endpoints return raw JSON; approvals approve/reject/cancel return 201; settings changes needing approval return 202 `{applied:false, approvalId}`. The client handles each case.
- **500s that should be 404/409:** duplicate category key, unknown category/FAQ id.
- **Customer SMS OTP:** only the simulator exists; `POST /customer/auth/otp/request` returns 503 in production until a real SMS adapter is added.
- **Sitemap/canonical paths** use `/<slug>`; the SPA now routes any unowned path to the CMS (after the redirect table), so no backend change is needed.

## Public website

- RESOLVED: public categories and the insurance-enabled flag now come from `GET /categories` (`meta.insuranceEnabled`). Icons/blurbs in features/public/categories.ts are presentation-only, keyed by category key.
- Sitemap and CMS `seo.canonical`/`breadcrumbs[].path` emit `/<slug>` but the SPA renders CMS pages at `/content/<slug>`; SPA rewrites canonical/breadcrumbs to `/content/...`. Backend should emit `/content/<slug>` (or the lead should add root-level CMS routing).
- RESOLVED: content listing via `GET /content?type=ARTICLE` (title search `q`); `/learn` page added. Still no full-text/body search.
- No search endpoint beyond `GET /products?q=` (name substring only); no content/provider search.
- No batch product fetch: compare tray stores name/category only; saved products page must call per-slug.
- Dedicated About/Privacy/Terms/Contact content depends on CMS pages with slugs `about`, `privacy-policy`, `terms`, `contact`; until created, an honest 'content coming soon' state is shown. No contact details exist in any API.
- No provider logos/images, ratings or "featured" flag; featured = first 6 in editorial order.
- Cross-agent contracts assumed: `/login?next=<path>` (journeys), `/enquire/:slug` (journeys), `/calculators/{emi,affordability,balance-transfer,term-cover}` with `/calculators/emi?amount=<rupees>&rate=<percent>&tenure=<months>` prefill, `/portal/login`, `/account`.

## Calculators, lead journey, customer login

- Insurance premium calculator: `POST /calculators/premium` is a permanent 501 by design. No UI is built; the hub and term-cover result explain that premiums need an insurer quote.
- Web-form leads are not linked to a logged-in customer (POST /leads ignores Bearer) and there is no lead lookup by `reference`. Confirmation page shows the reference only. Backend change: link leads to `customerId` when a customer token is present, and/or add a public status lookup.
- `/enquire?category=key` can now take the category name from `GET /categories` (journeys agent has not been switched over yet).
- Customer OTP login returns 503 in production until an SMS adapter exists; UI reports this honestly. CORS does not expose `Retry-After`, so cooldown countdowns are fixed at the documented 30s.
- `/loans` (CTA target) is owned by the public-site agent.

## Customer account

- Saved comparisons: no endpoint exists. Not built, not faked.
- Saved products: `/me/saved-products` returns only `{slug,name}`; cards need one `GET /products/:slug` per item (no batch endpoint).
- Applications: RESOLVED in PRD E7 (`docs/e7-dashboard.md`): product/lender, timeline, `updatedAt`, `GET /me/applications/:id` and document rejection reasons now exist. Still missing: customer document download/delete.
- Enquiries: leads from the public form are not linked to the customer, so `/me/leads` may be empty for them.
- Profile: fields can be changed but not cleared (PATCH validates 2-100 / 2-80); phone and email-verification flows do not exist.
- Privacy: no request detail or resolution text (`GET /me/privacy-requests/:id`). No endpoint lists consent purposes, so MARKETING_COMMS and PARTNER_SHARING are hard-coded; other recorded purposes are shown read-only.
- Support tickets: `/me/tickets` contract taken from docs/_parts/D-crm-ops-system.md section 8; the ticket list has no pagination and `RESOLVED` status is not distinguished from closed for replies (only CLOSED blocks replies, per API 409).
- Notification preferences: superseded by `/account/channel-preferences` and the inbox (PRD E8, `docs/e8-comms.md`); the old `/account/notification-preferences` API still exists and is kept in sync for SMS/email.

## Affiliate & influencer portal

- No list endpoint for content submissions (`GET /portal/participations/:id/content`). The Content page keeps submissions made in this browser session in the query cache only; review status/notes and approval are never refreshed. Backend: add a list endpoint returning status, reviewNotes, publishedUrl.
- No KYC/document upload or per-verification rejection reason; `/portal/me` hides `statusReason`, email, legalName, socialProfiles. The Verification page says upload is unsupported. Backend: expose statusReason and a document-upload flow.
- Minimum payout threshold is not exposed (`payouts.min_threshold_minor`). The UI cannot pre-validate; the server rejects with 409. Backend: add `minPayoutMinor` to `GET /portal/balance`.
- Payout `decisionNote` (rejection/failure reason) is not returned by `GET /portal/payouts`.
- `GET /portal/campaigns` returns product IDs only (no names), so the link generator shows "Product N (id)". Backend: return `{id,name,slug}`.
- Campaign list is unpaginated and not limited to invited campaigns; only ACTIVE/SCHEDULED. Campaign filters on reports/commissions therefore cannot name completed campaigns (falls back to a short id).
- Links list has no click stats; reports have no per-day or per-link breakdown, so the dashboard shows totals and funnel only.
- Marketing consent (`MARKETING_COMMS`) can only be changed through customer `/me/consents`; portal users have no endpoint, so the notification page can only explain this.
- Link and QR creation response `url` depends on `PUBLIC_BASE_URL`; `/r/*` must be proxied to the backend at that origin.
- No email-verification step after registration (backend by design); success page states this.
- No endpoint to change payout profile without a password (intended) nor to read the full masked account.

## Admin: catalog, imports, CMS

Format: what / why / backend change needed.

- Product publish dry-run: no endpoint; UI replicates `assertPublishable` client-side (advisory). Max data age uses the 90-day default because the settings endpoint is outside this scope; insurance distribution switch cannot be checked. Needs: `GET /admin/products/:id/readiness`.
- Product revisions: list only, no snapshot/diff/restore. Needs snapshot read endpoint.
- Product list lacks loan/insurance summary and partner id. Cannot change category/partner after create (API rule). Clearing `partnerApplyUrl` is not possible from the UI (DTO rejects empty string, no null support).
- Categories: PUT ignores key/vertical/parentId; dup key (POST) and unknown id (PUT) return 500, UI shows a friendly guess. No GET by id, no delete. attributeSchema is not enforced server-side. Needs 409/404 mapping.
- Partners: no contract list/update/delete (shown from GET /:id); no audit endpoint; integration view hides whether secretRef/webhookSecret is set; kinds/adapters not discoverable (free text); offers cannot be listed outside GET /:id and the offer form needs a raw product id (no product lookup by partner); no Rejected->Draft route.
- Imports: only PARTNERS and PRODUCTS, CSV only (XLSX unsupported; UI tells users to export CSV UTF-8, client-side XLSX conversion is out of scope). Template filename is always template.csv server-side, so the client names files per kind. No column-metadata endpoint (hardcoded in import-schemas.ts), no cancel, VALIDATING has no incremental progress. Uploader cannot commit their own import (second user needed).
- Exports: kinds LEADS/COMMISSIONS/PAYOUTS/CONVERSIONS only. download-url returns `{url, expiresInSeconds}` (absolute URL on PUBLIC_BASE_URL, token is the auth). No cancel/delete. List shows requester as truncated UUID.
- CMS: no preview endpoint (UI shows raw markdown, no renderer dependency); no revision snapshots; `type` and `ogImageMediaId` not editable after create; no author edit/delete; no FAQ delete or category list; FAQ create ignores `published`; redirects cannot be reactivated/edited; media has no list/delete/metadata endpoint (UI shows this session's uploads only); consent versions have no admin list/GET (purposes undiscoverable, no history).
- Cross-cutting: user ids appear as truncated UUIDs (no user lookup); no optimistic concurrency; admin route-level permission guards rely on nav gating plus per-action `Can` and server enforcement.

## Admin: CRM and operations

- Staff names: leads/tickets/teams/events/notes carry bare UUIDs; UI shows short id + copy. Need `GET /admin/staff-options` (id, name, roles) usable without `users:view`, or embedded names (G3). Pickers fall back to a pasted UUID for roles without `users:view`.
- Lead transitions: `GET /admin/lead-workflow/:vertical` needs `leads:configure`; agents without it get the documented default table (may drift from live DB table). Need a read endpoint for `leads:work`.
- Customers: no search, detail, email or linked leads/applications; `status` ignored (G2).
- Applications: list has only ids (no product/partner/customer names), search only by exact reference; no cancel info-request (G6).
- Tickets: no search, requester name, priority change (G8). Follow-ups: only "mine", no team view (G5).
- Teams: no rename/deactivate/delete team, no remove member, no delete rule (G7). Roles cannot be removed from users; users cannot be re-enabled/edited (G4).
- Audit: no date range/text search, no actor names (G9). Verify is a full scan.
- Webhook events: no detail/replay, cannot filter unprocessed (G11). Notification templates: no preview/test send (G14).
- Feature flags: none defined; nothing reads them (G10).
- Bulk lead status cannot carry evidence, so partner-reported statuses are not offered in bulk.
- Lead detail links to /admin/publishers/:id, /admin/campaigns/:id and /admin/applications?q=<reference>; assumes admin-growth/this area expose those routes.
- Settings pending-approval links go to /admin/approvals/:id (owned by admin-growth).

## Admin: growth and finance

- RESOLVED: tracking-link list (`GET /admin/campaigns/:id/links`) and payout-profile read (`GET /admin/payout-profiles/:publisherId`). Not done: a per-publisher links route (use `?publisherId=` on the campaign route); publisher-wide links across campaigns.
- Payouts: no `GET /admin/payouts/:id`, no publisher name / profile snapshot in rows, no failure reason / UTR, no batch list. Names are joined client-side from the first 100 publishers (short id fallback beyond that).
- Campaigns: no list search by name/code or date; products on a campaign returned as ids only (names unavailable for saved selection); landing pages/creatives cannot be edited, removed or approved after creation; send-back reason is not stored; no category picker used (categoryId omitted from create form).
- Conversions list: no date, lead, source filters. Commissions list: no date/amount filters.
- Commission rules: no edit/deactivate, no pending-proposal view (use Approvals), ending a rule bypasses maker-checker.
- Approvals: ids only for requester/decider (no user names); no type/requester filter.
- Publisher: no profile edit, legalName/phone/reviewer not exposed, no move back to VERIFICATION_PENDING; ledger fixed to last 200 entries.
- Participant `terms` is untyped JSON; only `fixedPerConversionMinor` is honoured and the UI only edits that key.
- Attribution report response shape is undocumented, so the UI shows raw JSON.
- Typecheck note (not this area): src/features/account/notifications.test.ts and admin-catalog/PartnerDetail.tsx currently have TS errors.

## Spreadsheets

The backend import accepts **CSV only** (UTF-8, <= 5 MB, <= 5000 rows) for three kinds: `PARTNERS`, `PRODUCTS` and `INSURANCE_PRODUCTS` (30 insurance columns, optional `attr_<key>` attribute columns, https-only apply URL, formula-injection rejection, in-file and DB duplicate detection). XLSX is **not** supported: the npm `xlsx` package has unpatched advisories and `exceljs` (4.4.0) fails `pnpm audit --prod --audit-level moderate` (vulnerable transitive `uuid`, GHSA-w5hq-g745-h8pq), so neither was added; the UI and API tell users to export as CSV (UTF-8) from Excel/LibreOffice and the API refuses zip/XLSX uploads with that hint. `errors.csv` now appends the original cells after `row,status,errors`; `GET /admin/imports` is paginated/filterable and resolves uploader/committer email and name, `storageKey` is no longer returned, and `GET /admin/imports/:id/history` serves the audit trail. Still missing: FAQ/SEO/mapping imports, a column-metadata endpoint (the guide is hardcoded in `import-schemas.ts`), no cancel, no incremental validation progress.
