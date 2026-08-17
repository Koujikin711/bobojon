import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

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
}: {
  data: Array<Record<string, string | number>>;
  xKey: string;
  bars: Array<{ key: string; color: string; name?: string }>;
}) {
  if (!data.length) return <div className="empty-neon">Нет данных для графика</div>;
  return (
    <ResponsiveContainer width="100%" height={280}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
        <CartesianGrid stroke={NEON.grid} strokeDasharray="3 3" />
        <XAxis dataKey={xKey} stroke={NEON.text} tick={{ fill: NEON.text, fontSize: 11 }} interval={0} angle={-20} textAnchor="end" height={60} />
        <YAxis stroke={NEON.text} tick={{ fill: NEON.text, fontSize: 11 }} />
        <Tooltip contentStyle={tooltipStyle} />
        <Legend />
        {bars.map((b) => (
          <Bar key={b.key} dataKey={b.key} name={b.name || b.key} fill={b.color} radius={[6, 6, 0, 0]} />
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
