import { useEffect, useState } from "react";
import { db } from "../db";
import type { AppSettings } from "../types";
import { pullSync, pushSync, saveLocalBackup, importBackupJson } from "../core/sync";

export function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [msg, setMsg] = useState("");
  const [syncReady, setSyncReady] = useState(false);
  const [version, setVersion] = useState("");

  useEffect(() => {
    db.settings.get("main").then((s) => setSettings(s ?? null));
    window.electronAPI?.isSyncServerReady().then(setSyncReady).catch(() => setSyncReady(false));
    window.electronAPI?.getAppVersion().then(setVersion).catch(() => setVersion("web"));
  }, []);

  async function save() {
    if (!settings) return;
    settings.revisedAt = Date.now();
    await db.settings.put(settings);
    setMsg("Сохранено");
  }

  if (!settings) return <div>Загрузка…</div>;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <h1 style={{ margin: 0 }}>Настройки</h1>
      <div className="card stack" style={{ maxWidth: 640 }}>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Название магазина</span>
          <input className="input" value={settings.shopName} onChange={(e) => setSettings({ ...settings, shopName: e.target.value })} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">ID кассы</span>
          <input className="input" value={settings.cashRegisterId} onChange={(e) => setSettings({ ...settings, cashRegisterId: e.target.value })} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Подвал чека</span>
          <input className="input" value={settings.receiptFooter} onChange={(e) => setSettings({ ...settings, receiptFooter: e.target.value })} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">URL LAN-синхронизации</span>
          <input className="input" value={settings.syncUrl} onChange={(e) => setSettings({ ...settings, syncUrl: e.target.value })} />
        </label>
        <button className="btn" type="button" onClick={save}>Сохранить</button>
        {msg && <div className="muted">{msg}</div>}
      </div>

      <div className="card stack" style={{ maxWidth: 640 }}>
        <h2 style={{ margin: 0 }}>LAN-синхронизация (:3851)</h2>
        <div className="muted">Локальный сервер: {syncReady ? "работает" : "недоступен / не Electron"} · версия {version || "—"}</div>
        <div className="row">
          <button className="btn secondary" type="button" onClick={async () => setMsg((await pushSync(settings.syncUrl)).message)}>Отправить на сервер</button>
          <button className="btn secondary" type="button" onClick={async () => setMsg((await pullSync(settings.syncUrl)).message)}>Забрать с сервера</button>
          <button className="btn secondary" type="button" onClick={async () => setMsg(`Бэкап: ${await saveLocalBackup()}`)}>Бэкап</button>
          <button className="btn secondary" type="button" onClick={() => window.electronAPI?.openDataFolder()}>Папка данных</button>
        </div>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Восстановить из JSON</span>
          <input
            type="file"
            accept=".json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              await importBackupJson(await f.text());
              setMsg("Бэкап восстановлен — перезайдите");
              setSettings(await db.settings.get("main") || settings);
            }}
          />
        </label>
      </div>
    </div>
  );
}
