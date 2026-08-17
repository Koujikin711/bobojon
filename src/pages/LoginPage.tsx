import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { ROLE_LABELS } from "../types";

export function LoginPage() {
  const { login } = useAuth();
  const [loginName, setLoginName] = useState("director");
  const [password, setPassword] = useState("1234");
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

  return (
    <div className="login-wrap">
      <form className="login-card stack" onSubmit={onSubmit}>
        <div>
          <div className="brand" style={{ fontSize: 34, fontWeight: 800, color: "var(--cyan)" }}>
            Бобочон
          </div>
          <p className="muted" style={{ margin: "8px 0 0" }}>
            Касса · склад · бухгалтерия · аналитика
          </p>
        </div>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Логин</span>
          <input className="input mono" value={loginName} onChange={(e) => setLoginName(e.target.value)} autoFocus />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          <span className="muted">Пароль</span>
          <input className="input mono" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div style={{ color: "var(--danger)" }}>{error}</div>}
        <button className="btn" type="submit" disabled={busy}>
          {busy ? "Вход…" : "Войти"}
        </button>
        <div className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
          director / 1234 ({ROLE_LABELS.director})
          <br />
          seller / 1111 · accountant / 2222 · warehouse / 3333
        </div>
      </form>
    </div>
  );
}
