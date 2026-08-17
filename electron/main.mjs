import { app, BrowserWindow, ipcMain, nativeTheme, shell } from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.join(__dirname, "..");
const isDev = process.env.ELECTRON_DEV === "1";
const SYNC_PORT = Number(process.env.BOBOJON_SYNC_PORT) || 3851;
const SYNC_URL = `http://127.0.0.1:${SYNC_PORT}`;

let syncServerProcess = null;
let syncServerReady = false;

nativeTheme.themeSource = "light";

function serverScriptPath() {
  if (app.isPackaged) return path.join(process.resourcesPath, "server", "index.mjs");
  return path.join(projectRoot, "server", "index.mjs");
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

function startSyncServer() {
  if (syncServerProcess) return;
  const script = serverScriptPath();
  const dataDir = serverDataDir();
  syncServerProcess = spawn(process.execPath, [script], {
    cwd: path.dirname(script),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      BOBOJON_SYNC_PORT: String(SYNC_PORT),
      BOBOJON_DATA_DIR: dataDir,
    },
    stdio: "ignore",
    windowsHide: true,
  });
  syncServerProcess.on("error", () => {
    syncServerReady = false;
  });
  syncServerProcess.on("exit", () => {
    syncServerReady = false;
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
  await fs.mkdir(backupsDir(), { recursive: true });
}

async function resolveDevUrl() {
  if (process.env.DEV_SERVER_URL) return process.env.DEV_SERVER_URL.replace(/\/$/, "");
  return "http://127.0.0.1:5175";
}

function registerIpc() {
  ipcMain.handle("get-data-path", () => app.getPath("userData"));
  ipcMain.handle("get-sync-server-url", () => SYNC_URL);
  ipcMain.handle("is-sync-server-ready", () => syncServerReady);
  ipcMain.handle("get-app-version", () => app.getVersion());
  ipcMain.handle("open-data-folder", async () => {
    await shell.openPath(app.getPath("userData"));
  });
  ipcMain.handle("save-backup", async (_e, filename, content) => {
    await ensureBackupsDir();
    const safe = String(filename).replace(/[^\w.\-а-яА-ЯёЁ]+/g, "_");
    const full = path.join(backupsDir(), safe);
    await fs.writeFile(full, content, "utf8");
    return full;
  });
  ipcMain.handle("list-backups", async () => {
    await ensureBackupsDir();
    const files = await fs.readdir(backupsDir());
    return files.filter((f) => f.endsWith(".json")).sort().reverse();
  });
  ipcMain.handle("read-backup", async (_e, filename) => {
    const safe = String(filename).replace(/[^\w.\-а-яА-ЯёЁ]+/g, "_");
    return fs.readFile(path.join(backupsDir(), safe), "utf8");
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
  const win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: "Бобочон",
    backgroundColor: "#f4f7fb",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    const url = await resolveDevUrl();
    await waitForPort(5175, "127.0.0.1", 120000).catch(() => null);
    await win.loadURL(url);
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    await win.loadFile(path.join(projectRoot, "dist", "index.html"));
  }
}

app.whenReady().then(async () => {
  registerIpc();
  startSyncServer();
  waitForPort(SYNC_PORT, "127.0.0.1", 20000)
    .then(() => {
      syncServerReady = true;
    })
    .catch(() => {
      syncServerReady = false;
    });
  await createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  stopSyncServer();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => stopSyncServer());
