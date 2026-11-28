import { db, touchRevisedAt, uid } from "../db";
import type { InventorySession, Location, User } from "../types";
import { money } from "./money";
import { applyStockDelta, logMove, stockOf } from "./stock";

export async function openInventory(location: Location, user: User): Promise<InventorySession> {
  const open = await db.inventories.filter((i) => i.status === "open" && i.location === location).first();
  if (open) return open;

  const products = await db.products.filter((p) => p.active).toArray();
  const session: InventorySession = {
    id: uid("inv"),
    location,
    status: "open",
    lines: products
      .map((p) => ({
        productId: p.id,
        name: p.name,
        expected: stockOf(p, location),
        counted: null as number | null,
        diff: 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "ru")),
    userId: user.id,
    userName: user.name,
    createdAt: Date.now(),
  };
  await db.inventories.add(session);
  return session;
}

export async function setInventoryCount(
  sessionId: string,
  productId: string,
  counted: number,
): Promise<InventorySession> {
  const session = await db.inventories.get(sessionId);
  if (!session) throw new Error("Инвентаризация не найдена");
  if (session.status !== "open") throw new Error("Инвентаризация закрыта");
  const line = session.lines.find((l) => l.productId === productId);
  if (!line) throw new Error("Позиция не найдена");
  line.counted = money(counted);
  line.diff = money(line.counted - line.expected);
  await db.inventories.put(session);
  return session;
}

export async function closeInventory(sessionId: string, user: User, apply = true): Promise<InventorySession> {
  const session = await db.inventories.get(sessionId);
  if (!session) throw new Error("Инвентаризация не найдена");
  if (session.status !== "open") throw new Error("Уже закрыта");

  await db.transaction("rw", db.inventories, db.products, db.stockMoves, async () => {
    if (apply) {
      for (const line of session.lines) {
        if (line.counted == null) continue;
        const diff = money(line.counted - line.expected);
        if (Math.abs(diff) < 1e-9) continue;
        await applyStockDelta(line.productId, session.location, diff);
        await logMove({
          type: "inventory",
          productId: line.productId,
          productName: line.name,
          from: diff < 0 ? session.location : null,
          to: diff > 0 ? session.location : null,
          qty: Math.abs(diff),
          docId: session.id,
          userId: user.id,
          userName: user.name,
          note: `Инвентаризация: ожид. ${line.expected}, факт ${line.counted}`,
        });
        line.diff = diff;
      }
    }
    session.status = "closed";
    session.closedAt = Date.now();
    await db.inventories.put(session);
  });
  await touchRevisedAt();

  return session;
}
