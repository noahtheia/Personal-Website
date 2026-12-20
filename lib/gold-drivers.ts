// Gold against the macro drivers it has usually tracked: the 10-year real
// Treasury yield, the broad dollar and 10-year breakeven inflation, from the
// macro snapshots, with central bank buying from the IMF gold reserves file.
// Pure: no I/O.
//
// Two fits, both over FIT (2006 to 2021, before the relationship broke):
// - monthly gold returns on monthly changes in the three drivers, used to split
//   each year's move into what the drivers account for and what they do not;
// - the level of gold in today's dollars on the level of the real yield, the
//   textbook relationship, used for the price that relationship implies now.

import { SERIES_SLOTS, monthlyOf, type Snapshots } from "./macro-pillars.ts";
import { addMonths, bridgeGaps, spread, type Monthly } from "./macro-series.ts";
import { inTodaysDollars } from "./macro-signals.ts";
import type { LineChartModel } from "./macro-views.ts";

export const FIT = { from: "2006-02", to: "2021-12" } as const;

/** Months in each rolling correlation window. */
export const ROLLING_MONTHS = 36;

export type DriverKey = "realYield" | "dollar" | "breakeven";

export const DRIVERS: { key: DriverKey; label: string; change: string }[] = [
  { key: "realYield", label: "Real yield", change: "monthly change in the 10-year real yield, percentage points" },
  { key: "dollar", label: "Dollar", change: "monthly percent change in the broad dollar index" },
  { key: "breakeven", label: "Breakeven inflation", change: "monthly change in 10-year breakeven inflation, percentage points" },
];

export type DriverInputs = {
  /** World Bank monthly average, $ per troy ounce. */
  gold: Monthly;
  /** Gold in today's dollars (deflated by US CPI to its latest month). */
  realGold: Monthly;
  /** 10-year TIPS yield, monthly average, percent. */
  realYield: Monthly;
  /** Fed broad dollar index, monthly average. */
  dollar: Monthly;
  /** 10-year Treasury yield less the 10-year TIPS yield, percent. */
  breakeven: Monthly;
};

export function driverInputs(s: Snapshots): DriverInputs {
  const gold = monthlyOf(s, "gold");
  // BLS published no CPI for October 2025; bridge it so the real price does not break there.
  const cpi = bridgeGaps(monthlyOf(s, "cpi"));
  const realYield = monthlyOf(s, "tips10y");
  return {
    gold,
    realGold: inTodaysDollars(gold, cpi),
    realYield,
    dollar: monthlyOf(s, "dollar_broad"),
    breakeven: spread(monthlyOf(s, "t10y"), realYield),
  };
}

/** One month's change in each input: gold and the dollar as log returns (×100), yields in percentage points. */
export type MonthChange = { month: string; gold: number } & Record<DriverKey, number>;

export function monthlyChanges(inp: DriverInputs): MonthChange[] {
  const out: MonthChange[] = [];
  const months = [...inp.gold.keys()].sort();
  for (const m of months) {
    const p = addMonths(m, -1);
    const g = [inp.gold.get(m), inp.gold.get(p)];
    const d = [inp.dollar.get(m), inp.dollar.get(p)];
    const r = [inp.realYield.get(m), inp.realYield.get(p)];
    const b = [inp.breakeven.get(m), inp.breakeven.get(p)];
    if ([...g, ...d, ...r, ...b].some((v) => v == null) || !g[0] || !g[1] || !d[0] || !d[1]) continue;
    out.push({
      month: m,
      gold: 100 * Math.log(g[0] / g[1]!),
      realYield: r[0]! - r[1]!,
      dollar: 100 * Math.log(d[0]! / d[1]!),
      breakeven: b[0]! - b[1]!,
    });
  }
  return out;
}

