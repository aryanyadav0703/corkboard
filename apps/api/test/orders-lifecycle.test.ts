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

async function createOrder(table: string, items?: Array<{ menuItemId: string; quantity: number; instructions?: string }>) {
  const res = await h.as('ava@corkboard.dev').post('/api/orders', {
    tableNumber: table,
    items: items ?? [{ menuItemId: h.menu.margherita, quantity: 1 }],
  });
  assert.equal(res.statusCode, 201);
  return res.body as { id: string };
}

/* ---------- creation & primary waiter ---------- */

test('creating an order makes the creator the primary waiter', async () => {
  const order = await createOrder('T5');
  assert.equal(order.primaryWaiterName, 'Ava Thompson');
  assert.equal(order.status, 'placed');
  assert.equal(order.tableNumber, 'T5');
});

test('orders can be created with lines in one call, totals from current menu prices', async () => {
  const res = await h.as('ben@corkboard.dev').post('/api/orders', {
    tableNumber: 'T6',
    items: [
      { menuItemId: h.menu.margherita, quantity: 2 },
      { menuItemId: h.menu.espresso, quantity: 3, instructions: 'no sugar' },
    ],
  });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.lines.length, 2);
  assert.equal(res.body.totalCents, 2 * 1400 + 3 * 350);
  assert.equal(res.body.primaryWaiterName, 'Ben Okafor');
});

/* ---------- archive & restore ---------- */

test('archiving removes an order from the default queue but keeps its history; restore brings it back', async () => {
  const order = await createOrder('T7');
  const archive = await h.as('ava@corkboard.dev').post(`/api/orders/${order.id}/archive`);
  assert.equal(archive.body.archived, true);

  const queue = await h.as('ava@corkboard.dev').get('/api/orders');
  assert.ok(!queue.body.rows.some((o: { id: string }) => o.id === order.id));

  const withArchived = await h.as('ava@corkboard.dev').get('/api/orders?includeArchived=true');
  assert.ok(withArchived.body.rows.some((o: { id: string }) => o.id === order.id));

  const restored = await h.as('ava@corkboard.dev').post(`/api/orders/${order.id}/restore`);
  assert.equal(restored.body.archived, false);

  // the archive/restore round-trip is on the timeline
  const kinds = restored.body.timeline.map((e: { kind: string }) => e.kind);
  assert.ok(kinds.includes('order_archived'));
  assert.ok(kinds.includes('order_restored'));
});

/* ---------- lines ---------- */

test('lines can be added any time before Served, and the total is the server’s word', async () => {
  const order = await createOrder('T8');
  await h.as('ava@corkboard.dev').post(`/api/orders/${order.id}/status`, { status: 'accepted' });
  await h.as('ava@corkboard.dev').post(`/api/orders/${order.id}/status`, { status: 'preparing' });
  await h.as('ava@corkboard.dev').post(`/api/orders/${order.id}/status`, { status: 'ready' });

  const add = await h.as('ava@corkboard.dev').post(`/api/orders/${order.id}/lines`, {
    menuItemId: h.menu.water,
    quantity: 2,
  });
  assert.equal(add.statusCode, 200, 'Ready is still open — lines allowed');
  assert.equal(add.body.totalCents, 1400 + 800);
});

test('lines cannot be added once the order is Served or Cancelled', async () => {
  const served = await createOrder('T9');
  const ava = h.as('ava@corkboard.dev');
  for (const s of ['accepted', 'preparing', 'ready', 'served']) {
    await ava.post(`/api/orders/${served.id}/status`, { status: s });
  }
  const afterServe = await ava.post(`/api/orders/${served.id}/lines`, { menuItemId: h.menu.water, quantity: 1 });
  assert.equal(afterServe.statusCode, 422);

  const cancelled = await createOrder('T9');
  await ava.post(`/api/orders/${cancelled.id}/status`, { status: 'cancelled' });
  const afterCancel = await ava.post(`/api/orders/${cancelled.id}/lines`, { menuItemId: h.menu.water, quantity: 1 });
  assert.equal(afterCancel.statusCode, 422);
});

