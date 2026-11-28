import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { becomeShopServer, connectToLanServer } from "../core/sync";
import { db } from "../db";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const WIN_ZIP_HREF = "/downloads/Bobojon-POS-Terminal-win64.zip";
const WIN_CMD_HREF = "/downloads/Install-Bobojon-POS.cmd";

export function InstallPage() {
  const [searchParams] = useSearchParams();
  const focusPlatform = searchParams.get("platform");
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installMsg, setInstallMsg] = useState("");
  const [serverRedirectUrl, setServerRedirectUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const isElectron = !!window.electronAPI?.isElectron;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://bobojon-koujikin.mia0.amvera.tech";
  const androidInstallUrl = serverRedirectUrl || origin;
  const qrAndroid = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(androidInstallUrl)}`;

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);

    fetch("/server-redirect")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.redirect?.lanServerUrl) {
          setServerRedirectUrl(d.redirect.lanServerUrl);
        }
      })
      .catch(() => undefined);

    db.settings.get("main").then((s) => {
      if (s?.lanServerUrl) setServerRedirectUrl(s.lanServerUrl);
    });

    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  async function handleAndroidInstall() {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setInstallMsg("Приложение Бобочон устанавливается на главный экран Android!");
      }
      setDeferredPrompt(null);
      return;
    }
    setInstallMsg(
      "В браузере Chrome на Android нажмите меню ⋮ (три точки в правом верхнем углу) → «Установить приложение» (или «Добавить на главный экран»). Иконка «Бобочон» появится на рабочем столе телефона!"
    );
  }

  async function handleMakeMonoblockServer() {
    setBusy(true);
    setInstallMsg("Перенос данных с Amvera и запуск сервера моноблока…");
    try {
      const s = await db.settings.get("main");
      const res = await becomeShopServer(s?.shopName || "Бобочон");
      setInstallMsg(res.message);
      if (res.lanUrl) setServerRedirectUrl(res.lanUrl);
    } finally {
      setBusy(false);
    }
  }

  async function handleSwitchPhoneToMonoblock() {
    if (!serverRedirectUrl) return;
    setBusy(true);
    try {
      const res = await connectToLanServer(serverRedirectUrl);
      setInstallMsg(res.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap" style={{ alignItems: "flex-start", padding: "24px 16px", overflowY: "auto" }}>
      <div className="stack" style={{ maxWidth: 820, width: "100%", margin: "0 auto", gap: 18 }}>
        <div className="card stack" style={{ gap: 10 }}>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div className="muted" style={{ fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase", fontWeight: 700 }}>
                Бобочон POS — Моноблок и Android
              </div>
              <h1 style={{ margin: "4px 0 0", fontSize: 26 }}>Установка программы моноблока и приложения для телефона</h1>
            </div>
            <Link to="/login" className="btn secondary" style={{ textDecoration: "none" }}>
              ← В кассу / Вход
            </Link>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Все данные (товары, остатки, продажи, приходы, долги) автоматически сохраняются при переходе с облака Amvera на локальный сервер моноблока.
          </p>
        </div>

        {/* Блок 1: Программа для моноблока Windows */}
        <section
          className="card stack"
          style={{
            gap: 14,
            border: focusPlatform === "windows" ? "2px solid var(--accent)" : undefined,
          }}
        >
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <span
                style={{
                  display: "inline-block",
                  padding: "3px 10px",
                  borderRadius: 99,
                  background: "rgba(2, 132, 199, 0.12)",
                  color: "var(--accent)",
                  fontSize: 12,
                  fontWeight: 700,
                  marginBottom: 6,
                }}
              >
                Windows 10 / 11 x64 · Двухэкранный POS-терминал
              </span>
              <h2 style={{ margin: 0, fontSize: 22 }}>🖥 Программа Бобочон POS для моноблока</h2>
            </div>
          </div>

          <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
            Готовая программа специально для сенсорного кассового моноблока (по образцу Kabir POS):
            открывается на весь экран, автоматически выводит <strong>Экран покупателя</strong> на второй монитор моноблока,
            имеет кнопку <strong>«Поменять экраны (F8)»</strong> и кнопку <strong>«Сделать сервером»</strong> без единой команды в терминале.
          </p>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10 }}>
            <a
              className="btn"
              href={WIN_ZIP_HREF}
              download="Bobojon-POS-Terminal-win64.zip"
              style={{ textAlign: "center", textDecoration: "none", padding: "14px 16px", fontSize: 15 }}
            >
              ⬇ Скачать программу для моноблока (ZIP)
            </a>
            <a
              className="btn secondary"
              href={WIN_CMD_HREF}
              download="Install-Bobojon-POS.cmd"
              style={{ textAlign: "center", textDecoration: "none", padding: "14px 16px", fontSize: 15 }}
            >
              ⚡ Скачать автоустановщик в 1 клик (.cmd)
            </a>
          </div>

          {isElectron && (
            <div
              className="stack"
              style={{
                gap: 8,
                padding: 14,
                borderRadius: 12,
                background: "#f0fdf4",
                border: "1px solid #86efac",
              }}
            >
              <strong>Вы уже в программе моноблока Бобочон POS!</strong>
              <p className="muted" style={{ margin: 0 }}>
                Нажмите кнопку ниже, чтобы сделать этот моноблок главным сервером магазина: данные с Amvera объединятся с локальной базой, а все Android-телефоны автоматически переключатся на этот моноблок.
              </p>
              <button className="btn" type="button" disabled={busy} onClick={handleMakeMonoblockServer}>
                {busy ? "Настройка сервера…" : "Сделать этот моноблок сервером"}
              </button>
            </div>
          )}

          <div className="stack" style={{ gap: 6, background: "#f8fafc", padding: 14, borderRadius: 12, border: "1px solid var(--border)" }}>
            <strong style={{ fontSize: 14 }}>Как установить на моноблок за 30 секунд:</strong>
            <ol className="muted" style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6, fontSize: 13 }}>
              <li>
                Скачайте <strong>Install-Bobojon-POS.cmd</strong> (он сам скачает и распакует программу в <code>C:\BobojonPOS</code>) или скачайте архив <strong>Bobojon-POS-Terminal-win64.zip</strong> и запустите внутри <code>Install-Bobojon-POS.cmd</code>.
              </li>
              <li>
                На рабочем столе и в меню «Пуск» появится ярлык <strong>«Бобочон POS»</strong>, программа запустится автоматически.
              </li>
              <li>
                В программе нажмите кнопку <strong>«Сделать сервером»</strong> (в левом меню, в кассе или в Настройках) — моноблок станет локальным сервером магазина, сохранив все товары и продажи с Amvera.
              </li>
            </ol>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              Горячие клавиши моноблока: <code>F8</code> или кнопка «Поменять экраны» — поменять мониторы кассира и покупателя · <code>F5</code> — обновить · <code>Ctrl+Shift+S</code> — окно настройки адреса сервера.
            </div>
          </div>
        </section>

        {/* Блок 2: Установка на Android */}
        <section
          className="card stack"
          style={{
            gap: 14,
            border: focusPlatform === "android" ? "2px solid var(--accent)" : undefined,
          }}
        >
          <div>
            <span
              style={{
                display: "inline-block",
                padding: "3px 10px",
                borderRadius: 99,
                background: "rgba(22, 163, 74, 0.12)",
                color: "#15803d",
                fontSize: 12,
                fontWeight: 700,
                marginBottom: 6,
              }}
            >
              Android · Смартфон / Планшет (PWA)
            </span>
            <h2 style={{ margin: 0, fontSize: 22 }}>📱 Установка на телефон Android</h2>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 16, alignItems: "center" }}>
            <div className="stack" style={{ gap: 10 }}>
              <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
                Откройте эту страницу на телефоне Android в браузере Chrome и нажмите кнопку ниже (или отсканируйте QR-код камерой телефона).
                Когда на моноблоке нажмут <strong>«Сделать сервером»</strong>, телефон в одной Wi‑Fi сети автоматически переключится с Amvera на моноблок без потери данных!
              </p>

              <div className="row" style={{ gap: 10 }}>
                <button className="btn" type="button" onClick={handleAndroidInstall} style={{ padding: "13px 18px", fontSize: 15 }}>
                  📲 Установить приложение на Android
                </button>
                {serverRedirectUrl && (
                  <button
                    className="btn secondary"
                    type="button"
                    disabled={busy}
                    onClick={handleSwitchPhoneToMonoblock}
                    style={{ padding: "13px 16px", fontSize: 14 }}
                  >
                    🔄 Подключить телефон к моноблоку ({serverRedirectUrl.replace(/^https?:\/\//, "")})
                  </button>
                )}
              </div>

              <div className="muted" style={{ fontSize: 12, wordBreak: "break-all" }}>
                Прямая ссылка для Android: <a href={androidInstallUrl}>{androidInstallUrl}/#/install?platform=android</a>
              </div>
            </div>

            <div style={{ textAlign: "center" }}>
              <img
                src={qrAndroid}
                alt="QR для Android"
                width={160}
                height={160}
                style={{ borderRadius: 12, border: "1px solid var(--border)", background: "#fff", padding: 6 }}
              />
              <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                Сканируйте с Android
              </div>
            </div>
          </div>

          {installMsg && (
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 10,
                background: "#eff6ff",
                border: "1px solid #93c5fd",
                color: "#1e3a8a",
                fontSize: 14,
              }}
            >
              {installMsg}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