/** Ordinary least squares with an intercept. Returns [intercept, ...slopes] and R². */
export function ols(y: number[], xs: number[][]): { coef: number[]; r2: number } {
  const n = y.length;
  const k = xs.length + 1;
  const row = (i: number) => [1, ...xs.map((x) => x[i])];
  const a = Array.from({ length: k }, () => new Array<number>(k + 1).fill(0));
  for (let i = 0; i < n; i++) {
    const r = row(i);
    for (let p = 0; p < k; p++) {
      for (let q = 0; q < k; q++) a[p][q] += r[p] * r[q];
      a[p][k] += r[p] * y[i];
    }
  }
  // Gauss-Jordan with partial pivoting.
  for (let c = 0; c < k; c++) {
    let pivot = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r;
    [a[c], a[pivot]] = [a[pivot], a[c]];
    if (Math.abs(a[c][c]) < 1e-12) throw new Error("singular regression");
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = a[r][c] / a[c][c];
      for (let q = c; q <= k; q++) a[r][q] -= f * a[c][q];
    }
  }
  const coef = a.map((r, i) => r[k] / r[i]);
  const mean = y.reduce((s, v) => s + v, 0) / n;
  let ssr = 0;
  let sst = 0;
  for (let i = 0; i < n; i++) {
    const fit = row(i).reduce((s, v, j) => s + v * coef[j], 0);
    ssr += (y[i] - fit) ** 2;
    sst += (y[i] - mean) ** 2;
  }
  return { coef, r2: sst > 0 ? 1 - ssr / sst : 0 };
}

export type ReturnModel = {
  /** Percent move in gold for a one-unit monthly change in each driver (log approximation). */
  beta: Record<DriverKey, number>;
  /** Monthly drift, percent. */
  alpha: number;
  r2: number;
  months: number;
};

export function fitReturns(changes: MonthChange[]): ReturnModel {
  const sample = changes.filter((c) => c.month >= FIT.from && c.month <= FIT.to);
  const { coef, r2 } = ols(
    sample.map((c) => c.gold),
    DRIVERS.map((d) => sample.map((c) => c[d.key])),
  );
  return {
    alpha: coef[0],
    beta: Object.fromEntries(DRIVERS.map((d, i) => [d.key, coef[i + 1]])) as Record<DriverKey, number>,
    r2,
    months: sample.length,
  };
}

export type YearSplit = {
  /** Calendar year, or the year so far ("2026" ending in `to`). */
  year: string;
  from: string;
  to: string;
  /** Gold's percent change, December average to the latest month's average. */
  actual: number;
  /** Percentage points of the move each driver accounts for. */
  parts: Record<DriverKey, number>;
  /** The fit's average monthly rise, over the months in the year: gold's drift when the drivers stand still. */
  trend: number;
  /** What neither the drivers nor the trend account for. */
  other: number;
  partial: boolean;
};

/**
 * Each year's change in gold split by driver: each driver's monthly change
 * times its fitted sensitivity, summed over the year, plus the fit's drift;
 * the rest is unexplained. The splits are in log terms, then scaled so they
 * add up to the year's simple percent change.
 */
export function yearSplits(changes: MonthChange[], model: ReturnModel, firstYear = 2007): YearSplit[] {
  const byYear = new Map<string, MonthChange[]>();
  for (const c of changes) {
    const y = c.month.slice(0, 4);
    if (Number(y) < firstYear) continue;
    byYear.set(y, [...(byYear.get(y) ?? []), c]);
  }
  const out: YearSplit[] = [];
  for (const [year, list] of [...byYear].sort((a, b) => a[0].localeCompare(b[0]))) {
    const logTotal = list.reduce((s, c) => s + c.gold, 0);
    const simple = 100 * (Math.exp(logTotal / 100) - 1);
    const scale = Math.abs(logTotal) > 1e-9 ? simple / logTotal : 1;
    const parts = Object.fromEntries(
      DRIVERS.map((d) => [d.key, scale * list.reduce((s, c) => s + model.beta[d.key] * c[d.key], 0)]),
    ) as Record<DriverKey, number>;
    const trend = scale * model.alpha * list.length;
    const explained = DRIVERS.reduce((s, d) => s + parts[d.key], 0) + trend;
    out.push({
      year,
      from: list[0].month,
      to: list[list.length - 1].month,
      actual: simple,
      parts,
      trend,
      other: simple - explained,
      partial: list.length < 12,
    });
  }
  return out;
}