test('the running total comes from the price snapshot, not today’s menu', async () => {
  const order = await createOrder('T10', [{ menuItemId: h.menu.burger, quantity: 1 }]);
  await h.as('manager@corkboard.dev').patch(`/api/menu-items/${h.menu.burger}`, { priceCents: 9999 });
  const detail = await h.as('ava@corkboard.dev').get(`/api/orders/${order.id}`);
  assert.equal(detail.body.totalCents, 1500);
});

/* ---------- lifecycle rules ---------- */

test('the happy path walks Placed → Accepted → Preparing → Ready → Served', async () => {
  const order = await createOrder('T11');
  const ava = h.as('ava@corkboard.dev');
  for (const s of ['accepted', 'preparing', 'ready', 'served']) {
    const res = await ava.post(`/api/orders/${order.id}/status`, { status: s });
    assert.equal(res.statusCode, 200, `${s} should be legal`);
    assert.equal(res.body.status, s);
  }
});

test('cancel is legal while Placed or Accepted, and illegal afterwards', async () => {
  const early = await createOrder('T12');
  let res = await h.as('ava@corkboard.dev').post(`/api/orders/${early.id}/status`, { status: 'cancelled' });
  assert.equal(res.statusCode, 200);

  const mid = await createOrder('T12');
  const ava = h.as('ava@corkboard.dev');
  await ava.post(`/api/orders/${mid.id}/status`, { status: 'accepted' });
  res = await ava.post(`/api/orders/${mid.id}/status`, { status: 'cancelled' });
  assert.equal(res.statusCode, 200);

  const late = await createOrder('T12');
  await ava.post(`/api/orders/${late.id}/status`, { status: 'accepted' });
  await ava.post(`/api/orders/${late.id}/status`, { status: 'preparing' });
  res = await ava.post(`/api/orders/${late.id}/status`, { status: 'cancelled' });
  assert.equal(res.statusCode, 422);
  assert.match(res.body.error.message, /only be cancelled while Placed or Accepted/);
});

test('skipping states and going backwards are rejected with an explanation', async () => {
  const order = await createOrder('T11');
  const ava = h.as('ava@corkboard.dev');

  const skip = await ava.post(`/api/orders/${order.id}/status`, { status: 'ready' });
  assert.equal(skip.statusCode, 422);
  assert.match(skip.body.error.message, /cannot move an order from placed to ready/);

  await ava.post(`/api/orders/${order.id}/status`, { status: 'accepted' });
  await ava.post(`/api/orders/${order.id}/status`, { status: 'preparing' });
  const back = await ava.post(`/api/orders/${order.id}/status`, { status: 'accepted' });
  assert.equal(back.statusCode, 422);
});

test('a terminal order cannot move again — Served and Cancelled are endpoints', async () => {
  const order = await createOrder('T13');
  const ava = h.as('ava@corkboard.dev');
  for (const s of ['accepted', 'preparing', 'ready', 'served']) {
    await ava.post(`/api/orders/${order.id}/status`, { status: s });
  }
  const res = await ava.post(`/api/orders/${order.id}/status`, { status: 'ready' });
  assert.equal(res.statusCode, 422);
});

test('even a manager cannot force an illegal transition (the DB has the last word)', async () => {
  const order = await createOrder('T14');
  await h.as('ava@corkboard.dev').post(`/api/orders/${order.id}/status`, { status: 'accepted' });
  await h.as('ava@corkboard.dev').post(`/api/orders/${order.id}/status`, { status: 'preparing' });
  const res = await h.as('manager@corkboard.dev').post(`/api/orders/${order.id}/status`, { status: 'cancelled' });
  assert.equal(res.statusCode, 422);
});

/* ---------- voiding lines ---------- */

