# Architecture

How the thing is put together, in my own words.

## The moving pieces, and how they talk to each other

Three packages in one TypeScript monorepo:

- **`packages/shared`** — the single vocabulary. The order lifecycle rules (which transitions are
  legal, when a cancel is allowed, what "open" means), the zod request schemas, and every DTO that
  crosses the wire. Both the API and the web app import this package, so when the server rejects a
  move the UI already knew it was illegal — they're reading from the same book.
- **`apps/api`** — a Fastify server that owns everything: cookie sessions, role checks, and all the
  SQL. It talks to Postgres through one tiny seam (the `Db` interface: `query`, `exec`,
  `transaction`, `setConfig`) with two adapters — an embedded PGlite database for dev/tests and a
  node-postgres pool for production.
- **`apps/web`** — a React SPA. Plain `fetch` with same-origin cookies, no client state library —
  the server is the source of truth, the UI just renders it and offers the actions the server will
  actually accept.

The rule I kept: **the server says what's legal; the database makes it certain.** The UI hides
buttons you're not allowed to use (a waiter never sees "add menu item"), but if you somehow sent
the request anyway, the API rejects it with 403, and if the API somehow had a bug, the database
triggers still reject it. Three layers, one story.

## Where each piece runs

Locally: Vite dev server on `:5173` proxying `/api` to Fastify on `:3000`, embedded PGlite on disk.

Deployed: **one service**. The Fastify server serves the built SPA from `apps/web/dist` with an
SPA fallback (`/orders` returns `index.html`, `/api/nope` returns a JSON 404), and talks to a
hosted Postgres (Supabase) over `DATABASE_URL`. One URL, no CORS configuration, cookies stay
same-origin without any `SameSite=None` gymnastics. The brief suggested Render + Vercel as an
option, but one service is strictly simpler to deploy and reason about — I took the option, not
the prescription.

## The request path for one representative action: a waiter voids a line

1. On the order page, the waiter clicks **void** on a line. The UI opens an inline form that
   *requires* a reason (the UI knows this from the same domain rules the server enforces).
2. `POST /api/orders/:id/lines/:lineId/void` with `{ reason }`. The cookie session middleware loads
   the staff member; the route checks role *and* order-level access — primary waiter, collaborator,
   or manager (a stranger waiter gets 403 here).
3. zod validates the reason is non-empty (empty → 400 with a message).
4. Inside `withActor(...)` — a transaction carrying `app.actor_id` — the line is updated.
   The `order_lines_update_guard` trigger checks it's only the status+reason changing, that the
   order is still open, and the reason is non-empty. The `order_lines_event_void` trigger writes a
   `line_voided` event to the timeline, stamped with the actor.
5. The route re-reads the full order detail; the running total in that query already excludes the
   voided line. Response comes back, the UI re-renders with the struck-through line, the new
   total, and the new timeline row.

Everything the brief asked for on that path — reason required, record kept, total drops, timeline
appended, waiter can't touch someone else's order — happened in one request, and each guarantee
came from a different layer.

## What I decided *not* to build

- **WebSockets / live push.** The alerts badge polls every 30s and the orders page refetches on
  focus. A restaurant floor with a handful of staff doesn't need a realtime bus, and polling works
  on free tiers that sleep.
- **A kitchen display screen** (stretch idea). Out of scope once the ten goals were done.
- **Roles beyond manager/waiter.** The brief needs exactly two; a role table would be ceremony.
- **Refresh-token rotation, CSRF tokens, password reset.** Cookie sessions are `HttpOnly`,
  `SameSite=Lax`, and `secure` in production; there's no public signup — managers seed accounts —
  so the classic CSRF target (state-changing forms from other origins) is covered by SameSite
  alone. I'd add rotation before real money rode on this.
- **An ORM.** The rules live in SQL triggers and CHECKs anyway; drizzle/Prisma would have been a
  second place describing the same tables. Raw parameterized SQL in small route files kept one
  source of truth.
- **Docker.** `npm install && npm run seed && npm run dev:api` is genuinely all it takes locally,
  and Render takes npm directly.
