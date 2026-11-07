# Frontend API inventory

Base path `/api/v1` (URI versioning). Request/response contracts were extracted from DTOs and services into `docs/_parts/A..D-*.md` (authoritative, per route). This inventory groups all 270 routes by surface.

## account (2)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/account/notification-preferences` | CUSTOMER, AFFILIATE, INFLUENCER |
| PUT | `/api/v1/account/notification-preferences` | CUSTOMER, AFFILIATE, INFLUENCER |

## admin (194)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/admin/applications` | Staff: `applications:view` |
| GET | `/api/v1/admin/applications/:id` | Staff: `applications:view` |
| GET | `/api/v1/admin/applications/:id/documents/:docId/download-url` | Staff: `applications:documents` |
| POST | `/api/v1/admin/applications/:id/documents/:docId/review` | Staff: `applications:manage` |
| POST | `/api/v1/admin/applications/:id/info-requests` | Staff: `applications:manage` |
| POST | `/api/v1/admin/applications/:id/status` | Staff: `applications:manage` |
| GET | `/api/v1/admin/approvals` | Staff: `approvals:view` |
| GET | `/api/v1/admin/approvals/:id` | Staff: `approvals:view` |
| POST | `/api/v1/admin/approvals/:id/approve` | Staff: `approvals:decide` (+step-up) |
| POST | `/api/v1/admin/approvals/:id/cancel` | Staff: `approvals:view` |
| POST | `/api/v1/admin/approvals/:id/reject` | Staff: `approvals:decide` (+step-up) |
| GET | `/api/v1/admin/attribution-report` | Staff: `conversions:view` |
| GET | `/api/v1/admin/attribution/:leadId` | Staff: `conversions:view` |
| GET | `/api/v1/admin/audit-logs` | Staff: `audit:view` |
| GET | `/api/v1/admin/audit-logs/verify` | Staff: `audit:verify` |
| GET | `/api/v1/admin/authors` | Staff: `cms:view` |
| POST | `/api/v1/admin/authors` | Staff: `cms:edit` |
| GET | `/api/v1/admin/campaigns` | Staff: `campaigns:view` |
| POST | `/api/v1/admin/campaigns` | Staff: `campaigns:create` |
| GET | `/api/v1/admin/campaigns/:id` | Staff: `campaigns:view` |
| PATCH | `/api/v1/admin/campaigns/:id` | Staff: `campaigns:create` |
| POST | `/api/v1/admin/campaigns/:id/approve` | Staff: `campaigns:approve` (+step-up) |
| POST | `/api/v1/admin/campaigns/:id/archive` | Staff: `campaigns:edit` |
| POST | `/api/v1/admin/campaigns/:id/cancel` | Staff: `campaigns:edit` (+step-up) |
| POST | `/api/v1/admin/campaigns/:id/creatives` | Staff: `campaigns:create` |
| POST | `/api/v1/admin/campaigns/:id/landing-pages` | Staff: `campaigns:create` |
| GET | `/api/v1/admin/campaigns/:id/links` | Staff: `campaigns:view` |
| GET | `/api/v1/admin/campaigns/:id/participants` | Staff: `campaigns:view` |
| POST | `/api/v1/admin/campaigns/:id/participants` | Staff: `campaigns:participants` |
| POST | `/api/v1/admin/campaigns/:id/pause` | Staff: `campaigns:edit` |
| PUT | `/api/v1/admin/campaigns/:id/products` | Staff: `campaigns:create` |
| POST | `/api/v1/admin/campaigns/:id/resume` | Staff: `campaigns:edit` |
| POST | `/api/v1/admin/campaigns/:id/send-back` | Staff: `campaigns:approve` |
| POST | `/api/v1/admin/campaigns/:id/submit` | Staff: `campaigns:create` |
| POST | `/api/v1/admin/campaigns/content/:submissionId/review` | Staff: `content:review` |
| DELETE | `/api/v1/admin/campaigns/links/:linkId` | Staff: `campaigns:participants` |
| POST | `/api/v1/admin/campaigns/participants/:participantId/decision` | Staff: `campaigns:participants` |
| POST | `/api/v1/admin/commission-adjustments` | Staff: `commissions:adjust` (+step-up) |
| GET | `/api/v1/admin/commission-rules` | Staff: `commissions:view` |
| POST | `/api/v1/admin/commission-rules` | Staff: `commissions:manage_rules` (+step-up) |
| POST | `/api/v1/admin/commission-rules/:id/end` | Staff: `commissions:manage_rules` (+step-up) |
| GET | `/api/v1/admin/commissions` | Staff: `commissions:view` |
| GET | `/api/v1/admin/commissions/:id` | Staff: `commissions:view` |
| POST | `/api/v1/admin/commissions/:id/recalculate` | Staff: `commissions:validate` |
| POST | `/api/v1/admin/commissions/:id/reject` | Staff: `commissions:validate` |
| POST | `/api/v1/admin/commissions/:id/validate` | Staff: `commissions:validate` |
| POST | `/api/v1/admin/consent-versions` | Staff: `consent:manage` (+step-up) |
| GET | `/api/v1/admin/content` | Staff: `cms:view` |
| POST | `/api/v1/admin/content` | Staff: `cms:edit` |
| GET | `/api/v1/admin/content/:id` | Staff: `cms:view` |
| PATCH | `/api/v1/admin/content/:id` | Staff: `cms:edit` |
| POST | `/api/v1/admin/content/:id/archive` | Staff: `cms:publish` |
| POST | `/api/v1/admin/content/:id/publish` | Staff: `cms:publish` (+step-up) |
| POST | `/api/v1/admin/content/:id/review` | Staff: `cms:review` |
| GET | `/api/v1/admin/content/:id/revisions` | Staff: `cms:view` |
| POST | `/api/v1/admin/content/:id/submit` | Staff: `cms:edit` |
| POST | `/api/v1/admin/content/:id/unpublish` | Staff: `cms:publish` |
| GET | `/api/v1/admin/conversions` | Staff: `conversions:view` |
| POST | `/api/v1/admin/conversions/:id/reverse` | Staff: `conversions:reverse` (+step-up) |
| GET | `/api/v1/admin/customers` | Staff: `customers:view` |
| GET | `/api/v1/admin/dashboard/summary` | Staff: `dashboard:view` |
| GET | `/api/v1/admin/exports` | Staff: `data:export` |
| POST | `/api/v1/admin/exports` | Staff: `data:export` |
| GET | `/api/v1/admin/exports/:id/download-url` | Staff: `data:export` |
| GET | `/api/v1/admin/faqs` | Staff: `cms:view` |
| POST | `/api/v1/admin/faqs` | Staff: `cms:edit` |
| PUT | `/api/v1/admin/faqs/:id` | Staff: `cms:edit` |
| POST | `/api/v1/admin/faqs/:id/publish` | Staff: `cms:publish` |
| GET | `/api/v1/admin/feature-flags` | Staff: `flags:view` |
| PUT | `/api/v1/admin/feature-flags/:key` | Staff: `flags:manage` (+step-up) |
| GET | `/api/v1/admin/finance/liability` | Staff: `finance:reports` |
| GET | `/api/v1/admin/finance/reconciliation` | Staff: `finance:reports` |
| POST | `/api/v1/admin/followups/:id/complete` | Staff: `leads:work` |
| GET | `/api/v1/admin/followups/mine` | Staff: `leads:work` |
| GET | `/api/v1/admin/imports` | Staff: `imports:manage` |
| POST | `/api/v1/admin/imports` | Staff: `imports:manage` |
| GET | `/api/v1/admin/imports/:id` | Staff: `imports:manage` |
| POST | `/api/v1/admin/imports/:id/commit` | Staff: `imports:commit` (+step-up) |
| GET | `/api/v1/admin/imports/:id/errors.csv` | Staff: `imports:manage` |
| GET | `/api/v1/admin/imports/:id/history` | Staff: `imports:manage` |
| POST | `/api/v1/admin/imports/:id/retry-failed` | Staff: `imports:commit` |
| POST | `/api/v1/admin/imports/:id/rollback` | Staff: `imports:commit` (+step-up) |
| GET | `/api/v1/admin/imports/:id/rows` | Staff: `imports:manage` |
| GET | `/api/v1/admin/imports/templates/:kind` | Staff: `imports:manage` |
| DELETE | `/api/v1/admin/insurer-stats/:id` | Staff: `partners:edit` |
| GET | `/api/v1/admin/integrations/health` | Staff: `integrations:view` |
| GET | `/api/v1/admin/lead-workflow/:vertical` | Staff: `leads:configure` |
| PUT | `/api/v1/admin/lead-workflow/:vertical` | Staff: `leads:configure` (+step-up) |
| GET | `/api/v1/admin/leads` | Any signed-in |
| GET | `/api/v1/admin/leads/:id` | Any signed-in |
| POST | `/api/v1/admin/leads/:id/assign` | Staff: `leads:assign` |
| POST | `/api/v1/admin/leads/:id/contacts` | Staff: `leads:work` |
| POST | `/api/v1/admin/leads/:id/followups` | Staff: `leads:work` |
| POST | `/api/v1/admin/leads/:id/notes` | Staff: `leads:work` |
| GET | `/api/v1/admin/leads/:id/partner-options` | Staff: `leads:work` |
| POST | `/api/v1/admin/leads/:id/reveal-contact` | Staff: `leads:reveal_contact` |
| POST | `/api/v1/admin/leads/:id/status` | Staff: `leads:work` |
| POST | `/api/v1/admin/leads/:id/submit-to-partner` | Staff: `leads:work` (+step-up) |
| POST | `/api/v1/admin/leads/bulk` | Staff: `leads:work` |
| GET | `/api/v1/admin/me` | Any signed-in |
| POST | `/api/v1/admin/media` | Staff: `media:manage` |
| GET | `/api/v1/admin/notification-logs` | Staff: `notifications:view` |
| GET | `/api/v1/admin/notification-templates` | Staff: `notifications:view` |
| PUT | `/api/v1/admin/notification-templates/:key/:channel` | Staff: `notifications:manage` |
| GET | `/api/v1/admin/partners` | Staff: `partners:view` |
| POST | `/api/v1/admin/partners` | Staff: `partners:create` |
| GET | `/api/v1/admin/partners/:id` | Staff: `partners:view` |
| PATCH | `/api/v1/admin/partners/:id` | Staff: `partners:edit` |
| POST | `/api/v1/admin/partners/:id/approve` | Staff: `partners:approve` (+step-up) |
| POST | `/api/v1/admin/partners/:id/archive` | Staff: `partners:suspend` (+step-up) |
| POST | `/api/v1/admin/partners/:id/contracts` | Staff: `partners:edit` |
| PUT | `/api/v1/admin/partners/:id/integrations/:kind` | Staff: `credentials:manage` (+step-up) |
| DELETE | `/api/v1/admin/partners/:id/integrations/:kind/activate` | Staff: `integrations:activate` |
| POST | `/api/v1/admin/partners/:id/integrations/:kind/activate` | Staff: `integrations:activate` (+step-up) |
| PUT | `/api/v1/admin/partners/:id/products/:productId` | Staff: `partners:edit` |
| POST | `/api/v1/admin/partners/:id/reinstate` | Staff: `partners:approve` (+step-up) |
| POST | `/api/v1/admin/partners/:id/reject` | Staff: `partners:approve` (+step-up) |
| POST | `/api/v1/admin/partners/:id/submit-review` | Staff: `partners:edit` |
| POST | `/api/v1/admin/partners/:id/suspend` | Staff: `partners:suspend` (+step-up) |
| GET | `/api/v1/admin/partners/:partnerId/insurer-stats` | Staff: `products:view` |
| PUT | `/api/v1/admin/partners/:partnerId/insurer-stats` | Staff: `partners:edit` |
| POST | `/api/v1/admin/payout-batches` | Staff: `payouts:execute` (+step-up) |
| GET | `/api/v1/admin/payout-profiles/:publisherId` | Staff: `payouts:verify_profile` |
| POST | `/api/v1/admin/payout-profiles/:publisherId/verify` | Staff: `payouts:verify_profile` (+step-up) |
| GET | `/api/v1/admin/payouts` | Staff: `payouts:view` |
| POST | `/api/v1/admin/payouts/:id/approve` | Staff: `payouts:approve` (+step-up) |
| POST | `/api/v1/admin/payouts/:id/reject` | Staff: `payouts:review` (+step-up) |
| POST | `/api/v1/admin/payouts/:id/retry-dispatch` | Staff: `payouts:execute` (+step-up) |
| POST | `/api/v1/admin/payouts/:id/review` | Staff: `payouts:review` |
| GET | `/api/v1/admin/permissions` | Staff: `roles:view` |
| GET | `/api/v1/admin/privacy-requests` | Staff: `privacy:view` |
| POST | `/api/v1/admin/privacy-requests/:id/complete` | Staff: `privacy:handle` (+step-up) |
| GET | `/api/v1/admin/privacy-requests/:id/export` | Staff: `privacy:handle`, `sensitive:view` (+step-up) |
| POST | `/api/v1/admin/privacy-requests/:id/reject` | Staff: `privacy:handle` |
| POST | `/api/v1/admin/privacy-requests/:id/start` | Staff: `privacy:handle` |
| GET | `/api/v1/admin/product-categories` | Staff: `products:view` |
| POST | `/api/v1/admin/product-categories` | Staff: `categories:manage` |
| PUT | `/api/v1/admin/product-categories/:id` | Staff: `categories:manage` |
| GET | `/api/v1/admin/product-categories/:id/field-schema` | Staff: `products:view` |
| GET | `/api/v1/admin/products` | Staff: `products:view` |
| POST | `/api/v1/admin/products` | Staff: `products:create` |
| GET | `/api/v1/admin/products/:id` | Staff: `products:view` |
| PATCH | `/api/v1/admin/products/:id` | Staff: `products:edit` |
| POST | `/api/v1/admin/products/:id/archive` | Staff: `products:archive` (+step-up) |
| POST | `/api/v1/admin/products/:id/disable` | Staff: `products:publish` |
| POST | `/api/v1/admin/products/:id/duplicate` | Staff: `products:create` |
| POST | `/api/v1/admin/products/:id/enable` | Staff: `products:publish` |
| POST | `/api/v1/admin/products/:id/publish` | Staff: `products:publish` (+step-up) |
| GET | `/api/v1/admin/products/:id/readiness` | Staff: `products:view` |
| POST | `/api/v1/admin/products/:id/revise` | Staff: `products:publish` |
| GET | `/api/v1/admin/products/:id/revisions` | Staff: `products:view` |
| POST | `/api/v1/admin/products/:id/submit` | Staff: `products:edit` |
| GET | `/api/v1/admin/publishers` | Staff: `publishers:view` |
| GET | `/api/v1/admin/publishers/:id` | Staff: `publishers:view` |
| POST | `/api/v1/admin/publishers/:id/activate` | Staff: `publishers:approve` (+step-up) |
| POST | `/api/v1/admin/publishers/:id/approve` | Staff: `publishers:approve` (+step-up) |
| GET | `/api/v1/admin/publishers/:id/ledger` | Staff: `commissions:view` |
| POST | `/api/v1/admin/publishers/:id/reject` | Staff: `publishers:approve` (+step-up) |
| POST | `/api/v1/admin/publishers/:id/start-review` | Staff: `publishers:review` |
| POST | `/api/v1/admin/publishers/:id/suspend` | Staff: `publishers:suspend` (+step-up) |
| POST | `/api/v1/admin/publishers/:id/terminate` | Staff: `publishers:suspend` (+step-up) |
| POST | `/api/v1/admin/publishers/:id/verifications` | Staff: `publishers:review` |
| GET | `/api/v1/admin/redirects` | Staff: `seo:manage` |
| POST | `/api/v1/admin/redirects` | Staff: `seo:manage` |
| DELETE | `/api/v1/admin/redirects/:id` | Staff: `seo:manage` |
| GET | `/api/v1/admin/reports` | Staff: `reports:view` |
| GET | `/api/v1/admin/reports/:name` | Staff: `reports:view` |
| POST | `/api/v1/admin/reports/backfill` | Staff: `reports:view`, `system:view` (+step-up) |
| GET | `/api/v1/admin/retention/preview` | Staff: `retention:view` |
| POST | `/api/v1/admin/retention/run` | Staff: `retention:run` (+step-up) |
| GET | `/api/v1/admin/roles` | Staff: `roles:view` |
| POST | `/api/v1/admin/roles` | Staff: `roles:manage` (+step-up) |
| DELETE | `/api/v1/admin/roles/:id` | Staff: `roles:manage` (+step-up) |
| GET | `/api/v1/admin/roles/:id` | Staff: `roles:view` |
| PUT | `/api/v1/admin/roles/:id` | Staff: `roles:manage` (+step-up) |
| GET | `/api/v1/admin/routing-rules` | Staff: `teams:manage` |
| POST | `/api/v1/admin/routing-rules` | Staff: `teams:manage` |
| GET | `/api/v1/admin/settings` | Staff: `settings:view` |
| PUT | `/api/v1/admin/settings/:key` | Staff: `settings:manage` (+step-up) |
| GET | `/api/v1/admin/system/status` | Staff: `system:view` |
| GET | `/api/v1/admin/teams` | Staff: `teams:manage` |
| POST | `/api/v1/admin/teams` | Staff: `teams:manage` |
| PUT | `/api/v1/admin/teams/:id/members/:userId` | Staff: `teams:manage` |
| GET | `/api/v1/admin/tickets` | Staff: `support:view` |
| GET | `/api/v1/admin/tickets/:id` | Staff: `support:view` |
| POST | `/api/v1/admin/tickets/:id/assign` | Staff: `support:assign` |
| POST | `/api/v1/admin/tickets/:id/messages` | Staff: `support:reply` |
| POST | `/api/v1/admin/tickets/:id/status` | Staff: `support:reply` |
| GET | `/api/v1/admin/users` | Staff: `users:view` |
| POST | `/api/v1/admin/users` | Staff: `users:create` (+step-up) |
| PATCH | `/api/v1/admin/users/:id/disable` | Staff: `users:disable` (+step-up) |
| POST | `/api/v1/admin/users/:id/reset-mfa` | Staff: `users:reset_mfa` (+step-up) |
| POST | `/api/v1/admin/users/:id/roles` | Staff: `roles:assign` (+step-up) |
| GET | `/api/v1/admin/webhook-events` | Staff: `integrations:view` |

