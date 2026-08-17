import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.BOBOJON_SYNC_PORT) || 3851;
const DATA_DIR = process.env.BOBOJON_DATA_DIR || path.join(__dirname, "data");
const SNAPSHOT = path.join(DATA_DIR, "snapshot.json");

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

function send(res, code, body) {
  const json = JSON.stringify(body);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(json);
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    send(res, 204, {});
    return;
  }

  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);

  if (req.method === "GET" && url.pathname === "/health") {
    send(res, 200, { ok: true, port: PORT });
    return;
  }

  if (req.method === "GET" && url.pathname === "/snapshot") {
    send(res, 200, await readSnap());
    return;
  }

  if (req.method === "POST" && url.pathname === "/snapshot") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    try {
      const body = JSON.parse(raw || "{}");
      const current = await readSnap();
      const incomingRev = Number(body.revisedAt) || 0;
      if (incomingRev >= (current.revisedAt || 0)) {
        await writeSnap({ revisedAt: incomingRev, payload: body.payload ?? null });
        send(res, 200, { ok: true, revisedAt: incomingRev });
      } else {
        send(res, 409, { ok: false, reason: "stale", current });
      }
    } catch (e) {
      send(res, 400, { ok: false, error: String(e) });
    }
    return;
  }

  send(res, 404, { ok: false, error: "not found" });
});

await ensure();
server.listen(PORT, "0.0.0.0", () => {
  console.log(`bobojon sync :${PORT}`);
});
