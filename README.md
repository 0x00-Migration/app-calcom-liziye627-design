# Cal.diy for Dopame OS

## Upstream

- URL: https://github.com/calcom/cal.diy
- Version: commit `ae027bb70e694e2d2c44569f398d6cbcee0389b1`
- Licence: MIT, preserved in `LICENSE`

## Changes

The upstream source is not rewritten. The Dopame adapter adds a thin gateway around the upstream Next.js standalone build:

- `server.js` starts the local runtime, exposes `/api/dopame/health`, and proxies application traffic.
- `src/runtime.js` extracts the bundled app and PostgreSQL into `ACDE_APP_DATA`, starts PostgreSQL, then starts the standalone Next.js server with the bundled Node.js runtime.
- `src/proxy.js` forwards requests, responses, cookies, redirects and streaming bodies.
- The app origin is `http://acde.local`; NextAuth and allowed host names use the same origin.
- No upstream feature code was patched.

## Services

### Shipped

- Next.js standalone `16.4.3`: listens on `127.0.0.1` at a port derived from the backend PID; the gateway reaches it over loopback.
- Node.js `22.23.5`: bundled Linux x86_64 runtime used for the Next.js standalone process.
- PostgreSQL `19.0`: listens on `127.0.0.1` at a port derived from the backend PID; Prisma connects with `DATABASE_URL` and `DATABASE_DIRECT_URL`.

### Installed on site

None. The app does not require an external database, account or API key.

All mutable data is under `ACDE_APP_DATA`: the database, extracted runtime and per-installation NextAuth/encryption secrets.

## Checking the core features

1. **Sign up and set your availability**
   - On first start, complete the admin setup, then open **Availability → New** and save the default working-hours schedule.
   - Expected: the admin account exists and the schedule is shown as default.
2. **Create an event type**
   - Open **Event types → New**, enter a title, slug and duration, then continue.
   - Expected: the event type appears in the list and has a public booking link.
3. **Book it from the booking page in another window**
   - Open the public link in a second window, choose an available slot, enter guest details and confirm.
   - Expected: the success page appears and the booking is stored.
4. **The booking shows in the list and can be moved or cancelled**
   - Open **Bookings → Upcoming**, open the booking, choose **Reschedule**, pick a new slot and confirm.
   - Reopen the booking, choose **Cancel**, enter a reason and confirm.
   - Expected: the new time is shown after rescheduling and the status changes to cancelled after cancellation.

Full evidence is in `docs/core-acceptance.md` and `docs/images/`. Quantified delivery, CI runtime evidence and the VM attempt are summarized in `docs/competitive-advantage.md`, `docs/adaptation-audit.md` and `docs/vm-validation.md`.

## New features

- **Dopame helper toolbar:** quick access to event types, availability, bookings and manager actions.
- **Runtime status and acceptance pages:** `/__status` shows startup phases, health and recent logs; `/__acceptance` provides the core checklist.
- **Process supervision:** the Next.js process restarts automatically after unexpected exits, with backoff and a three-attempt limit.
- **Manager actions:** runtime status, event type listing/creation, availability schedule creation and booking listing.
- **API E2E:** `scripts/e2e.mjs` verifies login, event types, availability and bookings with a non-zero failure exit code.

## Manager AI

- **Operable:** the upstream UI uses named form fields, buttons, links and dialogs. The gateway health state is exposed as text.
- **Callable:** `get_status`, `list_event_types`, `create_event_type`, `create_availability_schedule`, `list_bookings`, `get_booking_details`, `list_available_slots`, `create_booking`, `reschedule_booking` and `cancel_booking`.

## AI tools

- StepCode was used for code review, packaging, runtime validation and documentation.

## Build

Validated with acdev `1.2.3-ces.7`.

```bash
acdev check --platform linux
acdev build
node scripts/verify-actions.mjs
bash scripts/ci-runtime.sh
```

Against a running instance with a verified account:

```bash
E2E_EMAIL=you@example.com E2E_PASSWORD=... BASE_URL=http://127.0.0.1:3000 node scripts/e2e.mjs
```

The package targets Linux x86_64. Email delivery is not configured; booking confirmation is displayed in the app as required by the checklist.
