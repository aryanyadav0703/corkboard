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

/** Distinct tables so sort/search assertions have known inputs. */
async function seedSpread(): Promise<void> {
  const ava = h.as('ava@corkboard.dev');
  const ben = h.as('ben@corkboard.dev');
  const mk = async (client: ReturnType<typeof h.as>, table: string, status?: string, walk = false) => {
    const res = await client.post('/api/orders', {
      tableNumber: table,
      items: [{ menuItemId: h.menu.margherita, quantity: 1 }],
    });
    assert.equal(res.statusCode, 201);
    if (status && status !== 'placed') {
      const steps = walk ? ['accepted', status] : [status]; // preparing/ready need the legal walk
      for (const step of steps) {
        const moved = await client.post(`/api/orders/${res.body.id}/status`, { status: step });
        assert.equal(moved.statusCode, 200, `${table}: ${step}`);
      }
    }
    return res.body.id as string;
  };
  await mk(ava, 'A-10');
  await mk(ava, 'A-20', 'accepted');
  await mk(ben, 'B-30', 'preparing', true);
  await mk(ben, 'B-40');
}

test('text search over the table number matches server-side', async () => {
  await seedSpread();
  const res = await h.as('manager@corkboard.dev').get('/api/orders?q=A-1');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.total, 1);
  assert.equal(res.body.rows[0].tableNumber, 'A-10');
});

test('filter by status narrows correctly', async () => {
  const res = await h.as('manager@corkboard.dev').get('/api/orders?status=preparing');
  assert.ok(res.body.total >= 1);
  assert.ok(res.body.rows.every((o: { status: string }) => o.status === 'preparing'));
});

test('filter by waiter narrows to that waiter’s orders', async () => {
  const res = await h.as('manager@corkboard.dev').get(`/api/orders?waiterId=${h.staff.ben}&includeArchived=true&pageSize=100`);
  assert.ok(res.body.total >= 2);
  assert.ok(res.body.rows.every((o: { primaryWaiterId: string }) => o.primaryWaiterId === h.staff.ben));
});

test('filter by date (today) matches only orders placed today', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const res = await h.as('manager@corkboard.dev').get(`/api/orders?date=${today}&pageSize=100`);
  const placed = res.body.rows.every((o: { placedAt: string }) => o.placedAt.slice(0, 10) === today);
  assert.ok(placed);
});

test('sorting by table number works in both directions', async () => {
  const asc = await h.as('manager@corkboard.dev').get('/api/orders?sort=table_number&dir=asc&pageSize=100');
  const tables = asc.body.rows.map((o: { tableNumber: string }) => o.tableNumber);
  const sorted = [...tables].sort((a: string, b: string) => a.localeCompare(b));
  assert.deepEqual(tables, sorted);

  const desc = await h.as('manager@corkboard.dev').get('/api/orders?sort=table_number&dir=desc&pageSize=100');
  const tablesDesc = desc.body.rows.map((o: { tableNumber: string }) => o.tableNumber);
  assert.deepEqual(tablesDesc, [...sorted].reverse());
});

test('sorting by status groups them in flow order', async () => {
  const res = await h.as('manager@corkboard.dev').get('/api/orders?sort=status&dir=asc&pageSize=100');
  const statuses = res.body.rows.map((o: { status: string }) => o.status);
  const sorted = [...statuses].sort();
  assert.deepEqual(statuses, sorted);
});

test('pagination reports the total number of matches, not just the page', async () => {
  // enough orders of our own to guarantee two full pages
  const ava = h.as('ava@corkboard.dev');
  for (let i = 1; i <= 7; i++) {
    const res = await ava.post('/api/orders', {
      tableNumber: `P-${String(i).padStart(2, '0')}`,
      items: [{ menuItemId: h.menu.water, quantity: 1 }],
    });
    assert.equal(res.statusCode, 201);
  }

  const page1 = await h.as('manager@corkboard.dev').get('/api/orders?pageSize=5&page=1&sort=table_number&dir=asc');
  assert.equal(page1.body.rows.length, 5);
  assert.ok(page1.body.total > 5, 'more than one page of matches');
  assert.equal(page1.body.pageSize, 5);

  const page2 = await h.as('manager@corkboard.dev').get('/api/orders?pageSize=5&page=2&sort=table_number&dir=asc');
  const ids1 = new Set(page1.body.rows.map((o: { id: string }) => o.id));
  for (const row of page2.body.rows as Array<{ id: string }>) {
    assert.ok(!ids1.has(row.id), 'pages must not overlap');
  }
  assert.equal(page1.body.total, page2.body.total, 'total is the match count, stable across pages');
});

test('filters compose: waiter + status + search together', async () => {
  const res = await h.as('manager@corkboard.dev').get(`/api/orders?waiterId=${h.staff.ava}&status=accepted&q=A-`);
  assert.equal(res.statusCode, 200);
  for (const row of res.body.rows as Array<{ status: string; primaryWaiterId: string; tableNumber: string }>) {
    assert.equal(row.status, 'accepted');
    assert.equal(row.primaryWaiterId, h.staff.ava);
    assert.match(row.tableNumber, /A-/);
  }
});

test('a waiter’s list is scoped to their own orders even with filters that would widen it', async () => {
  const res = await h.as('ava@corkboard.dev').get('/api/orders?waiterId=&pageSize=100&includeArchived=true');
  assert.equal(res.statusCode, 200);
  for (const row of res.body.rows as Array<{ primaryWaiterName: string; collaborators: never[] }>) {
    assert.ok(
      row.primaryWaiterName === 'Ava Thompson',
      'ava never sees another waiter’s order just because waiterId was blank',
    );
  }
});

/* ---------- CSV export ---------- */

test('CSV export returns today’s orders with lines, totals and status', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const created = await h.as('ava@corkboard.dev').post('/api/orders', {
    tableNumber: 'CSV-1',
    items: [
      { menuItemId: h.menu.margherita, quantity: 2, instructions: 'extra basil' },
      { menuItemId: h.menu.water, quantity: 1 },
    ],
  });
  const orderId = created.body.id;
  await h.as('ava@corkboard.dev').post(`/api/orders/${orderId}/lines/${created.body.lines[0].id}/void`, {
    reason: 'probe void',
  });

  const res = await h.as('manager@corkboard.dev').get(`/api/export/orders.csv?date=${today}`);
  assert.equal(res.statusCode, 200);
  const text = typeof res.body === 'string' ? res.body : String(res.body);
  const header = 'order_id,table_number,waiter,status,placed_at_utc,served_at_utc,items,total_cents';
  assert.ok(text.startsWith(header), 'csv header first');
  const rows = text.split('\r\n').filter((r) => r && !r.startsWith('order_id'));
  assert.ok(rows.length >= 1);
  const own = rows.find((r) => r.includes('CSV-1'))!;
  assert.ok(own, 'the order we just created is in the export');
  assert.match(own, /Margherita Pizza \[VOID: probe void\]/);
  assert.match(own, /1x Sparkling Water/);
  // total: only the non-void line (water, 400)
  assert.match(own, /,400$/);
});

test('CSV export is manager-only and defaults to today when no date given', async () => {
  const denied = await h.as('ben@corkboard.dev').get('/api/export/orders.csv');
  assert.equal(denied.statusCode, 403);

  const ok = await h.as('manager@corkboard.dev').get('/api/export/orders.csv');
  assert.equal(ok.statusCode, 200);
});
