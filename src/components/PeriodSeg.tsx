import { type RangeKey } from "../core/analytics";

const OPTIONS: Array<{ key: RangeKey; label: string }> = [
  { key: "day", label: "День" },
  { key: "week", label: "Неделя" },
  { key: "month", label: "Месяц" },
  { key: "all", label: "Всё" },
];

export function PeriodSeg({
  value,
  onChange,
}: {
  value: RangeKey;
  onChange: (range: RangeKey) => void;
}) {
  return (
    <div className="seg">
      {OPTIONS.map((opt) => (
        <button
          key={opt.key}
          className={`btn secondary${value === opt.key ? " active" : ""}`}
          type="button"
          onClick={() => onChange(opt.key)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
