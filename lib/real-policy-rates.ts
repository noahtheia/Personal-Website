// Real policy rate heatmap: end-of-month policy rate minus headline CPI YoY (percentage points).

import {
  GROUP_LABEL,
  GROUP_ORDER,
  addMonths,
  currentMonth,
  formatGenerated,
  formatMonth,
  formatPct,
  headerFor,
  heatmapMonths,
  mean,
  parseQuarter,
  quarterOf,
  roundTo,
  shiftQuarter,
  textOn,
  type HeatCell,
  type HeatColumn,
  type HeatRow,
  type InflationSnapshot,
  type SnapshotMarket,
} from "./inflation-stats.ts";

export type PolicyRatePoint = { date: string; rate: number };

export type PolicyRateMarket = {
  id: string;
  name: string;
  group: SnapshotMarket["group"];
  source: string;
  sourceDetail: string;
  sourceUrl: string;
  series: PolicyRatePoint[];
};

export type PolicyRatesBlock = {
  source: string;
  sourceDetail: string;
  sourceUrl: string;
  retrievedAt: string;
  markets: PolicyRateMarket[];
};

const CLIP_PP = 5;
const NEUTRAL: [number, number, number] = [244, 241, 232];
const NEG: [number, number, number] = [196, 58, 58];
const POS: [number, number, number] = [45, 92, 170];

function lerp(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as [number, number, number];
}

export function realRateColor(real: number): { fill: string; textColor: string } {
  const clipped = Math.max(-CLIP_PP, Math.min(CLIP_PP, real));
  const t = clipped / CLIP_PP;
  const rgb = t >= 0 ? lerp(NEUTRAL, POS, t) : lerp(NEG, NEUTRAL, 1 + t);
  return { fill: `rgb(${rgb.join(",")})`, textColor: textOn(rgb) };
}

export function legendRealRates(): string {
  const neg = realRateColor(-CLIP_PP).fill;
  const mid = realRateColor(0).fill;
  const pos = realRateColor(CLIP_PP).fill;
  return `linear-gradient(90deg, ${neg} 0%, ${mid} 50%, ${pos} 100%)`;
}

export type RealPolicyHeatmap = {
  columns: HeatColumn[];
  header: ReturnType<typeof headerFor>;
  rows: HeatRow[];
  asOf: string;
  asOfMonth: string;
  retrieved: string;
  method: string;
  lines: import("./inflation-stats.ts").FootnoteLine[];
  monthlyFrom: string;
  monthlyTo: string;
};

function quarterAvgReal(
  monthlyReal: Map<string, number>,
  quarter: string,
): { value: number; how: string } | null {
  const { start } = parseQuarter(quarter);
  const months = [start, addMonths(start, 1), addMonths(start, 2)];
  const vals = months.map((m) => monthlyReal.get(m)).filter((v): v is number => v != null);
  if (!vals.length) return null;
  return {
    value: roundTo(mean(vals), 2),
    how: `average of ${vals.length} month${vals.length === 1 ? "" : "s"}`,
  };
}

function monthlyRealRates(
  policy: Map<string, number>,
  cpi: Map<string, number>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [date, rate] of policy) {
    const inf = cpi.get(date);
    if (inf == null) continue;
    out.set(date, roundTo(rate - inf, 2));
  }
  return out;
}

function cell(
  market: PolicyRateMarket,
  i: number,
  kind: HeatColumn["kind"],
  period: string,
  value: number | null,
  tip: string,
  label: string | null,
  sublabel: string | null,
): HeatCell {
  const paint = value == null ? { fill: null, textColor: "#5a6478", hatched: true } : { ...realRateColor(value), hatched: false };
  return {
    key: `${market.id}-${kind}-${period || i}`,
    kind,
    period,
    yoy: value,
    z: null,
    basis: "none",
    n: 0,
    fill: paint.hatched ? null : paint.fill,
    textColor: paint.textColor,
    label,
    sublabel,
    hatched: paint.hatched,
    tip,
    aria: tip,
  };
}

function latestPolicy(policy: Map<string, number>, cap: string): { date: string; rate: number } | null {
  let best: { date: string; rate: number } | null = null;
  for (const [date, rate] of policy) {
    if (date <= cap && (!best || date > best.date)) best = { date, rate };
  }
  return best;
}

function latestCpi(cpi: Map<string, number>, cap: string): { date: string; yoy: number } | null {
  let best: { date: string; yoy: number } | null = null;
  for (const [date, yoy] of cpi) {
    if (date <= cap && (!best || date > best.date)) best = { date, yoy };
  }
  return best;
}