## auth (10)

| Method | Path | Access |
|---|---|---|
| POST | `/api/v1/auth/change-password` | Any signed-in |
| POST | `/api/v1/auth/login` | Public |
| POST | `/api/v1/auth/logout` | Any signed-in |
| POST | `/api/v1/auth/logout-all` | Any signed-in |
| POST | `/api/v1/auth/mfa/enroll` | Public |
| POST | `/api/v1/auth/mfa/verify` | Public |
| POST | `/api/v1/auth/password-reset/confirm` | Public |
| POST | `/api/v1/auth/password-reset/request` | Public |
| POST | `/api/v1/auth/refresh` | Public |
| POST | `/api/v1/auth/step-up` | Any signed-in |

## calculators (7)

| Method | Path | Access |
|---|---|---|
| POST | `/api/v1/calculators/affordability` | Public |
| POST | `/api/v1/calculators/balance-transfer` | Public |
| POST | `/api/v1/calculators/emi` | Public |
| GET | `/api/v1/calculators/meta` | Public |
| POST | `/api/v1/calculators/premium` | Public |
| POST | `/api/v1/calculators/schedule` | Public |
| POST | `/api/v1/calculators/term-cover` | Public |

## categories (1)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/categories` | Public |

## comparisons (1)

| Method | Path | Access |
|---|---|---|
| POST | `/api/v1/comparisons` | Public |

