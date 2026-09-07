import { useEffect, useMemo, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { DebtTx, Partner } from "../types";
import { useAuth } from "../context/AuthContext";
import { addDebtTx, deletePartner, isSettled, listPartners, payRemaining, upsertPartner } from "../core/debts";
import { formatMoney, money } from "../core/money";
import { downloadBlob, exportDebtsXlsx } from "../core/exportExcel";
import { NeonBarChart, NEON } from "../components/NeonCharts";

const KIND_LABELS: Record<DebtTx["kind"], string> = {
  sale_debt: "Продажа в долг",
  receipt_debt: "Приход в долг",
  payment_in: "Оплата от клиента",
  payment_out: "Оплата поставщику",
  adjust: "Корректировка",
};

export function DebtsPage() {
  const { user, allow } = useAuth();
  const [partners, setPartners] = useState<Partner[]>([]);
  const [allTxs, setAllTxs] = useState<DebtTx[]>([]);
  const [name, setName] = useState("");
  const [type, setType] = useState<Partner["type"]>("customer");
  const [partnerId, setPartnerId] = useState("");
  const [amount, setAmount] = useState(0);
  const [kind, setKind] = useState<"payment_in" | "payment_out">("payment_in");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const s1 = liveQuery(() => db.partners.orderBy("name").toArray()).subscribe(setPartners);
    const s2 = liveQuery(() => db.debtTx.toArray()).subscribe(setAllTxs);
    return () => {
      s1.unsubscribe();
      s2.unsubscribe();
    };
  }, []);

  const txs = useMemo(
    () => [...allTxs].sort((a, b) => b.createdAt - a.createdAt).slice(0, 80),
    [allTxs],
  );

  const openCustomers = partners.filter((p) => p.type === "customer" && !isSettled(p));
  const openSuppliers = partners.filter((p) => p.type === "supplier" && !isSettled(p));
  const settled = partners.filter(isSettled);

  const chartData = useMemo(() => {
    return partners
      .filter((p) => p.type === "customer")
      .map((p) => {
        const related = allTxs.filter((t) => t.partnerId === p.id);
        const paid = money(
          related.filter((t) => t.kind === "payment_in").reduce((s, t) => s + Math.abs(t.amount), 0),
        );
        const rest = money(Math.max(0, p.balance));
        return {
          name: p.name.length > 16 ? `${p.name.slice(0, 14)}…` : p.name,
          Остаток: rest,
          Оплачено: paid,
        };
      })
      .filter((row) => row.Остаток > 0 || row.Оплачено > 0)
      .sort((a, b) => b.Остаток - a.Остаток)
      .slice(0, 10);
  }, [partners, allTxs]);

  function pickPartner(id: string) {
    setPartnerId(id);
    const p = partners.find((x) => x.id === id);
    if (!p) return;
    setKind(p.type === "customer" ? "payment_in" : "payment_out");
    setAmount(Math.abs(money(p.balance)));
  }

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
      await addDebtTx({
        partnerId: p.id,
        partnerName: p.name,
        kind,
        amount,
        user,
        note: kind === "payment_in" ? "Оплата от клиента" : "Оплата поставщику",
      });
      setAmount(0);
      setMsg("Оплата проведена, долг уменьшен");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function payAll() {
    if (!user) return;
    const p = partners.find((x) => x.id === partnerId);
    if (!p) return;
    try {
      await payRemaining(p, user);
      setAmount(0);
      setMsg(`Долг «${p.name}» закрыт`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function removeSettled(p: Partner) {
    if (!confirm(`Удалить «${p.name}»? Долг уже закрыт.`)) return;
    try {
      await deletePartner(p.id);
      if (partnerId === p.id) {
        setPartnerId("");
        setAmount(0);
      }
      setMsg(`Удалён: ${p.name}`);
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

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Оплаты и остаток</h2>
        <p className="muted" style={{ marginTop: -8 }}>
          Оплата сама минусует долг. Когда остаток 0 — должника можно удалить.
        </p>
        <NeonBarChart
          data={chartData}
          xKey="name"
          bars={[
            { key: "Остаток", color: NEON.magenta, name: "Остаток долга" },
            { key: "Оплачено", color: NEON.lime, name: "Оплачено" },
          ]}
        />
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
        <select className="select" style={{ flex: 1 }} value={partnerId} onChange={(e) => pickPartner(e.target.value)}>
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
        <input className="input" style={{ width: 120 }} type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
        <button className="btn" type="button" disabled={!partnerId || !amount} onClick={pay}>Провести</button>
        <button className="btn secondary" type="button" disabled={!partnerId} onClick={payAll}>Оплатить всё</button>
        {msg && <span className="muted">{msg}</span>}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Клиенты</h2>
          <table className="table">
            <thead><tr><th>Имя</th><th>Долг нам</th></tr></thead>
            <tbody>
              {openCustomers.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{formatMoney(p.balance)}</td>
                </tr>
              ))}
              {openCustomers.length === 0 && (
                <tr><td colSpan={2} className="muted">Нет открытых долгов</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Поставщики</h2>
          <table className="table">
            <thead><tr><th>Имя</th><th>Мы должны</th></tr></thead>
            <tbody>
              {openSuppliers.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{formatMoney(p.balance)}</td>
                </tr>
              ))}
              {openSuppliers.length === 0 && (
                <tr><td colSpan={2} className="muted">Нет открытых долгов</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {settled.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Оплаченные — можно удалить</h2>
          <table className="table">
            <thead>
              <tr><th>Имя</th><th>Тип</th><th>Долг</th><th></th></tr>
            </thead>
            <tbody>
              {settled.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.type === "customer" ? "клиент" : "поставщик"}</td>
                  <td>0,00 сом.</td>
                  <td>
                    <button className="btn danger" type="button" onClick={() => removeSettled(p)}>
                      Удалить
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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
                <td>{KIND_LABELS[t.kind]}</td>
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
