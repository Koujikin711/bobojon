import { useEffect, useMemo, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { Partner, PriceMode, Product } from "../types";
import { useAuth } from "../context/AuthContext";
import { createSale, buildReceiptHtml, priceForMode, type CartLine } from "../core/sales";
import { formatMoney, formatQty } from "../core/money";
import { listPartners } from "../core/debts";
import { NumberField } from "../components/NumberField";
import { formatNumInput, numOr } from "../core/numInput";
import { pushCustomerDisplay } from "./CustomerDisplayPage";
import { becomeShopServer, canBecomeServer, isMonoblockApp } from "../core/sync";

const PAY_LABEL: Record<string, string> = {
  cash: "Наличные",
  card: "Карта",
  debt: "В долг",
  mixed: "Смешанная",
};

export function PosPage() {
  const { user, allow } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [mode, setMode] = useState<PriceMode>("retail");
  const [discount, setDiscount] = useState("");
  const [pay, setPay] = useState<"cash" | "card" | "debt" | "mixed">("cash");
  const [cashAmount, setCashAmount] = useState("");
  const [cardAmount, setCardAmount] = useState("");
  const [debtAmount, setDebtAmount] = useState("");
  const [qtyDraft, setQtyDraft] = useState<Record<string, string>>({});
  const [customers, setCustomers] = useState<Partner[]>([]);
  const [partnerId, setPartnerId] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastNumber, setLastNumber] = useState<number | null>(null);
  const [shopName, setShopName] = useState("Бобочон");
  const [serverLanUrl, setServerLanUrl] = useState("");
  const [serverBusy, setServerBusy] = useState(false);
  const monoblock = isMonoblockApp();
  const showMakeServer = canBecomeServer(user?.role);

  useEffect(() => {
    db.settings.get("main").then((s) => {
      if (s?.shopName) setShopName(s.shopName);
    });
    window.electronAPI?.getServerMode?.().then((m) => {
      if (m?.isShopServer) setServerLanUrl(m.tunnelUrl || m.lanUrl || "активен");
    }).catch(() => undefined);
    const sub = liveQuery(() => db.products.filter((p) => p.active).toArray()).subscribe(setProducts);
    listPartners("customer").then(setCustomers);
    return () => sub.unsubscribe();
  }, []);

  useEffect(() => {
    if (lastNumber == null) return;
    const t = window.setTimeout(() => setLastNumber(null), 5000);
    return () => window.clearTimeout(t);
  }, [lastNumber]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const clean = products.filter((p) => !p.name.includes("\uFFFD"));
    if (!s) return clean.slice(0, 80);
    return clean
      .filter(
        (p) =>
          p.name.toLowerCase().includes(s) ||
          (p.code || "").toLowerCase().includes(s) ||
          (p.barcode || "").toLowerCase().includes(s),
      )
      .slice(0, 80);
  }, [products, q]);

  const discountN = numOr(discount, 0);
  const subtotal = cart.reduce((s, i) => s + i.qty * i.price, 0);
  const total = Math.max(0, Math.round((subtotal - discountN) * 100) / 100);

  useEffect(() => {
    pushCustomerDisplay({
      shopName,
      lines: cart.map((l) => ({
        name: l.name,
        qty: l.qty,
        price: l.price,
        unit: l.unit,
      })),
      subtotal,
      discount: discountN,
      total,
      methodLabel: PAY_LABEL[pay],
      lastNumber,
      status: lastNumber != null && cart.length === 0 ? "thanks" : "cart",
    });
  }, [cart, subtotal, discountN, total, pay, lastNumber, shopName]);

  function lineKey(l: CartLine) {
    return `${l.productId}-${l.location}`;
  }

  function addProduct(p: Product) {
    const location = p.qtyShop > 0 ? "shop" : "warehouse";
    const available = location === "shop" ? p.qtyShop : p.qtyWarehouse;
    if (available <= 0) {
      setMsg(`Нет остатка: ${p.name}`);
      return;
    }
    const key = `${p.id}-${location}`;
    setQtyDraft((d) => {
      if (!(key in d)) return d;
      const next = { ...d };
      delete next[key];
      return next;
    });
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

  async function onMakeServer() {
    setServerBusy(true);
    setMsg("Настройка фонового сервера на ноутбуке владельца и перенос данных с Amvera…");
    try {
      const res = await becomeShopServer(shopName);
      setMsg(res.message);
      if (res.ok) {
        setServerLanUrl(res.tunnelUrl || res.lanUrl || "активен");
      }
    } finally {
      setServerBusy(false);
    }
  }

  async function checkout() {
    if (!user) return;
    setBusy(true);
    setMsg("");
    try {
      const partner = customers.find((c) => c.id === partnerId);
      const sale = await createSale({
        items: cart,
        discount: discountN,
        paymentMethod: pay,
        cashAmount: numOr(cashAmount, 0),
        cardAmount: numOr(cardAmount, 0),
        debtAmount: pay === "debt" ? total : numOr(debtAmount, 0),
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
      setLastNumber(sale.number);
      setCart([]);
      setDiscount("");
      setCashAmount("");
      setCardAmount("");
      setDebtAmount("");
      setQtyDraft({});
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
        <div className="row" style={{ flexWrap: "wrap" }}>
          {/* На Моноблоке POS: кнопки второго экрана и смены мониторов F8 (без кнопки «Сделать сервером») */}
          {monoblock && (
            <>
              <button
                className="btn secondary"
                type="button"
                onClick={() => {
                  if (window.electronAPI?.openCustomerScreen) {
                    void window.electronAPI.openCustomerScreen();
                  } else {
                    void window.bobojonPos?.openCustomerScreen?.();
                  }
                }}
              >
                Экран покупателя
              </button>
              <button
                className="btn secondary"
                type="button"
                title="Горячая клавиша F8 или F9"
                onClick={() => {
                  if (window.electronAPI?.swapScreens) {
                    void window.electronAPI.swapScreens();
                  } else {
                    void window.bobojonPos?.swapScreens?.();
                  }
                }}
              >
                Поменять экраны (F8)
              </button>
            </>
          )}

          {/* ТОЛЬКО на ноутбуке владельца Windows под паролем директора: кнопка «Сделать сервером» */}
          {showMakeServer && (
            <button
              className="btn"
              type="button"
              disabled={serverBusy}
              onClick={onMakeServer}
              title="Сделать этот ноутбук владельца фоновым сервером магазина"
            >
              {serverLanUrl ? `Сервер активен (${serverLanUrl.replace(/^https?:\/\//, "")})` : "Сделать сервером"}
            </button>
          )}

          <select className="select" style={{ width: 160 }} value={mode} onChange={(e) => setMode(e.target.value as PriceMode)}>
            <option value="retail">Розница</option>
            <option value="wholesale">Опт</option>
          </select>
          <input className="input" style={{ width: 260 }} placeholder="Поиск товара…" value={q} onChange={(e) => setQ(e.target.value)} />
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

        <div className="card stack pos-receipt-card">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <h2 style={{ margin: 0 }}>Чек ({cart.length})</h2>
            {cart.length > 0 && (
              <div className="row" style={{ gap: 6 }}>
                <button className="btn secondary" type="button" onClick={() => setCart([])} style={{ minHeight: 34, padding: "0 10px", fontSize: 13 }}>
                  Очистить
                </button>
                <button className="btn" type="button" disabled={!cart.length || busy} onClick={checkout} style={{ minHeight: 34, padding: "0 12px", fontSize: 13 }}>
                  ✓ Оформить ({formatMoney(total)})
                </button>
              </div>
            )}
          </div>

          <div className="pos-cart-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Товар</th>
                  <th>Кол</th>
                  <th>Сумма</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {cart.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted" style={{ textAlign: "center", padding: "18px 8px" }}>
                      Нажмите на товар слева, чтобы добавить в чек
                    </td>
                  </tr>
                ) : (
                  cart.map((l) => (
                    <tr key={`${l.productId}-${l.location}`}>
                      <td>
                        {l.name}
                        <div className="muted" style={{ fontSize: 12 }}>
                          {l.location === "shop" ? "дукон" : "склад"} · {formatMoney(l.price)}
                        </div>
                      </td>
                      <td>
                        <NumberField
                          style={{ width: 72 }}
                          placeholder="Кол"
                          value={qtyDraft[lineKey(l)] ?? formatNumInput(l.qty)}
                          onChange={(raw) => {
                            const key = lineKey(l);
                            setQtyDraft((d) => ({ ...d, [key]: raw }));
                            const n = numOr(raw, 0);
                            if (raw !== "" && n > 0) setQty(l.productId, l.location, n);
                          }}
                        />
                      </td>
                      <td>{formatMoney(l.qty * l.price)}</td>
                      <td>
                        <button
                          className="btn secondary"
                          type="button"
                          onClick={() => setQty(l.productId, l.location, 0)}
                          style={{ padding: "4px 8px" }}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="pos-checkout-footer stack" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
              <label className="stack" style={{ gap: 3, width: 130, flexShrink: 0 }}>
                <span className="muted" style={{ fontSize: 12 }}>Скидка (сом.)</span>
                <NumberField placeholder="0" value={discount} onChange={setDiscount} />
              </label>
              <div className="row" style={{ gap: 6, flex: 1 }}>
                {(["cash", "card", "debt", "mixed"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`btn ${pay === m ? "" : "secondary"}`}
                    style={{ flex: 1, padding: "0 8px", minHeight: 40, fontSize: 13 }}
                    onClick={() => setPay(m)}
                  >
                    {m === "cash" ? "Нал" : m === "card" ? "Карта" : m === "debt" ? "Долг" : "Смесь"}
                  </button>
                ))}
              </div>
            </div>

            {(pay === "debt" || pay === "mixed") && (
              <select className="select" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                <option value="">Выберите клиента…</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} (долг {formatMoney(c.balance)})
                  </option>
                ))}
              </select>
            )}

            {pay === "mixed" && (
              <div className="row" style={{ gap: 6 }}>
                <label className="stack" style={{ flex: 1, gap: 2 }}>
                  <span className="muted" style={{ fontSize: 11 }}>Наличными</span>
                  <NumberField placeholder="Сумма нал" value={cashAmount} onChange={setCashAmount} />
                </label>
                <label className="stack" style={{ flex: 1, gap: 2 }}>
                  <span className="muted" style={{ fontSize: 11 }}>Картой</span>
                  <NumberField placeholder="Сумма карта" value={cardAmount} onChange={setCardAmount} />
                </label>
                <label className="stack" style={{ flex: 1, gap: 2 }}>
                  <span className="muted" style={{ fontSize: 11 }}>В долг</span>
                  <NumberField placeholder="Сумма долг" value={debtAmount} onChange={setDebtAmount} />
                </label>
              </div>
            )}

            {msg && <div className="msg">{msg}</div>}

            <div
              className="row"
              style={{
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                paddingTop: 6,
                borderTop: "1px solid var(--line)",
              }}
            >
              <div style={{ fontSize: 24, fontWeight: 800, lineHeight: 1.1 }}>
                Итого: <span style={{ color: "var(--cyan)" }}>{formatMoney(total)}</span>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn secondary" type="button" onClick={() => setCart([])} style={{ minHeight: 46, padding: "0 14px" }}>
                  Очистить
                </button>
                <button
                  className="btn"
                  type="button"
                  disabled={!cart.length || busy}
                  onClick={checkout}
                  style={{ minHeight: 46, padding: "0 20px", fontSize: 16 }}
                >
                  {busy ? "Печать…" : "✓ Оформить чек"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
