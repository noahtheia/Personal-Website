// Heatmap of a quarterly series across the macro markets (house prices,
// private credit growth), drawn by the same component as the monthly CPI and
// unemployment heatmaps: a narrow strip of quarters from 2012, then the most
// recent quarters wide enough to label, then each market's latest print.
// Color is the z-score of each reading against that market's prior 10 years.

import {
  FIRST_QUARTER,
  GROUP_LABEL,
  GROUP_ORDER,
  NEUTRAL_CELL,
  formatZ,
  headerFor,
  parseQuarter,
  rgbAt,
  roundTo,
  shiftQuarter,
  textOn,
  zScore,
  type AnalyticsView,
  type FootnoteLine,
  type HeatCell,
  type HeatColumn,
  type HeatRow,
  type SnapshotMarket,
} from "./inflation-stats.ts";

export type QuarterlyMarket = {
  id: string;
  name: string;
  group: SnapshotMarket["group"];
  source: string;
  sourceDetail: string;
  sourceUrl: string;
  /** [quarter "YYYY-Qn", value] in ascending order. */
  points: [string, number][];
  /** Extra tooltip text per quarter, e.g. the inflation-adjusted rate. */
  extra?: Record<string, string>;
};

export type QuarterlyHeatmapOptions = {
  /** Quarters drawn wide and labeled before the Latest column. */
  recent?: number;
  /** What a cell measures, for tooltips: "house prices". */
  measure: string;
  /** Unit phrase after the value: "year-over-year". */
  unitPhrase: string;
  method: string;
  retrieved: string;
};

const TRAIL_QUARTERS = 40;
const MIN_HISTORY = 12;

/** Year-over-year percent change of a quarterly level series. */
export function quarterlyYoy(points: [string, number][]): [string, number][] {
  const map = new Map(points);
  const out: [string, number][] = [];
  for (const [quarter, value] of points) {
    const prev = map.get(shiftQuarter(quarter, -4));
    if (prev == null || prev === 0) continue;
    const yoy = (value / prev - 1) * 100;
    if (Number.isFinite(yoy)) out.push([quarter, roundTo(yoy, 2)]);
  }
  return out;
}

function quarterLabel(quarter: string): string {
  const { year, quarter: q } = parseQuarter(quarter);
  return `${year} Q${q}`;
}