export type LevelModel = {
  /** ln(real gold) = a + b × real yield. */
  a: number;
  b: number;
  r2: number;
  /** Gold in today's dollars and the price the fit implies, each month both exist. */
  actual: [string, number][];
  implied: [string, number][];
  /** Actual over implied, less one, percent. */
  gap: [string, number][];
};

export function fitLevels(inp: DriverInputs, from = FIT.from): LevelModel {
  const months = [...inp.realGold.keys()].filter((m) => m >= from && inp.realYield.has(m)).sort();
  const sample = months.filter((m) => m <= FIT.to);
  const { coef, r2 } = ols(
    sample.map((m) => Math.log(inp.realGold.get(m)!)),
    [sample.map((m) => inp.realYield.get(m)!)],
  );
  const [a, b] = coef;
  const actual: [string, number][] = [];
  const implied: [string, number][] = [];
  const gap: [string, number][] = [];
  for (const m of months) {
    const g = inp.realGold.get(m)!;
    const fair = Math.exp(a + b * inp.realYield.get(m)!);
    actual.push([m, g]);
    implied.push([m, fair]);
    gap.push([m, 100 * (g / fair - 1)]);
  }
  return { a, b, r2, actual, implied, gap };
}

/** Correlation of gold's monthly returns with each driver's monthly changes over the trailing window. */
export function rollingCorrelations(changes: MonthChange[], window = ROLLING_MONTHS): Record<DriverKey, [string, number][]> {
  const out = Object.fromEntries(DRIVERS.map((d) => [d.key, [] as [string, number][]])) as Record<DriverKey, [string, number][]>;
  for (let i = window - 1; i < changes.length; i++) {
    const slice = changes.slice(i - window + 1, i + 1);
    // Skip windows that straddle a gap in the data.
    const span = monthsApart(slice[0].month, slice[slice.length - 1].month);
    if (span !== window - 1) continue;
    for (const d of DRIVERS) out[d.key].push([changes[i].month, correlation(slice.map((c) => c.gold), slice.map((c) => c[d.key]))]);
  }
  return out;
}

