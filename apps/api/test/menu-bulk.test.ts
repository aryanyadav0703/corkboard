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

test('managers see the menu; archived items are hidden unless requested', async () => {
  const manager = h.as('manager@corkboard.dev');
  const all = await manager.get('/api/menu-items?includeArchived=true');
  assert.ok(all.body.length >= 6);

  const archive = await manager.patch(`/api/menu-items/${h.menu.risotto}`, { archived: true });
  assert.equal(archive.statusCode, 200);
  assert.equal(archive.body.archived, true);

  const active = await manager.get('/api/menu-items');
  assert.ok(!active.body.some((m: { id: string }) => m.id === h.menu.risotto));
  const withArchived = await manager.get('/api/menu-items?includeArchived=true');
  assert.ok(withArchived.body.some((m: { id: string }) => m.id === h.menu.risotto));
});

test('archiving an item hides it from ordering but old orders keep the snapshot', async () => {
  const ava = h.as('ava@corkboard.dev');
  const created = await ava.post('/api/orders', { tableNumber: 'T1', items: [{ menuItemId: h.menu.burger, quantity: 2 }] });
  assert.equal(created.statusCode, 201);

  await h.as('manager@corkboard.dev').patch(`/api/menu-items/${h.menu.burger}`, { archived: true, priceCents: 2500 });

  const detail = await ava.get(`/api/orders/${created.body.id}`);
  const line = detail.body.lines[0];
  assert.equal(line.menuItemName, 'Cheeseburger');
  assert.equal(line.unitPriceCents, 1500, 'snapshot keeps the price at add time');
  assert.equal(detail.body.totalCents, 3000);
});

test('waiters cannot order an unavailable item', async () => {
  const manager = h.as('manager@corkboard.dev');
  await manager.patch(`/api/menu-items/${h.menu.espresso}`, { available: false });

  const res = await h.as('ava@corkboard.dev').post('/api/orders', {
    tableNumber: 'T2',
    items: [{ menuItemId: h.menu.espresso, quantity: 1 }],
  });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error.message, /unavailable/);
});

test('bulk update reports per item: valid ones succeed, invalid ones explain why', async () => {
  const manager = h.as('manager@corkboard.dev');
  const ghost = '00000000-0000-0000-0000-000000000000';

  const res = await manager.post('/api/menu-items/bulk', {
    itemIds: [h.menu.margherita, ghost],
    priceCents: 1999,
  });
  assert.equal(res.statusCode, 200);
  const byId = new Map<string, { ok: boolean; message?: string }>(
    res.body.results.map((r: { itemId: string; ok: boolean; message?: string }) => [r.itemId, r]),
  );
  assert.equal(byId.get(h.menu.margherita)!.ok, true);
  assert.equal(byId.get(ghost)!.ok, false);
  assert.match(byId.get(ghost)!.message!, /not found/);

  // the good item actually changed; the batch was not rolled back
  const menu = await manager.get('/api/menu-items');
  const marg = menu.body.find((m: { id: string }) => m.id === h.menu.margherita);
  assert.equal(marg.priceCents, 1999);
});

test('bulk update rejects a negative price without corrupting any item', async () => {
  const manager = h.as('manager@corkboard.dev');
  const res = await manager.post('/api/menu-items/bulk', {
    itemIds: [h.menu.water],
    priceCents: -500,
  });
  // zod rejects the whole request up front — a negative price is invalid input,
  // not a per-item condition; per-item failures are for missing/unknown items
  assert.equal(res.statusCode, 400);
});

test('bulk update can flip availability for many items in one action', async () => {
  const manager = h.as('manager@corkboard.dev');
  const res = await manager.post('/api/menu-items/bulk', {
    itemIds: [h.menu.margherita, h.menu.pepperoni, h.menu.burger],
    available: false,
  });
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.results.every((r: { ok: boolean }) => r.ok));
  const menu = await manager.get('/api/menu-items');
  for (const id of [h.menu.margherita, h.menu.pepperoni]) {
    assert.equal(menu.body.find((m: { id: string }) => m.id === id).available, false);
  }
});

test('waiters cannot touch the bulk endpoint (managers only)', async () => {
  const res = await h.as('ava@corkboard.dev').post('/api/menu-items/bulk', {
    itemIds: [h.menu.margherita],
    available: true,
  });
  assert.equal(res.statusCode, 403);
});
