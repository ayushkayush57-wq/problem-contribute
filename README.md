# Fin Marketplace - loan & insurance marketplace backend

TypeScript / NestJS / PostgreSQL backend for an Indian financial marketplace: product catalog and comparison, consent-gated lead capture and CRM, partner routing, affiliates and influencers with attribution, an auditable commission ledger with dual-control payouts, CMS/SEO, notifications, support, analytics, and the admin APIs to run it.

> **Status:** phases 0-10 implemented as an **API**. There is no browser front end. Third-party integrations (SMS, email, WhatsApp, payments, lenders, insurers, malware scan, object storage) are **simulators** - the system fails closed in production until real adapters are bound. The 100,000-concurrent-user target is an objective, **not demonstrated** (see PERFORMANCE_TESTING.md). Compliance text and regulatory positions need legal review (PRIVACY_AND_COMPLIANCE.md).

## Quick start (local)
```bash
pnpm install
cp .env.example .env            # fill JWT_SECRET (openssl rand -base64 48) and ENCRYPTION_KEY (openssl rand -base64 32)
docker compose up -d postgres   # or: pnpm dev:db   (embedded Postgres, no Docker needed)
pnpm prisma migrate deploy
pnpm seed:dev                   # placeholder consent texts + categories (dev only)
ADMIN_EMAIL=you@example.com ADMIN_NAME="You" ADMIN_PASSWORD='long-unique-password' pnpm create-admin
pnpm seed:dev-quotes            # sample quote insurers and plans (dev only)
pnpm start:dev                  # http://localhost:3000/api/v1/health/live ; Swagger at /api/docs when SWAGGER_ENABLED=true
WORKER_ENABLED=true pnpm start:dev   # or run `pnpm build && pnpm start:worker` for background jobs
```

### Showcase catalogue (automatic in development)
`pnpm start:dev` first runs `scripts/dev-bootstrap.ts`, which reads `.env` itself, applies pending migrations and, when they are missing, seeds the 50 showcase products (25 loans + 25 insurance across all 20 categories, fictional providers, every field filled) and their provider logos. With `NODE_ENV=development`, `PUBLIC_INCLUDE_SAMPLES` defaults to true, so the products appear on the site and in the chatbot right after `git pull`. Production always hides them. Manual commands: `pnpm seed:showcase [-- --refresh]`, `pnpm seed:showcase-logos`, `pnpm chatbot:reindex`; skip the bootstrap with `DEV_BOOTSTRAP=false`.

## Web frontend
`web/` holds the React app (public site, customer account, partner portal, admin). Run it with `cd web && pnpm install --ignore-workspace && API_PROXY=http://localhost:3000 pnpm dev`. Docs: `docs/frontend-*.md`, deployment in `docs/frontend-deployment.md`.

## Commands
| | |
|---|---|
| `pnpm format:check && pnpm lint && pnpm typecheck` | static checks |
| `pnpm test` / `pnpm test:e2e` | unit / integration against real PostgreSQL (see TESTING.md) |
| `pnpm build` | compile to `dist/` |
| `pnpm openapi` | regenerate `docs/api/openapi.json` and `docs/api/AUTHORIZATION_MATRIX.md` |
| `pnpm backup-drill` | logical backup -> restore -> integrity verification |
| `pnpm loadtest` / `scripts/loadtest-run.sh` | load-test flow (local) |
| `pnpm prisma migrate dev --name x` | new migration (never edit applied ones) |

## Documentation
ARCHITECTURE.md - DATABASE.md - API_DOCUMENTATION.md (+ `docs/api/`) - SECURITY.md - PRIVACY_AND_COMPLIANCE.md - ADMIN_GUIDE.md - AFFILIATE_GUIDE.md - INFLUENCER_GUIDE.md - INTEGRATIONS.md - DEPLOYMENT.md - DISASTER_RECOVERY.md - PERFORMANCE_TESTING.md - TESTING.md - ENVIRONMENT_VARIABLES.md - CHANGELOG.md - `docs/operations/RUNBOOKS.md` - `docs/security/` (threat model, security review).

## Repository layout
`src/modules/*` business modules - `src/common` guards, crypto, hooks - `src/infrastructure` database, jobs, metrics - `src/integrations` ports + simulators - `prisma/` schema and migrations - `scripts/` operational scripts - `test/` unit and e2e.
