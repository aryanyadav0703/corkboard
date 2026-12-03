import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { loginSchema } from '@corkboard/shared';
import type { Db } from '../db/index.js';
import { AppError } from '../errors.js';
import { createSession, destroySession } from '../plugins/auth.js';

export function authRoutes(db: Db, secureCookies: boolean) {
  return async (app: FastifyInstance) => {
    app.post('/auth/login', async (request, reply) => {
      const input = loginSchema.parse(request.body);
      const res = await db.query<{
        id: string;
        email: string;
        name: string;
        role: 'manager' | 'waiter';
        password_hash: string;
      }>(`SELECT id, email, name, role, password_hash FROM staff WHERE lower(email) = lower($1)`, [input.email]);

      const staff = res.rows[0];
      const ok = staff && (await bcrypt.compare(input.password, staff.password_hash));
      if (!ok) throw new AppError(401, 'bad_credentials', 'email or password is wrong');

      await createSession(db, staff.id, reply, secureCookies);
      return { id: staff.id, email: staff.email, name: staff.name, role: staff.role };
    });

    app.post('/auth/logout', async (request, reply) => {
      await destroySession(db, request, reply);
      return { ok: true };
    });

    app.get('/auth/me', async (request) => {
      if (!request.staff) throw new AppError(401, 'unauthorized', 'sign in first');
      const { id, email, name, role } = request.staff;
      return { id, email, name, role };
    });
  };
}
