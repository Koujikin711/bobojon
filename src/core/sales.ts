import { db, uid } from "../db";
import type { Location, PaymentMethod, PriceMode, Sale, SaleItem, User } from "../types";
import { money } from "./money";
import { applyStockDelta, logMove, stockOf } from "./stock";
import { addDebtTx } from "./debts";

export interface CartLine {
  productId: string;
  name: string;
  qty: number;
  unit: string;
  price: number;
  costPrice: number;
  location: Location;
}

export function priceForMode(
  p: { retailPrice: number; wholesalePrice: number; costPrice: number },
  mode: PriceMode,
): number {
  if (mode === "wholesale") return p.wholesalePrice;
  if (mode === "cost") return p.costPrice;
  return p.retailPrice;
}

export async function createSale(input: {
  items: CartLine[];
  discount: number;
  paymentMethod: PaymentMethod;
  cashAmount?: number;
  cardAmount?: number;
  debtAmount?: number;
  partnerId?: string;
  partnerName?: string;
  note?: string;
  user: User;
}): Promise<Sale> {
  if (!input.items.length) throw new Error("Корзина пуста");
  const discount = money(Math.max(0, input.discount || 0));
  const subtotal = money(input.items.reduce((s, i) => s + i.qty * i.price, 0));
  if (discount > subtotal) throw new Error("Скидка больше суммы");
  const total = money(subtotal - discount);
  const costTotal = money(input.items.reduce((s, i) => s + i.qty * i.costPrice, 0));
  const profit = money(total - costTotal);

  let cashAmount = money(input.cashAmount ?? 0);
  let cardAmount = money(input.cardAmount ?? 0);
  let debtAmount = money(input.debtAmount ?? 0);

  if (input.paymentMethod === "cash") {
    cashAmount = total;
    cardAmount = 0;
    debtAmount = 0;
  } else if (input.paymentMethod === "card") {
    cardAmount = total;
    cashAmount = 0;
    debtAmount = 0;
  } else if (input.paymentMethod === "debt") {
    debtAmount = total;
    cashAmount = 0;
    cardAmount = 0;
  } else {
    const paid = money(cashAmount + cardAmount + debtAmount);
    if (Math.abs(paid - total) > 0.01) {
      throw new Error("Сумма оплаты не равна итогу");
    }
  }

  if (debtAmount > 0 && !input.partnerId) {
    throw new Error("Для продажи в долг выберите клиента");
  }

  return db.transaction("rw", [db.products, db.sales, db.stockMoves, db.settings, db.partners, db.debtTx], async () => {
      for (const line of input.items) {
        const p = await db.products.get(line.productId);
        if (!p || !p.active) throw new Error(`Товар недоступен: ${line.name}`);
        if (stockOf(p, line.location) + 1e-9 < line.qty) {
          throw new Error(`Недостаточно на ${line.location === "shop" ? "дуконе" : "складе"}: ${p.name}`);
        }
      }

      const settings = await db.settings.get("main");
      if (!settings) throw new Error("Нет настроек");
      const number = settings.lastSaleNumber + 1;
      settings.lastSaleNumber = number;
      settings.revisedAt = Date.now();
      await db.settings.put(settings);

      const saleId = uid("sale");
      for (const line of input.items) {
        await applyStockDelta(line.productId, line.location, -line.qty);
        await logMove({
          type: "sale",
          productId: line.productId,
          productName: line.name,
          from: line.location,
          to: null,
          qty: line.qty,
          costPrice: line.costPrice,
          docId: saleId,
          userId: input.user.id,
          userName: input.user.name,
        });
      }

      const saleItems: SaleItem[] = input.items.map((i) => ({
        productId: i.productId,
        name: i.name,
        qty: i.qty,
        unit: i.unit,
        price: i.price,
        costPrice: i.costPrice,
        location: i.location,
      }));

      const sale: Sale = {
        id: saleId,
        number,
        items: saleItems,
        subtotal,
        discount,
        total,
        costTotal,
        profit,
        paymentMethod: input.paymentMethod,
        cashAmount,
        cardAmount,
        debtAmount,
        partnerId: input.partnerId,
        partnerName: input.partnerName,
        userId: input.user.id,
        userName: input.user.name,
        note: input.note,
        createdAt: Date.now(),
      };
      await db.sales.add(sale);

      if (debtAmount > 0 && input.partnerId) {
        await addDebtTx({
          partnerId: input.partnerId,
          partnerName: input.partnerName || "",
          kind: "sale_debt",
          amount: debtAmount,
          relatedDocId: sale.id,
          user: input.user,
          note: `Продажа №${number}`,
        });
      }

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("bobojon-db-changed", { detail: { revisedAt: Date.now() } }));
      }
      return sale;
  });
}

export async function voidSale(saleId: string, user: User): Promise<void> {
  await db.transaction("rw", [db.sales, db.products, db.stockMoves, db.partners, db.debtTx], async () => {
    const sale = await db.sales.get(saleId);
    if (!sale) throw new Error("Чек не найден");
    if (sale.voided) throw new Error("Чек уже отменён");

    for (const item of sale.items) {
      await applyStockDelta(item.productId, item.location, item.qty);
      await logMove({
        type: "sale_void",
        productId: item.productId,
        productName: item.name,
        from: null,
        to: item.location,
        qty: item.qty,
        costPrice: item.costPrice,
        docId: sale.id,
        userId: user.id,
        userName: user.name,
        note: `Отмена чека №${sale.number}`,
      });
    }

    if (sale.debtAmount > 0 && sale.partnerId) {
      await addDebtTx({
        partnerId: sale.partnerId,
        partnerName: sale.partnerName || "",
        kind: "payment_in",
        amount: sale.debtAmount,
        relatedDocId: sale.id,
        user,
        note: `Отмена долга по чеку №${sale.number}`,
      });
    }

    sale.voided = true;
    await db.sales.put(sale);
  });
}

export function buildReceiptHtml(sale: Sale, shopName: string, footer: string): string {
  const rows = sale.items
    .map(
      (i) =>
        `<tr><td>${escapeHtml(i.name)}</td><td>${i.qty}</td><td>${money(i.price).toFixed(2)}</td><td>${money(i.qty * i.price).toFixed(2)}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"/><title>Чек №${sale.number}</title>
<style>
body{font-family:monospace;font-size:13px;width:280px;margin:0 auto;padding:12px}
h1{font-size:16px;text-align:center;margin:0 0 8px}
table{width:100%;border-collapse:collapse} td{padding:2px 0;vertical-align:top}
.right{text-align:right}.muted{color:#555;font-size:11px}
hr{border:none;border-top:1px dashed #000;margin:8px 0}
</style></head><body>
<h1>${escapeHtml(shopName)}</h1>
<div class="muted">Чек №${sale.number}</div>
<div class="muted">${new Date(sale.createdAt).toLocaleString("ru-RU")}</div>
<div class="muted">Кассир: ${escapeHtml(sale.userName)}</div>
<hr/>
<table>${rows}</table>
<hr/>
<div>Сумма: <span class="right">${sale.subtotal.toFixed(2)}</span></div>
${sale.discount ? `<div>Скидка: ${sale.discount.toFixed(2)}</div>` : ""}
<div><b>Итого: ${sale.total.toFixed(2)} сом.</b></div>
<div class="muted">Оплата: ${sale.paymentMethod}</div>
<hr/><div style="text-align:center">${escapeHtml(footer)}</div>
<script>window.onload=()=>setTimeout(()=>window.print(),200)</script>
</body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
