import { useEffect, useMemo, useState } from "react";
import { dashboard, daysOfPeriod, formatPeriodRange, periodForRange, salesInPeriod, type PeriodFilter, type RangeKey } from "../core/analytics";
import { formatMoney, money } from "../core/money";
import { PeriodSeg } from "../components/PeriodSeg";
import { downloadBlob, exportSalesXlsx, exportTopXlsx } from "../core/exportExcel";
import { useAuth } from "../context/AuthContext";
import { voidSale } from "../core/sales";
import { db } from "../db";
import type { Product, Sale } from "../types";
import { NeonAreaChart, NeonBarChart, NeonPieChart, NEON } from "../components/NeonCharts";
import { liveQuery } from "dexie";

export function AnalyticsPage() {
  const { user, allow } = useAuth();
  const [period, setPeriod] = useState<PeriodFilter>(() => periodForRange("day"));
  const [data, setData] = useState<Awaited<ReturnType<typeof dashboard>> | null>(null);
  const [sales, setSales] = useState<Sale[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [msg, setMsg] = useState("");
  const [range, setRange] = useState<RangeKey>("day");

  useEffect(() => {
    dashboard(period).then(setData);
    salesInPeriod(period, true).then((rows) => setSales(rows.sort((a, b) => b.createdAt - a.createdAt)));
  }, [period]);

  useEffect(() => {
    const sub = liveQuery(() => db.products.filter((p) => p.active).toArray()).subscribe(setProducts);
    return () => sub.unsubscribe();
  }, []);

  const marginBars = useMemo(() => {
    if (!data) return [];
    return data.top.slice(0, 10).map((t) => ({
      name: t.name.length > 14 ? `${t.name.slice(0, 12)}…` : t.name,
      Маржа: t.revenue ? money((t.profit / t.revenue) * 100) : 0,
      Прибыль: t.profit,
    }));
  }, [data]);

  const stockValueBars = useMemo(() => {
    return products
      .map((p) => ({
        name: p.name.length > 14 ? `${p.name.slice(0, 12)}…` : p.name,
        Склад: money(p.qtyWarehouse * p.costPrice),
        Дукон: money(p.qtyShop * p.costPrice),
      }))
      .filter((x) => x.Склад + x.Дукон > 0)
      .sort((a, b) => b.Склад + b.Дукон - (a.Склад + a.Дукон))
      .slice(0, 10);
  }, [products]);

  const sellerPie = useMemo(() => {
    if (!data) return [];
    return data.sellers.map((s) => ({ name: s.name, value: s.revenue }));
  }, [data]);

  const trend = useMemo(() => {
    const map = new Map<string, { day: string; Выручка: number; Себестоимость: number; Прибыль: number }>();
    for (const ts of daysOfPeriod(period)) {
      const day = new Date(ts).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
      map.set(day, { day, Выручка: 0, Себестоимость: 0, Прибыль: 0 });
    }
    for (const s of data?.summary.sales ?? []) {
      const day = new Date(s.createdAt).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
      const row = map.get(day) ?? { day, Выручка: 0, Себестоимость: 0, Прибыль: 0 };
      row.Выручка = money(row.Выручка + s.total);
      row.Себестоимость = money(row.Себестоимость + s.costTotal);
      row.Прибыль = money(row.Прибыль + s.profit);
      map.set(day, row);
    }
    return [...map.values()];
  }, [data, period]);

  function setRangeKey(next: RangeKey) {
    setRange(next);
    setPeriod(periodForRange(next));
  }

  async function doVoid(id: string) {
    if (!user || !allow("void_sale")) return;
    if (!confirm("Отменить чек и вернуть товар на склад?")) return;
    try {
      await voidSale(id, user);
      setMsg("Чек отменён");
      setPeriod({ ...period });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  if (!data) return <div className="muted">Загрузка…</div>;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Аналитика</h1>
          <div className="muted">
            Период {formatPeriodRange(period)} · чеков {data.summary.checks} · приходов {data.receiptCount}
          </div>
        </div>
        <div className="row">
          <PeriodSeg value={range} onChange={setRangeKey} />
          {allow("export") && (
            <>
              <button className="btn secondary" type="button" onClick={async () => downloadBlob(await exportTopXlsx(period), "top.xlsx")}>
                Топ Excel
              </button>
              <button className="btn secondary" type="button" onClick={async () => downloadBlob(await exportSalesXlsx(period), "sales.xlsx")}>
                Продажи Excel
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid-stats">
        <div className="stat">
          <div className="label">Выручка</div>
          <div className="value mono">{formatMoney(data.summary.revenue)}</div>
        </div>
        <div className="stat">
          <div className="label">Себестоимость</div>
          <div className="value mono">{formatMoney(data.summary.cost)}</div>
        </div>
        <div className="stat magenta">
          <div className="label">Прибыль</div>
          <div className="value mono">{formatMoney(data.summary.profit)}</div>
        </div>
        <div className="stat">
          <div className="label">Приход за период</div>
          <div className="value mono">{formatMoney(data.receiptCost)}</div>
        </div>
        <div className="stat lime">
          <div className="label">Склад сейчас</div>
          <div className="value mono">{formatMoney(data.stock.totalCost)}</div>
        </div>
      </div>

      <div className="chart-grid">
        <div className="card chart-box">
          <h2>P&L по дням</h2>
          <div className="neon-divider" />
          <NeonAreaChart
            data={trend}
            xKey="day"
            areas={[
              { key: "Выручка", color: NEON.cyan },
              { key: "Себестоимость", color: NEON.warn },
              { key: "Прибыль", color: NEON.magenta },
            ]}
          />
        </div>
        <div className="card chart-box">
          <h2>Доля продавцов</h2>
          <div className="neon-divider" />
          <NeonPieChart data={sellerPie} />
        </div>
      </div>

      <div className="chart-grid">
        <div className="card chart-box">
          <h2>Маржа топа %</h2>
          <div className="neon-divider" />
          <NeonBarChart data={marginBars} xKey="name" bars={[{ key: "Маржа", color: NEON.lime, name: "Маржа %" }]} />
        </div>
        <div className="card chart-box">
          <h2>Остатки клиента (стоимость)</h2>
          <div className="neon-divider" />
          <NeonBarChart
            data={stockValueBars}
            xKey="name"
            bars={[
              { key: "Склад", color: NEON.violet },
              { key: "Дукон", color: NEON.cyan },
            ]}
          />
        </div>
      </div>

      <div className="card">
        <h2>Топ позиций</h2>
        <div className="neon-divider" />
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>Товар</th>
              <th>Кол</th>
              <th>Выручка</th>
              <th>Себест.</th>
              <th>Прибыль</th>
              <th>Чеков</th>
            </tr>
          </thead>
          <tbody>
            {data.top.map((t, i) => (
              <tr key={t.productId}>
                <td className="mono">{i + 1}</td>
                <td>{t.name}</td>
                <td className="mono">{t.qty}</td>
                <td className="mono">{formatMoney(t.revenue)}</td>
                <td className="mono">{formatMoney(t.cost)}</td>
                <td className="mono">{formatMoney(t.profit)}</td>
                <td className="mono">{t.checks}</td>
              </tr>
            ))}
            {!data.top.length && (
              <tr>
                <td colSpan={7} className="muted">
                  Нет продаж за {formatPeriodRange(period)}. График остатков ниже — это склад сейчас, не продажи.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Чеки периода</h2>
        {msg && <div className="muted">{msg}</div>}
        <div className="neon-divider" />
        <table className="table">
          <thead>
            <tr>
              <th>№</th>
              <th>Дата</th>
              <th>Сумма</th>
              <th>Прибыль</th>
              <th>Оплата</th>
              <th>Кассир</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sales.map((s) => (
              <tr key={s.id} style={{ opacity: s.voided ? 0.45 : 1 }}>
                <td className="mono">
                  {s.number}
                  {s.voided ? " (отм.)" : ""}
                </td>
                <td>{new Date(s.createdAt).toLocaleString("ru-RU")}</td>
                <td className="mono">{formatMoney(s.total)}</td>
                <td className="mono">{allow("products.cost") ? formatMoney(s.profit) : "—"}</td>
                <td>{s.paymentMethod}</td>
                <td>{s.userName}</td>
                <td>
                  {allow("void_sale") && !s.voided && (
                    <button className="btn danger" type="button" onClick={() => doVoid(s.id)}>
                      Отмена
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
