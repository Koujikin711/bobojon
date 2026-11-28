/**
 * Фоновый сервер магазина «Бобочон» на ноутбуке владельца (по образцу проекта «Шины»).
 * Работает на порту 3851 (даже когда окно программы закрыто), поднимает Cloudflare Quick Tunnel
 * (https://*.trycloudflare.com), пробрасывает порт по UPnP/Firewall и публикует свежий адрес
 * в ntfy.sh / ntfy.envs.net и в реестр на Amvera, чтобы Моноблок и Android-телефоны
 * подключались через интернет из любого места автоматически.
 */
import http from "node:http";
import fs from "node:fs/promises";
import fssync from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { getTunnelState, restartTunnelNow, startCloudflareTunnel } from "./cloudflareTunnel.mjs";
import { publishTunnelUrl } from "./tunnelPublish.mjs";
import { buildNetworkStatus, startAutoPortMap } from "./upnpPortMap.mjs";

const gzip = promisify(zlib.gzip);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.BOBOJON_SYNC_PORT) || 3851;
const DATA_DIR = process.env.BOBOJON_DATA_DIR || path.join(__dirname, "data");
process.env.BOBOJON_DATA_DIR = DATA_DIR;
process.env.BOBOJON_SYNC_PORT = String(PORT);

const SNAPSHOT = path.join(DATA_DIR, "snapshot.json");
const MODE_FILE = path.join(DATA_DIR, "server-mode.json");
const DIST = process.env.BOBOJON_DIST || path.join(__dirname, "..", "dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".cmd": "application/octet-stream",
  ".apk": "application/vnd.android.package-archive",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".zip": "application/zip",
};
const COMPRESSIBLE = new Set([".html", ".js", ".css", ".json", ".svg", ".txt", ".webmanifest"]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Private-Network": "true",
};

function recTime(item) {
  if (!item || typeof item !== "object") return 0;
  return Number(item.closedAt || item.updatedAt || item.revisedAt || item.createdAt || 0);
}

function mergeById(a = [], b = []) {
  const map = new Map();
  for (const item of [...a, ...b]) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.id || "");
    if (!id) continue;
    const prev = map.get(id);
    if (!prev) {
      map.set(id, item);
    } else {
      const merged = recTime(item) >= recTime(prev) ? { ...prev, ...item } : { ...item, ...prev };
      if (prev.voided || item.voided) merged.voided = true;
      map.set(id, merged);
    }
  }
  return [...map.values()];
}

function mergeUsers(a = [], b = []) {
  const byLogin = new Map();
  for (const u of [...a, ...b]) {
    if (!u || typeof u !== "object") continue;
    const key = String(u.login || u.id || "").trim().toLowerCase();
    if (!key) continue;
    const prev = byLogin.get(key);
    if (!prev || recTime(u) >= recTime(prev)) {
      byLogin.set(key, prev ? { ...prev, ...u, id: prev.id || u.id } : u);
    }
  }
  return [...byLogin.values()];
}

function mergeProducts(a = [], b = []) {
  const byKey = new Map();
  for (const p of [...a, ...b]) {
    if (!p || typeof p !== "object") continue;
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

function mergePartners(a = [], b = []) {
  const byKey = new Map();
  for (const p of [...a, ...b]) {
    if (!p || typeof p !== "object") continue;
    const key = String(p.id || `${p.type}:${(p.name || "").trim().toLowerCase()}`);
    const prev = byKey.get(key);
    if (!prev || recTime(p) >= recTime(prev)) {
      byKey.set(key, prev ? { ...prev, ...p } : p);
    }
  }
  return [...byKey.values()];
}

function mergeSettings(a = [], b = []) {
  const list = [...a, ...b].filter((x) => x && typeof x === "object");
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
      lanAddresses: newerSwitch ? s.lanAddresses || acc.lanAddresses : acc.lanAddresses || s.lanAddresses,
      serverSwitchedAt: Math.max(acc.serverSwitchedAt || 0, s.serverSwitchedAt || 0),
    };
  }
  return [acc];
}

function mergeSnapshots(base, incoming) {
  if (!base) return incoming;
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

function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const a of list || []) {
      if (a.family === "IPv4" && !a.internal) out.push(a.address);
    }
  }
  return out;
}

function preferredLanUrl() {
  if (process.env.BOBOJON_LAN_URL) return process.env.BOBOJON_LAN_URL.replace(/\/$/, "");
  const ips = lanAddresses();
  const pref =
    ips.find((ip) => ip.startsWith("192.168.")) ||
    ips.find((ip) => ip.startsWith("10.")) ||
    ips[0];
  return pref ? `http://${pref}:${PORT}` : `http://127.0.0.1:${PORT}`;
}

async function ensure() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(SNAPSHOT);
  } catch {
    await fs.writeFile(SNAPSHOT, JSON.stringify({ revisedAt: 0, payload: null }, null, 2));
  }
}

async function readSnap() {
  await ensure();
  return JSON.parse(await fs.readFile(SNAPSHOT, "utf8"));
}

