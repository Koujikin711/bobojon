import { app, BrowserWindow, globalShortcut, ipcMain, nativeTheme, screen, session, shell } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.join(__dirname, "..");
const isDev = process.env.ELECTRON_DEV === "1";
const SYNC_PORT = Number(process.env.BOBOJON_SYNC_PORT) || 3851;
const DEFAULT_CLOUD_SERVER = "https://bobojon-koujikin.mia0.amvera.tech";

let syncServerProcess = null;
let syncServerReady = false;
let cashierWin = null;
let customerWin = null;
let lastCartPayload = null;

nativeTheme.themeSource = "light";

function configPath() {
  return path.join(app.getPath("userData"), "config.json");
}

function iconPath() {
  const candidates = [
    path.join(__dirname, "icon.png"),
    path.join(__dirname, "icon.ico"),
    path.join(projectRoot, "public", "icon-192.png"),
    path.join(process.resourcesPath || __dirname, "icon.png"),
    path.join(process.resourcesPath || __dirname, "icon.ico"),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) return file;
  }
  return undefined;
}

function readConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), "utf8"));
    return {
      isShopServer: !!raw.isShopServer,
      lanUrl: String(raw.lanUrl || ""),
      syncUrl: String(raw.syncUrl || ""),
      serverUrl: String(raw.serverUrl || DEFAULT_CLOUD_SERVER).trim().replace(/\/$/, ""),
      swapScreens: !!raw.swapScreens,
      shopName: String(raw.shopName || "Бобочон"),
    };
  } catch {
    return {
      isShopServer: false,
      lanUrl: "",
      syncUrl: "",
      serverUrl: DEFAULT_CLOUD_SERVER,
      swapScreens: false,
      shopName: "Бобочон",
    };
  }
}

function writeConfig(patch) {
  const prev = readConfig();
  const next = { ...prev, ...patch, updatedAt: Date.now() };
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2), "utf8");
  return next;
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
  const ips = lanAddresses();
  const pref =
    ips.find((ip) => ip.startsWith("192.168.")) ||
    ips.find((ip) => ip.startsWith("10.")) ||
    ips[0];
  return pref ? `http://${pref}:${SYNC_PORT}` : `http://127.0.0.1:${SYNC_PORT}`;
}

function resolveDisplays() {
  const cfg = readConfig();
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const secondary = displays.find((d) => d.id !== primary.id) || null;
  if (cfg.swapScreens && secondary) {
    return { cashierDisplay: secondary, customerDisplay: primary };
  }
  return { cashierDisplay: primary, customerDisplay: secondary };
}

function placeOnDisplay(win, display, { fullscreen = true } = {}) {
  if (!win || win.isDestroyed() || !display) return;
  const { x, y, width, height } = display.bounds;
  win.setBounds({ x, y, width, height });
  if (fullscreen) {
    win.setFullScreen(true);
  }
}

function serverScriptPath() {
  if (app.isPackaged) return path.join(process.resourcesPath, "server", "index.mjs");
  return path.join(projectRoot, "server", "index.mjs");
}

function distPath() {
  if (app.isPackaged) {
    const resDist = path.join(process.resourcesPath, "dist");
    if (fs.existsSync(resDist)) return resDist;
    return path.join(app.getAppPath(), "dist");
  }
  return path.join(projectRoot, "dist");
}

function serverDataDir() {
  return path.join(app.getPath("userData"), "sync-server-data");
}

function waitForPort(port, host = "127.0.0.1", timeoutMs = 45000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const s = net.connect({ port, host }, () => {
        s.end();
        resolve(true);
      });
      s.on("error", () => {
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`Сервер не ответил на порту ${port}`));
          return;
        }
        setTimeout(tryOnce, 400);
      });
    };
    tryOnce();
  });
}