export function buildRealPolicyHeatmap(
  snapshot: InflationSnapshot,
  policyBlock: PolicyRatesBlock,
  now = new Date(),
): RealPolicyHeatmap | null {
  const cpiById = new Map(snapshot.markets.map((m) => [m.id, m]));
  const order = GROUP_ORDER.flatMap((g) =>
    policyBlock.markets.filter((m) => m.group === g).map((m) => m.id),
  );
  const markets = order.map((id) => policyBlock.markets.find((m) => m.id === id)!).filter(Boolean);
  if (!markets.length) return null;

  const cap = currentMonth(now);
  let end: string | null = null;
  for (const m of markets) {
    for (const p of m.series) {
      if (p.date <= cap && (!end || p.date > end)) end = p.date;
    }
  }
  for (const m of snapshot.markets) {
    for (const p of m.series) {
      if (p.date <= cap && (!end || p.date > end)) end = p.date;
    }
  }
  if (!end) return null;

  const { months, quarters } = heatmapMonths(end);
  const columns: HeatColumn[] = [
    ...quarters.map((quarter) => {
      const { year, quarter: q } = parseQuarter(quarter);
      return { kind: "quarter" as const, quarter, year, q };
    }),
    { kind: "gap" },
    ...months.map((date) => ({ kind: "month" as const, date, year: Number(date.slice(0, 4)) })),
    { kind: "latest" },
  ];

  let lastGroup: SnapshotMarket["group"] | null = null;
  const rows: HeatRow[] = markets.map((market) => {
    const cpiMarket = cpiById.get(market.id);
    const policy = new Map(market.series.map((p) => [p.date, p.rate]));
    const cpi = new Map(cpiMarket?.series.map((p) => [p.date, p.yoy]) ?? []);
    const real = monthlyRealRates(policy, cpi);

    const cells: HeatCell[] = columns.map((col, i) => {
      if (col.kind === "gap") {
        return cell(market, i, "gap", "", null, "", null, null);
      }
      if (col.kind === "latest") {
        const pol = latestPolicy(policy, cap);
        const inf = latestCpi(cpi, cap);
        if (!pol || !inf) {
          return cell(market, i, "latest", "", null, `${market.name}, insufficient policy or CPI`, null, null);
        }
        const useMonth = pol.date < inf.date ? pol.date : inf.date;
        const rr =
          pol.date === inf.date
            ? real.get(pol.date) ?? roundTo(pol.rate - inf.yoy, 2)
            : roundTo(pol.rate - inf.yoy, 2);
        const mismatch = pol.date !== inf.date;
        const tip =
          `${market.name}, latest real rate ${rr >= 0 ? "+" : ""}${rr.toFixed(2)} pp` +
          (mismatch
            ? ` (policy ${formatMonth(pol.date, "short")}, CPI ${formatMonth(inf.date, "short")})`
            : `, ${formatMonth(useMonth, "long")}`);
        return cell(
          market,
          i,
          "latest",
          useMonth,
          rr,
          tip,
          `${rr >= 0 ? "+" : ""}${rr.toFixed(1)}`,
          mismatch ? `${formatMonth(pol.date, "short")}/${formatMonth(inf.date, "short")}` : formatMonth(useMonth),
        );
      }
      if (col.kind === "month") {
        const val = col.date <= cap ? real.get(col.date) ?? null : null;
        if (val == null) {
          const tip = `${market.name}, ${formatMonth(col.date, "long")}, no policy or CPI`;
          return cell(market, i, "month", col.date, null, tip, null, null);
        }
        const tip = `${market.name}, ${formatMonth(col.date, "long")}, real rate ${val >= 0 ? "+" : ""}${val.toFixed(2)} pp (policy minus ${formatPct(cpi.get(col.date)!)})`;
        return cell(market, i, "month", col.date, val, tip, `${val >= 0 ? "+" : ""}${val.toFixed(1)}`, null);
      }
      const reading = quarterAvgReal(real, col.quarter);
      const qLabel = `${col.year} Q${col.q}`;
      if (!reading) {
        return cell(market, i, "quarter", col.quarter, null, `${market.name}, ${qLabel}, no data`, null, null);
      }
      const tip = `${market.name}, ${qLabel}, real rate ${reading.value >= 0 ? "+" : ""}${reading.value.toFixed(2)} pp, ${reading.how}`;
      return cell(market, i, "quarter", col.quarter, reading.value, tip, null, null);
    });

    const showGroup = market.group !== lastGroup;
    lastGroup = market.group;
    return {
      id: market.id,
      name: market.name,
      group: market.group,
      groupLabel: GROUP_LABEL[market.group],
      showGroup,
      cells,
      note: "",
    };
  });

  return {
    columns,
    header: headerFor(columns),
    rows,
    asOf: formatMonth(end, "long"),
    asOfMonth: end,
    retrieved: formatGenerated(policyBlock.retrievedAt),
    method:
      "Each cell is the end-of-month policy rate minus headline CPI year-over-year, in percentage points. Quarterly cells average the monthly real rates available in that quarter. Color is an absolute scale from −5 to +5 pp (red = negative real rate, blue = positive). A hatched cell is missing policy or CPI. The Latest column may pair different months when CPI lags the policy print.",
    lines: rows.map((row) => {
      const m = markets.find((x) => x.id === row.id)!;
      const pol = latestPolicy(new Map(m.series.map((p) => [p.date, p.rate])), cap);
      const inf = latestCpi(new Map(cpiById.get(m.id)?.series.map((p) => [p.date, p.yoy]) ?? []), cap);
      return {
        name: m.name,
        source: m.source,
        sourceDetail: m.sourceDetail,
        sourceUrl: m.sourceUrl,
        latestLabel:
          pol && inf
            ? `policy ${formatMonth(pol.date, "long")}, CPI ${formatMonth(inf.date, "long")}`
            : "—",
        historyLabel: "—",
        note: "",
      };
    }),
    monthlyFrom: months[0] ?? "",
    monthlyTo: months[months.length - 1] ?? "",
  };
}