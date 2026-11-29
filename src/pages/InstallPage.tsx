import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { becomeShopServer, canBecomeServer, connectToLanServer, discoverRemoteLaptopServer } from "../core/sync";
import { db } from "../db";
import laptopCmdContent from "../../public/downloads/Bobojon-Laptop.cmd?raw";
import posCmdContent from "../../public/downloads/Bobojon-POS.cmd?raw";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DOWNLOAD_ORIGIN =
  typeof window !== "undefined" &&
  (window.location.protocol === "http:" || window.location.protocol === "https:") &&
  !window.location.hostname.startsWith("127.") &&
  window.location.hostname !== "localhost"
    ? window.location.origin
    : "https://bobojon-koujikin.mia0.amvera.tech";

const LAPTOP_SETUP_EXE_HREF = `${DOWNLOAD_ORIGIN}/nb-setup.exe`;
const LAPTOP_ZIP_HREF = `${DOWNLOAD_ORIGIN}/nb.zip`;
const LAPTOP_SETUP_ZIP_HREF = `${DOWNLOAD_ORIGIN}/nb-setup.zip`;
const LAPTOP_CMD_HREF = `${DOWNLOAD_ORIGIN}/downloads/Bobojon-Laptop.cmd`;
const MONOBLOCK_SETUP_EXE_HREF = `${DOWNLOAD_ORIGIN}/pos-setup.exe`;
const MONOBLOCK_ZIP_HREF = `${DOWNLOAD_ORIGIN}/pos.zip`;
const MONOBLOCK_SETUP_ZIP_HREF = `${DOWNLOAD_ORIGIN}/pos-setup.zip`;
const MONOBLOCK_CMD_HREF = `${DOWNLOAD_ORIGIN}/downloads/Bobojon-POS.cmd`;
const ANDROID_APK_HREF = `${DOWNLOAD_ORIGIN}/app.apk`;

