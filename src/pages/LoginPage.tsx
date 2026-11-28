import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { ROLE_LABELS } from "../types";

const TOUCH_ROWS = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
  ["z", "x", "c", "v", "b", "n", "m", "_", "-", "."],
];

const QUICK_ACCOUNTS = [
  { label: `Директор (${ROLE_LABELS.director})`, login: "director", pass: "1234" },
  { label: "Продавец (касса)", login: "seller", pass: "1111" },
  { label: "Бухгалтер", login: "accountant", pass: "2222" },
  { label: "Склад", login: "warehouse", pass: "3333" },
];

export function LoginPage() {
  const { login } = useAuth();
  const [loginName, setLoginName] = useState("director");
  const [password, setPassword] = useState("1234");
  const [activeField, setActiveField] = useState<"login" | "password">("login");
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [shift, setShift] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(loginName, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function pressKey(ch: string) {
    const out = shift ? ch.toUpperCase() : ch;
    if (activeField === "login") {
      setLoginName((prev) => prev + out);
    } else {
      setPassword((prev) => prev + out);
    }
  }

  function backspace() {
    if (activeField === "login") {
      setLoginName((prev) => prev.slice(0, -1));
    } else {
      setPassword((prev) => prev.slice(0, -1));
    }
  }

  function clearField() {
    if (activeField === "login") setLoginName("");
    else setPassword("");
  }

  return (
    <div className="login-wrap" style={{ padding: 16 }}>
      <form className="login-card stack" onSubmit={onSubmit} style={{ width: showKeyboard ? "min(620px, 96vw)" : "min(460px, 95vw)" }}>
        <div>
          <div className="brand" style={{ fontSize: 32, fontWeight: 800, color: "var(--cyan)" }}>
            Бобочон
          </div>
          <p className="muted" style={{ margin: "6px 0 0" }}>
            Касса · склад · бухгалтерия · аналитика
          </p>
        </div>

        <div className="stack" style={{ gap: 6 }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Быстрый выбор роли:</span>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
            {QUICK_ACCOUNTS.map((acc) => (
              <button
                key={acc.login}
                type="button"
                className="btn secondary"
                style={{ padding: "8px 10px", fontSize: 12, textAlign: "left" }}
                onClick={() => {
                  setLoginName(acc.login);
                  setPassword(acc.pass);
                }}
              >
                {acc.label}
              </button>
            ))}
          </div>
        </div>

        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Логин</span>
          <input
            className="input mono"
            value={loginName}
            onFocus={() => setActiveField("login")}
            onChange={(e) => setLoginName(e.target.value)}
            placeholder="director"
            autoFocus
          />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Пароль</span>
          <input
            className="input mono"
            type="password"
            value={password}
            onFocus={() => setActiveField("password")}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••"
          />
        </label>

        {error && <div style={{ color: "var(--danger)" }}>{error}</div>}

        <div className="row" style={{ gap: 8 }}>
          <button className="btn" type="submit" disabled={busy} style={{ flex: 1 }}>
            {busy ? "Вход…" : "Войти в систему"}
          </button>
          <button
            type="button"
            className="btn secondary"
            onClick={() => setShowKeyboard((v) => !v)}
            title="Экранная клавиатура для сенсорного моноблока"
          >
            ⌨ Клавиатура
          </button>
        </div>

        {showKeyboard && (
          <div
            className="stack"
            style={{
              gap: 6,
              padding: 10,
              borderRadius: 12,
              background: "#f8fafc",
              border: "1px solid var(--border)",
            }}
          >
            <div className="row" style={{ justifyContent: "space-between", fontSize: 12 }}>
              <span className="muted">
                Ввод в поле: <strong>{activeField === "login" ? "Логин" : "Пароль"}</strong>
              </span>
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className="btn ghost" style={{ padding: "4px 8px", fontSize: 12 }} onClick={() => setActiveField("login")}>
                  Поле «Логин»
                </button>
                <button type="button" className="btn ghost" style={{ padding: "4px 8px", fontSize: 12 }} onClick={() => setActiveField("password")}>
                  Поле «Пароль»
                </button>
              </div>
            </div>
            {TOUCH_ROWS.map((row, idx) => (
              <div key={idx} style={{ display: "grid", gridTemplateColumns: `repeat(${row.length}, 1fr)`, gap: 4 }}>
                {row.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    className="btn secondary"
                    style={{ padding: "10px 0", fontSize: 15, fontWeight: 700 }}
                    onClick={() => pressKey(ch)}
                  >
                    {shift ? ch.toUpperCase() : ch}
                  </button>
                ))}
              </div>
            ))}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
              <button type="button" className="btn secondary" onClick={() => setShift((s) => !s)}>
                {shift ? "⇧ ЗАГЛАВНЫЕ" : "⇧ строчные"}
              </button>
              <button type="button" className="btn secondary" onClick={backspace}>
                ⌫ Стереть
              </button>
              <button type="button" className="btn ghost" onClick={clearField}>
                Очистить
              </button>
            </div>
          </div>
        )}

        <div
          className="stack"
          style={{
            gap: 8,
            paddingTop: 10,
            borderTop: "1px solid var(--border)",
          }}
        >
          <div className="muted" style={{ fontSize: 12, textAlign: "center" }}>
            Ссылки для установки программ:
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
            <Link
              to="/install?platform=laptop"
              className="btn secondary"
              style={{ textAlign: "center", textDecoration: "none", fontSize: 12, padding: "9px 6px" }}
            >
              💻 Ноутбук (Windows)
            </Link>
            <Link
              to="/install?platform=monoblock"
              className="btn secondary"
              style={{ textAlign: "center", textDecoration: "none", fontSize: 12, padding: "9px 6px" }}
            >
              🖥 Моноблок POS
            </Link>
            <Link
              to="/install?platform=android"
              className="btn secondary"
              style={{ textAlign: "center", textDecoration: "none", fontSize: 12, padding: "9px 6px" }}
            >
              📱 Android
            </Link>
          </div>
        </div>
      </form>
    </div>
  );
}
