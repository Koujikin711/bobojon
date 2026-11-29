import { db } from "../db";
import type { AppSettings, Partner, Product, Role, Sale, User } from "../types";

export const AMVERA_CLOUD_URL = "https://bobojon-koujikin.mia0.amvera.tech";
export const NTFY_TOPIC = "bobojon_tunnel_koujikin_7ddabd8718f5";
export const NTFY_SERVERS = ["https://ntfy.sh", "https://ntfy.envs.net"];
const ACTIVE_SERVER_KEY = "bobojon_active_server";
const TUNNEL_STORAGE_KEY = "bobojon_tunnel_url";
const LAN_STORAGE_KEY = "bobojon_lan_url";
const TUNNEL_HOST_RE = /^https:\/\/[a-z0-9][a-z0-9-]*\.trycloudflare\.com$/i;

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
  tunnelUrl?: string | null;
  lanUrl?: string | null;
  wanUrl?: string | null;
  lanAddresses?: string[];
  shopName?: string;
  switchedAt?: number;
}

/** Истина только в двухэкранной сборке для моноблока (`Bobojon-POS-Terminal-win64.zip`). */
export function isMonoblockApp(): boolean {
  if (typeof window === "undefined") return false;
  return window.electronAPI?.appMode === "monoblock" || window.electronAPI?.isMonoblock === true;
}

/** Истина только в Windows-программе для ноутбука владельца (`Bobojon-Windows-Laptop-win64.zip`). */
export function isLaptopApp(): boolean {
  if (typeof window === "undefined") return false;
  return !!window.electronAPI?.isElectron && !isMonoblockApp();
}

/** Кнопка «Сделать сервером» доступна ТОЛЬКО владельцу/директору на ноутбуке Windows (не на моноблоке и не на телефоне). */
export function canBecomeServer(role?: Role | string | null): boolean {
  return isLaptopApp() && role === "director";
}

function recTime(item: unknown): number {
  if (!item || typeof item !== "object") return 0;
  const r = item as Record<string, unknown>;
  const raw = Number(r.closedAt || r.updatedAt || r.revisedAt || r.createdAt || 0);
  if (raw >= 1795800000000 && raw <= 1795900000000) return 1700000000000;
  return raw;
}

function hasReplacementChar(s: unknown): boolean {
  return typeof s === "string" && s.includes("\uFFFD");
}

function repairUnit(u: unknown, fallback = "штук"): string {
  if (!u || typeof u !== "string") return fallback;
  if (!u.includes("\uFFFD")) return u;
  const low = u.toLowerCase();
  if (/пач|ачк/.test(low)) return "пачка";
  if (/дон|д.*н/.test(low)) return "дона";
  if (/рул|р.*он/.test(low)) return "рулон";
  if (/мет|ме.*р/.test(low)) return "метр";
  if (/шту|шу|тук|^ш.*к$/.test(low)) return "штук";
  return fallback;
}

function sanitizeProduct(raw: unknown): Product | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Product;
  const name = String(p.name || "").trim();
  if (!name || hasReplacementChar(name)) return null;
  const unit = repairUnit(p.unit, "штук");
  const saleUnit = p.saleUnit ? repairUnit(p.saleUnit, unit) : undefined;
  const createdAt = recTime({ createdAt: p.createdAt }) || 1700000000000;
  const updatedAt = recTime({ updatedAt: p.updatedAt }) || createdAt;
  return {
    ...p,
    name,
    unit,
    ...(saleUnit ? { saleUnit } : {}),
    createdAt,
    updatedAt,
  };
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
    const p = sanitizeProduct(raw);
    if (!p) continue;
    const key = String(p.name || p.id || "").trim().replace(/\s+/g, " ").toLowerCase();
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
    if (hasReplacementChar(p.name)) continue;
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
      tunnelUrl: newerSwitch ? s.tunnelUrl || acc.tunnelUrl : acc.tunnelUrl || s.tunnelUrl,
      wanUrl: newerSwitch ? s.wanUrl || acc.wanUrl : acc.wanUrl || s.wanUrl,
      lanAddresses: newerSwitch ? s.lanAddresses || acc.lanAddresses : acc.lanAddresses || s.lanAddresses,
      serverSwitchedAt: Math.max(acc.serverSwitchedAt || 0, s.serverSwitchedAt || 0),
    };
  }
  return [acc];
}

