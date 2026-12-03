import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useAuth } from '../lib/auth';

export function LoginPage() {
  const { staff, ready, signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'sign in failed');
    } finally {
      setBusy(false);
    }
  };

  const quick = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword('password123');
  };

  return (
    <div className="min-h-full flex items-center justify-center p-6">
      <div className="w-full max-w-sm bg-white rounded-xl border border-stone-200 shadow-sm p-8">
        <h1 className="text-xl font-bold mb-1">📋 Corkboard</h1>
        <p className="text-sm text-stone-500 mb-6">Sign in to the restaurant floor</p>
        <form onSubmit={submit} className="space-y-4">
          <label className="block">
            <span className="text-sm font-medium text-stone-700">Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-stone-900"
              placeholder="you@corkboard.dev"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-stone-700">Password</span>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-stone-900"
            />
          </label>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-md bg-stone-900 text-stone-50 py-2 text-sm font-semibold hover:bg-stone-700 disabled:opacity-50"
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        {ready && staff && <p className="mt-4 text-sm text-green-700">Already signed in as {staff.name}.</p>}
        <div className="mt-6 border-t border-stone-200 pt-4 text-xs text-stone-500">
          <p className="font-medium text-stone-600 mb-2">Demo accounts (password123):</p>
          <div className="flex flex-wrap gap-2">
            {[
              ['Manager', 'manager@corkboard.dev'],
              ['Waiter Ava', 'ava@corkboard.dev'],
              ['Waiter Ben', 'ben@corkboard.dev'],
              ['Waiter Chloe', 'chloe@corkboard.dev'],
            ].map(([label, demoEmail]) => (
              <button
                key={demoEmail}
                type="button"
                onClick={() => quick(demoEmail)}
                className="rounded border border-stone-300 px-2 py-1 hover:bg-stone-100"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
