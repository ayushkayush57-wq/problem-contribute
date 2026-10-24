#!/usr/bin/env bash
# Full local load-test flow: fresh DB, migrations, seed, API + worker (as separate processes, like production), run, tear down.
# Requires: Postgres reachable with the credentials below (pnpm dev:db), a built app (pnpm build).
set -euo pipefail
cd "$(dirname "$0")/.."
export DATABASE_URL="${DATABASE_URL:-postgresql://fin:fin@localhost:5432/fin_load}"
export NODE_ENV=development
export JWT_SECRET="${JWT_SECRET:-$(openssl rand -base64 48)}"
export ENCRYPTION_KEY="${ENCRYPTION_KEY:-$(openssl rand -base64 32)}"
export PORT="${PORT:-3100}"
export LOG_LEVEL=warn
export DB_POOL_MAX="${DB_POOL_MAX:-20}"
# rate limits are production protections; they are lifted ONLY for this synthetic single-IP test
export THROTTLE_DEFAULT_PER_MINUTE=100000000 THROTTLE_LOGIN_PER_MINUTE=100000000 THROTTLE_LEAD_PER_MINUTE=100000000 THROTTLE_REDIRECT_PER_MINUTE=100000000
DB_NAME="${DATABASE_URL##*/}"; DB_NAME="${DB_NAME%%\?*}"
node -e "
const {Client}=require('pg');(async()=>{const u=new URL(process.env.DATABASE_URL);const n=u.pathname.slice(1);u.pathname='/postgres';
const c=new Client({connectionString:u.toString()});await c.connect();
await c.query('DROP DATABASE IF EXISTS \"'+n+'\" WITH (FORCE)');await c.query('CREATE DATABASE \"'+n+'\"');await c.end()})()"
pnpm exec prisma migrate deploy >/dev/null
SEED=$(pnpm --silent exec ts-node scripts/loadtest-seed.ts | tail -1)
SLUG=$(echo "$SEED" | node -pe 'JSON.parse(require("fs").readFileSync(0)).slug')
CODE=$(echo "$SEED" | node -pe 'JSON.parse(require("fs").readFileSync(0)).trackingCode')
CV=$(echo "$SEED" | node -pe 'JSON.parse(require("fs").readFileSync(0)).leadConsentVersion')
node dist/main.js > /tmp/loadtest-api.log 2>&1 & API=$!
node dist/worker.js > /tmp/loadtest-worker.log 2>&1 & WORKER=$!
trap 'kill $API $WORKER 2>/dev/null || true' EXIT
for i in $(seq 1 40); do curl -sf "http://localhost:$PORT/api/v1/health/ready" >/dev/null && break; sleep 0.5; done
BASE_URL="http://localhost:$PORT" SLUG="$SLUG" TRACKING_CODE="$CODE" CONSENT_VERSION="$CV" node scripts/loadtest.mjs
echo "--- db side effects ---" >&2
node -e "
const {Client}=require('pg');(async()=>{const c=new Client({connectionString:process.env.DATABASE_URL});await c.connect();
for (const [l,q] of [['leads','select count(*) from leads'],['clicks','select count(*) from click_events'],['jobs by status',\"select status,count(*) from background_job_records group by 1\"]]) console.error(l, JSON.stringify((await c.query(q)).rows));
await c.end()})()"
