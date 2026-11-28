import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { InventorySession, Location } from "../types";
import { useAuth } from "../context/AuthContext";
import { closeInventory, openInventory, setInventoryCount } from "../core/inventory";
import { formatQty } from "../core/money";

export function InventoryPage() {
  const { user } = useAuth();
  const [location, setLocation] = useState<Location>("shop");
  const [session, setSession] = useState<InventorySession | null>(null);
  const [history, setHistory] = useState<InventorySession[]>([]);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const sub = liveQuery(() => db.inventories.orderBy("createdAt").reverse().limit(20).toArray()).subscribe(setHistory);
    return () => sub.unsubscribe();
  }, []);

  async function start() {
    if (!user) return;
    const s = await openInventory(location, user);
    setSession(s);
    setMsg("Инвентаризация открыта");
  }

  async function count(productId: string, value: string) {
    if (!session) return;
    const n = Number(value);
    if (!Number.isFinite(n)) return;
    const s = await setInventoryCount(session.id, productId, n);
    setSession({ ...s });
  }

  async function finish(apply: boolean) {
    if (!user || !session) return;
    try {
      const s = await closeInventory(session.id, user, apply);
      setSession(s);
      setMsg(apply ? "Закрыто с корректировкой остатков" : "Закрыто без изменений");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  const diffs = session?.lines.filter((l) => l.counted != null && Math.abs(l.diff) > 1e-9) || [];

  return (
    <div className="stack" style={{ gap: 16 }}>
      <h1 style={{ margin: 0 }}>Инвентаризация</h1>
      <div className="card row">
        <select className="select" style={{ width: 180 }} value={location} onChange={(e) => setLocation(e.target.value as Location)}>
          <option value="shop">Дукон</option>
          <option value="warehouse">Склад</option>
        </select>
        <button className="btn" type="button" onClick={start}>Открыть / продолжить</button>
        {session?.status === "open" && (
          <>
            <button className="btn secondary" type="button" onClick={() => finish(true)}>Закрыть и применить</button>
            <button className="btn secondary" type="button" onClick={() => finish(false)}>Закрыть без изменений</button>
          </>
        )}
        {msg && <span className="muted">{msg}</span>}
      </div>

      {session && (
        <div className="card" style={{ overflow: "auto", maxHeight: "60vh" }}>
          <div className="muted" style={{ marginBottom: 8 }}>
            {session.location === "shop" ? "Дукон" : "Склад"} · {session.status} · расхождений: {diffs.length}
          </div>
          <table className="table">
            <thead>
              <tr><th>Товар</th><th>Ожид.</th><th>Факт</th><th>Δ</th></tr>
            </thead>
            <tbody>
              {session.lines.map((l) => (
                <tr key={l.productId}>
                  <td>{l.name}</td>
                  <td>{formatQty(l.expected)}</td>
                  <td>
                    {session.status === "open" ? (
                      <input
                        className="input"
                        style={{ width: 100 }}
                        type="text"
                        inputMode="decimal"
                        placeholder="Факт"
                        defaultValue={l.counted == null ? "" : String(l.counted)}
                        onBlur={(e) => count(l.productId, e.target.value)}
                      />
                    ) : (
                      formatQty(l.counted ?? 0)
                    )}
                  </td>
                  <td style={{ color: l.diff ? "var(--accent)" : undefined }}>{l.counted == null ? "—" : formatQty(l.diff)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card">
        <h2 style={{ marginTop: 0 }}>История</h2>
        <table className="table">
          <thead>
            <tr><th>Дата</th><th>Место</th><th>Статус</th><th>Кто</th></tr>
          </thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.id}>
                <td>{new Date(h.createdAt).toLocaleString("ru-RU")}</td>
                <td>{h.location === "shop" ? "Дукон" : "Склад"}</td>
                <td>{h.status}</td>
                <td>{h.userName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