function openWindowsFirewallAndAutostart() {
  if (process.platform !== "win32") return;
  try {
    spawn(
      "netsh",
      [
        "advfirewall",
        "firewall",
        "add",
        "rule",
        "name=Bobojon POS Server 3851",
        "dir=in",
        "action=allow",
        "protocol=TCP",
        `localport=${SYNC_PORT}`,
      ],
      { stdio: "ignore", windowsHide: true },
    ).on("error", () => undefined);
    spawn(
      "reg",
      [
        "add",
        "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
        "/v",
        "BobojonPOS",
        "/t",
        "REG_SZ",
        "/d",
        `"${process.execPath}"`,
        "/f",
      ],
      { stdio: "ignore", windowsHide: true },
    ).on("error", () => undefined);
  } catch {
    /* ignore */
  }
}

function startSyncServer() {
  if (syncServerProcess) return;
  const script = serverScriptPath();
  const dataDir = serverDataDir();
  const lanUrl = preferredLanUrl();
  syncServerProcess = spawn(process.execPath, [script], {
    cwd: path.dirname(script),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      BOBOJON_SYNC_PORT: String(SYNC_PORT),
      BOBOJON_DATA_DIR: dataDir,
      BOBOJON_DIST: distPath(),
      BOBOJON_LAN_URL: lanUrl,
    },
    stdio: "ignore",
    windowsHide: true,
  });
  syncServerProcess.on("error", () => {
    syncServerReady = false;
  });
  syncServerProcess.on("exit", () => {
    syncServerReady = false;
    syncServerProcess = null;
  });
}

function stopSyncServer() {
  if (syncServerProcess) {
    syncServerProcess.kill();
    syncServerProcess = null;
  }
  syncServerReady = false;
}

function backupsDir() {
  return path.join(app.getPath("userData"), "backups");
}

async function ensureBackupsDir() {
  await fsp.mkdir(backupsDir(), { recursive: true });
}

function ensureWindowsShortcuts() {
  if (process.platform !== "win32") return;
  try {
    const exePath = process.execPath;
    const desktop = path.join(os.homedir(), "Desktop", "Бобочон POS.lnk");
    const startMenuDir = path.join(
      process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
    );
    fs.mkdirSync(startMenuDir, { recursive: true });
    const startMenu = path.join(startMenuDir, "Бобочон POS.lnk");
    const icon = iconPath();
    const opts = {
      target: exePath,
      cwd: path.dirname(exePath),
      description: "Бобочон POS — касса и склад моноблока",
      icon,
      iconIndex: 0,
      appUserModelId: "local.bobojon.pos",
    };
    shell.writeShortcutLink(desktop, "create", opts);
    shell.writeShortcutLink(startMenu, "create", opts);
  } catch (err) {
    console.warn("ensureWindowsShortcuts", err);
  }
}

async function clearSessionCache() {
  try {
    await session.defaultSession.clearCache();
  } catch (err) {
    console.warn("clearCache", err);
  }
}

async function clearCacheAndReloadBoth() {
  await clearSessionCache();
  for (const win of [cashierWin, customerWin]) {
    if (win && !win.isDestroyed()) {
      win.webContents.reloadIgnoringCache();
    }
  }
  return { ok: true };
}

function sendCustomerState() {
  if (!customerWin || customerWin.isDestroyed() || lastCartPayload == null) return;
  customerWin.webContents.send("customer-state", lastCartPayload);
}

async function resolveDevUrl() {
  if (process.env.DEV_SERVER_URL) return process.env.DEV_SERVER_URL.replace(/\/$/, "");
  return "http://127.0.0.1:5175";
}

function appHtmlPath() {
  if (app.isPackaged) {
    const resHtml = path.join(process.resourcesPath, "dist", "index.html");
    if (fs.existsSync(resHtml)) return resHtml;
    return path.join(app.getAppPath(), "dist", "index.html");
  }
  return path.join(projectRoot, "dist", "index.html");
}

