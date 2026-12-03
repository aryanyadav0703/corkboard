# Host Postgres everywhere: PGlite for dev/test, Supabase for production

The brief leaves the stack open but demands a deployed URL, real seeded data, and zero connection strings in the repo. We chose one Postgres dialect for every environment — embedded PGlite (`@electric-sql/pglite`) for local dev and tests, hosted Postgres (Supabase/Render) in production — reached through a single adapter seam.

**Rejected**: SQLite for dev + Postgres in production (two SQL dialects, trigger/constraint drift, "works locally, breaks deployed"), and MongoDB (no triggers, no CHECK constraints — the lifecycle and immutable-history rules would live only in app code).

**Consequences**: dev/test run with zero setup and a fresh DB per test file; production is the same schema with triggers and transactional semantics. The cost is one runtime dependency (`node:fs` data dir) and accepting PGlite's single-connection model in dev.
