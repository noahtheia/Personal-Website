// Pure math for the global inflation heatmap and the breakeven panel.
// No I/O. Quarterly averages, trailing-window z-scores, and the 5y5y
// forward identity live here so they can be unit tested without a network.

export type IndexPoint = { date: string; value: number };
export type MonthPoint = { date: string; yoy: number; carriedForward?: boolean };
export type QuarterPoint = { quarter: string; yoy: number };
export type CurvePoint = { date: string; y5: number; y10: number };
export type DatedValue = { date: string; value: number };

export type ZBasis = "monthly" | "short-monthly" | "quarterly" | "none";

export type SnapshotMarket = {
  id: string;
  name: string;
  group: "developed" | "em-asia" | "other-em";
  source: string;
  sourceDetail: string;
  sourceUrl: string;
  retrievedAt: string;
  notes: string;
  /** Which history the z-score should prefer. Australia is "quarterly". */
  zHistory: "monthly" | "quarterly";
  /** First month of the stored history, for readers of the JSON. */
  historyStart?: string | null;
  /** Latest monthly print, or the end month of the latest quarterly print. */
  latest?: string | null;
  series: MonthPoint[];
  quarterly: QuarterPoint[];
};

export type BreakevenSeriesId = "T5YIE" | "T10YIE" | "T5YIFR";

export type CpiContributionsBlock = {
  source: string;
  sourceDetail: string;
  sourceUrl: string;
  retrievedAt: string;
  weightsNote: string;
  indexes: {
    headline: IndexPoint[];
    energy: IndexPoint[];
    foodHome: IndexPoint[];
    foodAway: IndexPoint[];
    shelter: IndexPoint[];
    coreGoods: IndexPoint[];
    servicesLessEnergy: IndexPoint[];
    autoInsurance: IndexPoint[];
    headlinePce?: IndexPoint[];
    corePce?: IndexPoint[];
  };
};

export type InflationSnapshot = {
  generatedAt: string;
  markets: SnapshotMarket[];
  breakevens: {
    source: string;
    sourceDetail: string;
    sourceUrl: string;
    retrievedAt: string;
    series: { id: BreakevenSeriesId; name: string; points: DatedValue[] }[];
  };
  cpiContributions?: CpiContributionsBlock;
  policyRates?: import("./real-policy-rates.ts").PolicyRatesBlock;
  unemployment?: import("./unemployment-stats.ts").UnemploymentBlock;
  /** The latest run's failures; `since` is when each was first seen failing in a row. */
  failures?: { id: string; message: string; since?: string }[];
};

export const GROUP_ORDER = ["developed", "em-asia", "other-em"] as const;

export const GROUP_LABEL: Record<SnapshotMarket["group"], string> = {
  developed: "Developed Markets",
  "em-asia": "EM Asia",
  "other-em": "Other EM",
};

export const FIRST_QUARTER = "2012-Q1";
export const Z_CLIP = 2;
export const TRAIL_MONTHS = 120;
export const TRAIL_QUARTERS = 40;
/** A monthly window this full counts as the standard 10-year sample. */
const FULL_MONTHLY = 108;
const MIN_Z = 8;

const MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

const MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

export const COLOR_STOPS: { z: number; rgb: [number, number, number] }[] = [
  { z: -2, rgb: [31, 122, 74] },
  { z: -1, rgb: [143, 191, 122] },
  { z: 0, rgb: [244, 228, 166] },
  { z: 1, rgb: [224, 138, 90] },
  { z: 2, rgb: [163, 59, 53] },
];

export const NEUTRAL_CELL = "rgb(230, 225, 212)";

export const BREAKEVEN_COLORS: Record<BreakevenSeriesId, string> = {
  T5YIE: "#0a1628",
  T10YIE: "#a88419",
  T5YIFR: "#2c7a4d",
};

export function roundTo(n: number, places = 2): number {
  const f = 10 ** places;
  return Math.round((n + Number.EPSILON) * f) / f;
}

export function addMonths(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function shiftDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function shiftMonthsISO(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, d));
  return dt.toISOString().slice(0, 10);
}

