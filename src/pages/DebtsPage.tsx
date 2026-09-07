import { useEffect, useMemo, useState } from "react";
import { liveQuery } from "dexie";
import { db } from "../db";
import type { DebtTx, Partner } from "../types";
import { useAuth } from "../context/AuthContext";
import { addDebtTx, deletePartner, isSettled, payRemaining, recordOpenDebt } from "../core/debts";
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
  const [type, setType] = useState<Partner["type"]>("customer");
  const [debtSum, setDebtSum] = useState("");
  const [partnerId, setPartnerId] = useState("");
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
  const selected = partners.find((p) => p.id === partnerId);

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
    if (!p) {
      setPaySum("");
      return;
    }
    setPaySum(String(Math.abs(money(p.balance))));
  }

  async function writeDebt() {
    if (!user) return;
    try {
      const p = await recordOpenDebt({ name, type, amount: Number(debtSum), user });
      setName("");
      setDebtSum("");
      setMsg(`Долг ${formatMoney(p.balance)} записан на «${p.name}»`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function pay() {
    if (!user || !selected) return;
    try {
      await addDebtTx({
        partnerId: selected.id,
        partnerName: selected.name,
        kind: selected.type === "customer" ? "payment_in" : "payment_out",
        amount: Number(paySum),
        user,
        note: selected.type === "customer" ? "Оплата от клиента" : "Оплата поставщику",
      });
      setPaySum("");
      setMsg(`Оплата принята. Остаток: смотрите в таблице`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function payAll() {
    if (!user || !selected) return;
    try {
      await payRemaining(selected, user);
      setPaySum("");
      setMsg(`Долг «${selected.name}» закрыт`);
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
          <div className="muted">Сначала запишите сумму долга, потом принимайте оплату — она сама минусует остаток.</div>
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
          <h2>1. Сюда пишите сумму долга</h2>
          <p className="muted" style={{ marginTop: -8 }}>
            Сначала сумма, потом имя. Если имя уже есть — долг прибавится.
          </p>
          <label className="field">
            <span>Сумма долга, сом. — вот это поле</span>
            <input
              className="input amount-lg"
              type="number"
              min={0.01}
              step={0.01}
              placeholder="Например 150"
              value={debtSum}
              onChange={(e) => setDebtSum(e.target.value)}
              autoFocus
            />
          </label>
          <label className="field">
            <span>Имя</span>
            <input className="input" placeholder="Например: Аслан" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Кто должен</span>
            <select className="select" value={type} onChange={(e) => setType(e.target.value as Partner["type"])}>
              <option value="customer">Клиент должен нам</option>
              <option value="supplier">Мы должны поставщику</option>
            </select>
          </label>
          <button className="btn" type="button" disabled={!name.trim() || !Number(debtSum)} onClick={writeDebt}>
            Записать долг
          </button>
        </div>

        <div className="card stack">
          <h2>2. Принять оплату</h2>
          <p className="muted" style={{ marginTop: -8 }}>
            Выберите должника — сумма подставится сама. Можно оплатить часть или всё сразу.
          </p>
          <label className="field">
            <span>Кто платит</span>
            <select className="select" value={partnerId} onChange={(e) => pickPartner(e.target.value)}>
              <option value="">Выберите из списка…</option>
              {partners.filter((p) => !isSettled(p)).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · должен {formatMoney(p.balance)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Сумма оплаты, сом.</span>
            <input
              className="input"
              type="number"
              min={0.01}
              step={0.01}
              placeholder="0.00"
              value={paySum}
              onChange={(e) => setPaySum(e.target.value)}
            />
          </label>
          <div className="row">
            <button className="btn" type="button" disabled={!selected || !Number(paySum)} onClick={pay}>
              Принять оплату
            </button>
            <button className="btn secondary" type="button" disabled={!selected} onClick={payAll}>
              Оплатить всё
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
                <tr><td colSpan={2} className="muted">Пока пусто — укажите имя и сумму в блоке «1. Записать долг»</td></tr>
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

      <div className="card">
        <h2>Оплаты и остаток</h2>
        <NeonBarChart
          data={chartData}
          xKey="name"
          bars={[
            { key: "Остаток", color: NEON.magenta, name: "Остаток долга" },
            { key: "Оплачено", color: NEON.lime, name: "Оплачено" },
          ]}
        />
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
