# Cal.diy competitive advantage

## Public same-project field

No other public `app-calcom-*` repository was present in `0x00-Migration` at the 2026-12-09 check. This submission is the only complete public Cal.diy adaptation, so there is no direct opponent to rank against.

## Quantified delivery

| Metric | Result |
| --- | ---: |
| Core checklist | 4/4 covered |
| Manager Actions | 10 |
| API E2E checks | 11 |
| Runtime E2E in CI | Yes, before and after restart |
| Process recovery | Next.js auto-restart verified |
| Backend size | ~362 MB |
| Bundle parts | 50 MB maximum |
| Source-map policy | Only PostgreSQL template maps retained |
| VM validation | Attempted; host blocker documented in `vm-validation.md` |

## Differentiators

- Complete booking lifecycle: event type, availability, public booking, reschedule and cancellation.
- Built-in acceptance/status/log pages and a Manager AI toolbar.
- Runtime E2E runs in GitHub Actions with clean data volumes, process kill recovery and restart persistence.
- CI guards verify bundle contents, source-map policy and that every declared action is present in the built backend.
