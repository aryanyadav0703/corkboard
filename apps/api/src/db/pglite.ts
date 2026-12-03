import { PGlite } from '@electric-sql/pglite';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Db } from './index.js';

/**
 * Embedded Postgres adapter for dev and tests. `inMemory` keeps each test file
 * isolated with a throwaway database; a data dir gives dev restarts persistence.
 */
export async function createPgliteDb(dataDir?: string): Promise<Db> {
  let client: PGlite;
  if (dataDir) {
    await mkdir(dirname(dataDir), { recursive: true });
    client = new PGlite(dataDir);
  } else {
    client = new PGlite(); // in-memory
  }
  await client.exec(`SET TIME ZONE 'UTC'`);

  const wrap: Db = {
    async query(sql, params = []) {
      return client.query(sql, params as never[]) as Promise<never>;
    },
    async exec(sql) {
      await client.exec(sql);
    },
    async transaction(fn) {
      await client.exec('BEGIN');
      try {
        const result = await fn(wrap);
        await client.exec('COMMIT');
        return result;
      } catch (err) {
        await client.exec('ROLLBACK');
        throw err;
      }
    },
    async setConfig(key, value) {
      await client.query('SELECT set_config($1, $2, true)', [key, value ?? '']);
    },
    async close() {
      await client.close();
    },
  };
  return wrap;
}

export function localDataDir(): string {
  return resolve(process.cwd(), 'data/pglite');
}
