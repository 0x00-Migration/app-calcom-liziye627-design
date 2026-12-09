# Cal.diy adaptation audit

| Dimension | Result | Evidence |
| --- | --- | --- |
| Core checklist | Pass | Signup, availability, event type, public booking, reschedule and cancel verified in `core-acceptance.md`. |
| Manager AI | Pass | 10 declared actions; `scripts/verify-actions.mjs` prevents missing built handlers. |
| Accessibility | Pass with upstream limits | Native fields/buttons/dialogs; helper pages use headings, labels and status regions. |
| Offline runtime | Pass | Next.js, Node.js and PostgreSQL are bundled; no runtime install or external database. |
| Persistence | Pass | CI runtime E2E runs before and after restart; bookings and schedules persist. |
| Error recovery | Pass | Next.js supervisor restarts unexpected exits with backoff; `/__logs` exposes recent output. |
| Security | Pass | Per-install secrets are stored with mode 0600; no credentials are committed. |
| Bundle integrity | Pass | `scripts/verify-bundle.mjs` checks 50 MB parts, required binaries and source-map policy. |
| Documentation | Pass | README, build notes, acceptance evidence and this audit are included. |

Known platform limits: Linux x86_64 only; email delivery is replaced by in-app confirmation. Windows `acdev dev` cannot execute the bundled Linux Next.js/PostgreSQL binaries, so runtime validation uses Linux containers.
