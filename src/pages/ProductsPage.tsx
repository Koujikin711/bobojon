import { useEffect, useMemo, useState } from "react";
import { liveQuery } from "dexie";
import { db, uid } from "../db";
import type { Product } from "../types";
import { useAuth } from "../context/AuthContext";
import { formatMoney, formatQty } from "../core/money";
import { downloadBlob, exportProductsXlsx } from "../core/exportExcel";
import { NumberField } from "../components/NumberField";
import { formatNumInput, numOr } from "../core/numInput";

type FormState = {
  name: string;
  code: string;
  unit: string;
  saleUnit: string;
  costPrice: string;
  wholesalePrice: string;
  retailPrice: string;
  comparePrice: string;
  qtyWarehouse: string;
  qtyShop: string;
  barcode?: string;
  note?: string;
  active: boolean;
};

const emptyForm = (): FormState => ({
  name: "",
  code: "",
  unit: "штук",
  saleUnit: "штук",
  costPrice: "",
  wholesalePrice: "",
  retailPrice: "",
  comparePrice: "",
  qtyWarehouse: "",
  qtyShop: "",
  active: true,
});

function productToForm(p: Product): FormState {
  return {
    name: p.name,
    code: p.code || "",
    unit: p.unit,
    saleUnit: p.saleUnit || p.unit,
    costPrice: formatNumInput(p.costPrice),
    wholesalePrice: formatNumInput(p.wholesalePrice),
    retailPrice: formatNumInput(p.retailPrice),
    comparePrice: formatNumInput(p.comparePrice || null),
    qtyWarehouse: formatNumInput(p.qtyWarehouse),
    qtyShop: formatNumInput(p.qtyShop),
    barcode: p.barcode,
    note: p.note,
    active: p.active,
  };
}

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
      setMsg("Укажите название товара");
      return;
    }
    const now = Date.now();
    const fields = {
      name,
      code: form.code.trim(),
      unit: form.unit.trim() || "штук",
      saleUnit: form.saleUnit.trim() || form.unit.trim() || "штук",
      costPrice: numOr(form.costPrice, 0),
      wholesalePrice: numOr(form.wholesalePrice, 0),
      retailPrice: numOr(form.retailPrice, 0),
      comparePrice: numOr(form.comparePrice, 0),
      qtyWarehouse: numOr(form.qtyWarehouse, 0),
      qtyShop: numOr(form.qtyShop, 0),
      barcode: form.barcode?.trim() || undefined,
      note: form.note?.trim() || undefined,
      active: form.active,
    };
    if (editId) {
      const prev = await db.products.get(editId);
      if (!prev) return;
      await db.products.put({
        ...prev,
        ...fields,
        updatedAt: now,
      });
      setMsg("Товар сохранён");
    } else {
      await db.products.add({
        id: uid("prod"),
        ...fields,
        createdAt: now,
        updatedAt: now,
      });
      setMsg("Товар добавлен");
    }
    setForm(emptyForm());
    setEditId(null);
    const settings = await db.settings.get("main");
    if (settings) {
      settings.revisedAt = Date.now();
      await db.settings.put(settings);
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("bobojon-db-changed", { detail: { revisedAt: Date.now() } }));
    }
  }

  function startEdit(p: Product) {
    setEditId(p.id);
    setForm(productToForm(p));
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1 style={{ margin: 0 }}>Товары ({products.length})</h1>
        <div className="row">
          <input className="input" style={{ width: 260 }} placeholder="Поиск по названию или коду…" value={q} onChange={(e) => setQ(e.target.value)} />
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
          <h2 style={{ margin: 0 }}>{editId ? "Редактирование товара" : "Новый товар"}</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Название товара *</span>
              <input
                className="input"
                placeholder="Напр.: Молния 20 см чёрная"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Код / артикул</span>
              <input
                className="input"
                placeholder="Напр.: M-20-BLK"
                value={form.code || ""}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Единица учёта</span>
              <input
                className="input"
                placeholder="штук, метр, рулон, пачка"
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value })}
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Единица продажи</span>
              <input
                className="input"
                placeholder="штук, метр, пачка"
                value={form.saleUnit || ""}
                onChange={(e) => setForm({ ...form, saleUnit: e.target.value })}
              />
            </label>
            {allow("products.cost") && (
              <label className="stack" style={{ gap: 4 }}>
                <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Цена закупа (сомони)</span>
                <NumberField
                  placeholder="Напр.: 3.50"
                  value={form.costPrice}
                  onChange={(costPrice) => setForm({ ...form, costPrice })}
                />
              </label>
            )}
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Оптовая цена (сомони)</span>
              <NumberField
                placeholder="Напр.: 5.00"
                value={form.wholesalePrice}
                onChange={(wholesalePrice) => setForm({ ...form, wholesalePrice })}
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Розничная цена (сомони)</span>
              <NumberField
                placeholder="Напр.: 7.00"
                value={form.retailPrice}
                onChange={(retailPrice) => setForm({ ...form, retailPrice })}
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Остаток на складе</span>
              <NumberField
                placeholder="Кол-во на складе"
                value={form.qtyWarehouse}
                onChange={(qtyWarehouse) => setForm({ ...form, qtyWarehouse })}
              />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Остаток в дуконе (магазине)</span>
              <NumberField
                placeholder="Кол-во в дуконе"
                value={form.qtyShop}
                onChange={(qtyShop) => setForm({ ...form, qtyShop })}
              />
            </label>
            <label className="row" style={{ alignSelf: "end", paddingBottom: 10 }}>
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Активен в продаже
            </label>
          </div>
          <div className="row">
            <button className="btn" type="button" onClick={save}>
              {editId ? "Сохранить изменения" : "Добавить товар"}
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
            {filtered.map((p) => (
              <tr key={p.id} style={{ opacity: p.active ? 1 : 0.5 }}>
                <td>{p.name}</td>
                <td>{p.unit}</td>
                {allow("products.cost") && <td>{formatMoney(p.costPrice)}</td>}
                <td>{formatMoney(p.wholesalePrice)}</td>
                <td>{formatMoney(p.retailPrice)}</td>
                <td>{formatQty(p.qtyWarehouse)}</td>
                <td>{formatQty(p.qtyShop)}</td>
                <td>
                  {allow("products.edit") && (
                    <button className="btn secondary" type="button" onClick={() => startEdit(p)}>
                      Изм.
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
