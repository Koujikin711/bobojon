/** Пустые числовые поля: без залипшего 0, type=text + inputMode="decimal". */

export function parseNum(raw: string): number | null {
  const s = String(raw ?? "").trim().replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function numOr(raw: string, fallback = 0): number {
  return parseNum(raw) ?? fallback;
}

/** В инпуте ноль не показывать, пока человек сам его не написал. */
export function formatNumInput(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n) || n === 0) return "";
  return String(n);
}