## consent (1)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/consent/:purpose/current` | Public |

## content (2)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/content` | Public |
| GET | `/api/v1/content/*slug` | Public |

## customer (2)

| Method | Path | Access |
|---|---|---|
| POST | `/api/v1/customer/auth/otp/request` | Public |
| POST | `/api/v1/customer/auth/otp/verify` | Public |

## faqs (1)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/faqs` | Public |

## files (1)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/files/:token` | Public |

## health (2)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/health/live` | Public |
| GET | `/api/v1/health/ready` | Public |

## leads (1)

| Method | Path | Access |
|---|---|---|
| POST | `/api/v1/leads` | Public |

## me (14)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/me` | CUSTOMER |
| PATCH | `/api/v1/me` | CUSTOMER |
| GET | `/api/v1/me/applications` | CUSTOMER |
| POST | `/api/v1/me/applications/:id/cancel` | CUSTOMER |
| POST | `/api/v1/me/applications/:id/documents/:docType` | CUSTOMER |
| POST | `/api/v1/me/applications/:id/info-requests/:requestId/fulfil` | CUSTOMER |
| GET | `/api/v1/me/consents` | CUSTOMER |
| POST | `/api/v1/me/consents` | CUSTOMER |
| GET | `/api/v1/me/leads` | CUSTOMER |
| GET | `/api/v1/me/privacy-requests` | CUSTOMER |
| POST | `/api/v1/me/privacy-requests` | CUSTOMER |
| GET | `/api/v1/me/saved-products` | CUSTOMER |
| DELETE | `/api/v1/me/saved-products/:slug` | CUSTOMER |
| PUT | `/api/v1/me/saved-products/:slug` | CUSTOMER |

