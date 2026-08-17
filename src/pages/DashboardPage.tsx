import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import { liveQuery } from "dexie";
import { useAuth } from "../context/AuthContext";
import { dashboard, todayPeriod, type PeriodFilter } from "../core/analytics";
import { dayEnd, dayStart, formatMoney, money } from "../core/money";
import { db } from "../db";
import type { Product } from "../types";
import { NeonAreaChart, NeonBarChart, NeonPieChart, NEON } from "../components/NeonCharts";

export function DashboardPage() {
  const { allow } = useAuth();
  const [period, setPeriod] = useState<PeriodFilter>(todayPeriod());
  const [data, setData] = useState<Awaited<ReturnType<typeof dashboard>> | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [range, setRange] = useState<"1" | "7" | "30">("1");

  useEffect(() => {
    if (!allow("analytics")) return;
    dashboard(period).then(setData).catch(console.error);
  }, [period, allow]);

  useEffect(() => {
    const sub = liveQuery(() => db.products.filter((p) => p.active).toArray()).subscribe(setProducts);
    return () => sub.unsubscribe();
  }, []);

  const stockTop = useMemo(() => {
    return products
      .map((p) => ({
        name: p.name.length > 18 ? `${p.name.slice(0, 16)}…` : p.name,
        full: p.name,
        value: money((p.qtyWarehouse + p.qtyShop) * p.costPrice),
        qty: money(p.qtyWarehouse + p.qtyShop),
      }))
      .filter((x) => x.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
  }, [products]);

  const locPie = useMemo(() => {
    let warehouse = 0;
    let shop = 0;
    for (const p of products) {
      warehouse += p.qtyWarehouse * p.costPrice;
      shop += p.qtyShop * p.costPrice;
    }
    return [
      { name: "Склад", value: money(warehouse) },
      { name: "Дукон", value: money(shop) },
    ];
  }, [products]);

  const salesBars = useMemo(() => {
    if (!data) return [];
    return data.top.slice(0, 8).map((t) => ({
      name: t.name.length > 16 ? `${t.name.slice(0, 14)}…` : t.name,
      Выручка: t.revenue,
      Прибыль: t.profit,
    }));
  }, [data]);

  const payPie = useMemo(() => {
    if (!data) return [];
    return [
      { name: "Нал", value: data.summary.cash },
      { name: "Карта", value: data.summary.card },
      { name: "Долг", value: data.summary.debt },
    ];
  }, [data]);

  const trend = useMemo(() => {
    if (!data?.summary.sales.length) return [];
    const map = new Map<string, { day: string; Выручка: number; Прибыль: number }>();
    for (const s of data.summary.sales) {
      const day = new Date(s.createdAt).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
      const row = map.get(day) ?? { day, Выручка: 0, Прибыль: 0 };
      row.Выручка = money(row.Выручка + s.total);
      row.Прибыль = money(row.Прибыль + s.profit);
      map.set(day, row);
    }
    return [...map.values()];
  }, [data]);

  function setDays(days: 1 | 7 | 30) {
    setRange(String(days) as "1" | "7" | "30");
    if (days === 1) setPeriod(todayPeriod());
    else {
      const to = Date.now();
      setPeriod({ from: dayStart(to - (days - 1) * 86400000), to: dayEnd(to) });
    }
  }

  if (!allow("analytics")) return <Navigate to="/pos" replace />;
  if (!data) return <div className="muted">Загрузка нейро-панели…</div>;

  const { summary, top, sellers, stock, customerDebt, supplierDebt } = data;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <h1 className="page-title">Обзор</h1>
          <div className="muted" style={{ marginTop: 4 }}>
            Товаров в базе: {products.length} · период продаж
          </div>
        </div>
        <div className="row">
          <button className={`btn secondary ${range === "1" ? "active" : ""}`} type="button" onClick={() => setDays(1)}>
            Сегодня
          </button>
          <button className={`btn secondary ${range === "7" ? "active" : ""}`} type="button" onClick={() => setDays(7)}>
            7 дней
          </button>
          <button className={`btn secondary ${range === "30" ? "active" : ""}`} type="button" onClick={() => setDays(30)}>
            30 дней
          </button>
        </div>
      </div>

      <div className="grid-stats">
        <div className="stat">
          <div className="label">Выручка</div>
          <div className="value mono">{formatMoney(summary.revenue)}</div>
        </div>
        <div className="stat magenta">
          <div className="label">Прибыль</div>
          <div className="value mono">{formatMoney(summary.profit)}</div>
        </div>
        <div className="stat lime">
          <div className="label">Склад (закуп)</div>
          <div className="value mono">{formatMoney(stock.totalCost)}</div>
        </div>
        <div className="stat">
          <div className="label">SKU</div>
          <div className="value mono">{products.length}</div>
        </div>
        <div className="stat magenta">
          <div className="label">Долги клиентов</div>
          <div className="value mono">{formatMoney(customerDebt)}</div>
        </div>
        <div className="stat">
          <div className="label">Поставщикам</div>
          <div className="value mono">{formatMoney(supplierDebt)}</div>
        </div>
      </div>

      <div className="chart-grid">
        <div className="card chart-box">
          <h2 style={{ marginTop: 0 }}>Топ склада по стоимости</h2>
          <div className="neon-divider" />
          <NeonBarChart data={stockTop} xKey="name" bars={[{ key: "value", color: NEON.cyan, name: "Сомони" }]} />
        </div>
        <div className="card chart-box">
          <h2 style={{ marginTop: 0 }}>Склад vs Дукон</h2>
          <div className="neon-divider" />
          <NeonPieChart data={locPie} />
        </div>
      </div>

      <div className="chart-grid">
        <div className="card chart-box">
          <h2 style={{ marginTop: 0 }}>Динамика продаж</h2>
          <div className="neon-divider" />
          <NeonAreaChart
            data={trend}
            xKey="day"
            areas={[
              { key: "Выручка", color: NEON.cyan },
              { key: "Прибыль", color: NEON.magenta },
            ]}
          />
        </div>
        <div className="card chart-box">
          <h2 style={{ marginTop: 0 }}>Оплаты</h2>
          <div className="neon-divider" />
          <NeonPieChart data={payPie} colors={[NEON.lime, NEON.violet, NEON.magenta]} />
        </div>
      </div>

      <div className="chart-grid">
        <div className="card chart-box">
          <h2 style={{ marginTop: 0 }}>Топ продаж</h2>
          <div className="neon-divider" />
          <NeonBarChart
            data={salesBars}
            xKey="name"
            bars={[
              { key: "Выручка", color: NEON.cyan },
              { key: "Прибыль", color: NEON.magenta },
            ]}
          />
        </div>
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Продавцы / топ SKU</h2>
          <div className="neon-divider" />
          <table className="table">
            <thead>
              <tr>
                <th>Продавец</th>
                <th>Чеки</th>
                <th>Выручка</th>
              </tr>
            </thead>
            <tbody>
              {sellers.map((s) => (
                <tr key={s.userId}>
                  <td>{s.name}</td>
                  <td className="mono">{s.checks}</td>
                  <td className="mono">{formatMoney(s.revenue)}</td>
                </tr>
              ))}
              {!sellers.length && (
                <tr>
                  <td colSpan={3} className="muted">
                    Продаж пока нет — графики склада уже из прайса клиента
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <hr className="neon-divider" />
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Товар</th>
                <th>Выручка</th>
              </tr>
            </thead>
            <tbody>
              {top.slice(0, 5).map((t, i) => (
                <tr key={t.productId}>
                  <td className="mono">{i + 1}</td>
                  <td>{t.name}</td>
                  <td className="mono">{formatMoney(t.revenue)}</td>
                </tr>
              ))}
              {!top.length &&
                stockTop.slice(0, 5).map((t, i) => (
                  <tr key={t.full}>
                    <td className="mono">{i + 1}</td>
                    <td>{t.full}</td>
                    <td className="mono">{formatMoney(t.value)} (остаток)</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