function triggerCmdBlobDownload(content: string, filename: string, fallbackUrl: string) {
  try {
    const crlfContent = content.replace(/\r?\n/g, "\r\n");
    const blob = new Blob([crlfContent], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch {
    window.location.assign(fallbackUrl);
  }
}

export function InstallPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const focusPlatform = searchParams.get("platform");
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installMsg, setInstallMsg] = useState("");
  const [serverRedirectUrl, setServerRedirectUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const showMakeServer = canBecomeServer(user?.role);

  const qrAndroid = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(ANDROID_APK_HREF)}`;

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);

    discoverRemoteLaptopServer(null)
      .then((found) => {
        if (found) setServerRedirectUrl(found);
      })
      .catch(() => undefined);

    db.settings.get("main").then((s) => {
      if (s?.tunnelUrl) setServerRedirectUrl(s.tunnelUrl);
      else if (s?.lanServerUrl) setServerRedirectUrl(s.lanServerUrl);
    });

    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  async function handleAndroidPwaInstall() {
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
      "Нажмите «🤖 Скачать на Android (Bobojon.apk)» выше для установки приложения, либо в браузере Chrome нажмите меню ⋮ → «Установить приложение».",
    );
  }

  async function handleMakeLaptopServer() {
    setBusy(true);
    setInstallMsg("Перенос данных с Amvera и запуск фонового сервера + интернет-туннеля на ноутбуке владельца…");
    try {
      const s = await db.settings.get("main");
      const res = await becomeShopServer(s?.shopName || "Бобочон");
      setInstallMsg(res.message);
      if (res.tunnelUrl || res.lanUrl) setServerRedirectUrl(res.tunnelUrl || res.lanUrl || "");
    } finally {
      setBusy(false);
    }
  }

  async function handleSwitchToLaptopServer() {
    setBusy(true);
    try {
      const target = serverRedirectUrl || (await discoverRemoteLaptopServer(null));
      if (!target) {
        setInstallMsg("Сервер ноутбука владельца пока не найден. Убедитесь, что ноутбук включён и на нём нажали «Сделать сервером».");
        return;
      }
      const res = await connectToLanServer(target);
      setInstallMsg(res.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap" style={{ alignItems: "flex-start", padding: "24px 16px", overflowY: "auto" }}>
      <div className="stack" style={{ maxWidth: 860, width: "100%", margin: "0 auto", gap: 18 }}>
        <div className="card stack" style={{ gap: 10 }}>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
            <div>
              <div className="muted" style={{ fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase", fontWeight: 700 }}>
                Бобочон — 3 программы для магазина
              </div>
              <h1 style={{ margin: "4px 0 0", fontSize: 25 }}>Установка: Ноутбук владельца · Моноблок POS · Android</h1>
            </div>
            <Link to={user ? "/" : "/login"} className="btn secondary" style={{ textDecoration: "none" }}>
              ← {user ? "Вернуться в программу" : "Вход в программу"}
            </Link>
          </div>
          <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
            1) На <strong>ноутбук владельца</strong> ставится программа для Windows (внутри под паролем директора есть кнопка <strong>«Сделать сервером»</strong> — сервер работает в фоне даже при закрытом окне!).
            <br />
            2) На <strong>кассовый моноблок</strong> ставится двухэкранная программа Моноблока POS (Кассир + Экран покупателя, F8).
            <br />
            3) На <strong>телефоны Android</strong> ставится приложение <code>Bobojon.apk</code>. Моноблок и телефоны автоматически подключаются к ноутбуку владельца через интернет с сохранением всех данных!
          </p>
        </div>

        {/* 1. Программа для Ноутбука владельца (Windows) */}
        <section
          className="card stack"
          style={{
            gap: 14,
            border: focusPlatform === "laptop" || focusPlatform === "windows" ? "2px solid var(--accent)" : undefined,
          }}
        >
          <div>
            <span
              style={{
                display: "inline-block",
                padding: "3px 10px",
                borderRadius: 99,
                background: "rgba(14, 165, 233, 0.14)",
                color: "var(--accent)",
                fontSize: 12,
                fontWeight: 700,
                marginBottom: 6,
              }}
            >
              1. Ноутбук владельца / ПК (Windows 10 / 11 x64) · Главный сервер в фоне
            </span>
            <h2 style={{ margin: 0, fontSize: 22 }}>💻 Программа для Ноутбука владельца (Windows)</h2>
          </div>

          <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
            Программа для ноутбука владельца. Когда владелец входит под своим паролем (<code>director</code>), в меню и настройках доступна кнопка <strong>«Сделать сервером»</strong>.
            После одного нажатия ноутбук сохраняет все данные с Amvera и запускает фоновый сервер + интернет-туннель (по образцу проекта «Шины»).
            <strong> Держать окно программы открытым не нужно</strong> — пока ноутбук включён и подключён к интернету, сервер работает в фоне!
          </p>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
            <a
              className="btn"
              href={LAPTOP_SETUP_EXE_HREF}
              style={{ textAlign: "center", textDecoration: "none", padding: "14px 16px", fontSize: 15 }}
            >
              ⬇ Скачать установщик (Bobojon-Laptop-Setup.exe)
            </a>
            <a
              className="btn secondary"
              href={LAPTOP_ZIP_HREF}
              style={{ textAlign: "center", textDecoration: "none", padding: "14px 16px", fontSize: 15 }}
            >
              ⬇ Скачать архив для Ноутбука (ZIP)
            </a>
            <a
              className="btn secondary"
              href={LAPTOP_SETUP_ZIP_HREF}
              style={{ textAlign: "center", textDecoration: "none", padding: "14px 16px", fontSize: 15 }}
            >
              ⚡ Установщик в ZIP (без блокировки Edge)
            </a>
            <button
              className="btn secondary"
              type="button"
              onClick={() => triggerCmdBlobDownload(laptopCmdContent, "Bobojon-Laptop.cmd", LAPTOP_CMD_HREF)}
              style={{ textAlign: "center", padding: "14px 16px", fontSize: 15, cursor: "pointer" }}
            >
              ⚡ Скрипт (.cmd)
            </button>
          </div>

          {showMakeServer && (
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
              <strong>Вы вошли как директор в программе для ноутбука!</strong>
              <button className="btn" type="button" disabled={busy} onClick={handleMakeLaptopServer}>
                {busy ? "Настройка фонового сервера…" : "Сделать этот ноутбук сервером"}
              </button>
            </div>
          )}
        </section>

        {/* 2. Программа для Моноблока POS (2 экрана, по образцу Kabir POS) */}
        <section
          className="card stack"
          style={{
            gap: 14,
            border: focusPlatform === "monoblock" ? "2px solid var(--accent)" : undefined,
          }}
        >
          <div>
            <span
              style={{
                display: "inline-block",
                padding: "3px 10px",
                borderRadius: 99,
                background: "rgba(168, 85, 247, 0.14)",
                color: "#7e22ce",
                fontSize: 12,
                fontWeight: 700,
                marginBottom: 6,
              }}
            >
              2. Кассовый Моноблок (Windows 10 / 11 x64) · Двухэкранный POS-терминал
            </span>
            <h2 style={{ margin: 0, fontSize: 22 }}>🖥 Программа Бобочон POS для Моноблока (2 экрана)</h2>
          </div>

          <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
            Отдельная программа специально для кассового моноблока в магазине (по образцу <code>Kabir POS</code>):
            открывается на весь экран, автоматически выводит <strong>Экран покупателя</strong> на второй монитор моноблока,
            имеет кнопку <strong>«Поменять экраны (F8)»</strong> и сенсорную клавиатуру.
            Кнопки «Сделать сервером» на моноблоке нет — моноблок сам автоматически подключается через интернет к серверу на ноутбуке владельца!
          </p>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
            <a
              className="btn"
              href={MONOBLOCK_SETUP_EXE_HREF}
              style={{ textAlign: "center", textDecoration: "none", padding: "14px 16px", fontSize: 15 }}
            >
              ⬇ Скачать установщик POS (Bobojon-POS-Setup.exe)
            </a>
            <a
              className="btn secondary"
              href={MONOBLOCK_ZIP_HREF}
              style={{ textAlign: "center", textDecoration: "none", padding: "14px 16px", fontSize: 15 }}
            >
              ⬇ Скачать архив для Моноблока POS (ZIP)
            </a>
            <a
              className="btn secondary"
              href={MONOBLOCK_SETUP_ZIP_HREF}
              style={{ textAlign: "center", textDecoration: "none", padding: "14px 16px", fontSize: 15 }}
            >
              ⚡ Установщик POS в ZIP (без блокировки Edge)
            </a>
            <button
              className="btn secondary"
              type="button"
              onClick={() => triggerCmdBlobDownload(posCmdContent, "Bobojon-POS.cmd", MONOBLOCK_CMD_HREF)}
              style={{ textAlign: "center", padding: "14px 16px", fontSize: 15, cursor: "pointer" }}
            >
              ⚡ Скрипт POS (.cmd)
            </button>
          </div>
        </section>

        {/* 3. Приложение для Android */}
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
                background: "rgba(22, 163, 74, 0.14)",
                color: "#15803d",
                fontSize: 12,
                fontWeight: 700,
                marginBottom: 6,
              }}
            >
              3. Телефон / Планшет Android · Удалённая работа через интернет
            </span>
            <h2 style={{ margin: 0, fontSize: 22 }}>📱 Приложение для Android (Bobojon.apk и PWA)</h2>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 16, alignItems: "center" }}>
            <div className="stack" style={{ gap: 10 }}>
              <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
                Скачайте готовое приложение <strong>Bobojon.apk</strong> (по образцу <code>Shiny.apk</code>) или установите веб-приложение в 1 клик.
                Приложение ставится один раз и автоматически подключается через интернет к серверу на ноутбуке владельца из любого города и любой сети!
              </p>

              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                <a
                  className="btn"
                  href={ANDROID_APK_HREF}
                  style={{ textDecoration: "none", padding: "13px 18px", fontSize: 15 }}
                >
                  🤖 Скачать на Android (Bobojon.apk)
                </a>
                <button className="btn secondary" type="button" onClick={handleAndroidPwaInstall} style={{ padding: "13px 16px", fontSize: 14 }}>
                  📲 Установить через браузер (PWA)
                </button>
                {serverRedirectUrl && (
                  <button
                    className="btn secondary"
                    type="button"
                    disabled={busy}
                    onClick={handleSwitchToLaptopServer}
                    style={{ padding: "13px 16px", fontSize: 14 }}
                  >
                    🔄 Подключиться к ноутбуку ({serverRedirectUrl.replace(/^https?:\/\//, "")})
                  </button>
                )}
              </div>
            </div>

            <div style={{ textAlign: "center" }}>
              <img
                src={qrAndroid}
                alt="QR для скачивания Bobojon.apk"
                width={156}
                height={156}
                style={{ borderRadius: 12, border: "1px solid var(--border)", background: "#fff", padding: 6 }}
              />
              <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                QR для скачивания APK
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
