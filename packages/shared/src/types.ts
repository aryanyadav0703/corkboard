/** DTOs exchanged over the wire — camelCase on the boundary, always. */

export type Role = 'manager' | 'waiter';

export interface Staff {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface MenuItem {
  id: string;
  name: string;
  priceCents: number;
  available: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrderLine {
  id: string;
  orderId: string;
  menuItemId: string;
  menuItemName: string;
  unitPriceCents: number;
  quantity: number;
  instructions: string | null;
  status: 'active' | 'void';
  voidReason: string | null;
  createdAt: string;
  lineTotalCents: number;
}

export interface Collaborator {
  waiterId: string;
  waiterName: string;
  addedAt: string;
}

export type TimelineEventKind =
  | 'status_changed'
  | 'line_added'
  | 'line_voided'
  | 'collaborator_added'
  | 'note_added'
  | 'order_archived'
  | 'order_restored'
  | 'alert_acknowledged';

export interface TimelineEvent {
  id: number;
  orderId: string;
  kind: TimelineEventKind;
  actorId: string | null;
  actorName: string | null;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface OrderSummary {
  id: string;
  tableNumber: string;
  status: import('./order-rules.js').OrderStatus;
  primaryWaiterId: string;
  primaryWaiterName: string;
  collaboratorCount: number;
  lineCount: number;
  totalCents: number;
  archived: boolean;
  placedAt: string;
  updatedAt: string;
  /** minutes since placed, computed by the server at read time */
  minutesOpen: number;
}

export interface OrderDetail extends OrderSummary {
  lines: OrderLine[];
  collaborators: Collaborator[];
  timeline: TimelineEvent[];
}

export interface OrdersPage {
  rows: OrderSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AlertItem {
  order: OrderSummary;
  minutesOpen: number;
  acknowledgedAt: string | null;
}

export interface WaiterBreakdown {
  waiterId: string;
  waiterName: string;
  openNow: number;
  placedToday: number;
  servedToday: number;
}

export interface ServedPerDay {
  day: string; // YYYY-MM-DD
  served: number;
}

export interface Dashboard {
  openOrders: number;
  placedToday: number;
  servedToday: number;
  revenueTodayCents: number;
  byStatus: Record<string, number>;
  byWaiter: WaiterBreakdown[];
  servedPerDay: ServedPerDay[];
}

export interface BulkMenuItemResult {
  itemId: string;
  itemName: string;
  ok: boolean;
  message?: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
