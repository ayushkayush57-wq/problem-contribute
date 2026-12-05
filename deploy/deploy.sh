#!/usr/bin/env bash
# Deploy one release that is already unpacked in /opt/fincaploan/releases/<id> (the pipeline does that):
#   bash /opt/fincaploan/releases/<id>/deploy/deploy.sh <id>
# Builds the images, runs migrations + catalogue setup, starts the new version, waits until the API and the site
# answer, then makes it "current" and (re)installs the Caddy route. If the new version does not become healthy,
# the previous release is started again (automatic rollback).
set -euo pipefail
ID=${1:?release id}
BASE=/opt/fincaploan
REL=$BASE/releases/$ID; ENV=$BASE/shared/.env
[ -d "$REL" ] || { echo "no release at $REL"; exit 1; }
[ -f "$ENV" ] || { echo "run deploy/server-setup.sh first"; exit 1; }
DOMAIN=$(grep -E '^SITE_DOMAIN=' "$ENV" | cut -d= -f2-)
PREV=$(readlink -f $BASE/current 2>/dev/null || true)

compose() { # $1 release dir, $2 release id, rest: compose args
  local dir=$1 id=$2; shift 2
  ( cd "$dir/deploy" && RELEASE="$id" docker compose -p fincaploan -f docker-compose.prod.yml --env-file "$ENV" "$@" )
}
up() { compose "$1" "$2" up -d --build --remove-orphans; }
healthy() {
  for _ in $(seq 1 80); do
    a=$(docker inspect -f '{{.State.Health.Status}}' fincaploan-api-1 2>/dev/null || echo starting)
    w=$(docker inspect -f '{{.State.Health.Status}}' fincaploan-web-1 2>/dev/null || echo starting)
    [ "$a" = healthy ] && [ "$w" = healthy ] && return 0
    sleep 3
  done
  return 1
}
install_route() {
  sed "s/__SITE_DOMAIN__/$DOMAIN/g" "$REL/deploy/fincaploan.caddy" > /tmp/fincaploan-site.caddy
  # emailed sign-in codes are random, so customer sign-in can open; texted codes in preview are a fixed dev code
  if grep -qE '^CUSTOMER_OTP_CHANNEL=email$' "$ENV" && grep -qE '^SMTP_HOST=.+' "$ENV"; then
    sed -i '/OTP-BLOCK-START/,/OTP-BLOCK-END/d' /tmp/fincaploan-site.caddy
  fi
  docker exec ops-caddy-1 mkdir -p /data/fincaploan
  docker cp /tmp/fincaploan-site.caddy ops-caddy-1:/data/fincaploan/site.caddy
  install -m 755 "$REL/deploy/caddy-guard.sh" $BASE/caddy-guard.sh
  # force a reload so an edited site file takes effect
  docker exec ops-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || true
  $BASE/caddy-guard.sh
}

echo "==> building and starting $ID"
if up "$REL" "$ID" && healthy; then
  ln -sfn "$REL" $BASE/current
  install_route
  echo "==> $ID is live on https://$DOMAIN"
  # keep the last 5 releases and their images
  ls -1dt $BASE/releases/* | tail -n +6 | xargs -r rm -rf
  for repo in fincaploan-api fincaploan-web fincaploan-tools; do
    docker image ls $repo --format '{{.Tag}}' | grep -vxF -e "$ID" $(ls -1t $BASE/releases | head -5 | sed 's/^/-e /') \
      | xargs -r -I{} docker image rm "$repo:{}" >/dev/null 2>&1 || true
  done
  docker builder prune -f --filter until=72h >/dev/null 2>&1 || true
  exit 0
fi

echo "!! $ID did not become healthy. Last log lines:"
compose "$REL" "$ID" logs --tail 60 setup api web 2>&1 || true
if [ -n "$PREV" ] && [ -d "$PREV" ] && [ "$PREV" != "$REL" ]; then
  echo "==> rolling back to $(basename "$PREV")"
  up "$PREV" "$(basename "$PREV")" && healthy && echo "==> rolled back" || echo "!! rollback also unhealthy, check: docker compose -p fincaploan logs"
fi
exit 1