function monthsApart(a: string, b: string): number {
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

export function correlation(x: number[], y: number[]): number {
  const n = x.length;
  const mx = x.reduce((s, v) => s + v, 0) / n;
  const my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

/** Trailing 12-month sum of monthly net central bank purchases, tonnes, from the first full year. */
export function rolling12(monthly: [string, number][]): [string, number][] {
  const out: [string, number][] = [];
  for (let i = 11; i < monthly.length; i++) {
    if (monthsApart(monthly[i - 11][0], monthly[i][0]) !== 11) continue;
    out.push([monthly[i][0], monthly.slice(i - 11, i + 1).reduce((s, [, v]) => s + v, 0)]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The page's view
// ---------------------------------------------------------------------------

/** Bar and line colors, in the fixed categorical order; "not explained" is gray context. */
export const PART_COLORS: Record<DriverKey | "trend" | "other", string> = {
  realYield: SERIES_SLOTS[0],
  dollar: SERIES_SLOTS[1],
  breakeven: SERIES_SLOTS[2],
  trend: SERIES_SLOTS[3],
  other: "#a39e92",
};

/** Gold itself, the subject of every chart, in the ink used for headline markers. */
export const GOLD_INK = "#0a1628";
/** Central bank buying: the next hue after the four slots (as in the central bank stack). */
export const BUYING_COLOR = "#1f8a70";

/** Where the gap and central bank charts start: the first full year of the IMF flows the gold pages use. */
export const RECENT_FROM = "2018-12";

export type GoldDriversView = {
  latest: {
    month: string;
    gold: number;
    goldChange12: number | null;
    realYield: number;
    realYieldChange12: number | null;
    implied: number;
    gap: number;
  };
  returns: ReturnModel;
  levels: Pick<LevelModel, "a" | "b" | "r2"> & {
    /** Smallest and largest premium over the implied price within the fit years, percent. */
    fitGap: [number, number];
  };
  years: YearSplit[];
  levelChart: LineChartModel;
  correlationChart: LineChartModel;
  gapChart: LineChartModel;
  buyingChart: LineChartModel | null;
  buying: { month: string; tonnes: number } | null;
};

const round = (points: [string, number][], digits: number): [string, number][] => points.map(([d, v]) => [d, Number(v.toFixed(digits))]);

/**
 * `cbNet` is monthly net central bank purchases in tonnes (the gold flows view's
 * `net`), through the last month most reporters have filed.
 */
export function buildGoldDrivers(s: Snapshots, cbNet: [string, number][]): GoldDriversView | null {
  const inp = driverInputs(s);
  const changes = monthlyChanges(inp);
  if (changes.length < ROLLING_MONTHS + 12) return null;
  const returns = fitReturns(changes);
  const level = fitLevels(inp);
  const last = level.actual[level.actual.length - 1];
  if (!last) return null;
  const month = last[0];
  const ago = addMonths(month, -12);
  const goldThen = inp.gold.get(ago);
  const ryThen = inp.realYield.get(ago);
  const buying = rolling12(cbNet);
  const correlations = rollingCorrelations(changes);

  return {
    latest: {
      month,
      gold: inp.gold.get(month)!,
      goldChange12: goldThen ? 100 * (inp.gold.get(month)! / goldThen - 1) : null,
      realYield: inp.realYield.get(month)!,
      realYieldChange12: ryThen != null ? inp.realYield.get(month)! - ryThen : null,
      implied: level.implied[level.implied.length - 1][1],
      gap: level.gap[level.gap.length - 1][1],
    },
    returns,
    levels: { a: level.a, b: level.b, r2: level.r2, fitGap: extent(level.gap.filter(([d]) => d <= FIT.to).map(([, g]) => g)) },
    years: yearSplits(changes, returns),
    levelChart: {
      id: "gold-implied",
      label: "Gold in today's dollars, monthly average, and the price its 2006 to 2021 relationship with the 10-year real yield implies, dollars per ounce",
      unit: "",
      prefix: "$",
      digits: 0,
      series: [
        { key: "gold", label: "Gold", color: GOLD_INK, points: round(level.actual, 0) },
        { key: "implied", label: "Implied by real yield", color: PART_COLORS.realYield, points: round(level.implied, 0) },
      ],
    },
    correlationChart: {
      id: "gold-correlations",
      label: `Correlation of gold's monthly returns with each driver's monthly changes over the trailing ${ROLLING_MONTHS} months`,
      unit: "",
      digits: 2,
      domain: [-1, 1],
      refs: [{ value: 0, label: "" }],
      series: DRIVERS.map((d) => ({ key: d.key, label: d.label, color: PART_COLORS[d.key], points: round(correlations[d.key], 3) })),
    },
    gapChart: {
      id: "gold-gap",
      label: "Gold's premium over the price implied by the real yield, percent",
      unit: "%",
      digits: 0,
      refs: [{ value: 0, label: "" }],
      series: [{ key: "gap", label: "Premium", color: GOLD_INK, points: round(level.gap.filter(([d]) => d >= RECENT_FROM), 1) }],
    },
    buyingChart: buying.length
      ? {
          id: "cb-buying",
          label: "Central bank net gold purchases reported to the IMF, trailing 12 months, tonnes",
          unit: " t",
          digits: 0,
          refs: [{ value: 0, label: "" }],
          series: [{ key: "net", label: "Net purchases", color: BUYING_COLOR, points: round(buying.filter(([d]) => d >= RECENT_FROM), 1) }],
        }
      : null,
    buying: buying.length ? { month: buying[buying.length - 1][0], tonnes: buying[buying.length - 1][1] } : null,
  };
}

function extent(xs: number[]): [number, number] {
  return xs.length ? [Math.min(...xs), Math.max(...xs)] : [0, 0];
}
