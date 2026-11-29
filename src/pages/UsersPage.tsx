import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { db, hashPassword, touchRevisedAt, uid } from "../db";
import { useAuth } from "../context/AuthContext";
import { syncNow } from "../core/sync";
import type { Role, User } from "../types";
import { ROLE_LABELS } from "../types";

const DEFAULT_PASSWORDS: Record<string, string> = {
  director: "1234",
  seller: "1111",
  accountant: "2222",
  warehouse: "3333",
};

export function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [login, setLogin] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("seller");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [newPass, setNewPass] = useState("");
  const [showPasswords, setShowPasswords] = useState(true);

  useEffect(() => {
    const sub = liveQuery(() => db.users.orderBy("login").toArray()).subscribe(setUsers);
    return () => sub.unsubscribe();
  }, []);

  function displayPasswordFor(u: User): string {
    if (u.plainPassword) return u.plainPassword;
    const def = DEFAULT_PASSWORDS[u.login.toLowerCase()];
    return def || "задан";
  }

  async function create() {
    try {
      const cleanLogin = login.trim().toLowerCase();
      if (!cleanLogin) throw new Error("Введите логин");
      const cleanPass = password.trim() || "1111";
      const exists = await db.users.where("login").equals(cleanLogin).first();
      if (exists) throw new Error("Логин занят");
      const now = Date.now();
      await db.users.add({
        id: uid("user"),
        login: cleanLogin,
        name: name.trim() || cleanLogin,
        role,
        passwordHash: await hashPassword(cleanPass),
        plainPassword: cleanPass,
        active: true,
        createdAt: now,
        updatedAt: now,
      });
      await touchRevisedAt();
      void syncNow(true);
      setLogin("");
      setName("");
      setPassword("");
      setMsg(`Пользователь «${cleanLogin}» создан (пароль: ${cleanPass})`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function toggle(u: User) {
    const now = Date.now();
    await db.users.put({ ...u, active: !u.active, updatedAt: now });
    await touchRevisedAt();
    void syncNow(true);
  }

  function startEditPass(u: User) {
    setEditingId(u.id);
    setNewPass(u.plainPassword || DEFAULT_PASSWORDS[u.login.toLowerCase()] || "");
    setMsg("");
  }

  async function savePass(u: User) {
    const p = newPass.trim();
    if (!p) {
      setMsg("Введите новый пароль");
      return;
    }
    const now = Date.now();
    await db.users.put({
      ...u,
      passwordHash: await hashPassword(p),
      plainPassword: p,
      updatedAt: now,
    });
    await touchRevisedAt();
    void syncNow(true);
    setEditingId(null);
    setNewPass("");
    setMsg(`Пароль для «${u.login}» изменён на: ${p}`);
  }

  async function remove(u: User) {
    if (me?.id === u.id) {
      setMsg("Нельзя удалить себя");
      return;
    }
    if (u.role === "director") {
      const otherDirectors = users.filter((x) => x.role === "director" && x.id !== u.id);
      if (otherDirectors.length === 0) {
        setMsg("Нельзя удалить последнего директора");
        return;
      }
    }
    if (!confirm(`Удалить сотрудника «${u.name}» (${u.login})?`)) return;
    await db.users.delete(u.id);
    await touchRevisedAt();
    void syncNow(true);
    setMsg(`Удалён: ${u.login}`);
  }

  return (
    <div className="page">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
        <h1>Пользователи и пароли</h1>
        <button className="btn secondary" type="button" onClick={() => setShowPasswords((v) => !v)}>
          {showPasswords ? "🙈 Скрыть пароли" : "👁 Показать пароли"}
        </button>
      </div>
      <div className="card row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
        <label className="stack" style={{ width: 150, gap: 4 }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Логин</span>
          <input className="input" placeholder="Логин" value={login} onChange={(e) => setLogin(e.target.value)} />
        </label>
        <label className="stack" style={{ width: 170, gap: 4 }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Имя сотрудника</span>
          <input className="input" placeholder="Имя" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="stack" style={{ width: 170, gap: 4 }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Роль</span>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
              <option key={r} value={r}>{ROLE_LABELS[r]}</option>
            ))}
          </select>
        </label>
        <label className="stack" style={{ width: 140, gap: 4 }}>
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Пароль</span>
          <input className="input" placeholder="Например 1111" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="btn" type="button" onClick={create}>+ Создать</button>
        {msg && <span className="msg">{msg}</span>}
      </div>
      <div className="card">
        <table className="table">
          <thead>
            <tr><th>Логин</th><th>Имя</th><th>Роль</th><th>Пароль</th><th>Статус</th><th>Действия</th></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td><strong>{u.login}</strong></td>
                <td>{u.name}</td>
                <td>{ROLE_LABELS[u.role]}</td>
                <td>
                  {editingId === u.id ? (
                    <div className="row" style={{ gap: 6 }}>
                      <input
                        className="input"
                        style={{ width: 120 }}
                        placeholder="Новый пароль"
                        value={newPass}
                        autoFocus
                        onChange={(e) => setNewPass(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void savePass(u);
                          if (e.key === "Escape") setEditingId(null);
                        }}
                      />
                      <button className="btn" type="button" onClick={() => void savePass(u)}>Сохранить</button>
                      <button className="btn secondary" type="button" onClick={() => setEditingId(null)}>Отмена</button>
                    </div>
                  ) : (
                    <code style={{ fontSize: 14, fontWeight: 700, padding: "2px 8px", borderRadius: 6, background: "#f1f5f9" }}>
                      {showPasswords ? displayPasswordFor(u) : "••••"}
                    </code>
                  )}
                </td>
                <td>{u.active ? "активен" : "выкл"}</td>
                <td className="row">
                  <button className="btn secondary" type="button" onClick={() => startEditPass(u)}>
                    Изменить пароль
                  </button>
                  <button className="btn secondary" type="button" onClick={() => void toggle(u)}>
                    {u.active ? "Выкл" : "Вкл"}
                  </button>
                  <button className="btn danger" type="button" onClick={() => void remove(u)} disabled={me?.id === u.id}>
                    Удалить
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
