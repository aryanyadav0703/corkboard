import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, qs } from '../lib/api';
import { StatusBadge, fmtDateTime } from '../components/Layout';
import { formatCents } from '@corkboard/shared';
import type { MenuItem, OrdersPage, OrderStatus, Staff } from '@corkboard/shared';

const STATUS_OPTIONS: OrderStatus[] = ['placed', 'accepted', 'preparing', 'ready', 'served', 'cancelled'];

export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState<OrdersPage | null>(null);
  const [waiters, setWaiters] = useState<Staff[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const q = params.get('q') ?? '';
  const status = params.get('status') ?? '';
  const waiterId = params.get('waiterId') ?? '';
  const date = params.get('date') ?? '';
  const sort = params.get('sort') ?? 'placed_at';
  const dir = params.get('dir') ?? 'desc';
  const pageNum = Number(params.get('page') ?? '1');
  const includeArchived = params.get('includeArchived') === 'true';

  const update = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === '') next.delete(key);
      else next.set(key, value);
    }
    if (!('page' in patch)) next.delete('page'); // any filter change resets to page 1
    setParams(next, { replace: true });
  };

  useEffect(() => {
    api.get<Staff[]>('/api/staff').then(setWaiters).catch(() => {});
    api
      .get<MenuItem[]>('/api/menu-items')
      .then(setMenuItems)
      .catch(() => {});
  }, []);

  const load = useCallback(() => {
    api
      .get<OrdersPage>(
        `/api/orders${qs({ q, status, waiterId, date, sort, dir, page: pageNum, pageSize: 20, includeArchived })}`,
      )
      .then(setPage)
      .catch((e) => setError(e instanceof Error ? e.message : 'failed to load'));
  }, [q, status, waiterId, date, sort, dir, pageNum, includeArchived]);

  useEffect(load, [load]);

  if (error) return <p className="text-red-600">{error}</p>;
  if (!page) return <p className="text-stone-500">Loading orders…</p>;

  const totalPages = Math.max(1, Math.ceil(page.total / page.pageSize));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-bold">Orders</h1>
        <NewOrderButton menuItems={menuItems} onCreated={load} />
      </div>

      {/* server-side search / filter / sort — the server holds the truth */}
      <div className="bg-white rounded-xl border border-stone-200 p-4 grid gap-3 md:grid-cols-6">
        <input
          placeholder="Search table…"
          defaultValue={q}
          onBlur={(e) => update({ q: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && update({ q: (e.target as HTMLInputElement).value })}
          className="rounded-md border border-stone-300 px-3 py-2 text-sm md:col-span-2"
        />
        <select
          value={status}
          onChange={(e) => update({ status: e.target.value })}
          className="rounded-md border border-stone-300 px-3 py-2 text-sm"
        >
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={waiterId}
          onChange={(e) => update({ waiterId: e.target.value })}
          className="rounded-md border border-stone-300 px-3 py-2 text-sm"
        >
          <option value="">All waiters</option>
          {waiters.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={date}
          onChange={(e) => update({ date: e.target.value })}
          className="rounded-md border border-stone-300 px-3 py-2 text-sm"
        />
        <select
          value={`${sort}:${dir}`}
          onChange={(e) => {
            const [s, d] = e.target.value.split(':');
            update({ sort: s, dir: d });
          }}
          className="rounded-md border border-stone-300 px-3 py-2 text-sm"
        >
          <option value="placed_at:desc">Newest first</option>
          <option value="placed_at:asc">Oldest first</option>
          <option value="status:asc">By status</option>
          <option value="table_number:asc">By table</option>
          <option value="table_number:desc">By table ↓</option>
        </select>
      </div>

      <label className="flex items-center gap-2 text-sm text-stone-600">
        <input
          type="checkbox"
          checked={includeArchived}
          onChange={(e) => update({ includeArchived: e.target.checked ? 'true' : undefined })}
        />
        Include archived
      </label>

      <div className="bg-white rounded-xl border border-stone-200 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-stone-500 border-b border-stone-200">
              <th className="px-4 py-3 font-medium">Table</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Waiter</th>
              <th className="px-4 py-3 font-medium text-right">Lines</th>
              <th className="px-4 py-3 font-medium text-right">Total</th>
              <th className="px-4 py-3 font-medium text-right">Open for</th>
              <th className="px-4 py-3 font-medium text-right">Placed</th>
            </tr>
          </thead>
          <tbody>
            {page.rows.map((o) => (
              <tr key={o.id} className="border-b border-stone-100 last:border-0 hover:bg-stone-50">
                <td className="px-4 py-3 font-medium">
                  <Link to={`/orders/${o.id}`} className="hover:underline">
                    {o.tableNumber}
                  </Link>
                  {o.archived && <span className="ml-2 text-xs text-stone-400">(archived)</span>}
                </td>
                <td className="px-4 py-3">
                  <StatusBadge status={o.status} />
                </td>
                <td className="px-4 py-3">
                  {o.primaryWaiterName}
                  {o.collaboratorCount > 0 && (
                    <span className="text-xs text-stone-400"> +{o.collaboratorCount}</span>
                  )}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{o.lineCount}</td>
                <td className="px-4 py-3 text-right tabular-nums">{formatCents(o.totalCents)}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {['placed', 'accepted', 'preparing', 'ready'].includes(o.status) ? `${o.minutesOpen} min` : '—'}
                </td>
                <td className="px-4 py-3 text-right text-stone-500">{fmtDateTime(o.placedAt)}</td>
              </tr>
            ))}
            {page.rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-stone-500">
                  No orders match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm">
        <span className="text-stone-500">
          {page.total} match{page.total === 1 ? '' : 'es'}
        </span>
        <div className="flex items-center gap-2">
          <button
            disabled={pageNum <= 1}
            onClick={() => update({ page: String(pageNum - 1) })}
            className="rounded-md border border-stone-300 px-3 py-1.5 disabled:opacity-40 hover:bg-stone-100"
          >
            ← Prev
          </button>
          <span className="tabular-nums text-stone-600">
            Page {pageNum} of {totalPages}
          </span>
          <button
            disabled={pageNum >= totalPages}
            onClick={() => update({ page: String(pageNum + 1) })}
            className="rounded-md border border-stone-300 px-3 py-1.5 disabled:opacity-40 hover:bg-stone-100"
          >
            Next →
          </button>
        </div>
      </div>
    </div>
  );
}

function NewOrderButton({ menuItems, onCreated }: { menuItems: MenuItem[]; onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="rounded-md bg-stone-900 text-stone-50 px-4 py-2 text-sm font-semibold hover:bg-stone-700"
      >
        + New order
      </button>
      {open && <NewOrderModal menuItems={menuItems} onClose={() => setOpen(false)} onCreated={onCreated} />}
    </>
  );
}

interface DraftLine {
  menuItemId: string;
  quantity: number;
  instructions: string;
}

function NewOrderModal({
  menuItems,
  onClose,
  onCreated,
}: {
  menuItems: MenuItem[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [tableNumber, setTableNumber] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([{ menuItemId: '', quantity: 1, instructions: '' }]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/orders', {
        tableNumber,
        items: lines
          .filter((l) => l.menuItemId)
          .map((l) => ({ menuItemId: l.menuItemId, quantity: l.quantity, instructions: l.instructions || undefined })),
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to create order');
    } finally {
      setBusy(false);
    }
  };

  const setLine = (i: number, patch: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  return (
    <div className="fixed inset-0 bg-stone-900/40 flex items-center justify-center p-4 z-10" onClick={onClose}>
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        className="bg-white rounded-xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
      >
        <h2 className="text-lg font-bold">New order</h2>
        <label className="block">
          <span className="text-sm font-medium text-stone-700">Table number</span>
          <input
            required
            value={tableNumber}
            onChange={(e) => setTableNumber(e.target.value)}
            placeholder="e.g. T5, Patio-2, Bar-1"
            className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
          />
        </label>

        <div className="space-y-2">
          <span className="text-sm font-medium text-stone-700">Items</span>
          {lines.map((line, i) => (
            <div key={i} className="flex gap-2 items-center">
              <select
                value={line.menuItemId}
                onChange={(e) => setLine(i, { menuItemId: e.target.value })}
                className="flex-1 rounded-md border border-stone-300 px-3 py-2 text-sm"
              >
                <option value="">Choose item…</option>
                {menuItems
                  .filter((m) => m.available && !m.archived)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} — {formatCents(m.priceCents)}
                    </option>
                  ))}
              </select>
              <input
                type="number"
                min={1}
                max={50}
                value={line.quantity}
                onChange={(e) => setLine(i, { quantity: Number(e.target.value) })}
                className="w-16 rounded-md border border-stone-300 px-2 py-2 text-sm"
              />
              <input
                placeholder="instructions…"
                value={line.instructions}
                onChange={(e) => setLine(i, { instructions: e.target.value })}
                className="w-44 rounded-md border border-stone-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
                className="text-stone-400 hover:text-red-600 px-1"
                aria-label="remove line"
              >
                ✕
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setLines((prev) => [...prev, { menuItemId: '', quantity: 1, instructions: '' }])}
            className="text-sm text-stone-600 hover:underline"
          >
            + add another item
          </button>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-md border border-stone-300 px-4 py-2 text-sm">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-stone-900 text-stone-50 px-4 py-2 text-sm font-semibold hover:bg-stone-700 disabled:opacity-50"
          >
            {busy ? 'Placing…' : 'Place order'}
          </button>
        </div>
      </form>
    </div>
  );
}
