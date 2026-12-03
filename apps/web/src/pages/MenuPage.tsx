import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { formatCents } from '@corkboard/shared';
import type { BulkMenuItemResult, MenuItem } from '@corkboard/shared';

export function MenuPage() {
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .get<MenuItem[]>(`/api/menu-items?includeArchived=${showArchived}`)
      .then(setItems)
      .catch((e) => setError(e instanceof Error ? e.message : 'failed to load'));
  }, [showArchived]);

  useEffect(load, [load]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const bulk = async (payload: { priceCents?: number; available?: boolean }) => {
    setBusy(true);
    setBulkMessage(null);
    try {
      const res = await api.post<{ results: BulkMenuItemResult[] }>('/api/menu-items/bulk', {
        itemIds: [...selected],
        ...payload,
      });
      const ok = res.results.filter((r) => r.ok).length;
      const failed = res.results.filter((r) => !r.ok);
      setBulkMessage(
        [
          `${ok} of ${res.results.length} updated`,
          ...failed.map((f) => `✕ ${f.itemName || f.itemId}: ${f.message}`),
        ].join(' · '),
      );
      setSelected(new Set());
      load();
    } catch (e) {
      setBulkMessage(e instanceof Error ? e.message : 'bulk update failed');
    } finally {
      setBusy(false);
    }
  };

  if (error) return <p className="text-red-600">{error}</p>;
  if (!items) return <p className="text-stone-500">Loading menu…</p>;

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-bold">Menu</h1>
        <a
          href={`/api/export/orders.csv?date=${today}`}
          className="rounded-md border border-stone-300 px-3 py-2 text-sm font-medium hover:bg-stone-100"
          download
        >
          ⬇ Export today’s orders (CSV)
        </a>
      </div>

      <AddItemForm onAdded={load} />

      <label className="flex items-center gap-2 text-sm text-stone-600">
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
        Show archived items
      </label>

      {/* bulk toolbar — per-item results reported, batch never fails wholesale */}
      {selected.size > 0 && (
        <div className="bg-stone-900 text-stone-50 rounded-xl p-4 flex items-center gap-3 flex-wrap">
          <span className="text-sm font-medium">{selected.size} selected</span>
          <BulkPriceForm disabled={busy} onApply={(cents) => void bulk({ priceCents: cents })} />
          <div className="flex gap-2">
            <button
              disabled={busy}
              onClick={() => void bulk({ available: true })}
              className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium hover:bg-green-500 disabled:opacity-50"
            >
              Mark available
            </button>
            <button
              disabled={busy}
              onClick={() => void bulk({ available: false })}
              className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium hover:bg-red-500 disabled:opacity-50"
            >
              Mark unavailable (86)
            </button>
          </div>
          <button onClick={() => setSelected(new Set())} className="text-sm text-stone-300 hover:underline ml-auto">
            clear selection
          </button>
        </div>
      )}
      {bulkMessage && <p className="text-sm text-stone-700">{bulkMessage}</p>}

      <div className="bg-white rounded-xl border border-stone-200 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-stone-500 border-b border-stone-200">
              <th className="px-4 py-3 w-8"></th>
              <th className="px-4 py-3 font-medium">Item</th>
              <th className="px-4 py-3 font-medium text-right">Price</th>
              <th className="px-4 py-3 font-medium">Available</th>
              <th className="px-4 py-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((m) => (
              <tr key={m.id} className="border-b border-stone-100 last:border-0">
                <td className="px-4 py-3">
                  <input type="checkbox" checked={selected.has(m.id)} onChange={() => toggle(m.id)} />
                </td>
                <td className="px-4 py-3 font-medium">
                  {m.name}
                  {m.archived && <span className="ml-2 text-xs text-stone-400">(archived)</span>}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  <InlinePrice item={m} disabled={busy} onSaved={load} />
                </td>
                <td className="px-4 py-3">
                  <button
                    disabled={busy}
                    onClick={async () => {
                      await api.patch(`/api/menu-items/${m.id}`, { available: !m.available });
                      load();
                    }}
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      m.available ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {m.available ? 'available' : '86’d'}
                  </button>
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    disabled={busy}
                    onClick={async () => {
                      await api.patch(`/api/menu-items/${m.id}`, { archived: !m.archived });
                      if (!showArchived && m.archived === false) setSelected(new Set());
                      load();
                    }}
                    className="text-xs text-stone-500 hover:underline"
                  >
                    {m.archived ? 'restore' : 'archive'}
                  </button>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-stone-500">
                  Nothing on the menu yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function InlinePrice({ item, disabled, onSaved }: { item: MenuItem; disabled: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState((item.priceCents / 100).toFixed(2));
  if (!editing) {
    return (
      <button onClick={() => setEditing(true)} className="hover:underline" title="click to edit price">
        {formatCents(item.priceCents)}
      </button>
    );
  }
  return (
    <form
      className="inline-flex gap-1 items-center"
      onSubmit={async (e) => {
        e.preventDefault();
        const cents = Math.round(Number(value) * 100);
        try {
          await api.patch(`/api/menu-items/${item.id}`, { priceCents: cents });
          setEditing(false);
          onSaved();
        } catch (err) {
          alert(err instanceof Error ? err.message : 'failed');
        }
      }}
    >
      <input
        autoFocus
        type="number"
        step="0.01"
        min="0"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="w-20 rounded border border-stone-300 px-2 py-1 text-sm tabular-nums"
      />
      <button type="submit" disabled={disabled} className="text-xs font-semibold text-stone-700 hover:underline">
        save
      </button>
      <button type="button" onClick={() => setEditing(false)} className="text-xs text-stone-400">
        ✕
      </button>
    </form>
  );
}

function BulkPriceForm({ disabled, onApply }: { disabled: boolean; onApply: (cents: number) => void }) {
  const [value, setValue] = useState('');
  return (
    <form
      className="flex gap-2 items-center"
      onSubmit={(e) => {
        e.preventDefault();
        const cents = Math.round(Number(value) * 100);
        if (Number.isFinite(cents) && cents >= 0) {
          onApply(cents);
          setValue('');
        }
      }}
    >
      <span className="text-sm text-stone-300">set price $</span>
      <input
        type="number"
        step="0.01"
        min="0"
        placeholder="12.50"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="w-24 rounded-md bg-stone-800 border border-stone-700 px-2 py-1.5 text-sm tabular-nums"
      />
      <button
        type="submit"
        disabled={disabled || !value}
        className="rounded-md bg-stone-50 text-stone-900 px-3 py-1.5 text-sm font-medium disabled:opacity-50"
      >
        Apply price
      </button>
    </form>
  );
}

function AddItemForm({ onAdded }: { onAdded: () => void }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="bg-white rounded-xl border border-stone-200 p-4 flex gap-2 items-center flex-wrap"
      onSubmit={async (e: FormEvent) => {
        e.preventDefault();
        setError(null);
        const cents = Math.round(Number(price) * 100);
        try {
          await api.post('/api/menu-items', { name, priceCents: cents });
          setName('');
          setPrice('');
          onAdded();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'failed to add');
        }
      }}
    >
      <span className="text-sm font-medium text-stone-700">New item:</span>
      <input
        required
        placeholder="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="rounded-md border border-stone-300 px-3 py-2 text-sm"
      />
      <input
        required
        type="number"
        step="0.01"
        min="0"
        placeholder="Price $"
        value={price}
        onChange={(e) => setPrice(e.target.value)}
        className="w-28 rounded-md border border-stone-300 px-3 py-2 text-sm tabular-nums"
      />
      <button type="submit" className="rounded-md bg-stone-900 text-stone-50 px-3 py-2 text-sm font-semibold">
        Add
      </button>
      {error && <span className="text-sm text-red-600">{error}</span>}
    </form>
  );
}