export function mergeSnapshots(base: SnapshotPayload | null | undefined, incoming: SnapshotPayload | null | undefined): SnapshotPayload {
  const b = base || ({} as Partial<SnapshotPayload>);
  const inc = incoming || ({} as Partial<SnapshotPayload>);
  return {
    users: mergeUsers(b.users, inc.users),
    products: mergeProducts(b.products, inc.products),
    partners: mergePartners(b.partners, inc.partners),
    sales: mergeById(b.sales, inc.sales),
    stockMoves: mergeById(b.stockMoves, inc.stockMoves),
    receipts: mergeById(b.receipts, inc.receipts),
    inventories: mergeById(b.inventories, inc.inventories),
    debtTx: mergeById(b.debtTx, inc.debtTx),
    settings: mergeSettings(b.settings, inc.settings),
    audit: mergeById(b.audit, inc.audit),
  };
}

export async function buildSnapshot(): Promise<{ revisedAt: number; payload: SnapshotPayload }> {
  const settings = await db.settings.get("main");
  const revisedAt = settings?.revisedAt ?? Date.now();
  const rawPayload: SnapshotPayload = {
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
  return { revisedAt, payload: mergeSnapshots(null, rawPayload) };
}

async function syncTableDiff<T extends { id: string }>(
  table: { toArray: () => Promise<T[]>; bulkDelete: (keys: string[]) => Promise<void>; bulkPut: (items: T[]) => Promise<unknown> },
  incoming: unknown[] | undefined,
): Promise<void> {
  const list = (incoming || []) as T[];
  const existing = await table.toArray();
  const existingMap = new Map(existing.map((item) => [item.id, JSON.stringify(item)]));
  const incomingIds = new Set(list.map((item) => item.id));

  const toDelete = existing.filter((item) => !incomingIds.has(item.id)).map((item) => item.id);
  const toPut = list.filter((item) => existingMap.get(item.id) !== JSON.stringify(item));

  if (toDelete.length > 0) {
    await table.bulkDelete(toDelete);
  }
  if (toPut.length > 0) {
    await table.bulkPut(toPut);
  }
}

export async function applySnapshot(payload: SnapshotPayload, revisedAt: number, mergeWithLocal = true): Promise<void> {
  const cleanedIncoming = mergeSnapshots(null, payload);
  const localSnap = mergeWithLocal ? (await buildSnapshot()).payload : null;
  const finalPayload = localSnap ? mergeSnapshots(localSnap, cleanedIncoming) : cleanedIncoming;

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
      await syncTableDiff(db.users, finalPayload.users);
      await syncTableDiff(db.products, finalPayload.products);
      await syncTableDiff(db.partners, finalPayload.partners);
      await syncTableDiff(db.sales, finalPayload.sales);
      await syncTableDiff(db.stockMoves, finalPayload.stockMoves);
      await syncTableDiff(db.receipts, finalPayload.receipts);
      await syncTableDiff(db.inventories, finalPayload.inventories);
      await syncTableDiff(db.debtTx, finalPayload.debtTx);
      await syncTableDiff(db.settings, finalPayload.settings);
      await syncTableDiff(db.audit, finalPayload.audit);

      const main = await db.settings.get("main");
      if (main && revisedAt && (main.revisedAt || 0) < revisedAt) {
        main.revisedAt = revisedAt;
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
    if (clean) {
      localStorage.setItem(ACTIVE_SERVER_KEY, clean);
      if (TUNNEL_HOST_RE.test(clean)) localStorage.setItem(TUNNEL_STORAGE_KEY, clean);
      else if (clean.startsWith("http://") && !clean.includes("127.0.0.1")) localStorage.setItem(LAN_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(ACTIVE_SERVER_KEY);
    }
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

function parseNtfyEndpoints(text: string): string[] {
  const found: Array<{ at: number; url: string }> = [];
  for (const line of String(text || "").split("\n")) {
    if (!line.trim()) continue;
    try {
      const ev = JSON.parse(line);
      if (ev?.event !== "message") continue;
      const msg = JSON.parse(String(ev.message || ""));
      if (msg?.app !== "bobojon") continue;
      const at = Number(ev.time) || 0;
      for (const k of ["tunnelUrl", "wanUrl", "lanUrl"]) {
        const u = String(msg?.[k] || "").trim().replace(/\/+$/, "");
        if (u && /^https?:\/\//i.test(u)) {
          found.push({ at, url: u });
        }
      }
    } catch {
      /* ignore */
    }
  }
  found.sort((a, b) => b.at - a.at);
  return [...new Set(found.map((f) => f.url))];
}

/** Проверяет, отвечает ли сервер «Бобочон» по указанному адресу. */
export async function isBobojonServerAlive(baseUrl: string, timeoutMs = 3800): Promise<boolean> {
  const clean = baseUrl.trim().replace(/\/$/, "");
  if (!clean) return false;
  // На HTTPS-странице в браузере (PWA) нельзя обратиться к незашифрованному http://192.168.x.x из-за Mixed Content,
  // но интернет-туннель https://*.trycloudflare.com работает отовсюду!
  if (
    typeof window !== "undefined" &&
    !window.electronAPI?.isElectron &&
    window.location?.protocol === "https:" &&
    clean.startsWith("http://")
  ) {
    return false;
  }
  try {
    const res = await fetchWithTimeout(`${clean}/health?t=${Date.now()}`, { cache: "no-store" }, timeoutMs);
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));
    return data?.ok === true && data?.app === "bobojon";
  } catch {
    return false;
  }
}

/** Параллельно проверяет все переданные адреса и возвращает первый ответивший. */
export async function probeFirstAliveServer(candidates: string[]): Promise<string | null> {
  const list = [...new Set(candidates.map((c) => String(c || "").trim().replace(/\/$/, "")).filter(Boolean))];
  if (!list.length) return null;
  return new Promise((resolve) => {
    let left = list.length;
    let settled = false;
    const miss = () => {
      left -= 1;
      if (!settled && left <= 0) {
        settled = true;
        resolve(null);
      }
    };
    for (const url of list) {
      isBobojonServerAlive(url).then((ok) => {
        if (ok && !settled) {
          settled = true;
          resolve(url);
        } else {
          miss();
        }
      }, miss);
    }
  });
}

/**
 * Автоматически находит свежий интернет-адрес (`https://*.trycloudflare.com`) или LAN-адрес
 * сервера на ноутбуке владельца через ntfy.sh, ntfy.envs.net и реестр на Amvera (как в проекте «Шины»).
 */
export async function discoverRemoteLaptopServer(extraRedirect?: ServerRedirectInfo | null): Promise<string | null> {
  const candidates: string[] = [];

  if (extraRedirect?.tunnelUrl) candidates.push(extraRedirect.tunnelUrl);
  if (extraRedirect?.wanUrl) candidates.push(extraRedirect.wanUrl);
  if (extraRedirect?.lanServerUrl) candidates.push(extraRedirect.lanServerUrl);
  if (extraRedirect?.lanUrl) candidates.push(extraRedirect.lanUrl);
  for (const ip of extraRedirect?.lanAddresses || []) {
    candidates.push(`http://${ip}:3851`);
  }

  try {
    const savedTunnel = localStorage.getItem(TUNNEL_STORAGE_KEY);
    const savedLan = localStorage.getItem(LAN_STORAGE_KEY);
    if (savedTunnel) candidates.push(savedTunnel);
    if (savedLan) candidates.push(savedLan);
  } catch {
    /* ignore */
  }

  const jobs = [
    ...NTFY_SERVERS.map(async (srv) => {
      const r = await fetchWithTimeout(`${srv}/${NTFY_TOPIC}/json?poll=1&since=12h`, { cache: "no-store" }, 5000);
      return r.ok ? parseNtfyEndpoints(await r.text()) : [];
    }),
    fetchWithTimeout(`${AMVERA_CLOUD_URL}/api/system/tunnel?t=${Date.now()}`, { cache: "no-store" }, 5000)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => [j?.tunnelUrl, j?.wanUrl, j?.lanUrl].filter(Boolean) as string[]),
    fetchWithTimeout(`${AMVERA_CLOUD_URL}/server-redirect?t=${Date.now()}`, { cache: "no-store" }, 5000)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const rd = j?.redirect || j?.serverRedirect;
        return [rd?.tunnelUrl, rd?.lanServerUrl, rd?.wanUrl, rd?.lanUrl].filter(Boolean) as string[];
      }),
  ];

  const remoteLists = await Promise.all(jobs.map((p) => p.catch(() => [] as string[])));
  for (const u of remoteLists.flat()) {
    if (u && !u.includes("amvera")) candidates.push(u);
  }

  // Приоритет: сначала интернет-туннели trycloudflare.com (работают отовсюду, и по HTTPS, и через мобильный интернет), затем LAN
  const sorted = [
    ...candidates.filter((u) => TUNNEL_HOST_RE.test(u)),
    ...candidates.filter((u) => !TUNNEL_HOST_RE.test(u) && !u.includes("amvera")),
  ];

  return probeFirstAliveServer(sorted);
}

