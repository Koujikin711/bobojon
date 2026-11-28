import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatMoney } from "../core/money";

const NEON = {
  cyan: "#0b8f9e",
  magenta: "#c43d8a",
  violet: "#5b5bd6",
  lime: "#2f9e6b",
  warn: "#c47a12",
  grid: "rgba(21,32,51,0.08)",
  text: "#667892",
};

const tooltipStyle = {
  background: "#ffffff",
  border: "1px solid #d7e0ea",
  borderRadius: 12,
  color: "#152033",
  boxShadow: "0 12px 30px rgba(21,32,51,0.12)",
};

export function NeonTooltip(props: Record<string, unknown>) {
  return <Tooltip {...props} contentStyle={tooltipStyle} labelStyle={{ color: NEON.cyan }} itemStyle={{ color: "#152033" }} />;
}

export function NeonBarChart({
  data,
  xKey,
  bars,
  height = 280,
  showLabels = false,
  layout = "horizontal",
}: {
  data: Array<Record<string, string | number>>;
  xKey: string;
  bars: Array<{ key: string; color: string; name?: string }>;
  height?: number;
  showLabels?: boolean;
  layout?: "horizontal" | "vertical";
}) {
  if (!data.length) return <div className="empty-neon">Нет данных для графика</div>;
  const gid = (key: string) => `bar-g-${key.replace(/\s+/g, "-")}`;
  const vertical = layout === "vertical";
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart
        data={data}
        layout={layout}
        margin={{ top: showLabels && !vertical ? 28 : 12, right: vertical ? 56 : 12, left: 4, bottom: 8 }}
        barCategoryGap="28%"
      >
        <defs>
          {bars.map((b) => (
            <linearGradient
              key={b.key}
              id={gid(b.key)}
              x1="0"
              y1="0"
              x2={vertical ? "1" : "0"}
              y2={vertical ? "0" : "1"}
            >
              <stop offset="0%" stopColor={b.color} stopOpacity={1} />
              <stop offset="100%" stopColor={b.color} stopOpacity={0.45} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid stroke={NEON.grid} strokeDasharray="4 6" vertical={!vertical} horizontal={vertical ? false : true} />
        {vertical ? (
          <>
            <XAxis
              type="number"
              stroke={NEON.text}
              tick={{ fill: NEON.text, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => Number(v).toLocaleString("ru-RU")}
            />
            <YAxis
              type="category"
              dataKey={xKey}
              stroke={NEON.text}
              tick={{ fill: "#152033", fontSize: 13, fontWeight: 700 }}
              axisLine={false}
              tickLine={false}
              width={110}
            />
          </>
        ) : (
          <>
            <XAxis
              dataKey={xKey}
              stroke={NEON.text}
              tick={{ fill: NEON.text, fontSize: 12, fontWeight: 600 }}
              axisLine={false}
              tickLine={false}
              interval={0}
              angle={data.length > 4 ? -18 : 0}
              textAnchor={data.length > 4 ? "end" : "middle"}
              height={data.length > 4 ? 56 : 36}
            />
            <YAxis
              stroke={NEON.text}
              tick={{ fill: NEON.text, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => Number(v).toLocaleString("ru-RU")}
              width={64}
            />
          </>
        )}
        <Tooltip
          cursor={{ fill: "rgba(11, 143, 158, 0.08)" }}
          contentStyle={tooltipStyle}
          formatter={(value, name) => [formatMoney(Number(value)), String(name)]}
        />
        {bars.length > 1 && <Legend />}
        {bars.map((b) => (
          <Bar
            key={b.key}
            dataKey={b.key}
            name={b.name || b.key}
            fill={`url(#${gid(b.key)})`}
            radius={vertical ? [0, 10, 10, 0] : [10, 10, 4, 4]}
            maxBarSize={vertical ? 28 : 72}
          >
            {showLabels && (
              <LabelList
                dataKey={b.key}
                position={vertical ? "right" : "top"}
                formatter={(v) => Number(v).toLocaleString("ru-RU")}
                style={{ fill: "#152033", fontSize: 12, fontWeight: 700 }}
              />
            )}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function NeonAreaChart({
  data,
  xKey,
  areas,
}: {
  data: Array<Record<string, string | number>>;
  xKey: string;
  areas: Array<{ key: string; color: string; name?: string }>;
}) {
  if (!data.length) return <div className="empty-neon">Нет данных для графика</div>;
  return (
    <ResponsiveContainer width="100%" height={280}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
        <defs>
          {areas.map((a) => (
            <linearGradient key={a.key} id={`g-${a.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={a.color} stopOpacity={0.55} />
              <stop offset="100%" stopColor={a.color} stopOpacity={0.02} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid stroke={NEON.grid} strokeDasharray="3 3" />
        <XAxis dataKey={xKey} stroke={NEON.text} tick={{ fill: NEON.text, fontSize: 11 }} />
        <YAxis stroke={NEON.text} tick={{ fill: NEON.text, fontSize: 11 }} />
        <Tooltip contentStyle={tooltipStyle} />
        <Legend />
        {areas.map((a) => (
          <Area key={a.key} type="monotone" dataKey={a.key} name={a.name || a.key} stroke={a.color} fill={`url(#g-${a.key})`} strokeWidth={2} />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function NeonPieChart({
  data,
  nameKey = "name",
  valueKey = "value",
  colors = [NEON.cyan, NEON.magenta, NEON.violet, NEON.lime, NEON.warn],
}: {
  data: Array<Record<string, string | number>>;
  nameKey?: string;
  valueKey?: string;
  colors?: string[];
}) {
  if (!data.length || data.every((d) => !Number(d[valueKey]))) {
    return <div className="empty-neon">Нет данных для графика</div>;
  }
  return (
    <ResponsiveContainer width="100%" height={280}>
      <PieChart>
        <Pie data={data} dataKey={valueKey} nameKey={nameKey} innerRadius={58} outerRadius={96} paddingAngle={3}>
          {data.map((_, i) => (
            <Cell key={i} fill={colors[i % colors.length]} stroke="rgba(0,0,0,0.35)" />
          ))}
        </Pie>
        <Tooltip contentStyle={tooltipStyle} />
        <Legend />
      </PieChart>
    </ResponsiveContainer>
  );
}

export { NEON };
