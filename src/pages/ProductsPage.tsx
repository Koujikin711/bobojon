import { useEffect, useMemo, useState } from "react";
import { liveQuery } from "dexie";
import { db, uid } from "../db";
import type { Product } from "../types";
import { useAuth } from "../context/AuthContext";
import { formatMoney, formatQty } from "../core/money";
import { downloadBlob, exportProductsXlsx } from "../core/exportExcel";

const emptyForm = (): Omit<Product, "id" | "createdAt" | "updatedAt"> => ({
  name: "",
  code: "",
  unit: "штук",
  saleUnit: "штук",
  costPrice: 0,
  wholesalePrice: 0,
  retailPrice: 0,
  comparePrice: 0,
  qtyWarehouse: 0,
  qtyShop: 0,
  active: true,
});

export function ProductsPage() {
  const { allow } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [q, setQ] = useState("");
  const [form, setForm] = useState(emptyForm());
  const [editId, setEditId] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const sub = liveQuery(() => db.products.orderBy("name").toArray()).subscribe(setProducts);
    return () => sub.unsubscribe();
  }, []);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return products;
    return products.filter((p) => p.name.toLowerCase().includes(s) || (p.code || "").toLowerCase().includes(s));
  }, [products, q]);

  async function save() {
    if (!allow("products.edit")) {
      setMsg("Нет прав на изменение");
      return;
    }
    const name = form.name.trim();
    if (!name) {
      setMsg("Укажите название");
      return;
    }
    const now = Date.now();
    if (editId) {
      const prev = await db.products.get(editId);
      if (!prev) return;
      await db.products.put({
        ...prev,
        ...form,
        name,
        updatedAt: now,
      });
      setMsg("Сохранено");
    } else {
      await db.products.add({
        id: uid("prod"),
        ...form,
        name,
        createdAt: now,
        updatedAt: now,
      });
      setMsg("Товар создан");
    }
    setForm(emptyForm());
    setEditId(null);
    const settings = await db.settings.get("main");
    if (settings) {
      settings.revisedAt = Date.now();
      await db.settings.put(settings);
    }
  }

  function startEdit(p: Product) {
    setEditId(p.id);
    setForm({
      name: p.name,
      code: p.code || "",
      unit: p.unit,
      saleUnit: p.saleUnit || p.unit,
      costPrice: p.costPrice,
      wholesalePrice: p.wholesalePrice,
      retailPrice: p.retailPrice,
      comparePrice: p.comparePrice || 0,
      qtyWarehouse: p.qtyWarehouse,
      qtyShop: p.qtyShop,
      barcode: p.barcode,
      note: p.note,
      active: p.active,
    });
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Товары ({products.length})</h1>
        <div className="row">
          <input className="input" style={{ width: 260 }} placeholder="Поиск…" value={q} onChange={(e) => setQ(e.target.value)} />
          {allow("export") && (
            <button
              className="btn secondary"
              type="button"
              onClick={async () => downloadBlob(await exportProductsXlsx(), "products.xlsx")}
            >
              Excel
            </button>
          )}
        </div>
      </div>

      {allow("products.edit") && (
        <div className="card stack">
          <h2>{editId ? "Редактирование" : "Новый товар"}</h2>
          <div className="form-grid">
            <input className="input" placeholder="Название" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input className="input" placeholder="Код" value={form.code || ""} onChange={(e) => setForm({ ...form, code: e.target.value })} />
            <input className="input" placeholder="Ед." value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
            <input className="input" placeholder="Ед. продажи" value={form.saleUnit || ""} onChange={(e) => setForm({ ...form, saleUnit: e.target.value })} />
            {allow("products.cost") && (
              <input
                className="input"
                type="number"
                placeholder="Закуп"
                value={form.costPrice}
                onChange={(e) => setForm({ ...form, costPrice: Number(e.target.value) })}
              />
            )}
            <input
              className="input"
              type="number"
              placeholder="Опт"
              value={form.wholesalePrice}
              onChange={(e) => setForm({ ...form, wholesalePrice: Number(e.target.value) })}
            />
            <input
              className="input"
              type="number"
              placeholder="Розница"
              value={form.retailPrice}
              onChange={(e) => setForm({ ...form, retailPrice: Number(e.target.value) })}
            />
            <label className="field">
              <span>В продаже</span>
              <span className="row">
                <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                Показывать в кассе и на складе
              </span>
              <span className="muted">Снять галочку — товар спрячется, из базы не удалится.</span>
            </label>
          </div>
          <div className="row">
            <button className="btn" type="button" onClick={save}>
              Сохранить
            </button>
            {editId && (
              <button
                className="btn secondary"
                type="button"
                onClick={() => {
                  setEditId(null);
                  setForm(emptyForm());
                }}
              >
                Отмена
              </button>
            )}
            {msg && <span className="muted">{msg}</span>}
          </div>
        </div>
      )}

      <div className="card" style={{ overflow: "auto" }}>
        <table className="table">
          <thead>
            <tr>
              <th>Название</th>
              <th>Ед.</th>
              {allow("products.cost") && <th>Закуп</th>}
              <th>Опт</th>
              <th>Розница</th>
              <th>Склад</th>
              <th>Дукон</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((p) => {
              const total = p.qtyWarehouse + p.qtyShop;
              return (
              <tr key={p.id} className={total <= 0 && p.active ? "out" : undefined} style={{ opacity: p.active ? 1 : 0.5 }}>
                <td>{p.name}</td>
                <td>{p.unit}</td>
                {allow("products.cost") && <td>{formatMoney(p.costPrice)}</td>}
                <td>{formatMoney(p.wholesalePrice)}</td>
                <td>{formatMoney(p.retailPrice)}</td>
                <td className={p.qtyWarehouse <= 0 ? "qty-zero" : undefined}>{formatQty(p.qtyWarehouse)}</td>
                <td className={p.qtyShop <= 0 ? "qty-zero" : undefined}>{formatQty(p.qtyShop)}</td>
                <td>
                  {allow("products.edit") && (
                    <button className="btn secondary" type="button" onClick={() => startEdit(p)}>
                      Изм.
                    </button>
                  )}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
