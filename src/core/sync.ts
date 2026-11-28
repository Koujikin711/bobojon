import { db } from "../db";
import type { AppSettings, Partner, Product, Sale, User } from "../types";

export const AMVERA_CLOUD_URL = "https://bobojon-koujikin.mia0.amvera.tech";
const ACTIVE_SERVER_KEY = "bobojon_active_server";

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

export interface ServerRedirectInfo {
  lanServerUrl?: string;
  lanAddresses?: string[];
  shopName?: string;
  switchedAt?: number;
}

function recTime(item: unknown): number {
  if (!item || typeof item !== "object") return 0;
  const r = item as Record<string, unknown>;
  return Number(r.closedAt || r.updatedAt || r.revisedAt || r.createdAt || 0);
}

function mergeById<T extends { id?: string }>(a: unknown[] = [], b: unknown[] = []): T[] {
  const map = new Map<string, T>();
  for (const raw of [...a, ...b]) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as T & Record<string, unknown>;
    const id = String(item.id || "");
    if (!id) continue;
    const prev = map.get(id);
    if (!prev) {
      map.set(id, item);
    } else {
      const merged = recTime(item) >= recTime(prev) ? { ...prev, ...item } : { ...item, ...prev };
      if ((prev as unknown as Sale).voided || (item as unknown as Sale).voided) {
        (merged as unknown as Sale).voided = true;
      }
      map.set(id, merged);
    }
  }
  return [...map.values()];
}

function mergeUsers(a: unknown[] = [], b: unknown[] = []): User[] {
  const byLogin = new Map<string, User>();
  for (const raw of [...a, ...b]) {
    if (!raw || typeof raw !== "object") continue;
    const u = raw as User;
    const key = String(u.login || u.id || "").trim().toLowerCase();
    if (!key) continue;
    const prev = byLogin.get(key);
    if (!prev || recTime(u) >= recTime(prev)) {
      byLogin.set(key, prev ? { ...prev, ...u, id: prev.id || u.id } : u);
    }
  }
  return [...byLogin.values()];
}

function mergeProducts(a: unknown[] = [], b: unknown[] = []): Product[] {
  const byKey = new Map<string, Product>();
  for (const raw of [...a, ...b]) {
    if (!raw || typeof raw !== "object") continue;
    const p = raw as Product;
    const key = String(p.name || p.id || "").trim().toLowerCase();
    if (!key) continue;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, p);
    } else if (recTime(p) >= recTime(prev)) {
      byKey.set(key, { ...prev, ...p, id: prev.id });
    }
  }
  return [...byKey.values()];
}

function mergePartners(a: unknown[] = [], b: unknown[] = []): Partner[] {
  const byKey = new Map<string, Partner>();
  for (const raw of [...a, ...b]) {
    if (!raw || typeof raw !== "object") continue;
    const p = raw as Partner;
    const key = String(p.id || `${p.type}:${(p.name || "").trim().toLowerCase()}`);
    const prev = byKey.get(key);
    if (!prev || recTime(p) >= recTime(prev)) {
      byKey.set(key, prev ? { ...prev, ...p } : p);
    }
  }
  return [...byKey.values()];
}

function mergeSettings(a: unknown[] = [], b: unknown[] = []): AppSettings[] {
  const list = [...a, ...b].filter((x) => x && typeof x === "object") as AppSettings[];
  if (!list.length) return [];
  let acc = { ...list[0] };
  for (const s of list.slice(1)) {
    const newer = (s.revisedAt || 0) >= (acc.revisedAt || 0);
    const newerSwitch = (s.serverSwitchedAt || 0) >= (acc.serverSwitchedAt || 0);
    acc = {
      ...(newer ? { ...acc, ...s } : { ...s, ...acc }),
      id: "main",
      lastSaleNumber: Math.max(acc.lastSaleNumber || 0, s.lastSaleNumber || 0),
      lastReceiptNumber: Math.max(acc.lastReceiptNumber || 0, s.lastReceiptNumber || 0),
      revisedAt: Math.max(acc.revisedAt || 0, s.revisedAt || 0),
      lanServerUrl: newerSwitch ? s.lanServerUrl || acc.lanServerUrl : acc.lanServerUrl || s.lanServerUrl,
      lanAddresses: newerSwitch ? s.lanAddresses || acc.lanAddresses : acc.lanAddresses || s.lanAddresses,
      serverSwitchedAt: Math.max(acc.serverSwitchedAt || 0, s.serverSwitchedAt || 0),
    };
  }
  return [acc];
}

