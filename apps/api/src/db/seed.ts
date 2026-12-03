import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { createDb } from './index.js';
import { migrate } from './migrate.js';
import type { Db } from './index.js';
import { config } from '../config.js';

/**
 * Demo seed — realistic enough to show the system working (SUBMISSION.md
 * requirement: "seeded with enough demo data to show the system doing
 * something"). Safe to re-run: it truncates and rebuilds.
 *
 * History is written through the real triggers with `app.seed_now` as the
 * clock override and `app.actor_id` as the actor, so the timeline of every
 * seeded order looks exactly like production traffic.
 */

const STAFF_PASSWORD = 'password123';

interface SeedStaff {
  id: string;
  name: string;
  email: string;
  role: 'manager' | 'waiter';
}

interface SeedItem {
  id: string;
  name: string;
  priceCents: number;
  available: boolean;
}

/** Deterministic PRNG so every re-seed produces the same restaurant. */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261203);
const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
const randInt = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));

const TABLES = [
  'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12',
  'Patio-1', 'Patio-2', 'Patio-3', 'Bar-1', 'Bar-2',
];

const STAFF: SeedStaff[] = [
  { id: randomUUID(), name: 'Rosa Marchetti', email: 'manager@corkboard.dev', role: 'manager' },
  { id: randomUUID(), name: 'Ava Thompson', email: 'ava@corkboard.dev', role: 'waiter' },
  { id: randomUUID(), name: 'Ben Okafor', email: 'ben@corkboard.dev', role: 'waiter' },
  { id: randomUUID(), name: 'Chloe Nguyen', email: 'chloe@corkboard.dev', role: 'waiter' },
];
const [manager, ...waiters] = STAFF;

const MENU: SeedItem[] = [
  { id: randomUUID(), name: 'Bruschetta', priceCents: 850, available: true },
  { id: randomUUID(), name: 'Garlic Bread', priceCents: 600, available: true },
  { id: randomUUID(), name: 'Crispy Calamari', priceCents: 1200, available: true },
  { id: randomUUID(), name: 'Margherita Pizza', priceCents: 1400, available: true },
  { id: randomUUID(), name: 'Pepperoni Pizza', priceCents: 1650, available: true },
  { id: randomUUID(), name: 'Mushroom Risotto', priceCents: 1800, available: true },
  { id: randomUUID(), name: 'Chicken Parmigiana', priceCents: 1950, available: true },
  { id: randomUUID(), name: 'Beef Lasagna', priceCents: 1750, available: true },
  { id: randomUUID(), name: 'Grilled Salmon', priceCents: 2200, available: true },
  { id: randomUUID(), name: 'Cheeseburger', priceCents: 1500, available: true },
  { id: randomUUID(), name: 'Truffle Fries', priceCents: 750, available: true },
  { id: randomUUID(), name: 'Side Salad', priceCents: 650, available: true },
  { id: randomUUID(), name: 'Tiramisu', priceCents: 900, available: true },
  { id: randomUUID(), name: 'Chocolate Lava Cake', priceCents: 950, available: true },
  { id: randomUUID(), name: 'Espresso', priceCents: 350, available: true },
  { id: randomUUID(), name: 'Sparkling Water', priceCents: 400, available: false }, // 86'd tonight
];

function minutesAgo(mins: number): Date {
  return new Date(Date.now() - mins * 60_000);
}

interface SeedLine {
  item: SeedItem;
  quantity: number;
  instructions?: string;
  void?: { reason: string; afterMin: number };
}

interface SeedOrderSpec {
  table: string;
  waiter: SeedStaff;
  placedAt: Date;
  final: 'served' | 'cancelled' | 'placed' | 'accepted' | 'preparing' | 'ready';
  lines: SeedLine[];
  archived?: boolean;
  collaborator?: SeedStaff;
  note?: { by: SeedStaff; body: string };
  acknowledgedAlertMinutesAgo?: number;
}

