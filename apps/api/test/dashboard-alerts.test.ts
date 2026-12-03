import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, type Harness } from './helpers.js';

let h: Harness;
test.before(async () => {
  h = await setup();
});
test.after(async () => {
  await h.close();
});

async function makeSlow(table: string, minutesOpen: number, waiter: 'ava' | 'ben' | 'chloe' = 'ava') {
  const email = `${waiter}@corkboard.dev` as 'ava@corkboard.dev';
  const created = await h.as(email).post('/api/orders', {
    tableNumber: table,
    items: [{ menuItemId: h.menu.margherita, quantity: 1 }],
  });
  assert.equal(created.statusCode, 201);
  // wind the clock back — alerts are derived from timestamps (ADR-0004)
  await h.db.query(`UPDATE orders SET placed_at = now() - ($1 || ' minutes')::interval WHERE id = $2`, [
    String(minutesOpen),
    created.body.id,
  ]);
  return created.body.id as string;
}

async function alertTables(client: ReturnType<typeof h.as>): Promise<Set<string>> {
  const res = await client.get('/api/alerts');
  assert.equal(res.statusCode, 200);
  return new Set((res.body.items as Array<{ order: { tableNumber: string } }>).map((i) => i.order.tableNumber));
}

/* ---------- dashboard ---------- */

test('dashboard headline numbers reflect the floor', async () => {
  const before = await h.as('manager@corkboard.dev').get('/api/dashboard');
  assert.equal(before.statusCode, 200);

  // serve one fresh order end-to-end, keep another open
  const served = await h.as('ava@corkboard.dev').post('/api/orders', {
    tableNumber: 'D-1',
    items: [{ menuItemId: h.menu.margherita, quantity: 2 }, { menuItemId: h.menu.espresso, quantity: 1 }],
  });
  const ava = h.as('ava@corkboard.dev');
  for (const s of ['accepted', 'preparing', 'ready', 'served'] as const) {
    await ava.post(`/api/orders/${served.body.id}/status`, { status: s });
  }
  const open = await ava.post('/api/orders', {
    tableNumber: 'D-2',
    items: [{ menuItemId: h.menu.water, quantity: 1 }],
  });

  const after = await h.as('manager@corkboard.dev').get('/api/dashboard');
  assert.equal(after.body.openOrders, before.body.openOrders + 1, 'one order left open');
  assert.ok(after.body.servedToday >= 1);
  // revenue: margherita x2 (2800) + espresso (350) — void-aware totals in SQL
  assert.ok(after.body.revenueTodayCents >= 3150);

  assert.ok(after.body.byStatus['served'] >= 1);
  const avaRow = after.body.byWaiter.find((w: { waiterId: string }) => w.waiterId === h.staff.ava);
  assert.ok(avaRow, 'waiter breakdown includes ava');
  assert.ok(avaRow.servedToday >= 1);

  const days = after.body.servedPerDay;
  assert.equal(days.length, 14, 'exactly fourteen days of chart data');
  assert.ok(days[days.length - 1].served >= 1, 'today has a served count');
});

test('dashboard is available to waiters too (shared floor view)', async () => {
  const res = await h.as('ben@corkboard.dev').get('/api/dashboard');
  assert.equal(res.statusCode, 200);
  assert.equal(typeof res.body.openOrders, 'number');
});

/* ---------- slow-order alerts ---------- */

test('an order open past the threshold appears in alerts; fresh ones do not', async () => {
  const slow = await makeSlow('S-1', 30); // past the 15 min threshold
  await makeSlow('S-fresh', 2);

  const alerts = await alertTables(h.as('ava@corkboard.dev'));
  assert.ok(alerts.has('S-1'), 'slow order alerts');
  assert.ok(!alerts.has('S-fresh'), 'fresh order does not alert');
  void slow;
});

test('acknowledging clears the alert for that order', async () => {
  const slow = await makeSlow('S-2', 20);
  const ava = h.as('ava@corkboard.dev');

  assert.ok((await alertTables(ava)).has('S-2'));
  const ack = await ava.post(`/api/orders/${slow}/acknowledge-alert`);
  assert.equal(ack.statusCode, 204);
  assert.ok(!(await alertTables(ava)).has('S-2'), 'cleared after acknowledgement');
});

test('the alert returns when the order is still not Ready after the reappearance window', async () => {
  const slow = await makeSlow('S-3', 60);
  const ava = h.as('ava@corkboard.dev');
  await ava.post(`/api/orders/${slow}/acknowledge-alert`);
  assert.ok(!(await alertTables(ava)).has('S-3'), 'suppressed right after acknowledgement');

  // wind the acknowledgement back past the reappearance window (10 min)
  await h.db.query(`UPDATE orders SET alert_acknowledged_at = now() - ($1 || ' minutes')::interval WHERE id = $2`, [
    '11',
    slow,
  ]);
  assert.ok((await alertTables(ava)).has('S-3'), 'alert returns after the window');
});

test('reaching Ready retires the alert permanently — no reappearance', async () => {
  const slow = await makeSlow('S-4', 40, 'ben');
  const ava = h.as('ava@corkboard.dev');
  const ben = h.as('ben@corkboard.dev');

  assert.ok((await alertTables(ben)).has('S-4'));
  await ben.post(`/api/orders/${slow}/status`, { status: 'accepted' });
  await ben.post(`/api/orders/${slow}/status`, { status: 'preparing' });
  await ben.post(`/api/orders/${slow}/status`, { status: 'ready' });

  // even with a stale acknowledgement, a Ready order never re-alerts
  await h.db.query(`UPDATE orders SET alert_acknowledged_at = now() - interval '1 hour' WHERE id = $1`, [slow]);
  assert.ok(!(await alertTables(ben)).has('S-4'));
  void ava;
});

test('alerts are scoped: a waiter only sees slow alerts on their own orders', async () => {
  await makeSlow('S-5', 25, 'chloe');
  const ben = h.as('ben@corkboard.dev');
  const alerts = await alertTables(ben);
  assert.ok(!alerts.has('S-5'), 'ben cannot see chloe’s slow order');
  const manager = await alertTables(h.as('manager@corkboard.dev'));
  assert.ok(manager.has('S-5'), 'the manager sees every slow order');
});

test('a collaborator can acknowledge their shared order’s alert', async () => {
  const slow = await makeSlow('S-6', 22, 'ava');
  await h.as('ava@corkboard.dev').post(`/api/orders/${slow}/collaborators`, { waiterId: h.staff.ben });
  const res = await h.as('ben@corkboard.dev').post(`/api/orders/${slow}/acknowledge-alert`);
  assert.equal(res.statusCode, 204);
});

test('a stranger cannot acknowledge an order they cannot see', async () => {
  const slow = await makeSlow('S-7', 22, 'ava');
  const res = await h.as('chloe@corkboard.dev').post(`/api/orders/${slow}/acknowledge-alert`);
  assert.equal(res.statusCode, 403);
});

test('the alert count is part of the response for the nav badge', async () => {
  const res = await h.as('manager@corkboard.dev').get('/api/alerts');
  assert.equal(typeof res.body.count, 'number');
});