## media (1)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/media/:id` | Public |

## portal (21)

| Method | Path | Access |
|---|---|---|
| POST | `/api/v1/portal/auth/login` | Public |
| GET | `/api/v1/portal/balance` | AFFILIATE, INFLUENCER |
| GET | `/api/v1/portal/campaigns` | AFFILIATE, INFLUENCER |
| POST | `/api/v1/portal/campaigns/:id/apply` | AFFILIATE, INFLUENCER |
| GET | `/api/v1/portal/commissions` | AFFILIATE, INFLUENCER |
| POST | `/api/v1/portal/content/:id/published-url` | AFFILIATE, INFLUENCER |
| GET | `/api/v1/portal/links` | AFFILIATE, INFLUENCER |
| POST | `/api/v1/portal/links` | AFFILIATE, INFLUENCER |
| DELETE | `/api/v1/portal/links/:id` | AFFILIATE, INFLUENCER |
| GET | `/api/v1/portal/links/:id/qr` | AFFILIATE, INFLUENCER |
| GET | `/api/v1/portal/me` | AFFILIATE, INFLUENCER |
| POST | `/api/v1/portal/participations/:id/content` | AFFILIATE, INFLUENCER |
| GET | `/api/v1/portal/payout-profile` | AFFILIATE, INFLUENCER |
| POST | `/api/v1/portal/payout-profile` | AFFILIATE, INFLUENCER |
| GET | `/api/v1/portal/payouts` | AFFILIATE, INFLUENCER |
| POST | `/api/v1/portal/payouts` | AFFILIATE, INFLUENCER |
| POST | `/api/v1/portal/payouts/:id/cancel` | AFFILIATE, INFLUENCER |
| POST | `/api/v1/portal/register` | Public |
| GET | `/api/v1/portal/reports/leads` | AFFILIATE, INFLUENCER |
| GET | `/api/v1/portal/reports/summary` | AFFILIATE, INFLUENCER |
| GET | `/api/v1/portal/terms` | Public |

## products (2)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/products` | Public |
| GET | `/api/v1/products/:slug` | Public |

## redirects (1)

| Method | Path | Access |
|---|---|---|
| GET | `/api/v1/redirects/resolve` | Public |

## webhooks (2)

| Method | Path | Access |
|---|---|---|
| POST | `/api/v1/webhooks/partners/:partnerPublicId/events` | Public |
| POST | `/api/v1/webhooks/payments/:provider` | Public |

## /metrics (1)

| Method | Path | Access |
|---|---|---|
| GET | `/metrics` | Public |

## /r/:code (1)

| Method | Path | Access |
|---|---|---|
| GET | `/r/:code` | Public |

## /robots.txt (1)

| Method | Path | Access |
|---|---|---|
| GET | `/robots.txt` | Public |

## /sitemap.xml (1)

| Method | Path | Access |
|---|---|---|
| GET | `/sitemap.xml` | Public |

