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

test('login with a valid email and password returns the staff member', async () => {
  const res = await h.as('manager@corkboard.dev').get('/api/auth/me');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.email, 'manager@corkboard.dev');
  assert.equal(res.body.role, 'manager');
});

test('login with a wrong password is rejected', async () => {
  const res = await h.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email: 'manager@corkboard.dev', password: 'nope' },
  });
  assert.equal(res.statusCode, 401);
});

test('unknown email is rejected without revealing which part was wrong', async () => {
  const res = await h.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email: 'ghost@corkboard.dev', password: 'password123' },
  });
  assert.equal(res.statusCode, 401);
  assert.equal(res.json().error.message, 'email or password is wrong');
});

test('unauthenticated requests are rejected on the server', async () => {
  const res = await h.app.inject({ method: 'GET', url: '/api/orders' });
  assert.equal(res.statusCode, 401);
});

test('logout invalidates the session cookie', async () => {
  // raw injects on purpose: this test is about cookie/session mechanics,
  // not the helper's auto-relogin behaviour
  const login = await h.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email: 'ben@corkboard.dev', password: 'password123' },
  });
  const raw = login.headers['set-cookie'];
  const header = Array.isArray(raw) ? raw[0]! : raw!;
  const cookie = header.split(';')[0]!;

  const meBefore = await h.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
  assert.equal(meBefore.statusCode, 200);

  await h.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });

  const meAfter = await h.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
  assert.equal(meAfter.statusCode, 401);
});

test('managers can create menu items; waiters cannot (server-enforced)', async () => {
  const denied = await h.as('ava@corkboard.dev').post('/api/menu-items', {
    name: 'Ava Special',
    priceCents: 999,
  });
  assert.equal(denied.statusCode, 403);

  const allowed = await h.as('manager@corkboard.dev').post('/api/menu-items', {
    name: 'Rosa Special',
    priceCents: 1299,
  });
  assert.equal(allowed.statusCode, 201);
  assert.equal(allowed.body.name, 'Rosa Special');
});

test('waiters cannot change prices or availability', async () => {
  const res = await h.as('ben@corkboard.dev').patch(`/api/menu-items/${h.menu.margherita}`, {
    priceCents: 9999,
  });
  assert.equal(res.statusCode, 403);
});

test('waiters cannot run the day-of CSV export', async () => {
  const res = await h.as('chloe@corkboard.dev').get('/api/export/orders.csv');
  assert.equal(res.statusCode, 403);
});
