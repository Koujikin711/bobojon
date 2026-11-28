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
    if (input.kind === "payment_in") {
      // client pays us → reduce customer debt
      delta = -Math.abs(amount);
    } else if (input.kind === "payment_out") {
      // we pay supplier → reduce supplier debt
      delta = -Math.abs(amount);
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

export async function listPartners(type?: Partner["type"]): Promise<Partner[]> {
  const all = await db.partners.orderBy("name").toArray();
  return type ? all.filter((p) => p.type === type) : all;
}
