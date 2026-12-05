#!/usr/bin/env bash
# Keeps fincaploan.com routed through the server's shared Caddy (compose project "ops").
# The ops project mounts its Caddyfile from its own release folder, so each ops deploy brings a Caddyfile without
# the fincaploan import. Run every minute from /etc/cron.d/fincaploan-caddy-guard (installed by server-setup.sh):
# when the import line is missing it is appended and Caddy is reloaded. Safe to run repeatedly.
# Permanent fix: add the IMPORT line below to the ops repo's deploy/Caddyfile, then this script does nothing.
set -euo pipefail
IMPORT='import /data/fincaploan/*.caddy'
CADDYFILE=$(readlink -f /opt/ops/current)/deploy/Caddyfile
CONTAINER=ops-caddy-1

[ -f "$CADDYFILE" ] || exit 0
docker inspect "$CONTAINER" >/dev/null 2>&1 || exit 0
docker exec "$CONTAINER" test -f /data/fincaploan/site.caddy || exit 0

if ! grep -qxF "$IMPORT" "$CADDYFILE"; then
  printf '\n# fincaploan.com (added by /opt/fincaploan/caddy-guard.sh)\n%s\n' "$IMPORT" >> "$CADDYFILE"
  logger -t fincaploan "added fincaploan import to $CADDYFILE"
fi
# the file is bind-mounted read-only; reload only when the running config lacks the site
if ! docker exec "$CONTAINER" sh -c 'wget -qO- http://127.0.0.1:2019/config/ 2>/dev/null' | grep -q fincaploan-web; then
  docker exec "$CONTAINER" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 \
    && logger -t fincaploan "caddy reloaded with fincaploan route" || logger -t fincaploan "caddy reload failed"
fi
