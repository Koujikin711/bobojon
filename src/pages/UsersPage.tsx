import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { db, hashPassword, uid } from "../db";
import { useAuth } from "../context/AuthContext";
import type { Role, User } from "../types";
import { ROLE_LABELS } from "../types";

export function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [login, setLogin] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("seller");
  const [password, setPassword] = useState("1111");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const sub = liveQuery(() => db.users.orderBy("login").toArray()).subscribe(setUsers);
    return () => sub.unsubscribe();
  }, []);

  async function create() {
    try {
      const exists = await db.users.where("login").equals(login.trim().toLowerCase()).first();
      if (exists) throw new Error("Логин занят");
      await db.users.add({
        id: uid("user"),
        login: login.trim().toLowerCase(),
        name: name.trim() || login,
        role,
        passwordHash: await hashPassword(password),
        active: true,
        createdAt: Date.now(),
      });
      setLogin("");
      setName("");
      setMsg("Пользователь создан");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function toggle(u: User) {
    await db.users.put({ ...u, active: !u.active });
  }

  async function resetPass(u: User) {
    const p = prompt("Новый пароль", "1111");
    if (!p) return;
    await db.users.put({ ...u, passwordHash: await hashPassword(p) });
    setMsg(`Пароль обновлён: ${u.login}`);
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
    setMsg(`Удалён: ${u.login}`);
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <h1 style={{ margin: 0 }}>Пользователи и роли</h1>
      <div className="card row">
        <input className="input" style={{ width: 140 }} placeholder="Логин" value={login} onChange={(e) => setLogin(e.target.value)} />
        <input className="input" style={{ width: 160 }} placeholder="Имя" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="select" style={{ width: 160 }} value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
          ))}
        </select>
        <input className="input" style={{ width: 120 }} placeholder="Пароль" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button className="btn" type="button" onClick={create}>Создать</button>
        {msg && <span className="muted">{msg}</span>}
      </div>
      <div className="card">
        <table className="table">
          <thead>
            <tr><th>Логин</th><th>Имя</th><th>Роль</th><th>Статус</th><th></th></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.login}</td>
                <td>{u.name}</td>
                <td>{ROLE_LABELS[u.role]}</td>
                <td>{u.active ? "активен" : "выкл"}</td>
                <td className="row">
                  <button className="btn secondary" type="button" onClick={() => toggle(u)}>{u.active ? "Выкл" : "Вкл"}</button>
                  <button className="btn secondary" type="button" onClick={() => resetPass(u)}>Пароль</button>
                  <button className="btn danger" type="button" onClick={() => remove(u)} disabled={me?.id === u.id}>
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
