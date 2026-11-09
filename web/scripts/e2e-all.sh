#!/usr/bin/env bash
# Hermetic full browser suite. Needs the dedicated Postgres container on 127.0.0.1:15440 (override with E2E_PG_BASE) and a built API (`pnpm build` at root).
# Core specs share one fresh stack; each flows-* spec gets its OWN fresh stack (database, API+worker, Vite, TOTP state)
# because they create routing rules, approved commission rules and settings that would contaminate other specs.
set -uo pipefail
cd "$(dirname "$0")/.."
export PAYMENTS_WEBHOOK_SECRET="${PAYMENTS_WEBHOOK_SECRET:-e2e-payments-webhook-secret-0123456789abcdef}"
LOGDIR="${LOGDIR:-../docs/test-runs}"; mkdir -p "$LOGDIR"; STATUS=0
run_group() { # name apiPort vitePort projects specs...
  local name=$1 api=$2 vite=$3 projects=$4; shift 4
  # ONLY="f1 f4" re-runs just those groups
  if [ -n "${ONLY:-}" ] && [[ " $ONLY " != *" $name "* ]]; then return; fi
  echo "=== group $name: $*"
  eval "$(scripts/e2e-stack.sh "$name" "$api" "$vite")" || { echo "stack $name failed to start"; STATUS=1; return; }
  local args=(); for p in $projects; do args+=(--project="$p"); done
  pnpm exec playwright test "$@" "${args[@]}" --reporter=list --output="/tmp/fincaploan-e2e/$name.pw" > "$LOGDIR/pw-$name.log" 2>&1 || STATUS=1
  grep -E "passed|failed|did not run|skipped|flaky" "$LOGDIR/pw-$name.log" | sed "s/^/[$name] /"
  node scripts/runtime-coverage.mjs "/tmp/fincaploan-e2e/$name.api.log" "/tmp/fincaploan-e2e/$name.coverage.md" > "$LOGDIR/coverage-$name.json" 2>/dev/null || true
  scripts/e2e-stack.sh stop "$name"
}
run_group core 3451 3461 "desktop mobile" e2e/a11y.spec.ts e2e/admin.spec.ts e2e/crawl-public.spec.ts e2e/crawl-auth.spec.ts e2e/growth.spec.ts e2e/public-and-customer.spec.ts e2e/workflows.spec.ts
run_group content 3452 3462 "desktop" e2e/flows-content.spec.ts
run_group crm 3453 3463 "desktop" e2e/flows-crm.spec.ts
run_group money 3454 3464 "desktop" e2e/flows-money.spec.ts
# PRD wave 1 + 2 feature specs: one fresh stack each (they seed their own data and change settings/rules).
i=0
for spec in e1-catalog e3-quotes e4-eligibility e5-e6 e7-e11 e9-e10 e12-partner wa-gaps wb-vault wc-retention wd-ops we-chatbot; do
  [ -f "e2e/$spec.spec.ts" ] || { echo "missing e2e/$spec.spec.ts"; STATUS=1; continue; }
  run_group "f$i" $((3470 + i)) $((3480 + i)) "desktop" "e2e/$spec.spec.ts"; i=$((i + 1))
done
echo "exit=$STATUS"; exit $STATUS
