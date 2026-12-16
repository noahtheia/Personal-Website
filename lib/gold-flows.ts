// Central bank gold flows: monthly change in official gold holdings, from the
// IMF International Liquidity dataset (indicator RGV_REVS, fine troy ounces),
// committed in data/gold-reserves.json as tonnes.
//
// A "flow" is the change in a country's reported holdings from one month to the
// next. It can reflect purchases or sales, but also swaps, deposits, and
// reclassifications that the IMF series does not separate out.

import {
  addMonths,
  formatGenerated,
  formatMonth,
  headerFor,
  heatmapMonths,
  parseQuarter,
  type AnalyticsView,
  type HeatCell,
  type HeatColumn,
  type HeatRow,
} from "./inflation-stats.ts";

export const OZ_PER_TONNE = 32150.7466;

export type GoldCountry = {
  /** IMF reporter code (ISO 3166 alpha-3 for countries). */
  code: string;
  /** Short display name. */
  name: string;
  /** Name as the IMF codelist gives it. */
  imfName: string;
  /** First month of `tonnes` (YYYY-MM). */
  start: string;
  /** Month-end holdings in tonnes, one entry per month from `start`; null where the IMF has no print. */
  tonnes: (number | null)[];
};

export type GoldReservesSnapshot = {
  source: string;
  dataset: string;
  indicator: string;
  sourceDetail: string;
  sourceUrl: string;
  apiUrl: string;
  retrievedAt: string;
  unit: "tonnes";
  ozPerTonne: number;
  countries: GoldCountry[];
};

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

const NAME_OVERRIDES: Record<string, string> = {
  BCE: "BCEAO (West African States)",
  BEA: "BEAC (Central African States)",
  EZB: "European Central Bank",
  CHN: "China",
  COD: "DR Congo",
  COG: "Congo",
  HKG: "Hong Kong SAR",
  MAC: "Macao SAR",
  TWN: "Taiwan",
  KOR: "Korea",
  LAO: "Lao PDR",
  RUS: "Russia",
  SYR: "Syria",
  TUR: "Türkiye",
  VEN: "Venezuela",
  CWX: "Curaçao and Sint Maarten",
  ABW: "Aruba",
  FSM: "Micronesia",
  GBR: "United Kingdom",
  USA: "United States",
};

/** "Poland, Republic of" → "Poland"; a few codes get a hand-written name. */
export function shortName(code: string, imfName: string | undefined): string {
  if (NAME_OVERRIDES[code]) return NAME_OVERRIDES[code];
  if (!imfName) return code;
  return imfName.split(",")[0].trim();
}

// ---------------------------------------------------------------------------
// Series helpers
// ---------------------------------------------------------------------------

export function holdingsMap(country: GoldCountry): Map<string, number> {
  const out = new Map<string, number>();
  country.tonnes.forEach((value, i) => {
    if (value != null && Number.isFinite(value)) out.set(addMonths(country.start, i), value);
  });
  return out;
}

/** Month-over-month change in holdings, only where both months were reported. */
export function monthlyFlows(holdings: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [month, value] of holdings) {
    const prev = holdings.get(addMonths(month, -1));
    if (prev != null) out.set(month, round3(value - prev));
  }
  return out;
}

function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

function lastMonth(holdings: Map<string, number>): string | null {
  let last: string | null = null;
  for (const m of holdings.keys()) if (!last || m > last) last = m;
  return last;
}

function sumRange(flows: Map<string, number>, from: string, to: string): { sum: number; gross: number; n: number } {
  let sum = 0;
  let gross = 0;
  let n = 0;
  for (let m = from; m <= to; m = addMonths(m, 1)) {
    const v = flows.get(m);
    if (v == null) continue;
    sum += v;
    gross += Math.abs(v);
    n += 1;
  }
  return { sum: round3(sum), gross: round3(gross), n };
}

// ---------------------------------------------------------------------------
// Reporting coverage
// ---------------------------------------------------------------------------

/** A month counts as complete once reporters cover this share of typical gross flows. */
export const COMPLETE_COVERAGE = 0.9;
/** Months below this coverage are not shown at all. */
export const MIN_COVERAGE = 0.5;
/** A country this far behind the newest month is treated as having stopped reporting. */
export const STOPPED_AFTER_MONTHS = 6;