async function checkAndFollowRedirect(redirect?: ServerRedirectInfo | null): Promise<string | null> {
  // Если мы на самом ноутбуке владельца и он уже работает как главный сервер — его локальный адрес 127.0.0.1:3851
  if (isLaptopApp()) {
    const mode = await window.electronAPI?.getServerMode?.().catch(() => null);
    if (mode?.isShopServer) {
      setStoredActiveServer("http://127.0.0.1:3851");
      return "http://127.0.0.1:3851";
    }
  }

  const reachable = await discoverRemoteLaptopServer(redirect);
  if (!reachable) return null;

  const settings = await db.settings.get("main");
  if (settings && settings.syncUrl !== reachable) {
    settings.syncUrl = reachable;
    if (TUNNEL_HOST_RE.test(reachable)) {
      settings.tunnelUrl = reachable;
    }
    settings.lanServerUrl = reachable;
    if (redirect?.lanAddresses) settings.lanAddresses = redirect.lanAddresses;
    settings.serverSwitchedAt = redirect?.switchedAt || Date.now();
    await db.settings.put(settings);
  }
  setStoredActiveServer(reachable);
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
    if (!res.ok) return { ok: false, message: data?.reason || res.statusText };
    if (data?.payload) {
      await applySnapshot(data.payload, data.revisedAt || snap.revisedAt, true);
    }
    if (data?.serverRedirect) {
      await checkAndFollowRedirect(data.serverRedirect);
    }
    return { ok: true, message: `Синхронизировано с ${url}` };
  } catch (e) {
    // Если старый адрес туннеля перестал отвечать — пробуем найти свежий адрес ноутбука через ntfy / реестр
    const fresh = await checkAndFollowRedirect(null);
    if (fresh && fresh !== url) {
      return pushSync(fresh);
    }
    return { ok: false, message: String(e) };
  }
}

