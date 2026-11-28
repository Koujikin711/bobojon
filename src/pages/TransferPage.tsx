import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { Location, Product } from "../types";
import { useAuth } from "../context/AuthContext";
import { transferStock } from "../core/stock";
import { formatQty } from "../core/money";
import { NumberField } from "../components/NumberField";
import { numOr } from "../core/numInput";

export function TransferPage() {
  const { user } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState("");
  const [from, setFrom] = useState<Location>("warehouse");
  const [to, setTo] = useState<Location>("shop");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const sub = liveQuery(() => db.products.orderBy("name").toArray()).subscribe(setProducts);
    return () => sub.unsubscribe();
  }, []);

  const p = products.find((x) => x.id === productId);

  async function submit() {
    if (!user) return;
    try {
      const q = numOr(qty, 0);
      if (q <= 0) {
        setMsg("Укажите количество");
        return;
      }
      await transferStock({ productId, qty: q, from, to, user });
      setQty("");
      setMsg("Перемещено");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <h1 style={{ margin: 0 }}>Перемещение склад ↔ дукон</h1>
      <div className="card stack" style={{ maxWidth: 560 }}>
        <select className="select" value={productId} onChange={(e) => setProductId(e.target.value)}>
          <option value="">Товар…</option>
          {products.map((x) => (
            <option key={x.id} value={x.id}>{x.name}</option>
          ))}
        </select>
        {p && (
          <div className="muted">
            Сейчас: склад {formatQty(p.qtyWarehouse)} · дукон {formatQty(p.qtyShop)}
          </div>
        )}
        <div className="row">
          <select className="select" value={from} onChange={(e) => setFrom(e.target.value as Location)}>
            <option value="warehouse">Из склада</option>
            <option value="shop">Из дукона</option>
          </select>
          <select className="select" value={to} onChange={(e) => setTo(e.target.value as Location)}>
            <option value="shop">В дукон</option>
            <option value="warehouse">На склад</option>
          </select>
          <NumberField style={{ width: 140 }} placeholder="Количество" value={qty} onChange={setQty} />
        </div>
        <button className="btn" type="button" disabled={!productId} onClick={submit}>Переместить</button>
        {msg && <div className="muted">{msg}</div>}
      </div>
    </div>
  );
}
