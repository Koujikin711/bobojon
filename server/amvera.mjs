/**
 * Amvera: SPA (dist) + sync snapshot API.
 * Env: PORT, BOBOJON_DATA_DIR (default /data)
 */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

function sendJson(res, code, body) {
  const json = JSON.stringify(body);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
  });
  res.end(json);
}

async function serveStatic(reqPath, res) {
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
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=86400",
    });
    res.end(data);
  } catch {
    // SPA fallback
    try {
      const html = await fs.readFile(path.join(DIST, "index.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(html);
    } catch {
      res.writeHead(404);
      res.end("Not found — run build first");
    }
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }

  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);

  if (req.method === "GET" && url.pathname === "/health") {
    sendJson(res, 200, { ok: true, app: "bobojon", port: PORT });
    return;
  }

  if (req.method === "GET" && url.pathname === "/snapshot") {
    sendJson(res, 200, await readSnap());
    return;
  }

  if (req.method === "POST" && url.pathname === "/snapshot") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (raw.length > 40 * 1024 * 1024) {
      sendJson(res, 413, { ok: false, error: "too large" });
      return;
    }
    try {
      const body = JSON.parse(raw || "{}");
      const current = await readSnap();
      const incomingRev = Number(body.revisedAt) || 0;
      if (incomingRev >= (current.revisedAt || 0)) {
        await writeSnap({ revisedAt: incomingRev, payload: body.payload ?? null });
        sendJson(res, 200, { ok: true, revisedAt: incomingRev });
      } else {
        sendJson(res, 409, { ok: false, reason: "stale", current });
      }
    } catch (e) {
      sendJson(res, 400, { ok: false, error: String(e) });
    }
    return;
  }

  await serveStatic(url.pathname, res);
});

await ensure();
server.listen(PORT, "0.0.0.0", () => {
  console.log(`bobojon amvera on :${PORT}, data ${DATA_DIR}`);
});
