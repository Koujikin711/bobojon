import { app, BrowserWindow, dialog, globalShortcut, ipcMain, nativeTheme, screen, session, shell } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.join(__dirname, "..");
const isDev = process.env.ELECTRON_DEV === "1";
const SYNC_PORT = Number(process.env.BOBOJON_SYNC_PORT) || 3851;
const DEFAULT_CLOUD_SERVER = "https://bobojon-koujikin.mia0.amvera.tech";
const isHeadlessServerFlag = process.argv.includes("--headless-server");

function writeStartupLog(msg) {
  try {
    const logDir = process.platform === "win32" ? process.env.PUBLIC || "C:\\Users\\Public" : os.tmpdir();
    const logFile = path.join(logDir, "bobojon-startup.log");
    fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${msg}\n`, "utf8");
  } catch {
    /* ignore */
  }
}

process.on("uncaughtException", (err) => {
  const text = err?.stack || String(err);
  writeStartupLog(`UNCAUGHT_EXCEPTION: ${text}`);
  try {
    if (!isHeadlessServerFlag) {
      dialog.showErrorBox("Бобочон — Ошибка запуска", text);
    }
  } catch {
    /* ignore */
  }
});

process.on("unhandledRejection", (reason) => {
  const text = reason?.stack || String(reason);
  writeStartupLog(`UNHANDLED_REJECTION: ${text}`);
});

let syncServerProcess = null;
let syncServerReady = false;
let cashierWin = null;
let customerWin = null;
let lastCartPayload = null;
let isQuitting = false;

nativeTheme.themeSource = "light";

try {
  app.commandLine.appendSwitch("no-sandbox");
  app.commandLine.appendSwitch("ignore-certificate-errors");
  app.commandLine.appendSwitch("touch-events", "enabled");
  app.commandLine.appendSwitch("enable-touch-drag-drop");
  app.commandLine.appendSwitch("disable-pinch");
  app.commandLine.appendSwitch("disable-features", "RendererCodeIntegrity,CalculateNativeWinOcclusion");
} catch {
  /* ignore */
}

/**
 * Определяет тип сборки:
 * - "monoblock" — двухэкранная программа для кассового моноблока (по образцу Kabir POS, без кнопки «Сделать сервером»)
 * - "laptop" — программа для ноутбука владельца Windows (стандартное окно, у директора есть кнопка «Сделать сервером»)
 */
function detectAppMode() {
  if (process.argv.includes("--monoblock") || process.env.BOBOJON_APP_MODE === "monoblock") {
    return "monoblock";
  }
  if (process.argv.includes("--laptop") || process.env.BOBOJON_APP_MODE === "laptop") {
    return "laptop";
  }
  const candidates = [
    path.join(process.resourcesPath || "", "app-mode.json"),
    path.join(__dirname, "app-mode.json"),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        if (parsed.appMode === "monoblock" || parsed.appMode === "laptop") {
          return parsed.appMode;
        }
      }
    } catch {
      /* ignore */
    }
  }
  return "laptop";
}

const APP_MODE = detectAppMode();
const IS_MONOBLOCK = APP_MODE === "monoblock";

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
      appMode: APP_MODE,
      isShopServer: IS_MONOBLOCK ? false : !!raw.isShopServer,
      lanUrl: String(raw.lanUrl || ""),
      tunnelUrl: String(raw.tunnelUrl || ""),
      syncUrl: String(raw.syncUrl || ""),
      serverUrl: String(raw.serverUrl || DEFAULT_CLOUD_SERVER).trim().replace(/\/$/, ""),
      swapScreens: !!raw.swapScreens,
      shopName: String(raw.shopName || "Бобочон"),
    };
  } catch {
    return {
      appMode: APP_MODE,
      isShopServer: false,
      lanUrl: "",
      tunnelUrl: "",
      syncUrl: "",
      serverUrl: DEFAULT_CLOUD_SERVER,
      swapScreens: false,
      shopName: "Бобочон",
    };
  }
}

function writeConfig(patch) {
  const prev = readConfig();
  const next = { ...prev, ...patch, appMode: APP_MODE, updatedAt: Date.now() };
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

/**
 * На кассовых моноблоках Windows по умолчанию часто включён режим «Повторяющийся экран» (Duplicate / Clone),
 * из-за чего на обоих мониторах показывается одно и то же, а Electron видит только 1 монитор.
 * Команда `DisplaySwitch.exe /extend` автоматически переключает Windows в режим «Расширить эти экраны» (Extend)!
 */
function ensureWindowsExtendedDisplays() {
  if (process.platform !== "win32" || !IS_MONOBLOCK) return;
  try {
    const sysRoot = process.env.SystemRoot || "C:\\Windows";
    const displaySwitchExe = path.join(sysRoot, "System32", "DisplaySwitch.exe");
    const cmd = fs.existsSync(displaySwitchExe) ? displaySwitchExe : "DisplaySwitch.exe";
    spawn(cmd, ["/extend"], {
      stdio: "ignore",
      windowsHide: true,
      detached: true,
    }).on("error", () => undefined);
  } catch {
    /* ignore */
  }
}

function placeOnDisplay(win, display, { fullscreen = true } = {}) {
  if (!win || win.isDestroyed() || !display) return;
  const { x, y, width, height } = display.bounds;
  try {
    if (win.isFullScreen()) {
      win.setFullScreen(false);
    }
    win.setBounds({ x, y, width, height });
    if (fullscreen) {
      win.setFullScreen(true);
    }
  } catch (err) {
    console.warn("placeOnDisplay", err);
  }
}

function preloadPath() {
  const unpacked = process.resourcesPath
    ? path.join(process.resourcesPath, "app.asar.unpacked", "electron", "preload.cjs")
    : "";
  try {
    if (unpacked && fs.existsSync(unpacked)) return unpacked;
  } catch {
    /* ignore */
  }
  return path.join(__dirname, "preload.cjs");
}

function serverScriptPath() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "server", "index.mjs") : "",
    path.join(projectRoot, "server", "index.mjs"),
    path.join(__dirname, "..", "server", "index.mjs"),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      /* ignore */
    }
  }
  return path.join(projectRoot, "server", "index.mjs");
}

function distPath() {
  const candidates = [
    path.join(__dirname, "..", "dist"),
    process.resourcesPath ? path.join(process.resourcesPath, "dist") : "",
    path.join(projectRoot, "dist"),
    path.join(projectRoot, "..", "dist"),
    path.join(app.getAppPath(), "dist"),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c, "index.html"))) return c;
    } catch {
      /* ignore */
    }
  }
  return path.join(__dirname, "..", "dist");
}

function externalDistPath() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "dist") : "",
    path.join(projectRoot, "dist"),
    path.join(__dirname, "..", "dist"),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c, "index.html"))) return c;
    } catch {
      /* ignore */
    }
  }
  return distPath();
}

function serverDataDir() {
  return path.join(app.getPath("userData"), "sync-server-data");
}

function isPortListening(port, host = "127.0.0.1", timeoutMs = 800) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host });
    const timer = setTimeout(() => {
      s.destroy();
      resolve(false);
    }, timeoutMs);
    s.on("connect", () => {
      clearTimeout(timer);
      s.end();
      resolve(true);
    });
    s.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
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

/**
 * Настраивает фоновый автозапуск сервера на ноутбуке владельца Windows:
 * 1) Открывает порт 3851 в Брандмауэре Windows
 * 2) Создаёт скрытый VBS-скрипт в папке Автозагрузки Windows (`Startup\Bobojon-Server-Bg.vbs`)
 * 3) Прописывает автозапуск фонового демона (`--headless-server`) в реестре HKCU\...\Run
 * 4) Создаёт задачу в Планировщике заданий Windows при входе в систему
 * Благодаря этому ноутбуку НЕ нужно держать открытым окно программы «Бобочон» —
 * пока ноутбук включён и есть интернет, сервер и Cloudflare-туннель работают в фоне!
 */
function installBackgroundServerAutostart() {
  if (process.platform !== "win32" || IS_MONOBLOCK) return;
  try {
    const startupDir = path.join(
      process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      "Startup",
    );
    const oldVbs = path.join(startupDir, "Bobojon-Server-Bg.vbs");
    if (fs.existsSync(oldVbs)) {
      fs.unlinkSync(oldVbs);
    }
  } catch {
    /* ignore */
  }
  try {
    app.setLoginItemSettings({
      openAtLogin: true,
      path: process.execPath,
      args: ["--headless-server"],
    });
  } catch {
    /* ignore */
  }
  try {
    spawn(
      "netsh",
      [
        "advfirewall",
        "firewall",
        "add",
        "rule",
        "name=Bobojon Server 3851",
        "dir=in",
        "action=allow",
        "protocol=TCP",
        `localport=${SYNC_PORT}`,
      ],
      { stdio: "ignore", windowsHide: true },
    ).on("error", () => undefined);
  } catch {
    /* ignore */
  }
}

/**
 * Запускает встроенный сервер прямо в процессе Electron (после открытия главного окна!),
 * а также поддерживает работу в фоне при закрытом окне на ноутбуке владельца.
 */
async function startEmbeddedServer({ forceServer = false } = {}) {
  if (IS_MONOBLOCK) return;
  try {
    if (await isPortListening(SYNC_PORT)) {
      syncServerReady = true;
      return;
    }
    const cfg = readConfig();
    const script = serverScriptPath();
    if (fs.existsSync(script)) {
      const serverFileUrl = pathToFileURL(script).href;
      const mod = await import(serverFileUrl);
      if (typeof mod.startEmbeddedBobojonServer === "function") {
        const res = await mod.startEmbeddedBobojonServer({
          port: SYNC_PORT,
          dataDir: serverDataDir(),
          distDir: externalDistPath(),
          forceServer: forceServer || cfg.isShopServer,
          shopName: cfg.shopName || "Бобочон",
        });
        if (res?.ok) {
          syncServerReady = true;
          return;
        }
      }
    }
  } catch (err) {
    writeStartupLog(`startEmbeddedServer error: ${err?.stack || err}`);
    console.warn("startEmbeddedServer error:", err);
  }
  try {
    const script = serverScriptPath();
    if (!fs.existsSync(script)) return;
    const dataDir = serverDataDir();
    const lanUrl = preferredLanUrl();
    const cfg = readConfig();
    const child = spawn(process.execPath, [script], {
      cwd: path.dirname(script),
      detached: true,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        BOBOJON_SYNC_PORT: String(SYNC_PORT),
        BOBOJON_DATA_DIR: dataDir,
        BOBOJON_DIST: externalDistPath(),
        BOBOJON_LAN_URL: lanUrl,
        BOBOJON_FORCE_SERVER: forceServer || cfg.isShopServer ? "1" : "0",
      },
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref?.();
    syncServerProcess = child;
    child.on("error", () => {
      syncServerReady = false;
    });
    child.on("exit", () => {
      syncServerReady = false;
      syncServerProcess = null;
    });
  } catch (err) {
    console.warn("spawn syncServer fallback error:", err);
  }
}

const startSyncServer = startEmbeddedServer;

function stopSyncServerIfNotShopServer() {
  const cfg = readConfig();
  // ВАЖНО: Если этот ноутбук владельца сделан сервером — НЕ останавливаем фоновый сервер при закрытии окна!
  if (cfg.isShopServer) {
    return;
  }
  if (syncServerProcess) {
    try {
      syncServerProcess.kill();
    } catch {
      /* ignore */
    }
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
    const shortcutName = IS_MONOBLOCK ? "Бобочон POS (Моноблок).lnk" : "Бобочон.lnk";
    const desktop = path.join(os.homedir(), "Desktop", shortcutName);
    const startMenuDir = path.join(
      process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
    );
    fs.mkdirSync(startMenuDir, { recursive: true });
    const startMenu = path.join(startMenuDir, shortcutName);
    const icon = iconPath();
    const opts = {
      target: exePath,
      cwd: path.dirname(exePath),
      description: IS_MONOBLOCK
        ? "Бобочон POS — двухэкранная программа для моноблока"
        : "Бобочон — программа для ноутбука владельца и управления магазином",
      icon,
      iconIndex: 0,
      appUserModelId: IS_MONOBLOCK ? "local.bobojon.monoblock" : "local.bobojon.laptop",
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
  return path.join(distPath(), "index.html");
}

async function loadTargetInWindow(win, hashRoute = "", isCustomer = false) {
  if (isDev) {
    const url = await resolveDevUrl();
    await waitForPort(5175, "127.0.0.1", 120000).catch(() => null);
    const suffix = isCustomer ? "?screen=customer#/customer" : hashRoute;
    await win.loadURL(`${url}/${suffix}`);
    return;
  }
  const htmlFile = appHtmlPath();
  try {
    if (isCustomer) {
      await win.loadFile(htmlFile, {
        search: "screen=customer",
        hash: "/customer",
      });
      return;
    }
    await win.loadFile(htmlFile, hashRoute ? { hash: hashRoute.replace(/^#/, "") } : undefined);
    return;
  } catch (err) {
    writeStartupLog(`loadFile failed (${htmlFile}): ${err?.message || err}, falling back to cloud URL`);
    const suffix = isCustomer ? "/?screen=customer#/customer" : hashRoute ? `/${hashRoute}` : "/";
    await win.loadURL(`${DEFAULT_CLOUD_SERVER}${suffix}`).catch(() => undefined);
  }
}

async function ensureCustomerWindow(forceWindowed = false) {
  let { customerDisplay } = resolveDisplays();

  if (customerWin && !customerWin.isDestroyed()) {
    if (customerDisplay) {
      placeOnDisplay(customerWin, customerDisplay, { fullscreen: true });
      customerWin.showInactive();
    } else if (forceWindowed) {
      customerWin.show();
    }
    sendCustomerState();
    setTimeout(() => focusCashierWindow(), 60);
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
      preload: preloadPath(),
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
      show: false,
    });
  } else {
    customerWin = new BrowserWindow({
      ...baseOpts,
      width: 1024,
      height: 768,
      frame: true,
    });
  }

  await loadTargetInWindow(customerWin, "#/customer", true);
  if (customerDisplay && customerWin && !customerWin.isDestroyed()) {
    customerWin.showInactive();
  }
  customerWin.webContents.on("did-finish-load", () => {
    sendCustomerState();
    setTimeout(() => focusCashierWindow(), 60);
  });
  customerWin.on("closed", () => {
    customerWin = null;
  });
  setTimeout(() => focusCashierWindow(), 80);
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

function applyDisplaysLayout() {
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
}

function swapScreensNow() {
  const cfg = readConfig();
  const next = writeConfig({ swapScreens: !cfg.swapScreens });
  if (IS_MONOBLOCK && process.platform === "win32" && screen.getAllDisplays().length < 2) {
    ensureWindowsExtendedDisplays();
    setTimeout(() => applyDisplaysLayout(), 1500);
  }
  applyDisplaysLayout();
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
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.loadFile(path.join(__dirname, "setup.html"));
  return win;
}

function registerAppShortcuts() {
  const bindings = [
    ["CommandOrControl+Shift+S", () => createSetupWindow()],
    ["F5", () => void clearCacheAndReloadBoth()],
    ["CommandOrControl+R", () => void clearCacheAndReloadBoth()],
  ];
  if (IS_MONOBLOCK) {
    bindings.push(
      ["F8", () => swapScreensNow()],
      ["F9", () => swapScreensNow()],
      ["CommandOrControl+Alt+X", () => swapScreensNow()],
      ["CommandOrControl+Shift+X", () => swapScreensNow()],
    );
  }
  for (const [accelerator, handler] of bindings) {
    try {
      globalShortcut.register(accelerator, handler);
    } catch (err) {
      console.warn("globalShortcut error:", accelerator, err);
    }
  }
}

function registerIpc() {
  ipcMain.handle("get-app-mode", () => APP_MODE);
  ipcMain.handle("get-data-path", () => app.getPath("userData"));
  ipcMain.handle("get-sync-server-url", () => `http://127.0.0.1:${SYNC_PORT}`);
  ipcMain.handle("get-lan-sync-url", () => preferredLanUrl());
  ipcMain.handle("get-lan-addresses", () => lanAddresses());
  ipcMain.handle("is-sync-server-ready", () => syncServerReady);
  ipcMain.handle("get-app-version", () => app.getVersion());
  ipcMain.handle("get-server-mode", async () => {
    const cfg = readConfig();
    if (!IS_MONOBLOCK && syncServerReady) {
      try {
        const res = await fetch(`http://127.0.0.1:${SYNC_PORT}/api/system/network-status`);
        if (res.ok) {
          const netSt = await res.json();
          return {
            ...cfg,
            isShopServer: !!(cfg.isShopServer || netSt.isShopServer),
            tunnelUrl: netSt.tunnelUrl || cfg.tunnelUrl || "",
            lanUrl: netSt.lanUrl || cfg.lanUrl || preferredLanUrl(),
            wanUrl: netSt.wanUrl || "",
            tunnelStatus: netSt.tunnelStatus || "idle",
            tunnelHealthy: netSt.tunnelHealthy ?? null,
          };
        }
      } catch {
        /* ignore */
      }
    }
    return cfg;
  });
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
    if (IS_MONOBLOCK) {
      return {
        ok: false,
        error: "Моноблок работает как кассовый терминал. Сервер включается на ноутбуке владельца под паролем директора.",
      };
    }
    await startSyncServer({ forceServer: true });
    installBackgroundServerAutostart();
    await waitForPort(SYNC_PORT, "127.0.0.1", 30000);
    syncServerReady = true;
    const lanUrl = preferredLanUrl();
    const localUrl = `http://127.0.0.1:${SYNC_PORT}`;
    let tunnelUrl = "";
    let wanUrl = "";
    try {
      const r = await fetch(`${localUrl}/become-server`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shopName: shopName || "Бобочон" }),
      });
      if (r.ok) {
        const j = await r.json();
        tunnelUrl = j.tunnelUrl || "";
        wanUrl = j.wanUrl || "";
      }
    } catch {
      /* ignore */
    }
    const cfg = writeConfig({
      isShopServer: true,
      lanUrl,
      tunnelUrl,
      syncUrl: localUrl,
      serverUrl: localUrl,
      shopName: shopName || "Бобочон",
    });
    ensureWindowsShortcuts();
    return {
      ok: true,
      lanUrl,
      tunnelUrl,
      wanUrl,
      localUrl,
      lanAddresses: lanAddresses(),
      config: cfg,
    };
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

