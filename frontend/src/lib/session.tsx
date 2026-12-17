'use client';

import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { ApiError, apiGet, apiSend, setCsrfToken } from './api';

export type Role = 'GRADUADO' | 'OPERADOR' | 'CERTIFICADOR';

export interface Me {
  id: string;
  email: string;
  fullName: string;
  role: Role | null;
  mfaVerified: boolean;
  mfaEnabled: boolean;
  csrfToken: string;
}

interface SessionState {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<Me | null>;
  logout: () => Promise<void>;
}

const Ctx = createContext<SessionState | null>(null);

export const ROLE_LABEL: Record<Role, string> = {
  GRADUADO: 'Graduado',
  OPERADOR: 'Operador académico',
  CERTIFICADOR: 'Certificador',
};

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await apiGet<Me>('/auth/me');
      setCsrfToken(data.csrfToken);
      setMe(data);
      return data;
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) console.error(e);
      setCsrfToken('');
      setMe(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiSend('POST', '/auth/logout');
    } finally {
      setCsrfToken('');
      setMe(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return <Ctx.Provider value={{ me, loading, refresh, logout }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSession fuera de SessionProvider');
  return ctx;
}
