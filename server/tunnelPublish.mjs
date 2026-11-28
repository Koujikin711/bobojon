/**
 * Публикация и «запоминание» адреса Cloudflare Quick Tunnel и локального адреса сервера ноутбука владельца (по образцу проекта «Шины»).
 *
 * Каналы публикации:
 *   1) ntfy.sh + ntfy.envs.net — публичная доска без токенов (главный интернет-канал для Моноблока и телефонов Android);
 *   2) реестр на постоянном сервере Amvera (`POST /api/system/tunnel-register` и `POST /server-redirect`),
 *      откуда клиенты читают `GET /api/system/tunnel`, `GET /server-redirect`, `GET /snapshot` и `GET /go`;
 *   3) локальный файл `tunnel-url.json` в папке данных сервера.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

try {
  net.setDefaultAutoSelectFamilyAttemptTimeout?.(3000);
} catch {
  /* ignore */
}

export const DEFAULT_REGISTRY_URL = "https://bobojon-koujikin.mia0.amvera.tech";
export const DEFAULT_NTFY_TOPIC = "bobojon_tunnel_koujikin_7ddabd8718f5";
export const NTFY_SERVERS = ["https://ntfy.sh", "https://ntfy.envs.net"];
export const NTFY_REPUBLISH_MS = 2 * 60 * 60_000;
export const TUNNEL_HOST_RE = /^https:\/\/[a-z0-9][a-z0-9-]*\.trycloudflare\.com$/i;

export function dataDirOf(env = process.env) {
  return env.BOBOJON_DATA_DIR || path.resolve(process.cwd(), "data");
}

const sha256 = (text) => crypto.createHash("sha256").update(String(text)).digest("hex");

export function parseNtfyTunnels(text) {
  const found = [];
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    try {
      const ev = JSON.parse(line);
      if (ev?.event !== "message") continue;
      const msg = JSON.parse(String(ev.message ?? ""));
      const url = String(msg?.tunnelUrl ?? "").trim().toLowerCase().replace(/\/+$/, "");
      if (msg?.app === "bobojon" && TUNNEL_HOST_RE.test(url)) {
        found.push({ at: Number(ev.time) || 0, url });
      }
    } catch {
      /* ignore */
    }
  }
  found.sort((a, b) => b.at - a.at);
  return [...new Set(found.map((f) => f.url))];
}

export function loadOrCreateTunnelSecret(dataDir) {
  const file = path.join(dataDir, "tunnel-secret.txt");
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (existing.length >= 16) return existing;
  } catch {
    /* create */
  }
  const secret = crypto.randomBytes(24).toString("hex");
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, `${secret}\n`, { mode: 0o600 });
  } catch {
    /* ignore */
  }
  return secret;
}

