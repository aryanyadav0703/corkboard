import pg from 'pg';
import type { Db } from './index.js';

/**
 * Production adapter: a standard node-postgres pool. One connection per query;
 * transactions check out a dedicated client so settings and BEGIN/COMMIT stay
 * on the same socket.
 */
export function createPostgresDb(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 10 });

  const wrap: Db = {
    async query(sql, params = []) {
      return pool.query(sql, params);
    },
    async exec(sql) {
      // simple query protocol — multiple statements, no parameters
      await pool.query(sql);
    },
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx: Db = {
          query: (sql2, params2 = []) => client.query(sql2, params2),
          exec: (sql2) => client.query(sql2).then(() => {}),
          transaction: (fn2) => fn2(tx),
          setConfig: (key, value) => client.query('SELECT set_config($1, $2, true)', [key, value ?? '']).then(() => {}),
          close: async () => {
            /* nested — released by the owner */
          },
        };
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async setConfig(key, value) {
      await pool.query('SELECT set_config($1, $2, false)', [key, value ?? '']);
    },
    async close() {
      await pool.end();
    },
  };
  return wrap;
}
