import { useEffect, useMemo, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { Product, StockMove } from "../types";
import { useAuth } from "../context/AuthContext";
import { formatMoney, formatQty } from "../core/money";
import { stockValue, writeOff } from "../core/stock";
import { downloadBlob, exportStockValueXlsx } from "../core/exportExcel";
import { LOCATION_LABELS, type Location } from "../types";
import { NumberField } from "../components/NumberField";
import { numOr } from "../core/numInput";

export function StockPage() {
  const { user, allow } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [moves, setMoves] = useState<StockMove[]>([]);
  const [q, setQ] = useState("");
  const [value, setValue] = useState<Awaited<ReturnType<typeof stockValue>> | null>(null);
  const [woId, setWoId] = useState("");
  const [woQty, setWoQty] = useState("");
  const [woLoc, setWoLoc] = useState<Location>("shop");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const s1 = liveQuery(() => db.products.orderBy("name").toArray()).subscribe((p) => {
      setProducts(p);
      stockValue().then(setValue);
    });
    const s2 = liveQuery(() => db.stockMoves.orderBy("createdAt").reverse().limit(50).toArray()).subscribe(setMoves);
    return () => {
      s1.unsubscribe();
      s2.unsubscribe();
    };
  }, []);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return products.filter((p) => p.active && !p.name.includes("\uFFFD") && (!s || p.name.toLowerCase().includes(s)));
  }, [products, q]);

  async function doWriteOff() {
    if (!user || !allow("stock.manage")) return;
    try {
      const q = numOr(woQty, 0);
      if (q <= 0) {
        setMsg("Укажите количество");
        return;
      }
      await writeOff({ productId: woId, qty: q, location: woLoc, user, note: "Списание" });
      setWoQty("");
      setMsg("Списано");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Склад / Дукон</h1>
        <div className="row">
          <input className="input" style={{ width: 240 }} placeholder="Поиск…" value={q} onChange={(e) => setQ(e.target.value)} />
          {allow("export") && (
            <button className="btn secondary" type="button" onClick={async () => downloadBlob(await exportStockValueXlsx(), "stock.xlsx")}>
              Excel оценка
            </button>
          )}
        </div>
      </div>

      {value && allow("products.cost") && (
        <div className="grid-stats">
          <div className="stat">
            <div className="label">Склад (закуп)</div>
            <div className="value">{formatMoney(value.warehouseCost)}</div>
          </div>
          <div className="stat">
            <div className="label">Дукон (закуп)</div>
            <div className="value">{formatMoney(value.shopCost)}</div>
          </div>
          <div className="stat">
            <div className="label">Итого</div>
            <div className="value">{formatMoney(value.totalCost)}</div>
          </div>
          <div className="stat">
            <div className="label">В опте</div>
            <div className="value">{formatMoney(value.totalWholesale)}</div>
          </div>
        </div>
      )}

      {allow("stock.manage") && (
        <div className="card row">
          <select className="select" style={{ width: 280 }} value={woId} onChange={(e) => setWoId(e.target.value)}>
            <option value="">Списание — товар…</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select className="select" style={{ width: 140 }} value={woLoc} onChange={(e) => setWoLoc(e.target.value as Location)}>
            <option value="shop">Дукон</option>
            <option value="warehouse">Склад</option>
          </select>
          <NumberField style={{ width: 120 }} placeholder="Количество" value={woQty} onChange={setWoQty} />
          <button className="btn danger" type="button" onClick={doWriteOff} disabled={!woId}>
            Списать
          </button>
          {msg && <span className="muted">{msg}</span>}
        </div>
      )}

      <div className="card" style={{ overflow: "auto" }}>
        <table className="table">
          <thead>
            <tr>
              <th>Товар</th>
              <th>Склад</th>
              <th>Дукон</th>
              <th>Всего</th>
              {allow("products.cost") && <th>Сумма закуп</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.map((p) => {
              const total = p.qtyWarehouse + p.qtyShop;
              return (
              <tr key={p.id} className={total <= 0 ? "out" : undefined}>
                <td>{p.name}</td>
                <td className={p.qtyWarehouse <= 0 ? "qty-zero" : undefined}>{formatQty(p.qtyWarehouse)}</td>
                <td className={p.qtyShop <= 0 ? "qty-zero" : undefined}>{formatQty(p.qtyShop)}</td>
                <td className={total <= 0 ? "qty-zero" : undefined}>{formatQty(total)}</td>
                {allow("products.cost") && <td>{formatMoney(total * p.costPrice)}</td>}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Последние движения</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Дата</th>
              <th>Тип</th>
              <th>Товар</th>
              <th>Кол</th>
              <th>Откуда/Куда</th>
              <th>Кто</th>
            </tr>
          </thead>
          <tbody>
            {moves.map((m) => (
              <tr key={m.id}>
                <td>{new Date(m.createdAt).toLocaleString("ru-RU")}</td>
                <td>{m.type}</td>
                <td>{m.productName}</td>
                <td>{formatQty(m.qty)}</td>
                <td>
                  {m.from ? LOCATION_LABELS[m.from] : "—"} → {m.to ? LOCATION_LABELS[m.to] : "—"}
                </td>
                <td>{m.userName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
