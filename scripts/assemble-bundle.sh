#!/usr/bin/env bash
set -euo pipefail

STAGE=/tmp/calcom-bundle-staging
OUT=/mnt/c/Users/llwxy/star-hunter-work/app-calcom-liziye627-design/assets
STANDALONE=/tmp/calcom-upstream/apps/web/.next/standalone
STATIC=/tmp/calcom-upstream/apps/web/.next/static
PUBLIC=/tmp/calcom-upstream/apps/web/public
PRISMA=/tmp/calcom-upstream/packages/prisma
DB_TEMPLATE=/tmp/calcom-db-template
NODE=/usr/local/bin/node
LICENSE=/mnt/c/Users/llwxy/star-hunter-work/app-calcom-liziye627-design/LICENSE

rm -rf "$STAGE" /tmp/calcom-bundle.tar.gz
mkdir -p "$STAGE"
cp -a "$STANDALONE/." "$STAGE/"
cp -a "$STATIC" "$STAGE/apps/web/.next/static"
cp -a "$PUBLIC" "$STAGE/apps/web/public"
cp -a "$PRISMA" "$STAGE/packages/prisma"
mkdir -p "$STAGE/node/bin"
cp "$NODE" "$STAGE/node/bin/node"
chmod 755 "$STAGE/node/bin/node"
cp -a "$DB_TEMPLATE" "$STAGE/db-template"
cp "$LICENSE" "$STAGE/LICENSE"

rm -f "$OUT"/calcom-bundle.tar.gz.part*
tar -czf /tmp/calcom-bundle.tar.gz -C "$STAGE" .
split -d -a 3 -b 80M /tmp/calcom-bundle.tar.gz "$OUT/calcom-bundle.tar.gz.part"
ls -lh "$OUT"/calcom-bundle.tar.gz.part*
rm -rf "$STAGE" /tmp/calcom-bundle.tar.gz
