import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { buildServer } from '../src/app.js';
import { migrate } from '../src/db/migrate.js';
import { createPgliteDb } from '../src/db/pglite.js';
import type { Db } from '../src/db/index.js';

export interface TestStaff {
  manager: string;
  ava: string;
  ben: string;
  chloe: string;
}

export interface TestMenu {
  margherita: string;
  pepperoni: string;
  risotto: string;
  burger: string;
  espresso: string;
  water: string;
}

export interface Harness {
  app: ReturnType<typeof buildServer> extends Promise<infer T> ? T : never;
  db: Db;
  staff: TestStaff;
  menu: TestMenu;
  /** A logged-in HTTP client bound to one staff member's cookie. */
  as(email: StaffEmail): ApiClient;
  close(): Promise<void>;
}

export type StaffEmail = 'manager@corkboard.dev' | 'ava@corkboard.dev' | 'ben@corkboard.dev' | 'chloe@corkboard.dev';

export interface CallResult {
  statusCode: number;
  body: any;
}

export interface ApiClient {
  get(url: string): Promise<CallResult>;
  post(url: string, payload?: unknown): Promise<CallResult>;
  patch(url: string, payload?: unknown): Promise<CallResult>;
}

/** Fresh in-memory database + migrated schema + known staff and menu, per test file. */
export async function setup(): Promise<Harness> {
  const db = await createPgliteDb();
  await migrate(db);

  const staff: TestStaff = { manager: randomUUID(), ava: randomUUID(), ben: randomUUID(), chloe: randomUUID() };
  const hash = bcrypt.hashSync('password123', 4);
  const rows: Array<[string, string, string, string]> = [
    ['Rosa Marchetti', 'manager@corkboard.dev', 'manager', staff.manager],
    ['Ava Thompson', 'ava@corkboard.dev', 'waiter', staff.ava],
    ['Ben Okafor', 'ben@corkboard.dev', 'waiter', staff.ben],
    ['Chloe Nguyen', 'chloe@corkboard.dev', 'waiter', staff.chloe],
  ];
  for (const [name, email, role, id] of rows) {
    await db.query(`INSERT INTO staff (id, email, name, role, password_hash) VALUES ($1, $2, $3, $4, $5)`, [
      id,
      email,
      name,
      role,
      hash,
    ]);
  }

  const menu: TestMenu = {
    margherita: randomUUID(),
    pepperoni: randomUUID(),
    risotto: randomUUID(),
    burger: randomUUID(),
    espresso: randomUUID(),
    water: randomUUID(),
  };
  const items: Array<[TestMenu[keyof TestMenu], string, number]> = [
    [menu.margherita, 'Margherita Pizza', 1400],
    [menu.pepperoni, 'Pepperoni Pizza', 1650],
    [menu.risotto, 'Mushroom Risotto', 1800],
    [menu.burger, 'Cheeseburger', 1500],
    [menu.espresso, 'Espresso', 350],
    [menu.water, 'Sparkling Water', 400],
  ];
  for (const [id, name, price] of items) {
    await db.query(`INSERT INTO menu_items (id, name, price_cents) VALUES ($1, $2, $3)`, [id, name, price]);
  }

  const app = await buildServer(db, { secureCookies: false });

  const clients = new Map<string, ApiClient>();
  const as = (email: StaffEmail): ApiClient => {
    const cached = clients.get(email);
    if (cached) return cached;
    let cookie: string | null = null;
    const ensureLogin = async () => {
      if (cookie) return;
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email, password: 'password123' },
      });
      if (res.statusCode !== 200) throw new Error(`test login failed for ${email}: ${res.body}`);
      // light-my-request hands back set-cookie as a string (single cookie) or an array
      const raw = res.headers['set-cookie'];
      const header = Array.isArray(raw) ? raw[0]! : raw!;
      cookie = header.split(';')[0]!;
    };
    const call = async (method: string, url: string, payload?: unknown, retry = true): Promise<CallResult> => {
      await ensureLogin();
      const send = () =>
        app.inject({
          method,
          url,
          payload: payload === undefined ? undefined : JSON.stringify(payload),
          headers: {
            cookie: cookie!,
            ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
          },
        } as object);
      let res = await send();
      // a logout (or expiry) elsewhere may have killed this session server-side
      if (res.statusCode === 401 && retry) {
        cookie = null;
        await ensureLogin();
        res = await send();
      }
      let body: any = res.body;
      try {
        body = res.json();
      } catch {
        /* CSV and 204s return text */
      }
      return { statusCode: res.statusCode, body };
    };
    const client: ApiClient = {
      get: (url) => call('GET', url),
      post: (url, payload) => call('POST', url, payload),
      patch: (url, payload) => call('PATCH', url, payload),
    };
    clients.set(email, client);
    return client;
  };

  return {
    app,
    db,
    staff,
    menu,
    as,
    close: async () => {
      await app.close();
      await db.close();
    },
  };
}