export async function pullSync(baseUrl?: string): Promise<{ ok: boolean; message: string }> {
  const settings = await db.settings.get("main");
  const url = defaultSyncUrl(baseUrl || settings?.syncUrl);
  try {
    const res = await fetchWithTimeout(`${url}/snapshot`, undefined, 10000);
    const data = await res.json();
    if (data?.serverRedirect && url.includes("amvera")) {
      const switched = await checkAndFollowRedirect(data.serverRedirect);
      if (switched && switched !== url) {
        return pullSync(switched);
      }
    }
    if (!data?.payload) return { ok: false, message: "На сервере пока пусто" };
    await applySnapshot(data.payload, data.revisedAt || Date.now(), true);
    return { ok: true, message: `Данные синхронизированы (${url})` };
  } catch (e) {
    const fresh = await checkAndFollowRedirect(null);
    if (fresh && fresh !== url) {
      return pullSync(fresh);
    }
    return { ok: false, message: String(e) };
  }
}

let syncInFlight = false;
let lastDiscoveryCheck = 0;
let localDirty = false;

export async function syncNow(forcePush = false): Promise<void> {
  if (syncInFlight) return;
  syncInFlight = true;
  try {
    const settings = await db.settings.get("main");
    let currentUrl = defaultSyncUrl(settings?.syncUrl);

    // Если это Моноблок или телефон Android, раз в 18 секунд проверяем, не появился ли в интернете сервер ноутбука владельца
    const now = Date.now();
    if (!isLaptopApp() && (currentUrl.includes("amvera") || now - lastDiscoveryCheck > 18_000)) {
      lastDiscoveryCheck = now;
      const found = await checkAndFollowRedirect(null);
      if (found) currentUrl = found;
    }

    await pullSync(currentUrl);
    if (forcePush || localDirty) {
      localDirty = false;
      await pushSync(defaultSyncUrl((await db.settings.get("main"))?.syncUrl));
    }
  } catch {
    /* ignore background error */
  } finally {
    syncInFlight = false;
  }
}

