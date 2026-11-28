import { db, uid } from "../db";
import type { Location, ReceiptDoc, User } from "../types";
import { money } from "./money";
import { applyStockDelta, logMove } from "./stock";
import { addDebtTx } from "./debts";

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
