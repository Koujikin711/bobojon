import * as XLSX from "xlsx";
import { db, uid } from "../db";
import type { Product } from "../types";
import { parseNum } from "./money";

export interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  deactivated: number;
  errors: string[];
}

export interface ImportOptions {
  /** Остатки и цены из Excel перезаписывают текущие */
  replaceFromFile?: boolean;
  /** Товары, которых нет в Excel, отключить */
  deactivateMissing?: boolean;
  /** Фиксированная метка времени для начального сидирования */
  timestampOverride?: number;
}

function cell(row: unknown[], idx: number): unknown {
  return row[idx];
}

function str(v: unknown): string {
  if (v == null) return "";
  return String(v).trim();
}

/** Import client Excel: Номгуи Бор, Шумораи Бор, unit, КОД, НАРХИ АСЛИ, оптом, дона, ..., склад, дукон */
export async function importProductsFromExcel(
  file: ArrayBuffer,
  opts: ImportOptions = { replaceFromFile: true, deactivateMissing: true },
): Promise<ImportResult> {
  const replace = opts.replaceFromFile !== false;
  const deactivateMissing = opts.deactivateMissing === true;

  const wb = XLSX.read(file, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null }) as unknown[][];
  if (!rows.length) return { created: 0, updated: 0, skipped: 0, deactivated: 0, errors: ["Пустой файл"] };

  const result: ImportResult = { created: 0, updated: 0, skipped: 0, deactivated: 0, errors: [] };
  const existing = await db.products.toArray();
  const byName = new Map(existing.map((p) => [p.name.trim().toLowerCase(), p]));
  const seen = new Set<string>();

  const now = opts.timestampOverride ?? Date.now();
  const toSave: Product[] = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const name = str(cell(row, 0));
    if (!name) {
      result.skipped += 1;
      continue;
    }

    const unit = str(cell(row, 2)) || "штук";
    const code = str(cell(row, 3)) || undefined;
    const costRaw = parseNum(cell(row, 4));
    const wholesaleRaw = parseNum(cell(row, 5));
    const retailRaw = parseNum(cell(row, 6));
    const saleUnit = str(cell(row, 7)) || undefined;
    const compare = parseNum(cell(row, 8)) ?? undefined;
    const qtyWhRaw = parseNum(cell(row, 9));
    const qtyShopRaw = parseNum(cell(row, 10));
    const cargo = parseNum(cell(row, 1));

    let warehouse = qtyWhRaw ?? 0;
    let shop = qtyShopRaw ?? 0;
    if (qtyWhRaw == null && qtyShopRaw == null && cargo != null) {
      shop = cargo;
      warehouse = 0;
    }

    const key = name.toLowerCase();
    seen.add(key);
    const prev = byName.get(key);

    if (prev) {
      const next: Product = {
        ...prev,
        unit: unit || prev.unit,
        code: code || prev.code,
        costPrice: replace ? (costRaw ?? prev.costPrice) : costRaw || prev.costPrice,
        wholesalePrice: replace
          ? (wholesaleRaw ?? costRaw ?? prev.wholesalePrice)
          : wholesaleRaw || prev.wholesalePrice,
        retailPrice: replace
          ? (retailRaw ?? wholesaleRaw ?? costRaw ?? prev.retailPrice)
          : retailRaw || prev.retailPrice,
        comparePrice: compare ?? prev.comparePrice,
        saleUnit: saleUnit || prev.saleUnit,
        qtyWarehouse: replace ? warehouse : warehouse || prev.qtyWarehouse,
        qtyShop: replace ? shop : shop || prev.qtyShop,
        updatedAt: now,
        active: true,
      };
      toSave.push(next);
      byName.set(key, next);
      result.updated += 1;
    } else {
      const p: Product = {
        id: opts.timestampOverride ? `prod_seed_${i}` : uid("prod"),
        name,
        code,
        unit,
        saleUnit,
        costPrice: costRaw ?? 0,
        wholesalePrice: wholesaleRaw ?? costRaw ?? 0,
        retailPrice: retailRaw ?? wholesaleRaw ?? costRaw ?? 0,
        comparePrice: compare,
        qtyWarehouse: warehouse,
        qtyShop: shop,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      toSave.push(p);
      byName.set(key, p);
      result.created += 1;
    }
  }

  if (deactivateMissing) {
    for (const p of existing) {
      const key = p.name.trim().toLowerCase();
      if (!seen.has(key) && p.active) {
        toSave.push({ ...p, active: false, updatedAt: now });
        result.deactivated += 1;
      }
    }
  }

  if (toSave.length) {
    await db.products.bulkPut(toSave);
  }

  if (!opts.timestampOverride) {
    const settings = await db.settings.get("main");
    if (settings) {
      settings.revisedAt = Date.now();
      await db.settings.put(settings);
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("bobojon-db-changed", { detail: { revisedAt: Date.now() } }));
    }
  }

  return result;
}
