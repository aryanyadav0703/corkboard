import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Db } from './index.js';
import { createDb } from './index.js';

const schemaPath = new URL('./schema.sql', import.meta.url);

/** Apply schema.sql. Idempotent (IF NOT EXISTS / CREATE OR REPLACE). */
export async function migrate(db: Db): Promise<void> {
  const sql = await readFile(fileURLToPath(schemaPath), 'utf8');
  await db.transaction(async (tx) => {
    // re-running must not trip the immutability trigger we are about to redefine
    await tx.query('DROP TRIGGER IF EXISTS order_events_immutable ON order_events');
    await tx.exec(sql);
  });
}

// Run directly: `npm run migrate` (tsx src/db/migrate.ts)
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const db = await createDb();
  try {
    await migrate(db);
    console.log('database migrated');
  } finally {
    await db.close();
  }
}