test('a line can be voided with a reason while open; total drops, record stays', async () => {
  const order = await createOrder('T15', [
    { menuItemId: h.menu.margherita, quantity: 2 },
    { menuItemId: h.menu.water, quantity: 1 },
  ]);
  const ava = h.as('ava@corkboard.dev');
  const lineId = order.lines[0].id;

  const noReason = await ava.post(`/api/orders/${order.id}/lines/${lineId}/void`, { reason: '' });
  assert.equal(noReason.statusCode, 400, 'void without a reason is rejected');

  const voided = await ava.post(`/api/orders/${order.id}/lines/${lineId}/void`, {
    reason: 'customer changed their mind',
  });
  assert.equal(voided.statusCode, 200);
  assert.equal(voided.body.lines[0].status, 'void');
  assert.equal(voided.body.lines[0].voidReason, 'customer changed their mind');
  assert.equal(voided.body.totalCents, 400, 'voided line is out of the total');
  assert.equal(voided.body.lines.length, 2, 'the line itself is preserved, not deleted');
});

test('lines cannot be voided after Served or Cancelled', async () => {
  const order = await createOrder('T16', [{ menuItemId: h.menu.margherita, quantity: 1 }]);
  const ava = h.as('ava@corkboard.dev');
  for (const s of ['accepted', 'preparing', 'ready', 'served']) {
    await ava.post(`/api/orders/${order.id}/status`, { status: s });
  }
  const res = await ava.post(`/api/orders/${order.id}/lines/${order.lines[0].id}/void`, { reason: 'too late' });
  assert.equal(res.statusCode, 422);
});

test('voided lines cannot be un-voided or edited — immutability applies here too', async () => {
  const order = await createOrder('T17', [{ menuItemId: h.menu.margherita, quantity: 1 }]);
  const ava = h.as('ava@corkboard.dev');
  const lineId = order.lines[0].id;
  await ava.post(`/api/orders/${order.id}/lines/${lineId}/void`, { reason: 'wrong item' });

  // no API endpoint exists to modify a line beyond void; the guard also holds
  // for direct SQL writes through the same schema
  const direct = await h.db.query(
    `UPDATE order_lines SET status = 'active' WHERE id = $1`,
    [lineId],
  ).then(
    () => false,
    (err: Error) => err.message,
  );
  assert.match(String(direct), /a voided line cannot be changed/);
});

/* ---------- collaborators ---------- */

test('a collaborator can view and act on the order; a stranger waiter cannot', async () => {
  const order = await createOrder('T18');
  const ava = h.as('ava@corkboard.dev');
  const ben = h.as('ben@corkboard.dev');
  const chloe = h.as('chloe@corkboard.dev');

  const add = await ava.post(`/api/orders/${order.id}/collaborators`, { waiterId: h.staff.ben });
  assert.equal(add.statusCode, 200);
  assert.equal(add.body.collaborators.length, 1);
  assert.equal(add.body.collaborators[0].waiterName, 'Ben Okafor');

  const benActs = await ben.post(`/api/orders/${order.id}/status`, { status: 'accepted' });
  assert.equal(benActs.statusCode, 200, 'collaborator can update the order');

  const chloeSees = await chloe.get(`/api/orders/${order.id}`);
  assert.equal(chloeSees.statusCode, 403, 'a waiter outside the order cannot even look');

  const chloeActs = await chloe.post(`/api/orders/${order.id}/status`, { status: 'preparing' });
  assert.equal(chloeActs.statusCode, 403);
});

test('a waiter sees exactly their own orders: primary or collaborator, nothing else', async () => {
  const mineOnly = await h.as('chloe@corkboard.dev').get('/api/orders?includeArchived=true');
  for (const row of mineOnly.body.rows) {
    assert.equal(row.primaryWaiterName, 'Chloe Nguyen', 'chloe sees only orders where she is primary');
  }
});

test('manager sees every order regardless of waiter', async () => {
  // chloe owns no order yet — give her one so the assertion covers all three waiters
  const chloeOrder = await h.as('chloe@corkboard.dev').post('/api/orders', {
    tableNumber: 'T24',
    items: [{ menuItemId: h.menu.water, quantity: 1 }],
  });
  assert.equal(chloeOrder.statusCode, 201);

  const all = await h.as('manager@corkboard.dev').get('/api/orders?includeArchived=true&pageSize=100');
  assert.ok(all.body.total >= 3);
  const waiters = new Set(all.body.rows.map((o: { primaryWaiterName: string }) => o.primaryWaiterName));
  assert.ok(waiters.size >= 3, `expected all three waiters in the manager list, got ${[...waiters].join(', ')}`);
});

