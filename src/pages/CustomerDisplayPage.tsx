import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { Product } from "../types";
import { formatMoney, formatQty } from "../core/money";

export type CustomerLine = {
  name: string;
  qty: number;
  price: number;
  unit?: string;
};

export type CustomerPayload = {
  shopName?: string;
  lines: CustomerLine[];
  subtotal?: number;
  discount?: number;
  total: number;
  methodLabel?: string;
  lastNumber?: number | null;
  status?: "cart" | "thanks";
};

export const POS_CHANNEL = "bobojon_pos_sync";
export const POS_STORAGE_KEY = "bobojon_pos_customer";

// eslint-disable-next-line react-refresh/only-export-components
export function pushCustomerDisplay(payload: CustomerPayload) {
  try {
    localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    /* ignore */
  }
  try {
    const bc = new BroadcastChannel(POS_CHANNEL);
    bc.postMessage(payload);
    bc.close();
  } catch {
    /* ignore */
  }
  window.electronAPI?.pushCustomerState?.(payload);
  window.bobojonPos?.pushCustomerState?.(payload);
}

function readStored(): CustomerPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CustomerPayload;
  } catch {
    return null;
  }
}

export function CustomerDisplayPage() {
  const [state, setState] = useState<CustomerPayload | null>(() => readStored());
  const [thanksExpired, setThanksExpired] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [shopName, setShopName] = useState("Бобочон");

  useEffect(() => {
    db.settings.get("main").then((s) => {
      if (s?.shopName) setShopName(s.shopName);
    });
    const sub = liveQuery(() =>
      db.products
        .filter((p) => p.active && (p.qtyShop > 0 || p.qtyWarehouse > 0))
        .limit(24)
        .toArray(),
    ).subscribe(setProducts);
    return () => sub.unsubscribe();
  }, []);

  useEffect(() => {
    setState(readStored());

    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel(POS_CHANNEL);
      bc.onmessage = (ev) => {
        setState(ev.data as CustomerPayload);
      };
    } catch {
      /* ignore */
    }

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === POS_STORAGE_KEY && ev.newValue) {
        try {
          setState(JSON.parse(ev.newValue) as CustomerPayload);
        } catch {
          /* ignore */
        }
      }
    };
    window.addEventListener("storage", onStorage);

    const unsub1 = window.electronAPI?.onCustomerState?.((data) => {
      setState(data as CustomerPayload);
    });
    const unsub2 = window.bobojonPos?.onCustomerState?.((data) => {
      setState(data as CustomerPayload);
    });

    return () => {
      bc?.close();
      window.removeEventListener("storage", onStorage);
      unsub1?.();
      unsub2?.();
    };
  }, []);

  useEffect(() => {
    if (state?.status === "thanks" && state.lastNumber != null) {
      setThanksExpired(false);
      const t = window.setTimeout(() => setThanksExpired(true), 5000);
      return () => window.clearTimeout(t);
    }
    setThanksExpired(false);
  }, [state?.status, state?.lastNumber]);

  function swapScreens() {
    if (window.electronAPI?.swapScreens) {
      void window.electronAPI.swapScreens();
      return;
    }
    void window.bobojonPos?.swapScreens?.();
  }

  function refreshApp() {
    if (window.electronAPI?.reloadApp) {
      void window.electronAPI.reloadApp();
      return;
    }
    if (window.bobojonPos?.reloadApp) {
      void window.bobojonPos.reloadApp();
      return;
    }
    window.location.reload();
  }

  const lines = state?.lines ?? [];
  const total = state?.total ?? 0;
  const discount = state?.discount ?? 0;
  const displayShopName = state?.shopName || shopName || "Бобочон";
  const showThanks = state?.status === "thanks" && state.lastNumber != null && !thanksExpired;
  const showCart = !showThanks && lines.length > 0;
  const showCatalog = !showCart && !showThanks;

  return (
    <main
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100dvh",
        overflow: "hidden",
        background: "#0c0d11",
        color: "#f6f4f0",
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          padding: "16px 28px",
          background: "#14161c",
          borderBottom: "1px solid rgba(255,255,255,0.1)",
        }}
      >
        <div>
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              textTransform: "uppercase",
              letterSpacing: "0.14em",
              color: "#e07a2f",
            }}
          >
            Экран покупателя
          </div>
          <h1 style={{ margin: "4px 0 0", fontSize: 28, fontWeight: 700 }}>{displayShopName}</h1>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
          <button
            type="button"
            onClick={swapScreens}
            title="Поменять экраны (F8 / F9)"
            style={{
              minHeight: 52,
              padding: "12px 22px",
              borderRadius: 12,
              border: "2px solid rgba(224,122,47,0.6)",
              background: "rgba(224,122,47,0.2)",
              color: "#e7c98a",
              fontSize: 17,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Поменять экраны
          </button>
          <button
            type="button"
            onClick={refreshApp}
            title="Обновить без клавиатуры (вместо F5)"
            style={{
              minHeight: 52,
              padding: "12px 22px",
              borderRadius: 12,
              border: "2px solid rgba(255,255,255,0.25)",
              background: "rgba(255,255,255,0.1)",
              color: "#ffffff",
              fontSize: 17,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Обновить
          </button>
        </div>
      </header>

      <section style={{ flex: 1, overflowY: "auto", padding: 28 }}>
        {showThanks && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              height: "100%",
              minHeight: 320,
              borderRadius: 24,
              border: "2px solid rgba(212,160,23,0.5)",
              background: "#1a3a28",
              padding: 40,
              textAlign: "center",
            }}
          >
            <div style={{ fontSize: 34, color: "rgba(255,255,255,0.9)", fontWeight: 600 }}>
              Спасибо за покупку!
            </div>
            <div style={{ marginTop: 14, fontSize: 22, color: "rgba(255,255,255,0.75)" }}>
              Ваш чек № {state?.lastNumber}
            </div>
            <div style={{ marginTop: 22, fontSize: 78, fontWeight: 800, color: "#f5e6a8" }}>
              № {state?.lastNumber}
            </div>
          </div>
        )}

        {showCart && (
          <div style={{ maxWidth: 920, margin: "0 auto", display: "flex", flexDirection: "column", height: "100%" }}>
            <div
              style={{
                fontSize: 12,
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.14em",
                color: "rgba(255,255,255,0.5)",
                marginBottom: 14,
              }}
            >
              Ваш чек
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {lines.map((line, i) => (
                <div
                  key={`${line.name}-${i}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 16,
                    borderRadius: 16,
                    background: "#1a1d26",
                    padding: "16px 20px",
                    border: "1px solid rgba(255,255,255,0.08)",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 22, fontWeight: 600 }}>{line.name}</div>
                    <div style={{ marginTop: 4, fontSize: 15, color: "rgba(255,255,255,0.55)" }}>
                      {formatQty(line.qty)} {line.unit || "шт"} × {formatMoney(line.price)}
                    </div>
                  </div>
                  <div style={{ fontSize: 26, fontWeight: 700, color: "#e7c98a" }}>
                    {formatMoney(line.qty * line.price)}
                  </div>
                </div>
              ))}
            </div>

            <div
              style={{
                marginTop: "auto",
                paddingTop: 20,
                borderTop: "1px solid rgba(255,255,255,0.12)",
              }}
            >
              {discount > 0 && (
                <div style={{ fontSize: 18, color: "#3d8b5a", marginBottom: 8 }}>
                  Скидка: −{formatMoney(discount)}
                </div>
              )}
              {state?.methodLabel && (
                <div style={{ fontSize: 16, color: "rgba(255,255,255,0.55)", marginBottom: 8 }}>
                  Оплата: {state.methodLabel}
                </div>
              )}
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 16 }}>
                <span style={{ fontSize: 22, color: "rgba(255,255,255,0.55)" }}>Итого к оплате</span>
                <span style={{ fontSize: 56, fontWeight: 800, color: "#e7c98a" }}>{formatMoney(total)}</span>
              </div>
            </div>
          </div>
        )}

        {showCatalog && (
          <div>
            <div
              style={{
                fontSize: 12,
                fontWeight: 700,
                textTransform: "uppercase",
                letterSpacing: "0.14em",
                color: "rgba(255,255,255,0.5)",
                marginBottom: 14,
              }}
            >
              Добро пожаловать в {displayShopName} · Витрина товаров
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                gap: 14,
              }}
            >
              {products.map((p) => (
                <div
                  key={p.id}
                  style={{
                    borderRadius: 16,
                    background: "#1a1d26",
                    padding: 16,
                    border: "1px solid rgba(255,255,255,0.08)",
                  }}
                >
                  <div style={{ fontSize: 17, fontWeight: 600 }}>{p.name}</div>
                  <div style={{ marginTop: 6, fontSize: 13, color: "rgba(255,255,255,0.45)" }}>
                    Ед.: {p.saleUnit || p.unit}
                  </div>
                  <div style={{ marginTop: 10, fontSize: 22, fontWeight: 700, color: "#e7c98a" }}>
                    {formatMoney(p.retailPrice)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