export function mergeSnapshots(base: SnapshotPayload | null | undefined, incoming: SnapshotPayload | null | undefined): SnapshotPayload {
  if (!base) return incoming as SnapshotPayload;
  if (!incoming) return base;
  return {
    users: mergeUsers(base.users, incoming.users),
    products: mergeProducts(base.products, incoming.products),
    partners: mergePartners(base.partners, incoming.partners),
    sales: mergeById(base.sales, incoming.sales),
    stockMoves: mergeById(base.stockMoves, incoming.stockMoves),
    receipts: mergeById(base.receipts, incoming.receipts),
    inventories: mergeById(base.inventories, incoming.inventories),
    debtTx: mergeById(base.debtTx, incoming.debtTx),
    settings: mergeSettings(base.settings, incoming.settings),
    audit: mergeById(base.audit, incoming.audit),
  };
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

export async function applySnapshot(payload: SnapshotPayload, revisedAt: number, mergeWithLocal = true): Promise<void> {
  const localSnap = mergeWithLocal ? (await buildSnapshot()).payload : null;
  const finalPayload = localSnap ? mergeSnapshots(localSnap, payload) : payload;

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
      if (finalPayload.users?.length) await db.users.bulkPut(finalPayload.users as never[]);
      if (finalPayload.products?.length) await db.products.bulkPut(finalPayload.products as never[]);
      if (finalPayload.partners?.length) await db.partners.bulkPut(finalPayload.partners as never[]);
      if (finalPayload.sales?.length) await db.sales.bulkPut(finalPayload.sales as never[]);
      if (finalPayload.stockMoves?.length) await db.stockMoves.bulkPut(finalPayload.stockMoves as never[]);
      if (finalPayload.receipts?.length) await db.receipts.bulkPut(finalPayload.receipts as never[]);
      if (finalPayload.inventories?.length) await db.inventories.bulkPut(finalPayload.inventories as never[]);
      if (finalPayload.debtTx?.length) await db.debtTx.bulkPut(finalPayload.debtTx as never[]);
      if (finalPayload.settings?.length) await db.settings.bulkPut(finalPayload.settings as never[]);
      if (finalPayload.audit?.length) await db.audit.bulkPut(finalPayload.audit as never[]);

      const main = await db.settings.get("main");
      if (main) {
        main.revisedAt = Math.max(main.revisedAt || 0, revisedAt || 0);
        await db.settings.put(main);
      }
    },
  );
}

export function getStoredActiveServer(): string {
  if (typeof window === "undefined") return "";
  try {
    return (localStorage.getItem(ACTIVE_SERVER_KEY) || "").trim().replace(/\/$/, "");
  } catch {
    return "";
  }
}

export function setStoredActiveServer(url: string): void {
  if (typeof window === "undefined") return;
  try {
    const clean = url.trim().replace(/\/$/, "");
    if (clean) localStorage.setItem(ACTIVE_SERVER_KEY, clean);
    else localStorage.removeItem(ACTIVE_SERVER_KEY);
    window.dispatchEvent(new CustomEvent("bobojon-server-switched", { detail: { syncUrl: clean } }));
  } catch {
    /* ignore */
  }
}

export function defaultSyncUrl(settingsUrl?: string): string {
  const stored = getStoredActiveServer();
  if (stored) return stored;
  if (settingsUrl?.trim()) return settingsUrl.trim().replace(/\/$/, "");
  if (typeof window !== "undefined" && window.location?.origin && !window.location.origin.startsWith("file:")) {
    return window.location.origin.replace(/\/$/, "");
  }
  return AMVERA_CLOUD_URL;
}

async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = 6000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function probeLanServer(candidates: string[]): Promise<string | null> {
  const uniq = [...new Set(candidates.map((c) => c.trim().replace(/\/$/, "")).filter(Boolean))];
  for (const base of uniq) {
    try {
      const res = await fetchWithTimeout(`${base}/health`, undefined, 2500);
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data?.ok) return base;
      }
    } catch {
      /* next candidate */
    }
  }
  return null;
}

