import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { db } from "../db";
import type { AppSettings } from "../types";
import { useAuth } from "../context/AuthContext";
import {
  becomeShopServer,
  canBecomeServer,
  connectToLanServer,
  discoverRemoteLaptopServer,
  isLaptopApp,
  isMonoblockApp,
  pullSync,
  pushSync,
  saveLocalBackup,
  importBackupJson,
} from "../core/sync";

export function SettingsPage() {
  const { user } = useAuth();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [msg, setMsg] = useState("");
  const [syncReady, setSyncReady] = useState(false);
  const [version, setVersion] = useState("");
  const [lanUrl, setLanUrl] = useState("");
  const [tunnelUrl, setTunnelUrl] = useState("");
  const [tunnelStatus, setTunnelStatus] = useState("");
  const [isServer, setIsServer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [connectUrl, setConnectUrl] = useState("");
  const isElectron = !!window.electronAPI?.isElectron;
  const monoblock = isMonoblockApp();
  const laptop = isLaptopApp();
  const showMakeServer = canBecomeServer(user?.role);

  useEffect(() => {
    db.settings.get("main").then((s) => {
      setSettings(s ?? null);
      if (s?.syncUrl) setConnectUrl(s.syncUrl);
      if (s?.isShopServer) setIsServer(true);
      if (s?.lanServerUrl) setLanUrl(s.lanServerUrl);
      if (s?.tunnelUrl) setTunnelUrl(s.tunnelUrl);
    });
    window.electronAPI?.isSyncServerReady().then(setSyncReady).catch(() => setSyncReady(false));
    window.electronAPI?.getAppVersion().then(setVersion).catch(() => setVersion("web"));

    const refreshMode = () => {
      window.electronAPI?.getServerMode().then((m) => {
        if (m?.isShopServer) setIsServer(true);
        if (m?.lanUrl) setLanUrl(m.lanUrl);
        if (m?.tunnelUrl) setTunnelUrl(m.tunnelUrl);
        if (m?.tunnelStatus) setTunnelStatus(m.tunnelStatus);
      }).catch(() => undefined);
    };
    refreshMode();
    const timer = laptop ? window.setInterval(refreshMode, 5000) : undefined;
    return () => {
      if (timer) window.clearInterval(timer);
    };
  }, [laptop]);

  async function save() {
    if (!settings) return;
    settings.revisedAt = Date.now();
    await db.settings.put(settings);
    setMsg("Сохранено");
  }

  async function onBecomeServer() {
    setBusy(true);
    setMsg("Перенос всех данных с Amvera и запуск фонового сервера + интернет-туннеля на ноутбуке…");
    try {
      const r = await becomeShopServer(settings?.shopName);
      setMsg(r.message);
      if (r.ok) {
        setIsServer(true);
        if (r.lanUrl) setLanUrl(r.lanUrl);
        if (r.tunnelUrl) setTunnelUrl(r.tunnelUrl);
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

  async function onRestartTunnel() {
    setBusy(true);
    setMsg("Перезапуск интернет-туннеля Cloudflare…");
    try {
      await fetch("http://127.0.0.1:3851/api/system/tunnel-restart", { method: "POST" });
      setMsg("Туннель перезапускается — новая интернет-ссылка появится через 15–30 секунд.");
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function onConnectRemote() {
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

  async function onAutoFindLaptop() {
    setBusy(true);
    setMsg("Поиск сервера ноутбука владельца через интернет (ntfy / Amvera)…");
    try {
      const found = await discoverRemoteLaptopServer(null);
      if (!found) {
        setMsg("Сервер ноутбука владельца пока не обнаружен в сети. Убедитесь, что ноутбук включён и на нём нажали «Сделать сервером».");
        return;
      }
      setConnectUrl(found);
      const r = await connectToLanServer(found);
      setMsg(r.message);
      const next = await db.settings.get("main");
      if (next) setSettings(next);
    } finally {
      setBusy(false);
    }
  }

  if (!settings) return <div>Загрузка…</div>;

  const primaryRemoteUrl = tunnelUrl || lanUrl;
  const qrSrc = primaryRemoteUrl
    ? `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(primaryRemoteUrl)}`
    : "";

  return (
    <div className="page">
      <div className="page-head">
        <h1>Настройки</h1>
        <Link to="/install" className="btn secondary" style={{ textDecoration: "none" }}>
          💻🖥📱 Установка (Ноутбук / Моноблок / Android)
        </Link>
      </div>

      {/* Блок «Сделать сервером» — ТОЛЬКО для владельца (director) в программе для ноутбука Windows */}
      {showMakeServer && (
        <div className="card stack" style={{ maxWidth: 760, borderColor: "var(--accent)", borderWidth: 2 }}>
          <h2 style={{ margin: 0 }}>Сервер магазина на ноутбуке владельца (фоновый режим + интернет-туннель)</h2>
          <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
            Одна кнопка без терминала: этот ноутбук забирает и объединяет все данные с облака Amvera,
            запускает <strong>независимый фоновый сервер</strong> и <strong>интернет-туннель Cloudflare</strong> (как в проекте «Шины»).
            <br />
            <strong>Окно программы «Бобочон» держать открытым не нужно!</strong> Пока ноутбук включён и подключён к интернету,
            сервер работает скрыто в фоне, а Моноблок в магазине и все Android-телефоны подключаются к нему удалённо через интернет!
          </p>
          <div className="muted" style={{ fontSize: 13 }}>
            Фоновый сервер ноутбука: <strong>{syncReady ? "работает" : "готов к запуску"}</strong> · версия {version || "1.1.0"}
            {isServer ? " · ✓ РЕЖИМ ГЛАВНОГО СЕРВЕРА АКТИВЕН (работает даже при закрытом окне)" : ""}
          </div>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <button className="btn" type="button" disabled={busy} onClick={onBecomeServer}>
              {busy
                ? "Настройка фонового сервера…"
                : isServer
                  ? "Обновить сервер и синхронизировать данные"
                  : "Сделать сервером"}
            </button>
            {isServer && (
              <button className="btn secondary" type="button" disabled={busy} onClick={onRestartTunnel}>
                Перезапустить интернет-туннель
              </button>
            )}
          </div>

          {(tunnelUrl || lanUrl) && (
            <div className="stack" style={{ gap: 10, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
              <div className="stack" style={{ gap: 4 }}>
                <div>
                  🌐 <strong>Интернет-ссылка (для Моноблока и телефонов без Wi‑Fi, из любого места):</strong>{" "}
                  {tunnelUrl ? (
                    <strong style={{ color: "var(--accent)", wordBreak: "break-all" }}>{tunnelUrl}</strong>
                  ) : (
                    <span className="muted">
                      {tunnelStatus === "starting"
                        ? "запускается cloudflared (подождите 15–30 сек)…"
                        : "ожидание интернет-туннеля…"}
                    </span>
                  )}
                </div>
                {lanUrl && (
                  <div>
                    📶 <strong>Локальный Wi‑Fi адрес:</strong> <code style={{ wordBreak: "break-all" }}>{lanUrl}</code>
                  </div>
                )}
              </div>

              {qrSrc && (
                <div className="row" style={{ gap: 16, alignItems: "center" }}>
                  <img
                    src={qrSrc}
                    alt="QR сервера ноутбука"
                    width={180}
                    height={180}
                    style={{ borderRadius: 12, background: "#fff", border: "1px solid var(--border)", padding: 6 }}
                  />
                  <div className="stack" style={{ gap: 8 }}>
                    <div className="muted" style={{ fontSize: 13 }}>
                      Моноблок и Android-телефоны переключаются на этот ноутбук автоматически через интернет.
                      Также можно отсканировать QR-код камерой телефона.
                    </div>
                    <button
                      className="btn secondary"
                      type="button"
                      style={{ alignSelf: "flex-start" }}
                      onClick={async () => {
                        await navigator.clipboard?.writeText(primaryRemoteUrl);
                        setMsg("Ссылка скопирована в буфер обмена");
                      }}
                    >
                      Скопировать ссылку {primaryRemoteUrl}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* На Моноблоке POS: управление двумя экранами */}
      {monoblock && (
        <div className="card stack" style={{ maxWidth: 740 }}>
          <h2 style={{ margin: 0 }}>Кассовый моноблок (2 экрана)</h2>
          <p className="muted" style={{ margin: 0 }}>
            Моноблок автоматически подключается через интернет к серверу на ноутбуке владельца.
          </p>
          <div className="row" style={{ gap: 10 }}>
            <button className="btn secondary" type="button" onClick={() => window.electronAPI?.openCustomerScreen?.()}>
              Открыть 2-й экран покупателя
            </button>
            <button className="btn secondary" type="button" onClick={() => window.electronAPI?.swapScreens?.()}>
              Поменять экраны кассира и покупателя (F8)
            </button>
          </div>
        </div>
      )}

      {/* Подключение к серверу ноутбука владельца (на Моноблоке и телефонах) */}
      {!showMakeServer && (
        <div className="card stack" style={{ maxWidth: 740 }}>
          <h2 style={{ margin: 0 }}>Подключение к серверу ноутбука владельца</h2>
          <p className="muted" style={{ margin: 0 }}>
            Когда владелец нажимает «Сделать сервером» на своём ноутбуке, это устройство переключается на него через интернет автоматически.
            Вы также можете найти сервер ноутбука кнопкой ниже или указать ссылку вручную:
          </p>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <button className="btn" type="button" disabled={busy} onClick={onAutoFindLaptop}>
              🔍 Найти сервер ноутбука в интернете автоматически
            </button>
          </div>
          <label className="stack" style={{ gap: 4 }}>
            <span className="muted">Или укажите интернет-ссылку / IP ноутбука вручную</span>
            <input
              className="input"
              placeholder="Например: https://xxxx.trycloudflare.com или http://192.168.1.10:3851"
              value={connectUrl}
              onChange={(e) => setConnectUrl(e.target.value)}
            />
          </label>
          <button className="btn secondary" type="button" disabled={busy || !connectUrl.trim()} onClick={onConnectRemote}>
            Подключиться по указанному адресу
          </button>
        </div>
      )}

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
          <span className="muted">Текущий сервер синхронизации</span>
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
