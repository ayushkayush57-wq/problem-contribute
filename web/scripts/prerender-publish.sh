#!/bin/sh
# Prerenders the public routes and publishes them atomically.
#
#   prerender-publish.sh <out-volume>
#
# The new set is written to <out-volume>/<timestamp>, then `live` is switched to it with a rename, so nginx never sees
# a half-written set. If prerendering fails the previous `live` set stays in place (a half-finished set is worse than
# none: see "landmines" 7 in docs/port-analysis.md). The five newest sets are kept for rollback.
#
# Environment: PRERENDER_ARGS (optional extra flags, e.g. "--routes /,/loans" for a smoke run), PRERENDER_API (the API origin the pages read from), PRERENDER_SITE_URL (the public origin that
# canonical URLs must carry). Run from the web/ directory after `pnpm build`.
set -eu
OUT="${1:?usage: prerender-publish.sh <out-volume>}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
STAGE="dist/prerendered-$STAMP"
node scripts/prerender.mjs --api "${PRERENDER_API:?set PRERENDER_API}" --site "${PRERENDER_SITE_URL:?set PRERENDER_SITE_URL}" --out "prerendered-$STAMP" ${PRERENDER_ARGS:-}
[ -f "$STAGE/index.html" ] || { echo "prerender produced no index.html; keeping the previous set" >&2; exit 1; }
mkdir -p "$OUT"
cp -R "$STAGE" "$OUT/$STAMP"
ln -sfn "$STAMP" "$OUT/live.next"
# Swap the link with a single rename. GNU mv has -T (treat the target as a file); BSD/macOS mv has -h (do not follow a
# symlink to a directory). Without either, mv would move the new link INTO the old set instead of replacing it.
if mv --help 2>&1 | grep -q -- '-T'; then mv -Tf "$OUT/live.next" "$OUT/live"; else mv -fh "$OUT/live.next" "$OUT/live"; fi
ls -1dt "$OUT"/20* | tail -n +6 | xargs -r rm -rf
echo "published $STAMP ($(find "$OUT/$STAMP" -name index.html | wc -l) pages)"
