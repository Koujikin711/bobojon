import type { CSSProperties } from "react";

type Props = {
  value: string;
  onChange: (raw: string) => void;
  placeholder?: string;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
  /** Разрешить минус (долги и т.п.) */
  allowNegative?: boolean;
};

/** Числовое поле без type=number и без нуля, который нельзя стереть. */
export function NumberField({
  value,
  onChange,
  placeholder,
  className = "input",
  style,
  disabled,
  allowNegative = false,
}: Props) {
  return (
    <input
      className={className}
      style={style}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      disabled={disabled}
      placeholder={placeholder}
      value={value}
      onChange={(e) => {
        const next = e.target.value;
        if (next === "") {
          onChange("");
          return;
        }
        const re = allowNegative ? /^-?\d*[.,]?\d*$/ : /^\d*[.,]?\d*$/;
        if (re.test(next)) onChange(next);
      }}
    />
  );
}
