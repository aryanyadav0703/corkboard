# Plan

How I split the work, what order I built in, and what it actually cost.

## Sessions

I used a skills-driven workflow (Matt Pocock's engineering skills) instead of just diving in:

1. **Understanding + domain first** (`domain-modeling`): read the brief ten times over, wrote
   `CONTEXT.md` — the glossary of what an Order *is*, what "Open" means (Ready is still open!),
   what a Price Snapshot is, when an alert "returns". This caught real ambiguity before it became
   bugs: e.g. "lines can be added at any point before it is served" means Ready orders still take
   new lines, and "open" includes Ready.
2. **Decisions before code** (ADR-style): four ADRs in `docs/adr/` — one Postgres dialect
   everywhere (PGlite locally, hosted in prod), the monorepo shape, rules-in-the-database, and
   alerts derived from timestamps instead of a background job.
3. **Five TDD slices** (`tdd` + `implement`), each committed on green: auth/RBAC → menu + bulk →
   orders/lifecycle/collaborators/timeline → search/export → dashboard/alerts. 58 tests total,
   all through the real HTTP layer.
4. **Frontend** in one pass, but every affordance tied to what the server actually accepts.
5. **Docs + submission** written as I went, not from memory at the end (the brief's own advice).

## Why that order

- **Auth first** because every later test needs a logged-in client; RBAC being server-side had to
  be proven before anything else could be trusted.
- **Menu before orders** because order lines snapshot menu items — I wanted the snapshot tested
  (change price *after* ordering, assert the old order didn't move) before building totals on top.
- **Lifecycle/timeline before search** because search filters on status; testing filters against a
  lifecycle that wasn't airtight would have been testing on sand.
- **Dashboard/alerts last** because they're read-only views over everything else — if they're
  wrong, the fix belongs to the layers below.

## Estimated vs actual

- Schema + triggers: estimated half a session — actually took longer, and that was the *right*
  spend: it's where six of the ten requirements physically live.
- Tests: I expected a few dozen assertions; it ended at 58, because every "what happens on an
  illegal move" clause in the brief deserves its own test. The DB-trigger tests (timeline is
  immutable *even from raw SQL*) were cheap to write and are the ones I'd demo to a reviewer.
- Frontend: fastest part. By the time I built it, the API surface was fully tested, so the UI was
  just affordances over known-good endpoints.
- The honest surprises: three bugs my own tests caught that I'd shipped untested-code-for — a
  manager-scoped query binding a parameter its SQL didn't use (500 only for managers), the line
  ordering being non-deterministic for lines added in the same transaction, and the seed script
  trying to void lines *after* walking orders to Served — which my own DB guard correctly refused.
  Each fix has its own commit trail.

## What I cut when time ran short

- **No stretch goals.** Kitchen display and split checks were tempting; the brief is explicit that
  10 solid goals beat 10 goals plus toys.
- **No E2E browser tests** (Playwright). The 58 API-level tests cover the rules; UI tests would
  mostly re-test fetch. Would add before scaling the team past one.
- **Password reset / staff management UI** — accounts are seeded; out of the ten goals.
- **Timeline pagination** — orders don't realistically accumulate hundreds of events; noted in
  schema.md as the known 100x-limit.
