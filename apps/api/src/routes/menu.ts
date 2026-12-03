import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { menuItemBulkSchema, menuItemCreateSchema, menuItemUpdateSchema } from '@corkboard/shared';
import type { BulkMenuItemResult, MenuItem } from '@corkboard/shared';
import type { Db } from '../db/index.js';
import { withActor } from '../db/index.js';
import { AppError, notFound } from '../errors.js';

interface MenuRow {
  id: string;
  name: string;
  price_cents: number;
  available: boolean;
  archived: boolean;
  created_at: Date;
  updated_at: Date;
}

function toDto(row: MenuRow): MenuItem {
  return {
    id: row.id,
    name: row.name,
    priceCents: row.price_cents,
    available: row.available,
    archived: row.archived,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function menuRoutes(db: Db) {
  return async (app: FastifyInstance) => {
    app.get('/menu-items', {
      preHandler: [app.requireAuth],
      handler: async (request) => {
        const includeArchived = (request.query as { includeArchived?: string }).includeArchived === 'true';
        const res = await db.query<MenuRow>(
          `SELECT * FROM menu_items ${includeArchived ? '' : 'WHERE NOT archived'} ORDER BY archived, name`,
        );
        return res.rows.map(toDto);
      },
    });

    app.post('/menu-items', {
      preHandler: [app.requireManager],
      handler: async (request, reply) => {
        const input = menuItemCreateSchema.parse(request.body);
        const id = randomUUID();
        await withActor(db, request.staff!.id, (tx) =>
          tx.query(
            `INSERT INTO menu_items (id, name, price_cents, available) VALUES ($1, $2, $3, $4)`,
            [id, input.name, input.priceCents, input.available],
          ),
        );
        const res = await db.query<MenuRow>(`SELECT * FROM menu_items WHERE id = $1`, [id]);
        reply.statusCode = 201;
        return toDto(res.rows[0]);
      },
    });

    app.patch('/menu-items/:id', {
      preHandler: [app.requireManager],
      handler: async (request, reply) => {
        const { id } = request.params as { id: string };
        const input = menuItemUpdateSchema.parse(request.body);
        const sets: string[] = [];
        const params: unknown[] = [id];
        if (input.name !== undefined) {
          params.push(input.name);
          sets.push(`name = $${params.length}`);
        }
        if (input.priceCents !== undefined) {
          params.push(input.priceCents);
          sets.push(`price_cents = $${params.length}`);
        }
        if (input.available !== undefined) {
          params.push(input.available);
          sets.push(`available = $${params.length}`);
        }
        if (input.archived !== undefined) {
          params.push(input.archived);
          sets.push(`archived = $${params.length}`);
        }

        const res = await withActor(db, request.staff!.id, (tx) =>
          tx.query<MenuRow>(`UPDATE menu_items SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params),
        );
        if (res.rows.length === 0) throw notFound('menu item');
        return toDto(res.rows[0]);
      },
    });

    /**
     * Bulk update (requirement 7): apply one change to many items and report
     * per item what succeeded and what was rejected and why — a bad item must
     * not fail the batch.
     */
    app.post('/menu-items/bulk', {
      preHandler: [app.requireManager],
      handler: async (request) => {
        const input = menuItemBulkSchema.parse(request.body);
        const results: BulkMenuItemResult[] = [];

        for (const itemId of input.itemIds) {
          const existing = await db.query<MenuRow & { name: string }>(
            `SELECT id, name FROM menu_items WHERE id = $1`,
            [itemId],
          );
          if (existing.rows.length === 0) {
            results.push({ itemId, itemName: '', ok: false, message: 'menu item not found' });
            continue;
          }
          const name = existing.rows[0].name;
          try {
            const sets: string[] = [];
            const params: unknown[] = [itemId];
            if (input.priceCents !== undefined) {
              params.push(input.priceCents);
              sets.push(`price_cents = $${params.length}`);
            }
            if (input.available !== undefined) {
              params.push(input.available);
              sets.push(`available = $${params.length}`);
            }
            await withActor(db, request.staff!.id, (tx) =>
              tx.query(`UPDATE menu_items SET ${sets.join(', ')} WHERE id = $1`, params),
            );
            results.push({ itemId, itemName: name, ok: true });
          } catch (err) {
            const message = err instanceof Error ? err.message : 'update failed';
            results.push({ itemId, itemName: name, ok: false, message });
          }
        }
        return { results };
      },
    });

    app.get('/staff', {
      preHandler: [app.requireAuth],
      handler: async () => {
        const res = await db.query<{ id: string; name: string; role: 'manager' | 'waiter' }>(
          `SELECT id, name, role FROM staff ORDER BY role, name`,
        );
        return res.rows;
      },
    });
  };
}
