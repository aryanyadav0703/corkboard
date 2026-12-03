import cookie from '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import type { Db } from '../db/index.js';
import { withActor } from '../db/index.js';
import { unauthorized, forbidden } from '../errors.js';
import type { Staff } from '@corkboard/shared';

const COOKIE_NAME = 'cb_session';
const SESSION_DAYS = 7;

export interface SessionStaff extends Staff {
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    staff: SessionStaff | null;
  }
  interface FastifyInstance {
    requireAuth(request: FastifyRequest): Promise<void>;
    requireManager(request: FastifyRequest): Promise<void>;
  }
}

async function loadStaff(db: Db, token: string): Promise<SessionStaff | null> {
  const res = await db.query<{ token: string; id: string; email: string; name: string; role: 'manager' | 'waiter' }>(
    `SELECT ss.token, st.id, st.email, st.name, st.role
       FROM sessions ss JOIN staff st ON st.id = ss.staff_id
      WHERE ss.token = $1 AND ss.expires_at > now()`,
    [token],
  );
  const row = res.rows[0];
  if (!row) return null;
  return { sessionId: row.token, id: row.id, email: row.email, name: row.name, role: row.role };
}

export async function createSession(db: Db, staffId: string, reply: FastifyReply, secure: boolean): Promise<void> {
  const token = randomBytes(32).toString('hex');
  await db.query(`INSERT INTO sessions (token, staff_id, expires_at) VALUES ($1, $2, now() + ($3 || ' days')::interval)`, [
    token,
    staffId,
    String(SESSION_DAYS),
  ]);
  reply.setCookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function destroySession(db: Db, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = request.cookies[COOKIE_NAME];
  if (token) {
    await withActor(db, request.staff?.id ?? 'system', (tx) => tx.query('DELETE FROM sessions WHERE token = $1', [token]));
  }
  reply.clearCookie(COOKIE_NAME, { path: '/' });
}

/**
 * Called on the *root* instance so the decorations are visible to every route
 * plugin registered afterwards — Fastify scopes anything registered via
 * `app.register()`, and siblings must not see each other's decorations.
 */
export async function setupAuth(app: FastifyInstance, db: Db): Promise<void> {
  await app.register(cookie);

  app.addHook('preHandler', async (request) => {
    const token = request.cookies[COOKIE_NAME];
    request.staff = token ? await loadStaff(db, token) : null;
  });

  app.decorate('requireAuth', async (request: FastifyRequest) => {
    if (!request.staff) throw unauthorized();
  });
  app.decorate('requireManager', async (request: FastifyRequest) => {
    if (!request.staff) throw unauthorized();
    if (request.staff.role !== 'manager') throw forbidden('only managers can do that');
  });
}
