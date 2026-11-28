import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  BarChart3,
  Boxes,
  ClipboardList,
  Download,
  FileUp,
  HandCoins,
  LayoutDashboard,
  LogOut,
  Monitor,
  PackagePlus,
  RefreshCw,
  Server,
  Settings,
  ShoppingCart,
  Users,
  Warehouse,
  ArrowLeftRight,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ROLE_LABELS } from "../types";
import type { Permission } from "../core/permissions";
import { db } from "../db";
import { becomeShopServer, canBecomeServer, isLaptopApp, isMonoblockApp } from "../core/sync";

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
  const [serverLabel, setServerLabel] = useState("Облако Amvera");
  const [lanUrl, setLanUrl] = useState("");
  const [tunnelUrl, setTunnelUrl] = useState("");
  const [isShopServer, setIsShopServer] = useState(false);
  const [serverBusy, setServerBusy] = useState(false);
  const [serverToast, setServerToast] = useState("");
  const monoblock = isMonoblockApp();
  const laptop = isLaptopApp();
  const showMakeServer = canBecomeServer(user?.role);

  useEffect(() => {
    const refreshStatus = async () => {
      const s = await db.settings.get("main");
      if (laptop && window.electronAPI?.getServerMode) {
        const mode = await window.electronAPI.getServerMode().catch(() => null);
        if (mode?.isShopServer) {
          setIsShopServer(true);
          if (mode.tunnelUrl) setTunnelUrl(mode.tunnelUrl);
          if (mode.lanUrl) setLanUrl(mode.lanUrl);
          setServerLabel(
            mode.tunnelUrl
              ? `Сервер (интернет): ${mode.tunnelUrl.replace(/^https?:\/\//, "")}`
              : `Сервер (фоновый): ${(mode.lanUrl || "127.0.0.1:3851").replace(/^https?:\/\//, "")}`,
          );
          return;
        }
      }
      if (s?.syncUrl && !s.syncUrl.includes("amvera")) {
        const clean = s.syncUrl.replace(/^https?:\/\//, "");
        setServerLabel(s.syncUrl.includes("trycloudflare.com") ? `Ноутбук (интернет): ${clean}` : `Ноутбук: ${clean}`);
      } else {
        setServerLabel("Облако Amvera");
      }
    };
    void refreshStatus();
    const timer = window.setInterval(refreshStatus, 8000);
    window.addEventListener("bobojon-server-switched", refreshStatus);
    window.addEventListener("bobojon-db-changed", refreshStatus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("bobojon-server-switched", refreshStatus);
      window.removeEventListener("bobojon-db-changed", refreshStatus);
    };
  }, [laptop]);

  if (!user) return null;

  const items = NAV.filter((n) => allow(n.perm));
  if (!items.length) {
    items.push(NAV.find((n) => n.to === "/pos")!);
  }

  const roleLabel = ROLE_LABELS[user.role];
  const who =
    user.name.trim().toLowerCase() === roleLabel.toLowerCase()
      ? roleLabel
      : `${user.name} · ${roleLabel}`;

  async function handleMakeServer() {
    setServerBusy(true);
    setServerToast("Настройка фонового сервера и интернет-туннеля на ноутбуке владельца…");
    try {
      const s = await db.settings.get("main");
      const res = await becomeShopServer(s?.shopName || "Бобочон");
      setServerToast(res.message);
      if (res.ok) {
        setIsShopServer(true);
        if (res.lanUrl) setLanUrl(res.lanUrl);
        if (res.tunnelUrl) setTunnelUrl(res.tunnelUrl);
        setServerLabel(
          res.tunnelUrl
            ? `Сервер (интернет): ${res.tunnelUrl.replace(/^https?:\/\//, "")}`
            : `Сервер (фоновый): ${(res.lanUrl || "127.0.0.1:3851").replace(/^https?:\/\//, "")}`,
        );
      }
    } finally {
      setServerBusy(false);
      setTimeout(() => setServerToast(""), 9000);
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand">{monoblock ? "Бобочон POS" : "Бобочон"}</div>
          <div className="sidebar-who">{who}</div>
          <div
            style={{
              marginTop: 8,
              padding: "5px 8px",
              borderRadius: 8,
              background: isShopServer ? "rgba(22, 163, 74, 0.12)" : "rgba(2, 132, 199, 0.1)",
              color: isShopServer ? "#15803d" : "#0369a1",
              fontSize: 11,
              fontWeight: 700,
              wordBreak: "break-all",
            }}
          >
            ● {serverLabel}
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

        <NavLink to="/install" className={({ isActive }) => (isActive ? "active" : "")}>
          <Download size={18} />
          Установка (ПК / Моноблок / Android)
        </NavLink>

        {/* ТОЛЬКО для владельца (director) на ноутбуке Windows: кнопка «Сделать сервером» */}
        {showMakeServer && (
          <div className="stack" style={{ gap: 6, padding: "8px 4px", borderTop: "1px solid var(--border)" }}>
            <button
              type="button"
              className={isShopServer ? "btn secondary" : "btn"}
              disabled={serverBusy}
              onClick={handleMakeServer}
              style={{ fontSize: 12, padding: "8px 10px", display: "flex", alignItems: "center", gap: 6, justifyContent: "center" }}
            >
              <Server size={15} />
              {serverBusy
                ? "Запуск…"
                : isShopServer
                  ? `Сервер в фоне (${(tunnelUrl || lanUrl || "активен").replace(/^https?:\/\//, "")})`
                  : "Сделать сервером"}
            </button>
          </div>
        )}

        {/* ТОЛЬКО на Моноблоке POS: управление двумя экранами (без кнопки «Сделать сервером») */}
        {monoblock && (
          <div className="stack" style={{ gap: 6, padding: "8px 4px", borderTop: "1px solid var(--border)" }}>
            <div className="row" style={{ gap: 4 }}>
              <button
                type="button"
                className="btn ghost"
                onClick={() => window.electronAPI?.openCustomerScreen?.()}
                title="Открыть второй экран покупателя"
                style={{ flex: 1, fontSize: 11, padding: "6px 8px", display: "flex", alignItems: "center", gap: 4, justifyContent: "center" }}
              >
                <Monitor size={14} /> 2-й экран
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => window.electronAPI?.swapScreens?.()}
                title="Поменять экраны кассира и покупателя (F8)"
                style={{ flex: 1, fontSize: 11, padding: "6px 8px", display: "flex", alignItems: "center", gap: 4, justifyContent: "center" }}
              >
                <RefreshCw size={14} /> Экраны F8
              </button>
            </div>
          </div>
        )}

        {serverToast && (
          <div
            style={{
              padding: "8px 10px",
              borderRadius: 8,
              background: "#ecfdf5",
              border: "1px solid #34d399",
              color: "#065f46",
              fontSize: 12,
              lineHeight: 1.35,
            }}
          >
            {serverToast}
          </div>
        )}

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
