import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../lib/api';
import { StatusBadge, Money, fmtDateTime } from '../components/Layout';
import { formatCents, isOpen, STATUS_FLOW, statusStep } from '@corkboard/shared';
import type { MenuItem, OrderDetail, Staff } from '@corkboard/shared';

/** The next legal step(s) in the happy path — affordances follow the server's rules. */
function nextSteps(status: OrderDetail['status']): Array<{ to: OrderDetail['status']; label: string }> {
  switch (status) {
    case 'placed':
      return [
        { to: 'accepted', label: 'Accept' },
        { to: 'cancelled', label: 'Cancel order' },
      ];
    case 'accepted':
      return [
        { to: 'preparing', label: 'Start preparing' },
        { to: 'cancelled', label: 'Cancel order' },
      ];
    case 'preparing':
      return [{ to: 'ready', label: 'Mark ready' }];
    case 'ready':
      return [{ to: 'served', label: 'Mark served' }];
    default:
      return [];
  }
}

export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [waiters, setWaiters] = useState<Staff[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!id) return;
    api
      .get<OrderDetail>(`/api/orders/${id}`)
      .then(setOrder)
      .catch((e) => setError(e instanceof Error ? e.message : 'failed to load'));
  }, [id]);

  useEffect(() => {
    load();
    api.get<MenuItem[]>('/api/menu-items').then(setMenuItems).catch(() => {});
    api.get<Staff[]>('/api/staff').then(setWaiters).catch(() => {});
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'action failed');
    } finally {
      setBusy(false);
    }
  };

  if (error && !order) return <p className="text-red-600">{error}</p>;
  if (!order) return <p className="text-stone-500">Loading order…</p>;

  const open = isOpen(order.status);
  const flow = ['placed', 'accepted', 'preparing', 'ready', 'served'] as const;
  const currentStep = order.status === 'cancelled' ? -1 : statusStep(order.status);

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 flex-wrap">
        <Link to="/orders" className="text-sm text-stone-500 hover:underline">
          ← Orders
        </Link>
        <h1 className="text-xl font-bold">Table {order.tableNumber}</h1>
        <StatusBadge status={order.status} />
        {order.archived && <span className="text-sm text-stone-400">(archived)</span>}
        <span className="text-sm text-stone-500">
          waiter {order.primaryWaiterName} · open {order.minutesOpen} min
        </span>
        <div className="ml-auto flex gap-2">
          {nextSteps(order.status).map(({ to, label }) => (
            <button
              key={to}
              disabled={busy}
              onClick={() => void act(() => api.post(`/api/orders/${order.id}/status`, { status: to }))}
              className={`rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${
                to === 'cancelled'
                  ? 'border border-red-300 text-red-700 hover:bg-red-50'
                  : 'bg-stone-900 text-stone-50 hover:bg-stone-700'
              }`}
            >
              {label}
            </button>
          ))}
          <button
            disabled={busy}
            onClick={() =>
              void act(() => api.post(`/api/orders/${order.id}/${order.archived ? 'restore' : 'archive'}`))
            }
            className="rounded-md border border-stone-300 px-3 py-1.5 text-sm font-medium hover:bg-stone-100 disabled:opacity-50"
          >
            {order.archived ? 'Restore' : 'Archive'}
          </button>
        </div>
      </div>

      {/* lifecycle progress */}
      <div className="flex items-center gap-1 text-xs">
        {flow.map((s, i) => (
          <div key={s} className="flex items-center gap-1">
            {i > 0 && <span className="text-stone-300">→</span>}
            <span
              className={`rounded-full px-2.5 py-1 font-medium capitalize ${
                order.status === 'cancelled'
                  ? 'bg-stone-100 text-stone-400'
                  : i <= currentStep
                    ? 'bg-stone-900 text-stone-50'
                    : 'bg-stone-100 text-stone-400'
              }`}
            >
              {s}
            </span>
          </div>
        ))}
        {order.status === 'cancelled' && <span className="ml-2 text-red-600 font-medium">cancelled</span>}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="bg-white rounded-xl border border-stone-200 p-5">
          <h2 className="font-semibold mb-3">
            Lines — total <Money cents={order.totalCents} />
          </h2>
          <ul className="divide-y divide-stone-100">
            {order.lines.map((l) => (
              <li key={l.id} className="py-2.5 flex items-start gap-3">
                <div className="flex-1">
                  <span className={`font-medium ${l.status === 'void' ? 'line-through text-stone-400' : ''}`}>
                    {l.quantity}× {l.menuItemName}
                  </span>
                  {l.instructions && <span className="block text-xs text-stone-500">↳ {l.instructions}</span>}
                  {l.status === 'void' && (
                    <span className="block text-xs text-red-600">voided — {l.voidReason}</span>
                  )}
                </div>
                <span className={`text-sm tabular-nums ${l.status === 'void' ? 'text-stone-300 line-through' : ''}`}>
                  {formatCents(l.lineTotalCents)}
                </span>
                {l.status === 'active' && open && (
                  <VoidButton
                    disabled={busy}
                    onConfirm={(reason) => void act(() => api.post(`/api/orders/${order.id}/lines/${l.id}/void`, { reason }))}
                  />
                )}
              </li>
            ))}
            {order.lines.length === 0 && <li className="py-4 text-stone-500 text-sm">No lines yet.</li>}
          </ul>

          {open && (
            <AddLineForm
              disabled={busy}
              menuItems={menuItems.filter((m) => m.available && !m.archived)}
              onAdd={(line) => void act(() => api.post(`/api/orders/${order.id}/lines`, line))}
            />
          )}
        </section>

        <div className="space-y-6">
          <section className="bg-white rounded-xl border border-stone-200 p-5">
            <h2 className="font-semibold mb-3">Collaborators</h2>
            <ul className="text-sm space-y-1">
              <li className="text-stone-600">
                {order.primaryWaiterName} <span className="text-xs text-stone-400">(primary)</span>
              </li>
              {order.collaborators.map((c) => (
                <li key={c.waiterId} className="text-stone-600">
                  {c.waiterName} <span className="text-xs text-stone-400">(collaborator)</span>
                </li>
              ))}
            </ul>
            {open && (
              <AddCollaboratorForm
                disabled={busy}
                waiters={waiters.filter((w) => w.role === 'waiter' && w.id !== order.primaryWaiterId && !order.collaborators.some((c) => c.waiterId === w.id))}
                onAdd={(waiterId) => void act(() => api.post(`/api/orders/${order.id}/collaborators`, { waiterId }))}
              />
            )}
          </section>

          <section className="bg-white rounded-xl border border-stone-200 p-5">
            <h2 className="font-semibold mb-3">Notes</h2>
            <NoteForm
              disabled={busy}
              onAdd={(body) => void act(() => api.post(`/api/orders/${order.id}/notes`, { body }))}
            />
          </section>
        </div>
      </div>

      {/* requirement 9: append-only timeline */}
      <section className="bg-white rounded-xl border border-stone-200 p-5">
        <h2 className="font-semibold mb-1">Timeline</h2>
        <p className="text-xs text-stone-400 mb-3">
          Written as it happened — nothing on this timeline can be edited or deleted, even by managers.
        </p>
        <ol className="space-y-2.5">
          {order.timeline.map((e) => (
            <li key={e.id} className="flex items-baseline gap-3 text-sm">
              <span className="text-xs text-stone-400 tabular-nums w-32 shrink-0">{fmtDateTime(e.createdAt)}</span>
              <span className="text-stone-700">{describeEvent(e)}</span>
              {e.actorName && <span className="text-xs text-stone-400">— {e.actorName}</span>}
            </li>
          ))}
          {order.timeline.length === 0 && <li className="text-stone-500 text-sm">Nothing recorded yet.</li>}
        </ol>
      </section>
    </div>
  );
}

