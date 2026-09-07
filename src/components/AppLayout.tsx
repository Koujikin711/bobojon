import { NavLink, Outlet } from "react-router-dom";
import {
  BarChart3,
  Boxes,
  ClipboardList,
  FileUp,
  HandCoins,
  LayoutDashboard,
  LogOut,
  PackagePlus,
  Settings,
  ShoppingCart,
  Users,
  Warehouse,
  ArrowLeftRight,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ROLE_LABELS } from "../types";
import type { Permission } from "../core/permissions";

const NAV: Array<{ to: string; label: string; icon: typeof ShoppingCart; perm: Permission }> = [
  { to: "/", label: "Обзор", icon: LayoutDashboard, perm: "analytics" },
  { to: "/pos", label: "Касса", icon: ShoppingCart, perm: "pos" },
  { to: "/products", label: "Товары", icon: Boxes, perm: "products.view" },
  { to: "/stock", label: "Склад", icon: Warehouse, perm: "stock.view" },
  { to: "/receipts", label: "Приход", icon: PackagePlus, perm: "receipts" },
  { to: "/transfer", label: "Перемещение", icon: ArrowLeftRight, perm: "transfer" },
  { to: "/inventory", label: "Инвентаризация", icon: ClipboardList, perm: "inventory" },
  { to: "/debts", label: "Долги", icon: HandCoins, perm: "debts" },
  { to: "/analytics", label: "Аналитика", icon: BarChart3, perm: "analytics" },
  { to: "/import", label: "Импорт Excel", icon: FileUp, perm: "import" },
  { to: "/users", label: "Пользователи", icon: Users, perm: "users" },
  { to: "/settings", label: "Настройки", icon: Settings, perm: "settings" },
];

export function AppLayout() {
  const { user, logout, allow } = useAuth();
  if (!user) return null;

  const items = NAV.filter((n) => allow(n.perm));
  // seller without analytics still needs a home — send to POS via redirect in router
  if (!items.length) {
    items.push(NAV.find((n) => n.to === "/pos")!);
  }

  const roleLabel = ROLE_LABELS[user.role];
  const who =
    user.name.trim().toLowerCase() === roleLabel.toLowerCase()
      ? roleLabel
      : `${user.name} · ${roleLabel}`;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div style={{ padding: "6px 10px 16px" }}>
          <div className="brand">Бобочон</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
            {who}
          </div>
        </div>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink key={item.to} to={item.to} end={item.to === "/"} className={({ isActive }) => (isActive ? "active" : "")}>
              <Icon size={18} />
              {item.label}
            </NavLink>
          );
        })}
        <div className="sidebar-foot">
          <button type="button" className="btn ghost" onClick={logout} style={{ justifyContent: "flex-start", display: "flex", gap: 8, width: "100%" }}>
            <LogOut size={18} /> Выйти
          </button>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
