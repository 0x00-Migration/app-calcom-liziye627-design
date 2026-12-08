# Cal.diy Dopame OS architecture

## Runtime layout

The Dopame app is a small gateway around a pinned Cal.diy standalone build.

- `server.js` is the Dopame backend entry. It starts the local runtime once, exposes `/api/dopame/health`, and proxies all application traffic.
- `src/runtime.js` extracts the bundled Cal.diy/Node/PostgreSQL assets into `ACDE_APP_DATA`, starts PostgreSQL, and launches the Next.js standalone server with the bundled Node.js binary.
- `src/proxy.js` forwards requests, responses, cookies, redirects, and streaming bodies to the local Next.js server while keeping booking links on the Dopame app origin.
- `assets/calcom-bundle.tar.gz.part*` contains the pinned upstream standalone build, static assets, Prisma schema/migrations, Node.js runtime, and an initialized empty database template.
- `assets/postgres-bundle.tar.gz` contains the Linux x86_64 PostgreSQL binaries used for the local database.

## Persistence

All mutable state lives under `ACDE_APP_DATA`:

- `runtime/` — extracted read-only application assets
- `postgres-data/` — Cal.diy database
- `secrets.json` — per-installation NextAuth and encryption secrets

Closing the last window stops the backend and its child processes. Reopening the app reuses the same database and secrets.

The extracted runtime is tagged with a fingerprint derived from the bundled parts. When a new package is installed, the runtime is refreshed automatically while PostgreSQL data and secrets are preserved. Bundle parts are limited to 50 MB, browser source maps are omitted to reduce package size, request bodies are proxied as streams, and shutdown waits for Next.js to exit before stopping PostgreSQL.

## Network behavior

The gateway listens only through Dopame's backend socket. PostgreSQL and Next.js bind to loopback ports chosen from the backend PID. The public app origin is `http://acde.local`, matching Dopame's page origin, so NextAuth callbacks and booking URLs opened in a second window stay inside the app.
