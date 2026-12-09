# Cal.diy core acceptance

Date: 2026-12-07  
Runtime: Linux x86_64, acdev 1.2.3-ces.7 contract level 1
Upstream: `calcom/cal.diy@ae027bb70e694e2d2c44569f398d6cbcee0389b1`

## Setup and persistence

1. Extracted the bundled Cal.diy standalone app, Node.js 22.23.5 and PostgreSQL 19 into a fresh `ACDE_APP_DATA`.
2. Started the gateway, PostgreSQL and Next.js successfully.
3. Completed the first-run admin setup with username `admin`.
4. Created the `项目咨询` event type (`/admin/consult`, 30 minutes).
5. Created and saved the default `Working hours` availability schedule.
6. Restarted the backend with the same data directory.
7. Confirmed the admin session, event type and availability schedule still existed.

## Booking flow

1. Opened `http://acde.local/admin/consult` in a second browser tab.
2. Selected 2026-12-08 17:00 Asia/Shanghai.
3. Booked as `guest@example.com` with note `Please confirm project scope.`.
4. Confirmed the success page and found booking `d1igBXcKPVD1d89c4a5mjv` in `/bookings/upcoming`.
5. Rescheduled the booking to 17:30 with reason `Time adjustment`.
6. Confirmed the new booking UID `1SpsicV1knMx2oEnAHWkPf` and the original booking link on the success page.
7. Cancelled the rescheduled booking with reason `Test cancellation`.
8. Confirmed the page changed to `This event is canceled`.

## Evidence

- Event type list on the final `http://acde.local` build: `docs/images/calcom-event-types-acde-local.png`
- Health endpoint returned `ready: true` with the selected Next.js and PostgreSQL ports.
- The final booking, reschedule and cancellation flow completed on `http://acde.local`; only upstream favicon/logo 404s and deprecation/telemetry warnings were observed.

## Automated acceptance

- `/api/dopame/status` reports extraction, database template, PostgreSQL and Next.js phases with timing.
- `/__status` and `/__acceptance` are served by the backend.
- `scripts/e2e.mjs` passed 11/11 checks before and after restart: readiness, phases, pages, logs, authentication, availability, event types, available slots, booking creation/details/reschedule/cancellation and booking listing.
- Killing the Next.js process caused the supervisor to restart it; health stayed ready and `/__logs` recorded the restart.

## Known limitations

- Email delivery is not configured; confirmation is shown in the app as required by the core checklist.
- Cal Video links are not part of the core checklist.
- The bundle targets Linux x86_64 only.