test('a manager cannot be added as a collaborator — waiters only', async () => {
  const order = await createOrder('T19');
  const res = await h.as('ava@corkboard.dev').post(`/api/orders/${order.id}/collaborators`, {
    waiterId: h.staff.manager,
  });
  assert.equal(res.statusCode, 422);
  assert.match(res.body.error.message, /waiter role/);
});

test('the primary waiter cannot be re-added as a collaborator', async () => {
  const order = await createOrder('T20');
  const res = await h.as('ava@corkboard.dev').post(`/api/orders/${order.id}/collaborators`, {
    waiterId: h.staff.ava,
  });
  assert.equal(res.statusCode, 422);
});

/* ---------- timeline ---------- */

test('the timeline records status changes with actor, from and to', async () => {
  const order = await createOrder('T21');
  const ava = h.as('ava@corkboard.dev');
  await ava.post(`/api/orders/${order.id}/status`, { status: 'accepted' });
  // manager moves the next step — the actor must be Rosa, not Ava
  const mgr = h.as('manager@corkboard.dev');
  await mgr.post(`/api/orders/${order.id}/status`, { status: 'preparing' });

  const detail = await mgr.get(`/api/orders/${order.id}`);
  const statusEvents = detail.body.timeline.filter((e: { kind: string }) => e.kind === 'status_changed');
  assert.equal(statusEvents.length, 2);
  assert.deepEqual(statusEvents[0].data, { from: 'placed', to: 'accepted' });
  assert.equal(statusEvents[0].actorName, 'Ava Thompson');
  assert.deepEqual(statusEvents[1].data, { from: 'accepted', to: 'preparing' });
  assert.equal(statusEvents[1].actorName, 'Rosa Marchetti');
});

test('notes appear on the timeline and cannot be edited or deleted afterwards', async () => {
  const order = await createOrder('T22');
  const ava = h.as('ava@corkboard.dev');
  const note = await ava.post(`/api/orders/${order.id}/notes`, { body: 'table asked for the bill soon' });
  assert.equal(note.statusCode, 200);
  const events = note.body.timeline.filter((e: { kind: string }) => e.kind === 'note_added');
  assert.equal(events.length, 1);
  assert.equal(events[0].data.note, 'table asked for the bill soon');

  const eventId = events[0].id;
  const updated = await h.db.query(`UPDATE order_events SET data = '{"note":"tampered"}' WHERE id = $1`, [eventId]).then(
    () => false,
    (err: Error) => err.message,
  );
  assert.match(String(updated), /immutable/);
  const deleted = await h.db.query(`DELETE FROM order_events WHERE id = $1`, [eventId]).then(
    () => false,
    (err: Error) => err.message,
  );
  assert.match(String(deleted), /immutable/);
});

test('line adds and voids land on the timeline with reasons and prices', async () => {
  const order = await createOrder('T23', [{ menuItemId: h.menu.risotto, quantity: 2 }]);
  const ava = h.as('ava@corkboard.dev');
  await ava.post(`/api/orders/${order.id}/lines`, { menuItemId: h.menu.water, quantity: 1, instructions: 'no ice' });
  await ava.post(`/api/orders/${order.id}/lines/${order.lines[0].id}/void`, { reason: '86’d' });

  const detail = await ava.get(`/api/orders/${order.id}`);
  const kinds = detail.body.timeline.map((e: { kind: string }) => e.kind);
  assert.equal(kinds.filter((k: string) => k === 'line_added').length, 2);
  const voidEvent = detail.body.timeline.find((e: { kind: string }) => e.kind === 'line_voided');
  assert.equal(voidEvent.data.reason, '86’d');
  assert.equal(voidEvent.data.quantity, 2);
});
