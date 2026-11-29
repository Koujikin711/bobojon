import { db, touchRevisedAt, uid } from "../db";
import type { DebtTx, Location, ReceiptDoc, User } from "../types";
import { money } from "./money";
import { applyStockDelta, logMove } from "./stock";
import { addDebtTx } from "./debts";
import { syncNow } from "./sync";

/** Отмена прихода, сделанного по ошибке: остатки и долг поставщика откатываются, сам документ остаётся в истории с пометкой «Отменён». */
export async function voidReceipt(receiptId: string, user: User): Promise<void> {
  await db.transaction(
    "rw",
    [db.receipts, db.products, db.stockMoves, db.partners, db.debtTx, db.audit],
    async () => {
      const doc = await db.receipts.get(receiptId);
      if (!doc || doc.voided) throw new Error("Приход уже отменён или не найден");
      const now = Date.now();

      for (const item of doc.items) {
        const p = await db.products.get(item.productId);
        if (!p) continue;
        const next = { ...p };
        if (item.location === "warehouse") next.qtyWarehouse = money(Math.max(0, next.qtyWarehouse - item.qty));
        else next.qtyShop = money(Math.max(0, next.qtyShop - item.qty));
        next.updatedAt = now;
        await db.products.put(next);
        await logMove({
          type: "receipt_void",
          productId: item.productId,
          productName: item.name,
          from: item.location,
          to: null,
          qty: item.qty,
          costPrice: item.costPrice,
          docId: doc.id,
          userId: user.id,
          userName: user.name,
          note: `Отмена прихода №${doc.number}`,
          createdAt: now,
        });
      }

      if (doc.supplierId && doc.debtAmount > 0) {
        const partner = await db.partners.get(doc.supplierId);
        if (partner) {
          const before = money(partner.balance);
          const after = money(Math.max(0, before - doc.debtAmount));
          partner.balance = after;
          partner.updatedAt = now;
          await db.partners.put(partner);
          const tx: DebtTx = {
            id: uid("debt"),
            partnerId: partner.id,
            partnerName: doc.supplierName || partner.name,
            kind: "adjust",
            amount: money(after - before),
            relatedDocId: doc.id,
            note: `Отмена прихода №${doc.number}`,
            userId: user.id,
            userName: user.name,
            createdAt: now,
          };
          await db.debtTx.add(tx);
        }
      }

      await db.receipts.put({
        ...doc,
        voided: true,
        voidedAt: now,
        voidedBy: user.name,
        updatedAt: now,
      });

      await db.audit.add({
        id: uid("audit"),
        action: "receipt_void",
        detail: `Приход №${doc.number} на ${doc.totalCost}`,
        userId: user.id,
        userName: user.name,
        createdAt: now,
      });
    },
  );
  await touchRevisedAt();
  void syncNow(true);
}

export async function createReceipt(input: {
  items: Array<{
    productId: string;
    name: string;
    qty: number;
    costPrice: number;
    location: Location;
    updateProductCost?: boolean;
  }>;
  supplierId?: string;
  supplierName?: string;
  paidAmount: number;
  note?: string;
  user: User;
}): Promise<ReceiptDoc> {
  if (!input.items.length) throw new Error("Нет позиций");
  for (const i of input.items) {
    if (i.qty <= 0) throw new Error("Количество должно быть > 0");
  }
  const totalCost = money(input.items.reduce((s, i) => s + i.qty * i.costPrice, 0));
  const paidAmount = money(Math.max(0, input.paidAmount || 0));
  if (paidAmount > totalCost + 0.01) throw new Error("Оплата больше суммы прихода");
  const debtAmount = money(totalCost - paidAmount);
  if (debtAmount > 0 && !input.supplierId) {
    throw new Error("Для долга по приходу выберите поставщика");
  }

  return db.transaction("rw", [db.products, db.receipts, db.stockMoves, db.settings, db.partners, db.debtTx], async () => {
      for (const item of input.items) {
        await applyStockDelta(item.productId, item.location, item.qty);
        if (item.updateProductCost) {
          const p = await db.products.get(item.productId);
          if (p) {
            p.costPrice = item.costPrice;
            p.updatedAt = Date.now();
            await db.products.put(p);
          }
        }
        await logMove({
          type: "receipt",
          productId: item.productId,
          productName: item.name,
          from: null,
          to: item.location,
          qty: item.qty,
          costPrice: item.costPrice,
          userId: input.user.id,
          userName: input.user.name,
          note: input.note,
        });
      }

      const settings = await db.settings.get("main");
      if (!settings) throw new Error("Нет настроек");
      const number = settings.lastReceiptNumber + 1;
      settings.lastReceiptNumber = number;
      settings.revisedAt = Date.now();
      await db.settings.put(settings);

      const doc: ReceiptDoc = {
        id: uid("receipt"),
        number,
        supplierId: input.supplierId,
        supplierName: input.supplierName,
        items: input.items.map((i) => ({
          productId: i.productId,
          name: i.name,
          qty: i.qty,
          costPrice: i.costPrice,
          location: i.location,
        })),
        totalCost,
        paidAmount,
        debtAmount,
        userId: input.user.id,
        userName: input.user.name,
        note: input.note,
        createdAt: Date.now(),
      };
      await db.receipts.add(doc);

      if (debtAmount > 0 && input.supplierId) {
        await addDebtTx({
          partnerId: input.supplierId,
          partnerName: input.supplierName || "",
          kind: "receipt_debt",
          amount: debtAmount,
          relatedDocId: doc.id,
          user: input.user,
          note: `Приход №${number}`,
        });
      }

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("bobojon-db-changed", { detail: { revisedAt: Date.now() } }));
      }
      return doc;
  });
}
