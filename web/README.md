# Fincaploan web

Customer site, customer account, affiliate/influencer portal and staff admin for the Fincaploan marketplace. It talks to the NestJS API in the repository root over `/api/v1`.

```bash
pnpm install --ignore-workspace
API_PROXY=http://localhost:3000 pnpm dev      # http://localhost:3001, proxies /api /r /sitemap.xml /robots.txt
pnpm typecheck && pnpm lint && pnpm test       # tsc strict, eslint (react-hooks), vitest
pnpm build                                     # production bundle in dist/
pnpm test:e2e                                  # Playwright against a real API (see docs/frontend-deployment.md)
pnpm coverage:api                              # regenerates docs/api-integration-matrix.md
```

Read first: `AGENT_BRIEF.md` (conventions), `../docs/frontend-route-map.md`, `../docs/frontend-component-map.md`, `../docs/ui-design-system.md`, `../docs/frontend-security-review.md`, `../docs/frontend-gaps-and-backend-changes.md`. Exact API contracts per route are in `../docs/_parts/`.

Rules that matter: access token only in memory; refresh is single-flight; money is paise strings (never float math); the backend is the only authority for permissions, balances and workflow transitions; no mock data in production code paths.