async function createMainWindow() {
  if (IS_MONOBLOCK) {
    const { cashierDisplay, customerDisplay } = resolveDisplays();
    const b = cashierDisplay.bounds;

    cashierWin = new BrowserWindow({
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      minWidth: 1024,
      minHeight: 700,
      show: true,
      title: "Бобочон POS — Моноблок",
      backgroundColor: "#f4f7fb",
      autoHideMenuBar: true,
      fullscreen: process.platform === "win32" || !!customerDisplay,
      icon: iconPath(),
      webPreferences: {
        preload: preloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    cashierWin.show();
    cashierWin.focus();
    await loadTargetInWindow(cashierWin, "", false);

    if (customerDisplay) {
      await ensureCustomerWindow(false);
    }
  } else {
    // Режим ноутбука владельца Windows (стандартное окно)
    cashierWin = new BrowserWindow({
      width: 1420,
      height: 880,
      minWidth: 1024,
      minHeight: 680,
      show: true,
      title: "Бобочон — Управление и сервер магазина",
      backgroundColor: "#f4f7fb",
      autoHideMenuBar: true,
      icon: iconPath(),
      webPreferences: {
        preload: preloadPath(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    cashierWin.show();
    cashierWin.focus();
    await loadTargetInWindow(cashierWin, "");
  }

  cashierWin.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  // Если ноутбук владельца работает как сервер магазина — при нажатии на крестик (X)
  // запускаем фоновый демон сервера и нормально закрываем GUI-окно, чтобы процесс окна не зависал в фоне!
  cashierWin.on("close", () => {
    if (!IS_MONOBLOCK && readConfig().isShopServer) {
      try {
        const script = serverScriptPath();
        if (fs.existsSync(script) && !syncServerProcess) {
          const child = spawn(process.execPath, [script], {
            cwd: path.dirname(script),
            detached: true,
            env: {
              ...process.env,
              ELECTRON_RUN_AS_NODE: "1",
              BOBOJON_SYNC_PORT: String(SYNC_PORT),
              BOBOJON_DATA_DIR: serverDataDir(),
              BOBOJON_DIST: externalDistPath(),
              BOBOJON_LAN_URL: preferredLanUrl(),
              BOBOJON_FORCE_SERVER: "1",
            },
            stdio: "ignore",
            windowsHide: true,
          });
          child.unref?.();
        }
      } catch {
        /* ignore */
      }
    }
  });

  cashierWin.on("closed", () => {
    cashierWin = null;
    if (customerWin && !customerWin.isDestroyed()) {
      customerWin.close();
    }
    customerWin = null;
  });
}

const createWindow = createMainWindow;

app.whenReady().then(async () => {
  writeStartupLog(`app.whenReady: mode=${APP_MODE}, headless=${isHeadlessServerFlag}, execPath=${process.execPath}`);
  registerIpc();
  registerAppShortcuts();

  // Если запущен скрытый фоновый демон при старте Windows (`--headless-server`),
  // поднимаем встроенный сервер + Cloudflare-туннель в фоне без открытия окна!
  if (isHeadlessServerFlag) {
    if (await isPortListening(SYNC_PORT)) {
      app.quit();
      return;
    }
    await startEmbeddedServer({ forceServer: true });
    return;
  }

  // 1) СРАЗУ открываем главное окно программы (< 0.1 сек) ДО запуска встроенного сервера!
  await createMainWindow();

  // 2) В фоне запускаем локальный сервер и создаём ярлыки Windows
  setTimeout(() => ensureWindowsShortcuts(), 800);

  if (!IS_MONOBLOCK) {
    const cfg = readConfig();
    if (cfg.isShopServer) {
      installBackgroundServerAutostart();
    }
    void startEmbeddedServer({ forceServer: cfg.isShopServer });
  } else {
    screen.on("display-added", () => {
      if (cashierWin && !cashierWin.isDestroyed()) {
        applyDisplaysLayout();
      }
    });
    screen.on("display-metrics-changed", () => {
      if (cashierWin && !cashierWin.isDestroyed()) {
        applyDisplaysLayout();
      }
    });
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createMainWindow();
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", () => {
  if (isHeadlessServerFlag) {
    return;
  }
  stopSyncServerIfNotShopServer();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  isQuitting = true;
  stopSyncServerIfNotShopServer();
});
