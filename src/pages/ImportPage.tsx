import { useEffect, useState } from "react";
import { importProductsFromExcel } from "../core/importExcel";
import { db } from "../db";

export function ImportPage() {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState<number | null>(null);

  async function refreshCount() {
    setCount(await db.products.count());
  }

  useEffect(() => {
    void refreshCount();
  }, []);

  async function importBuf(buf: ArrayBuffer, label: string) {
    setBusy(true);
    setMsg(`Импорт ${label}…`);
    try {
      const res = await importProductsFromExcel(buf, { replaceFromFile: true, deactivateMissing: true });
      await refreshCount();
      setMsg(
        `Готово: создано ${res.created}, обновлено ${res.updated}, отключено ${res.deactivated}, пропущено ${res.skipped}. Активных: ${(await db.products.filter((p) => p.active).toArray()).length}`,
      );
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function onFile(file: File | null) {
    if (!file) return;
    await importBuf(await file.arrayBuffer(), file.name);
  }

  async function loadBundled() {
    setBusy(true);
    try {
      const base = import.meta.env.BASE_URL || "./";
      const url = `${base}client-price.xlsx`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Файл не найден (${res.status}). Положите Excel в public/client-price.xlsx`);
      await importBuf(await res.arrayBuffer(), "прайс клиента");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div>
        <h1 className="page-title">Импорт Excel</h1>
        <div className="muted">Прайс клиента · сейчас в базе: {count ?? "…"} SKU</div>
      </div>
      <div className="card stack" style={{ maxWidth: 680 }}>
        <p className="muted" style={{ marginTop: 0 }}>
          Формат: «Номгуи Бор», количество, единица, код, НАРХИ АСЛИ, опт, дона, склад, дукон.
        </p>
        <div className="row">
          <button className="btn" type="button" disabled={busy} onClick={loadBundled}>
            Загрузить прайс клиента (встроенный)
          </button>
          <input type="file" accept=".xlsx,.xls" disabled={busy} onChange={(e) => onFile(e.target.files?.[0] || null)} />
        </div>
        {msg && (
          <div className="mono" style={{ color: "var(--cyan)" }}>
            {msg}
          </div>
        )}
      </div>
    </div>
  );
}
