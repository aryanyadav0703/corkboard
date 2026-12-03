import type { FastifyInstance } from 'fastify';
import type { Dashboard } from '@corkboard/shared';
import type { Db } from '../db/index.js';

/** Landing-view numbers (requirement 8). All aggregates computed in SQL. */
export function dashboardRoutes(db: Db) {
  return async (app: FastifyInstance) => {
    app.get('/dashboard', {
      preHandler: [app.requireAuth],
      handler: async (): Promise<Dashboard> => {
        const headline = (
          await db.query<{
            open_orders: number;
            placed_today: number;
            served_today: number;
            revenue_today: number;
          }>(`
            SELECT
              (SELECT count(*)::int FROM orders
                WHERE status IN ('placed','accepted','preparing','ready') AND NOT archived) AS open_orders,
              (SELECT count(*)::int FROM orders WHERE placed_at::date = current_date) AS placed_today,
              (SELECT count(*)::int FROM orders WHERE served_at::date = current_date) AS served_today,
              (SELECT COALESCE(SUM(t.total), 0)::int
                 FROM orders o
                 JOIN LATERAL (SELECT COALESCE(SUM(l.unit_price_cents * l.quantity), 0) AS total
                                 FROM order_lines l
                                WHERE l.order_id = o.id AND l.status = 'active') t ON TRUE
                WHERE o.served_at::date = current_date) AS revenue_today`)
        ).rows[0];

        const byStatusRows = (
          await db.query<{ status: string; n: number }>(
            `SELECT status, count(*)::int AS n FROM orders WHERE NOT archived GROUP BY status`,
          )
        ).rows;
        const byStatus: Record<string, number> = {};
        for (const r of byStatusRows) byStatus[r.status] = r.n;

        const byWaiter = (
          await db.query<{
            waiterId: string;
            waiterName: string;
            openNow: number;
            placedToday: number;
            servedToday: number;
          }>(`
            SELECT s.id AS "waiterId", s.name AS "waiterName",
                   count(o.id) FILTER (WHERE o.status IN ('placed','accepted','preparing','ready') AND NOT o.archived)::int AS "openNow",
                   count(o.id) FILTER (WHERE o.placed_at::date = current_date)::int AS "placedToday",
                   count(o.id) FILTER (WHERE o.served_at::date = current_date)::int AS "servedToday"
              FROM staff s
              LEFT JOIN orders o ON o.primary_waiter_id = s.id
             WHERE s.role = 'waiter'
             GROUP BY s.id, s.name
             ORDER BY s.name`)
        ).rows;

        const servedPerDay = (
          await db.query<{ day: string; served: number }>(`
            SELECT to_char(d::date, 'YYYY-MM-DD') AS day, count(o.id)::int AS served
              FROM generate_series(current_date - 13, current_date, '1 day') d
              LEFT JOIN orders o ON o.served_at::date = d::date
             GROUP BY d
             ORDER BY d`)
        ).rows;

        return {
          openOrders: headline.open_orders,
          placedToday: headline.placed_today,
          servedToday: headline.served_today,
          revenueTodayCents: headline.revenue_today,
          byStatus,
          byWaiter,
          servedPerDay,
        };
      },
    });
  };
}
