import { useEffect, useMemo, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { DebtTx, Partner } from "../types";
import { useAuth } from "../context/AuthContext";
import { deletePartner, isSettled, payRemaining, recordOpenDebt, recordPaymentByName } from "../core/debts";
import { formatMoney, money } from "../core/money";
import { downloadBlob, exportDebtsXlsx } from "../core/exportExcel";
import { NeonBarChart, NEON } from "../components/NeonCharts";

const KIND_LABELS: Record<DebtTx["kind"], string> = {
  sale_debt: "Долг записан",
  receipt_debt: "Долг записан",
  payment_in: "Оплата",
  payment_out: "Оплата",
  adjust: "Корректировка",
};

export function DebtsPage() {
  const { user, allow } = useAuth();
  const [partners, setPartners] = useState<Partner[]>([]);
  const [allTxs, setAllTxs] = useState<DebtTx[]>([]);
  const [name, setName] = useState("");
  const [debtSum, setDebtSum] = useState("");
  const [payName, setPayName] = useState("");
  const [paySum, setPaySum] = useState("");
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
    const map = new Map<string, number>();
    for (const t of allTxs) {
      if (t.kind !== "payment_in" && t.kind !== "payment_out") continue;
      map.set(t.partnerName, money((map.get(t.partnerName) ?? 0) + Math.abs(t.amount)));
    }
    return [...map.entries()]
      .map(([name, paid]) => ({
        name: name.length > 16 ? `${name.slice(0, 14)}…` : name,
        Оплачено: paid,
      }))
      .filter((row) => row.Оплачено > 0)
      .sort((a, b) => b.Оплачено - a.Оплачено)
      .slice(0, 10);
  }, [allTxs]);

  function pickPartner(id: string) {
    const p = partners.find((x) => x.id === id);
    if (!p) {
      setPayName("");
      setPaySum("");
      return;
    }
    setPayName(p.name);
    setPaySum(String(Math.abs(money(p.balance))));
  }

  async function writeDebt() {
    if (!user) return;
    try {
      const p = await recordOpenDebt({ name, type: "customer", amount: Number(debtSum), user });
      setName("");
      setDebtSum("");
      setMsg(`Долг ${formatMoney(p.balance)} записан на «${p.name}»`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function pay() {
    if (!user) return;
    try {
      const p = await recordPaymentByName({ name: payName, amount: Number(paySum), user });
      setPaySum("");
      setMsg(`Оплата принята. Остаток ${formatMoney(p.balance)}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function payAll() {
    if (!user) return;
    const p = partners.find((x) => x.name.trim().toLowerCase() === payName.trim().toLowerCase());
    if (!p) {
      setMsg("Клиент не найден — сначала запишите долг");
      return;
    }
    try {
      await payRemaining(p, user);
      setPaySum("");
      setMsg(`Долг «${p.name}» закрыт`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function removeSettled(p: Partner) {
    if (!confirm(`Удалить «${p.name}»? Долг уже закрыт.`)) return;
    try {
      await deletePartner(p.id);
      if (payName.trim().toLowerCase() === p.name.trim().toLowerCase()) {
        setPayName("");
        setPaySum("");
      }
      setMsg(`Удалён: ${p.name}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Долги</h1>
        </div>
        {allow("export") && (
          <button className="btn secondary" type="button" onClick={async () => downloadBlob(await exportDebtsXlsx(), "debts.xlsx")}>
            Excel
          </button>
        )}
      </div>

      {msg && <div className="msg">{msg}</div>}

      <div className="split-2">
        <div className="card stack">
          <h2>Клиент — долг</h2>
          <label className="field">
            <span>ФИО</span>
            <input className="input" placeholder="ФИО" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Сумма долга</span>
            <input
              className="input amount-lg"
              type="number"
              min={0.01}
              step={0.01}
              placeholder="0"
              value={debtSum}
              onChange={(e) => setDebtSum(e.target.value)}
            />
          </label>
          <button className="btn" type="button" disabled={!name.trim() || !Number(debtSum)} onClick={writeDebt}>
            Записать
          </button>
        </div>

        <div className="card stack">
          <h2>Клиент — оплата</h2>
          <label className="field">
            <span>ФИО</span>
            <input
              className="input"
              list="debt-names"
              placeholder="ФИО"
              value={payName}
              onChange={(e) => {
                const v = e.target.value;
                setPayName(v);
                const p = partners.find((x) => x.name.trim().toLowerCase() === v.trim().toLowerCase() && !isSettled(x));
                if (p) setPaySum(String(Math.abs(money(p.balance))));
              }}
            />
            <datalist id="debt-names">
              {partners.filter((p) => !isSettled(p)).map((p) => (
                <option key={p.id} value={p.name} />
              ))}
            </datalist>
          </label>
          <label className="field">
            <span>Сумма оплаты</span>
            <input
              className="input amount-lg"
              type="number"
              min={0.01}
              step={0.01}
              placeholder="0"
              value={paySum}
              onChange={(e) => setPaySum(e.target.value)}
            />
          </label>
          <div className="row">
            <button className="btn" type="button" disabled={!payName.trim() || !Number(paySum)} onClick={pay}>
              Оплатить
            </button>
            <button className="btn secondary" type="button" disabled={!payName.trim()} onClick={payAll}>
              Всё
            </button>
          </div>
        </div>
      </div>

      <div className="split-2">
        <div className="card">
          <h2>Клиенты должны нам</h2>
          <table className="table">
            <thead><tr><th>Имя</th><th>Остаток</th></tr></thead>
            <tbody>
              {openCustomers.map((p) => (
                <tr key={p.id} className="clickable" onClick={() => pickPartner(p.id)}>
                  <td>{p.name}</td>
                  <td>{formatMoney(p.balance)}</td>
                </tr>
              ))}
              {openCustomers.length === 0 && (
                <tr><td colSpan={2} className="muted">Пока пусто</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2>Мы должны поставщикам</h2>
          <table className="table">
            <thead><tr><th>Имя</th><th>Остаток</th></tr></thead>
            <tbody>
              {openSuppliers.map((p) => (
                <tr key={p.id} className="clickable" onClick={() => pickPartner(p.id)}>
                  <td>{p.name}</td>
                  <td>{formatMoney(p.balance)}</td>
                </tr>
              ))}
              {openSuppliers.length === 0 && (
                <tr><td colSpan={2} className="muted">Нет долгов поставщикам</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card chart-box">
        <h2>Оплаты</h2>
        <div className="neon-divider" />
        <div className="pay-chart">
          <NeonBarChart
            data={chartData}
            xKey="name"
            layout="vertical"
            height={Math.max(220, chartData.length * 56)}
            showLabels
            bars={[{ key: "Оплачено", color: NEON.cyan, name: "Оплачено" }]}
          />
        </div>
      </div>

      {settled.length > 0 && (
        <div className="card">
          <h2>Оплаченные — можно удалить</h2>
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
        <h2>История</h2>
        <table className="table">
          <thead>
            <tr><th>Дата</th><th>Кто</th><th>Что</th><th>Сумма</th><th>Сотрудник</th></tr>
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
