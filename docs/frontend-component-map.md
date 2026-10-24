# Frontend component & module map

```
web/src
├─ app/
│  ├─ providers/        AppProviders (QueryClient, Helmet, AuthProvider, StepUpProvider, Toaster), StepUpProvider (TOTP modal)
│  ├─ layouts/          PublicLayout, AdminLayout (+ adminNav permission map), (Portal/Account layouts live in their features)
│  └─ router/           router.tsx (guards + lazy mounts)
├─ lib/
│  ├─ api/              client.ts (axios, envelope unwrapping, ApiError, 401-refresh + 403 step-up replay), hooks.ts (URL filters, paged query)
│  ├─ auth/             session.ts (in-memory token, single-flight/cross-tab refresh, session hint), AuthProvider.tsx, guards.tsx
│  └─ formatting/       paise/bps/date/CSV-safe helpers
├─ components/
│  ├─ ui/               Button, Card, Badge, Skeleton, form fields, Modal/drawer
│  ├─ feedback/         PageSpinner, ErrorState, ErrorBoundary
│  ├─ admin/            kit.tsx: PageHeader, DataTable, Pagination, SearchBox, FilterSelect, StatusBadge, ConfirmDialog, DetailGrid
│  └─ public/           SiteHeader, SiteFooter, CompareTray, CookieBanner, HeaderSearch, Reveal
└─ features/            one folder per domain; each has routes.tsx, api.ts (typed calls + query keys), types.ts, pages
   ├─ public/           catalog, detail, compare, CMS, attribution capture (fin_ref), cookie consent
   ├─ journeys/         calculators, lead journey, customer login
   ├─ account/          customer dashboard
   ├─ portal/           affiliate & influencer portal
   ├─ auth/             AdminLogin (password + TOTP enrol/verify), NotFound
   ├─ admin-catalog/    products, categories, partners, imports, exports, CMS
   ├─ admin-crm/        dashboard, reports, leads, applications, tickets, privacy, teams, notifications, system, settings, users/roles/audit, maintenance
   └─ admin-growth/     publishers, campaigns, conversions, commissions, rules, payouts, approvals, finance
```

Boundaries: pages call only their feature's `api.ts`; `lib/api/client` is the only place that touches HTTP; server state is TanStack Query, form state react-hook-form + zod, auth state `AuthProvider`; permission logic is `useAuth().can` and `<Can>`. Pure business rules (paise/bps conversion, lead/publisher/campaign/payout transitions, publish readiness, CSV preview, UTM and link expiry) live in framework-free modules with unit tests.
