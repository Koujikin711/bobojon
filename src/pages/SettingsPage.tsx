import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { db } from "../db";
import type { AppSettings } from "../types";
import {
  becomeShopServer,
  connectToLanServer,
  pullSync,
  pushSync,
  saveLocalBackup,
  importBackupJson,
} from "../core/sync";

export function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [msg, setMsg] = useState("");
  const [syncReady, setSyncReady] = useState(false);
  const [version, setVersion] = useState("");
  const [lanUrl, setLanUrl] = useState("");
  const [isServer, setIsServer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [connectUrl, setConnectUrl] = useState("");
  const isElectron = !!window.electronAPI?.isElectron;

  useEffect(() => {
    db.settings.get("main").then((s) => {
      setSettings(s ?? null);
      if (s?.syncUrl) setConnectUrl(s.syncUrl);
      if (s?.isShopServer) setIsServer(true);
      if (s?.lanServerUrl) setLanUrl(s.lanServerUrl);
    });
    window.electronAPI?.isSyncServerReady().then(setSyncReady).catch(() => setSyncReady(false));
    window.electronAPI?.getAppVersion().then(setVersion).catch(() => setVersion("web"));
    window.electronAPI?.getLanSyncUrl().then((u) => {
      if (u) setLanUrl(u);
    }).catch(() => undefined);
    window.electronAPI?.getServerMode().then((m) => {
      if (m?.isShopServer) setIsServer(true);
      if (m?.lanUrl) setLanUrl(m.lanUrl);
    }).catch(() => undefined);
  }, []);

  async function save() {
    if (!settings) return;
    settings.revisedAt = Date.now();
    await db.settings.put(settings);
    setMsg("Сохранено");
  }

  async function onBecomeServer() {
    setBusy(true);
    setMsg("Перенос всех данных с Amvera и настройка сервера моноблока…");
    try {
      const r = await becomeShopServer(settings?.shopName);
      setMsg(r.message);
      if (r.ok) {
        setIsServer(true);
        if (r.lanUrl) setLanUrl(r.lanUrl);
        const next = await db.settings.get("main");
        if (next) {
          setSettings(next);
          setConnectUrl(next.syncUrl);
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function onConnectPhone() {
    setBusy(true);
    try {
      const r = await connectToLanServer(connectUrl);
      setMsg(r.message);
      const next = await db.settings.get("main");
      if (next) setSettings(next);
    } finally {
      setBusy(false);
    }
  }

  if (!settings) return <div>Загрузка…</div>;

  const qrSrc = lanUrl
    ? `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(lanUrl)}`
    : "";

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1 style={{ margin: 0 }}>Настройки и сервер моноблока</h1>
        <Link to="/install" className="btn secondary" style={{ textDecoration: "none" }}>
          🖥📱 Ссылки для установки (Моноблок / Android)
        </Link>
      </div>

      <div className="card stack" style={{ maxWidth: 740, borderColor: "var(--accent)", borderWidth: 2 }}>
        <h2 style={{ margin: 0 }}>Сервер магазина на моноблоке (1 клик без терминала)</h2>
        <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
          При нажатии <strong>«Сделать сервером»</strong> моноблок забирает и объединяет все данные с облака Amvera и локальной базы,
          включает локальный сервер на порту <code>3851</code> и сообщает облаку Amvera новый адрес.
          Моноблок и все Android-телефоны в Wi‑Fi сети автоматически переключаются на этот моноблок без потери данных!
        </p>
        {isElectron && (
          <div className="muted" style={{ fontSize: 13 }}>
            Локальный сервер моноблока: <strong>{syncReady ? "работает" : "готов к запуску"}</strong> · версия {version || "1.0.0"}
            {isServer ? " · режим: ГЛАВНЫЙ СЕРВЕР МАГАЗИНА" : ""}
          </div>
        )}
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <button className="btn" type="button" disabled={busy} onClick={onBecomeServer}>
            {busy ? "Настройка сервера…" : isServer ? "Обновить сервер моноблока и синхронизировать" : "Сделать этот моноблок сервером"}
          </button>
          {isElectron && (
            <>
              <button className="btn secondary" type="button" onClick={() => window.electronAPI?.openCustomerScreen?.()}>
                Открыть 2-й экран покупателя
              </button>
              <button className="btn secondary" type="button" onClick={() => window.electronAPI?.swapScreens?.()}>
                Поменять экраны (F8)
              </button>
            </>
          )}
        </div>
        {lanUrl && (
          <div className="stack" style={{ gap: 8, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
            <div>
              Адрес локального сервера для Android-телефонов: <strong style={{ wordBreak: "break-all" }}>{lanUrl}</strong>
            </div>
            {qrSrc && (
              <img src={qrSrc} alt="QR сервера" width={200} height={200} style={{ borderRadius: 12, background: "#fff", border: "1px solid var(--border)", padding: 6 }} />
            )}
            <div className="muted" style={{ fontSize: 13 }}>
              Телефоны, которые уже открыты в том же Wi‑Fi, переключатся на <code>{lanUrl}</code> автоматически. Также можно отсканировать QR-код камерой телефона.
            </div>
            <button
              className="btn secondary"
              type="button"
              style={{ alignSelf: "flex-start" }}
              onClick={async () => {
                await navigator.clipboard?.writeText(lanUrl);
                setMsg("Адрес сервера скопирован в буфер обмена");
              }}
            >
              Скопировать адрес {lanUrl}
            </button>
          </div>
        )}
      </div>

      <div className="card stack" style={{ maxWidth: 740 }}>
        <h2 style={{ margin: 0 }}>Ручное подключение телефона к серверу моноблока</h2>
        <p className="muted" style={{ margin: 0 }}>
          Обычно телефон переключается на моноблок автоматически. Если нужно подключить вручную — введите адрес с экрана моноблока:
        </p>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Адрес сервера моноблока (IP:3851)</span>
          <input
            className="input"
            placeholder="Например: http://192.168.1.10:3851"
            value={connectUrl}
            onChange={(e) => setConnectUrl(e.target.value)}
          />
        </label>
        <button className="btn secondary" type="button" disabled={busy || !connectUrl.trim()} onClick={onConnectPhone}>
          Подключиться к серверу и синхронизировать данные
        </button>
      </div>

      <div className="card stack" style={{ maxWidth: 640 }}>
        <h2 style={{ margin: 0 }}>Параметры кассы и чека</h2>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Название магазина</span>
          <input className="input" placeholder="Например: Бобочон" value={settings.shopName} onChange={(e) => setSettings({ ...settings, shopName: e.target.value })} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">ID кассы</span>
          <input className="input" placeholder="Например: KASSA-1" value={settings.cashRegisterId} onChange={(e) => setSettings({ ...settings, cashRegisterId: e.target.value })} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Подвал чека</span>
          <input className="input" placeholder="Например: Спасибо за покупку!" value={settings.receiptFooter} onChange={(e) => setSettings({ ...settings, receiptFooter: e.target.value })} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Текущий URL синхронизации</span>
          <input className="input" placeholder="https://bobojon-koujikin.mia0.amvera.tech" value={settings.syncUrl} onChange={(e) => setSettings({ ...settings, syncUrl: e.target.value })} />
        </label>
        <button className="btn" type="button" onClick={save}>Сохранить настройки</button>
        {msg && <div style={{ color: "var(--accent)", fontWeight: 600 }}>{msg}</div>}
      </div>

      <div className="card stack" style={{ maxWidth: 640 }}>
        <h2 style={{ margin: 0 }}>Синхронизация и резервная копия</h2>
        <div className="row">
          <button className="btn secondary" type="button" onClick={async () => setMsg((await pushSync(settings.syncUrl)).message)}>Отправить на сервер</button>
          <button className="btn secondary" type="button" onClick={async () => setMsg((await pullSync(settings.syncUrl)).message)}>Забрать с сервера</button>
          <button className="btn secondary" type="button" onClick={async () => setMsg(`Бэкап: ${await saveLocalBackup()}`)}>Сохранить бэкап</button>
          {isElectron && (
            <button className="btn secondary" type="button" onClick={() => window.electronAPI?.openDataFolder()}>Папка данных</button>
          )}
        </div>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Восстановить базу из JSON-файла</span>
          <input
            type="file"
            accept=".json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              await importBackupJson(await f.text());
              setMsg("Бэкап восстановлен — данные обновлены");
              setSettings((await db.settings.get("main")) || settings);
            }}
          />
        </label>
      </div>
    </div>
  );
}
