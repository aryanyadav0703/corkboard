import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/api';
import { formatCents } from '@corkboard/shared';
import type { Dashboard } from '@corkboard/shared';

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-white rounded-xl border border-stone-200 p-5">
      <div className="text-sm text-stone-500">{label}</div>
      <div className="text-2xl font-bold mt-1 tabular-nums">{value}</div>
    </div>
  );
}

export function DashboardPage() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<Dashboard>('/api/dashboard')
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : 'failed to load'));
  }, []);

  if (error) return <p className="text-red-600">{error}</p>;
  if (!data) return <p className="text-stone-500">Loading dashboard…</p>;

  const statuses = ['placed', 'accepted', 'preparing', 'ready', 'served', 'cancelled'];

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">Today at a glance</h1>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard label="Open orders" value={data.openOrders} />
        <StatCard label="Placed today" value={data.placedToday} />
        <StatCard label="Served today" value={data.servedToday} />
        <StatCard label="Revenue today" value={formatCents(data.revenueTodayCents)} />
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <section className="bg-white rounded-xl border border-stone-200 p-5">
          <h2 className="font-semibold mb-3">Orders by status</h2>
          <ul className="space-y-2">
            {statuses.map((s) => (
              <li key={s} className="flex items-center justify-between text-sm">
                <span className="capitalize text-stone-600">{s}</span>
                <span className="font-semibold tabular-nums">{data.byStatus[s] ?? 0}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="bg-white rounded-xl border border-stone-200 p-5">
          <h2 className="font-semibold mb-3">By waiter</h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-stone-500 border-b border-stone-200">
                <th className="pb-2 font-medium">Waiter</th>
                <th className="pb-2 font-medium text-right">Open</th>
                <th className="pb-2 font-medium text-right">Placed today</th>
                <th className="pb-2 font-medium text-right">Served today</th>
              </tr>
            </thead>
            <tbody>
              {data.byWaiter.map((w) => (
                <tr key={w.waiterId} className="border-b border-stone-100 last:border-0">
                  <td className="py-2">{w.waiterName}</td>
                  <td className="py-2 text-right tabular-nums">{w.openNow}</td>
                  <td className="py-2 text-right tabular-nums">{w.placedToday}</td>
                  <td className="py-2 text-right tabular-nums">{w.servedToday}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="bg-white rounded-xl border border-stone-200 p-5">
        <h2 className="font-semibold mb-3">Orders served per day — last 14 days</h2>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.servedPerDay}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
              <XAxis dataKey="day" tickFormatter={(d: string) => d.slice(5)} fontSize={12} />
              <YAxis allowDecimals={false} fontSize={12} width={30} />
              <Tooltip />
              <Bar dataKey="served" fill="#44403c" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}
