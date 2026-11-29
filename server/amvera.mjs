/**
 * Amvera: SPA (dist) + sync snapshot API + tunnel registry (как в «Шины») + server-redirect + /downloads.
 * Env: PORT, BOBOJON_DATA_DIR (default /data)
 */
import http from "node:http";
import fs from "node:fs/promises";
import fssync from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { getRegisteredTunnel, registerTunnelUrl } from "./tunnelPublish.mjs";

const gzip = promisify(zlib.gzip);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const PORT = Number(process.env.PORT) || 80;
const DATA_DIR = process.env.BOBOJON_DATA_DIR || "/data";
process.env.BOBOJON_DATA_DIR = DATA_DIR;

const SNAPSHOT = path.join(DATA_DIR, "snapshot.json");
const REDIRECT_FILE = path.join(DATA_DIR, "server-redirect.json");
const DATA_DOWNLOADS = path.join(DATA_DIR, "downloads");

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
  ".zip": "application/zip",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
};

const COMPRESSIBLE = new Set([".html", ".js", ".css", ".json", ".svg", ".txt", ".webmanifest"]);

function recTime(item) {
  if (!item || typeof item !== "object") return 0;
  const raw = Number(item.closedAt || item.updatedAt || item.revisedAt || item.createdAt || 0);
  if (raw >= 1795800000000 && raw <= 1795900000000) return 1700000000000;
  return raw;
}

function hasReplacementChar(s) {
  return typeof s === "string" && s.includes("\uFFFD");
}

