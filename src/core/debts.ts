import { db, touchRevisedAt, uid } from "../db";
import type { DebtTx, Partner, User } from "../types";
import { money } from "./money";

export async function upsertPartner(input: {
  id?: string;
  name: string;
  type: Partner["type"];
  phone?: string;
  note?: string;
}): Promise<Partner> {
  const name = input.name.trim();
  if (!name) throw new Error("Укажите имя");
  if (input.id) {
    const existing = await db.partners.get(input.id);
    if (!existing) throw new Error("Контрагент не найден");
    const next = { ...existing, name, phone: input.phone, note: input.note, type: input.type };
    await db.partners.put(next);
    await touchRevisedAt();
    return next;
  }
  const p: Partner = {
    id: uid("partner"),
    name,
    type: input.type,
    phone: input.phone,
    note: input.note,
    balance: 0,
    createdAt: Date.now(),
  };
  await db.partners.add(p);
  await touchRevisedAt();
  return p;
}

/** Positive amount increases partner.balance (customer owes us / we owe supplier depending on type semantics:
 * customer: + = client owes shop
 * supplier: + = shop owes supplier
 */
export async function addDebtTx(input: {
  partnerId: string;
  partnerName: string;
  kind: DebtTx["kind"];
  amount: number;
  relatedDocId?: string;
  note?: string;
  user: User;
}): Promise<DebtTx> {
  const amount = money(input.amount);
  if (amount === 0) throw new Error("Сумма 0");

  const res = await db.transaction("rw", db.partners, db.debtTx, async () => {
    const partner = await db.partners.get(input.partnerId);
    if (!partner) throw new Error("Контрагент не найден");

    let delta = amount;
    if (input.kind === "payment_in" || input.kind === "payment_out") {
      const rest = money(partner.balance);
      if (rest <= 0) throw new Error("Долг уже закрыт");
      // оплата не уводит баланс в минус — остаток сам становится 0
      delta = -Math.min(Math.abs(amount), rest);
    } else if (input.kind === "sale_debt" || input.kind === "receipt_debt" || input.kind === "adjust") {
      delta = amount;
    }

    partner.balance = money(partner.balance + delta);
    await db.partners.put(partner);

    const tx: DebtTx = {
      id: uid("debt"),
      partnerId: input.partnerId,
      partnerName: input.partnerName || partner.name,
      kind: input.kind,
      amount: delta,
      relatedDocId: input.relatedDocId,
      note: input.note,
      userId: input.user.id,
      userName: input.user.name,
      createdAt: Date.now(),
    };
    await db.debtTx.add(tx);
    return tx;
  });
  await touchRevisedAt();
  return res;
}

/** Записать долг: найти или создать человека и сразу поставить сумму. */
export async function recordOpenDebt(input: {
  name: string;
  type: Partner["type"];
  amount: number;
  user: User;
}): Promise<Partner> {
  const amount = money(input.amount);
  if (amount <= 0) throw new Error("Укажите сумму долга");
  const name = input.name.trim();
  if (!name) throw new Error("Укажите имя");

  const all = await listPartners(input.type);
  let partner = all.find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
  if (!partner) {
    partner = await upsertPartner({ name, type: input.type });
  }

  await addDebtTx({
    partnerId: partner.id,
    partnerName: partner.name,
    kind: input.type === "customer" ? "sale_debt" : "receipt_debt",
    amount,
    user: input.user,
    note: "Записан вручную",
  });
  const next = await db.partners.get(partner.id);
  if (!next) throw new Error("Контрагент не найден");
  return next;
}

/** Оплата по ФИО: найти клиента и списать сумму с его долга. */
export async function recordPaymentByName(input: {
  name: string;
  amount: number;
  user: User;
}): Promise<Partner> {
  const name = input.name.trim();
  if (!name) throw new Error("Укажите ФИО");
  const amount = money(input.amount);
  if (amount <= 0) throw new Error("Укажите сумму оплаты");

  const all = await listPartners();
  const partner = all.find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
  if (!partner) throw new Error("Клиент не найден — сначала запишите долг");

  await addDebtTx({
    partnerId: partner.id,
    partnerName: partner.name,
    kind: partner.type === "customer" ? "payment_in" : "payment_out",
    amount,
    user: input.user,
    note: partner.type === "customer" ? "Оплата от клиента" : "Оплата поставщику",
  });
  const next = await db.partners.get(partner.id);
  if (!next) throw new Error("Клиент не найден");
  return next;
}

export async function listPartners(type?: Partner["type"]): Promise<Partner[]> {
  const all = await db.partners.orderBy("name").toArray();
  return type ? all.filter((p) => p.type === type) : all;
}

export function isSettled(p: Partner): boolean {
  return money(Math.abs(p.balance)) === 0;
}

/** Оплатить весь оставшийся долг — баланс станет 0. */
export async function payRemaining(partner: Partner, user: User): Promise<DebtTx> {
  const rest = money(partner.balance);
  if (rest <= 0) throw new Error("Долг уже закрыт");
  return addDebtTx({
    partnerId: partner.id,
    partnerName: partner.name,
    kind: partner.type === "customer" ? "payment_in" : "payment_out",
    amount: rest,
    user,
    note: partner.type === "customer" ? "Полная оплата долга" : "Полная оплата поставщику",
  });
}

/** Удалить можно только контрагента с нулевым долгом. История движений сохраняется. */
export async function deletePartner(id: string): Promise<void> {
  const partner = await db.partners.get(id);
  if (!partner) throw new Error("Контрагент не найден");
  if (!isSettled(partner)) throw new Error("Сначала закройте долг оплатой");
  await db.partners.delete(id);
  await touchRevisedAt();
}