async function checkAndFollowRedirect(redirect?: ServerRedirectInfo | null): Promise<string | null> {
  if (!redirect?.lanServerUrl && !redirect?.lanAddresses?.length) return null;
  const candidates: string[] = [];
  if (redirect.lanServerUrl) candidates.push(redirect.lanServerUrl);
  for (const ip of redirect.lanAddresses || []) {
    candidates.push(`http://${ip}:3851`);
  }
  // Если мы на самом моноблоке (Electron), используем локальный порт 127.0.0.1:3851
  if (typeof window !== "undefined" && window.electronAPI?.isElectron) {
    candidates.unshift("http://127.0.0.1:3851");
  }
  const reachable = await probeLanServer(candidates);
  if (!reachable) return null;

  const settings = await db.settings.get("main");
  if (settings && settings.syncUrl !== reachable) {
    settings.syncUrl = reachable;
    settings.lanServerUrl = redirect.lanServerUrl || reachable;
    settings.lanAddresses = redirect.lanAddresses;
    settings.serverSwitchedAt = redirect.switchedAt || Date.now();
    await db.settings.put(settings);
  }
  setStoredActiveServer(reachable);

  // Если телефон открыт на Amvera по HTTPS, а локальный сервер моноблока доступен по Wi-Fi:
  // сначала отправим локальные данные на моноблок, затем переключим телефон на адрес моноблока
  if (
    typeof window !== "undefined" &&
    !window.electronAPI?.isElectron &&
    /amvera\.(io|tech|ru)/i.test(window.location.origin) &&
    reachable.startsWith("http://") &&
    !reachable.includes("127.0.0.1")
  ) {
    try {
      const snap = await buildSnapshot();
      await fetchWithTimeout(
        `${reachable}/snapshot`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(snap),
        },
        4000,
      );
      window.location.replace(`${reachable}/${window.location.hash || ""}`);
    } catch {
      /* остаёмся и синхронизируемся по API */
    }
  }

  return reachable;
}

export async function pushSync(baseUrl?: string): Promise<{ ok: boolean; message: string }> {
  const settings = await db.settings.get("main");
  const url = defaultSyncUrl(baseUrl || settings?.syncUrl);
  const snap = await buildSnapshot();
  try {
    const res = await fetchWithTimeout(
      `${url}/snapshot`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(snap),
      },
      12000,
    );
    const data = await res.json();
    if (res.status === 409 && data?.current?.payload) {
      await applySnapshot(data.current.payload, data.current.revisedAt || Date.now(), true);
      const mergedSnap = await buildSnapshot();
      mergedSnap.revisedAt = Math.max(mergedSnap.revisedAt, (data.current.revisedAt || 0) + 1);
      const retry = await fetchWithTimeout(
        `${url}/snapshot`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(mergedSnap),
        },
        12000,
      );
      if (retry.ok) return { ok: true, message: `Синхронизировано (${url})` };
    }
    if (!res.ok) return { ok: false, message: data?.reason || res.statusText };
    if (data?.payload) {
      await applySnapshot(data.payload, data.revisedAt || snap.revisedAt, true);
    }
    if (data?.serverRedirect) {
      await checkAndFollowRedirect(data.serverRedirect);
    }
    return { ok: true, message: `Синхронизировано с ${url}` };
  } catch (e) {
    return { ok: false, message: String(e) };
  }
}

export async function pullSync(baseUrl?: string): Promise<{ ok: boolean; message: string }> {
  const settings = await db.settings.get("main");
  const url = defaultSyncUrl(baseUrl || settings?.syncUrl);
  try {
    const res = await fetchWithTimeout(`${url}/snapshot`, undefined, 10000);
    const data = await res.json();
    if (data?.serverRedirect) {
      const switched = await checkAndFollowRedirect(data.serverRedirect);
      if (switched && switched !== url) {
        return pullSync(switched);
      }
    }
    if (!data?.payload) return { ok: false, message: "На сервере пока пусто" };
    await applySnapshot(data.payload, data.revisedAt || Date.now(), true);
    const main = await db.settings.get("main");
    if (main?.lanServerUrl) {
      await checkAndFollowRedirect({
        lanServerUrl: main.lanServerUrl,
        lanAddresses: main.lanAddresses,
        switchedAt: main.serverSwitchedAt,
      });
    }
    return { ok: true, message: `Данные синхронизированы (${url})` };
  } catch (e) {
    return { ok: false, message: String(e) };
  }
}

let syncInFlight = false;

export async function syncNow(): Promise<void> {
  if (syncInFlight) return;
  syncInFlight = true;
  try {
    // 1. Сначала проверим, не появился ли локальный сервер моноблока (через Amvera /server-redirect)
    const settings = await db.settings.get("main");
    const currentUrl = defaultSyncUrl(settings?.syncUrl);
    await pullSync(currentUrl);
    await pushSync(defaultSyncUrl((await db.settings.get("main"))?.syncUrl));
  } catch {
    /* ignore background error */
  } finally {
    syncInFlight = false;
  }
}

