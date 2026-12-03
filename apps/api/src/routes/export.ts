import type { FastifyInstance } from 'fastify';
import { exportQuerySchema } from '@corkboard/shared';
import type { Db } from '../db/index.js';
import type { SessionStaff } from '../plugins/auth.js';

/** RFC-4180-ish CSV cell escaping: quote when needed, double embedded quotes. */
function csvCell(value: string | number | null): string {
  if (value === null) return '';
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/**
 * Export the day's orders (requirement 7): every order placed that day with
 * its lines, total and status. Manager-only, one row per order.
 */
export function exportRoutes(db: Db) {
  return async (app: FastifyInstance) => {
    app.get('/export/orders.csv', {
      preHandler: [app.requireManager],
      handler: async (request, reply) => {
        const staff = request.staff as SessionStaff;
        void staff;
        const { date } = exportQuerySchema.parse(request.query ?? {});
        const day = date ?? new Date().toISOString().slice(0, 10);

        const rows = (
          await db.query<{
            id: string;
            table_number: string;
            waiter: string;
            status: string;
            placed_at: Date;
            served_at: Date | null;
            items: string | null;
            total_cents: number;
          }>(`
            SELECT o.id, o.table_number, s.name AS waiter, o.status, o.placed_at, o.served_at,
                   (SELECT COALESCE(string_agg(
                            l.quantity || 'x ' || l.menu_item_name ||
                            CASE WHEN l.status = 'void' THEN ' [VOID: ' || l.void_reason || ']' ELSE '' END,
                            '; ' ORDER BY l.created_at, l.id), '')
                      FROM order_lines l WHERE l.order_id = o.id) AS items,
                   (SELECT COALESCE(SUM(l.unit_price_cents * l.quantity), 0)
                      FROM order_lines l WHERE l.order_id = o.id AND l.status = 'active')::int AS total_cents
              FROM orders o JOIN staff s ON s.id = o.primary_waiter_id
             WHERE o.placed_at::date = $1::date
             ORDER BY o.placed_at`, [day])
        ).rows;

        const header = 'order_id,table_number,waiter,status,placed_at_utc,served_at_utc,items,total_cents';
        const lines = rows.map((r) =>
          [
            r.id,
            r.table_number,
            r.waiter,
            r.status,
            r.placed_at.toISOString(),
            r.served_at ? r.served_at.toISOString() : '',
            r.items ?? '',
            r.total_cents,
          ]
            .map(csvCell)
            .join(','),
        );

        reply
          .header('Content-Type', 'text/csv; charset=utf-8')
          .header('Content-Disposition', `attachment; filename="orders-${day}.csv"`)
          .send([header, ...lines].join('\r\n'));
      },
    });
  };
}
