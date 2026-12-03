import type { QueryResult, QueryResultRow } from 'pg';
import { config } from '../config.js';
import { createPgliteDb, localDataDir } from './pglite.js';
import { createPostgresDb } from './postgres.js';

/** DATABASE_URL → hosted Postgres pool; otherwise embedded PGlite for local dev. */
export async function createDb(): Promise<Db> {
  return config.databaseUrl ? createPostgresDb(config.databaseUrl) : createPgliteDb(localDataDir());
}

export { localDataDir };

/**
 * The database seam. One interface, two adapters:
 *  - pglite.ts  — embedded Postgres for dev and tests (zero setup)
 *  - postgres.ts — node-postgres Pool against DATABASE_URL in production
 *
 * Everything above this line speaks only this interface, so the same
 * schema, triggers and tests run in both worlds (ADR-0001).
 */
export interface Db {
  query<R extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]): Promise<QueryResult<R>>;
  /**
   * Run a multi-statement SQL script (migrations). Uses the simple query
   * protocol — the parameterized `query` path only accepts a single statement.
   */
  exec(sql: string): Promise<void>;
  /**
   * Run `fn` inside a transaction. Implementations must also let callers
   * set transaction-local settings (see `withActor`) so triggers can stamp
   * the acting staff member on timeline events.
   */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  /** Set a transaction-local setting, used by triggers (app.actor_id, app.seed_now). */
  setConfig(key: string, value: string | null): Promise<void>;
  close(): Promise<void>;
}

/** Run `fn` with the acting staff id visible to triggers for timeline stamping. */
export async function withActor<T>(db: Db, actorId: string, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.setConfig('app.actor_id', actorId);
    return fn(tx);
  });
}
