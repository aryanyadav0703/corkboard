import { z } from 'zod';
import { ORDER_STATUSES } from './order-rules.js';

const trimmed = (min: number, max: number) => z.string().transform((s) => s.trim()).pipe(z.string().min(min).max(max));

/** Query-param string that drops empty values instead of rejecting them —
 *  a cleared filter input in the UI arrives as `waiterId=`, not an absent param. */
const optionalQuery = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    trimmed(1, max).optional(),
  );

/* ---------- auth ---------- */

export const loginSchema = z.object({
  email: z.email().max(120),
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

/* ---------- menu ---------- */

export const menuItemCreateSchema = z.object({
  name: trimmed(1, 80),
  priceCents: z.number().int().min(0).max(10_000_00),
  available: z.boolean().optional().default(true),
});
export type MenuItemCreateInput = z.input<typeof menuItemCreateSchema>;

export const menuItemUpdateSchema = z
  .object({
    name: trimmed(1, 80).optional(),
    priceCents: z.number().int().min(0).max(10_000_00).optional(),
    available: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'nothing to update' });

export const menuItemBulkSchema = z
  .object({
    itemIds: z.array(z.string().min(1)).min(1, 'select at least one item'),
    priceCents: z.number().int().min(0).max(10_000_00).optional(),
    available: z.boolean().optional(),
  })
  .refine((v) => v.priceCents !== undefined || v.available !== undefined, {
    message: 'provide a new price or an availability change',
  });
export type MenuItemBulkInput = z.input<typeof menuItemBulkSchema>;

/* ---------- orders ---------- */

export const orderLineInputSchema = z.object({
  menuItemId: z.string().min(1),
  quantity: z.number().int().min(1).max(50),
  instructions: trimmed(0, 300).optional().transform((s) => (s === '' ? undefined : s)),
});

export const orderCreateSchema = z.object({
  tableNumber: trimmed(1, 20),
  items: z.array(orderLineInputSchema).max(50).optional().default([]),
});
export type OrderCreateInput = z.input<typeof orderCreateSchema>;

export const lineAddSchema = orderLineInputSchema;

export const lineVoidSchema = z.object({
  reason: trimmed(1, 300),
});

export const statusUpdateSchema = z.object({
  status: z.enum(ORDER_STATUSES),
});

export const noteAddSchema = z.object({
  body: trimmed(1, 500),
});

export const collaboratorAddSchema = z.object({
  waiterId: z.string().min(1),
});

/* ---------- order list query ---------- */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

export const ordersQuerySchema = z.object({
  q: optionalQuery(40),
  status: z.enum(ORDER_STATUSES).optional(),
  waiterId: optionalQuery(64),
  date: dateStr.optional(),
  sort: z.enum(['placed_at', 'status', 'table_number']).default('placed_at'),
  dir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(5).max(100).default(20),
  includeArchived: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === 'true'),
  mine: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => v === true || v === 'true'),
});
export type OrdersQuery = z.output<typeof ordersQuerySchema>;

export const exportQuerySchema = z.object({
  date: dateStr.optional(),
});