export function startAutoSync(): () => void {
  if (typeof window === "undefined") return () => {};

  let debounceTimer: number | null = null;

  // При старте моноблока проверяем сохранённый режим сервера
  if (window.electronAPI?.getServerMode) {
    window.electronAPI
      .getServerMode()
      .then(async (m) => {
        if (m?.isShopServer) {
          setStoredActiveServer("http://127.0.0.1:3851");
          const lanUrl = await window.electronAPI?.getLanSyncUrl?.();
          const lanAddresses = await window.electronAPI?.getLanAddresses?.();
          if (lanUrl) {
            fetchWithTimeout(
              `${AMVERA_CLOUD_URL}/server-redirect`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ lanServerUrl: lanUrl, lanAddresses, switchedAt: Date.now() }),
              },
              5000,
            ).catch(() => undefined);
          }
        }
      })
      .catch(() => undefined);
  }

  void syncNow();

  const interval = window.setInterval(() => {
    void syncNow();
  }, 6000);

  const onDbChange = () => {
    if (debounceTimer) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      void pushSync();
    }, 600);
  };

  const onOnline = () => void syncNow();

  window.addEventListener("bobojon-db-changed", onDbChange);
  window.addEventListener("online", onOnline);

  return () => {
    window.clearInterval(interval);
    if (debounceTimer) window.clearTimeout(debounceTimer);
    window.removeEventListener("bobojon-db-changed", onDbChange);
    window.removeEventListener("online", onOnline);
  };
}

export async function exportBackupJson(): Promise<string> {
  const snap = await buildSnapshot();
  return JSON.stringify(snap, null, 2);
}

export async function importBackupJson(json: string): Promise<void> {
  const data = JSON.parse(json);
  if (!data?.payload) throw new Error("Неверный файл бэкапа");
  await applySnapshot(data.payload, data.revisedAt || Date.now(), false);
}

declare global {
  interface Window {
    electronAPI?: {
      isElectron: boolean;
      getDataPath: () => Promise<string>;
      getSyncServerUrl: () => Promise<string>;
      getLanSyncUrl: () => Promise<string>;
      getLanAddresses: () => Promise<string[]>;
      isSyncServerReady: () => Promise<boolean>;
      getAppVersion: () => Promise<string>;
      getServerMode: () => Promise<{ isShopServer?: boolean; lanUrl?: string; syncUrl?: string; swapScreens?: boolean }>;
      becomeShopServer: (shopName?: string) => Promise<{
        ok: boolean;
        lanUrl: string;
        localUrl: string;
        lanAddresses: string[];
      }>;
      openDataFolder: () => Promise<void>;
      saveBackup: (filename: string, content: string) => Promise<string>;
      listBackups: () => Promise<string[]>;
      readBackup: (filename: string) => Promise<string>;
      printHtml: (html: string) => Promise<boolean>;
      openCustomerScreen?: () => Promise<{ ok: boolean }>;
      swapScreens?: () => Promise<{ ok: boolean; swapScreens?: boolean }>;
      reloadApp?: () => Promise<{ ok: boolean }>;
      openSetup?: () => Promise<void>;
      pushCustomerState?: (payload: unknown) => void;
      onCustomerState?: (cb: (data: unknown) => void) => () => void;
    };
    bobojonPos?: {
      getDefaultServer?: () => Promise<string>;
      saveServer?: (url: string) => Promise<{ ok: boolean; error?: string }>;
      openSetup?: () => Promise<void>;
      openCustomerScreen?: () => Promise<{ ok: boolean }>;
      swapScreens?: () => Promise<{ ok: boolean; swapScreens?: boolean }>;
      reloadApp?: () => Promise<{ ok: boolean }>;
      becomeShopServer?: (shopName?: string) => Promise<{
        ok: boolean;
        lanUrl: string;
        localUrl: string;
        lanAddresses: string[];
      }>;
      pushCustomerState?: (payload: unknown) => void;
      onCustomerState?: (cb: (data: unknown) => void) => () => void;
    };
  }
}

/**
 * Перевести Windows-моноблок в режим сервера магазина (в 1 клик, без терминала):
 * 1) Забирает и объединяет все данные с Amvera и локальной базы (ничего не теряется)
 * 2) Запускает локальный сервер на моноблоке (:3851) и открывает порт в брандмауэре Windows
 * 3) Сохраняет полный слепок в локальный сервер моноблока
 * 4) Сообщает Amvera адрес моноблока в локальной сети, чтобы все Android-телефоны и моноблок
 *    автоматически переключились с Amvera на моноблок с сохранением всех данных.
 */
