import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { DebtTx, Partner } from "../types";
import { useAuth } from "../context/AuthContext";
import { addDebtTx, listPartners, upsertPartner } from "../core/debts";
import { formatMoney } from "../core/money";
import { downloadBlob, exportDebtsXlsx } from "../core/exportExcel";
import { NumberField } from "../components/NumberField";
import { numOr } from "../core/numInput";

export function DebtsPage() {
  const { user, allow } = useAuth();
  const [partners, setPartners] = useState<Partner[]>([]);
  const [txs, setTxs] = useState<DebtTx[]>([]);
  const [name, setName] = useState("");
  const [type, setType] = useState<Partner["type"]>("customer");
  const [partnerId, setPartnerId] = useState("");
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<"payment_in" | "payment_out">("payment_in");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const s1 = liveQuery(() => db.partners.orderBy("name").toArray()).subscribe(setPartners);
    const s2 = liveQuery(() => db.debtTx.orderBy("createdAt").reverse().limit(40).toArray()).subscribe(setTxs);
    return () => {
      s1.unsubscribe();
      s2.unsubscribe();
    };
  }, []);

  async function createPartner() {
    try {
      await upsertPartner({ name, type });
      setName("");
      setMsg("Контрагент создан");
      setPartners(await listPartners());
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function pay() {
    if (!user) return;
    const p = partners.find((x) => x.id === partnerId);
    if (!p) return;
    try {
      const n = numOr(amount, 0);
      if (n <= 0) {
        setMsg("Укажите сумму");
        return;
      }
      await addDebtTx({
        partnerId: p.id,
        partnerName: p.name,
        kind,
        amount: n,
        user,
        note: kind === "payment_in" ? "Оплата от клиента" : "Оплата поставщику",
      });
      setAmount("");
      setMsg("Проведено");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1 style={{ margin: 0 }}>Долги</h1>
        {allow("export") && (
          <button className="btn secondary" type="button" onClick={async () => downloadBlob(await exportDebtsXlsx(), "debts.xlsx")}>
            Excel
          </button>
        )}
      </div>

      <div className="card row">
        <input className="input" style={{ width: 220 }} placeholder="Имя" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="select" style={{ width: 160 }} value={type} onChange={(e) => setType(e.target.value as Partner["type"])}>
          <option value="customer">Клиент</option>
          <option value="supplier">Поставщик</option>
        </select>
        <button className="btn secondary" type="button" onClick={createPartner}>Добавить</button>
      </div>

      <div className="card row">
        <select className="select" style={{ flex: 1 }} value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
          <option value="">Контрагент…</option>
          {partners.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.type === "customer" ? "клиент" : "поставщик"} · {formatMoney(p.balance)}
            </option>
          ))}
        </select>
        <select className="select" style={{ width: 200 }} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="payment_in">Оплата от клиента</option>
          <option value="payment_out">Оплата поставщику</option>
        </select>
        <NumberField style={{ width: 120 }} placeholder="Сумма" value={amount} onChange={setAmount} />
        <button className="btn" type="button" disabled={!partnerId || !numOr(amount, 0)} onClick={pay}>Провести</button>
        {msg && <span className="muted">{msg}</span>}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Клиенты</h2>
          <table className="table">
            <thead><tr><th>Имя</th><th>Долг нам</th></tr></thead>
            <tbody>
              {partners.filter((p) => p.type === "customer").map((p) => (
                <tr key={p.id}><td>{p.name}</td><td>{formatMoney(p.balance)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Поставщики</h2>
          <table className="table">
            <thead><tr><th>Имя</th><th>Мы должны</th></tr></thead>
            <tbody>
              {partners.filter((p) => p.type === "supplier").map((p) => (
                <tr key={p.id}><td>{p.name}</td><td>{formatMoney(p.balance)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Движения</h2>
        <table className="table">
          <thead>
            <tr><th>Дата</th><th>Контрагент</th><th>Тип</th><th>Сумма</th><th>Кто</th></tr>
          </thead>
          <tbody>
            {txs.map((t) => (
              <tr key={t.id}>
                <td>{new Date(t.createdAt).toLocaleString("ru-RU")}</td>
                <td>{t.partnerName}</td>
                <td>{t.kind}</td>
                <td>{formatMoney(t.amount)}</td>
                <td>{t.userName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
