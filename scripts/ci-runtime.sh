#!/usr/bin/env bash
set -euo pipefail
export MSYS_NO_PATHCONV=1

name="ci-calcom-$$"
volume="${name}-data"
port="${RUNTIME_PORT:-$(node -e 'const net=require("node:net");const server=net.createServer();server.listen(0,"127.0.0.1",()=>{console.log(server.address().port);server.close();});')}"
evidence=".acde/evidence/runtime-e2e-${name}.log"
mkdir -p .acde/evidence
: > "$evidence"

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    docker logs "$name" >> "$evidence" 2>&1 || true
  fi
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

docker run --rm -v "$volume:/data" node:22-bookworm chown -R node:node /data
docker run -d --name "$name" --user node -p "127.0.0.1:${port}:${port}" \
  -v "$PWD/.acde/backend:/app:ro" -v "$volume:/data" \
  -e ACDE_APP_DATA=/data -e ACDE_APP_SOCKETS=/tmp/sockets -e ACDE_APP_ID=calcom -e PORT=3000 \
  node:22-bookworm node --require /app/acde-listen.js /app/server.js
docker cp scripts/ci-health.cjs "$name:/tmp/ci-health.cjs"
docker exec "$name" node /tmp/ci-health.cjs

start_proxy() {
  docker exec -d "$name" node -e "const net=require('net');net.createServer(c=>{const u=net.createConnection('/tmp/sockets/3000.sock');c.pipe(u);u.pipe(c);c.on('error',()=>u.destroy());u.on('error',()=>c.destroy());}).listen(${port},'0.0.0.0');"
  sleep 1
}

start_proxy
BASE_URL="http://127.0.0.1:${port}" node scripts/ci-signup-cal.mjs
docker cp scripts/ci-verify-cal.cjs "$name:/tmp/ci-verify-cal.cjs"
docker exec -e E2E_EMAIL=ci-admin@example.com "$name" node /tmp/ci-verify-cal.cjs
E2E_EMAIL=ci-admin@example.com E2E_PASSWORD=CiAdmin123! BASE_URL="http://127.0.0.1:${port}" node scripts/e2e.mjs | tee -a "$evidence"

docker exec "$name" sh -lc "pid=\$(pgrep -f 'next-server' | head -1); kill -9 \$pid"
sleep 12
docker exec "$name" node /tmp/ci-health.cjs

docker restart "$name"
docker exec "$name" node /tmp/ci-health.cjs
start_proxy
E2E_EMAIL=ci-admin@example.com E2E_PASSWORD=CiAdmin123! BASE_URL="http://127.0.0.1:${port}" node scripts/e2e.mjs | tee -a "$evidence"