async function writeSnap(data) {
  await ensure();
  await fs.writeFile(SNAPSHOT, JSON.stringify(data, null, 2));
}

async function readMode() {
  try {
    return JSON.parse(await fs.readFile(MODE_FILE, "utf8"));
  } catch {
    return { isShopServer: false, lanUrl: "", updatedAt: 0 };
  }
}

async function writeMode(patch) {
  const prev = await readMode();
  const next = { ...prev, ...patch, updatedAt: Date.now() };
  await ensure();
  await fs.writeFile(MODE_FILE, JSON.stringify(next, null, 2));
  return next;
}

function wantsGzip(req) {
  return /\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""));
}

async function sendBody(req, res, code, headers, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const ext = String(headers["X-Ext"] || "").toLowerCase();
  const { "X-Ext": _x, ...out } = headers;
  if (COMPRESSIBLE.has(ext) && wantsGzip(req) && buf.length > 512) {
    const gz = await gzip(buf);
    res.writeHead(code, { ...CORS_HEADERS, ...out, "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
    res.end(gz);
    return;
  }
  res.writeHead(code, { ...CORS_HEADERS, ...out });
  res.end(buf);
}

function sendJson(req, res, code, body) {
  return sendBody(
    req,
    res,
    code,
    {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Ext": ".json",
    },
    JSON.stringify(body),
  );
}

async function serveStatic(req, reqPath, res) {
  let rel = decodeURIComponent(reqPath.split("?")[0]);
  if (rel === "/install") {
    res.writeHead(302, { Location: "/#/install" });
    res.end();
    return;
  }
  if (rel === "/laptop" || rel === "/windows") {
    res.writeHead(302, { Location: "/#/install?platform=laptop" });
    res.end();
    return;
  }
  if (rel === "/monoblock" || rel === "/terminal/download") {
    res.writeHead(302, { Location: "/#/install?platform=monoblock" });
    res.end();
    return;
  }
  if (rel === "/android") {
    res.writeHead(302, { Location: "/#/install?platform=android" });
    res.end();
    return;
  }
  if (rel === "/customer" || rel === "/terminal/customer") {
    res.writeHead(302, { Location: "/#/customer" });
    res.end();
    return;
  }
  if (rel === "/" || rel === "") rel = "/index.html";
  if (rel.startsWith("/downloads/")) {
    const fname = path.basename(rel);
    const localCandidate = path.join(DIST, "downloads", fname);
    try {
      const st = await fs.stat(localCandidate);
      if (st.isFile()) {
        const ext = path.extname(fname).toLowerCase();
        const data = await fs.readFile(localCandidate);
        res.writeHead(200, {
          ...CORS_HEADERS,
          "Content-Type": MIME[ext] || "application/octet-stream",
          "Content-Length": String(st.size),
          "Content-Disposition": `attachment; filename="${fname}"`,
          "Cache-Control": "no-cache",
        });
        res.end(data);
        return;
      }
    } catch {
      /* redirect to Amvera/GitHub release download */
    }
    res.writeHead(302, {
      ...CORS_HEADERS,
      Location: `https://bobojon-koujikin.mia0.amvera.tech/downloads/${encodeURIComponent(fname)}`,
    });
    res.end();
    return;
  }
  const filePath = path.normalize(path.join(DIST, rel));
  if (!filePath.startsWith(DIST)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    await sendBody(
      req,
      res,
      200,
      {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=86400",
        "X-Ext": ext,
      },
      data,
    );
  } catch {
    try {
      const html = await fs.readFile(path.join(DIST, "index.html"));
      await sendBody(
        req,
        res,
        200,
        {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
          "X-Ext": ".html",
        },
        html,
      );
    } catch {
      res.writeHead(404);
      res.end("Not found — UI not built");
    }
  }
}

function activateServerNetworking(shopName = "Бобочон") {
  const lanUrl = preferredLanUrl();
  startAutoPortMap({ port: PORT }).catch(() => {});
  startCloudflareTunnel({
    port: PORT,
    onUrl: async (tunnelUrl) => {
      const netSt = buildNetworkStatus(PORT);
      await writeMode({
        isShopServer: true,
        lanUrl,
        tunnelUrl,
        wanUrl: netSt.wanUrl || null,
        shopName,
      });
      await publishTunnelUrl(tunnelUrl, {
        lanUrl,
        wanUrl: netSt.wanUrl || null,
        lanAddresses: lanAddresses(),
        shopName,
        forceNtfy: true,
      });
    },
  }).catch(() => {});
  // Сразу публикуем также LAN-адрес, пока туннель ещё поднимается
  publishTunnelUrl(getTunnelState().tunnelUrl, {
    lanUrl,
    lanAddresses: lanAddresses(),
    shopName,
    forceNtfy: true,
  }).catch(() => {});
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    await sendJson(req, res, 204, {});
    return;
  }

  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  const mode = await readMode();
  const lanUrl = preferredLanUrl();
  const tunnel = getTunnelState();
  const netSt = buildNetworkStatus(PORT);
  const activeTunnelUrl = tunnel.tunnelUrl || mode.tunnelUrl || null;
  const serverRedirect = mode.isShopServer
    ? {
        lanServerUrl: activeTunnelUrl || netSt.wanUrl || lanUrl,
        tunnelUrl: activeTunnelUrl,
        lanUrl,
        wanUrl: netSt.wanUrl || null,
        lanAddresses: lanAddresses(),
        shopName: mode.shopName || "Бобочон",
        switchedAt: mode.updatedAt || Date.now(),
      }
    : null;

  if (req.method === "GET" && url.pathname === "/health") {
    await sendJson(req, res, 200, {
      ok: true,
      app: "bobojon",
      port: PORT,
      lanUrl,
      tunnelUrl: activeTunnelUrl,
      wanUrl: netSt.wanUrl || null,
      lanAddresses: lanAddresses(),
      isShopServer: !!mode.isShopServer,
      serverRedirect,
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/system/network-status") {
    if (url.searchParams.get("refresh") === "1") {
      startAutoPortMap({ port: PORT, force: true }).catch(() => {});
    }
    if (mode.isShopServer && ["idle", "external", "stopped", "failed"].includes(netSt.tunnelStatus)) {
      startCloudflareTunnel({ port: PORT }).catch(() => {});
    }
    await sendJson(req, res, 200, {
      ok: true,
      app: "bobojon",
      isShopServer: !!mode.isShopServer,
      lanAddresses: lanAddresses(),
      ...buildNetworkStatus(PORT),
      lanUrl,
      tunnelUrl: activeTunnelUrl,
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/system/tunnel-restart") {
    restartTunnelNow("manual-ui");
    startCloudflareTunnel({ port: PORT }).catch(() => {});
    await sendJson(req, res, 200, { ok: true, ...buildNetworkStatus(PORT) });
    return;
  }

  if (req.method === "GET" && (url.pathname === "/api/system/tunnel" || url.pathname === "/discovery" || url.pathname === "/server-redirect")) {
    await sendJson(req, res, 200, {
      ok: true,
      app: "bobojon",
      syncUrl: activeTunnelUrl || lanUrl,
      tunnelUrl: activeTunnelUrl,
      lanUrl,
      wanUrl: netSt.wanUrl || null,
      lanAddresses: lanAddresses(),
      isShopServer: !!mode.isShopServer,
      shopName: mode.shopName || "Бобочон",
      redirect: serverRedirect,
      serverRedirect,
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/become-server") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    let body = {};
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      /* empty */
    }
    const shopName = body.shopName || mode.shopName || "Бобочон";
    const next = await writeMode({
      isShopServer: true,
      lanUrl,
      shopName,
    });
    activateServerNetworking(shopName);
    // Ждём до 8 секунд, если cloudflared уже успел выдать публичный https://*.trycloudflare.com
    for (let i = 0; i < 16; i++) {
      if (getTunnelState().tunnelUrl) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const curTunnel = getTunnelState().tunnelUrl || next.tunnelUrl || null;
    const curNet = buildNetworkStatus(PORT);
    await sendJson(req, res, 200, {
      ok: true,
      ...next,
      lanUrl,
      tunnelUrl: curTunnel,
      wanUrl: curNet.wanUrl || null,
      lanAddresses: lanAddresses(),
      networkStatus: curNet,
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/snapshot") {
    const snap = await readSnap();
    await sendJson(req, res, 200, { ...snap, serverRedirect });
    return;
  }

  if (req.method === "POST" && url.pathname === "/snapshot") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (raw.length > 40 * 1024 * 1024) {
      await sendJson(req, res, 413, { ok: false, error: "too large" });
      return;
    }
    try {
      const body = JSON.parse(raw || "{}");
      const current = await readSnap();
      const incomingRev = Number(body.revisedAt) || Date.now();
      const mergedPayload = mergeSnapshots(current.payload, body.payload ?? null);
      const nextRev = Math.max(current.revisedAt || 0, incomingRev, Date.now());
      await writeSnap({ revisedAt: nextRev, payload: mergedPayload });
      await sendJson(req, res, 200, { ok: true, revisedAt: nextRev, payload: mergedPayload, serverRedirect });
    } catch (e) {
      await sendJson(req, res, 400, { ok: false, error: String(e) });
    }
    return;
  }

  await serveStatic(req, url.pathname, res);
});

await ensure();
server.listen(PORT, "0.0.0.0", async () => {
  const mode = await readMode();
  console.log(`bobojon server :${PORT} dist=${DIST} lan=${preferredLanUrl()} isShopServer=${!!mode.isShopServer}`);
  if (mode.isShopServer || process.env.BOBOJON_FORCE_SERVER === "1") {
    if (!mode.isShopServer) {
      await writeMode({ isShopServer: true, lanUrl: preferredLanUrl(), shopName: "Бобочон" });
    }
    activateServerNetworking(mode.shopName || "Бобочон");
  }
});
