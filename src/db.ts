import Dexie, { type Table } from "dexie";
import type {
  AppSettings,
  AuditLog,
  DebtTx,
  InventorySession,
  Partner,
  Product,
  ReceiptDoc,
  Sale,
  StockMove,
  User,
} from "./types";

export class BobojonDB extends Dexie {
  users!: Table<User, string>;
  products!: Table<Product, string>;
  partners!: Table<Partner, string>;
  sales!: Table<Sale, string>;
  stockMoves!: Table<StockMove, string>;
  receipts!: Table<ReceiptDoc, string>;
  inventories!: Table<InventorySession, string>;
  debtTx!: Table<DebtTx, string>;
  settings!: Table<AppSettings, string>;
  audit!: Table<AuditLog, string>;

  constructor() {
    super("bobojon");
    this.version(1).stores({
      users: "id, login, role, active",
      products: "id, name, code, barcode, active, updatedAt",
      partners: "id, name, type",
      sales: "id, number, createdAt, userId, voided",
      stockMoves: "id, productId, type, createdAt, docId",
      receipts: "id, number, createdAt",
      inventories: "id, status, location, createdAt",
      debtTx: "id, partnerId, kind, createdAt",
      settings: "id",
      audit: "id, createdAt, userId",
    });
  }
}

export const db = new BobojonDB();

export function uid(prefix = "id"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export async function touchRevisedAt(): Promise<number> {
  const now = Date.now();
  const settings = await db.settings.get("main");
  if (settings) {
    settings.revisedAt = now;
    await db.settings.put(settings);
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("bobojon-db-changed", { detail: { revisedAt: now } }));
  }
  return now;
}

export async function hashPassword(password: string): Promise<string> {
  const data = new TextEncoder().encode(`bobojon:${password}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function ensureSeed(): Promise<void> {
  const count = await db.users.count();
  if (count === 0) {
    const seedTime = 1700000000000;
    const users: User[] = [
      {
        id: "user_director",
        login: "director",
        name: "Директор",
        role: "director",
        passwordHash: await hashPassword("1234"),
        active: true,
        createdAt: seedTime,
      },
      {
        id: "user_seller",
        login: "seller",
        name: "Продавец",
        role: "seller",
        passwordHash: await hashPassword("1111"),
        active: true,
        createdAt: seedTime,
      },
      {
        id: "user_accountant",
        login: "accountant",
        name: "Бухгалтер",
        role: "accountant",
        passwordHash: await hashPassword("2222"),
        active: true,
        createdAt: seedTime,
      },
      {
        id: "user_warehouse",
        login: "warehouse",
        name: "Завсклад",
        role: "warehouse",
        passwordHash: await hashPassword("3333"),
        active: true,
        createdAt: seedTime,
      },
    ];

    await db.transaction("rw", db.users, db.settings, async () => {
      await db.users.bulkPut(users);
      await db.settings.put(defaultSettings());
    });
  } else {
    const settings = await db.settings.get("main");
    if (!settings) {
      await db.settings.put(defaultSettings());
    }
  }

  // Очищаем возможные битые записи с \uFFFD из старого кэша браузера
  const allProds = await db.products.toArray();
  const badIds = allProds.filter((p) => !p.name || p.name.includes("\uFFFD")).map((p) => p.id);
  if (badIds.length > 0) {
    await db.products.bulkDelete(badIds);
  }

  // Загружаем базовый прайс из Excel только если в базе ещё нет товаров
  const productCount = await db.products.count();
  if (productCount === 0) {
    await ensureClientCatalog(1700000000000);
  }
}

/** Первый запуск: прайс из public/client-price.xlsx. Повторно не перезаписывает — иначе ручной импорт сбрасывается при обновлении страницы. */
export async function ensureClientCatalog(timestampOverride?: number): Promise<{
  imported: boolean;
  created: number;
  updated: number;
  deactivated: number;
}> {
  try {
    if ((await db.products.count()) > 0) {
      return { imported: false, created: 0, updated: 0, deactivated: 0 };
    }
    const base = import.meta.env.BASE_URL || "./";
    const url = `${base}client-price.xlsx`;
    const res = await fetch(`${url}?t=${Date.now()}`);
    if (!res.ok) {
      console.warn("client-price.xlsx not found", res.status);
      return { imported: false, created: 0, updated: 0, deactivated: 0 };
    }
    const buf = await res.arrayBuffer();
    const { importProductsFromExcel } = await import("./core/importExcel");
    const result = await importProductsFromExcel(buf, {
      replaceFromFile: true,
      deactivateMissing: false,
      timestampOverride,
    });
    return {
      imported: true,
      created: result.created,
      updated: result.updated,
      deactivated: result.deactivated,
    };
  } catch (e) {
    console.warn("ensureClientCatalog failed", e);
    return { imported: false, created: 0, updated: 0, deactivated: 0 };
  }
}

function defaultSettings(): AppSettings {
  return {
    id: "main",
    shopName: "Бобочон",
    currency: "TJS",
    cashRegisterId: "KASSA-1",
    syncUrl: "",
    syncEnabled: true,
    receiptFooter: "Раҳмат! Спасибо за покупку!",
    lastSaleNumber: 0,
    lastReceiptNumber: 0,
    revisedAt: 1700000000000,
  };
}
