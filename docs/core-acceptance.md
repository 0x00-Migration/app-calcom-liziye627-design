# Cal.diy core acceptance

Date: 2026-12-07  
Runtime: Linux x86_64, acdev 1.2.3 contract level 1  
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

1. Opened `/admin/consult` in a second browser tab.
2. Selected 2026-12-08 17:00 Asia/Shanghai.
3. Booked as `guest@example.com` with note `请确认项目范围和时间安排。`.
4. Confirmed the success page and found the booking in `/bookings/upcoming`.
5. Rescheduled the booking to 17:30 with reason `时间调整`.
6. Confirmed the new time and the original booking link on the success page.
7. Cancelled the rescheduled booking with reason `测试取消流程`.
8. Confirmed the page changed to `此活动已取消`.

## Evidence

- Event type list after restart: `docs/images/calcom-event-types.png`
- Health endpoint returned `ready: true` with the selected Next.js and PostgreSQL ports.
- No browser console errors were observed during the flow; only upstream deprecation/telemetry warnings.

## Known limitations

- Email delivery is not configured; confirmation is shown in the app as required by the core checklist.
- Cal Video links are not part of the core checklist.
- The bundle targets Linux x86_64 only.
