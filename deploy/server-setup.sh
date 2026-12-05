#!/usr/bin/env bash
# One-time preparation of the shared VPS for Fincaploan (safe to run again). Run as root:
#   bash deploy/server-setup.sh fincaploan.com
# Creates /opt/fincaploan (releases, shared/.env with generated secrets, backups), installs the Caddy guard cron
# and a nightly database backup. Never prints the secrets it generates. Leaves the "ops" project untouched apart
# from the one import line the guard adds to its Caddyfile.
set -euo pipefail
DOMAIN=${1:?site domain, e.g. fincaploan.com}
BASE=/opt/fincaploan
mkdir -p $BASE/releases $BASE/shared $BASE/backups $BASE/incoming
chmod 700 $BASE/shared

ENV=$BASE/shared/.env
if [ ! -f "$ENV" ]; then
  umask 077
  cat > "$ENV" <<EOF
# Fincaploan settings for this server. Secrets were generated here; keep this file private.
SITE_DOMAIN=$DOMAIN
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -base64 48 | tr -d '\n')
ENCRYPTION_KEY=$(openssl rand -base64 32 | tr -d '\n')
DEMO_NOTICE=Preview site: products, providers and rates shown are sample data for demonstration, not real offers.
EOF
  echo "created $ENV (secrets generated)"
else
  echo "$ENV exists, kept as is"
fi

# keep fincaploan.com routed through the shared Caddy after ops redeploys
cat > /etc/cron.d/fincaploan-caddy-guard <<'EOF'
* * * * * root [ -x /opt/fincaploan/caddy-guard.sh ] && /opt/fincaploan/caddy-guard.sh
EOF
# nightly database backup at 02:45 IST (21:15 UTC), 14 days kept
cat > /etc/cron.d/fincaploan-backup <<'EOF'
15 21 * * * root docker exec fincaploan-postgres-1 sh -c 'pg_dump -U fin -d fin -Fc -f /backups/fin-$(date +\%F).dump' && find /opt/fincaploan/backups -name 'fin-*.dump' -mtime +14 -delete
EOF
chmod 644 /etc/cron.d/fincaploan-caddy-guard /etc/cron.d/fincaploan-backup
echo "server ready for $DOMAIN"
