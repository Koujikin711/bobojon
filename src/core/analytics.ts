import { db } from "../db";
import type { Sale } from "../types";
import { dayEnd, dayStart, money } from "./money";
import { stockValue } from "./stock";

export interface PeriodFilter {
  from: number;
  to: number;
}

export function todayPeriod(): PeriodFilter {
  return { from: dayStart(), to: dayEnd() };
}

export async function salesInPeriod(period: PeriodFilter): Promise<Sale[]> {
  return db.sales
    .where("createdAt")
    .between(period.from, period.to, true, true)
    .filter((s) => !s.voided)
    .toArray();
}

export async function salesSummary(period: PeriodFilter) {
  const sales = await salesInPeriod(period);
  const revenue = money(sales.reduce((s, x) => s + x.total, 0));
  const cost = money(sales.reduce((s, x) => s + x.costTotal, 0));
  const profit = money(sales.reduce((s, x) => s + x.profit, 0));
  const discount = money(sales.reduce((s, x) => s + x.discount, 0));
  const cash = money(sales.reduce((s, x) => s + x.cashAmount, 0));
  const card = money(sales.reduce((s, x) => s + x.cardAmount, 0));
  const debt = money(sales.reduce((s, x) => s + x.debtAmount, 0));
  const checks = sales.length;
  const itemsQty = money(sales.reduce((s, x) => s + x.items.reduce((a, i) => a + i.qty, 0), 0));
  return { revenue, cost, profit, discount, cash, card, debt, checks, itemsQty, sales };
}

export interface TopProductRow {
  productId: string;
  name: string;
  qty: number;
  revenue: number;
  cost: number;
  profit: number;
  checks: number;
}

export async function topProducts(period: PeriodFilter, limit = 30): Promise<TopProductRow[]> {
  const sales = await salesInPeriod(period);
  const map = new Map<string, TopProductRow>();
  for (const sale of sales) {
    const seen = new Set<string>();
    for (const item of sale.items) {
      const row = map.get(item.productId) ?? {
        productId: item.productId,
        name: item.name,
        qty: 0,
        revenue: 0,
        cost: 0,
        profit: 0,
        checks: 0,
      };
      row.qty = money(row.qty + item.qty);
      row.revenue = money(row.revenue + item.qty * item.price);
      row.cost = money(row.cost + item.qty * item.costPrice);
      row.profit = money(row.revenue - row.cost);
      if (!seen.has(item.productId)) {
        row.checks += 1;
        seen.add(item.productId);
      }
      map.set(item.productId, row);
    }
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue || b.qty - a.qty).slice(0, limit);
}

export async function sellerStats(period: PeriodFilter) {
  const sales = await salesInPeriod(period);
  const map = new Map<string, { userId: string; name: string; checks: number; revenue: number; profit: number }>();
  for (const s of sales) {
    const row = map.get(s.userId) ?? {
      userId: s.userId,
      name: s.userName,
      checks: 0,
      revenue: 0,
      profit: 0,
    };
    row.checks += 1;
    row.revenue = money(row.revenue + s.total);
    row.profit = money(row.profit + s.profit);
    map.set(s.userId, row);
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue);
}

export async function dashboard(period: PeriodFilter) {
  const summary = await salesSummary(period);
  const top = await topProducts(period, 10);
  const sellers = await sellerStats(period);
  const stock = await stockValue();
  const partners = await db.partners.toArray();
  const customerDebt = money(partners.filter((p) => p.type === "customer").reduce((s, p) => s + Math.max(0, p.balance), 0));
  const supplierDebt = money(partners.filter((p) => p.type === "supplier").reduce((s, p) => s + Math.max(0, p.balance), 0));
  return { summary, top, sellers, stock, customerDebt, supplierDebt };
}