function repairUnit(u, fallback = "штук") {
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

function sanitizeProduct(p) {
  if (!p || typeof p !== "object") return null;
  const name = String(p.name || "").trim();
  if (!name || hasReplacementChar(name)) return null;
  const unitHadCorrupt = hasReplacementChar(p.unit) || hasReplacementChar(p.saleUnit);
  const unit = repairUnit(p.unit, "штук");
  const saleUnit = p.saleUnit ? repairUnit(p.saleUnit, unit) : undefined;
  const createdAt = recTime({ createdAt: p.createdAt }) || 1700000000000;
  let updatedAt = recTime({ updatedAt: p.updatedAt }) || createdAt;
  if (unitHadCorrupt) {
    updatedAt = Math.max(updatedAt, Date.now());
  }
  return {
    ...p,
    name,
    unit,
    ...(saleUnit ? { saleUnit } : {}),
    createdAt,
    updatedAt,
  };
}

async function readBodyUtf8(req, maxBytes = 40 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      const err = new Error("too large");
      err.code = 413;
      throw err;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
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

function mergePartners(a = [], b = []) {
  const byKey = new Map();
  for (const p of [...a, ...b]) {
    if (!p || typeof p !== "object") continue;
    if (hasReplacementChar(p.name)) continue;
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
  if (!base && !incoming) return null;
  const b = base || {};
  const inc = incoming || {};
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

async function ensure() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(DATA_DOWNLOADS, { recursive: true }).catch(() => undefined);
  try {
    await fs.access(SNAPSHOT);
  } catch {
    await fs.writeFile(SNAPSHOT, JSON.stringify({ revisedAt: 0, payload: null }, null, 2));
  }
}

async function readSnap() {
  await ensure();
  const snap = JSON.parse(await fs.readFile(SNAPSHOT, "utf8"));
  if (snap?.payload?.products) {
    const beforeLen = snap.payload.products.length;
    const hadCorrupt = snap.payload.products.some(
      (p) => hasReplacementChar(p?.name) || hasReplacementChar(p?.unit) || hasReplacementChar(p?.saleUnit) || (p?.updatedAt >= 1795800000000 && p?.updatedAt <= 1795900000000),
    );
    if (hadCorrupt) {
      snap.payload = mergeSnapshots(null, snap.payload);
      snap.revisedAt = Date.now();
      await writeSnap(snap);
      console.log(`Cleaned snapshot products: ${beforeLen} -> ${snap.payload.products.length}`);
    }
  }
  return snap;
}

async function writeSnap(data) {
  await ensure();
  await fs.writeFile(SNAPSHOT, JSON.stringify(data, null, 2));
}

async function readRedirect() {
  let redir = null;
  try {
    redir = JSON.parse(await fs.readFile(REDIRECT_FILE, "utf8"));
  } catch {
    redir = null;
  }
  const reg = getRegisteredTunnel();
  if (reg?.url || reg?.lanUrl) {
    return {
      ...(redir || {}),
      tunnelUrl: reg.url || redir?.tunnelUrl || null,
      lanUrl: reg.lanUrl || redir?.lanUrl || null,
      wanUrl: reg.wanUrl || redir?.wanUrl || null,
      lanServerUrl: reg.url || redir?.tunnelUrl || redir?.lanServerUrl || reg.lanUrl || null,
      shopName: reg.shopName || redir?.shopName || "Бобочон",
      switchedAt: redir?.switchedAt || Date.parse(reg.updatedAt || "") || Date.now(),
    };
  }
  return redir;
}

async function writeRedirect(data) {
  await ensure();
  await fs.writeFile(REDIRECT_FILE, JSON.stringify(data, null, 2));
  return data;
}

function wantsGzip(req) {
  const ae = String(req.headers["accept-encoding"] || "");
  return /\bgzip\b/i.test(ae);
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Private-Network": "true",
};

async function sendBody(req, res, code, headers, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const ext = String(headers["X-Ext"] || "").toLowerCase();
  const { "X-Ext": _ext, ...outHeaders } = headers;
  const canGzip = COMPRESSIBLE.has(ext) || String(outHeaders["Content-Type"] || "").includes("json");
  if (canGzip && wantsGzip(req) && buf.length > 512) {
    const gz = await gzip(buf);
    res.writeHead(code, { ...CORS_HEADERS, ...outHeaders, "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
    res.end(gz);
    return;
  }
  res.writeHead(code, { ...CORS_HEADERS, ...outHeaders });
  res.end(buf);
}

function sendJson(req, res, code, body) {
  const json = JSON.stringify(body);
  return sendBody(
    req,
    res,
    code,
    {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Ext": ".json",
    },
    json,
  );
}

const GITHUB_RELEASE_BASE = "https://github.com/Koujikin711/bobojon/releases/download/v1.1.0";
const GITHUB_BASE_RUNTIME_ZIP_URL =
  "https://github.com/Koujikin711/bobojon/releases/download/v1.0.0/Bobojon-POS-Terminal-win64.zip";

function parseZipEntries(buf) {
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error("EOCD not found");
  const totalEntries = buf.readUInt16LE(eocdPos + 10);
  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);

  const entries = [];
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  while (pos < cdEnd && entries.length < totalEntries) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    const cdRecordLen = 46 + nameLen + extraLen + commentLen;
    const cdRecord = Buffer.from(buf.subarray(pos, pos + cdRecordLen));

    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const localHeaderAndDataLen = 30 + lNameLen + lExtraLen + compSize;
    const localSlice = Buffer.from(buf.subarray(localOffset, localOffset + localHeaderAndDataLen));

    // Normalize Windows backslashes (\) to ZIP standard forward slashes (/) in both headers
    for (let i = 46; i < 46 + nameLen; i++) {
      if (cdRecord[i] === 0x5c) cdRecord[i] = 0x2f;
    }
    for (let i = 30; i < 30 + lNameLen; i++) {
      if (localSlice[i] === 0x5c) localSlice[i] = 0x2f;
    }
    const normName = name.replace(/\\/g, "/");

    entries.push({ name: normName, cdRecord, localSlice });
    pos += cdRecordLen;
  }
  return entries;
}

function makeStoredEntry(name, contentBuf) {
  const nameBuf = Buffer.from(name, "utf8");
  const crc = zlib.crc32(contentBuf) >>> 0;
  const size = contentBuf.length;

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(0, 8);
  localHeader.writeUInt16LE(0, 10);
  localHeader.writeUInt16LE(0x5d7d, 12);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(size, 18);
  localHeader.writeUInt32LE(size, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);
  nameBuf.copy(localHeader, 30);

  const localSlice = Buffer.concat([localHeader, contentBuf]);

  const cdRecord = Buffer.alloc(46 + nameBuf.length);
  cdRecord.writeUInt32LE(0x02014b50, 0);
  cdRecord.writeUInt16LE(20, 4);
  cdRecord.writeUInt16LE(20, 6);
  cdRecord.writeUInt16LE(0, 8);
  cdRecord.writeUInt16LE(0, 10);
  cdRecord.writeUInt16LE(0, 12);
  cdRecord.writeUInt16LE(0x5d7d, 14);
  cdRecord.writeUInt32LE(crc, 16);
  cdRecord.writeUInt32LE(size, 20);
  cdRecord.writeUInt32LE(size, 24);
  cdRecord.writeUInt16LE(nameBuf.length, 28);
  cdRecord.writeUInt16LE(0, 30);
  cdRecord.writeUInt16LE(0, 32);
  cdRecord.writeUInt16LE(0, 34);
  cdRecord.writeUInt16LE(0, 36);
  cdRecord.writeUInt32LE(0, 38);
  cdRecord.writeUInt32LE(0, 42);
  nameBuf.copy(cdRecord, 46);

  return { name, cdRecord, localSlice };
}

const CLEAN_PE_RSRC_PATH = path.join(__dirname, "clean-pe-rsrc.bin");

function makeDeflatedEntry(name, rawBuf) {
  const nameBuf = Buffer.from(name, "utf8");
  const crc = zlib.crc32(rawBuf) >>> 0;
  const uncompSize = rawBuf.length;
  const compBuf = zlib.deflateRawSync(rawBuf, { level: 1 });
  const compSize = compBuf.length;

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(8, 8);
  localHeader.writeUInt16LE(0x4000, 10);
  localHeader.writeUInt16LE(0x5d7d, 12);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(compSize, 18);
  localHeader.writeUInt32LE(uncompSize, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);
  nameBuf.copy(localHeader, 30);

  const localSlice = Buffer.concat([localHeader, compBuf]);

  const cdRecord = Buffer.alloc(46 + nameBuf.length);
  cdRecord.writeUInt32LE(0x02014b50, 0);
  cdRecord.writeUInt16LE(0x031e, 4);
  cdRecord.writeUInt16LE(20, 6);
  cdRecord.writeUInt16LE(0, 8);
  cdRecord.writeUInt16LE(8, 10);
  cdRecord.writeUInt16LE(0x4000, 12);
  cdRecord.writeUInt16LE(0x5d7d, 14);
  cdRecord.writeUInt32LE(crc, 16);
  cdRecord.writeUInt32LE(compSize, 20);
  cdRecord.writeUInt32LE(uncompSize, 24);
  cdRecord.writeUInt16LE(nameBuf.length, 28);
  cdRecord.writeUInt16LE(0, 30);
  cdRecord.writeUInt16LE(0, 32);
  cdRecord.writeUInt16LE(0, 34);
  cdRecord.writeUInt16LE(0, 36);
  cdRecord.writeUInt32LE(0x81ff0020, 38);
  cdRecord.writeUInt32LE(0, 42);
  nameBuf.copy(cdRecord, 46);

  return { name, cdRecord, localSlice };
}

function getCleanBobojonExeEntryFromBase(baseZipBuf) {
  const baseEntries = parseZipEntries(baseZipBuf);
  const exeEntry = baseEntries.find((e) => e.name === "Bobojon.exe");
  if (!exeEntry || !fssync.existsSync(CLEAN_PE_RSRC_PATH)) return exeEntry;
  try {
    const cleanRsrc = fssync.readFileSync(CLEAN_PE_RSRC_PATH);
    const lNameLen = exeEntry.localSlice.readUInt16LE(26);
    const lExtraLen = exeEntry.localSlice.readUInt16LE(28);
    const method = exeEntry.localSlice.readUInt16LE(8);
    const compData = exeEntry.localSlice.subarray(30 + lNameLen + lExtraLen);
    const rawExe = method === 8 ? zlib.inflateRawSync(compData) : Buffer.from(compData);
    if (rawExe.length === 190557184 && cleanRsrc.length === 99336) {
      cleanRsrc.subarray(0, 4).copy(rawExe, 276);
      cleanRsrc.subarray(4, 8).copy(rawExe, 912);
      cleanRsrc.subarray(8, 8 + 99328).copy(rawExe, 189453824);
      console.log("[amvera] Applied exact ASAR PE .rsrc section to Bobojon.exe!");
      return makeDeflatedEntry("Bobojon.exe", rawExe);
    }
    if (rawExe.length === 190557184 && cleanRsrc.length === 99328) {
      rawExe[276] = 0;
      rawExe[912] = 0;
      cleanRsrc.copy(rawExe, 189453824);
      console.log("[amvera] Stripped ELECTRONASAR INTEGRITY resource from Bobojon.exe!");
      return makeDeflatedEntry("Bobojon.exe", rawExe);
    }
  } catch (e) {
    console.warn("[amvera] getCleanBobojonExeEntryFromBase warn:", e);
  }
  return exeEntry;
}

function buildMergedZip(baseZipBuf, patchZipBuf, mode, cleanExeEntry = null) {
  const baseEntries = parseZipEntries(baseZipBuf);
  const patchEntries = parseZipEntries(patchZipBuf);
  const patchNames = new Set(patchEntries.map((e) => e.name));

  const kept = [];
  for (const e of baseEntries) {
    const norm = e.name.replace(/\\/g, "/");
    const low = norm.toLowerCase();
    if (
      low === "resources/app.asar" ||
      (low.endsWith("/app.asar") && !low.endsWith("default_app.asar")) ||
      low.startsWith("resources/app.asar.unpacked/") ||
      low.startsWith("resources/app/") ||
      low.startsWith("resources/dist/") ||
      low.startsWith("resources/server/") ||
      low.endsWith("bobojon-mode.json") ||
      low.endsWith("app-mode.json") ||
      low.endsWith(".cmd") ||
      /[^\x00-\x7f]/.test(norm) ||
      patchNames.has(norm)
    ) {
      continue;
    }
    if (norm === "Bobojon.exe" && cleanExeEntry) {
      kept.push({
        name: "Bobojon.exe",
        cdRecord: Buffer.from(cleanExeEntry.cdRecord),
        localSlice: cleanExeEntry.localSlice,
      });
      continue;
    }
    kept.push(e);
  }
  for (const e of patchEntries) {
    if (
      e.name === "resources/app-mode.json" ||
      e.name === "resources/app/electron/app-mode.json" ||
      e.name.endsWith(".cmd")
    ) {
      continue;
    }
    kept.push({ name: e.name, cdRecord: Buffer.from(e.cdRecord), localSlice: e.localSlice });
  }
  const appModeVal = mode === "pos" ? "monoblock" : "laptop";
  const modeJson = Buffer.from(JSON.stringify({ appMode: appModeVal, mode: appModeVal }) + "\n", "utf8");
  kept.push(makeStoredEntry("resources/app-mode.json", modeJson));

  const localChunks = [];
  const cdChunks = [];
  let offset = 0;
  for (const e of kept) {
    const cd = Buffer.from(e.cdRecord);
    const isDir = e.name.endsWith("/");
    cd.writeUInt32LE(isDir ? 0x41ed0010 : 0x81ff0020, 38);
    cd.writeUInt32LE(offset, 42);
    localChunks.push(e.localSlice);
    cdChunks.push(cd);
    offset += e.localSlice.length;
  }
  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(kept.length, 8);
  eocd.writeUInt16LE(kept.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

const SETUP_RELEASE_TAG = "v1.1.0";
const SETUP_MARKER_VERSION = "v6";
const SETUP_MIN_BYTES = 50_000_000;
const setupDownloads = new Map();

/**
 * Самораспаковывающиеся NSIS-установщики собираются локально и лежат в GitHub Release.
 * Amvera только стримит их в /data/downloads (0 МБ в куче, makensis и /tmp не используются).
 */
function ensureSetupExeOnDisk(exeName) {
  const running = setupDownloads.get(exeName);
  if (running) return running;
  const p = (async () => {
    const dest = path.join(DATA_DOWNLOADS, exeName);
    const marker = path.join(DATA_DOWNLOADS, `.setup-${SETUP_MARKER_VERSION}-${exeName}`);
    try {
      await fs.mkdir(DATA_DOWNLOADS, { recursive: true });
      const st = await fs.stat(dest).catch(() => null);
      if (st && st.isFile() && st.size > SETUP_MIN_BYTES && fssync.existsSync(marker)) {
        return { ok: true, cached: true, size: st.size };
      }
      const url = `https://github.com/Koujikin711/bobojon/releases/download/${SETUP_RELEASE_TAG}/${exeName}`;
      console.log(`[amvera] Streaming ${exeName} from GitHub CDN to ${dest}...`);
      const resp = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(10 * 60 * 1000) });
      if (!resp.ok || !resp.body) throw new Error(`${exeName} HTTP ${resp.status}`);
      const tmp = `${dest}.tmp`;
      await pipeline(Readable.fromWeb(resp.body), fssync.createWriteStream(tmp));
      const tst = await fs.stat(tmp);
      if (tst.size <= SETUP_MIN_BYTES) {
        await fs.rm(tmp, { force: true });
        throw new Error(`${exeName} too small: ${tst.size}`);
      }
      await fs.rename(tmp, dest);
      await fs.writeFile(marker, new Date().toISOString(), "utf8");
      console.log(`[amvera] ${exeName} ready (${tst.size} bytes)`);
      return { ok: true, cached: false, size: tst.size };
    } catch (e) {
      console.error(`[amvera] ensureSetupExeOnDisk(${exeName}) error:`, e);
      return { ok: false, error: String(e) };
    } finally {
      setupDownloads.delete(exeName);
    }
  })();
  setupDownloads.set(exeName, p);
  return p;
}

let zipBuildPromise = null;

async function ensurePatchedWindowsZipsOnDisk() {
  if (zipBuildPromise) return zipBuildPromise;
  zipBuildPromise = (async () => {
    try {
      await fs.mkdir(DATA_DOWNLOADS, { recursive: true });
      const distDl = path.join(DIST, "downloads");
      for (const f of [
        "Bobojon-App-Update.zip",
        "Bobojon-Laptop.cmd",
        "Bobojon-POS.cmd",
        "Install-Bobojon-Windows.cmd",
        "Install-Bobojon-POS.cmd",
        "Install-Bobojon.cmd",
      ]) {
        const src = path.join(distDl, f);
        if (fssync.existsSync(src)) {
          await fs.copyFile(src, path.join(DATA_DOWNLOADS, f));
        }
      }
      const patchPath = path.join(DATA_DOWNLOADS, "Bobojon-App-Update.zip");
      if (!fssync.existsSync(patchPath)) return { ok: false, reason: "no Bobojon-App-Update.zip" };
      const patchBuf = await fs.readFile(patchPath);
      const rsrcBuf = fssync.existsSync(CLEAN_PE_RSRC_PATH) ? fssync.readFileSync(CLEAN_PE_RSRC_PATH) : Buffer.alloc(0);
      const crc = `asar-pe-v4-${zlib.crc32(patchBuf) >>> 0}-${zlib.crc32(rsrcBuf) >>> 0}`;
      const crcFile = path.join(DATA_DOWNLOADS, ".patch-crc-v4");
      const laptopZip = path.join(DATA_DOWNLOADS, "Bobojon-Windows-Laptop-win64.zip");
      const posZip = path.join(DATA_DOWNLOADS, "Bobojon-POS-Terminal-win64.zip");
      const winZip = path.join(DATA_DOWNLOADS, "Bobojon-Windows.zip");

      const prevCrc = fssync.existsSync(crcFile) ? (await fs.readFile(crcFile, "utf8")).trim() : "";
      if (
        prevCrc === crc &&
        fssync.existsSync(laptopZip) &&
        fssync.statSync(laptopZip).size > 80_000_000 &&
        fssync.existsSync(posZip) &&
        fssync.statSync(posZip).size > 80_000_000
      ) {
        return { ok: true, cached: true, crc };
      }

      const baseCache = path.join(DATA_DOWNLOADS, "base-runtime-v100.zip");
      let baseBuf;
      if (fssync.existsSync(baseCache) && fssync.statSync(baseCache).size > 80_000_000) {
        baseBuf = await fs.readFile(baseCache);
      } else {
        console.log("[amvera] Downloading base runtime zip from GitHub CDN...");
        const resp = await fetch(GITHUB_BASE_RUNTIME_ZIP_URL, { redirect: "follow" });
        if (!resp.ok) throw new Error(`Base zip HTTP ${resp.status}`);
        const tmpBase = `${baseCache}.tmp`;
        await pipeline(Readable.fromWeb(resp.body), fssync.createWriteStream(tmpBase));
        await fs.rename(tmpBase, baseCache);
        baseBuf = await fs.readFile(baseCache);
      }

      console.log("[amvera] Merging Bobojon-App-Update.zip (asar: true) + Bobojon.exe into Windows Laptop & POS zips...");
      const cleanExeEntry = getCleanBobojonExeEntryFromBase(baseBuf);
      // Буферы освобождаем по одному: в куче одновременно не более base + один merged ZIP.
      let laptopBuf = buildMergedZip(baseBuf, patchBuf, "laptop", cleanExeEntry);
      const laptopSize = laptopBuf.length;
      await fs.writeFile(laptopZip, laptopBuf);
      laptopBuf = null;
      await fs.copyFile(laptopZip, winZip);

      let posBuf = buildMergedZip(baseBuf, patchBuf, "pos", cleanExeEntry);
      const posSize = posBuf.length;
      await fs.writeFile(posZip, posBuf);
      posBuf = null;
      baseBuf = null;
      await fs.writeFile(crcFile, crc, "utf8");
      console.log(`[amvera] Patched Windows zips ready: laptop=${laptopSize}, pos=${posSize}`);

      return { ok: true, cached: false, crc, laptopSize, posSize };
    } catch (e) {
      console.error("[amvera] ensurePatchedWindowsZipsOnDisk error:", e);
      return { ok: false, error: String(e) };
    } finally {
      zipBuildPromise = null;
    }
  })();
  return zipBuildPromise;
}

function makeZipFromEntries(entries) {
  const localChunks = [];
  const cdChunks = [];
  let offset = 0;
  for (const e of entries) {
    const cd = Buffer.from(e.cdRecord);
    cd.writeUInt32LE(offset, 42);
    localChunks.push(e.localSlice);
    cdChunks.push(cd);
    offset += e.localSlice.length;
  }
  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

const setupZipBuilds = new Map();

/** ZIP из ровно одного самораспаковывающегося .exe; кэш лежит на /data, пересоздаётся при обновлении .exe. */
function ensureSetupZipCache(exeName) {
  const running = setupZipBuilds.get(exeName);
  if (running) return running;
  const p = (async () => {
    const exePath = path.join(DATA_DOWNLOADS, exeName);
    const cachePath = path.join(DATA_DOWNLOADS, `.cache-${exeName.replace(/\.exe$/, ".zip")}`);
    try {
      const st = await fs.stat(exePath);
      const zst = await fs.stat(cachePath).catch(() => null);
      if (!zst || zst.mtimeMs < st.mtimeMs || zst.size < 1000) {
        let exeBuf = await fs.readFile(exePath);
        const nameBuf = Buffer.from(exeName, "utf8");
        const crc = zlib.crc32(exeBuf) >>> 0;
        const size = exeBuf.length;

        const localHeader = Buffer.alloc(30 + nameBuf.length);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4);
        localHeader.writeUInt16LE(0, 6);
        localHeader.writeUInt16LE(0, 8);
        localHeader.writeUInt16LE(0, 10);
        localHeader.writeUInt16LE(0x5d7d, 12);
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(size, 18);
        localHeader.writeUInt32LE(size, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);
        nameBuf.copy(localHeader, 30);

        const cdRecord = Buffer.alloc(46 + nameBuf.length);
        cdRecord.writeUInt32LE(0x02014b50, 0);
        cdRecord.writeUInt16LE(20, 4);
        cdRecord.writeUInt16LE(20, 6);
        cdRecord.writeUInt16LE(0, 8);
        cdRecord.writeUInt16LE(0, 10);
        cdRecord.writeUInt16LE(0, 12);
        cdRecord.writeUInt16LE(0x5d7d, 14);
        cdRecord.writeUInt32LE(crc, 16);
        cdRecord.writeUInt32LE(size, 20);
        cdRecord.writeUInt32LE(size, 24);
        cdRecord.writeUInt16LE(nameBuf.length, 28);
        cdRecord.writeUInt16LE(0, 30);
        cdRecord.writeUInt16LE(0, 32);
        cdRecord.writeUInt16LE(0, 34);
        cdRecord.writeUInt16LE(0, 36);
        cdRecord.writeUInt32LE(0x81ff0020, 38);
        cdRecord.writeUInt32LE(0, 42);
        nameBuf.copy(cdRecord, 46);

        const cdOffset = localHeader.length + size;
        const eocd = Buffer.alloc(22);
        eocd.writeUInt32LE(0x06054b50, 0);
        eocd.writeUInt16LE(0, 4);
        eocd.writeUInt16LE(0, 6);
        eocd.writeUInt16LE(1, 8);
        eocd.writeUInt16LE(1, 10);
        eocd.writeUInt32LE(cdRecord.length, 12);
        eocd.writeUInt32LE(cdOffset, 16);
        eocd.writeUInt16LE(0, 20);

        const tmpPath = `${cachePath}.tmp`;
        const fh = await fs.open(tmpPath, "w");
        try {
          await fh.write(localHeader);
          await fh.write(exeBuf);
          exeBuf = null;
          await fh.write(cdRecord);
          await fh.write(eocd);
        } finally {
          await fh.close();
        }
        await fs.rename(tmpPath, cachePath);
      }
      return cachePath;
    } finally {
      setupZipBuilds.delete(exeName);
    }
  })();
  setupZipBuilds.set(exeName, p);
  return p;
}

async function serveStatic(req, reqPath, res) {
  let rel = decodeURIComponent(reqPath.split("?")[0]);
  if (rel === "/install") {
    res.writeHead(302, { Location: "/#/install", "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (rel === "/laptop" || rel === "/windows") {
    res.writeHead(302, { Location: "/#/install?platform=laptop", "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (rel === "/monoblock" || rel === "/pos-download" || rel === "/terminal/download") {
    res.writeHead(302, { Location: "/#/install?platform=monoblock", "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (rel === "/android" || rel === "/apk") {
    res.writeHead(302, { Location: "/#/install?platform=android", "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (rel === "/customer" || rel === "/terminal/customer") {
    res.writeHead(302, { Location: "/#/customer", "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (rel === "/" || rel === "") rel = "/index.html";

  // Короткие прямые ссылки (не обрезаются в WhatsApp/Telegram через "...").
  // Самораспаковывающиеся NSIS-установщики (один .exe со всеми файлами внутри) стримятся из GitHub Release
  // в /data/downloads (ensureSetupExeOnDisk). /nb.exe, /pos.exe и /nb.zip, /pos.zip (в ZIP ровно один .exe)
  // работают даже при двойном клике внутри нераспакованного ZIP в проводнике Windows.
  const LAPTOP_EXE = "Bobojon-Laptop-Setup.exe";
  const POS_EXE = "Bobojon-POS-Setup.exe";
  const SETUP_KIND =
    rel === "/nb.exe" ||
    rel === "/nb-setup.exe" ||
    rel === "/laptop.exe" ||
    rel === "/downloads/Bobojon-Laptop-Setup.exe" ||
    rel === "/downloads/Bobojon-Laptop.exe" ||
    rel === "/downloads/Bobojon.exe" ||
    rel === "/downloads/Bobojon-Windows.exe"
      ? { exe: LAPTOP_EXE, zip: null }
      : rel === "/pos.exe" ||
          rel === "/pos-setup.exe" ||
          rel === "/monoblock.exe" ||
          rel === "/downloads/Bobojon-POS-Setup.exe" ||
          rel === "/downloads/Bobojon-POS.exe"
        ? { exe: POS_EXE, zip: null }
        : rel === "/nb.zip" ||
            rel === "/laptop.zip" ||
            rel === "/downloads/Bobojon-Windows-Laptop-win64.zip" ||
            rel === "/downloads/Bobojon-Windows.zip"
          ? { exe: LAPTOP_EXE, zip: "Bobojon-Windows-Laptop-win64.zip" }
          : rel === "/pos.zip" || rel === "/monoblock.zip" || rel === "/downloads/Bobojon-POS-Terminal-win64.zip"
            ? { exe: POS_EXE, zip: "Bobojon-POS-Terminal-win64.zip" }
            : rel === "/nb-setup.zip" || rel === "/downloads/Bobojon-Laptop-Setup.zip"
              ? { exe: LAPTOP_EXE, zip: "Bobojon-Laptop-Setup.zip" }
              : rel === "/pos-setup.zip" || rel === "/downloads/Bobojon-POS-Setup.zip"
                ? { exe: POS_EXE, zip: "Bobojon-POS-Setup.zip" }
                : null;
  if (SETUP_KIND) {
    const exePath = path.join(DATA_DOWNLOADS, SETUP_KIND.exe);
    let st = await fs.stat(exePath).catch(() => null);
    if (!st || !st.isFile() || st.size <= SETUP_MIN_BYTES) {
      await ensureSetupExeOnDisk(SETUP_KIND.exe);
      st = await fs.stat(exePath).catch(() => null);
    }
    if (st && st.isFile() && st.size > SETUP_MIN_BYTES) {
      let filePath = exePath;
      let outName = SETUP_KIND.exe;
      let outSize = st.size;
      let ctype = "application/vnd.microsoft.portable-executable";
      if (SETUP_KIND.zip) {
        outName = SETUP_KIND.zip;
        filePath = await ensureSetupZipCache(SETUP_KIND.exe);
        outSize = (await fs.stat(filePath)).size;
        ctype = "application/zip";
      }
      res.writeHead(200, {
        ...CORS_HEADERS,
        "Content-Type": ctype,
        "Content-Length": String(outSize),
        "Content-Disposition": `attachment; filename="${outName}"`,
        "Cache-Control": "no-store",
      });
      if (req.method === "HEAD") res.end();
      else fssync.createReadStream(filePath).pipe(res);
      return;
    }
  }

  if (rel === "/nb.zip" || rel === "/laptop.zip") {
    rel = "/downloads/Bobojon-Windows-Laptop-win64.zip";
  } else if (rel === "/pos.zip" || rel === "/monoblock.zip") {
    rel = "/downloads/Bobojon-POS-Terminal-win64.zip";
  } else if (rel === "/nb-setup.zip" || rel === "/downloads/Bobojon-Laptop-Setup.zip") {
    const cmdPath = path.join(DIST, "downloads", "Bobojon-Laptop.cmd");
    const cmdBuf = await fs.readFile(cmdPath);
    const zipBuf = makeZipFromEntries([
      makeStoredEntry("Start-Bobojon-Laptop.cmd", cmdBuf),
      makeStoredEntry("Bobojon-Laptop.cmd", cmdBuf),
    ]);
    res.writeHead(200, {
      ...CORS_HEADERS,
      "Content-Type": "application/zip",
      "Content-Length": String(zipBuf.length),
      "Content-Disposition": 'attachment; filename="Bobojon-Laptop-Setup.zip"',
      "Cache-Control": "no-store",
    });
    res.end(req.method === "HEAD" ? undefined : zipBuf);
    return;
  } else if (rel === "/pos-setup.zip" || rel === "/downloads/Bobojon-POS-Setup.zip") {
    const cmdPath = path.join(DIST, "downloads", "Bobojon-POS.cmd");
    const cmdBuf = await fs.readFile(cmdPath);
    const zipBuf = makeZipFromEntries([
      makeStoredEntry("Start-Bobojon-POS.cmd", cmdBuf),
      makeStoredEntry("Bobojon-POS.cmd", cmdBuf),
    ]);
    res.writeHead(200, {
      ...CORS_HEADERS,
      "Content-Type": "application/zip",
      "Content-Length": String(zipBuf.length),
      "Content-Disposition": 'attachment; filename="Bobojon-POS-Setup.zip"',
      "Cache-Control": "no-store",
    });
    res.end(req.method === "HEAD" ? undefined : zipBuf);
    return;
  } else if (rel === "/app.apk" || rel === "/bobojon.apk") {
    rel = "/downloads/Bobojon.apk";
  }

  if (rel.startsWith("/downloads/")) {
    const rawName = path.basename(rel);
    const lowRaw = rawName.toLowerCase();
    const fname =
      rawName === "Bobojon-Windows.zip" ||
      rawName === "Bobojon.exe" ||
      rawName === "Bobojon-Windows.exe" ||
      rawName === "Bobojon-Laptop.exe" ||
      (lowRaw.includes("aptop") && lowRaw.endsWith(".zip"))
        ? "Bobojon-Windows-Laptop-win64.zip"
        : rawName === "Bobojon-POS.exe" || (lowRaw.includes("minal") && lowRaw.endsWith(".zip"))
          ? "Bobojon-POS-Terminal-win64.zip"
          : lowRaw.includes("aptop") && lowRaw.endsWith(".cmd")
            ? "Bobojon-Laptop.cmd"
            : lowRaw.includes("pos") && lowRaw.endsWith(".cmd")
              ? "Bobojon-POS.cmd"
              : rawName;
    if (fname === "Bobojon-Windows-Laptop-win64.zip" || fname === "Bobojon-POS-Terminal-win64.zip") {
      await ensurePatchedWindowsZipsOnDisk();
    }
    for (const candidate of [
      path.join(DATA_DOWNLOADS, fname),
      path.join(DIST, "downloads", fname),
      path.join(__dirname, "..", "public", "downloads", fname),
    ]) {
      try {
        const st = await fs.stat(candidate);
        if (st.isFile() && st.size > 0) {
          const ext = path.extname(fname).toLowerCase();
          res.writeHead(200, {
            ...CORS_HEADERS,
            "Content-Type": MIME[ext] || "application/octet-stream",
            "Content-Length": String(st.size),
            "Content-Disposition": `attachment; filename="${fname}"`,
            "Cache-Control": "no-store",
          });
          if (req.method === "HEAD") {
            res.end();
          } else {
            fssync.createReadStream(candidate).pipe(res);
          }
          return;
        }
      } catch {
        /* try next */
      }
    }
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
        "Cache-Control":
          ext === ".html" || rel === "/sw.js" || rel === "/manifest.webmanifest"
            ? "no-store"
            : "public, max-age=86400",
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
      res.end("Not found — run build first");
    }
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    await sendJson(req, res, 204, {});
    return;
  }

  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);

  if (req.method === "GET" && url.pathname === "/health") {
    const serverRedirect = await readRedirect();
    await sendJson(req, res, 200, { ok: true, app: "bobojon", port: PORT, gzip: true, v: 6, serverRedirect });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/system/tunnel-register") {
    let body = {};
    try {
      const raw = await readBodyUtf8(req, 1024 * 1024);
      body = JSON.parse(raw || "{}");
    } catch {
      /* ignore */
    }
    const out = await registerTunnelUrl(body);
    await sendJson(req, res, out.status, out.body);
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/system/tunnel") {
    const reg = getRegisteredTunnel();
    const redir = await readRedirect();
    await sendJson(req, res, 200, {
      ok: true,
      app: "bobojon",
      tunnelUrl: reg?.url || redir?.tunnelUrl || null,
      lanUrl: reg?.lanUrl || redir?.lanUrl || redir?.lanServerUrl || null,
      wanUrl: reg?.wanUrl || redir?.wanUrl || null,
      registeredUrl: reg?.url || null,
      registeredAgeSec: reg?.ageSec ?? null,
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/go") {
    const reg = getRegisteredTunnel();
    const redir = await readRedirect();
    const target = reg?.url || redir?.tunnelUrl || redir?.lanServerUrl;
    if (target) {
      res.writeHead(302, { Location: target, "Cache-Control": "no-store" });
      res.end();
      return;
    }
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(
      '<!doctype html><meta charset="utf-8"><title>Бобочон</title><body style="font-family:sans-serif;padding:24px"><h2>Сервер на ноутбуке владельца ещё не запущен</h2><p>Войдите под паролем владельца (director) на ноутбуке Windows и нажмите «Сделать сервером».</p></body>',
    );
    return;
  }

  if (req.method === "GET" && url.pathname === "/server-redirect") {
    const redirect = await readRedirect();
    await sendJson(req, res, 200, { ok: true, redirect, serverRedirect: redirect });
    return;
  }

  if (req.method === "PUT" && url.pathname.startsWith("/downloads/")) {
    const fname = path.basename(url.pathname).replace(/[^\w.\-]+/g, "_");
    const target = path.join(DATA_DOWNLOADS, fname);
    const append = url.searchParams.get("append") === "1";
    await fs.mkdir(DATA_DOWNLOADS, { recursive: true });
    await new Promise((resolve, reject) => {
      const ws = fssync.createWriteStream(target, { flags: append ? "a" : "w" });
      req.pipe(ws);
      ws.on("finish", resolve);
      ws.on("error", reject);
    });
    const st = await fs.stat(target);
    await sendJson(req, res, 200, { ok: true, file: fname, size: st.size, append });
    return;
  }

  if (req.method === "POST" && url.pathname === "/server-redirect") {
    try {
      const raw = await readBodyUtf8(req, 1024 * 1024);
      const body = JSON.parse(raw || "{}");
      const prev = (await readRedirect()) || {};
      const saved = await writeRedirect({
        ...prev,
        lanServerUrl: String(body.lanServerUrl || body.tunnelUrl || body.lanUrl || prev.lanServerUrl || "").trim().replace(/\/$/, ""),
        tunnelUrl: String(body.tunnelUrl || prev.tunnelUrl || "").trim().replace(/\/$/, "") || null,
        lanUrl: String(body.lanUrl || prev.lanUrl || "").trim().replace(/\/$/, "") || null,
        wanUrl: String(body.wanUrl || prev.wanUrl || "").trim().replace(/\/$/, "") || null,
        lanAddresses: Array.isArray(body.lanAddresses) ? body.lanAddresses : prev.lanAddresses || [],
        shopName: body.shopName || prev.shopName || "Бобочон",
        switchedAt: Number(body.switchedAt) || Date.now(),
      });
      await sendJson(req, res, 200, { ok: true, redirect: saved, serverRedirect: saved });
    } catch (e) {
      await sendJson(req, res, 400, { ok: false, error: String(e) });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/snapshot") {
    const snap = await readSnap();
    const serverRedirect = await readRedirect();
    await sendJson(req, res, 200, { ...snap, serverRedirect });
    return;
  }

  if (req.method === "POST" && url.pathname === "/snapshot") {
    try {
      const raw = await readBodyUtf8(req, 40 * 1024 * 1024);
      const body = JSON.parse(raw || "{}");
      const current = await readSnap();
      const incomingRev = Number(body.revisedAt) || Date.now();
      const rawIncomingProducts = Array.isArray(body.payload?.products) ? body.payload.products : [];
      const tombstones = [];
      for (const p of rawIncomingProducts) {
        if (p && typeof p === "object" && hasReplacementChar(p.name) && p.active !== false) {
          tombstones.push({
            ...p,
            active: false,
            qtyWarehouse: 0,
            qtyShop: 0,
            updatedAt: 9999999999999,
          });
        }
      }
      const cleanedIncoming = body.payload ? mergeSnapshots(null, body.payload) : null;
      const mergedPayload = mergeSnapshots(current.payload, cleanedIncoming);
      const nextRev = Math.max(current.revisedAt || 0, incomingRev, Date.now());
      await writeSnap({ revisedAt: nextRev, payload: mergedPayload });
      const responsePayload =
        tombstones.length > 0 && mergedPayload
          ? { ...mergedPayload, products: [...(mergedPayload.products || []), ...tombstones] }
          : mergedPayload;
      const serverRedirect = await readRedirect();
      await sendJson(req, res, 200, { ok: true, revisedAt: nextRev, payload: responsePayload, serverRedirect });
    } catch (e) {
      const code = e?.code === 413 ? 413 : 400;
      await sendJson(req, res, code, { ok: false, error: String(e) });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/admin/sync-github-release") {
    try {
      const raw = await readBodyUtf8(req, 1024 * 1024);
      const body = JSON.parse(raw || "{}");
      const token = String(body.token || "").trim();
      const tags = Array.isArray(body.tags) && body.tags.length ? body.tags : ["v1.1.0", "v1.0.0"];
      const buildStatus = await ensurePatchedWindowsZipsOnDisk();
      if (!token) {
        await sendJson(req, res, 200, { ok: true, buildStatus, uploaded: [] });
        return;
      }
      const filesToUpload = [
        "Bobojon-Windows-Laptop-win64.zip",
        "Bobojon-POS-Terminal-win64.zip",
        "Bobojon-Windows.zip",
        "Bobojon-App-Update.zip",
        "Bobojon-Laptop.cmd",
        "Bobojon-POS.cmd",
        "Install-Bobojon-Windows.cmd",
        "Install-Bobojon-POS.cmd",
        "Install-Bobojon.cmd",
      ];
      const uploaded = [];
      for (const tag of tags) {
        const relResp = await fetch(`https://api.github.com/repos/Koujikin711/bobojon/releases/tags/${tag}`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "bobojon-amvera",
          },
        });
        if (!relResp.ok) {
          uploaded.push({ tag, error: `release fetch HTTP ${relResp.status}` });
          continue;
        }
        const release = await relResp.json();
        const existingAssets = Array.isArray(release.assets) ? release.assets : [];
        for (const fname of filesToUpload) {
          const fpath = path.join(DATA_DOWNLOADS, fname);
          if (!fssync.existsSync(fpath)) continue;
          const prevAsset = existingAssets.find((a) => a.name === fname);
          if (prevAsset) {
            await fetch(`https://api.github.com/repos/Koujikin711/bobojon/releases/assets/${prevAsset.id}`, {
              method: "DELETE",
              headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
                "User-Agent": "bobojon-amvera",
              },
            });
          }
          const fileBuf = await fs.readFile(fpath);
          const upResp = await fetch(
            `https://uploads.github.com/repos/Koujikin711/bobojon/releases/${release.id}/assets?name=${encodeURIComponent(fname)}`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
                "Content-Type": fname.endsWith(".zip") ? "application/zip" : "application/octet-stream",
                "Content-Length": String(fileBuf.length),
                "User-Agent": "bobojon-amvera",
              },
              body: fileBuf,
            },
          );
          uploaded.push({ tag, file: fname, status: upResp.status, size: fileBuf.length });
        }
      }
      await sendJson(req, res, 200, { ok: true, buildStatus, uploaded });
    } catch (e) {
      await sendJson(req, res, 500, { ok: false, error: String(e) });
    }
    return;
  }

  await serveStatic(req, url.pathname, res);
});

await ensure();
// Только стрим готовых установщиков из GitHub Release (без распаковки и сборки в памяти/tmp).
(async () => {
  for (const exeName of ["Bobojon-Laptop-Setup.exe", "Bobojon-POS-Setup.exe"]) {
    const r = await ensureSetupExeOnDisk(exeName);
    if (r.ok) await ensureSetupZipCache(exeName).catch((e) => console.error("[amvera] setup zip cache:", e));
  }
})().catch((e) => console.error("[amvera] background setup init:", e));
server.listen(PORT, "0.0.0.0", () => {
  console.log(`bobojon amvera on :${PORT}, data ${DATA_DIR}, gzip-v6`);
});