type Prepared = {
  country: GoldCountry;
  holdings: Map<string, number>;
  flows: Map<string, number>;
  first: string | null;
  last: string | null;
};

function prepare(snapshot: GoldReservesSnapshot): Prepared[] {
  return snapshot.countries.map((country) => {
    const holdings = holdingsMap(country);
    let first: string | null = null;
    for (const m of holdings.keys()) if (!first || m < first) first = m;
    return { country, holdings, flows: monthlyFlows(holdings), first, last: lastMonth(holdings) };
  });
}

export type Coverage = {
  /** Share of typical gross flows (prior year) from countries that have reported this month. */
  share: number;
  reporters: number;
  expected: number;
};

/**
 * Coverage of month `m`: countries that have reported a flow for `m`, weighted by
 * their gross flows a year earlier (months m-24 .. m-13), over every country
 * expected to report. A country that stopped reporting (no print within
 * STOPPED_AFTER_MONTHS of the newest month) is expected only up to its last print.
 */
function coverageFor(prepared: Prepared[], month: string, newest: string): Coverage {
  const stoppedBefore = addMonths(newest, -STOPPED_AFTER_MONTHS);
  let wAll = 0;
  let wHave = 0;
  let expected = 0;
  let reporters = 0;
  for (const p of prepared) {
    if (!p.first || !p.last) continue;
    if (p.first >= month) continue;
    if (p.last < stoppedBefore && p.last < month) continue;
    expected += 1;
    const w = sumRange(p.flows, addMonths(month, -24), addMonths(month, -13)).gross;
    wAll += w;
    if (p.flows.has(month)) {
      reporters += 1;
      wHave += w;
    }
  }
  const share = wAll > 0 ? wHave / wAll : expected > 0 ? reporters / expected : 0;
  return { share, reporters, expected };
}

// ---------------------------------------------------------------------------
// Monthly net purchases (stacked chart)
// ---------------------------------------------------------------------------

/** Named countries in the stacked chart, in stack order. Colors follow the country, never its rank. */
export const GOLD_SERIES = [
  { code: "CHN", label: "China", color: "#257de0" },
  { code: "POL", label: "Poland", color: "#f47230" },
  { code: "IND", label: "India", color: "#00b894" },
  { code: "TUR", label: "Türkiye", color: "#f2a600" },
  { code: "KAZ", label: "Kazakhstan", color: "#ee7fac" },
  { code: "UZB", label: "Uzbekistan", color: "#008a17" },
  { code: "RUS", label: "Russia", color: "#6a4ce2" },
] as const;

export type GoldSeriesCode = (typeof GOLD_SERIES)[number]["code"];

export const REST_COLOR = "#a9aeb8";
export const CHART_START = "2018-01";

export type GoldFlowMonth = {
  date: string;
  /** Flow per named country; null when that country has not reported the month. */
  named: Record<GoldSeriesCode, number | null>;
  restBuys: number;
  restSells: number;
  net: number;
  coverage: Coverage;
  partial: boolean;
};

export type GoldStat = { label: string; value: string; detail: string };

export type GoldFlowsView = {
  months: GoldFlowMonth[];
  /** Newest month shown (enough reporters to draw it). */
  end: string;
  /** Newest month whose coverage clears COMPLETE_COVERAGE. */
  lastComplete: string | null;
  stats: GoldStat[];
  stoppedNote: string | null;
  retrieved: string;
};

export function formatTonnes(n: number, { sign = true }: { sign?: boolean } = {}): string {
  const abs = Math.abs(n);
  const digits = abs >= 100 ? 0 : 1;
  const body = abs.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (!sign) return `${n < 0 ? "−" : ""}${body}`;
  if (Number(body.replace(/,/g, "")) === 0) return body;
  return `${n > 0 ? "+" : "−"}${body}`;
}

function newestMonth(prepared: Prepared[]): string | null {
  let newest: string | null = null;
  for (const p of prepared) if (p.last && (!newest || p.last > newest)) newest = p.last;
  return newest;
}

