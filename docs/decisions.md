# Decisions

The calls that actually shaped this codebase — what I chose, what I rejected, and why. One of them
I reversed later, and I've said so where it happened.

## Decision 1 — one Postgres dialect everywhere (PGlite locally, hosted in prod)

- **Chose:** An embedded Postgres (PGlite) for dev and tests, the *same* schema applied to a hosted
  Postgres in production, both behind one `Db` interface.
- **Rejected:** SQLite for local dev + Postgres in prod; MongoDB entirely.
- **Why:** The brief's rules (triggers, CHECK constraints, transactional totals) are Postgres
  features. SQLite would have meant two dialects, and Mongo would have meant the lifecycle and
  immutable-history rules living *only* in app code. With PGlite, `npm test` boots a real Postgres
  per test file with zero setup, and what passed locally is literally the same SQL that runs in
  production.

## Decision 2 — the rules live in the database, not (only) in the app

- **Chose:** Lifecycle transitions, cancel-only-before-Preparing, void-with-reason, price
  snapshots and the append-only timeline are enforced by triggers and CHECK constraints; the API
  validates first only so users get clean 4xx messages instead of raw failures.
- **Rejected:** Rules purely in application code (framework middleware/services), or purely in the
  database with no friendly-message layer.
- **Why:** "History you cannot rewrite" that's enforced by *not writing an edit endpoint* isn't
  enforced — it's hoped for. With the trigger, even a manager with psql can't rewrite the timeline
  (my tests prove it from raw SQL). The trade-off, honestly stated: the rules are split across two
  homes (shared TS map + SQL trigger), and I documented the pairing in both files so they don't
  drift silently.

## Decision 3 — alerts are derived at read time, not swept by a job

- **Chose:** Store only `alert_acknowledged_at`; compute "is this order alerting right now?" on
  every read: open too long + not Ready + acknowledgement older than the reappearance window.
- **Rejected:** A background job inserting/deleting alert rows.
- **Why:** The brief's reappearance rule ("if the order is still not Ready N minutes later, the
  alert returns") is *exactly* what a timestamp comparison gives you for free, and exactly what a
  job must schedule, persist, and keep consistent. Free-tier hosts sleep — a cron-based design
  would silently stop working while asleep. Cost: the predicate is computed per row (noted in
  schema.md as the first thing to break at 100x data, with the index I'd add).

## Decision 4 — one deployed service: the API serves the SPA

- **Chose:** Fastify serves the built React app from `apps/web/dist` with an SPA fallback; one URL,
  one deploy.
- **Rejected:** The brief's example split (Render API + Vercel static), and a Next-style
  full-stack framework.
- **Why:** Cookie sessions across two origins mean `SameSite=None`, `secure`, CORS with
  credentials, and two free-tier setups to break. One service deletes that whole class of problems.
  The brief explicitly said the hosting choice earns/loses nothing, so I took the simpler one.

## Decision 5 — waiters' data is scoped in every query, managers get the world

- **Chose:** Every list/read endpoint branches on role *server-side*: waiters get an `OR
  primary = me OR exists(collaborator)` predicate appended to the SQL; managers don't. There is no
  endpoint that trusts a client-supplied "show me everything" flag for a waiter.
- **Rejected:** Filtering in the UI after an unscoped fetch (the brief explicitly forbids
  client-side filtering for the orders list anyway).
- **Why:** Requirement 1 says the difference must be enforced on the server. The cleanest way to
  *prove* it was tests: "a waiter's list is scoped even with filters that would widen it". This
  decision also caught a real bug — the manager branch originally bound a parameter its SQL didn't
  use, so managers got a 500 the waiter tests never hit. Scoping tests for both roles from the
  start would have caught it immediately; I added the manager-side assertion after.

## Decision 6 — line ordering: from `created_at, id` to a monotonic `seq` **(Later reversed)**

- **Chose (originally):** Order lines render in `created_at, id` order — timestamps seemed
  sufficient.
- **What changed my mind:** A lifecycle test failed *intermittently*. Lines added in one request
  share `now()` (Postgres returns transaction-start time), so the tiebreaker fell to the random
  UUID `id` — the "first" line could sort second, which made voids hit the wrong line and totals
  mismatch. The bug wasn't in the test; the ordering contract was wrong.
- **Chose (now):** A `seq BIGINT GENERATED ALWAYS AS IDENTITY` column, `ORDER BY seq` everywhere,
  `seq` protected by the line-immutability trigger. Also removed the old `id`-based tiebreaker in
  the CSV export.
- **Why I'm recording it:** The lesson wasn't "use a sequence" — it's that a *deterministic
  ordering contract* is part of the interface of a list, and my interface was silently
  non-deterministic. The tests caught a design flaw, not a typo. That's exactly what I want my
  test suite to do.
