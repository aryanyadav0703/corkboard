# AI prompts

I used AI heavily for this assignment — as a pair, not as a vendor. The brief asks for the actual
prompts, including the ones that went wrong and what I did about it, so here they are, grouped by
what I was trying to do. Everything AI produced, I reviewed, ran, and own.

## Deciding how to work

### Prompt

> "I am starting a greenfield full-stack assignment (Assignment 09 - Restaurant Orders) from
> scratch in an empty repo with a detailed requirements README and 5 docs files to maintain as we
> go. I want to build all 10 requirements solidly end-to-end with clean domain modeling, tests,
> incremental commits, and deployment readiness. Which matt-pocock skills and order should we
> follow?"

### What I got

A recommended flow: establish the domain glossary and ADRs first, then build in TDD slices with
tests at the HTTP seam, commit on green, and keep the docs current as I go instead of at the end.

### What I corrected

Nothing to correct — but I did narrow it: the router suggested interviewing me question-by-question
to sharpen requirements. The brief already contains exact rules (states, thresholds, rejection
messages), so interviewing would mostly re-derive what's written. I took the parts that added
information (glossary, ADRs, TDD slices, incremental commits) and skipped the interview.

## Domain modeling before code

### Prompt

> "Use the domain-modeling skill: write CONTEXT.md — the glossary (Order vs Ticket, Open vs
> Archived, Price Snapshot, Slow Order, Alert Acknowledgment), plus four ADRs: one Postgres
> dialect everywhere; monorepo with shared package; rules live in the database; alerts derived
> from timestamps, not a background poller."

### What I got

`CONTEXT.md` with the twenty-odd terms and four short ADRs under `docs/adr/`.

### What I corrected

The glossary initially conflated "open order" with "not archived". The brief uses *both*: orders
are **archived** (hidden from the default queue) and **open** (Placed→Ready, i.e. not yet
Served/Cancelled). A status like Ready is both open *and* archiveable. Splitting those two terms
before writing any code is the reason `isOpen()` in the shared package and the archive flag don't
fight each other.

## The build loop (repeated per slice)

### Prompt (shape, repeated five times)

> "TDD slice N: write the failing tests at the HTTP seam first — fresh in-memory PGlite per file,
> Fastify inject, no mocks. Then make them green. Commit on green."

### What I got

Five test files, 58 tests total, and the implementation behind them: auth/RBAC (8), menu + bulk (7),
orders/lifecycle/collaborators/timeline (22), search/export (11), dashboard/alerts (10).

### What I corrected

Three times the tests caught *me* rather than the code passing trivially:

1. **The manager list 500'd.** My list query bound the staff id parameter for managers even though
   the manager branch of the SQL has no `$1` placeholder — Postgres rejected the bind. Waiters
   passed every test because their branch *does* use `$1`. Fix: bind parameters only when the
   predicate that uses them is actually in the query. Lesson recorded in decisions.md: test both
   roles on every shared query path, not just the restrictive one.

2. **The alerts endpoint had the same bug class** — manager scope bound a parameter for a `TRUE`
   predicate. Fixed the same way, and I rewrote the placeholder layout so the scope predicate is
   always last and its parameter is optional.

3. **Line ordering was non-deterministic.** A lifecycle test failed intermittently: lines added in
   one transaction share `now()` (transaction-start time), so `ORDER BY created_at, id` fell
   through to the random UUID and lines could render out of order. Reversed the design: added
   `order_lines.seq BIGINT IDENTITY`, ordered by `seq`, protected it with the immutability trigger,
   and fixed the CSV export to match. This is the decision I recorded as "later reversed" in
   docs/decisions.md.

## When AI's own shortcut burned me (and what I did)

### Prompt

> "Add DROP TRIGGER IF EXISTS before each CREATE TRIGGER in schema.sql so re-running the migration
> is idempotent" (implemented by me as a regex pass over the file)

### What I got

Nine drops inserted — and several trigger definitions *mangled*, because my regex ate the
multi-line `BEFORE UPDATE ON …` bodies. The file was quietly broken in ways a skimming read
wouldn't catch.

### What I did about it

Threw the result away and rewrote `schema.sql` by hand in full, with the drops written explicitly
per trigger, then re-verified: migration re-runs clean, and the full 58-test suite still passes
against the rewritten file. Two takeaways I actually applied afterwards: (a) don't regex-edit
structured files, (b) after any schema change, re-run the whole suite — which is also how the seed
script's next bug surfaced (it tried to void lines *after* walking orders to Served, and my own DB
guard correctly refused — the fix moved voids before the lifecycle walk, which is also what a real
restaurant does).

## Env details I asked for instead of guessing

### Prompt

> "Check the actual latest versions of these packages before pinning them: @electric-sql/pglite,
> fastify, zod, react, vite, tailwind, recharts, vitest, react-router…"

### What I got

Real version numbers, which is why `npm install` resolved on the first try (except two follow-ups:
`@types/react-dom@19.3.1` didn't exist — pinned to the real `19.3.0` — and `recharts` needed
`react-is` as an explicit dependency to build under Vite).

### What I corrected

I deliberately skipped the shiny new majors that showed up in the version check (TypeScript 7) and
stayed on the stable line. The brief is grading judgement, not novelty; a compiler refresh nobody
asked for was risk with no payoff for the ten goals.

## Verification I insisted on before calling anything done

### Prompt

> "Run the full suite, typecheck every workspace, build all three packages, then start the real
> server, seed it, and curl the health / login / dashboard / alerts endpoints — and confirm the
> built SPA is served with a JSON 404 for unknown /api routes and index.html for client routes."

### What I got

- 58/58 tests, 0 type errors, clean build
- live server: `{"ok":true}`, login sets the cookie, dashboard returns real seeded numbers
  (6 open orders, $202.00 revenue today), alerts list the seeded slow order (Bar-1, 38 min)
- SPA served at `/`, client-route fallback works, `/api/nope` stays JSON

### What I corrected

The first smoke run failed on seed because of the void-ordering bug above; I did not mark the
backend done until the seed, server, and every endpoint answered correctly against the *real*
database, not just the test harness.
