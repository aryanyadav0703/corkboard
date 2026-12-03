import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';
import type { Role, Staff } from '@corkboard/shared';

interface AuthState {
  staff: Staff | null;
  ready: boolean;
  signIn(email: string, password: string): Promise<Staff>;
  signOut(): Promise<void>;
}

const AuthContext = createContext<AuthState>({
  staff: null,
  ready: false,
  signIn: async () => {
    throw new Error('AuthContext not mounted');
  },
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [staff, setStaff] = useState<Staff | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    api
      .get<Staff>('/api/auth/me')
      .then(setStaff)
      .catch(() => setStaff(null))
      .finally(() => setReady(true));
  }, []);

  const value: AuthState = {
    staff,
    ready,
    signIn: async (email, password) => {
      const me = await api.post<Staff>('/api/auth/login', { email, password });
      setStaff(me);
      return me;
    },
    signOut: async () => {
      await api.post('/api/auth/logout');
      setStaff(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  return useContext(AuthContext);
}

export function isManager(staff: Staff | null): boolean {
  return staff?.role === ('manager' satisfies Role);
}
