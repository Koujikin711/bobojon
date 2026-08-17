const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  isElectron: true,
  getDataPath: () => ipcRenderer.invoke("get-data-path"),
  getSyncServerUrl: () => ipcRenderer.invoke("get-sync-server-url"),
  isSyncServerReady: () => ipcRenderer.invoke("is-sync-server-ready"),
  getAppVersion: () => ipcRenderer.invoke("get-app-version"),
  openDataFolder: () => ipcRenderer.invoke("open-data-folder"),
  saveBackup: (filename, content) => ipcRenderer.invoke("save-backup", filename, content),
  listBackups: () => ipcRenderer.invoke("list-backups"),
  readBackup: (filename) => ipcRenderer.invoke("read-backup", filename),
  printHtml: (html) => ipcRenderer.invoke("print-html", html),
});