export function buildGoldFlowsView(snapshot: GoldReservesSnapshot): GoldFlowsView | null {
  const prepared = prepare(snapshot);
  const newest = newestMonth(prepared);
  if (!newest) return null;

  const coverage = new Map<string, Coverage>();
  let end: string | null = null;
  let lastComplete: string | null = null;
  for (let m = CHART_START; m <= newest; m = addMonths(m, 1)) {
    const c = coverageFor(prepared, m, newest);
    coverage.set(m, c);
    if (c.share >= MIN_COVERAGE) end = m;
    if (c.share >= COMPLETE_COVERAGE) lastComplete = m;
  }
  if (!end) return null;

  const byCode = new Map(prepared.map((p) => [p.country.code, p]));
  const namedCodes = new Set<string>(GOLD_SERIES.map((s) => s.code));
  const months: GoldFlowMonth[] = [];
  for (let m = CHART_START; m <= end; m = addMonths(m, 1)) {
    const named = {} as Record<GoldSeriesCode, number | null>;
    let net = 0;
    for (const s of GOLD_SERIES) {
      const v = byCode.get(s.code)?.flows.get(m) ?? null;
      named[s.code] = v;
      if (v != null) net += v;
    }
    let restBuys = 0;
    let restSells = 0;
    for (const p of prepared) {
      if (namedCodes.has(p.country.code)) continue;
      const v = p.flows.get(m);
      if (v == null) continue;
      if (v > 0) restBuys += v;
      else restSells += v;
    }
    net += restBuys + restSells;
    const cov = coverage.get(m)!;
    months.push({
      date: m,
      named,
      restBuys: round3(restBuys),
      restSells: round3(restSells),
      net: round3(net),
      coverage: cov,
      partial: cov.share < COMPLETE_COVERAGE,
    });
  }

  const stats: GoldStat[] = [];
  if (lastComplete) {
    const from = addMonths(lastComplete, -11);
    const window = `12 months to ${formatMonth(lastComplete, "long")}`;
    const total = months.filter((m) => m.date >= from && m.date <= lastComplete).reduce((a, m) => a + m.net, 0);
    stats.push({ label: "Net purchases", value: `${formatTonnes(total)} t`, detail: window });
    const ranked = prepared
      .map((p) => ({ name: p.country.name, ...sumRange(p.flows, from, lastComplete) }))
      .filter((r) => r.n > 0)
      .sort((a, b) => b.sum - a.sum);
    const top = ranked[0];
    if (top && top.sum > 0) {
      stats.push({ label: "Largest buyer", value: top.name, detail: `${formatTonnes(top.sum)} t · ${window}` });
    }
    const bottom = ranked[ranked.length - 1];
    if (bottom && bottom.sum < 0) {
      stats.push({ label: "Largest seller", value: bottom.name, detail: `${formatTonnes(bottom.sum)} t · ${window}` });
    }
  }

  const stoppedBefore = addMonths(newest, -STOPPED_AFTER_MONTHS);
  const stopped = GOLD_SERIES.map((s) => byCode.get(s.code))
    .filter((p): p is Prepared => !!p && !!p.last && p.last < stoppedBefore && p.last >= CHART_START)
    .map((p) => `${p.country.name} has not reported since ${formatMonth(p.last!, "long")}.`);

  return {
    months,
    end,
    lastComplete,
    stats,
    stoppedNote: stopped.length ? stopped.join(" ") : null,
    retrieved: formatGenerated(snapshot.retrievedAt),
  };
}

// ---------------------------------------------------------------------------
// Holdings over time (line chart)
// ---------------------------------------------------------------------------

/**
 * The total starts here: Uzbekistan (about 170 t) first appears in the IMF data
 * in January 2013, and starting earlier would show its arrival as a purchase.
 */
export const HOLDINGS_START = "2013-01";

/** Reporters replaced by a successor: the old code stops counting once the new one reports. */
const SUCCESSORS: Record<string, string> = { ANT: "CWX" };

/** Central banks pinned to the holdings chart's legend by default (shown only when switched on). */
export const DEFAULT_PINNED = ["USA", "DEU", "ITA", "FRA", "RUS", "CHN", "IND"];

/** Validated categorical order (same hues as the flows chart). At most this many banks are pinned at once. */
export const LINE_PALETTE = GOLD_SERIES.map((s) => s.color) as string[];
export const MAX_PINNED = LINE_PALETTE.length;

