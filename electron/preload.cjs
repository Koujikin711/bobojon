const { contextBridge, ipcRenderer } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

function detectSyncAppMode() {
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

const appMode = detectSyncAppMode();

const bridge = {
  isElectron: true,
  appMode,
  isMonoblock: appMode === "monoblock",
  isLaptop: appMode === "laptop",
  getAppMode: () => ipcRenderer.invoke("get-app-mode"),
  getDataPath: () => ipcRenderer.invoke("get-data-path"),
  getSyncServerUrl: () => ipcRenderer.invoke("get-sync-server-url"),
  getLanSyncUrl: () => ipcRenderer.invoke("get-lan-sync-url"),
  getLanAddresses: () => ipcRenderer.invoke("get-lan-addresses"),
  isSyncServerReady: () => ipcRenderer.invoke("is-sync-server-ready"),
  getAppVersion: () => ipcRenderer.invoke("get-app-version"),
  getServerMode: () => ipcRenderer.invoke("get-server-mode"),
  getDefaultServer: () => ipcRenderer.invoke("get-default-server"),
  saveServer: (url) => ipcRenderer.invoke("save-server", url),
  openSetup: () => ipcRenderer.invoke("open-setup"),
  openCustomerScreen: () => ipcRenderer.invoke("open-customer-screen"),
  swapScreens: () => ipcRenderer.invoke("swap-screens"),
  reloadApp: () => ipcRenderer.invoke("clear-cache-and-reload"),
  becomeShopServer: (shopName) => ipcRenderer.invoke("become-shop-server", shopName),
  openDataFolder: () => ipcRenderer.invoke("open-data-folder"),
  saveBackup: (filename, content) => ipcRenderer.invoke("save-backup", filename, content),
  listBackups: () => ipcRenderer.invoke("list-backups"),
  readBackup: (filename) => ipcRenderer.invoke("read-backup", filename),
  printHtml: (html) => ipcRenderer.invoke("print-html", html),
  pushCustomerState: (payload) => ipcRenderer.send("push-customer-state", payload),
  onCustomerState: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("customer-state", handler);
    return () => ipcRenderer.removeListener("customer-state", handler);
  },
};

contextBridge.exposeInMainWorld("electronAPI", bridge);
contextBridge.exposeInMainWorld("bobojonPos", bridge);
