import { NavLink, Outlet } from 'react-router';
import { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { formatCents } from '@corkboard/shared';
import type { AlertItem } from '@corkboard/shared';

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `px-3 py-1.5 rounded-md text-sm font-medium ${
    isActive ? 'bg-stone-900 text-stone-50' : 'text-stone-600 hover:bg-stone-200'
  }`;

/** Polling keeps the badge honest without websockets — a free-tier friendly trade-off. */
function useAlertCount(): number {
  const [count, setCount] = useState(0);
  const { staff } = useAuth();
  useEffect(() => {
    if (!staff) return;
    let alive = true;
    const load = () =>
      api
        .get<{ count: number }>('/api/alerts')
        .then((r) => alive && setCount(r.count))
        .catch(() => {});
    load();
    const timer = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [staff]);
  return count;
}

export function Layout() {
  const { staff, signOut } = useAuth();
  const alertCount = useAlertCount();

  return (
    <div className="min-h-full">
      <header className="bg-white border-b border-stone-200">
        <div className="mx-auto max-w-6xl px-4 py-3 flex items-center gap-4 flex-wrap">
          <span className="font-bold text-lg tracking-tight">📋 Corkboard</span>
          <nav className="flex items-center gap-1">
            <NavLink to="/" end className={linkClass}>
              Dashboard
            </NavLink>
            <NavLink to="/orders" className={linkClass}>
              Orders
            </NavLink>
            {staff?.role === 'manager' && (
              <NavLink to="/menu" className={linkClass}>
                Menu
              </NavLink>
            )}
            <NavLink to="/alerts" className={linkClass}>
              <span className="inline-flex items-center gap-1.5">
                Alerts
                {alertCount > 0 && (
                  <span className="inline-flex items-center justify-center rounded-full bg-red-600 text-white text-xs font-semibold min-w-5 h-5 px-1.5">
                    {alertCount}
                  </span>
                )}
              </span>
            </NavLink>
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="text-stone-500">
              {staff?.name} · <span className="capitalize">{staff?.role}</span>
            </span>
            <button
              onClick={() => void signOut()}
              className="px-3 py-1.5 rounded-md border border-stone-300 text-stone-600 hover:bg-stone-100"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}

const dateTimeFmt = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function fmtDateTime(iso: string): string {
  return dateTimeFmt.format(new Date(iso));
}

export function Money({ cents }: { cents: number }) {
  return <span className="tabular-nums">{formatCents(cents)}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    placed: 'bg-sky-100 text-sky-800',
    accepted: 'bg-indigo-100 text-indigo-800',
    preparing: 'bg-amber-100 text-amber-800',
    ready: 'bg-green-100 text-green-800',
    served: 'bg-stone-200 text-stone-700',
    cancelled: 'bg-red-100 text-red-700',
  };
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${styles[status] ?? 'bg-stone-100'}`}>
      {status}
    </span>
  );
}
