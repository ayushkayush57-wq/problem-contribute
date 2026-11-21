#!/usr/bin/env bash
# Isolated E2E stack: own database, own API (+worker), own Vite dev server, own TOTP state dir.
# usage: scripts/e2e-stack.sh <name> <apiPort> <vitePort>   (needs the Postgres at $E2E_PG_BASE, default the fin-schema-pg container on 127.0.0.1:15440)
# Prints `export ...` lines to eval: eval "$(scripts/e2e-stack.sh a 3411 3421)"; stop with scripts/e2e-stack.sh stop <name>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; WEB="$ROOT/web"; OUT="${E2E_STACK_DIR:-/tmp/fincaploan-e2e}"; mkdir -p "$OUT"
if [ "${1:-}" = "stop" ]; then for f in "$OUT/$2".api.pid "$OUT/$2".vite.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null || true; rm -f "$f"; done; exit 0; fi
NAME="$1"; API_PORT="$2"; VITE_PORT="$3"; DB="fin_e2e_${NAME}"
PG_BASE="${E2E_PG_BASE:-postgresql://fin:fin@127.0.0.1:15440}"   # dedicated Postgres container (:5432 may belong to another project)
export NODE_ENV=development DATABASE_URL="${PG_BASE}/${DB}?schema=public"
export JWT_SECRET="e2e-only-jwt-secret-e2e-only-jwt-secret-123456" ENCRYPTION_KEY="$(printf 'e2e-only-encryption-key-32bytes!' | base64)"
export CORS_ORIGINS="http://localhost:${VITE_PORT}" PUBLIC_BASE_URL="http://localhost:${VITE_PORT}" SWAGGER_ENABLED=false
export PUBLIC_INCLUDE_SAMPLES=true THROTTLE_CHAT_PER_MINUTE=100000 THROTTLE_LOGIN_PER_MINUTE=1000 THROTTLE_DEFAULT_PER_MINUTE=100000 THROTTLE_LEAD_PER_MINUTE=1000 THROTTLE_REDIRECT_PER_MINUTE=100000
export WORKER_ENABLED=true LOG_LEVEL=debug PORT="$API_PORT"
cd "$ROOT"
node -e "const {Client}=require('pg');(async()=>{const u=new URL(process.env.DATABASE_URL);const n=u.pathname.slice(1);u.pathname='/postgres';const c=new Client({connectionString:u.toString()});await c.connect();await c.query('DROP DATABASE IF EXISTS \"'+n+'\" WITH (FORCE)');await c.query('CREATE DATABASE \"'+n+'\"');await c.end()})()"
pnpm -s prisma migrate deploy >/dev/null 2>&1
pnpm -s seed:rbac >/dev/null 2>&1; pnpm -s seed:dev >/dev/null 2>&1; ADMIN_EMAIL=e2e-admin@fincaploan.test ADMIN_NAME=x ADMIN_PASSWORD='E2eAdminPassw0rd!x' pnpm -s create-admin >/dev/null 2>&1; pnpm -s seed:dev-catalog >/dev/null 2>&1; pnpm -s seed:dev-quotes >/dev/null 2>&1
[ -f dist/main.js ] || pnpm -s build >/dev/null 2>&1
node dist/main.js > "$OUT/$NAME.api.log" 2>&1 & echo $! > "$OUT/$NAME.api.pid"
for i in $(seq 1 60); do curl -sf "http://localhost:${API_PORT}/api/v1/health/ready" >/dev/null && break; sleep 0.5; done
cd "$WEB"; API_PROXY="http://localhost:${API_PORT}" pnpm exec vite --port "$VITE_PORT" --strictPort > "$OUT/$NAME.vite.log" 2>&1 & echo $! > "$OUT/$NAME.vite.pid"
for i in $(seq 1 40); do curl -sf "http://localhost:${VITE_PORT}/" >/dev/null && break; sleep 0.5; done
mkdir -p "$OUT/$NAME.state"
cat <<EOS
export DATABASE_URL='$DATABASE_URL' JWT_SECRET='$JWT_SECRET' ENCRYPTION_KEY='$ENCRYPTION_KEY' NODE_ENV=development
export E2E_API_URL='http://localhost:${API_PORT}/api/v1' E2E_BASE_URL='http://localhost:${VITE_PORT}' E2E_API_LOG='$OUT/$NAME.api.log' E2E_STATE_DIR='$OUT/$NAME.state'
EOS
