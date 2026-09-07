import { useEffect, useRef, useState } from "react";
import { importProductsFromExcel } from "../core/importExcel";
import { db } from "../db";

export function ImportPage() {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [fileName, setFileName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  async function refreshCount() {
    setCount(await db.products.filter((p) => p.active).count());
  }

  useEffect(() => {
    void refreshCount();
  }, []);

  async function importBuf(buf: ArrayBuffer, label: string) {
    setBusy(true);
    setMsg(`Импорт «${label}»…`);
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
    setFileName(file.name);
    await importBuf(await file.arrayBuffer(), file.name);
  }

  async function loadBundled() {
    setBusy(true);
    try {
      const base = import.meta.env.BASE_URL || "./";
      const url = `${base}client-price.xlsx`;
      const res = await fetch(`${url}?t=${Date.now()}`);
      if (!res.ok) throw new Error(`Встроенный прайс не найден (${res.status})`);
      setFileName("client-price.xlsx (встроенный)");
      await importBuf(await res.arrayBuffer(), "встроенный прайс");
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

      <div className="card stack" style={{ maxWidth: 720 }}>
        <p style={{ marginTop: 0 }}>
          Файл берётся <strong>с компьютера</strong> — тот Excel, который прислал клиент
          (колонки: Номгуи Бор, количество, единица, код, НАРХИ АСЛИ, опт, дона, склад, дукон).
        </p>
        <p className="muted" style={{ marginTop: 0 }}>
          Кнопка «встроенный» — запасной вариант: копия прайса уже лежит в приложении
          и подставляется только при самом первом запуске. Свой файл с компьютера после
          загрузки остаётся в базе и больше не сбрасывается при обновлении страницы.
        </p>
        <div className="row">
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls"
            disabled={busy}
            style={{ display: "none" }}
            onChange={(e) => {
              void onFile(e.target.files?.[0] || null);
              e.target.value = "";
            }}
          />
          <button className="btn" type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
            Выбрать Excel с компьютера
          </button>
          <button className="btn secondary" type="button" disabled={busy} onClick={loadBundled}>
            Встроенный прайс
          </button>
        </div>
        {fileName && <div className="muted">Последний файл: {fileName}</div>}
        {msg && (
          <div className="mono" style={{ color: "var(--cyan)" }}>
            {msg}
          </div>
        )}
      </div>
    </div>
  );
}
