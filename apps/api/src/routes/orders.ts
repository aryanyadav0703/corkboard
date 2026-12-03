import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import {
  collaboratorAddSchema,
  lineAddSchema,
  lineVoidSchema,
  noteAddSchema,
  orderCreateSchema,
  ordersQuerySchema,
  statusUpdateSchema,
  canTransition,
  isOpen,
} from '@corkboard/shared';
import type { OrderDetail, OrdersPage, OrderSummary, TimelineEvent } from '@corkboard/shared';
import type { Db } from '../db/index.js';
import { withActor } from '../db/index.js';
import { AppError, forbidden, notFound } from '../errors.js';
import type { SessionStaff } from '../plugins/auth.js';

/** Summary shape reused by list, alerts and dashboard — total is void-aware. */
export const SUMMARY_SELECT = `
  SELECT o.id, o.table_number AS "tableNumber", o.status,
         o.primary_waiter_id AS "primaryWaiterId", s.name AS "primaryWaiterName",
         (SELECT count(*) FROM order_collaborators c WHERE c.order_id = o.id)::int AS "collaboratorCount",
         (SELECT count(*) FROM order_lines l WHERE l.order_id = o.id AND l.status = 'active')::int AS "lineCount",
         (SELECT COALESCE(SUM(l.unit_price_cents * l.quantity), 0)
            FROM order_lines l WHERE l.order_id = o.id AND l.status = 'active')::int AS "totalCents",
         o.archived, o.placed_at AS "placedAt", o.updated_at AS "updatedAt",
         (ROUND(EXTRACT(EPOCH FROM (now() - o.placed_at)) / 60))::int AS "minutesOpen"
    FROM orders o JOIN staff s ON s.id = o.primary_waiter_id`;

const SORT_COLUMNS = {
  placed_at: 'o.placed_at',
  status: 'o.status',
  table_number: 'o.table_number',
} as const;

interface OrderRow {
  id: string;
  table_number: string;
  status: OrderSummary['status'];
  primary_waiter_id: string;
  archived: boolean;
}

async function fetchOrder(db: Db, id: string): Promise<OrderRow | null> {
  const res = await db.query<OrderRow>(
    `SELECT id, table_number, status, primary_waiter_id, archived FROM orders WHERE id = $1`,
    [id],
  );
  return res.rows[0] ?? null;
}

/** Waiters: primary or collaborator. Managers: everything. Enforced here, server-side. */
async function canAccess(db: Db, staff: SessionStaff, order: OrderRow): Promise<boolean> {
  if (staff.role === 'manager') return true;
  if (order.primary_waiter_id === staff.id) return true;
  const res = await db.query(
    `SELECT 1 FROM order_collaborators WHERE order_id = $1 AND waiter_id = $2`,
    [order.id, staff.id],
  );
  return res.rows.length > 0;
}

async function requireAccess(db: Db, staff: SessionStaff, orderId: string): Promise<OrderRow> {
  const order = await fetchOrder(db, orderId);
  if (!order) throw notFound('order');
  if (!(await canAccess(db, staff, order))) {
    throw forbidden('you can only work on orders you own or collaborate on');
  }
  return order;
}

async function loadDetail(db: Db, id: string): Promise<OrderDetail> {
  const summary = (await db.query<OrderSummary>(`${SUMMARY_SELECT} WHERE o.id = $1`, [id])).rows[0];
  if (!summary) throw notFound('order');

  const lines = (
    await db.query<{
      id: string;
      orderId: string;
      menuItemId: string;
      menuItemName: string;
      unitPriceCents: number;
      quantity: number;
      instructions: string | null;
      status: 'active' | 'void';
      voidReason: string | null;
      createdAt: Date;
      lineTotalCents: number;
    }>(
      `SELECT l.id, l.order_id AS "orderId", l.menu_item_id AS "menuItemId", l.menu_item_name AS "menuItemName",
              l.unit_price_cents AS "unitPriceCents", l.quantity, l.instructions, l.status,
              l.void_reason AS "voidReason", l.created_at AS "createdAt",
              (l.unit_price_cents * l.quantity)::int AS "lineTotalCents"
         FROM order_lines l WHERE l.order_id = $1 ORDER BY l.seq`,
      [id],
    )
  ).rows.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() }));

  const collaborators = (
    await db.query<{ waiterId: string; waiterName: string; addedAt: Date }>(
      `SELECT c.waiter_id AS "waiterId", s.name AS "waiterName", c.added_at AS "addedAt"
         FROM order_collaborators c JOIN staff s ON s.id = c.waiter_id
        WHERE c.order_id = $1 ORDER BY c.added_at`,
      [id],
    )
  ).rows.map((c) => ({ ...c, addedAt: c.addedAt.toISOString() }));

  const timeline = (
    await db.query<{
      id: number;
      orderId: string;
      kind: TimelineEvent['kind'];
      actorId: string | null;
      actorName: string | null;
      data: Record<string, unknown>;
      createdAt: Date;
    }>(
      `SELECT e.id, e.order_id AS "orderId", e.kind, e.actor_id AS "actorId", s.name AS "actorName",
              e.data, e.created_at AS "createdAt"
         FROM order_events e LEFT JOIN staff s ON s.id = e.actor_id
        WHERE e.order_id = $1 ORDER BY e.id`,
      [id],
    )
  ).rows.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() }));

  return {
    ...summary,
    placedAt: summary.placedAt as unknown as string,
    updatedAt: summary.updatedAt as unknown as string,
    lines,
    collaborators,
    timeline,
  };
}

