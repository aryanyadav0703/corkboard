# Schema

Table by table, and where the line between "database enforces it" and "app enforces it" sits.

## Tables

**`staff`** — `id TEXT PK`, `email TEXT UNIQUE`, `name TEXT`, `role TEXT CHECK (role IN ('manager','waiter'))`,
`password_hash TEXT`, `created_at TIMESTAMPTZ`. Money of the whole system: whoever has a row here can sign in.

**`sessions`** — `token TEXT PK` (32 random bytes hex), `staff_id → staff`, `created_at`, `expires_at TIMESTAMPTZ`.
Logout deletes the row; expiry makes the lookup (`expires_at > now()`) self-cleaning.

**`menu_items`** — `id`, `name`, `price_cents INTEGER CHECK (>= 0)`, `available BOOLEAN`,
`archived BOOLEAN`, `created_at`, `updated_at` (maintained by the `cb_touch` trigger).
Partial unique index: `lower(btrim(name))` unique **WHERE NOT archived** — you can retire a dish
and later bring back a new dish with the same name, but two live items can't collide.

**`orders`** — `id`, `table_number TEXT` (trimmed text, 1–20 chars, so `Patio-2` and `Bar-1` are
first-class alongside `T7`), `status TEXT CHECK` in the six states, `primary_waiter_id → staff`,
`archived BOOLEAN`, `alert_acknowledged_at TIMESTAMPTZ`, plus the denormalised `placed_at`,
`accepted_at`, `preparing_at`, `ready_at`, `served_at`, `cancelled_at`, and `updated_at`.
Indexes: `placed_at DESC` (default sort), `status WHERE NOT archived` (the live queue),
`primary_waiter_id`.

**`order_lines`** — `id`, `seq BIGINT IDENTITY` (added after a real bug, see decisions),
`order_id → orders CASCADE`, `menu_item_id → menu_items`, `menu_item_name TEXT` and
`unit_price_cents INTEGER` — **snapshotted at add time** — `quantity CHECK 1..50`, `instructions`,
`status CHECK ('active','void')`, `void_reason`, `created_at`. The `line_void_needs_reason` CHECK
makes "void without a reason" unwritable at the column level.

**`order_collaborators`** — `order_id`, `waiter_id`, `added_by`, `added_at`, PK `(order_id, waiter_id)`.
An insert-guard trigger additionally refuses managers, the primary waiter themselves, and archived orders.

**`order_events`** — the timeline. `id BIGINT IDENTITY PK`, `order_id → orders CASCADE`, `kind CHECK`
in the eight event kinds, `actor_id → staff` (nullable — trigger-stamped), `data JSONB` (from/to,
quantity, reason…), `created_at`. **Append-only**: a `BEFORE UPDATE OR DELETE` trigger raises on
any attempt, so "history you cannot rewrite" is enforced by the database, not by hoping nobody
writes an endpoint for it.

## One-to-many vs many-to-many

- staff → orders: **one-to-many** (each order has exactly one primary waiter).
- orders → order_lines: **one-to-many** (every line belongs to exactly one order).
- orders ↔ waiters (as collaborators): **many-to-many**, resolved by `order_collaborators`.
- orders → order_events: **one-to-many**.
- menu_items → order_lines: **one-to-many by reference** — but note the snapshot means a line is
  deliberately *not* live-joined to its item; deleting (hard) a menu item would break the FK, which
  is why archiving is the only supported "removal".

## Which constraints live in the database vs the application

**Database**: every rule the brief spelled out with a "what happens on an illegal move" —
lifecycle transitions (`cb_order_status_guard`, mirroring the shared `LEGAL_TRANSITIONS` map),
cancel-only-before-Preparing, void-requires-reason, lines immutable except for voiding,
collaborator eligibility, the timeline's append-only-ness, money as integer cents, quantity bounds,
unique active menu names. If a second client ever talked to this database, it couldn't corrupt the
record even by accident.

**Application**: role-based access (needs the request's session), "waiters see only their own
orders" scoping in every list query, validation for *clean errors* (zod turns bad input into a 400
with a helpful message before the database would give a 500-ish failure), and business lookups
like "that menu item doesn't exist" as a 400 instead of an FK error.

The line I drew: **permissions are app-side because they need the request; invariants are
database-side because they don't.**

## What I deliberately denormalised

1. **Status timestamps on `orders`.** The timeline is the source of truth for "when did it move";
   the six timestamp columns are the query-friendly copy. Dashboard and alerts would otherwise
   join `order_events` and pivot JSON for every request. The status-guard trigger keeps them in
   sync in the same statement, so they can't drift.
2. **`menu_item_name` + `unit_price_cents` on each line.** This is the price snapshot the brief
   demands — totals must survive menu edits. Name is snapshotted alongside so a renamed dish
   doesn't rewrite yesterday's ticket either.

## What would break first at 100x the data

- The **`minutesOpen` / alerts predicate** — computed per row at read time over *all* matching
  orders, no index can serve it directly. At one restaurant's volume it's free; at 100x I'd add a
  partial index on `(placed_at) WHERE status IN ('placed','accepted','preparing')` and cap the scan.
- **The void-aware total** is a correlated subquery per order row in list queries — fine at
  hundreds of orders per page-load, a real cost at 100x. I'd denormalise `total_cents` onto
  `orders` maintained by a line-trigger, exactly like the status timestamps.
- **`order_events` grows fastest** (several events per order). Pagination of the timeline is
  unbounded (`ORDER BY id` no LIMIT) — fine for a ticket with ~30 events, needs a window at 100x.
- The **`count(*)` for the total** in the orders list does a second pass — needs the same partial
  indexes to stay parallel-safe.
- Nothing about the *shape* would break — no N+1s, everything parameterised — it's all read-path
  cost, and each item has an obvious next step.
