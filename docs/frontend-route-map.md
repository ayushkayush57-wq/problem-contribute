# Frontend route map

SPA: `web/` (Vite + React Router). Routes are lazy-loaded per feature area; each area exports `routes` from `web/src/features/<area>/routes.tsx` and `web/src/app/router/router.tsx` mounts them. Access column is UX gating only; the API enforces authorisation.

## Public (inside `PublicLayout`, no login)
| Path | Page | API |
|---|---|---|
| `/` | Home: discovery form, categories, featured products, FAQs | GET /products, /faqs |
| `/products`, `/loans`, `/loans/:categoryKey`, `/insurance`, `/insurance/:categoryKey`, `/category/:key` | Listing with URL-backed filters (q, city, amount, sort, page) | GET /products |
| `/products/:slug` | Detail (LOAN / INSURANCE / OTHER layouts), EMI estimate, save, compare | GET /products/:slug, POST /calculators/emi, PUT/DELETE /me/saved-products/:slug |
| `/compare?slugs=a,b,c` | Side-by-side comparison | POST /comparisons |
| `/search?q=` | Search results (+ header suggestions) | GET /products?q= |
| `/calculators`, `/calculators/{emi,affordability,balance-transfer,term-cover,repayment-schedule}` | Backend-computed calculators | POST /calculators/*, GET /calculators/meta |
| `/enquire/:slug`, `/enquire?category=` | 3-step lead journey | GET /consent/:purpose/current, POST /leads |
| `/login` | Customer OTP login | POST /customer/auth/otp/* |
| `/faqs`, `/about`, `/privacy-policy`, `/terms`, `/contact` | FAQ list and CMS-backed static pages | GET /faqs, /content/* |
| `/content/*` and any unowned path `/<slug>` | CMS page (redirect table first) | GET /redirects/resolve, GET /content/*slug |

## Customer account (`/account`, CUSTOMER)
`/account` (overview), `profile`, `saved`, `enquiries`, `applications`, `privacy`, `notifications`, `support`, `support/:id`, `security`.

## Affiliate / influencer portal (`/portal`)
Public: `/portal/login`, `/portal/register`, `/portal/forgot-password`, `/portal/reset-password?token=`.
Guarded (AFFILIATE, INFLUENCER): `/portal/dashboard`, `verification`, `campaigns`, `content`, `links`, `leads`, `commissions`, `payouts`, `notifications`, `security`, `support`, `support/:id`.

## Admin (`/admin/login`, then `/admin/*`, STAFF + per-route permission)
| Area | Paths |
|---|---|
| Overview | `/admin` (dashboard), `reports`, `reports/:name` |
| Catalog | `products`, `products/new`, `products/:id`, `categories`, `partners`, `partners/:id`, `imports`, `exports` |
| Customers & leads | `leads`, `leads/:id`, `followups`, `applications`, `applications/:id`, `customers`, `tickets`, `tickets/:id`, `privacy-requests` |
| Growth | `publishers`, `publishers/:id`, `campaigns`, `campaigns/new`, `campaigns/:id`, `campaigns/:id/edit`, `conversions`, `attribution` |
| Finance | `commissions`, `commissions/:id`, `commission-rules`, `payouts`, `approvals`, `approvals/:id`, `finance` |
| Content & SEO | `content`, `content/new`, `content/:id`, `faqs`, `authors`, `redirects`, `media`, `consent` |
| Operations | `teams`, `lead-workflow`, `notifications`, `integrations`, `system`, `settings`, `maintenance` |
| Security | `users`, `roles`, `audit` |

| Growth (E16) | `analytics`, `experiments` |
| Partner operations (E12) | `partner-ops`, `partner-ops/users`, `partner-ops/keys`, `partner-ops/feeds`, `partner-ops/invoices`, `partner-ops/recon` |

Navigation items are filtered by the permissions returned from `GET /admin/me`.

## Partner portal (`/partner/*`, PARTNER principal, password + TOTP)
`/partner/login`; guarded: `dashboard`, `leads`, `leads/:ref`, `sla`, `products`, `feeds`, `integration` (API keys + webhook console), `invoices`, `statements`, `team`. Affiliate portal additions: `/portal/insights` (daily report + creatives), `/portal/postback`.

## Not SPA routes (proxied to the API at the public origin)
`/api/*`, `/r/:code` (tracking redirect), `/sitemap.xml`, `/robots.txt`.

## E4/E2 eligibility routes (added; see docs/e4-eligibility.md)
Public: `/check-eligibility` (hub), `/check-eligibility/:category` (personal, home, lap, business, education, car, two-wheeler, gold, balance-transfer, credit-card), `/check-eligibility/results/:id?t=<token>`, `/check-eligibility/continue/:id/:slug?t=<token>` (sign-in + consents + start application), `/check-eligibility/resume?token=` (owner only after OTP).
Admin (permission `eligibility:rules_view`; editing needs `rules_manage`): `/admin/eligibility`, `/admin/eligibility/:id`.
