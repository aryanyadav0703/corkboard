# Corkboard 📋

One system for a restaurant's orders — managers keep the menu and prices true, waiters place and
track orders from table to kitchen to table, and anybody can see which orders have been sitting too
long without walking back to the kitchen. It replaces the paper tickets on the corkboard.

**Assignment 09 — Restaurant Orders.** All ten goals are implemented and tested end to end.

## Quick start (local)

```bash
npm install
npm run seed     # creates an embedded Postgres (PGlite) with 15 days of realistic history
npm run dev:api  # Fastify on http://localhost:3000 (migrates + serves the built web app)
npm run dev:web  # Vite dev server on http://localhost:5173 (proxies /api to :3000)
```

Then open http://localhost:5173 and sign in:

| Role | Email | Password |
|------|-------|----------|
| Manager | `manager@corkboard.dev` | `password123` |
| Waiter | `ava@corkboard.dev` | `password123` |
| Waiter | `ben@corkboard.dev` | `password123` |
| Waiter | `chloe@corkboard.dev` | `password123` |

No local Postgres needed — dev and tests run on an embedded PGlite database
(`apps/api/data/pglite`, gitignored). Everything is the same SQL that runs in production.

## Tests

```bash
npm test        # 58 tests across 5 slices (auth/RBAC, menu+bulk, lifecycle, search/export, dashboard/alerts)
npm run typecheck
npm run build   # shared → api → web
```

Tests run against a fresh in-memory PGlite per file, through the real HTTP layer (Fastify `inject`)
— the same schema, triggers and rules that run in production.

## Stack

| Layer | What | Why |
|-------|------|-----|
| Frontend | React 19 + Vite + Tailwind 4 + Recharts | fast, small, and the charts come free |
| Backend | Fastify 5 (TypeScript) | small, fast, schema-first errors |
| Database | Postgres — PGlite embedded locally, hosted Postgres in production | one dialect everywhere; triggers carry the domain rules |
| Auth | cookie sessions + bcrypt | simple, server-enforced roles |

## The rules live in the database

The interesting part of this codebase isn't the React app — it's [`apps/api/src/db/schema.sql`](apps/api/src/db/schema.sql):

- the order lifecycle (`Placed → Accepted → Preparing → Ready → Served`, cancel only before
  Preparing) is enforced by a trigger, so an illegal move fails even from raw SQL;
- voiding a line requires a reason, works only while the order is open, and the line is marked —
  never deleted; totals are computed excluding voided lines;
- order lines snapshot the menu item's price when added, so later price changes never mutate
  existing orders;
- the timeline table has `BEFORE UPDATE OR DELETE` triggers that raise — history physically cannot
  be rewritten, not even by a manager.

See `docs/decisions.md` and `docs/schema.md` for the reasoning.

## Deploying (free tiers)

1. **Database** — create a hosted Postgres (e.g. Supabase → connection string).
2. **Server** — deploy `apps/api` to Render:
   - build: `npm ci && npm run build`
   - start: `npm start`
   - env: `DATABASE_URL=<your hosted postgres url>`, `NODE_ENV=production`
3. **Seed production** — from your machine: `DATABASE_URL=<url> npm run seed -w apps/api`
4. Open the Render URL — the API serves the built SPA from the same service, so there is one URL,
   no CORS, and cookies stay same-origin.

Details in [`docs/architecture.md`](docs/architecture.md).

## Project layout

```
packages/shared     domain rules, zod schemas, DTOs — one vocabulary for API + web
apps/api            Fastify server, Postgres schema + triggers, seed, 58 tests
apps/web            React SPA (dashboard, orders, order detail, menu, alerts)
docs/               architecture / schema / plan / decisions / ai-prompts + ADRs
CONTEXT.md          the domain glossary (what we call things and why)
```
# corkboard
