import { useEffect, useMemo, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { Partner, PriceMode, Product } from "../types";
import { useAuth } from "../context/AuthContext";
import { createSale, buildReceiptHtml, priceForMode, type CartLine } from "../core/sales";
import { formatMoney, formatQty } from "../core/money";
import { listPartners } from "../core/debts";

export function PosPage() {
  const { user, allow } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [mode, setMode] = useState<PriceMode>("retail");
  const [discount, setDiscount] = useState(0);
  const [pay, setPay] = useState<"cash" | "card" | "debt" | "mixed">("cash");
  const [cashAmount, setCashAmount] = useState(0);
  const [cardAmount, setCardAmount] = useState(0);
  const [debtAmount, setDebtAmount] = useState(0);
  const [customers, setCustomers] = useState<Partner[]>([]);
  const [partnerId, setPartnerId] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sub = liveQuery(() => db.products.filter((p) => p.active).toArray()).subscribe(setProducts);
    listPartners("customer").then(setCustomers);
    return () => sub.unsubscribe();
  }, []);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return products.slice(0, 80);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(s) ||
          (p.code || "").toLowerCase().includes(s) ||
          (p.barcode || "").toLowerCase().includes(s),
      )
      .slice(0, 80);
  }, [products, q]);

  const subtotal = cart.reduce((s, i) => s + i.qty * i.price, 0);
  const total = Math.max(0, Math.round((subtotal - (discount || 0)) * 100) / 100);

  function addProduct(p: Product) {
    const location = p.qtyShop > 0 ? "shop" : "warehouse";
    const available = location === "shop" ? p.qtyShop : p.qtyWarehouse;
    if (available <= 0) {
      setMsg(`Нет остатка: ${p.name}`);
      return;
    }
    setCart((prev) => {
      const idx = prev.findIndex((x) => x.productId === p.id && x.location === location && x.price === priceForMode(p, mode));
      if (idx >= 0) {
        const next = [...prev];
        const line = { ...next[idx], qty: next[idx].qty + 1 };
        if (line.qty > available) {
          setMsg("Недостаточно остатка");
          return prev;
        }
        next[idx] = line;
        return next;
      }
      return [
        ...prev,
        {
          productId: p.id,
          name: p.name,
          qty: 1,
          unit: p.saleUnit || p.unit,
          price: priceForMode(p, mode),
          costPrice: allow("products.cost") ? p.costPrice : p.costPrice,
          location,
        },
      ];
    });
    setMsg("");
  }

  function setQty(productId: string, location: string, qty: number) {
    setCart((prev) =>
      prev
        .map((l) => (l.productId === productId && l.location === location ? { ...l, qty } : l))
        .filter((l) => l.qty > 0),
    );
  }

  async function checkout() {
    if (!user) return;
    setBusy(true);
    setMsg("");
    try {
      const partner = customers.find((c) => c.id === partnerId);
      const sale = await createSale({
        items: cart,
        discount: discount || 0,
        paymentMethod: pay,
        cashAmount,
        cardAmount,
        debtAmount: pay === "debt" ? total : debtAmount,
        partnerId: partner?.id,
        partnerName: partner?.name,
        user,
      });
      const settings = await db.settings.get("main");
      const html = buildReceiptHtml(sale, settings?.shopName || "Бобочон", settings?.receiptFooter || "");
      if (window.electronAPI?.printHtml) {
        await window.electronAPI.printHtml(html);
      } else {
        const w = window.open("", "_blank", "width=360,height=640");
        if (w) {
          w.document.write(html);
          w.document.close();
        }
      }
      setCart([]);
      setDiscount(0);
      setCashAmount(0);
      setCardAmount(0);
      setDebtAmount(0);
      setMsg(`Чек №${sale.number} на ${formatMoney(sale.total)}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Касса</h1>
        <div className="row">
          <select className="select" style={{ width: 160 }} value={mode} onChange={(e) => setMode(e.target.value as PriceMode)}>
            <option value="retail">Розница</option>
            <option value="wholesale">Опт</option>
          </select>
          <input className="input" style={{ width: 280 }} placeholder="Поиск товара…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      <div className="pos-layout">
        <div className="card">
          <div className="product-grid">
            {filtered.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`product-tile${p.qtyWarehouse + p.qtyShop <= 0 ? " out" : ""}`}
                onClick={() => addProduct(p)}
              >
                <div style={{ fontWeight: 700 }}>{p.name}</div>
                <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  {p.unit} · склад {formatQty(p.qtyWarehouse)} · дукон {formatQty(p.qtyShop)}
                </div>
                <div style={{ marginTop: 8, fontWeight: 800, color: "var(--cyan)" }}>{formatMoney(priceForMode(p, mode))}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="card stack">
          <h2>Чек</h2>
          <div style={{ maxHeight: 320, overflow: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Товар</th>
                  <th>Кол</th>
                  <th>Сумма</th>
                </tr>
              </thead>
              <tbody>
                {cart.map((l) => (
                  <tr key={`${l.productId}-${l.location}`}>
                    <td>
                      {l.name}
                      <div className="muted" style={{ fontSize: 12 }}>
                        {l.location === "shop" ? "дукон" : "склад"} · {formatMoney(l.price)}
                      </div>
                    </td>
                    <td>
                      <input
                        className="input"
                        style={{ width: 72 }}
                        type="number"
                        min={0.01}
                        step={1}
                        value={l.qty}
                        onChange={(e) => setQty(l.productId, l.location, Number(e.target.value))}
                      />
                    </td>
                    <td>{formatMoney(l.qty * l.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <label className="stack" style={{ gap: 4 }}>
            <span className="muted">Скидка</span>
            <input className="input" type="number" min={0} value={discount} onChange={(e) => setDiscount(Number(e.target.value))} />
          </label>

          <div className="row">
            {(["cash", "card", "debt", "mixed"] as const).map((m) => (
              <button key={m} type="button" className={`btn ${pay === m ? "" : "secondary"}`} onClick={() => setPay(m)}>
                {m === "cash" ? "Нал" : m === "card" ? "Карта" : m === "debt" ? "Долг" : "Смесь"}
              </button>
            ))}
          </div>

          {(pay === "debt" || pay === "mixed") && (
            <select className="select" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              <option value="">Клиент…</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (долг {formatMoney(c.balance)})
                </option>
              ))}
            </select>
          )}

          {pay === "mixed" && (
            <div className="row">
              <input className="input" type="number" placeholder="Нал" value={cashAmount} onChange={(e) => setCashAmount(Number(e.target.value))} />
              <input className="input" type="number" placeholder="Карта" value={cardAmount} onChange={(e) => setCardAmount(Number(e.target.value))} />
              <input className="input" type="number" placeholder="Долг" value={debtAmount} onChange={(e) => setDebtAmount(Number(e.target.value))} />
            </div>
          )}

          <div style={{ fontSize: 28, fontWeight: 800 }}>Итого: {formatMoney(total)}</div>
          {msg && <div className="muted">{msg}</div>}
          <div className="row">
            <button className="btn secondary" type="button" onClick={() => setCart([])}>
              Очистить
            </button>
            <button className="btn" type="button" disabled={!cart.length || busy} onClick={checkout}>
              Оформить
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
