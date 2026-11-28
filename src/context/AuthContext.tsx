import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { db, ensureSeed, hashPassword } from "../db";
import type { User } from "../types";
import { can, type Permission } from "../core/permissions";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (login: string, password: string) => Promise<void>;
  logout: () => void;
  allow: (perm: Permission) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);
const SESSION_KEY = "bobojon_user_id";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      await ensureSeed();
      const id = localStorage.getItem(SESSION_KEY);
      if (id) {
        const u = await db.users.get(id);
        if (u?.active) setUser(u);
        else localStorage.removeItem(SESSION_KEY);
      }
      setLoading(false);
    })().catch((e) => {
      console.error(e);
      setLoading(false);
    });
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      async login(loginName, password) {
        const u = await db.users.where("login").equals(loginName.trim().toLowerCase()).first();
        if (!u || !u.active) throw new Error("Пользователь не найден");
        const hash = await hashPassword(password);
        if (hash !== u.passwordHash) throw new Error("Неверный пароль");
        localStorage.setItem(SESSION_KEY, u.id);
        setUser(u);
      },
      logout() {
        localStorage.removeItem(SESSION_KEY);
        setUser(null);
      },
      allow(perm) {
        return !!user && can(user.role, perm);
      },
    }),
    [user, loading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("AuthProvider missing");
  return ctx;
}
