/**
 * Amvera: SPA (dist) + sync snapshot API.
 * Env: PORT, BOBOJON_DATA_DIR (default /data)
 */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const gzip = promisify(zlib.gzip);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const PORT = Number(process.env.PORT) || 80;
const DATA_DIR = process.env.BOBOJON_DATA_DIR || "/data";
const SNAPSHOT = path.join(DATA_DIR, "snapshot.json");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
};

const COMPRESSIBLE = new Set([".html", ".js", ".css", ".json", ".svg", ".txt"]);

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

function wantsGzip(req) {
  const ae = String(req.headers["accept-encoding"] || "");
  return /\bgzip\b/i.test(ae);
}

async function sendBody(req, res, code, headers, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  // X-Ext already holds ".js"/".css" — path.extname(".js") is "" in Node
  const ext = String(headers["X-Ext"] || "").toLowerCase();
  const { "X-Ext": _ext, ...outHeaders } = headers;
  const canGzip = COMPRESSIBLE.has(ext) || String(outHeaders["Content-Type"] || "").includes("json");
  if (canGzip && wantsGzip(req) && buf.length > 512) {
    const gz = await gzip(buf);
    res.writeHead(code, { ...outHeaders, "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
    res.end(gz);
    return;
  }
  res.writeHead(code, outHeaders);
  res.end(buf);
}

function sendJson(req, res, code, body) {
  const json = JSON.stringify(body);
  return sendBody(req, res, code, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
    "X-Ext": ".json",
  }, json);
}

async function serveStatic(req, reqPath, res) {
  let rel = decodeURIComponent(reqPath.split("?")[0]);
  if (rel === "/" || rel === "") rel = "/index.html";
  const filePath = path.normalize(path.join(DIST, rel));
  if (!filePath.startsWith(DIST)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    await sendBody(req, res, 200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=86400",
      "X-Ext": ext,
    }, data);
  } catch {
    // SPA fallback
    try {
      const html = await fs.readFile(path.join(DIST, "index.html"));
      await sendBody(req, res, 200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
        "X-Ext": ".html",
      }, html);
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
    await sendJson(req, res, 200, { ok: true, app: "bobojon", port: PORT, gzip: true, v: 4 });
    return;
  }

  if (req.method === "GET" && url.pathname === "/snapshot") {
    await sendJson(req, res, 200, await readSnap());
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
      const incomingRev = Number(body.revisedAt) || 0;
      if (incomingRev >= (current.revisedAt || 0)) {
        await writeSnap({ revisedAt: incomingRev, payload: body.payload ?? null });
        await sendJson(req, res, 200, { ok: true, revisedAt: incomingRev });
      } else {
        await sendJson(req, res, 409, { ok: false, reason: "stale", current });
      }
    } catch (e) {
      await sendJson(req, res, 400, { ok: false, error: String(e) });
    }
    return;
  }

  await serveStatic(req, url.pathname, res);
});

await ensure();
server.listen(PORT, "0.0.0.0", () => {
  console.log(`bobojon amvera on :${PORT}, data ${DATA_DIR}, gzip-v4`);
});
