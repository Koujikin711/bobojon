const { contextBridge, ipcRenderer } = require("electron");

const bridge = {
  isElectron: true,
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