async function loadTargetInWindow(win, hashRoute = "") {
  if (isDev) {
    const url = await resolveDevUrl();
    await waitForPort(5175, "127.0.0.1", 120000).catch(() => null);
    await win.loadURL(`${url}/${hashRoute}`);
    return;
  }
  if (syncServerReady) {
    await win.loadURL(`http://127.0.0.1:${SYNC_PORT}/${hashRoute}`);
    return;
  }
  await win.loadFile(appHtmlPath(), hashRoute ? { hash: hashRoute.replace(/^#/, "") } : undefined);
}

async function ensureCustomerWindow(forceWindowed = false) {
  const { customerDisplay } = resolveDisplays();

  if (customerWin && !customerWin.isDestroyed()) {
    if (customerDisplay) {
      placeOnDisplay(customerWin, customerDisplay, { fullscreen: true });
    }
    customerWin.show();
    customerWin.focus();
    sendCustomerState();
    return customerWin;
  }

  if (!customerDisplay && !forceWindowed) {
    return null;
  }

  const baseOpts = {
    title: "Бобочон — Экран покупателя",
    backgroundColor: "#0c0d11",
    autoHideMenuBar: true,
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  };

  if (customerDisplay) {
    const b = customerDisplay.bounds;
    customerWin = new BrowserWindow({
      ...baseOpts,
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      fullscreen: true,
      frame: false,
    });
  } else {
    customerWin = new BrowserWindow({
      ...baseOpts,
      width: 1024,
      height: 768,
      frame: true,
    });
  }

  await loadTargetInWindow(customerWin, "#/customer");
  customerWin.webContents.on("did-finish-load", () => {
    sendCustomerState();
  });
  customerWin.on("closed", () => {
    customerWin = null;
  });
  return customerWin;
}

function focusCashierWindow() {
  if (!cashierWin || cashierWin.isDestroyed()) return;
  try {
    if (cashierWin.isMinimized()) cashierWin.restore();
    cashierWin.show();
    cashierWin.focus();
  } catch (err) {
    console.warn("focusCashierWindow", err);
  }
}

function swapScreensNow() {
  const cfg = readConfig();
  const next = writeConfig({ swapScreens: !cfg.swapScreens });
  const { cashierDisplay, customerDisplay } = resolveDisplays();

  if (cashierWin && !cashierWin.isDestroyed() && cashierDisplay) {
    cashierWin.setFullScreen(false);
    placeOnDisplay(cashierWin, cashierDisplay, { fullscreen: true });
  }
  if (customerWin && !customerWin.isDestroyed()) {
    if (customerDisplay) {
      customerWin.setFullScreen(false);
      placeOnDisplay(customerWin, customerDisplay, { fullscreen: true });
    }
  } else if (customerDisplay && cashierWin && !cashierWin.isDestroyed()) {
    void ensureCustomerWindow(false);
  }

  setTimeout(() => focusCashierWindow(), 80);
  return { ok: true, swapScreens: next.swapScreens };
}

function createSetupWindow() {
  const win = new BrowserWindow({
    width: 520,
    height: 420,
    resizable: false,
    autoHideMenuBar: true,
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, "setup.html"));
  return win;
}

function registerAppShortcuts() {
  const bindings = [
    ["CommandOrControl+Shift+S", () => createSetupWindow()],
    ["F8", () => swapScreensNow()],
    ["F9", () => swapScreensNow()],
    ["CommandOrControl+Alt+X", () => swapScreensNow()],
    ["CommandOrControl+Shift+X", () => swapScreensNow()],
    ["F5", () => void clearCacheAndReloadBoth()],
    ["CommandOrControl+R", () => void clearCacheAndReloadBoth()],
  ];
  for (const [accelerator, handler] of bindings) {
    try {
      globalShortcut.register(accelerator, handler);
    } catch (err) {
      console.warn("globalShortcut error:", accelerator, err);
    }
  }
}

function registerIpc() {
  ipcMain.handle("get-data-path", () => app.getPath("userData"));
  ipcMain.handle("get-sync-server-url", () => `http://127.0.0.1:${SYNC_PORT}`);
  ipcMain.handle("get-lan-sync-url", () => preferredLanUrl());
  ipcMain.handle("get-lan-addresses", () => lanAddresses());
  ipcMain.handle("is-sync-server-ready", () => syncServerReady);
  ipcMain.handle("get-app-version", () => app.getVersion());
  ipcMain.handle("get-server-mode", () => readConfig());
  ipcMain.handle("get-default-server", () => readConfig().serverUrl || preferredLanUrl());
  ipcMain.handle("save-server", async (_e, url) => {
    const clean = String(url || "").trim().replace(/\/$/, "");
    writeConfig({ serverUrl: clean, syncUrl: clean });
    await clearCacheAndReloadBoth();
    return { ok: true };
  });
  ipcMain.handle("open-setup", () => {
    createSetupWindow();
  });
  ipcMain.handle("open-customer-screen", async () => {
    await ensureCustomerWindow(true);
    return { ok: true };
  });
  ipcMain.handle("swap-screens", () => swapScreensNow());
  ipcMain.handle("clear-cache-and-reload", () => clearCacheAndReloadBoth());
  ipcMain.on("push-customer-state", (_e, payload) => {
    lastCartPayload = payload;
    sendCustomerState();
  });
  ipcMain.handle("open-data-folder", async () => {
    await shell.openPath(app.getPath("userData"));
  });
  ipcMain.handle("become-shop-server", async (_e, shopName) => {
    startSyncServer();
    openWindowsFirewallAndAutostart();
    await waitForPort(SYNC_PORT, "127.0.0.1", 30000);
    syncServerReady = true;
    const lanUrl = preferredLanUrl();
    const localUrl = `http://127.0.0.1:${SYNC_PORT}`;
    try {
      await fetch(`${localUrl}/become-server`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shopName: shopName || "Бобочон" }),
      });
    } catch {
      /* ignore */
    }
    const cfg = writeConfig({
      isShopServer: true,
      lanUrl,
      syncUrl: lanUrl,
      serverUrl: localUrl,
      shopName: shopName || "Бобочон",
    });
    ensureWindowsShortcuts();
    return { ok: true, lanUrl, localUrl, lanAddresses: lanAddresses(), config: cfg };
  });
  ipcMain.handle("save-backup", async (_e, filename, content) => {
    await ensureBackupsDir();
    const safe = String(filename).replace(/[^\w.\-а-яА-ЯёЁ]+/g, "_");
    const full = path.join(backupsDir(), safe);
    await fsp.writeFile(full, content, "utf8");
    return full;
  });
  ipcMain.handle("list-backups", async () => {
    await ensureBackupsDir();
    const files = await fsp.readdir(backupsDir());
    return files.filter((f) => f.endsWith(".json")).sort().reverse();
  });
  ipcMain.handle("read-backup", async (_e, filename) => {
    const safe = String(filename).replace(/[^\w.\-а-яА-ЯёЁ]+/g, "_");
    return fsp.readFile(path.join(backupsDir(), safe), "utf8");
  });
  ipcMain.handle("print-html", async (_e, html) => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true },
    });
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await new Promise((r) => setTimeout(r, 300));
    win.webContents.print({ silent: false, printBackground: true });
    setTimeout(() => win.close(), 2000);
    return true;
  });
}

