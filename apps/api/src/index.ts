import { buildServer } from './app.js';
import { createDb } from './db/index.js';
import { migrate } from './db/migrate.js';
import { localDataDir } from './db/pglite.js';
import { config } from './config.js';

const db = await createDb();
await migrate(db);

const app = await buildServer(db, { secureCookies: config.isProduction });

app.listen({ port: config.port, host: '0.0.0.0' }).then(async (url) => {
  console.log(`Corkboard API listening on ${url}`);
  if (!config.databaseUrl) {
    console.log(`using embedded PGlite database at ${localDataDir()} (set DATABASE_URL for hosted Postgres)`);
  }
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}
