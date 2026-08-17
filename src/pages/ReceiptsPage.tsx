import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { Location, Partner, Product, ReceiptDoc } from "../types";
import { useAuth } from "../context/AuthContext";
import { createReceipt } from "../core/receipts";
import { listPartners, upsertPartner } from "../core/debts";
import { formatMoney } from "../core/money";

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
  const [qty, setQty] = useState(1);
  const [cost, setCost] = useState(0);
  const [loc, setLoc] = useState<Location>("warehouse");
  const [supplierId, setSupplierId] = useState("");
  const [paid, setPaid] = useState(0);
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
    setLines((prev) => [
      ...prev,
      { productId: p.id, name: p.name, qty, costPrice: cost || p.costPrice, location: loc },
    ]);
    setProductId("");
    setQty(1);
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
        paidAmount: paid,
        user,
      });
      setLines([]);
      setPaid(0);
      setMsg(`Приход №${doc.number} на ${formatMoney(doc.totalCost)}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <h1 style={{ margin: 0 }}>Приход товара</h1>
      <div className="card stack">
        <div className="row">
          <select className="select" style={{ flex: 1 }} value={productId} onChange={(e) => {
            const id = e.target.value;
            setProductId(id);
            const p = products.find((x) => x.id === id);
            if (p) setCost(p.costPrice);
          }}>
            <option value="">Товар…</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <input className="input" style={{ width: 100 }} type="number" value={qty} onChange={(e) => setQty(Number(e.target.value))} />
          <input className="input" style={{ width: 120 }} type="number" value={cost} onChange={(e) => setCost(Number(e.target.value))} placeholder="Закуп" />
          <select className="select" style={{ width: 140 }} value={loc} onChange={(e) => setLoc(e.target.value as Location)}>
            <option value="warehouse">Склад</option>
            <option value="shop">Дукон</option>
          </select>
          <button className="btn secondary" type="button" onClick={addLine} disabled={!productId}>+</button>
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

        <div className="row">
          <select className="select" style={{ width: 240 }} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">Поставщик…</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          <input className="input" style={{ width: 200 }} placeholder="Или новый поставщик" value={newSupplier} onChange={(e) => setNewSupplier(e.target.value)} />
          <input className="input" style={{ width: 140 }} type="number" placeholder="Оплачено" value={paid} onChange={(e) => setPaid(Number(e.target.value))} />
        </div>
        <div className="row">
          <strong>Итого: {formatMoney(total)}</strong>
          <button className="btn" type="button" disabled={!lines.length} onClick={submit}>Провести приход</button>
          {msg && <span className="muted">{msg}</span>}
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Последние приходы</h2>
        <table className="table">
          <thead>
            <tr><th>№</th><th>Дата</th><th>Поставщик</th><th>Сумма</th><th>Долг</th><th>Кто</th></tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id}>
                <td>{d.number}</td>
                <td>{new Date(d.createdAt).toLocaleString("ru-RU")}</td>
                <td>{d.supplierName || "—"}</td>
                <td>{formatMoney(d.totalCost)}</td>
                <td>{formatMoney(d.debtAmount)}</td>
                <td>{d.userName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