async function createWindow() {
  const { cashierDisplay, customerDisplay } = resolveDisplays();
  const b = cashierDisplay.bounds;

  cashierWin = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    minWidth: 1024,
    minHeight: 700,
    title: "Бобочон POS",
    backgroundColor: "#f4f7fb",
    autoHideMenuBar: true,
    fullscreen: process.platform === "win32" || !!customerDisplay,
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  await loadTargetInWindow(cashierWin, "");

  if (customerDisplay) {
    await ensureCustomerWindow(false);
  }

  cashierWin.on("closed", () => {
    cashierWin = null;
    if (customerWin && !customerWin.isDestroyed()) {
      customerWin.close();
    }
    customerWin = null;
  });
}

app.whenReady().then(async () => {
  registerIpc();
  ensureWindowsShortcuts();
  openWindowsFirewallAndAutostart();
  startSyncServer();
  try {
    await waitForPort(SYNC_PORT, "127.0.0.1", 15000);
    syncServerReady = true;
  } catch {
    syncServerReady = false;
  }

  screen.on("display-added", () => {
    if (cashierWin && !cashierWin.isDestroyed()) {
      void ensureCustomerWindow(false);
    }
  });

  registerAppShortcuts();
  await createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", () => {
  stopSyncServer();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => stopSyncServer());