/** A bank keeps its flows-chart color when free; otherwise it takes the first free hue. */
export function colorFor(code: string, taken: string[]): string | null {
  const own = GOLD_SERIES.find((s) => s.code === code)?.color;
  if (own && !taken.includes(own)) return own;
  return LINE_PALETTE.find((c) => !taken.includes(c)) ?? null;
}

/** Colors for an initial pin list: banks with their own flows-chart color claim it first. */
export function initialPins(codes: string[]): { code: string; color: string }[] {
  const taken: string[] = [];
  const colors = new Map<string, string>();
  const own = codes.filter((c) => GOLD_SERIES.some((s) => s.code === c));
  for (const code of [...own, ...codes.filter((c) => !own.includes(c))]) {
    const color = colorFor(code, taken);
    if (!color) continue;
    taken.push(color);
    colors.set(code, color);
  }
  return codes.filter((c) => colors.has(c)).map((code) => ({ code, color: colors.get(code)! }));
}

export type HoldingsLine = {
  code: string;
  name: string;
  /** Tonnes at each month of `months`; null where this bank did not report. */
  values: (number | null)[];
  latest: number;
  latestMonth: string;
};

export type GoldHoldingsView = {
  months: string[];
  /** Sum of all reporters' holdings, counting a bank that has not reported a month at its last reported holdings. */
  total: number[];
  /** Tonnes of each month's total that are carried forward from earlier reports. */
  carried: number[];
  /** Index of the first month the flows view marks partial, if any. */
  partialFrom: number | null;
  /** Every reporter with holdings in the window, largest latest holdings first. */
  banks: HoldingsLine[];
  /** One-off steps worth labelling on the chart. */
  annotations: { month: string; label: string }[];
  end: string;
  retrieved: string;
};

/** Months between a value and the one it is compared with for year-on-year change. */
export const YOY_LAG = 12;

/**
 * Percent change on the same month a year earlier. Null unless both months were
 * reported and the earlier one is above zero, so a bank's first purchase or a
 * gap in its reports never reads as growth.
 */
export function yoyPercent(values: (number | null)[], lag = YOY_LAG): (number | null)[] {
  return values.map((v, i) => {
    const prev = i >= lag ? values[i - lag] : null;
    if (v == null || prev == null || prev <= 0) return null;
    return Math.round((v / prev - 1) * 10000) / 100;
  });
}

/** Reported steps that are disclosures of earlier buying, not a month's purchases. */
const DISCLOSURES = [{ code: "CHN", month: "2015-06", name: "China" }];

function round1(n: number): number {
  return Math.round((n + Number.EPSILON) * 10) / 10;
}

export function buildGoldHoldingsView(snapshot: GoldReservesSnapshot, flows: GoldFlowsView): GoldHoldingsView {
  const prepared = prepare(snapshot);
  const months: string[] = [];
  for (let m = HOLDINGS_START; m <= flows.end; m = addMonths(m, 1)) months.push(m);
  const startOf = new Map(prepared.map((p) => [p.country.code, p.first]));

  const total: number[] = [];
  const carried: number[] = [];
  for (const m of months) {
    let sum = 0;
    let carry = 0;
    for (const p of prepared) {
      if (!p.first || p.first > m) continue;
      const successor = SUCCESSORS[p.country.code];
      const successorStart = successor ? startOf.get(successor) : null;
      const now = p.holdings.get(m);
      if (now != null) {
        sum += now;
        continue;
      }
      if (successorStart && successorStart <= m) continue;
      let back: number | undefined;
      for (let k = addMonths(m, -1); k >= p.first; k = addMonths(k, -1)) {
        back = p.holdings.get(k);
        if (back != null) break;
      }
      if (back != null) {
        sum += back;
        carry += back;
      }
    }
    total.push(round1(sum));
    carried.push(round1(carry));
  }

  const banks: HoldingsLine[] = [];
  for (const p of prepared) {
    const values = months.map((m) => {
      const v = p.holdings.get(m);
      return v == null ? null : round1(v);
    });
    let latestIdx = -1;
    values.forEach((v, i) => {
      if (v != null) latestIdx = i;
    });
    if (latestIdx < 0) continue;
    banks.push({
      code: p.country.code,
      name: p.country.name,
      values,
      latest: values[latestIdx]!,
      latestMonth: months[latestIdx],
    });
  }
  banks.sort((a, b) => b.latest - a.latest || a.name.localeCompare(b.name));

  const firstPartial = flows.months.find((m) => m.partial)?.date ?? null;
  const partialFrom = firstPartial ? months.indexOf(firstPartial) : -1;

  const annotations: GoldHoldingsView["annotations"] = [];
  for (const d of DISCLOSURES) {
    const p = prepared.find((x) => x.country.code === d.code);
    const step = p?.flows.get(d.month);
    if (step != null && step > 100 && months.includes(d.month)) {
      annotations.push({ month: d.month, label: `${d.name} discloses ${formatTonnes(step)} t` });
    }
  }

  return {
    months,
    total,
    carried,
    partialFrom: partialFrom >= 0 ? partialFrom : null,
    banks,
    annotations,
    end: flows.end,
    retrieved: flows.retrieved,
  };
}

