import { useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { AppLayout } from "./components/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { DashboardPage } from "./pages/DashboardPage";
import { PosPage } from "./pages/PosPage";
import { ProductsPage } from "./pages/ProductsPage";
import { StockPage } from "./pages/StockPage";
import { ReceiptsPage } from "./pages/ReceiptsPage";
import { TransferPage } from "./pages/TransferPage";
import { InventoryPage } from "./pages/InventoryPage";
import { DebtsPage } from "./pages/DebtsPage";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { ImportPage } from "./pages/ImportPage";
import { UsersPage } from "./pages/UsersPage";
import { SettingsPage } from "./pages/SettingsPage";
import { InstallPage } from "./pages/InstallPage";
import { CustomerDisplayPage } from "./pages/CustomerDisplayPage";
import { startAutoSync } from "./core/sync";
import type { Permission } from "./core/permissions";

function isCustomerScreenLocation(): boolean {
  if (typeof window === "undefined") return false;
  const search = window.location.search || "";
  const hash = window.location.hash || "";
  const pathname = window.location.pathname || "";
  return (
    search.includes("screen=customer") ||
    search.includes("customer=1") ||
    hash.startsWith("#/customer") ||
    hash.startsWith("#customer") ||
    hash.includes("/terminal/customer") ||
    pathname.endsWith("/customer")
  );
}

function Guard({ perm, children }: { perm?: Permission; children: React.ReactNode }) {
  const { user, allow, loading } = useAuth();
  if (isCustomerScreenLocation()) return <CustomerDisplayPage />;
  if (loading) return <div className="login-wrap">Загрузка…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (perm && !allow(perm)) return <Navigate to="/pos" replace />;
  return children;
}

function HomeRedirect() {
  const { allow } = useAuth();
  if (allow("analytics")) return <DashboardPage />;
  return <Navigate to="/pos" replace />;
}

function AppRoutes() {
  const { user, loading } = useAuth();
  const loc = useLocation();

  useEffect(() => {
    const stop = startAutoSync();
    return () => stop();
  }, []);

  if (isCustomerScreenLocation() || loc.pathname === "/customer" || loc.pathname === "/terminal/customer") {
    return <CustomerDisplayPage />;
  }

  if (loading) return <div className="login-wrap">Загрузка…</div>;

  return (
    <Routes>
      <Route path="/customer" element={<CustomerDisplayPage />} />
      <Route path="/terminal/customer" element={<CustomerDisplayPage />} />
      <Route path="/install" element={<InstallPage />} />
      <Route path="/terminal/download" element={<InstallPage />} />
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route
        path="/"
        element={
          <Guard>
            <AppLayout />
          </Guard>
        }
      >
        <Route index element={<HomeRedirect />} />
        <Route path="pos" element={<Guard perm="pos"><PosPage /></Guard>} />
        <Route path="products" element={<Guard perm="products.view"><ProductsPage /></Guard>} />
        <Route path="stock" element={<Guard perm="stock.view"><StockPage /></Guard>} />
        <Route path="receipts" element={<Guard perm="receipts"><ReceiptsPage /></Guard>} />
        <Route path="transfer" element={<Guard perm="transfer"><TransferPage /></Guard>} />
        <Route path="inventory" element={<Guard perm="inventory"><InventoryPage /></Guard>} />
        <Route path="debts" element={<Guard perm="debts"><DebtsPage /></Guard>} />
        <Route path="analytics" element={<Guard perm="analytics"><AnalyticsPage /></Guard>} />
        <Route path="import" element={<Guard perm="import"><ImportPage /></Guard>} />
        <Route path="users" element={<Guard perm="users"><UsersPage /></Guard>} />
        <Route path="settings" element={<Guard perm="settings"><SettingsPage /></Guard>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  if (isCustomerScreenLocation()) {
    return <CustomerDisplayPage />;
  }
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}
