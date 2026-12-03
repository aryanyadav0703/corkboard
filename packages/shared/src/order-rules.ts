/**
 * Order lifecycle rules — the single vocabulary shared by the API (validation),
 * the database (enforcement) and the web UI (affordances).
 *
 * The database re-declares the transition map in `order_status_guard`; when you
 * change one, change the other. Documented in docs/schema.md.
 */

export const ORDER_STATUSES = [
  'placed',
  'accepted',
  'preparing',
  'ready',
  'served',
  'cancelled',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const LINE_STATUSES = ['active', 'void'] as const;
export type LineStatus = (typeof LINE_STATUSES)[number];

/** An order is "open" while it is before Served or Cancelled (Ready still counts). */
export const OPEN_STATUSES: readonly OrderStatus[] = ['placed', 'accepted', 'preparing', 'ready'];

export function isOpen(status: OrderStatus): boolean {
  return (OPEN_STATUSES as readonly string[]).includes(status);
}

/**
 * Legal status transitions. Cancel is only possible before the kitchen starts
 * Preparing; after that the order must run to Served (lines can still be voided).
 */
export const LEGAL_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  placed: ['accepted', 'cancelled'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready'],
  ready: ['served'],
  served: [],
  cancelled: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return (LEGAL_TRANSITIONS[from] as readonly string[]).includes(to);
}

export function canCancelOrder(status: OrderStatus): boolean {
  return status === 'placed' || status === 'accepted';
}

/** Lines can be added at any point before the order is Served (and it must not be Cancelled). */
export function canAddLines(status: OrderStatus): boolean {
  return isOpen(status);
}

/** A line can be voided for as long as the order remains open. */
export function canVoidLines(status: OrderStatus): boolean {
  return isOpen(status);
}

export const STATUS_FLOW: readonly OrderStatus[] = ['placed', 'accepted', 'preparing', 'ready', 'served'];

export function statusStep(status: OrderStatus): number {
  return STATUS_FLOW.indexOf(status);
}
