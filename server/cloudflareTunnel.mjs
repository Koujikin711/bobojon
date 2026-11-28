/**
 * Фоновый Cloudflare Quick Tunnel (cloudflared.exe) без окна PowerShell (по образцу проекта «Шины»).
 *
 * Сервер на ноутбуке владельца сам скачивает cloudflared.exe (если его ещё нет),
 * запускает его скрыто в фоне (detached + windowsHide), получает публичный https://*.trycloudflare.com,
 * публикует его в ntfy.sh / ntfy.envs.net и в реестр на Amvera, проверяет живость каждые 25 с и
 * автоматически перезапускает при обрыве связи.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFile } from "node:child_process";
import { publishTunnelUrl } from "./tunnelPublish.mjs";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const CLOUDFLARED_DOWNLOAD_URL =
  "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe";

const TUNNEL_URL_RE = /https:\/\/[a-z0-9][a-z0-9-]*\.trycloudflare\.com/i;
const RESTART_MIN_MS = 5_000;
const RESTART_MAX_MS = 60_000;
export const HEALTH_INTERVAL_MS = 25_000;
export const HEALTH_TIMEOUT_MS = 10_000;
export const HEALTH_FAILS_TO_RESTART = 2;
export const HEALTH_GRACE_MS = 90_000;
export const NO_URL_RESTART_MS = 60_000;

const state = {
  status: "idle",
  tunnelUrl: null,
  exePath: null,
  pid: null,
  port: null,
  error: null,
  healthy: null,
  lastHealthAt: null,
  restarts: 0,
  updatedAt: null,
};

let child = null;
let restartTimer = null;
let restartDelay = RESTART_MIN_MS;
let stopping = false;
let exitHookInstalled = false;
let startInFlight = null;
let healthTimer = null;

function touch(patch) {
  Object.assign(state, patch, { updatedAt: new Date().toISOString() });
}

export function getTunnelState() {
  return { ...state };
}

export function parseTunnelUrl(text) {
  const m = TUNNEL_URL_RE.exec(String(text ?? ""));
  if (!m) return null;
  const url = m[0].toLowerCase();
  if (url === "https://api.trycloudflare.com") return null;
  return url;
}

export function cloudflaredCandidates(env = process.env) {
  const list = [];
  if (env.BOBOJON_CLOUDFLARED) list.push(env.BOBOJON_CLOUDFLARED);
  if (env.LOCALAPPDATA) {
    list.push(path.join(env.LOCALAPPDATA, "Programs", "Bobojon", "cloudflared.exe"));
    list.push(path.join(env.LOCALAPPDATA, "Programs", "BobojonPOS", "cloudflared.exe"));
    list.push(path.join(env.LOCALAPPDATA, "Programs", "Shiny", "cloudflared.exe"));
  }
  if (env.BOBOJON_DATA_DIR) {
    list.push(path.join(env.BOBOJON_DATA_DIR, "cloudflared.exe"));
  }
  list.push(path.resolve(SRC_DIR, "../cloudflared.exe"));
  list.push(path.resolve(SRC_DIR, "../../cloudflared.exe"));
  if (process.platform !== "win32") {
    list.push("/usr/local/bin/cloudflared", "/usr/bin/cloudflared");
  }
  return list;
}

export function resolveCloudflaredPath(env = process.env, exists = fs.existsSync) {
  for (const p of cloudflaredCandidates(env)) {
    try {
      if (p && exists(p)) return p;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export function cloudflaredDownloadTarget(env = process.env) {
  if (env.BOBOJON_CLOUDFLARED) return env.BOBOJON_CLOUDFLARED;
  if (env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, "Programs", "Bobojon", "cloudflared.exe");
  if (env.BOBOJON_DATA_DIR) return path.join(env.BOBOJON_DATA_DIR, "cloudflared.exe");
  return path.resolve(SRC_DIR, "../cloudflared.exe");
}

export async function downloadCloudflared(dest, opts = {}) {
  const fetchFn = opts.fetchFn ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 180_000);
  try {
    const r = await fetchFn(opts.url ?? CLOUDFLARED_DOWNLOAD_URL, { signal: ctl.signal, redirect: "follow" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 1_000_000 || buf[0] !== 0x4d || buf[1] !== 0x5a) {
      throw new Error("скачанный файл не похож на cloudflared.exe");
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.part`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);
    return dest;
  } finally {
    clearTimeout(timer);
  }
}

export function isCloudflaredRunning() {
  if (process.platform !== "win32") return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile(
      "tasklist",
      ["/FI", "IMAGENAME eq cloudflared.exe", "/FO", "CSV", "/NH"],
      { windowsHide: true, timeout: 8000 },
      (err, stdout) => {
        if (err) return resolve(false);
        resolve(/cloudflared\.exe/i.test(String(stdout)));
      },
    );
  });
}

export function killExternalCloudflared() {
  if (process.platform !== "win32") return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile(
      "taskkill",
      ["/F", "/IM", "cloudflared.exe"],
      { windowsHide: true, timeout: 8000 },
      (err) => resolve(!err),
    );
  });
}

export async function checkTunnelHealth(tunnelUrl, opts = {}) {
  const fetchFn = opts.fetchFn ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? HEALTH_TIMEOUT_MS);
  try {
    const r = await fetchFn(`${tunnelUrl}/health?t=${Date.now()}`, {
      signal: ctl.signal,
      headers: { accept: "application/json", "cache-control": "no-cache" },
    });
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* Cloudflare HTML error page */
    }
    if (json && json.app === "bobojon") return { ok: true, status: r.status, reason: "ok" };
    return { ok: false, status: r.status, reason: `cloudflare-${r.status}` };
  } catch (e) {
    return { ok: false, status: null, reason: e instanceof Error && e.name === "AbortError" ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}

export function restartTunnelNow(reason = "manual") {
  if (!child) return false;
  restartDelay = 2_000;
  state.restarts += 1;
  touch({ status: "restarting", tunnelUrl: null, healthy: null, error: `перезапуск: ${reason}` });
  try {
    child.kill();
  } catch {
    /* ignore */
  }
  return true;
}

function stopHealthLoop() {
  if (healthTimer) {
    clearInterval(healthTimer);
    healthTimer = null;
  }
}

function startHealthLoop(opts, launchedAt) {
  stopHealthLoop();
  const interval = opts.healthIntervalMs ?? HEALTH_INTERVAL_MS;
  const grace = opts.healthGraceMs ?? HEALTH_GRACE_MS;
  const noUrlLimit = opts.noUrlRestartMs ?? NO_URL_RESTART_MS;
  let fails = 0;
  let sawOk = false;
  let urlSeenAt = 0;
  let lastUrl = null;
  let lastPublishedAt = 0;
  let busy = false;

  const tick = async () => {
    if (busy || stopping) return;
    busy = true;
    try {
      const url = state.tunnelUrl;
      const now = Date.now();
      if (!url) {
        if (now - launchedAt > noUrlLimit) restartTunnelNow("cloudflared не выдал адрес");
        return;
      }
      if (url !== lastUrl) {
        lastUrl = url;
        urlSeenAt = now;
        fails = 0;
        sawOk = false;
      }
      const res = await checkTunnelHealth(url, { fetchFn: opts.healthFetch, timeoutMs: opts.healthTimeoutMs });
      if (url !== state.tunnelUrl) return;
      touch({ lastHealthAt: new Date().toISOString() });
      if (res.ok) {
        fails = 0;
        sawOk = true;
        touch({ healthy: true, error: null });
        const publish = opts.onUrl === undefined ? defaultPublish : opts.onUrl;
        if (publish && (lastPublishedAt === 0 || now - lastPublishedAt > 5 * 60_000)) {
          lastPublishedAt = now;
          Promise.resolve(publish(url, state)).catch(() => {});
        }
        return;
      }
      touch({ healthy: false, error: `туннель не отвечает (${res.reason})` });
      if (!sawOk && now - urlSeenAt < grace) return;
      fails += 1;
      if (fails >= HEALTH_FAILS_TO_RESTART) {
        fails = 0;
        console.log(`[bobojon] cloudflare tunnel не отвечает (${res.reason}) — перезапуск`);
        restartTunnelNow(res.reason);
      }
    } finally {
      busy = false;
    }
  };
  healthTimer = setInterval(tick, interval);
  healthTimer.unref?.();
  const first = setTimeout(tick, Math.min(interval, opts.healthFirstMs ?? 5_000));
  first.unref?.();
}

async function defaultPublish(url, st) {
  let lanUrl = null;
  let wanUrl = null;
  try {
    const { buildNetworkStatus } = await import("./upnpPortMap.mjs");
    const netSt = buildNetworkStatus(Number(st?.port) || undefined);
    lanUrl = netSt.lanUrl ?? null;
    wanUrl = netSt.wanUrl ?? null;
  } catch {
    /* ignore */
  }
  return publishTunnelUrl(url, { lanUrl, wanUrl, forceNtfy: true });
}

function scheduleRestart(opts) {
  if (stopping || restartTimer) return;
  const delay = restartDelay;
  restartDelay = Math.min(restartDelay * 2, RESTART_MAX_MS);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    launch(opts);
  }, delay);
  restartTimer.unref?.();
}