export function startAutoSync(): () => void {
  if (typeof window === "undefined") return () => {};

  let debounceTimer: number | null = null;

  if (isLaptopApp() && window.electronAPI?.getServerMode) {
    window.electronAPI
      .getServerMode()
      .then(async (m) => {
        if (m?.isShopServer) {
          setStoredActiveServer("http://127.0.0.1:3851");
        }
      })
      .catch(() => undefined);
  }

  void syncNow(false);

  const interval = window.setInterval(() => {
    void syncNow(false);
  }, 8000);

  const onDbChange = () => {
    localDirty = true;
    if (debounceTimer) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      localDirty = false;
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
      appMode?: "laptop" | "monoblock";
      isMonoblock?: boolean;
      isLaptop?: boolean;
      getAppMode?: () => Promise<"laptop" | "monoblock">;
      getDataPath: () => Promise<string>;
      getSyncServerUrl: () => Promise<string>;
      getLanSyncUrl: () => Promise<string>;
      getLanAddresses: () => Promise<string[]>;
      isSyncServerReady: () => Promise<boolean>;
      getAppVersion: () => Promise<string>;
      getServerMode: () => Promise<{
        appMode?: "laptop" | "monoblock";
        isShopServer?: boolean;
        lanUrl?: string;
        tunnelUrl?: string;
        wanUrl?: string;
        tunnelStatus?: string;
        tunnelHealthy?: boolean | null;
        syncUrl?: string;
        swapScreens?: boolean;
      }>;
      becomeShopServer: (shopName?: string) => Promise<{
        ok: boolean;
        error?: string;
        lanUrl: string;
        tunnelUrl?: string;
        wanUrl?: string;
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
      appMode?: "laptop" | "monoblock";
      isMonoblock?: boolean;
      isLaptop?: boolean;
      getDefaultServer?: () => Promise<string>;
      saveServer?: (url: string) => Promise<{ ok: boolean; error?: string }>;
      openSetup?: () => Promise<void>;
      openCustomerScreen?: () => Promise<{ ok: boolean }>;
      swapScreens?: () => Promise<{ ok: boolean; swapScreens?: boolean }>;
      reloadApp?: () => Promise<{ ok: boolean }>;
      becomeShopServer?: (shopName?: string) => Promise<{
        ok: boolean;
        error?: string;
        lanUrl: string;
        tunnelUrl?: string;
        wanUrl?: string;
        localUrl: string;
        lanAddresses: string[];
      }>;
      pushCustomerState?: (payload: unknown) => void;
      onCustomerState?: (cb: (data: unknown) => void) => () => void;
    };
  }
}

/**
 * Сделать ноутбук владельца главным сервером магазина (по образцу проекта «Шины»):
 * 1) Доступно ТОЛЬКО в программе для ноутбука владельца Windows под паролем директора.
 * 2) Объединяет все данные с облака Amvera и локальной базы без потерь.
 * 3) Запускает независимый фоновый сервер (:3851) + Cloudflare Quick Tunnel (https://*.trycloudflare.com)
 *    + фоновый автозапуск Windows (программа работает в фоне даже когда окно «Бобочон» закрыто!).
 * 4) Публикует интернет-ссылку в ntfy.sh / ntfy.envs.net и на Amvera — Моноблок и все Android-телефоны
 *    автоматически переключаются на ноутбук владельца через интернет.
 */