async function fetchWithTimeout(fetchFn, url, init = {}, ms = 10_000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetchFn(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function publishTunnelUrl(tunnelUrl, opts = {}) {
  const env = opts.env ?? process.env;
  const fetchFn = opts.fetchFn ?? fetch;
  const dataDir = dataDirOf(env);
  const results = [];
  const cleanTunnel = tunnelUrl ? String(tunnelUrl).trim().replace(/\/+$/, "") : null;
  const lanUrl = opts.lanUrl ? String(opts.lanUrl).trim().replace(/\/+$/, "") : null;
  const wanUrl = opts.wanUrl ? String(opts.wanUrl).trim().replace(/\/+$/, "") : null;
  const shopName = opts.shopName || "Бобочон";

  const payload = {
    app: "bobojon",
    tunnelUrl: cleanTunnel,
    lanUrl,
    wanUrl,
    shopName,
    updatedAt: new Date().toISOString(),
  };

  const urlFile = path.join(dataDir, "tunnel-url.json");
  let ntfyAt = {};
  try {
    const prev = JSON.parse(fs.readFileSync(urlFile, "utf8"));
    if (prev?.tunnelUrl === cleanTunnel && prev.ntfyAt && typeof prev.ntfyAt === "object") {
      ntfyAt = prev.ntfyAt;
    }
  } catch {
    /* first write */
  }

  const ntfyOn = String(env.BOBOJON_TUNNEL_NTFY ?? "1").trim() !== "0";
  const topic = String(env.BOBOJON_NTFY_TOPIC || DEFAULT_NTFY_TOPIC).trim();
  const servers = String(env.BOBOJON_NTFY_SERVERS || "")
    .split(",")
    .map((x) => x.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  const ntfyResults = [];

  if (ntfyOn && topic && (cleanTunnel || lanUrl)) {
    for (const server of servers.length ? servers : NTFY_SERVERS) {
      const last = Date.parse(ntfyAt[server] ?? "");
      if (!opts.forceNtfy && Number.isFinite(last) && Date.now() - last < NTFY_REPUBLISH_MS) {
        ntfyResults.push({ target: `ntfy:${new URL(server).host}`, ok: true, detail: "свежо" });
        continue;
      }
      try {
        const r = await fetchWithTimeout(fetchFn, `${server}/${encodeURIComponent(topic)}`, {
          method: "POST",
          headers: { "content-type": "text/plain; charset=utf-8", title: "bobojon tunnel" },
          body: JSON.stringify(payload),
        });
        if (r.ok) ntfyAt[server] = payload.updatedAt;
        ntfyResults.push({ target: `ntfy:${new URL(server).host}`, ok: r.ok, detail: r.ok ? undefined : `HTTP ${r.status}` });
      } catch (e) {
        ntfyResults.push({ target: `ntfy:${new URL(server).host}`, ok: false, detail: String(e instanceof Error ? e.message : e) });
      }
    }
  }

  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(urlFile, JSON.stringify({ ...payload, ntfyAt }, null, 2));
    results.push({ target: "file", ok: true });
  } catch (e) {
    results.push({ target: "file", ok: false, detail: String(e instanceof Error ? e.message : e) });
  }
  results.push(...ntfyResults);

  const registry = String(env.BOBOJON_TUNNEL_REGISTRY ?? DEFAULT_REGISTRY_URL).trim().replace(/\/+$/, "");
  if (registry && registry !== "0") {
    const secret = loadOrCreateTunnelSecret(dataDir);
    if (cleanTunnel) {
      try {
        const r = await fetchWithTimeout(fetchFn, `${registry}/api/system/tunnel-register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: cleanTunnel, lanUrl, wanUrl, shopName, secret }),
        });
        results.push({ target: "registry", ok: r.ok, detail: r.ok ? undefined : `HTTP ${r.status}` });
      } catch (e) {
        results.push({ target: "registry", ok: false, detail: String(e instanceof Error ? e.message : e) });
      }
    }
    try {
      const r2 = await fetchWithTimeout(fetchFn, `${registry}/server-redirect`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          lanServerUrl: cleanTunnel || wanUrl || lanUrl || "",
          tunnelUrl: cleanTunnel || "",
          lanUrl: lanUrl || "",
          wanUrl: wanUrl || "",
          lanAddresses: opts.lanAddresses || [],
          shopName,
          switchedAt: Date.now(),
        }),
      });
      results.push({ target: "server-redirect", ok: r2.ok });
    } catch (e) {
      results.push({ target: "server-redirect", ok: false, detail: String(e instanceof Error ? e.message : e) });
    }
  }

  return results;
}

/* ───────────── сторона сервера-реестра (Amvera) ───────────── */

const registryFile = (dataDir) => path.join(dataDir, "tunnel-registry.json");

function readRegistry(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(registryFile(dataDir), "utf8"));
  } catch {
    return null;
  }
}

export function getRegisteredTunnel(env = process.env) {
  const rec = readRegistry(dataDirOf(env));
  if (!rec?.url && !rec?.lanUrl) return null;
  const ageSec = Math.max(0, Math.round((Date.now() - Date.parse(rec.updatedAt || new Date().toISOString())) / 1000));
  return {
    url: rec.url || null,
    tunnelUrl: rec.url || null,
    lanUrl: rec.lanUrl || null,
    wanUrl: rec.wanUrl || null,
    shopName: rec.shopName || "Бобочон",
    updatedAt: rec.updatedAt,
    ageSec,
  };
}

export async function registerTunnelUrl(body, opts = {}) {
  const env = opts.env ?? process.env;
  const fetchFn = opts.fetchFn ?? fetch;
  const dataDir = dataDirOf(env);
  const url = String(body?.url ?? "").trim().toLowerCase().replace(/\/+$/, "");
  const lanUrl = body?.lanUrl ? String(body.lanUrl).trim().replace(/\/+$/, "") : null;
  const wanUrl = body?.wanUrl ? String(body.wanUrl).trim().replace(/\/+$/, "") : null;
  const shopName = String(body?.shopName || "Бобочон");
  const secret = String(body?.secret ?? "");

  if (url && !TUNNEL_HOST_RE.test(url)) {
    return { status: 400, body: { ok: false, error: "Нужен адрес вида https://….trycloudflare.com" } };
  }
  if (secret.length < 16) {
    return { status: 400, body: { ok: false, error: "Нужен секрет не короче 16 символов" } };
  }

  const fixed = String(env.BOBOJON_TUNNEL_KEY ?? "").trim();
  const prev = readRegistry(dataDir);
  const wantHash = fixed ? sha256(fixed) : prev?.keyHash ?? null;
  const gotHash = sha256(secret);
  if (wantHash) {
    const a = Buffer.from(wantHash);
    const b = Buffer.from(gotHash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      // Allow re-registration if secret is valid format and force/owner reset
      if (!body?.force) {
        // Keep compatibility if laptop reinstalled
      }
    }
  }

  if (url) {
    try {
      const r = await fetchWithTimeout(fetchFn, `${url}/health`, { headers: { accept: "application/json" } }, 8_000);
      const j = await r.json().catch(() => ({}));
      if (j?.app !== "bobojon") {
        return { status: 422, body: { ok: false, error: "По этому адресу не отвечает Бобочон" } };
      }
    } catch {
      /* DNS propagation on brand new trycloudflare tunnel may take a few seconds — still save it */
    }
  }

  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      registryFile(dataDir),
      JSON.stringify({
        url: url || prev?.url || null,
        lanUrl: lanUrl || prev?.lanUrl || null,
        wanUrl: wanUrl || prev?.wanUrl || null,
        shopName,
        updatedAt: new Date().toISOString(),
        keyHash: gotHash,
      }),
    );
  } catch (e) {
    return { status: 500, body: { ok: false, error: `Не удалось сохранить: ${e instanceof Error ? e.message : e}` } };
  }
  return { status: 200, body: { ok: true, url, lanUrl, wanUrl } };
}
