import { db } from "../db";

export interface SnapshotPayload {
  users: unknown[];
  products: unknown[];
  partners: unknown[];
  sales: unknown[];
  stockMoves: unknown[];
  receipts: unknown[];
  inventories: unknown[];
  debtTx: unknown[];
  settings: unknown[];
  audit: unknown[];
}

export async function buildSnapshot(): Promise<{ revisedAt: number; payload: SnapshotPayload }> {
  const settings = await db.settings.get("main");
  const revisedAt = settings?.revisedAt ?? Date.now();
  const payload: SnapshotPayload = {
    users: await db.users.toArray(),
    products: await db.products.toArray(),
    partners: await db.partners.toArray(),
    sales: await db.sales.toArray(),
    stockMoves: await db.stockMoves.toArray(),
    receipts: await db.receipts.toArray(),
    inventories: await db.inventories.toArray(),
    debtTx: await db.debtTx.toArray(),
    settings: await db.settings.toArray(),
    audit: await db.audit.toArray(),
  };
  return { revisedAt, payload };
}

export async function applySnapshot(payload: SnapshotPayload, revisedAt: number): Promise<void> {
  await db.transaction(
    "rw",
    [
      db.users,
      db.products,
      db.partners,
      db.sales,
      db.stockMoves,
      db.receipts,
      db.inventories,
      db.debtTx,
      db.settings,
      db.audit,
    ],
    async () => {
      await Promise.all([
        db.users.clear(),
        db.products.clear(),
        db.partners.clear(),
        db.sales.clear(),
        db.stockMoves.clear(),
        db.receipts.clear(),
        db.inventories.clear(),
        db.debtTx.clear(),
        db.settings.clear(),
        db.audit.clear(),
      ]);
      if (payload.users?.length) await db.users.bulkAdd(payload.users as never[]);
      if (payload.products?.length) await db.products.bulkAdd(payload.products as never[]);
      if (payload.partners?.length) await db.partners.bulkAdd(payload.partners as never[]);
      if (payload.sales?.length) await db.sales.bulkAdd(payload.sales as never[]);
      if (payload.stockMoves?.length) await db.stockMoves.bulkAdd(payload.stockMoves as never[]);
      if (payload.receipts?.length) await db.receipts.bulkAdd(payload.receipts as never[]);
      if (payload.inventories?.length) await db.inventories.bulkAdd(payload.inventories as never[]);
      if (payload.debtTx?.length) await db.debtTx.bulkAdd(payload.debtTx as never[]);
      if (payload.settings?.length) await db.settings.bulkAdd(payload.settings as never[]);
      if (payload.audit?.length) await db.audit.bulkAdd(payload.audit as never[]);

      const main = await db.settings.get("main");
      if (main) {
        main.revisedAt = revisedAt;
        await db.settings.put(main);
      }
    },
  );
}

function defaultSyncUrl(settingsUrl?: string): string {
  if (settingsUrl?.trim()) return settingsUrl.trim().replace(/\/$/, "");
  if (typeof window !== "undefined" && window.location?.origin && !window.location.origin.startsWith("file:")) {
    return window.location.origin.replace(/\/$/, "");
  }
  return "http://127.0.0.1:3851";
}

export async function pushSync(baseUrl?: string): Promise<{ ok: boolean; message: string }> {
  const settings = await db.settings.get("main");
  const url = defaultSyncUrl(baseUrl || settings?.syncUrl);
  const snap = await buildSnapshot();
  try {
    const res = await fetch(`${url}/snapshot`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snap),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, message: data?.reason || res.statusText };
    return { ok: true, message: `Отправлено, rev ${snap.revisedAt}` };
  } catch (e) {
    return { ok: false, message: String(e) };
  }
}

export async function pullSync(baseUrl?: string): Promise<{ ok: boolean; message: string }> {
  const settings = await db.settings.get("main");
  const url = defaultSyncUrl(baseUrl || settings?.syncUrl);
  try {
    const res = await fetch(`${url}/snapshot`);
    const data = await res.json();
    if (!data?.payload) return { ok: false, message: "На сервере пусто" };
    const localRev = settings?.revisedAt ?? 0;
    if ((data.revisedAt || 0) < localRev) {
      return { ok: false, message: "Локальные данные новее сервера — сначала отправьте (push)" };
    }
    await applySnapshot(data.payload, data.revisedAt || Date.now());
    return { ok: true, message: `Загружено, rev ${data.revisedAt}` };
  } catch (e) {
    return { ok: false, message: String(e) };
  }
}

export async function exportBackupJson(): Promise<string> {
  const snap = await buildSnapshot();
  return JSON.stringify(snap, null, 2);
}

export async function importBackupJson(json: string): Promise<void> {
  const data = JSON.parse(json);
  if (!data?.payload) throw new Error("Неверный файл бэкапа");
  await applySnapshot(data.payload, data.revisedAt || Date.now());
}

declare global {
  interface Window {
    electronAPI?: {
      isElectron: boolean;
      getDataPath: () => Promise<string>;
      getSyncServerUrl: () => Promise<string>;
      isSyncServerReady: () => Promise<boolean>;
      getAppVersion: () => Promise<string>;
      openDataFolder: () => Promise<void>;
      saveBackup: (filename: string, content: string) => Promise<string>;
      listBackups: () => Promise<string[]>;
      readBackup: (filename: string) => Promise<string>;
      printHtml: (html: string) => Promise<boolean>;
    };
  }
}

export async function saveLocalBackup(): Promise<string> {
  const json = await exportBackupJson();
  const name = `bobojon-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
  if (window.electronAPI?.saveBackup) {
    return window.electronAPI.saveBackup(name, json);
  }
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
  return name;
}
