import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';

export type User = { id: number; username: string; nickname: string; role: 'student' | 'teacher'; grade: string | null; plan: string; planExpiresAt?: number | null };
export type PayProduct = { id: string; subject: string; amountCents: number; days: number };
export type AppConfig = { ai: boolean; vision: boolean; aiUsed: number; aiLimit: number; payment?: { enabled: boolean; products: PayProduct[] } };

type Ctx = {
  user: User | null;
  ready: boolean;
  config: AppConfig | null;
  stars: Record<string, number>;
  setUser: (u: User | null) => void;
  logout: () => Promise<void>;
  refreshConfig: () => void;
  /** Records a completion. Keeps the best score locally and syncs to the server when signed in. */
  award: (itemId: string, stars: number) => void;
};

const AppCtx = createContext<Ctx | null>(null);
const LOCAL_KEY = 'zx_stars';

function readLocal(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}');
  } catch {
    return {};
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [stars, setStars] = useState<Record<string, number>>(readLocal);

  const refreshConfig = useCallback(() => {
    api<AppConfig>('/config').then(setConfig).catch(() => {});
  }, []);

  const loadProgress = useCallback(async () => {
    const local = readLocal();
    const { progress } = await api<{ progress: { item_id: string; stars: number }[] }>('/progress');
    const merged = { ...local };
    for (const p of progress) merged[p.item_id] = Math.max(merged[p.item_id] || 0, p.stars);
    // Push progress made while signed out up to the account.
    for (const [id, s] of Object.entries(local)) {
      const remote = progress.find((p) => p.item_id === id)?.stars ?? 0;
      if (s > remote) void api('/progress', { body: { itemId: id, stars: s } }).catch(() => {});
    }
    localStorage.setItem(LOCAL_KEY, JSON.stringify(merged));
    setStars(merged);
  }, []);

  const setUser = useCallback(
    (u: User | null) => {
      setUserState(u);
      refreshConfig();
      if (u) void loadProgress().catch(() => {});
    },
    [loadProgress, refreshConfig],
  );

  useEffect(() => {
    api<{ user: User | null }>('/me')
      .then(({ user }) => setUser(user))
      .catch(() => refreshConfig())
      .finally(() => setReady(true));
  }, [setUser, refreshConfig]);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem(LOCAL_KEY);
    setStars({});
    setUser(null);
  }, [setUser]);

  const award = useCallback(
    (itemId: string, s: number) => {
      setStars((prev) => {
        const next = { ...prev, [itemId]: Math.max(prev[itemId] || 0, s) };
        localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
        return next;
      });
      if (user) void api('/progress', { body: { itemId, stars: s } }).catch(() => {});
    },
    [user],
  );

  const value = useMemo(
    () => ({ user, ready, config, stars, setUser, logout, refreshConfig, award }),
    [user, ready, config, stars, setUser, logout, refreshConfig, award],
  );
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}

export function useApp() {
  const c = useContext(AppCtx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}