function describeEvent(e: OrderDetail['timeline'][number]): string {
  const d = e.data as Record<string, unknown>;
  switch (e.kind) {
    case 'status_changed':
      return `status ${String(d.from)} → ${String(d.to)}`;
    case 'line_added':
      return `added ${Number(d.quantity)}× ${String(d.name)}${d.instructions ? ` (${String(d.instructions)})` : ''} at ${formatCents(Number(d.unit_price_cents))}`;
    case 'line_voided':
      return `voided ${Number(d.quantity)}× ${String(d.name)} — “${String(d.reason)}”`;
    case 'collaborator_added':
      return `added ${String(d.waiter_name)} as collaborator`;
    case 'note_added':
      return `note: “${String(d.note)}”`;
    case 'order_archived':
      return 'order archived';
    case 'order_restored':
      return 'order restored';
    case 'alert_acknowledged':
      return 'slow-order alert acknowledged';
    default:
      return e.kind;
  }
}

function VoidButton({ disabled, onConfirm }: { disabled: boolean; onConfirm: (reason: string) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open) {
    return (
      <button
        disabled={disabled}
        onClick={() => setOpen(true)}
        className="text-xs text-red-600 hover:underline shrink-0"
      >
        void
      </button>
    );
  }
  return (
    <form
      className="flex gap-1 items-center"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim()) {
          onConfirm(reason.trim());
          setOpen(false);
        }
      }}
    >
      <input
        autoFocus
        placeholder="reason (required)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="w-40 rounded border border-stone-300 px-2 py-1 text-xs"
      />
      <button type="submit" className="text-xs font-semibold text-red-700 hover:underline">
        confirm
      </button>
      <button type="button" onClick={() => setOpen(false)} className="text-xs text-stone-400">
        ✕
      </button>
    </form>
  );
}

