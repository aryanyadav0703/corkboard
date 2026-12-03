# Submission

Fill this in and commit it. This is the first file we open.

## Links

- **GitHub repository:** https://github.com/aryanyadav0703/corkboard
- **Live application:** https://corkboard-maj1.onrender.com

## Notes for the reviewer

- **The host sleeps when idle** — Render's free tier spins the service down, so the **first
  request can take up to ~60 seconds** to wake. Subsequent loads are fast. This is expected
  behaviour, not a broken deployment.
- Sign in with the demo accounts below — the **manager** account sees everything (menu, bulk
  edits, CSV export, all orders); the **waiter** accounts are scoped to their own orders.
- The seed gives the dashboard a live floor: served history for 14 days, a few orders in flight,
  and several genuinely slow orders so the Alerts page and its nav badge have something to show.
  If you acknowledge one, it comes back in ~10 minutes unless the order reaches Ready — that's the
  requirement, not a bug. The alert set is computed at read time, so orders become slow in real
  time as they age.
- The timeline on any order detail page is genuinely append-only — UPDATE/DELETE on it raises in
  the database, even for a manager, even from raw SQL. Ask me to demo that.

## Demo credentials

| Role | Email | Password |
|------|-------|----------|
| Manager | manager@corkboard.dev | password123 |
| Waiter | ava@corkboard.dev | password123 |
| Waiter | ben@corkboard.dev | password123 |
| Waiter | chloe@corkboard.dev | password123 |

## Stack

| Layer | What you used | Why |
|-------|---------------|-----|
| Frontend | React 19 + Vite + Tailwind 4, Recharts for the 14-day chart | small, fast, no state library — the server is the source of truth |
| Backend | Fastify 5 in TypeScript, cookie sessions, bcrypt | compact, schema-first errors, one language across the repo |
| Database | Postgres: embedded PGlite for dev/tests, hosted Postgres in production | one dialect everywhere; triggers and CHECKs enforce the domain rules |
| Hosting | Render (single service: API + SPA), managed Postgres | one URL, no CORS, free tiers |

## Goal checklist

Mark each honestly. Partial is fine — say what is partial.

| # | Goal | Status | Notes |
|---|------|--------|-------|
| 1 | Accounts and roles | Done | Email+password sign-in, manager/waiter roles, enforced server-side (403s + scoped queries). Tested for both roles. |
| 2 | Orders | Done | Table numbers (text, so Patio/Bar work), primary waiter = creator, archive/restore keep history. |
| 3 | Order lines | Done | Lines addable until Served, running total computed server-side from add-time price snapshots. |
| 4 | Lifecycle with rules | Done | Placed→Accepted→Preparing→Ready→Served; cancel only before Preparing; void-with-required-reason while open; illegal moves rejected 422 with an explanation. Enforced by DB trigger, not just the API. |
| 5 | Collaborators | Done | Many waiters per order, one primary; waiters see one list of everything they're on; collaborators can act. Managers and primaries rejected as collaborators. |
| 6 | Finding orders | Done | Server-side text search over table number, status/waiter/date filters, 3 sorts both directions, pagination with total match count. Nothing filtered in the browser. |
| 7 | Bulk actions + CSV export | Done | Per-item success/rejection report (bad items don't fail the batch); manager-only daily CSV with lines, void-aware totals, status. |
| 8 | Dashboard | Done | Open/placed/served/revenue today, breakdown by status and by waiter, 14-day served-per-day bar chart. |
| 9 | Immutable history | Done | Timeline written by triggers (statuses, line adds/voids with reasons, collaborators, notes, archives). UPDATE/DELETE raise in the DB — manager included, raw SQL included. |
| 10 | Slow-order alerts | Done | 15-minute threshold (configurable), count badge in nav, acknowledge clears, reappears after 10 minutes unless the order reaches Ready. Derived at read time (no background job). |

## How much time did you actually spend?

Roughly in line with the 12-hour budget, shaped like this:

- Requirements + domain glossary + ADRs: ~1.5h
- Schema, triggers, seeds (the core of the system): ~3h
- TDD slices 1–5 (58 tests): ~3.5h — the tests that caught my own bugs (manager-scope 500,
  non-deterministic line order, seed voiding after Served) were the best-spent time in the whole
  project
- Frontend: ~2h
- Docs (this folder, written as I went) + deployment setup: ~2h

## What would you do next, with another 12 hours?

1. **Playwright over the real UI** — the rules are tested at the API seam; the click-paths
   (void modal, bulk toolbar) deserve a thinner layer of E2E so a refactor of the React side can't
   silently break a flow.
2. **Kitchen display screen** (the first stretch idea) — the data model already supports it; it's
   a read-only view with one new transition button.
3. **Denormalise `total_cents` onto orders** maintained by the line triggers — schema.md names it
   as the first read-path cost at 100x data; doing it now would be free while the trigger suite is
   fresh.
4. **Rate-limit login + lockout** — bcrypt slows brute force, nothing stops it. Cheap to add.
5. **Alerts escalation** — after N acknowledgements of the same order, ping the manager directly
   instead of re-showing the same row.

## What are you least happy with in this codebase, and why?

- **The rules live in two homes** — the shared TS transition map and the SQL trigger must stay in
  sync by discipline (each file points at the other). If I kept building, I'd generate one from
  the other, or test the pairing in CI with a quick "apply schema, try every illegal transition"
  loop. Right now it's documented, not mechanical.
- **`orders.ts` is doing a lot** — list query construction, access checks, and detail assembly in
  one module. It reads fine top-to-bottom but the `SUMMARY_SELECT` + dynamic WHERE builder is the
  most fragile spot in the repo; a query-builder-shaped seam would make it boring.
- **The alerts badge polls every 30s** — honest and robust on a sleeping free tier, but a restaurant
  running all day deserves SSE or a websocket. Chose polling deliberately; still the thing I'd
  replace first for real use.