// ---------------------------------------------------------------------------
// By-country heatmap
// ---------------------------------------------------------------------------

/** Color is on a square-root scale of tonnes a month, clipped here. */
export const HEAT_CLIP_T = 20;
const NEUTRAL: [number, number, number] = [244, 241, 232];
const BUY: [number, number, number] = [166, 116, 18];
const SELL: [number, number, number] = [48, 92, 156];
export const HEAT_ROWS = 24;
/** Rows are the countries with the largest gross flows over this many months. */
export const HEAT_RANK_MONTHS = 36;

function lerp(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as [number, number, number];
}

const DARK_INK: [number, number, number] = [10, 22, 40];
const LIGHT_INK: [number, number, number] = [251, 250, 246];

function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Whichever ink reads better on the fill (the mid-gold steps need dark text). */
function inkOn(rgb: [number, number, number]): string {
  return contrast(rgb, DARK_INK) >= contrast(rgb, LIGHT_INK) ? "#0a1628" : "#fbfaf6";
}

export function goldFlowColor(tonnesPerMonth: number): { fill: string; textColor: string } {
  const mag = Math.sqrt(Math.min(Math.abs(tonnesPerMonth), HEAT_CLIP_T) / HEAT_CLIP_T);
  const rgb = lerp(NEUTRAL, tonnesPerMonth >= 0 ? BUY : SELL, mag);
  return { fill: `rgb(${rgb.join(",")})`, textColor: inkOn(rgb) };
}