function AddLineForm({
  menuItems,
  disabled,
  onAdd,
}: {
  menuItems: MenuItem[];
  disabled: boolean;
  onAdd: (line: { menuItemId: string; quantity: number; instructions?: string }) => void;
}) {
  const [menuItemId, setMenuItemId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [instructions, setInstructions] = useState('');
  return (
    <form
      className="mt-4 pt-4 border-t border-stone-100 flex gap-2 items-center flex-wrap"
      onSubmit={(e) => {
        e.preventDefault();
        if (!menuItemId) return;
        onAdd({ menuItemId, quantity, instructions: instructions || undefined });
        setMenuItemId('');
        setQuantity(1);
        setInstructions('');
      }}
    >
      <select
        value={menuItemId}
        onChange={(e) => setMenuItemId(e.target.value)}
        className="flex-1 min-w-40 rounded-md border border-stone-300 px-3 py-2 text-sm"
      >
        <option value="">Add an item…</option>
        {menuItems.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name} — {formatCents(m.priceCents)}
          </option>
        ))}
      </select>
      <input
        type="number"
        min={1}
        max={50}
        value={quantity}
        onChange={(e) => setQuantity(Number(e.target.value))}
        className="w-16 rounded-md border border-stone-300 px-2 py-2 text-sm"
      />
      <input
        placeholder="instructions…"
        value={instructions}
        onChange={(e) => setInstructions(e.target.value)}
        className="w-40 rounded-md border border-stone-300 px-3 py-2 text-sm"
      />
      <button
        type="submit"
        disabled={disabled || !menuItemId}
        className="rounded-md bg-stone-900 text-stone-50 px-3 py-2 text-sm font-medium disabled:opacity-50"
      >
        Add
      </button>
    </form>
  );
}

function AddCollaboratorForm({
  waiters,
  disabled,
  onAdd,
}: {
  waiters: Staff[];
  disabled: boolean;
  onAdd: (waiterId: string) => void;
}) {
  const [waiterId, setWaiterId] = useState('');
  return (
    <form
      className="mt-3 flex gap-2 items-center"
      onSubmit={(e) => {
        e.preventDefault();
        if (!waiterId) return;
        onAdd(waiterId);
        setWaiterId('');
      }}
    >
      <select
        value={waiterId}
        onChange={(e) => setWaiterId(e.target.value)}
        className="flex-1 rounded-md border border-stone-300 px-3 py-2 text-sm"
      >
        <option value="">Add a waiter…</option>
        {waiters.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={disabled || !waiterId}
        className="rounded-md border border-stone-300 px-3 py-2 text-sm hover:bg-stone-100 disabled:opacity-50"
      >
        Add
      </button>
    </form>
  );
}

function NoteForm({ disabled, onAdd }: { disabled: boolean; onAdd: (body: string) => void }) {
  const [body, setBody] = useState('');
  return (
    <form
      className="flex gap-2 items-center"
      onSubmit={(e) => {
        e.preventDefault();
        if (!body.trim()) return;
        onAdd(body.trim());
        setBody('');
      }}
    >
      <input
        placeholder="leave a note for the timeline…"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        className="flex-1 rounded-md border border-stone-300 px-3 py-2 text-sm"
      />
      <button
        type="submit"
        disabled={disabled || !body.trim()}
        className="rounded-md border border-stone-300 px-3 py-2 text-sm hover:bg-stone-100 disabled:opacity-50"
      >
        Note
      </button>
    </form>
  );
}
