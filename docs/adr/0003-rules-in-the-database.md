# The database guards the rules: lifecycle, totals and immutable history live in Postgres

Role-based access lives in the API (it needs the request's session), but every domain rule the brief spells out — legal order transitions, cancel-only-before-Preparing, void-with-reason, price snapshots, void-aware totals, and the append-only timeline — is enforced by database CHECK constraints, triggers, and transactions, with the API validating via zod first for clean 4xx messages.

**Rejected**: rules only in application code (any second client, seed script, or psql session could corrupt the record the brief says "cannot be rewritten"), and rules only in the database (users would get ugly 500s instead of explanatory messages — the brief requires a message explaining why a move was rejected).

**Consequences**: an illegal transition fails even from raw SQL; the timeline is literally un-rewritable (`BEFORE UPDATE OR DELETE` triggers raise); price snapshots mean later menu changes never mutate old orders; the trade-off is that the domain logic is split between two homes, documented per-rule in `docs/schema.md`.
