import { db, touchRevisedAt, uid } from "../db";
import type { Location, Product, StockMove, User } from "../types";
import { money } from "./money";

export function stockOf(p: Product, loc: Location): number {
  return loc === "warehouse" ? p.qtyWarehouse : p.qtyShop;
}

export async function applyStockDelta(
  productId: string,
  loc: Location,
  delta: number,
): Promise<Product> {
  const p = await db.products.get(productId);
  if (!p) throw new Error("Товар не найден");
  const next = { ...p };
  if (loc === "warehouse") next.qtyWarehouse = money(next.qtyWarehouse + delta);
  else next.qtyShop = money(next.qtyShop + delta);
  if (next.qtyWarehouse < -0.0001 || next.qtyShop < -0.0001) {
    throw new Error(`Недостаточно остатка: ${p.name}`);
  }
  next.updatedAt = Date.now();
  await db.products.put(next);
  return next;
}

export async function logMove(
  partial: Omit<StockMove, "id" | "createdAt"> & { createdAt?: number },
): Promise<StockMove> {
  const move: StockMove = {
    ...partial,
    id: uid("move"),
    createdAt: partial.createdAt ?? Date.now(),
  };
  await db.stockMoves.add(move);
  return move;
}

export async function transferStock(input: {
  productId: string;
  qty: number;
  from: Location;
  to: Location;
  user: User;
  note?: string;
}): Promise<void> {
  if (input.from === input.to) throw new Error("Откуда и куда совпадают");
  if (input.qty <= 0) throw new Error("Количество должно быть больше 0");

  await db.transaction("rw", db.products, db.stockMoves, async () => {
    await applyStockDelta(input.productId, input.from, -input.qty);
    await applyStockDelta(input.productId, input.to, input.qty);
    const p = await db.products.get(input.productId);
    await logMove({
      type: "transfer",
      productId: input.productId,
      productName: p?.name ?? "",
      from: input.from,
      to: input.to,
      qty: input.qty,
      userId: input.user.id,
      userName: input.user.name,
      note: input.note,
    });
  });
  await touchRevisedAt();
}

export async function writeOff(input: {
  productId: string;
  qty: number;
  location: Location;
  user: User;
  note?: string;
}): Promise<void> {
  if (input.qty <= 0) throw new Error("Количество должно быть больше 0");
  await db.transaction("rw", db.products, db.stockMoves, async () => {
    await applyStockDelta(input.productId, input.location, -input.qty);
    const p = await db.products.get(input.productId);
    await logMove({
      type: "writeoff",
      productId: input.productId,
      productName: p?.name ?? "",
      from: input.location,
      to: null,
      qty: input.qty,
      userId: input.user.id,
      userName: input.user.name,
      note: input.note,
    });
  });
  await touchRevisedAt();
}

export async function stockValue(): Promise<{
  warehouseCost: number;
  shopCost: number;
  totalCost: number;
  warehouseWholesale: number;
  shopWholesale: number;
  totalWholesale: number;
}> {
  const products = await db.products.filter((p) => p.active).toArray();
  let warehouseCost = 0;
  let shopCost = 0;
  let warehouseWholesale = 0;
  let shopWholesale = 0;
  for (const p of products) {
    warehouseCost += p.qtyWarehouse * p.costPrice;
    shopCost += p.qtyShop * p.costPrice;
    warehouseWholesale += p.qtyWarehouse * p.wholesalePrice;
    shopWholesale += p.qtyShop * p.wholesalePrice;
  }
  return {
    warehouseCost: money(warehouseCost),
    shopCost: money(shopCost),
    totalCost: money(warehouseCost + shopCost),
    warehouseWholesale: money(warehouseWholesale),
    shopWholesale: money(shopWholesale),
    totalWholesale: money(warehouseWholesale + shopWholesale),
  };
}