export function legendGoldFlows(): string {
  const stops = [-1, -0.5, -0.125, 0, 0.125, 0.5, 1].map((f) => {
    const t = Math.sign(f) * f * f * HEAT_CLIP_T;
    return `${goldFlowColor(t).fill} ${((f + 1) / 2) * 100}%`;
  });
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

function cellLabel(v: number): string | null {
  const abs = Math.abs(v);
  if (abs < 0.05) return null;
  const body = abs >= 10 ? abs.toFixed(0) : abs.toFixed(1);
  return `${v > 0 ? "+" : "−"}${body}`;
}

function verb(v: number): string {
  if (Math.abs(v) < 0.0005) return "no change";
  const abs = Math.abs(v);
  const body = abs >= 0.1 ? abs.toFixed(1) : abs.toFixed(3);
  return `${v > 0 ? "added" : "reduced"} ${body} t`;
}

/** Net change over the 12 months ending at the country's newest flow on or before `end` (none if that is 2+ years old). */
function trailing12(flows: Map<string, number>, end: string): { last: string; sum: number; n: number } | null {
  let last: string | null = null;
  for (const m of flows.keys()) if (m <= end && (!last || m > last)) last = m;
  if (!last || last < addMonths(end, -23)) return null;
  const { sum, n } = sumRange(flows, addMonths(last, -11), last);
  return { last, sum, n };
}

export type GoldHeatmap = AnalyticsView["heatmap"];

export function buildGoldHeatmap(snapshot: GoldReservesSnapshot, end: string): GoldHeatmap | null {
  const prepared = prepare(snapshot);
  const rankFrom = addMonths(end, -(HEAT_RANK_MONTHS - 1));
  const picked = prepared
    .map((p) => ({ p, ...sumRange(p.flows, rankFrom, end), last12: trailing12(p.flows, end) }))
    .filter((r) => r.gross >= 1)
    .sort((a, b) => b.gross - a.gross)
    .slice(0, HEAT_ROWS)
    .sort(
      (a, b) =>
        (b.last12?.sum ?? -Infinity) - (a.last12?.sum ?? -Infinity) ||
        a.p.country.name.localeCompare(b.p.country.name),
    );
  if (!picked.length) return null;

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

  const rows: HeatRow[] = picked.map(({ p }) => {
    const name = p.country.name;
    const cells: HeatCell[] = columns.map((col, i) => {
      const base = { key: `${p.country.code}-${col.kind}-${i}`, kind: col.kind, z: null, basis: "none" as const, n: 0 };
      const empty = (period: string, tip: string): HeatCell => ({
        ...base,
        period,
        yoy: null,
        fill: null,
        textColor: "#5a6478",
        label: null,
        sublabel: null,
        hatched: true,
        tip,
        aria: tip,
      });
      const filled = (period: string, value: number, colorBy: number, tip: string, label: string | null, sublabel: string | null): HeatCell => ({
        ...base,
        period,
        yoy: value,
        ...goldFlowColor(colorBy),
        label,
        sublabel,
        hatched: false,
        tip,
        aria: tip,
      });

      if (col.kind === "gap") return { ...empty("", ""), hatched: false };
      if (col.kind === "month") {
        const v = p.flows.get(col.date);
        const held = p.holdings.get(col.date);
        if (v == null) return empty(col.date, `${name}, ${formatMonth(col.date, "long")}: not reported`);
        const tip = `${name}, ${formatMonth(col.date, "long")}: ${verb(v)}${held != null ? ` · holdings ${formatTonnes(held, { sign: false })} t` : ""}`;
        return filled(col.date, v, v, tip, cellLabel(v), null);
      }
      if (col.kind === "quarter") {
        const { start } = parseQuarter(col.quarter);
        const q = sumRange(p.flows, start, addMonths(start, 2));
        const label = `${col.year} Q${col.q}`;
        if (q.n === 0) return empty(col.quarter, `${name}, ${label}: not reported`);
        const perMonth = q.sum / q.n;
        const part = q.n < 3 ? ` (${q.n} of 3 months reported)` : "";
        const tip = `${name}, ${label}: ${verb(q.sum)}${part}, ${Math.abs(perMonth).toFixed(1)} t a month`;
        return filled(col.quarter, q.sum, perMonth, tip, null, null);
      }
      const y = trailing12(p.flows, end);
      if (!y) return empty("", `${name}: no report in the last two years`);
      const tip = `${name}, 12 months to ${formatMonth(y.last, "long")}: ${verb(y.sum)}${y.n < 12 ? ` (${y.n} months reported)` : ""}`;
      return filled(y.last, y.sum, y.sum / 12, tip, cellLabel(y.sum) ?? "0", formatMonth(y.last));
    });
    // No group header rows: rows run from largest net adder to largest net reducer.
    return {
      id: p.country.code,
      name,
      group: "other-em",
      groupLabel: "",
      showGroup: false,
      cells,
      note: "",
    };
  });

  return {
    columns,
    header: headerFor(columns, {
      quarter: "Quarterly · tonnes a month",
      month: "Monthly · tonnes",
      latest: "12 months",
      latestTitle: "Net change over the 12 months to each country's latest report",
    }),
    rows,
    asOf: formatMonth(end, "long"),
    asOfMonth: end,
    retrieved: formatGenerated(snapshot.retrievedAt),
    method: `Each cell is the change in official gold holdings, in tonnes. Quarterly cells are colored by the average change per reported month; their tooltips give the quarter's total. The last column is the net change over the 12 months to the country's latest report. Gold means holdings rose, blue means they fell, on a square-root scale clipped at ${HEAT_CLIP_T} t a month. A hatched cell has no report yet. Rows are the ${HEAT_ROWS} reporters with the largest gross changes over the ${HEAT_RANK_MONTHS} months to ${formatMonth(end, "long")}, sorted by the 12-month column.`,
    lines: [],
    monthlyFrom: months[0] ?? "",
    monthlyTo: months[months.length - 1] ?? "",
  };
}