export function currentMonth(now = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function parseQuarter(quarter: string): { year: number; quarter: number; start: string } {
  const match = /^(\d{4})-Q([1-4])$/.exec(quarter);
  if (!match) throw new Error(`Bad quarter ${quarter}`);
  const year = Number(match[1]);
  const q = Number(match[2]);
  const startMonth = (q - 1) * 3 + 1;
  return {
    year,
    quarter: q,
    start: `${year}-${String(startMonth).padStart(2, "0")}`,
  };
}

export function shiftQuarter(quarter: string, delta: number): string {
  const { year, quarter: q } = parseQuarter(quarter);
  const idx = year * 4 + (q - 1) + delta;
  const y = Math.floor(idx / 4);
  const qq = idx - y * 4 + 1;
  return `${y}-Q${qq}`;
}

export function quarterOf(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
}

export function formatMonth(ym: string, style: "short" | "long" = "short"): string {
  const [y, m] = ym.split("-").map(Number);
  const name = style === "long" ? MONTH_LONG[m - 1] : MONTH_SHORT[m - 1];
  return style === "long" ? `${name} ${y}` : name;
}

export function formatDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTH_SHORT[m - 1]} ${y}`;
}

export function formatPct(n: number, digits = 1): string {
  return `${n.toFixed(digits)}%`;
}

export function formatPp(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const rounded = roundTo(n, 2);
  if (rounded === 0) return "0.00 pp";
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded.toFixed(2)} pp`;
}

