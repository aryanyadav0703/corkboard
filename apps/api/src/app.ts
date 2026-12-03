import fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import staticFiles from '@fastify/static';
import { ZodError } from 'zod';
import type { Db } from './db/index.js';
import { setupAuth } from './plugins/auth.js';
import { AppError } from './errors.js';
import { authRoutes } from './routes/auth.js';
import { menuRoutes } from './routes/menu.js';
import { orderRoutes } from './routes/orders.js';
import { alertRoutes } from './routes/alerts.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { exportRoutes } from './routes/export.js';
import { config } from './config.js';

export interface ServerOptions {
  secureCookies: boolean;
}

/** Build the Fastify app. Tests inject into this; production listens in index.ts. */
export async function buildServer(db: Db, opts: ServerOptions): Promise<FastifyInstance> {
  const app = fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

  await setupAuth(app, db);

  // must be registered BEFORE the routes: Fastify binds the error handler
  // per encapsulation scope at registration time, not per request
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({ error: { code: error.code, message: error.message } });
    }
    if (error instanceof ZodError) {
      const first = error.issues[0];
      const where = first?.path?.length ? ` (${first.path.join('.')})` : '';
      return reply.status(400).send({ error: { code: 'validation', message: `${first?.message ?? 'invalid input'}${where}` } });
    }
    const pgCode = (error as { code?: string }).code;
    if (pgCode === 'CB001' || pgCode === 'CB002') {
      // a database guard rejected this — surface its explanatory message verbatim
      return reply.status(422).send({ error: { code: pgCode.toLowerCase(), message: error.message } });
    }
    if (pgCode === '23505') {
      return reply.status(409).send({ error: { code: 'conflict', message: 'that already exists' } });
    }
    if (typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500) {
      // framework errors (bad JSON body, unknown route, …) carry their own status
      return reply.status(error.statusCode).send({ error: { code: 'bad_request', message: error.message } });
    }
    request.log.error(error);
    return reply.status(500).send({ error: { code: 'internal', message: 'something went wrong on our side' } });
  });

  await app.register(authRoutes(db, opts.secureCookies), { prefix: '/api' });
  await app.register(menuRoutes(db), { prefix: '/api' });
  await app.register(orderRoutes(db), { prefix: '/api' });
  await app.register(alertRoutes(db, config.slowOrderMinutes, config.alertReappearMinutes), { prefix: '/api' });
  await app.register(dashboardRoutes(db), { prefix: '/api' });
  await app.register(exportRoutes(db), { prefix: '/api' });

  app.get('/api/health', async () => ({ ok: true }));

  // One service in production: the API also serves the built web app
  // (docs/decisions.md — single-URL deploy, no CORS, cookies stay same-origin).
  const webDist = resolve(fileURLToPath(new URL('../../web/dist', import.meta.url)));
  if (existsSync(webDist)) {
    await app.register(staticFiles, { root: webDist });
    app.setNotFoundHandler((request, reply) => {
      if (request.raw.url && !request.raw.url.startsWith('/api')) {
        return reply.sendFile('index.html');
      }
      return reply.status(404).send({ error: { code: 'not_found', message: 'not found' } });
    });
  }

  return app;
}
