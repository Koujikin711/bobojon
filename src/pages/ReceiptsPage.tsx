import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { Location, Partner, Product, ReceiptDoc } from "../types";
import { useAuth } from "../context/AuthContext";
import { createReceipt, voidReceipt } from "../core/receipts";
import { listPartners, upsertPartner } from "../core/debts";
import { formatMoney } from "../core/money";
import { NumberField } from "../components/NumberField";
import { numOr } from "../core/numInput";

interface Line {
  productId: string;
  name: string;
  qty: number;
  costPrice: number;
  location: Location;
}

export function ReceiptsPage() {
  const { user } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Partner[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState("");
  const [loc, setLoc] = useState<Location>("warehouse");
  const [supplierId, setSupplierId] = useState("");
  const [paid, setPaid] = useState("");
  const [newSupplier, setNewSupplier] = useState("");
  const [msg, setMsg] = useState("");
  const [docs, setDocs] = useState<ReceiptDoc[]>([]);

  useEffect(() => {
    const s1 = liveQuery(() => db.products.orderBy("name").toArray()).subscribe(setProducts);
    const s2 = liveQuery(() => db.receipts.orderBy("createdAt").reverse().limit(30).toArray()).subscribe(setDocs);
    listPartners("supplier").then(setSuppliers);
    return () => {
      s1.unsubscribe();
      s2.unsubscribe();
    };
  }, []);

  function addLine() {
    const p = products.find((x) => x.id === productId);
    if (!p) return;
    const q = numOr(qty, 0);
    if (q <= 0) {
      setMsg("Укажите количество");
      return;
    }
    setLines((prev) => [
      ...prev,
      { productId: p.id, name: p.name, qty: q, costPrice: numOr(cost, p.costPrice), location: loc },
    ]);
    setProductId("");
    setQty("");
    setCost("");
  }

  const total = lines.reduce((s, l) => s + l.qty * l.costPrice, 0);

  async function submit() {
    if (!user) return;
    try {
      let sid = supplierId;
      let sname = suppliers.find((s) => s.id === sid)?.name;
      if (!sid && newSupplier.trim()) {
        const p = await upsertPartner({ name: newSupplier.trim(), type: "supplier" });
        sid = p.id;
        sname = p.name;
        setSuppliers(await listPartners("supplier"));
      }
      const doc = await createReceipt({
        items: lines.map((l) => ({ ...l, updateProductCost: true })),
        supplierId: sid || undefined,
        supplierName: sname,
        paidAmount: numOr(paid, 0),
        user,
      });
      setLines([]);
      setPaid("");
      setMsg(`Приход №${doc.number} на ${formatMoney(doc.totalCost)}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function remove(d: ReceiptDoc) {
    if (!user) return;
    const items = d.items.map((i) => `${i.name} (${i.qty})`).join(", ");
    if (!window.confirm(`Удалить приход №${d.number}?\n${items}\n\nОстатки товаров вернутся назад${d.debtAmount > 0 ? ", долг поставщику уменьшится" : ""}.`)) return;
    try {
      await voidReceipt(d.id, user);
      setSuppliers(await listPartners("supplier"));
      setMsg(`Приход №${d.number} отменён, остатки вернулись`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="page">
      <h1>Приход товара</h1>
      <div className="card stack">
        <div className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="stack" style={{ flex: 1, minWidth: 220, gap: 4 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Товар</span>
            <select className="select" value={productId} onChange={(e) => {
              const id = e.target.value;
              setProductId(id);
              const p = products.find((x) => x.id === id);
              if (p) setCost(p.costPrice ? String(p.costPrice) : "");
            }}>
              <option value="">Выберите товар…</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="stack" style={{ width: 120, gap: 4 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Количество</span>
            <NumberField placeholder="Кол-во" value={qty} onChange={setQty} />
          </label>
          <label className="stack" style={{ width: 150, gap: 4 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Цена закупа (с.)</span>
            <NumberField placeholder="Закуп за ед." value={cost} onChange={setCost} />
          </label>
          <label className="stack" style={{ width: 150, gap: 4 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Куда принять</span>
            <select className="select" value={loc} onChange={(e) => setLoc(e.target.value as Location)}>
              <option value="warehouse">Склад</option>
              <option value="shop">Дукон</option>
            </select>
          </label>
          <button className="btn secondary" type="button" onClick={addLine} disabled={!productId}>+ В список</button>
        </div>

        <table className="table">
          <thead>
            <tr><th>Товар</th><th>Кол</th><th>Закуп</th><th>Куда</th><th></th></tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={`${l.productId}-${i}`}>
                <td>{l.name}</td>
                <td>{l.qty}</td>
                <td>{formatMoney(l.costPrice)}</td>
                <td>{l.location === "shop" ? "Дукон" : "Склад"}</td>
                <td>
                  <button className="btn secondary" type="button" onClick={() => setLines((prev) => prev.filter((_, j) => j !== i))}>×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="stack" style={{ width: 240, gap: 4 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Поставщик</span>
            <select className="select" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Выберите поставщика…</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          <label className="stack" style={{ width: 220, gap: 4 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Новый поставщик</span>
            <input className="input" placeholder="Имя поставщика" value={newSupplier} onChange={(e) => setNewSupplier(e.target.value)} />
          </label>
          <label className="stack" style={{ width: 170, gap: 4 }}>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Оплачено сейчас (с.)</span>
            <NumberField placeholder="Сумма оплаты" value={paid} onChange={setPaid} />
          </label>
        </div>
        <div className="row">
          <strong>Итого: {formatMoney(total)}</strong>
          <button className="btn" type="button" disabled={!lines.length} onClick={submit}>Провести приход</button>
          {msg && <span className="muted">{msg}</span>}
        </div>
      </div>

      <div className="card">
        <h2>Последние приходы</h2>
        <table className="table">
          <thead>
            <tr><th>№</th><th>Дата</th><th>Товары</th><th>Поставщик</th><th>Сумма</th><th>Долг</th><th>Кто</th><th>Действие</th></tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id} style={{ opacity: d.voided ? 0.5 : 1 }}>
                <td>{d.number}</td>
                <td>{new Date(d.createdAt).toLocaleString("ru-RU")}</td>
                <td>{d.items.map((i) => `${i.name} (${i.qty})`).join(", ")}</td>
                <td>{d.supplierName || "—"}</td>
                <td>{formatMoney(d.totalCost)}</td>
                <td>{formatMoney(d.debtAmount)}</td>
                <td>{d.userName}</td>
                <td>
                  {d.voided ? (
                    <span className="badge" title={d.voidedBy ? `Отменил: ${d.voidedBy}` : undefined}>Отменён</span>
                  ) : (
                    <button className="btn secondary" type="button" onClick={() => void remove(d)}>🗑 Удалить</button>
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
