# Wave 2 brief for feature agents

Same rules as `docs/WAVE_BRIEF.md` (read it fully; it still applies), with these changes:

1. **Start:** in your worktree run `git merge --ff-only main` FIRST (worktrees may start on a stale commit; main has waves 1 and 2 merged, incl. the `prd_wave2` migration). Then `pnpm install --frozen-lockfile && pnpm prisma generate`, `cd web && pnpm install --frozen-lockfile --ignore-workspace`.
2. **Schema is frozen at `prd_wave2`.** Tables and their owners are in `docs/data-model-wave2.md`. Do not edit `schema.prisma` or add migrations; put missing-column requests in your final report. Run `pnpm prisma migrate deploy` against your own DBs.
3. **Postgres:** `postgresql://fin:fin@127.0.0.1:15440` only (port 5432 is another project). Jest DB `fin_<name>_test`; web stack `cd web && eval "$(scripts/e2e-stack.sh <name> <apiPort> <vitePort>)"`.
4. **Machine load:** several agents run at once. Run heavy things (jest e2e, Playwright, builds) ONE at a time, never combine, and use `--testTimeout=240000`. Do not run the full e2e suite; run only your files plus `route-security.e2e-spec.ts`. Run unit/typecheck/lint normally.
5. **Merge friendliness:** all agents edit the same shared files (`src/app.module.ts`, `web/src/app/router/router.tsx`, `adminNav.ts`, `route-security.e2e-spec.ts`, `web/e2e/a11y.spec.ts`, `settings.registry.ts`, `ops.service.ts`, `env.ts`, `integrations.module.ts`). Make tiny append-only edits at the END of lists, do not reorder. Never reformat unrelated code.
6. **Production env fixtures:** if you add env vars rejected in production, update the production fixtures in `test/unit/env.spec.ts`, `test/unit/msg91.spec.ts`, `test/unit/messaging.spec.ts`, `test/unit/insurance-quotes.spec.ts`.
7. **Honesty:** vendors are simulators behind ports (dev/test only, refused in production by `validateEnv`, `simulated:true`, visible UI badge, listed on the admin System page). Never invent real rates/scores. Seed labels `[DEV SAMPLE]`.
8. **Gates before report:** root `pnpm typecheck && pnpm lint && pnpm test`; web `pnpm typecheck && pnpm lint && pnpm exec vitest run`; your jest e2e + route-security green; your Playwright spec green with a11y (axe) and 320px checks for new public pages. Commit on your own branch (message ends `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`); do not push or touch main. Do NOT regenerate OpenAPI; the lead does it once at the end. Add a doc `docs/<area>.md` for your contracts.
9. **Final report <= 20 lines:** built (endpoints/pages), tests with real counts (say clearly which were NOT run clean), simulated vs real, gaps, shared files touched.
10. NEVER use pkill/killall; never kill processes you did not start; never touch other agents' stacks/DBs or DB `fin`.