export function formatZ(z: number): string {
  const rounded = roundTo(z, 1);
  if (rounded === 0) return "0.0";
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}`;
}

export function mean(xs: number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

/** Sample standard deviation (n − 1). */
export function sampleStdev(xs: number[]): number {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  let acc = 0;
  for (const x of xs) acc += (x - m) ** 2;
  return Math.sqrt(acc / (xs.length - 1));
}

export function zScore(value: number, history: number[]): { z: number; n: number } | null {
  if (history.length < MIN_Z) return null;
  const sd = sampleStdev(history);
  if (!Number.isFinite(sd) || sd === 0) return null;
  return { z: (value - mean(history)) / sd, n: history.length };
}

export function yoyFromIndex(points: { date: string; value: number }[]): MonthPoint[] {
  const map = new Map<string, number>();
  for (const p of points) {
    if (Number.isFinite(p.value)) map.set(p.date, p.value);
  }
  const out: MonthPoint[] = [];
  for (const [date, value] of [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const prev = map.get(addMonths(date, -12));
    if (prev == null || prev === 0) continue;
    const yoy = (value / prev - 1) * 100;
    if (!Number.isFinite(yoy)) continue;
    out.push({ date, yoy: roundTo(yoy, 2) });
  }
  return out;
}

export function quarterlyYoyFromIndex(points: { quarter: string; value: number }[]): QuarterPoint[] {
  const map = new Map<string, number>();
  for (const p of points) {
    if (Number.isFinite(p.value)) map.set(p.quarter, p.value);
  }
  const out: QuarterPoint[] = [];
  for (const quarter of [...map.keys()].sort()) {
    const prev = map.get(shiftQuarter(quarter, -4));
    const value = map.get(quarter);
    if (prev == null || prev === 0 || value == null) continue;
    const yoy = (value / prev - 1) * 100;
    if (!Number.isFinite(yoy)) continue;
    out.push({ quarter, yoy: roundTo(yoy, 2) });
  }
  return out;
}

/**
 * 5-year, 5-year forward inflation rate, in percent.
 * ((1+be10)^10 / (1+be5)^5)^(1/5) − 1, with breakevens in percent.
 * This is the identity FRED uses for T5YIFR.
 */
export function forward5y5y(be5: number, be10: number): number {
  const a = 1 + be5 / 100;
  const b = 1 + be10 / 100;
  return (Math.pow(Math.pow(b, 10) / Math.pow(a, 5), 1 / 5) - 1) * 100;
}

export function breakevensFromCurves(nominal: CurvePoint[], real: CurvePoint[]): Record<BreakevenSeriesId, DatedValue[]> {
  const realByDate = new Map(real.map((p) => [p.date, p]));
  const t5: DatedValue[] = [];
  const t10: DatedValue[] = [];
  const t5y5y: DatedValue[] = [];
  for (const n of [...nominal].sort((a, b) => a.date.localeCompare(b.date))) {
    const r = realByDate.get(n.date);
    if (!r) continue;
    const be5 = n.y5 - r.y5;
    const be10 = n.y10 - r.y10;
    if (!Number.isFinite(be5) || !Number.isFinite(be10)) continue;
    const fwd = forward5y5y(be5, be10);
    t5.push({ date: n.date, value: roundTo(be5, 2) });
    t10.push({ date: n.date, value: roundTo(be10, 2) });
    t5y5y.push({ date: n.date, value: roundTo(fwd, 2) });
  }
  return { T5YIE: t5, T10YIE: t10, T5YIFR: t5y5y };
}

/** Latest value minus the last print on or before `targetDate`. Percentage points. */
export function pointChange(points: DatedValue[], targetDate: string): number | null {
  if (!points.length) return null;
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const latest = sorted[sorted.length - 1];
  let ref: DatedValue | null = null;
  for (const p of sorted) {
    if (p.date <= targetDate) ref = p;
    else break;
  }
  if (!ref || ref.date === latest.date) return null;
  return roundTo(latest.value - ref.value, 2);
}

export function trailingMonthly(series: MonthPoint[], anchor: string, months = TRAIL_MONTHS): number[] {
  const start = addMonths(anchor, -months);
  const out: number[] = [];
  for (const p of series) {
    if (p.date >= start && p.date < anchor) out.push(p.yoy);
  }
  return out;
}

export function rgbAt(z: number): [number, number, number] {
  const c = Math.max(-Z_CLIP, Math.min(Z_CLIP, z));
  for (let i = 0; i < COLOR_STOPS.length - 1; i++) {
    const a = COLOR_STOPS[i];
    const b = COLOR_STOPS[i + 1];
    if (c >= a.z && c <= b.z) {
      const t = (c - a.z) / (b.z - a.z);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * t),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * t),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * t),
      ];
    }
  }
  const last = COLOR_STOPS[COLOR_STOPS.length - 1].rgb;
  return [last[0], last[1], last[2]];
}

export function colorForZ(z: number): string {
  const [r, g, b] = rgbAt(z);
  return `rgb(${r}, ${g}, ${b})`;
}

export function textOn(rgb: [number, number, number]): string {
  const lin = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return L > 0.62 ? "#0a1628" : "#fbfaf6";
}

export function legendGradient(): string {
  const stops = COLOR_STOPS.map(
    (s) => `rgb(${s.rgb.join(",")}) ${((s.z + Z_CLIP) / (Z_CLIP * 2)) * 100}%`,
  );
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

export type HeatColumn =
  | { kind: "quarter"; quarter: string; year: number; q: number }
  | { kind: "gap" }
  | { kind: "month"; date: string; year: number }
  /** A recent quarter drawn as wide as a month, for quarterly-only data. */
  | { kind: "recent"; quarter: string; year: number; q: number }
  | { kind: "latest" };

export type HeatCell = {
  key: string;
  kind: HeatColumn["kind"];
  period: string;
  yoy: number | null;
  z: number | null;
  basis: ZBasis;
  n: number;
  fill: string | null;
  textColor: string;
  label: string | null;
  sublabel: string | null;
  hatched: boolean;
  /** Official print carried forward (low-frequency or delayed source). */
  carriedForward?: boolean;
  tip: string;
  aria: string;
};

export type HeatRow = {
  id: string;
  name: string;
  group: SnapshotMarket["group"];
  groupLabel: string;
  showGroup: boolean;
  cells: HeatCell[];
  note: string;
};

export type FootnoteLine = {
  name: string;
  source: string;
  sourceDetail: string;
  sourceUrl: string;
  latestLabel: string;
  historyLabel: string;
  note: string;
};

export type BreakevenStat = {
  id: BreakevenSeriesId;
  name: string;
  color: string;
  latest: number;
  latestDate: string;
  asOf: string;
  week: number | null;
  month: number | null;
  chart: DatedValue[];
};

export type AnalyticsView = {
  heatmap: {
    columns: HeatColumn[];
    header: {
      sections: { label: string; span: number }[];
      years: { label: string; span: number }[];
      ticks: { label: string; title: string }[];
    };
    rows: HeatRow[];
    asOf: string;
    asOfMonth: string;
    retrieved: string;
    method: string;
    lines: FootnoteLine[];
    monthlyFrom: string;
    monthlyTo: string;
  };
  breakevens: {
    source: string;
    sourceDetail: string;
    sourceUrl: string;
    stats: BreakevenStat[];
  } | null;
};

/**
 * Monthly columns cover at least the last 12 months and start on a quarter
 * boundary, so the quarterly strip ends the quarter before and no month is
 * dropped in the join. When the 12-month window already starts in Jan/Apr/Jul/Oct
 * the monthly section is exactly 12 columns; otherwise it is 13 or 14.
 */
export function heatmapMonths(endMonth: string): { months: string[]; quarters: string[] } {
  const rawStart = addMonths(endMonth, -11);
  const snapped = parseQuarter(quarterOf(rawStart)).start;
  const months: string[] = [];
  for (let cur = snapped; cur <= endMonth; cur = addMonths(cur, 1)) months.push(cur);
  const quarters: string[] = [];
  for (let q = FIRST_QUARTER; ; q = shiftQuarter(q, 1)) {
    const { start } = parseQuarter(q);
    const end = addMonths(start, 2);
    if (end >= snapped) break;
    quarters.push(q);
  }
  return { months, quarters };
}

function endMonthOf(markets: SnapshotMarket[], now: Date): string | null {
  const cap = currentMonth(now);
  let max: string | null = null;
  for (const market of markets) {
    for (const p of market.series) {
      if (p.date <= cap && (!max || p.date > max)) max = p.date;
    }
    for (const q of market.quarterly) {
      const end = addMonths(parseQuarter(q.quarter).start, 2);
      if (end <= cap && (!max || end > max)) max = end;
    }
  }
  return max;
}

function quarterReading(
  monthly: Map<string, number>,
  quarterly: Map<string, number>,
  quarter: string,
): { yoy: number; how: string } | null {
  const { start } = parseQuarter(quarter);
  const months = [start, addMonths(start, 1), addMonths(start, 2)];
  const values = months.map((m) => monthly.get(m)).filter((v): v is number => v != null);
  const official = quarterly.get(quarter);
  if (values.length === 3) {
    return { yoy: roundTo(mean(values), 2), how: "quarterly average of 3 months" };
  }
  if (official != null) return { yoy: official, how: "official quarterly CPI" };
  if (values.length > 0) {
    return {
      yoy: roundTo(mean(values), 2),
      how: `quarterly average of ${values.length} month${values.length === 1 ? "" : "s"}`,
    };
  }
  return null;
}

function historyFor(
  market: SnapshotMarket,
  anchorMonth: string,
  anchorQuarter: string,
): { values: number[]; basis: ZBasis } {
  const monthlyVals = trailingMonthly(market.series, anchorMonth, TRAIL_MONTHS);
  if (market.zHistory === "monthly" && monthlyVals.length >= FULL_MONTHLY) {
    return { values: monthlyVals, basis: "monthly" };
  }
  const qStart = shiftQuarter(anchorQuarter, -TRAIL_QUARTERS);
  const qVals: number[] = [];
  for (const q of market.quarterly) {
    if (q.quarter >= qStart && q.quarter < anchorQuarter) qVals.push(q.yoy);
  }
  if ((market.zHistory === "quarterly" || monthlyVals.length < FULL_MONTHLY) && qVals.length >= 20) {
    return { values: qVals, basis: "quarterly" };
  }
  if (monthlyVals.length >= MIN_Z) return { values: monthlyVals, basis: "short-monthly" };
  if (qVals.length >= MIN_Z) return { values: qVals, basis: "quarterly" };
  return { values: [], basis: "none" };
}

function basisPhrase(basis: ZBasis, n: number): string {
  if (basis === "monthly") return `z-score vs ${n} months, prior 10 years`;
  if (basis === "short-monthly") return `z-score vs ${n} months (10-year window incomplete)`;
  if (basis === "quarterly") return `z-score vs ${n} quarterly prints, prior 10 years`;
  return "z-score unavailable";
}

function paint(yoy: number | null, scored: { z: number; n: number } | null, basis: ZBasis): {
  fill: string | null;
  textColor: string;
  hatched: boolean;
} {
  if (yoy == null) return { fill: null, textColor: "#5a6478", hatched: true };
  if (!scored || basis === "none") return { fill: NEUTRAL_CELL, textColor: "#0a1628", hatched: false };
  const rgb = rgbAt(scored.z);
  return { fill: `rgb(${rgb.join(",")})`, textColor: textOn(rgb), hatched: false };
}

export function buildAnalyticsView(snapshot: InflationSnapshot, now = new Date()): AnalyticsView {
  const markets = [...snapshot.markets].sort(
    (a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group),
  );
  const end = endMonthOf(markets, now);
  const cap = currentMonth(now);
  const emptyHeat: AnalyticsView["heatmap"] = {
    columns: [],
    header: { sections: [], years: [], ticks: [] },
    rows: [],
    asOf: "—",
    asOfMonth: "",
    retrieved: formatGenerated(snapshot.generatedAt),
    method: METHOD,
    lines: [],
    monthlyFrom: "",
    monthlyTo: "",
  };
  if (!end) {
    return { heatmap: emptyHeat, breakevens: breakevenView(snapshot) };
  }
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
    const monthly = new Map(market.series.map((p) => [p.date, p.yoy]));
    const quarterly = new Map(market.quarterly.map((p) => [p.quarter, p.yoy]));
    const bases = new Set<ZBasis>();
    const cells: HeatCell[] = columns.map((col, i) => {
      if (col.kind === "gap") {
        return {
          key: `${market.id}-gap`,
          kind: "gap",
          period: "",
          yoy: null,
          z: null,
          basis: "none",
          n: 0,
          fill: null,
          textColor: "#0a1628",
          label: null,
          sublabel: null,
          hatched: false,
          tip: "",
          aria: "",
        };
      }
      if (col.kind === "latest") {
        const print = latestPrint(market, cap);
        if (!print) {
          return cellShell(market, i, "latest", "", null, null, "none", 0, "No print", `${market.name}, no print`);
        }
        const anchorQ = quarterOf(print.date);
        const hist = historyFor(market, print.date, anchorQ);
        const scored = hist.basis === "none" ? null : zScore(print.yoy, hist.values);
        bases.add(hist.basis);
        const period = formatMonth(print.date, "long");
        const tip = `${market.name}, ${period}, ${formatPct(print.yoy)} year-over-year, ${scored ? `z-score ${formatZ(scored.z)}, ` : ""}${basisPhrase(hist.basis, hist.values.length)}`;
        return cellShell(
          market,
          i,
          "latest",
          print.date,
          print.yoy,
          scored,
          hist.basis,
          hist.values.length,
          tip,
          tip,
          formatPct(print.yoy),
          formatMonth(print.date),
        );
      }
      if (col.kind === "month") {
        const yoy = col.date <= cap ? monthly.get(col.date) ?? null : null;
        if (yoy == null) {
          const tip = `${market.name}, ${formatMonth(col.date, "long")}, not yet published`;
          return cellShell(market, i, "month", col.date, null, null, "none", 0, tip, tip);
        }
        const hist = historyFor(market, col.date, quarterOf(col.date));
        const scored = zScore(yoy, hist.values);
        bases.add(hist.basis);
        const tip = `${market.name}, ${formatMonth(col.date, "long")}, ${formatPct(yoy)} year-over-year, ${scored ? `z-score ${formatZ(scored.z)}, ` : ""}${basisPhrase(hist.basis, hist.values.length)}`;
        return cellShell(
          market,
          i,
          "month",
          col.date,
          yoy,
          scored,
          hist.basis,
          hist.values.length,
          tip,
          tip,
          yoy.toFixed(1),
          null,
        );
      }
      const reading = quarterReading(monthly, quarterly, col.quarter);
      const qLabel = `${col.year} Q${col.q}`;
      if (!reading) {
        const tip = `${market.name}, ${qLabel}, no data`;
        return cellShell(market, i, "quarter", col.quarter, null, null, "none", 0, tip, tip);
      }
      const anchorMonth = parseQuarter(col.quarter).start;
      const hist = historyFor(market, anchorMonth, col.quarter);
      const scored = zScore(reading.yoy, hist.values);
      bases.add(hist.basis);
      const tip = `${market.name}, ${qLabel}, ${formatPct(reading.yoy)} year-over-year, ${reading.how}, ${scored ? `z-score ${formatZ(scored.z)}, ` : ""}${basisPhrase(hist.basis, hist.values.length)}`;
      return cellShell(
        market,
        i,
        "quarter",
        col.quarter,
        reading.yoy,
        scored,
        hist.basis,
        hist.values.length,
        tip,
        tip,
      );
    });
    const showGroup = market.group !== lastGroup;
    lastGroup = market.group;
    const generated = basisFootnote(bases);
    const note = [market.notes.trim(), generated && !market.notes.trim() ? generated : ""]
      .filter(Boolean)
      .join(" ");
    return {
      id: market.id,
      name: market.name,
      group: market.group,
      groupLabel: GROUP_LABEL[market.group],
      showGroup,
      cells,
      note,
    };
  });

  const lines: FootnoteLine[] = rows.map((row) => {
    const market = markets.find((m) => m.id === row.id)!;
    const print = latestPrint(market, cap);
    const history = historyStart(market);
    return {
      name: market.name,
      source: market.source,
      sourceDetail: market.sourceDetail,
      sourceUrl: market.sourceUrl,
      latestLabel: print ? formatMonth(print.date, "long") : "—",
      historyLabel: history ?? "—",
      note: row.note,
    };
  });

  return {
    heatmap: {
      columns,
      header: headerFor(columns),
      rows,
      asOf: formatMonth(end, "long"),
      asOfMonth: end,
      retrieved: formatGenerated(snapshot.generatedAt),
      method: METHOD,
      lines,
      monthlyFrom: months[0] ?? "",
      monthlyTo: months[months.length - 1] ?? "",
    },
    breakevens: breakevenView(snapshot),
  };
}

const METHOD =
  "Each cell is the headline CPI year-over-year percent. Quarterly cells are the average of the three monthly prints (or the official quarterly rate when a month is not published). Color is the z-score of that reading against the market's own prior 10 years, using the sample standard deviation, clipped at ±2. Green is below that market's trend, red is above. A hatched cell is a month that market has not published. Monthly columns are the last 12 months, extended back to the start of that quarter so the quarterly strip meets them without a gap.";

function basisFootnote(bases: Set<ZBasis>): string {
  if (bases.has("quarterly")) {
    return "Z-scores use the prior 10 years of quarterly year-over-year rates because a full monthly 10-year sample is not available.";
  }
  if (bases.has("short-monthly")) {
    return "Z-scores use the monthly history available inside the prior 10 years, which is shorter than a full 10-year sample.";
  }
  return "";
}

function historyStart(market: SnapshotMarket): string | null {
  const dates = [
    ...market.series.map((p) => p.date),
    ...market.quarterly.map((q) => parseQuarter(q.quarter).start),
  ].sort();
  if (!dates.length) return null;
  return formatMonth(dates[0], "long");
}

function latestPrint(
  market: SnapshotMarket,
  cap: string,
): { date: string; yoy: number } | null {
  let best: { date: string; yoy: number } | null = null;
  for (const p of market.series) {
    if (p.date <= cap && (!best || p.date > best.date)) best = p;
  }
  for (const q of market.quarterly) {
    const end = addMonths(parseQuarter(q.quarter).start, 2);
    if (end <= cap && (!best || end > best.date)) best = { date: end, yoy: q.yoy };
  }
  return best;
}

function cellShell(
  market: SnapshotMarket,
  index: number,
  kind: HeatCell["kind"],
  period: string,
  yoy: number | null,
  scored: { z: number; n: number } | null,
  basis: ZBasis,
  n: number,
  tip: string,
  aria: string,
  label: string | null = null,
  sublabel: string | null = null,
): HeatCell {
  const paintJob = paint(yoy, scored, basis);
  return {
    key: `${market.id}-${index}`,
    kind,
    period,
    yoy,
    z: scored?.z ?? null,
    basis,
    n: scored?.n ?? n,
    fill: paintJob.fill,
    textColor: paintJob.textColor,
    label,
    sublabel,
    hatched: paintJob.hatched,
    tip,
    aria,
  };
}

export type HeaderLabels = { quarter: string; month: string; latest: string; latestTitle: string };

const DEFAULT_HEADER_LABELS: HeaderLabels = {
  quarter: "Quarterly avg",
  month: "Monthly",
  latest: "Latest",
  latestTitle: "Most recent print",
};

export function headerFor(
  columns: HeatColumn[],
  labels: HeaderLabels = DEFAULT_HEADER_LABELS,
): AnalyticsView["heatmap"]["header"] {
  const sections: { label: string; span: number }[] = [];
  const pushSection = (label: string) => {
    const last = sections[sections.length - 1];
    if (last && last.label === label) last.span += 1;
    else sections.push({ label, span: 1 });
  };
  for (const col of columns) {
    if (col.kind === "quarter") pushSection(labels.quarter);
    else if (col.kind === "gap") pushSection("");
    else if (col.kind === "month" || col.kind === "recent") pushSection(labels.month);
    else pushSection(labels.latest);
  }
  const years: { label: string; span: number }[] = [];
  const pushYear = (label: string) => {
    const last = years[years.length - 1];
    if (last && last.label === label) last.span += 1;
    else years.push({ label, span: 1 });
  };
  const ticks: { label: string; title: string }[] = [];
  for (const col of columns) {
    if (col.kind === "quarter") {
      pushYear(String(col.year));
      ticks.push({ label: String(col.q), title: `${col.year} Q${col.q}` });
    } else if (col.kind === "month") {
      pushYear(String(col.year));
      ticks.push({ label: formatMonth(col.date), title: formatMonth(col.date, "long") });
    } else if (col.kind === "recent") {
      pushYear(String(col.year));
      ticks.push({ label: `Q${col.q}`, title: `${col.year} Q${col.q}` });
    } else if (col.kind === "gap") {
      pushYear("");
      ticks.push({ label: "", title: "" });
    } else {
      pushYear("");
      ticks.push({ label: "", title: labels.latestTitle });
    }
  }
  return { sections, years, ticks };
}

export function formatGenerated(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getUTCDate()} ${MONTH_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function breakevenView(snapshot: InflationSnapshot): AnalyticsView["breakevens"] {
  const block = snapshot.breakevens;
  if (!block || !block.series?.length) return null;
  const stats: BreakevenStat[] = [];
  for (const series of block.series) {
    const points = [...series.points].sort((a, b) => a.date.localeCompare(b.date));
    if (!points.length) continue;
    const latest = points[points.length - 1];
    const start = shiftMonthsISO(latest.date, -24);
    stats.push({
      id: series.id,
      name: series.name,
      color: BREAKEVEN_COLORS[series.id],
      latest: latest.value,
      latestDate: latest.date,
      asOf: formatDay(latest.date),
      week: pointChange(points, shiftDays(latest.date, -7)),
      month: pointChange(points, shiftMonthsISO(latest.date, -1)),
      chart: points.filter((p) => p.date >= start),
    });
  }
  if (!stats.length) return null;
  return {
    source: block.source,
    sourceDetail: block.sourceDetail,
    sourceUrl: block.sourceUrl,
    stats,
  };
}