async function seedOrder(db: Db, spec: SeedOrderSpec): Promise<void> {
  const orderId = randomUUID();
  const t0 = spec.placedAt.getTime();

  // insert in Placed state, clock wound back to placement time
  await db.query(`SELECT set_config('app.seed_now', $1, true), set_config('app.actor_id', $2, true)`, [
    spec.placedAt.toISOString(),
    spec.waiter.id,
  ]);
  await db.query(
    `INSERT INTO orders (id, table_number, primary_waiter_id, placed_at) VALUES ($1, $2, $3, $4)`,
    [orderId, spec.table, spec.waiter.id, spec.placedAt],
  );

  let clockMin = 0;
  for (const line of spec.lines) {
    clockMin += randInt(1, 3);
    const at = new Date(t0 + clockMin * 60_000);
    await db.query(`SELECT set_config('app.seed_now', $1, true)`, [at.toISOString()]);
    await db.query(
      `INSERT INTO order_lines (id, order_id, menu_item_id, menu_item_name, unit_price_cents, quantity, instructions, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        randomUUID(),
        orderId,
        line.item.id,
        line.item.name,
        line.item.priceCents,
        line.quantity,
        line.instructions ?? null,
        at,
      ],
    );
  }

  if (spec.collaborator) {
    await db.query(
      `INSERT INTO order_collaborators (order_id, waiter_id, added_by) VALUES ($1, $2, $3)`,
      [orderId, spec.collaborator.id, spec.waiter.id],
    );
  }

  // voids must land while the order is still open — the DB forbids voiding
  // after Served/Cancelled, exactly like real service
  for (const line of spec.lines) {
    if (!line.void) continue;
    const at = new Date(t0 + line.void.afterMin * 60_000);
    await db.query(`SELECT set_config('app.seed_now', $1, true), set_config('app.actor_id', $2, true)`, [
      at.toISOString(),
      spec.waiter.id,
    ]);
    await db.query(
      `UPDATE order_lines l SET status = 'void', void_reason = $1
         FROM orders o WHERE l.order_id = o.id AND o.id = $2 AND l.menu_item_id = $3 AND l.status = 'active'`,
      [line.void.reason, orderId, line.item.id],
    );
  }

  // walk the real lifecycle to the final state — the status guard validates
  // every step and the timeline triggers record each one
  const chain: Array<'accepted' | 'preparing' | 'ready' | 'served' | 'cancelled'> =
    spec.final === 'cancelled'
      ? ['accepted', 'cancelled'] // cancelled orders here went past acceptance first
      : spec.final === 'served'
        ? ['accepted', 'preparing', 'ready', 'served']
        : spec.final === 'ready'
          ? ['accepted', 'preparing', 'ready']
          : spec.final === 'preparing'
            ? ['accepted', 'preparing']
            : spec.final === 'accepted'
              ? ['accepted']
              : [];

  for (const step of chain) {
    clockMin += randInt(2, 9);
    const at = new Date(t0 + clockMin * 60_000);
    const actor = step === 'served' ? spec.waiter.id : rand() < 0.25 ? manager.id : spec.waiter.id;
    await db.query(`SELECT set_config('app.seed_now', $1, true), set_config('app.actor_id', $2, true)`, [
      at.toISOString(),
      actor,
    ]);
    await db.query(`UPDATE orders SET status = $1 WHERE id = $2`, [step, orderId]);
  }

  if (spec.note) {
    const at = new Date(t0 + randInt(10, 30) * 60_000);
    await db.query(`SELECT set_config('app.seed_now', $1, true), set_config('app.actor_id', $2, true)`, [
      at.toISOString(),
      spec.note.by.id,
    ]);
    await db.query(`INSERT INTO order_events (order_id, kind, actor_id, data, created_at) VALUES ($1, 'note_added', $2, $3, $4)`, [
      orderId,
      spec.note.by.id,
      JSON.stringify({ note: spec.note.body }),
      at,
    ]);
  }

  if (spec.archived) {
    await db.query(`SELECT set_config('app.seed_now', $1, true), set_config('app.actor_id', $2, true)`, [
      new Date(t0 + 120 * 60_000).toISOString(),
      manager.id,
    ]);
    await db.query(`UPDATE orders SET archived = TRUE WHERE id = $1`, [orderId]);
  }

  if (spec.acknowledgedAlertMinutesAgo !== undefined) {
    await db.query(
      `UPDATE orders SET alert_acknowledged_at = now() - ($1 || ' minutes')::interval WHERE id = $2`,
      [String(spec.acknowledgedAlertMinutesAgo), orderId],
    );
  }
}

function randomLines(minCount: number, maxCount: number): SeedLine[] {
  const count = randInt(minCount, maxCount);
  const lines: SeedLine[] = [];
  for (let i = 0; i < count; i++) {
    const item = pick(MENU);
    const line: SeedLine = { item, quantity: rand() < 0.75 ? 1 : randInt(2, 3) };
    if (rand() < 0.12) line.instructions = pick(['no onions', 'extra spicy', 'gluten-free base', 'on the side', 'well done']);
    if (rand() < 0.08) line.void = { reason: pick(['customer changed mind', 'kitchen 86’d the item', 'wrong item sent out', 'spilled on the way']), afterMin: randInt(5, 20) };
    lines.push(line);
  }
  return lines;
}

async function run(): Promise<void> {
  const db = await createDb();
  await migrate(db);

  await db.transaction(async (tx) => {
    await tx.query(
      `TRUNCATE order_events, order_lines, order_collaborators, orders, sessions, menu_items, staff RESTART IDENTITY CASCADE`,
    );

    const hash = bcrypt.hashSync(STAFF_PASSWORD, 10);
    for (const s of STAFF) {
      await tx.query(`INSERT INTO staff (id, email, name, role, password_hash) VALUES ($1, $2, $3, $4, $5)`, [
        s.id,
        s.email,
        s.name,
        s.role,
        hash,
      ]);
    }
    for (const item of MENU) {
      await tx.query(`INSERT INTO menu_items (id, name, price_cents, available) VALUES ($1, $2, $3, $4)`, [
        item.id,
        item.name,
        item.priceCents,
        item.available,
      ]);
    }

    /* ---------------- 14 days of history ---------------- */
    for (let daysAgo = config.seedDays; daysAgo >= 1; daysAgo--) {
      const perDay = randInt(6, 9);
      for (let i = 0; i < perDay; i++) {
        const lunchOrDinner = rand() < 0.5 ? randInt(12, 14) : randInt(18, 21);
        const placed = new Date(Date.now() - daysAgo * 24 * 3600_000);
        placed.setUTCHours(lunchOrDinner, randInt(0, 55), 0, 0);
        await seedOrder(tx, {
          table: pick(TABLES),
          waiter: pick(waiters),
          placedAt: placed,
          final: rand() < 0.06 ? 'cancelled' : 'served',
          lines: randomLines(1, 4),
          archived: daysAgo > 2 && rand() < 0.35, // older served orders mostly archived
        });
      }
    }

    /* ---------------- today: the live floor ---------------- */
    const today: SeedOrderSpec[] = [
      // served earlier today — revenue for the dashboard
      ...Array.from({ length: 5 }, (_, i) => ({
        table: pick(TABLES),
        waiter: pick(waiters),
        placedAt: minutesAgo(300 - i * 45),
        final: 'served' as const,
        lines: randomLines(2, 4),
      })),
      // fresh, healthy orders in flight
      { table: 'T3', waiter: waiters[0], placedAt: minutesAgo(6), final: 'placed', lines: randomLines(1, 2) },
      { table: 'T7', waiter: waiters[1], placedAt: minutesAgo(9), final: 'accepted', lines: randomLines(2, 3) },
      { table: 'Patio-2', waiter: waiters[2], placedAt: minutesAgo(14), final: 'preparing', lines: randomLines(2, 3) },
      // slow orders — these drive the alerts area (threshold 15 min)
      {
        table: 'T9', waiter: waiters[0], placedAt: minutesAgo(24), final: 'preparing', lines: randomLines(2, 4),
        note: { by: waiters[0], body: 'Kitchen backed up on risotto — table warned.' },
      },
      {
        table: 'Bar-1', waiter: waiters[1], placedAt: minutesAgo(38), final: 'accepted', lines: randomLines(1, 2),
        collaborator: waiters[2],
      },
      // acknowledged 3 minutes ago → suppressed for now, will reappear in ~7 min
      {
        table: 'Patio-3', waiter: waiters[2], placedAt: minutesAgo(45), final: 'preparing', lines: randomLines(2, 3),
        acknowledgedAlertMinutesAgo: 3,
      },
      // one cancelled today with a voided line to show in the timeline
      {
        table: 'T11', waiter: waiters[1], placedAt: minutesAgo(120), final: 'cancelled', lines: randomLines(1, 2),
        archived: true,
      },
    ];
    for (const spec of today) await seedOrder(tx, spec);
  });

  await db.close();
  console.log(`seeded ${STAFF.length} staff, ${MENU.length} menu items, and ${config.seedDays + 1} days of orders`);
  console.log(`login: manager@corkboard.dev / ${STAFF_PASSWORD} (also ava/ben/chloe @corkboard.dev)`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