export async function becomeShopServer(shopName?: string): Promise<{
  ok: boolean;
  message: string;
  lanUrl?: string;
  tunnelUrl?: string;
  wanUrl?: string;
}> {
  if (!isLaptopApp()) {
    return {
      ok: false,
      message: "Кнопка «Сделать сервером» доступна только в программе для ноутбука владельца Windows.",
    };
  }
  const api = window.electronAPI?.becomeShopServer;
  if (!api) {
    return {
      ok: false,
      message: "Функция сервера доступна только в программе для ноутбука владельца Windows.",
    };
  }

  // 1. Забираем свежие данные с Amvera и объединяем с локальной базой ноутбука
  try {
    await pullSync(AMVERA_CLOUD_URL);
  } catch {
    /* если интернета временно нет — сохраняем локальные данные */
  }

  // 2. Запускаем независимый фоновый сервер + Cloudflare Quick Tunnel + фоновый автозапуск Windows
  const settings = await db.settings.get("main");
  const ready = await api(shopName || settings?.shopName || "Бобочон");
  if (!ready.ok) {
    return { ok: false, message: ready.error || "Не удалось запустить сервер на ноутбуке" };
  }

  const localUrl = ready.localUrl || "http://127.0.0.1:3851";
  const lanUrl = ready.lanUrl;
  const tunnelUrl = ready.tunnelUrl || "";
  const wanUrl = ready.wanUrl || "";
  const publicUrl = tunnelUrl || wanUrl || lanUrl;
  const switchedAt = Date.now();

  if (settings) {
    settings.isShopServer = true;
    settings.syncUrl = localUrl;
    settings.lanServerUrl = publicUrl;
    settings.tunnelUrl = tunnelUrl || settings.tunnelUrl;
    settings.wanUrl = wanUrl || settings.wanUrl;
    settings.lanAddresses = ready.lanAddresses;
    settings.serverSwitchedAt = switchedAt;
    settings.revisedAt = switchedAt;
    await db.settings.put(settings);
  }

  // 3. Записываем объединённую базу в локальный фоновый сервер ноутбука
  const pushedLocal = await pushSync(localUrl);
  if (!pushedLocal.ok) {
    return {
      ok: false,
      message: `Сервер запущен, но ошибка записи базы: ${pushedLocal.message}`,
      lanUrl,
      tunnelUrl,
    };
  }

  // 4. Отправляем на Amvera объединённый слепок и адреса (интернет-туннель + LAN),
  //    чтобы Моноблок и Android-телефоны сразу переключились на ноутбук владельца
  try {
    const snap = await buildSnapshot();
    await fetchWithTimeout(
      `${AMVERA_CLOUD_URL}/server-redirect`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lanServerUrl: publicUrl,
          tunnelUrl,
          lanUrl,
          wanUrl,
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
    /* ignore */
  }

  setStoredActiveServer(localUrl);

  const remoteNote = tunnelUrl
    ? `Интернет-ссылка: ${tunnelUrl} (Wi‑Fi: ${lanUrl}).`
    : `Локальный адрес: ${lanUrl} (интернет-туннель запускается в фоне и появится через 15–30 сек).`;

  return {
    ok: true,
    lanUrl,
    tunnelUrl,
    wanUrl,
    message: `Готово! Этот ноутбук стал сервером магазина. ${remoteNote} Программу можно даже закрыть — пока ноутбук включён и подключён к интернету, сервер работает в фоне, а Моноблок и Android-телефоны подключаются автоматически!`,
  };
}

export async function connectToLanServer(url: string): Promise<{ ok: boolean; message: string }> {
  let base = url.trim().replace(/\/$/, "");
  if (!base) return { ok: false, message: "Укажите адрес сервера (например https://xxxx.trycloudflare.com или http://192.168.1.50:3851)" };
  if (!/^https?:\/\//i.test(base)) {
    base = base.includes("trycloudflare.com") ? `https://${base}` : `http://${base}`;
  }
  if (!/:\d+$/.test(base) && /^http:\/\/\d+\.\d+\.\d+\.\d+$/.test(base)) {
    base = `${base}:3851`;
  }
  try {
    const health = await fetchWithTimeout(`${base}/health`, undefined, 6000);
    if (!health.ok) return { ok: false, message: "Сервер не отвечает по этому адресу" };

    await pushSync(base);
    const pulled = await pullSync(base);
    const settings = await db.settings.get("main");
    if (settings) {
      settings.syncUrl = base;
      settings.lanServerUrl = base;
      if (TUNNEL_HOST_RE.test(base)) settings.tunnelUrl = base;
      settings.revisedAt = Date.now();
      await db.settings.put(settings);
    }
    setStoredActiveServer(base);
    return {
      ok: true,
      message: `Подключено к серверу ноутбука (${base}). Все данные сохранены. ${pulled.message}`,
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
