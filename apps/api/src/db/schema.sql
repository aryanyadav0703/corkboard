-- Corkboard schema. One Postgres dialect runs in dev (PGlite), test (PGlite in-memory)
-- and production (hosted Postgres) — see docs/adr/0001.
--
-- Division of responsibility (docs/adr/0003):
--   * role-based *access* lives in the API (it needs the request session)
--   * every domain rule below lives here: lifecycle transitions, price snapshots,
--     void-with-reason, totals and the append-only timeline.
--
-- Conventions:
--   * money is INTEGER cents — never floats
--   * all timestamps timestamptz; connections run with TIME ZONE 'UTC', so
--     `x::date` grouping is deterministic across environments
--   * `app.actor_id` — transaction-local setting set by the API so timeline
--     triggers can stamp who acted
--   * `app.seed_now` — transaction-local clock override used by the seed
--     script to write realistic backdated history
--
-- The file is re-runnable: tables use IF NOT EXISTS, functions use
-- CREATE OR REPLACE, and every trigger is preceded by DROP TRIGGER IF EXISTS.

CREATE TABLE IF NOT EXISTS staff (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  role          TEXT NOT NULL CHECK (role IN ('manager', 'waiter')),
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  staff_id   TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_items (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  available   BOOLEAN NOT NULL DEFAULT TRUE,
  archived    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Two active items may not share a name; archived ones are exempt so a name
-- can be reused after retirement.
CREATE UNIQUE INDEX IF NOT EXISTS menu_items_active_name_key
  ON menu_items (lower(btrim(name))) WHERE NOT archived;

CREATE TABLE IF NOT EXISTS orders (
  id                    TEXT PRIMARY KEY,
  table_number          TEXT NOT NULL CHECK (char_length(btrim(table_number)) BETWEEN 1 AND 20),
  status                TEXT NOT NULL DEFAULT 'placed'
                          CHECK (status IN ('placed', 'accepted', 'preparing', 'ready', 'served', 'cancelled')),
  primary_waiter_id     TEXT NOT NULL REFERENCES staff(id),
  archived              BOOLEAN NOT NULL DEFAULT FALSE,
  alert_acknowledged_at TIMESTAMPTZ,
  -- denormalised status timestamps: the timeline is the source of truth, these
  -- make dashboard/analytics queries cheap (docs/schema.md)
  placed_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at           TIMESTAMPTZ,
  preparing_at          TIMESTAMPTZ,
  ready_at              TIMESTAMPTZ,
  served_at             TIMESTAMPTZ,
  cancelled_at          TIMESTAMPTZ,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS orders_placed_at_idx ON orders (placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status) WHERE NOT archived;
CREATE INDEX IF NOT EXISTS orders_primary_waiter_idx ON orders (primary_waiter_id);

CREATE TABLE IF NOT EXISTS order_lines (
  id               TEXT PRIMARY KEY,
  -- monotonic per-table sequence: created_at alone cannot order lines added in
  -- the same transaction (now() is transaction-start time), and the UUID id is random
  seq              BIGINT GENERATED ALWAYS AS IDENTITY,
  order_id         TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id     TEXT NOT NULL REFERENCES menu_items(id),
  -- price + name snapshotted at add-time (docs/adr/0003): later menu changes
  -- never mutate an existing order
  menu_item_name   TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  quantity         INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  instructions     TEXT,
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  void_reason      TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT line_void_needs_reason
    CHECK (status = 'active' OR (void_reason IS NOT NULL AND char_length(btrim(void_reason)) BETWEEN 1 AND 300))
);

CREATE INDEX IF NOT EXISTS order_lines_order_idx ON order_lines (order_id, seq);

CREATE TABLE IF NOT EXISTS order_collaborators (
  order_id  TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  waiter_id TEXT NOT NULL REFERENCES staff(id),
  added_by  TEXT REFERENCES staff(id),
  added_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, waiter_id)
);

CREATE TABLE IF NOT EXISTS order_events (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN (
    'status_changed', 'line_added', 'line_voided', 'collaborator_added',
    'note_added', 'order_archived', 'order_restored', 'alert_acknowledged')),
  actor_id   TEXT REFERENCES staff(id),
  data       JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS order_events_order_idx ON order_events (order_id, id);

-- =====================================================================
-- Helper: the "now"/"who" a trigger should stamp — overridable by the seed.
-- =====================================================================
CREATE OR REPLACE FUNCTION cb_now() RETURNS timestamptz AS $$
  SELECT COALESCE(NULLIF(current_setting('app.seed_now', TRUE), '')::timestamptz, now());
$$ LANGUAGE SQL;

CREATE OR REPLACE FUNCTION cb_actor() RETURNS text AS $$
  SELECT NULLIF(current_setting('app.actor_id', TRUE), '');
$$ LANGUAGE SQL;

-- =====================================================================
-- updated_at maintenance
-- =====================================================================
CREATE OR REPLACE FUNCTION cb_touch() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS menu_items_touch ON menu_items;
CREATE TRIGGER menu_items_touch BEFORE UPDATE ON menu_items
  FOR EACH ROW EXECUTE FUNCTION cb_touch();

DROP TRIGGER IF EXISTS orders_touch ON orders;
CREATE TRIGGER orders_touch BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION cb_touch();

-- =====================================================================
-- Order lifecycle: Placed → Accepted → Preparing → Ready → Served,
-- cancellable only while Placed/Accepted. Any other move raises with a
-- message the API surfaces verbatim (requirement 4).
-- Mirrors LEGAL_TRANSITIONS in packages/shared/src/order-rules.ts.
-- =====================================================================
CREATE OR REPLACE FUNCTION cb_order_status_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW; -- no-op writes are harmless
  END IF;
  IF NOT (
       (OLD.status = 'placed'    AND NEW.status IN ('accepted', 'cancelled'))
    OR (OLD.status = 'accepted'  AND NEW.status IN ('preparing', 'cancelled'))
    OR (OLD.status = 'preparing' AND NEW.status = 'ready')
    OR (OLD.status = 'ready'     AND NEW.status = 'served')
  ) THEN
    RAISE EXCEPTION 'cannot move order from % to %', OLD.status, NEW.status
      USING ERRCODE = 'CB001';
  END IF;
  CASE NEW.status
    WHEN 'accepted'  THEN NEW.accepted_at  := cb_now();
    WHEN 'preparing' THEN NEW.preparing_at := cb_now();
    WHEN 'ready'     THEN NEW.ready_at     := cb_now();
    WHEN 'served'    THEN NEW.served_at    := cb_now();
    WHEN 'cancelled' THEN NEW.cancelled_at := cb_now();
    ELSE NULL;
  END CASE;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS orders_status_guard ON orders;
CREATE TRIGGER orders_status_guard BEFORE UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION cb_order_status_guard();

-- =====================================================================
-- Timeline — written by triggers so it is complete no matter who mutates
-- the tables (API, seed, or a raw psql session). Requirement 9.
-- =====================================================================
CREATE OR REPLACE FUNCTION cb_order_event_status() RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO order_events (order_id, kind, actor_id, data, created_at)
    VALUES (NEW.id, 'status_changed', cb_actor(),
            jsonb_build_object('from', OLD.status, 'to', NEW.status), cb_now());
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS orders_event_status ON orders;
CREATE TRIGGER orders_event_status AFTER UPDATE OF status ON orders
  FOR EACH ROW EXECUTE FUNCTION cb_order_event_status();

CREATE OR REPLACE FUNCTION cb_order_event_flags() RETURNS trigger AS $$
BEGIN
  IF NEW.archived IS DISTINCT FROM OLD.archived THEN
    INSERT INTO order_events (order_id, kind, actor_id, data, created_at)
    VALUES (NEW.id, CASE WHEN NEW.archived THEN 'order_archived' ELSE 'order_restored' END,
            cb_actor(), '{}'::jsonb, cb_now());
  END IF;
  IF NEW.alert_acknowledged_at IS DISTINCT FROM OLD.alert_acknowledged_at
     AND NEW.alert_acknowledged_at IS NOT NULL THEN
    INSERT INTO order_events (order_id, kind, actor_id, data, created_at)
    VALUES (NEW.id, 'alert_acknowledged', cb_actor(), '{}'::jsonb, cb_now());
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS orders_event_flags ON orders;
CREATE TRIGGER orders_event_flags AFTER UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION cb_order_event_flags();

-- =====================================================================
-- Order lines
-- =====================================================================
CREATE OR REPLACE FUNCTION cb_line_insert_guard() RETURNS trigger AS $$
DECLARE ord orders;
BEGIN
  SELECT * INTO ord FROM orders WHERE id = NEW.order_id FOR UPDATE;
  IF ord.id IS NULL THEN
    RAISE EXCEPTION 'order % does not exist', NEW.order_id USING ERRCODE = 'CB001';
  END IF;
  IF ord.archived THEN
    RAISE EXCEPTION 'cannot add lines to an archived order' USING ERRCODE = 'CB001';
  END IF;
  IF ord.status IN ('served', 'cancelled') THEN
    RAISE EXCEPTION 'cannot add lines after an order is %', ord.status USING ERRCODE = 'CB001';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS order_lines_insert_guard ON order_lines;
CREATE TRIGGER order_lines_insert_guard BEFORE INSERT ON order_lines
  FOR EACH ROW EXECUTE FUNCTION cb_line_insert_guard();

CREATE OR REPLACE FUNCTION cb_line_event_insert() RETURNS trigger AS $$
BEGIN
  INSERT INTO order_events (order_id, kind, actor_id, data, created_at)
  VALUES (NEW.order_id, 'line_added', cb_actor(),
          jsonb_build_object('line_id', NEW.id, 'name', NEW.menu_item_name,
                             'quantity', NEW.quantity, 'unit_price_cents', NEW.unit_price_cents,
                             'instructions', NEW.instructions),
          cb_now());
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS order_lines_event_insert ON order_lines;
CREATE TRIGGER order_lines_event_insert AFTER INSERT ON order_lines
  FOR EACH ROW EXECUTE FUNCTION cb_line_event_insert();

-- Lines are immutable except for being voided (with a reason) while the
-- order is open. Every other column change is rejected.
CREATE OR REPLACE FUNCTION cb_line_update_guard() RETURNS trigger AS $$
DECLARE ord orders;
BEGIN
  IF NEW.order_id <> OLD.order_id
     OR NEW.seq <> OLD.seq
     OR NEW.menu_item_id <> OLD.menu_item_id
     OR NEW.menu_item_name <> OLD.menu_item_name
     OR NEW.unit_price_cents <> OLD.unit_price_cents
     OR NEW.quantity <> OLD.quantity
     OR NEW.instructions IS DISTINCT FROM OLD.instructions
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'order lines are immutable except for voiding' USING ERRCODE = 'CB001';
  END IF;

  IF OLD.status = 'void' THEN
    IF NEW.void_reason IS DISTINCT FROM OLD.void_reason OR NEW.status <> 'void' THEN
      RAISE EXCEPTION 'a voided line cannot be changed' USING ERRCODE = 'CB001';
    END IF;
  ELSIF OLD.status = 'active' AND NEW.status = 'void' THEN
    IF NEW.void_reason IS NULL OR btrim(NEW.void_reason) = '' THEN
      RAISE EXCEPTION 'voiding a line requires a reason' USING ERRCODE = 'CB001';
    END IF;
    SELECT * INTO ord FROM orders WHERE id = NEW.order_id FOR UPDATE;
    IF ord.archived THEN
      RAISE EXCEPTION 'cannot void a line on an archived order' USING ERRCODE = 'CB001';
    END IF;
    IF ord.status IN ('served', 'cancelled') THEN
      RAISE EXCEPTION 'cannot void a line after an order is %', ord.status USING ERRCODE = 'CB001';
    END IF;
  ELSE
    RAISE EXCEPTION 'line status can only change from active to void' USING ERRCODE = 'CB001';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS order_lines_update_guard ON order_lines;
CREATE TRIGGER order_lines_update_guard BEFORE UPDATE ON order_lines
  FOR EACH ROW EXECUTE FUNCTION cb_line_update_guard();

CREATE OR REPLACE FUNCTION cb_line_event_void() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'active' AND NEW.status = 'void' THEN
    INSERT INTO order_events (order_id, kind, actor_id, data, created_at)
    VALUES (NEW.order_id, 'line_voided', cb_actor(),
            jsonb_build_object('line_id', NEW.id, 'name', NEW.menu_item_name,
                               'quantity', NEW.quantity, 'reason', NEW.void_reason),
            cb_now());
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS order_lines_event_void ON order_lines;
CREATE TRIGGER order_lines_event_void AFTER UPDATE ON order_lines
  FOR EACH ROW EXECUTE FUNCTION cb_line_event_void();

-- =====================================================================
-- Collaborators: waiters only, never the primary waiter, open orders only.
-- =====================================================================
CREATE OR REPLACE FUNCTION cb_collaborator_guard() RETURNS trigger AS $$
DECLARE s staff; o orders;
BEGIN
  SELECT * INTO s FROM staff WHERE id = NEW.waiter_id;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'waiter % does not exist', NEW.waiter_id USING ERRCODE = 'CB001';
  END IF;
  IF s.role <> 'waiter' THEN
    RAISE EXCEPTION 'collaborators must have the waiter role' USING ERRCODE = 'CB001';
  END IF;
  SELECT * INTO o FROM orders WHERE id = NEW.order_id FOR UPDATE;
  IF NEW.waiter_id = o.primary_waiter_id THEN
    RAISE EXCEPTION 'the primary waiter already owns this order' USING ERRCODE = 'CB001';
  END IF;
  IF o.archived THEN
    RAISE EXCEPTION 'cannot add collaborators to an archived order' USING ERRCODE = 'CB001';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS order_collaborators_guard ON order_collaborators;
CREATE TRIGGER order_collaborators_guard BEFORE INSERT ON order_collaborators
  FOR EACH ROW EXECUTE FUNCTION cb_collaborator_guard();

CREATE OR REPLACE FUNCTION cb_collaborator_event() RETURNS trigger AS $$
DECLARE s staff;
BEGIN
  SELECT * INTO s FROM staff WHERE id = NEW.waiter_id;
  INSERT INTO order_events (order_id, kind, actor_id, data, created_at)
  VALUES (NEW.order_id, 'collaborator_added', cb_actor(),
          jsonb_build_object('waiter_id', NEW.waiter_id, 'waiter_name', s.name), cb_now());
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS order_collaborators_event ON order_collaborators;
CREATE TRIGGER order_collaborators_event AFTER INSERT ON order_collaborators
  FOR EACH ROW EXECUTE FUNCTION cb_collaborator_event();

-- =====================================================================
-- History you cannot rewrite: no UPDATE, no DELETE — not even by a manager,
-- not even by us. (TRUNCATE is the seed script's reset hatch; it bypasses
-- row triggers by design and is the only way out.)
-- =====================================================================
CREATE OR REPLACE FUNCTION cb_events_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'order timeline events are immutable' USING ERRCODE = 'CB002';
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS order_events_immutable ON order_events;
CREATE TRIGGER order_events_immutable BEFORE UPDATE OR DELETE ON order_events
  FOR EACH ROW EXECUTE FUNCTION cb_events_immutable();
