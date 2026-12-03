import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { StatusBadge } from '../components/Layout';
import type { AlertItem } from '@corkboard/shared';

export function AlertsPage() {
  const [items, setItems] = useState<AlertItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<{ items: AlertItem[] }>('/api/alerts')
      .then((r) => setItems(r.items))
      .catch((e) => setError(e instanceof Error ? e.message : 'failed to load'));
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  const acknowledge = async (orderId: string) => {
    setBusyId(orderId);
    try {
      await api.post(`/api/orders/${orderId}/acknowledge-alert`);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed to acknowledge');
    } finally {
      setBusyId(null);
    }
  };

  if (error) return <p className="text-red-600">{error}</p>;
  if (!items) return <p className="text-stone-500">Loading alerts…</p>;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">Slow-order alerts</h1>
      <p className="text-sm text-stone-500">
        Open orders sitting longer than 15 minutes without reaching Ready. Acknowledging clears an alert for
        10 minutes — it comes back if the order still isn’t Ready.
      </p>

      {items.length === 0 ? (
        <div className="bg-white rounded-xl border border-stone-200 p-8 text-center text-stone-500">
          Nothing slow right now. 🎉
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map(({ order, minutesOpen }) => (
            <li key={order.id} className="bg-white rounded-xl border border-red-200 p-4 flex items-center gap-4 flex-wrap">
              <div className="flex-1 min-w-52">
                <Link to={`/orders/${order.id}`} className="font-semibold hover:underline">
                  Table {order.tableNumber}
                </Link>{' '}
                <StatusBadge status={order.status} />
                <div className="text-sm text-stone-500 mt-0.5">
                  {order.primaryWaiterName} · <span className="text-red-600 font-medium">{minutesOpen} min open</span> ·{' '}
                  total {`$${(order.totalCents / 100).toFixed(2)}`}
                </div>
              </div>
              <button
                onClick={() => void acknowledge(order.id)}
                disabled={busyId === order.id}
                className="rounded-md border border-stone-300 px-3 py-1.5 text-sm font-medium hover:bg-stone-100 disabled:opacity-50"
              >
                {busyId === order.id ? 'Acknowledging…' : 'Acknowledge'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