export async function becomeShopServer(shopName?: string): Promise<{ ok: boolean; message: string; lanUrl?: string }> {
  const api = window.electronAPI?.becomeShopServer || window.bobojonPos?.becomeShopServer;
  if (!api) {
    return {
      ok: false,
      message: "Кнопка «Сделать сервером» работает в программе моноблока Windows. Скачайте и запустите Бобочон POS на моноблоке.",
    };
  }

  // 1. Сначала забираем свежие данные с Amvera и объединяем с локальной базой моноблока
  try {
    await pullSync(AMVERA_CLOUD_URL);
  } catch {
    /* если интернета уже нет — используем локальные данные */
  }

  // 2. Поднимаем встроенный сервер на моноблоке (без терминала)
  const settings = await db.settings.get("main");
  const ready = await api(shopName || settings?.shopName || "Бобочон");
  if (!ready.ok) return { ok: false, message: "Не удалось запустить сервер на моноблоке" };

  const localUrl = ready.localUrl || "http://127.0.0.1:3851";
  const lanUrl = ready.lanUrl;
  const switchedAt = Date.now();

  // 3. Обновляем настройки с адресом сервера моноблока
  if (settings) {
    settings.syncUrl = lanUrl;
    settings.lanServerUrl = lanUrl;
    settings.lanAddresses = ready.lanAddresses;
    settings.serverSwitchedAt = switchedAt;
    settings.revisedAt = switchedAt;
    await db.settings.put(settings);
  }

  // 4. Отправляем полный объединённый слепок в локальный сервер моноблока
  const pushedLocal = await pushSync(localUrl);
  if (!pushedLocal.ok) {
    return {
      ok: false,
      message: `Сервер запущен, но ошибка записи базы: ${pushedLocal.message}`,
      lanUrl,
    };
  }

  // 5. Сообщаем облаку Amvera новый LAN-адрес моноблока + объединённый слепок,
  //    чтобы все Android-телефоны автоматически переключились на этот моноблок
  try {
    const snap = await buildSnapshot();
    await fetchWithTimeout(
      `${AMVERA_CLOUD_URL}/server-redirect`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lanServerUrl: lanUrl,
          lanAddresses: ready.lanAddresses,
          shopName: shopName || settings?.shopName || "Бобочон",
          switchedAt,
        }),
      },
      8000,
    );
    await fetchWithTimeout(
      `${AMVERA_CLOUD_URL}/snapshot`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(snap),
      },
      10000,
    );
  } catch {
    /* облако может быть недоступно, если интернет отключён */
  }

  // 6. Переключаем сам моноблок на локальный сервер
  setStoredActiveServer(localUrl);

  return {
    ok: true,
    lanUrl,
    message: `Готово! Моноблок стал сервером (${lanUrl}). Все данные сохранены, телефоны автоматически переключаются на этот компьютер.`,
  };
}

export async function connectToLanServer(url: string): Promise<{ ok: boolean; message: string }> {
  let base = url.trim().replace(/\/$/, "");
  if (!base) return { ok: false, message: "Укажите адрес сервера моноблока (например http://192.168.1.50:3851)" };
  if (!/^https?:\/\//i.test(base)) {
    base = `http://${base}`;
  }
  if (!/:\d+$/.test(base) && /^http:\/\/\d+\.\d+\.\d+\.\d+$/.test(base)) {
    base = `${base}:3851`;
  }
  try {
    const health = await fetchWithTimeout(`${base}/health`, undefined, 5000);
    if (!health.ok) return { ok: false, message: "Сервер моноблока не отвечает по этому адресу" };

    // Сначала отправляем локальные изменения, затем забираем объединённую базу
    await pushSync(base);
    const pulled = await pullSync(base);
    const settings = await db.settings.get("main");
    if (settings) {
      settings.syncUrl = base;
      settings.lanServerUrl = base;
      settings.revisedAt = Date.now();
      await db.settings.put(settings);
    }
    setStoredActiveServer(base);
    return {
      ok: true,
      message: `Подключено к серверу моноблока (${base}). Все данные сохранены. ${pulled.message}`,
    };
  } catch (e) {
    return { ok: false, message: `Не удалось подключиться к ${base}: ${String(e)}` };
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