function signed(v: number, digits = 1): string {
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

export function buildQuarterlyHeatmap(markets: QuarterlyMarket[], opts: QuarterlyHeatmapOptions): AnalyticsView["heatmap"] {
  const recent = opts.recent ?? 8;
  const ordered = GROUP_ORDER.flatMap((g) => markets.filter((m) => m.group === g && m.points.length));
  let end = "";
  for (const m of ordered) {
    const last = m.points[m.points.length - 1]?.[0];
    if (last && last > end) end = last;
  }
  const empty: AnalyticsView["heatmap"] = {
    columns: [],
    header: { sections: [], years: [], ticks: [] },
    rows: [],
    asOf: "—",
    asOfMonth: "",
    retrieved: opts.retrieved,
    method: opts.method,
    lines: [],
    monthlyFrom: "",
    monthlyTo: "",
  };
  if (!end) return empty;

  const firstRecent = shiftQuarter(end, -(recent - 1));
  const columns: HeatColumn[] = [];
  for (let q = FIRST_QUARTER; q < firstRecent; q = shiftQuarter(q, 1)) {
    const { year, quarter } = parseQuarter(q);
    columns.push({ kind: "quarter", quarter: q, year, q: quarter });
  }
  columns.push({ kind: "gap" });
  for (let q = firstRecent; q <= end; q = shiftQuarter(q, 1)) {
    const { year, quarter } = parseQuarter(q);
    columns.push({ kind: "recent", quarter: q, year, q: quarter });
  }
  columns.push({ kind: "latest" });

  let lastGroup: SnapshotMarket["group"] | null = null;
  const rows: HeatRow[] = ordered.map((market) => {
    const values = new Map(market.points);
    const scoreAt = (quarter: string, value: number) => {
      const start = shiftQuarter(quarter, -TRAIL_QUARTERS);
      const history = market.points.filter(([q]) => q >= start && q < quarter).map(([, v]) => v);
      return history.length >= MIN_HISTORY ? zScore(value, history) : null;
    };
    const makeCell = (i: number, kind: HeatCell["kind"], quarter: string, label: (v: number) => string | null, sub: string | null): HeatCell => {
      const value = quarter ? values.get(quarter) ?? null : null;
      const key = `${market.id}-${i}`;
      if (value == null) {
        const tip = quarter ? `${market.name}, ${quarterLabel(quarter)}, not published` : `${market.name}, no print`;
        return { key, kind, period: quarter, yoy: null, z: null, basis: "none", n: 0, fill: null, textColor: "#5a6478", label: null, sublabel: null, hatched: true, tip, aria: tip };
      }
      const scored = scoreAt(quarter, value);
      const rgb = scored ? rgbAt(scored.z) : null;
      const extra = market.extra?.[quarter];
      const tip =
        `${market.name}, ${quarterLabel(quarter)}, ${opts.measure} ${signed(value)} ${opts.unitPhrase}` +
        (extra ? ` (${extra})` : "") +
        (scored ? `, z-score ${formatZ(scored.z)} vs ${scored.n} prior quarters` : ", too little history for a z-score");
      return {
        key,
        kind,
        period: quarter,
        yoy: value,
        z: scored?.z ?? null,
        basis: scored ? "quarterly" : "none",
        n: scored?.n ?? 0,
        fill: rgb ? `rgb(${rgb.join(",")})` : NEUTRAL_CELL,
        textColor: rgb ? textOn(rgb) : "#0a1628",
        label: label(value),
        sublabel: sub,
        hatched: false,
        tip,
        aria: tip,
      };
    };
    const latest = market.points[market.points.length - 1]?.[0] ?? "";
    const cells = columns.map((col, i): HeatCell => {
      if (col.kind === "gap") {
        return { key: `${market.id}-gap`, kind: "gap", period: "", yoy: null, z: null, basis: "none", n: 0, fill: null, textColor: "#0a1628", label: null, sublabel: null, hatched: false, tip: "", aria: "" };
      }
      if (col.kind === "latest") {
        const { year, quarter } = latest ? parseQuarter(latest) : { year: 0, quarter: 0 };
        return makeCell(i, "latest", latest, (v) => signed(v), latest ? `Q${quarter} ${String(year).slice(2)}` : null);
      }
      if (col.kind === "recent") return makeCell(i, "recent", col.quarter, (v) => (Math.abs(v) < 0.05 ? 0 : v).toFixed(1), null);
      if (col.kind === "quarter") return makeCell(i, "quarter", col.quarter, () => null, null);
      return makeCell(i, col.kind, "", () => null, null);
    });
    const showGroup = market.group !== lastGroup;
    lastGroup = market.group;
    return { id: market.id, name: market.name, group: market.group, groupLabel: GROUP_LABEL[market.group], showGroup, cells, note: "" };
  });

  const lines: FootnoteLine[] = ordered.map((m) => ({
    name: m.name,
    source: m.source,
    sourceDetail: m.sourceDetail,
    sourceUrl: m.sourceUrl,
    latestLabel: quarterLabel(m.points[m.points.length - 1][0]),
    historyLabel: quarterLabel(m.points[0][0]),
    note: "",
  }));

  return {
    columns,
    header: headerFor(columns, {
      quarter: "Quarterly",
      month: `Last ${recent} quarters`,
      latest: "Latest",
      latestTitle: "Most recent print",
    }),
    rows,
    asOf: quarterLabel(end),
    asOfMonth: "",
    retrieved: opts.retrieved,
    method: opts.method,
    lines,
    monthlyFrom: "",
    monthlyTo: "",
  };
}
