import * as XLSX from "xlsx";
import { db } from "../db";
import type { PeriodFilter } from "./analytics";
import { salesInPeriod, topProducts } from "./analytics";
import { stockValue } from "./stock";

export async function exportProductsXlsx(): Promise<Blob> {
  const products = await db.products.orderBy("name").toArray();
  const rows = products.map((p) => ({
    "Название": p.name,
    "Код": p.code ?? "",
    "Ед.": p.unit,
    "Закуп": p.costPrice,
    "Опт": p.wholesalePrice,
    "Розница": p.retailPrice,
    "Склад": p.qtyWarehouse,
    "Дукон": p.qtyShop,
    "Сумма закуп": Math.round((p.qtyWarehouse + p.qtyShop) * p.costPrice * 100) / 100,
    "Активен": p.active ? "да" : "нет",
  }));
  return sheetToBlob(rows, "Товары");
}

export async function exportSalesXlsx(period: PeriodFilter): Promise<Blob> {
  const sales = await salesInPeriod(period);
  const rows = sales.flatMap((s) =>
    s.items.map((i) => ({
      "Чек": s.number,
      "Дата": new Date(s.createdAt).toLocaleString("ru-RU"),
      "Кассир": s.userName,
      "Товар": i.name,
      "Кол-во": i.qty,
      "Цена": i.price,
      "Сумма": Math.round(i.qty * i.price * 100) / 100,
      "Себестоимость": Math.round(i.qty * i.costPrice * 100) / 100,
      "Оплата": s.paymentMethod,
      "Клиент": s.partnerName ?? "",
    })),
  );
  return sheetToBlob(rows, "Продажи");
}

export async function exportTopXlsx(period: PeriodFilter): Promise<Blob> {
  const top = await topProducts(period, 200);
  const rows = top.map((t, idx) => ({
    "№": idx + 1,
    "Товар": t.name,
    "Кол-во": t.qty,
    "Выручка": t.revenue,
    "Себестоимость": t.cost,
    "Прибыль": t.profit,
    "Чеков": t.checks,
  }));
  return sheetToBlob(rows, "Топ");
}

export async function exportStockValueXlsx(): Promise<Blob> {
  const products = await db.products.filter((p) => p.active).toArray();
  const rows = products.map((p) => ({
    "Товар": p.name,
    "Склад": p.qtyWarehouse,
    "Дукон": p.qtyShop,
    "Закуп": p.costPrice,
    "Сумма склад": Math.round(p.qtyWarehouse * p.costPrice * 100) / 100,
    "Сумма дукон": Math.round(p.qtyShop * p.costPrice * 100) / 100,
    "Итого": Math.round((p.qtyWarehouse + p.qtyShop) * p.costPrice * 100) / 100,
  }));
  const totals = await stockValue();
  rows.push({
    "Товар": "ИТОГО",
    "Склад": 0,
    "Дукон": 0,
    "Закуп": 0,
    "Сумма склад": totals.warehouseCost,
    "Сумма дукон": totals.shopCost,
    "Итого": totals.totalCost,
  });
  return sheetToBlob(rows, "Остатки");
}

export async function exportDebtsXlsx(): Promise<Blob> {
  const partners = await db.partners.orderBy("name").toArray();
  const rows = partners.map((p) => ({
    "Имя": p.name,
    "Тип": p.type === "customer" ? "Клиент" : "Поставщик",
    "Телефон": p.phone ?? "",
    "Баланс": p.balance,
    "Заметка": p.note ?? "",
  }));
  return sheetToBlob(rows, "Долги");
}

function sheetToBlob(rows: Record<string, unknown>[], name: string): Blob {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, name);
  const buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  return new Blob([buf], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
