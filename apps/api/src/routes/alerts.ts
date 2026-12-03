import type { FastifyInstance } from 'fastify';
import type { AlertItem, OrderSummary } from '@corkboard/shared';
import type { Db } from '../db/index.js';
import { withActor } from '../db/index.js';
import { AppError } from '../errors.js';
import { SUMMARY_SELECT } from './orders.js';

/**
 * Slow-order alerts (requirement 10), derived at read time from timestamps
 * (docs/adr/0004) — no background job to drift or sleep on a free-tier host.
 *
 * An order alerts when it has been open past the threshold without reaching
 * Ready AND its acknowledgement (if any) is older than the reappearance window.
 */
export function alertRoutes(db: Db, slowOrderMinutes: number, reappearMinutes: number) {
  return async (app: FastifyInstance) => {
    // thresholds bind $1/$2; the scope predicate comes last and binds only
    // when it is actually in the SQL (waiters) — managers bind nothing extra
    const scope = (staffId: string, role: string): { pred: string; param?: string } =>
      role === 'manager'
        ? { pred: 'TRUE' }
        : {
            pred: `(o.primary_waiter_id = $3 OR EXISTS (SELECT 1 FROM order_collaborators c WHERE c.order_id = o.id AND c.waiter_id = $3))`,
            param: staffId,
          };

    app.get('/alerts', {
      preHandler: [app.requireAuth],
      handler: async (request) => {
        const { pred, param } = scope(request.staff!.id, request.staff!.role);
        const sql = `
          ${SUMMARY_SELECT}
          WHERE NOT o.archived
            AND o.status IN ('placed', 'accepted', 'preparing')
            AND now() - o.placed_at > make_interval(mins => $1::int)
            AND (o.alert_acknowledged_at IS NULL OR now() - o.alert_acknowledged_at > make_interval(mins => $2::int))
            AND ${pred}
          ORDER BY o.placed_at ASC`;
        const rows = (
          await db.query<OrderSummary & { placedAt: Date; updatedAt: Date; acknowledgedAt: Date | null }>(sql, [
            slowOrderMinutes,
            reappearMinutes,
            ...(param !== undefined ? [param] : []),
          ])
        ).rows;
        const items: AlertItem[] = rows.map((r) => ({
          order: { ...r, placedAt: r.placedAt.toISOString(), updatedAt: r.updatedAt.toISOString() },
          minutesOpen: r.minutesOpen,
          acknowledgedAt: r.acknowledgedAt ? r.acknowledgedAt.toISOString() : null,
        }));
        return { items, count: items.length };
      },
    });

    app.post<{ Params: { id: string } }>('/orders/:id/acknowledge-alert', {
      preHandler: [app.requireAuth],
      handler: async (request, reply) => {
        const order = (
          await db.query<{ id: string; primary_waiter_id: string; status: string; archived: boolean }>(
            `SELECT id, primary_waiter_id, status, archived FROM orders WHERE id = $1`,
            [request.params.id],
          )
        ).rows[0];
        if (!order) throw new AppError(404, 'not_found', 'order not found');

        const staff = request.staff!;
        const involved =
          staff.role === 'manager' ||
          order.primary_waiter_id === staff.id ||
          (await db
            .query(`SELECT 1 FROM order_collaborators WHERE order_id = $1 AND waiter_id = $2`, [order.id, staff.id])
            .then((r) => r.rows.length > 0));
        if (!involved) throw new AppError(403, 'forbidden', 'you can only acknowledge alerts on your own orders');
        if (order.status === 'served' || order.status === 'cancelled' || order.status === 'ready') {
          throw new AppError(422, 'not_slow', 'that order has reached Ready — it is no longer slow');
        }

        await withActor(db, staff.id, (tx) =>
          tx.query(`UPDATE orders SET alert_acknowledged_at = now() WHERE id = $1`, [order.id]),
        );
        reply.statusCode = 204;
        return null;
      },
    });
  };
}