export function orderRoutes(db: Db) {
  return async (app: FastifyInstance) => {
    /* ---------------- list: search / filter / sort / paginate (req 6) ---------------- */
    app.get('/orders', {
      preHandler: [app.requireAuth],
      handler: async (request): Promise<OrdersPage> => {
        const q = ordersQuerySchema.parse(request.query ?? {});
        const where: string[] = [];
        const params: unknown[] = [];

        // visibility is decided by role — a waiter can never widen it.
        // the staff param is bound only when the predicate actually uses it
        const staffId = request.staff!.id;
        if (request.staff!.role === 'waiter' || q.mine) {
          params.push(staffId);
          where.push(
            `(o.primary_waiter_id = $${params.length} OR EXISTS (SELECT 1 FROM order_collaborators c WHERE c.order_id = o.id AND c.waiter_id = $${params.length}))`,
          );
        }
        if (!q.includeArchived) where.push('NOT o.archived');
        if (q.q) {
          params.push(`%${q.q}%`);
          where.push(`(o.table_number ILIKE $${params.length} OR o.id ILIKE $${params.length})`);
        }
        // (remaining filters each bind their own numbered placeholder in push order)
        if (q.status) {
          params.push(q.status);
          where.push(`o.status = $${params.length}`);
        }
        if (q.waiterId) {
          params.push(q.waiterId);
          where.push(`o.primary_waiter_id = $${params.length}`);
        }
        if (q.date) {
          params.push(q.date);
          where.push(`o.placed_at::date = $${params.length}::date`);
        }

        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const sortCol = SORT_COLUMNS[q.sort];
        const dir = q.dir === 'asc' ? 'ASC' : 'DESC';
        const offset = (q.page - 1) * q.pageSize;

        const rows = (
          await db.query<OrderSummary & { placedAt: Date; updatedAt: Date }>(
            `${SUMMARY_SELECT} ${whereSql} ORDER BY ${sortCol} ${dir}, o.id DESC LIMIT ${q.pageSize} OFFSET ${offset}`,
            params,
          )
        ).rows.map((r) => ({ ...r, placedAt: r.placedAt.toISOString(), updatedAt: r.updatedAt.toISOString() }));

        const total = (
          await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM orders o ${whereSql}`, params)
        ).rows[0].n;

        return { rows, total, page: q.page, pageSize: q.pageSize };
      },
    });

    /* ---------------- create ---------------- */
    app.post('/orders', {
      preHandler: [app.requireAuth],
      handler: async (request, reply) => {
        const input = orderCreateSchema.parse(request.body);
        const staff = request.staff!;
        const orderId = randomUUID();

        await withActor(db, staff.id, async (tx) => {
          await tx.query(
            `INSERT INTO orders (id, table_number, primary_waiter_id) VALUES ($1, $2, $3)`,
            [orderId, input.tableNumber, staff.id],
          );
          for (const item of input.items) {
            await insertLine(tx, orderId, item);
          }
        });

        reply.statusCode = 201;
        return loadDetail(db, orderId);
      },
    });

    async function insertLine(
      tx: Db,
      orderId: string,
      item: { menuItemId: string; quantity: number; instructions?: string },
    ): Promise<void> {
      // price and name are snapshotted from the *current* menu item at add time
      const res = await tx.query<{ id: string; name: string; price_cents: number; available: boolean; archived: boolean }>(
        `SELECT id, name, price_cents, available, archived FROM menu_items WHERE id = $1`,
        [item.menuItemId],
      );
      const menu = res.rows[0];
      if (!menu) throw new AppError(400, 'bad_menu_item', 'that menu item does not exist');
      if (menu.archived) throw new AppError(400, 'bad_menu_item', `${menu.name} is archived and can no longer be ordered`);
      if (!menu.available) throw new AppError(400, 'bad_menu_item', `${menu.name} is currently unavailable`);
      await tx.query(
        `INSERT INTO order_lines (id, order_id, menu_item_id, menu_item_name, unit_price_cents, quantity, instructions)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [randomUUID(), orderId, menu.id, menu.name, menu.price_cents, item.quantity, item.instructions ?? null],
      );
    }

    /* ---------------- detail ---------------- */
    app.get('/orders/:id', {
      preHandler: [app.requireAuth],
      handler: async (request) => {
        const { id } = request.params as { id: string };
        await requireAccess(db, request.staff!, id);
        return loadDetail(db, id);
      },
    });

    /* ---------------- lifecycle (req 4) ---------------- */
    app.post<{ Params: { id: string } }>('/orders/:id/status', {
      preHandler: [app.requireAuth],
      handler: async (request) => {
        const input = statusUpdateSchema.parse(request.body);
        const order = await requireAccess(db, request.staff!, request.params.id);

        if (order.status === input.status) {
          throw new AppError(422, 'illegal_transition', `order is already ${input.status}`);
        }
        if (!canTransition(order.status, input.status)) {
          throw new AppError(
            422,
            'illegal_transition',
            input.status === 'cancelled'
              ? `an order can only be cancelled while Placed or Accepted — this one is ${order.status}`
              : `cannot move an order from ${order.status} to ${input.status}`,
          );
        }
        await withActor(db, request.staff!.id, (tx) =>
          tx.query(`UPDATE orders SET status = $1 WHERE id = $2`, [input.status, order.id]),
        );
        return loadDetail(db, order.id);
      },
    });

    /* ---------------- lines (req 3) ---------------- */
    app.post<{ Params: { id: string } }>('/orders/:id/lines', {
      preHandler: [app.requireAuth],
      handler: async (request) => {
        const input = lineAddSchema.parse(request.body);
        const order = await requireAccess(db, request.staff!, request.params.id);

        if (!isOpen(order.status)) {
          throw new AppError(422, 'order_closed', `cannot add lines after an order is ${order.status}`);
        }
        await withActor(db, request.staff!.id, (tx) => insertLine(tx, order.id, input));
        return loadDetail(db, order.id);
      },
    });

    app.post<{ Params: { id: string; lineId: string } }>('/orders/:id/lines/:lineId/void', {
      preHandler: [app.requireAuth],
      handler: async (request) => {
        const input = lineVoidSchema.parse(request.body);
        const order = await requireAccess(db, request.staff!, request.params.id);

        const line = await db
          .query<{ id: string; status: 'active' | 'void' }>(
            `SELECT id, status FROM order_lines WHERE id = $1 AND order_id = $2`,
            [request.params.lineId, order.id],
          )
          .then((r) => r.rows[0]);
        if (!line) throw notFound('order line');
        if (line.status === 'void') throw new AppError(422, 'already_void', 'that line is already void');

        await withActor(db, request.staff!.id, (tx) =>
          tx.query(`UPDATE order_lines SET status = 'void', void_reason = $1 WHERE id = $2`, [
            input.reason,
            line.id,
          ]),
        );
        return loadDetail(db, order.id);
      },
    });

    /* ---------------- collaborators (req 5) ---------------- */
    app.post<{ Params: { id: string } }>('/orders/:id/collaborators', {
      preHandler: [app.requireAuth],
      handler: async (request) => {
        const input = collaboratorAddSchema.parse(request.body);
        const order = await requireAccess(db, request.staff!, request.params.id);

        await withActor(db, request.staff!.id, (tx) =>
          tx.query(`INSERT INTO order_collaborators (order_id, waiter_id, added_by) VALUES ($1, $2, $3)`, [
            order.id,
            input.waiterId,
            request.staff!.id,
          ]),
        );
        return loadDetail(db, order.id);
      },
    });

    /* ---------------- notes (req 9) ---------------- */
    app.post<{ Params: { id: string } }>('/orders/:id/notes', {
      preHandler: [app.requireAuth],
      handler: async (request) => {
        const input = noteAddSchema.parse(request.body);
        const order = await requireAccess(db, request.staff!, request.params.id);

        await withActor(db, request.staff!.id, (tx) =>
          tx.query(`INSERT INTO order_events (order_id, kind, actor_id, data) VALUES ($1, 'note_added', $2, $3)`, [
            order.id,
            request.staff!.id,
            JSON.stringify({ note: input.body }),
          ]),
        );
        return loadDetail(db, order.id);
      },
    });

    /* ---------------- archive / restore (req 2) ---------------- */
    app.post<{ Params: { id: string } }>('/orders/:id/archive', {
      preHandler: [app.requireAuth],
      handler: async (request) => {
        const order = await requireAccess(db, request.staff!, request.params.id);
        await withActor(db, request.staff!.id, (tx) =>
          tx.query(`UPDATE orders SET archived = TRUE WHERE id = $1`, [order.id]),
        );
        return loadDetail(db, order.id);
      },
    });

    app.post<{ Params: { id: string } }>('/orders/:id/restore', {
      preHandler: [app.requireAuth],
      handler: async (request) => {
        const order = await requireAccess(db, request.staff!, request.params.id);
        await withActor(db, request.staff!.id, (tx) =>
          tx.query(`UPDATE orders SET archived = FALSE WHERE id = $1`, [order.id]),
        );
        return loadDetail(db, order.id);
      },
    });
  };
}