export function cloudflaredArgs(port) {
  return ["tunnel", "--url", `http://127.0.0.1:${port}`, "--no-autoupdate", "--protocol", "http2"];
}

function launch(opts) {
  const { exePath, port, spawnFn = spawn } = opts;
  touch({ status: "starting", exePath, port, error: null, healthy: null });
  let proc;
  try {
    proc = spawnFn(exePath, cloudflaredArgs(port), {
      detached: true,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (e) {
    touch({ status: "failed", error: e instanceof Error ? e.message : String(e), pid: null });
    scheduleRestart(opts);
    return null;
  }
  child = proc;
  touch({ pid: proc.pid ?? null });
  startHealthLoop(opts, Date.now());

  let buf = "";
  const onData = (chunk) => {
    buf = (buf + String(chunk)).slice(-4000);
    const url = parseTunnelUrl(buf);
    if (url && url !== state.tunnelUrl) {
      restartDelay = RESTART_MIN_MS;
      touch({ status: "running", tunnelUrl: url, error: null });
      console.log(`[bobojon] cloudflare tunnel: ${url}`);
      const publish = opts.onUrl === undefined ? defaultPublish : opts.onUrl;
      if (publish) {
        Promise.resolve(publish(url, state)).catch(() => {});
      }
    }
  };
  proc.stdout?.on("data", onData);
  proc.stderr?.on("data", onData);
  proc.on("error", (e) => {
    touch({ status: "failed", error: e instanceof Error ? e.message : String(e), pid: null, tunnelUrl: null });
    child = null;
    stopHealthLoop();
    scheduleRestart(opts);
  });
  proc.on("exit", (code) => {
    if (child === proc) child = null;
    if (stopping) return;
    stopHealthLoop();
    touch({ status: "stopped", tunnelUrl: null, pid: null, error: `cloudflared завершился (код ${code ?? "?"})` });
    scheduleRestart(opts);
  });
  return proc;
}

export function stopCloudflareTunnel() {
  stopping = true;
  stopHealthLoop();
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (child) {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
    child = null;
  }
}

export function startCloudflareTunnel(opts = {}) {
  if (startInFlight) return startInFlight;
  startInFlight = startCloudflareTunnelInner(opts).finally(() => {
    startInFlight = null;
  });
  return startInFlight;
}

async function startCloudflareTunnelInner(opts) {
  const env = opts.env ?? process.env;
  const port = Number(opts.port) || Number(env.BOBOJON_SYNC_PORT) || Number(env.PORT) || 3851;
  if (String(env.BOBOJON_TUNNEL ?? "") === "0") {
    touch({ status: "disabled" });
    return getTunnelState();
  }
  if (child) return getTunnelState();

  let exePath = resolveCloudflaredPath(env, opts.exists ?? fs.existsSync);
  if (!exePath && (opts.platform ?? process.platform) === "win32") {
    const dest = cloudflaredDownloadTarget(env);
    touch({ status: "starting", exePath: null, error: null });
    try {
      exePath = await (opts.download ?? downloadCloudflared)(dest);
      console.log(`[bobojon] cloudflared.exe скачан: ${exePath}`);
    } catch (e) {
      touch({
        status: "missing",
        exePath: null,
        error: `не удалось скачать cloudflared.exe: ${e instanceof Error ? e.message : String(e)}`,
      });
      return getTunnelState();
    }
  }
  if (!exePath) {
    touch({ status: "missing", exePath: null, error: null });
    return getTunnelState();
  }

  try {
    const running = await (opts.isRunning ?? isCloudflaredRunning)();
    if (running && child == null) {
      await (opts.killExternal ?? killExternalCloudflared)();
    }
  } catch {
    /* ignore */
  }
  if (child) return getTunnelState();

  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  stopping = false;
  if (!exitHookInstalled && !opts.spawnFn) {
    exitHookInstalled = true;
    process.once("exit", stopCloudflareTunnel);
  }
  launch({
    exePath,
    port,
    spawnFn: opts.spawnFn,
    onUrl: opts.onUrl,
    healthFetch: opts.healthFetch,
    healthIntervalMs: opts.healthIntervalMs,
    healthGraceMs: opts.healthGraceMs,
    healthFirstMs: opts.healthFirstMs,
    healthTimeoutMs: opts.healthTimeoutMs,
    noUrlRestartMs: opts.noUrlRestartMs,
  });
  return getTunnelState();
}
