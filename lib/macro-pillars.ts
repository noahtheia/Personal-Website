// The eight macro pillars (growth, labor, consumer, housing, inflation,
// liquidity, financial conditions, fiscal): which indicators each tracks, how
// each is transformed, which feed the pillar's composite index and in which
// direction, and the view models the pages draw. Reads the committed snapshots
// passed in; no I/O of its own.

import { buildCompositeIndex, describeIndex, INDEX_WINDOW, medianZAcross, type CompositeIndex, type IndexComponentInput } from "./macro-index.ts";
import {
  addMonths,
  annualized,
  bridgeGaps,
  chainSplice,
  diff,
  drawdown,
  extendByChange,
  median,
  monthLabel,
  pctChange,
  periodLabel,
  quarterOfMonth,
  quarterlyFor,
  ratio,
  robustZ,
  rollingMean,
  spread,
  toMonthly,
  trailing,
  type Monthly,
  type SeriesSnapshot,
} from "./macro-series.ts";
import { buildCentralBankView, buildMoneyView, buildNetLiquidity, asMonthly, netLiquidityMonthly } from "./liquidity.ts";
import type { InflationSnapshot } from "./inflation-stats.ts";
import { nowcastGdpYoy, type NowcastSnapshot } from "./nowcast.ts";

export type PillarKey = "growth" | "labor" | "consumer" | "housing" | "inflation" | "liquidity" | "financial" | "fiscal";

export type PillarMeta = {
  key: PillarKey;
  title: string;
  href: string;
  /** Overview section: the real economy, or prices, money and policy. */
  section: "real" | "money";
  color: string;
  positive: string;
  negative: string;
  blurb: string;
};

/**
 * In display order. Colors follow the pillar everywhere. Neighbours in this
 * order pass the palette validator, but eight hues cannot all stay apart under
 * color-vision deficiency, so no chart shows all eight at once: the overview
 * draws them as small multiples.
 */
export const PILLARS: PillarMeta[] = [
  { key: "growth", title: "Growth", href: "/analytics/macro/growth", section: "real", color: "#1f8a70", positive: "faster growth", negative: "slower growth", blurb: "GDP, real income and spending, hours worked, the Chicago Fed and Philadelphia Fed activity indexes, GDPNow and industry (output, capacity use and factory surveys), with leading indicators and business confidence in 14 economies." },
  { key: "labor", title: "Labor", href: "/analytics/macro/labor", section: "real", color: "#2563b8", positive: "a tighter labor market", negative: "a looser labor market", blurb: "Hiring, slack, churn, wages and hours in the US, and unemployment across 16 markets." },
  { key: "consumer", title: "Consumer", href: "/analytics/macro/consumer", section: "real", color: "#c0507e", positive: "stronger consumers", negative: "weaker consumers", blurb: "Real spending, retail sales and income, sentiment, credit growth and card delinquencies, with consumer confidence in 14 economies." },
  { key: "housing", title: "Housing", href: "/analytics/macro/housing", section: "real", color: "#b88a12", positive: "more housing activity", negative: "less housing activity", blurb: "US construction, sales, inventory, prices and mortgage rates, and house prices across 15 markets." },
  { key: "inflation", title: "Inflation", href: "/analytics/macro/inflation", section: "money", color: "#c2502a", positive: "hotter prices", negative: "cooler prices", blurb: "Consumer, producer and import prices, expectations, and how many markets run above their own trend." },
  { key: "liquidity", title: "Liquidity", href: "/analytics/macro/liquidity", section: "money", color: "#7048c8", positive: "easier liquidity", negative: "tighter liquidity", blurb: "Central bank balance sheets, broad money, bank and private credit, and real policy rates." },
  { key: "financial", title: "Financial conditions", href: "/analytics/macro/financial-conditions", section: "money", color: "#0e7fa6", positive: "easier financial conditions", negative: "tighter financial conditions", blurb: "Credit and funding stress, stock prices, volatility, real yields and the dollar." },
  { key: "fiscal", title: "Fiscal", href: "/analytics/macro/fiscal", section: "money", color: "#5f7a1a", positive: "more fiscal support", negative: "less fiscal support", blurb: "The federal deficit and how fast it is changing, spending and tax receipts, from the national accounts and the Treasury's monthly statement." },
];

/** Categorical slots for multi-line charts, in fixed order (validated for adjacent pairs). */
export const SERIES_SLOTS = ["#c2502a", "#2563b8", "#b88a12", "#7048c8"] as const;

export type Snapshots = {
  us: SeriesSnapshot;
  global: SeriesSnapshot;
  inflation: InflationSnapshot;
  /** Growth, consumer and fiscal series (data/macro-activity.json). */
  activity: SeriesSnapshot;
  /** Financial market series, monthly (data/macro-markets.json). */
  markets: SeriesSnapshot;
  /** Recession, policy, commodity and valuation inputs (data/macro-signals.json). */
  signals: SeriesSnapshot;
  /** GDPNow and New York Fed Staff Nowcast tracks by quarter (data/macro-nowcast.json). */
  nowcast: NowcastSnapshot;
  /** Monthly total-return series for investable assets (data/macro-assets.json). */
  assets: SeriesSnapshot;
};

export type Def = {
  id: string;
  label: string;
  measure: string;
  group: string;
  series: Monthly;
  format: (v: number) => string;
  /** +1 when a higher reading is "above trend" for the pillar, −1 when lower is. */
  sign: 1 | -1;
  inIndex?: boolean;
  /** Relative weight in the pillar's index. Default 1. */
  weight?: number;
  /**
   * Estimates (a nowcast) for months after the series' last published one. The
   * index uses them until the official figure is out; the board shows only
   * published figures.
   */
  estimates?: Monthly;
  standardized?: boolean;
  maxCarry?: number;
  minObs?: number;
  /** A quarterly series on quarter-end months: labeled by quarter. */
  quarterly?: boolean;
  sources: string[];
  note?: string;
};

export type BoardRow = {
  id: string;
  label: string;
  measure: string;
  latest: string;
  date: string;
  ago3: string | null;
  ago12: string | null;
  /** Robust z of the latest reading against its own trailing window (the pillar's: 10 or 20 years), clipped at ±3. */
  z: number | null;
  /** The same z signed for the pillar: positive pushes the pillar above trend. */
  score: number | null;
  sign: 1 | -1;
  inIndex: boolean;
  spark: [string, number][];
  note?: string;
};

export type BoardGroup = { label: string; rows: BoardRow[] };

export type SourceLine = { name: string; source: string; sourceUrl: string; detail: string };

export type IndexView = CompositeIndex & { word: string; tone: string };

export type PillarView = {
  key: PillarKey;
  title: string;
  color: string;
  positive: string;
  negative: string;
  index: IndexView;
  /** Months of history each reading is scored against. */
  window: number;
  board: BoardGroup[];
  sources: SourceLine[];
};

// --- formatting ----------------------------------------------------------------

const pct = (d = 1) => (v: number) => `${v.toFixed(d)}%`;
const spct = (d = 1) => (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(d)}%`;
const num = (d = 0, suffix = "") => (v: number) => `${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}${suffix}`;
const thousands = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v).toLocaleString("en-US")}k`;
const tn = (v: number) => `$${(v / 1000).toFixed(2)}tn`;
const z = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}σ`;
const snum = (d = 1) => (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(d)}`;
const pp = (d = 2) => (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(d)} pp`;

/** Value formatters shared with the signal pages. */
export const fmt = { pct, spct, num, z, snum, pp, tn };

// --- series access ---------------------------------------------------------------

function us(s: Snapshots, id: string, how: "mean" | "last" = "mean"): Monthly {
  const series = s.us.series[id];
  return series ? toMonthly(series, how) : new Map();
}

function gl(s: Snapshots, id: string, how: "mean" | "last" = "mean"): Monthly {
  const series = s.global.series[id];
  return series ? toMonthly(series, how) : new Map();
}

function act(s: Snapshots, id: string): Monthly {
  const series = s.activity.series[id];
  return series ? toMonthly(series) : new Map();
}

/** A nowcast's month-end reading: its estimate for the quarter it was tracking then. */
function nc(s: Snapshots, id: string): Monthly {
  const series = s.nowcast.series[id];
  return series ? toMonthly(series, "last") : new Map();
}

function mk(s: Snapshots, id: string): Monthly {
  const series = s.markets.series[id];
  return series ? toMonthly(series) : new Map();
}

/** A stored series by id from whichever snapshot holds it, as months. */
export function monthlyOf(s: Snapshots, id: string, how: "mean" | "last" = "mean"): Monthly {
  const series = s.us.series[id] ?? s.global.series[id] ?? s.activity.series[id] ?? s.markets.series[id] ?? s.signals.series[id];
  return series ? toMonthly(series, how) : new Map();
}

/** Sum of the trailing 12 months, for flows that are not seasonally adjusted. */
function sum12(map: Monthly): Monthly {
  return new Map([...rollingMean(map, 12)].map(([d, v]) => [d, v * 12]));
}

/** Mean of several series on the months all of them have. */
function meanAligned(parts: Monthly[]): Monthly {
  const out: Monthly = new Map();
  for (const [date] of parts[0] ?? []) {
    const values = parts.map((p) => p.get(date));
    if (values.every((v) => v != null)) out.set(date, (values as number[]).reduce((a, b) => a + b, 0) / values.length);
  }
  return out;
}

/** The OECD economies stored for each measure ("cli", "bci", "cci"), by snapshot code. */
const OECD_CODES = ["US", "GB", "XM", "JP", "AU", "CA", "CN", "IN", "KR", "ID", "BR", "MX", "TR", "ZA"];

function oecdMarkets(s: Snapshots, prefix: "cli" | "bci" | "cci"): Monthly[] {
  return OECD_CODES.map((code) => act(s, `${prefix}.${code}`)).filter((m) => m.size);
}

function cpiMarkets(s: Snapshots): Monthly[] {
  return s.inflation.markets.map((m) => new Map(m.series.filter((p) => !p.carriedForward).map((p) => [p.date, p.yoy])));
}

/**
 * A market's unemployment rate by month. Gaps a quarterly or semiannual source
 * leaves between two official prints stay filled; prints carried past the last
 * official one are dropped, so a stale market falls out instead of freezing.
 */
function unemploymentSeries(m: { series: { date: string; rate: number; carriedForward?: boolean }[] }): Monthly {
  let lastReal = -1;
  m.series.forEach((p, i) => {
    if (!p.carriedForward) lastReal = i;
  });
  return new Map(m.series.slice(0, lastReal + 1).map((p) => [p.date, p.rate]));
}

/** Median across markets of each market's monthly value. */
function medianAcross(markets: Monthly[], minMarkets = 8): Monthly {
  const months = new Set<string>();
  for (const m of markets) for (const k of m.keys()) months.add(k);
  const out: Monthly = new Map();
  for (const month of [...months].sort()) {
    const values = markets.map((m) => m.get(month)).filter((v): v is number => v != null);
    if (values.length >= minMarkets) out.set(month, median(values));
  }
  return out;
}

function realPolicyMedian(s: Snapshots): Monthly {
  const cpi = new Map(s.inflation.markets.map((m) => [m.id, new Map(m.series.map((p) => [p.date, p.yoy]))]));
  const markets = (s.inflation.policyRates?.markets ?? []).map((m) => {
    const c = cpi.get(m.id);
    const out: Monthly = new Map();
    for (const p of m.series) {
      const inf = c?.get(p.date);
      if (inf != null) out.set(p.date, p.rate - inf);
    }
    return out;
  });
  return medianAcross(markets, 10);
}

const BIS_AREAS = ["US", "GB", "XM", "JP", "AU", "CN", "IN", "KR", "TW", "ID", "MY", "TH", "BR", "MX", "TR", "ZA"];

function quarterlyMarkets(s: Snapshots, prefix: string, yoyFromLevel: boolean): Monthly[] {
  return BIS_AREAS.map((area) => {
    const series = s.global.series[`${prefix}.${area}`];
    if (!series) return new Map();
    const monthly = toMonthly(series);
    return yoyFromLevel ? pctChange(monthly, 12) : monthly;
  }).filter((m) => m.size);
}

/** Months-of-payment index: P&I per dollar of a home whose price moves with the FHFA index, at the 30-year rate. */
function paymentIndex(s: Snapshots): Monthly {
  const hpi = us(s, "fhfa_hpi");
  const rate = us(s, "mortgage30");
  const out: Monthly = new Map();
  for (const [m, price] of hpi) {
    const r = rate.get(m);
    if (r == null) continue;
    const i = r / 100 / 12;
    const factor = i > 0 ? i / (1 - Math.pow(1 + i, -360)) : 1 / 360;
    out.set(m, price * factor);
  }
  return out;
}

/** Sahm rule: 3-month average unemployment rate less its low of the prior 12 months. */
export function sahm(unrate: Monthly): Monthly {
  const avg = rollingMean(unrate, 3);
  const out: Monthly = new Map();
  for (const [m, v] of avg) {
    const prior: number[] = [];
    for (let k = 1; k <= 12; k++) {
      const p = avg.get(addMonths(m, -k));
      if (p != null) prior.push(p);
    }
    if (prior.length >= 10) out.set(m, v - Math.min(...prior));
  }
  return out;
}

// --- pillar definitions --------------------------------------------------------------

const CLEVELAND_FILL = "Until the month is published, the index counts it at the Cleveland Fed's nowcast.";

function inflationDefs(s: Snapshots): Def[] {
  const cpi = us(s, "cpi");
  const core = us(s, "core_cpi");
  const pce = s.inflation.cpiContributions?.indexes;
  const corePce: Monthly = new Map((pce?.corePce ?? []).map((p) => [p.date, p.value]));
  const headPce: Monthly = new Map((pce?.headlinePce ?? []).map((p) => [p.date, p.value]));
  const breakeven = s.inflation.breakevens?.series?.find((x) => x.id === "T5YIFR");
  const fwd = breakeven ? toMonthly({ freq: "D", points: breakeven.points.map((p) => [p.date, p.value]) }) : new Map();
  const markets = cpiMarkets(s);
  return [
    { id: "cpi_yoy", label: "CPI, all items", measure: "y/y", group: "US consumer prices", series: pctChange(cpi), estimates: pctChange(extendByChange(cpi, nc(s, "clev_cpi"))), format: pct(1), sign: 1, inIndex: true, sources: ["cpi", "clev_cpi"], note: CLEVELAND_FILL },
    { id: "core_yoy", label: "Core CPI", measure: "y/y", group: "US consumer prices", series: pctChange(core), format: pct(1), sign: 1, sources: ["core_cpi"] },
    { id: "core_3m", label: "Core CPI", measure: "3m annualized", group: "US consumer prices", series: annualized(core, 3), estimates: annualized(extendByChange(core, nc(s, "clev_core_cpi")), 3), format: pct(1), sign: 1, inIndex: true, sources: ["core_cpi", "clev_core_cpi"], note: CLEVELAND_FILL },
    { id: "supercore", label: "Services less shelter", measure: "y/y", group: "US consumer prices", series: pctChange(us(s, "supercore")), format: pct(1), sign: 1, inIndex: true, sources: ["supercore"] },
    { id: "core_goods", label: "Core goods", measure: "y/y", group: "US consumer prices", series: pctChange(us(s, "core_goods")), format: pct(1), sign: 1, sources: ["core_goods"] },
    { id: "shelter_yoy", label: "Shelter", measure: "y/y", group: "US consumer prices", series: pctChange(us(s, "shelter")), format: pct(1), sign: 1, sources: ["shelter"] },
    { id: "pce_yoy", label: "PCE price index", measure: "y/y", group: "US consumer prices", series: pctChange(headPce), format: pct(1), sign: 1, sources: ["@pce"] },
    { id: "core_pce", label: "Core PCE", measure: "y/y", group: "US consumer prices", series: pctChange(corePce), estimates: pctChange(extendByChange(corePce, nc(s, "clev_core_pce"))), format: pct(1), sign: 1, inIndex: true, sources: ["@pce", "clev_core_pce"], note: `The Fed's target measure. ${CLEVELAND_FILL}` },
    { id: "ppi", label: "PPI, final demand", measure: "y/y", group: "US producer and import prices", series: pctChange(us(s, "ppi_fd")), format: pct(1), sign: 1, inIndex: true, sources: ["ppi_fd"] },
    { id: "ppi_core", label: "PPI ex food, energy, trade", measure: "y/y", group: "US producer and import prices", series: pctChange(us(s, "ppi_core")), format: pct(1), sign: 1, sources: ["ppi_core"] },
    { id: "imports", label: "Import prices", measure: "y/y", group: "US producer and import prices", series: pctChange(us(s, "import_prices")), format: pct(1), sign: 1, inIndex: true, sources: ["import_prices"] },
    { id: "imports_xf", label: "Import prices ex fuel", measure: "y/y", group: "US producer and import prices", series: pctChange(us(s, "import_ex_fuel")), format: pct(1), sign: 1, sources: ["import_ex_fuel"] },
    { id: "umich_1y", label: "Expected inflation, 1 year", measure: "consumers' median", group: "Expectations", series: us(s, "umich_1y"), format: pct(1), sign: 1, inIndex: true, sources: ["umich_1y"] },
    { id: "umich_5y", label: "Expected inflation, 5–10 years", measure: "consumers' median", group: "Expectations", series: us(s, "umich_5y"), format: pct(1), sign: 1, inIndex: true, sources: ["umich_5y"] },
    { id: "fwd5y5y", label: "5y5y forward breakeven", measure: "monthly average", group: "Expectations", series: fwd, format: pct(2), sign: 1, sources: ["@breakevens"], note: "Daily history in the snapshot covers three years, too short for a 10-year score." },
    { id: "global_cpi", label: "Global CPI", measure: "median market y/y", group: "Global", series: medianAcross(markets, 10), format: pct(1), sign: 1, sources: ["@cpi"] },
    { id: "global_cpi_z", label: "Global CPI vs trend", measure: "median market z", group: "Global", series: medianZAcross(markets, { minMarkets: 10 }), format: z, sign: 1, inIndex: true, standardized: true, sources: ["@cpi"], note: "Each market's CPI y/y scored against its own prior 10 years; the median of the 16." },
    { id: "clev_cpi", label: "CPI nowcast", measure: "Cleveland Fed, m/m", group: "Real-time trackers", series: nc(s, "clev_cpi"), format: pct(2), sign: 1, sources: ["clev_cpi"], note: "The Cleveland Fed's estimate for the latest month, from daily oil and gasoline prices and the monthly releases so far. Not in the index on its own; it stands in for CPI until the month is published." },
    { id: "clev_core_cpi", label: "Core CPI nowcast", measure: "Cleveland Fed, m/m", group: "Real-time trackers", series: nc(s, "clev_core_cpi"), format: pct(2), sign: 1, sources: ["clev_core_cpi"] },
    { id: "clev_core_pce", label: "Core PCE nowcast", measure: "Cleveland Fed, m/m", group: "Real-time trackers", series: nc(s, "clev_core_pce"), format: pct(2), sign: 1, sources: ["clev_core_pce"], note: "Stands in for core PCE until BEA publishes the month, about two weeks after CPI." },
  ];
}

function laborDefs(s: Snapshots): Def[] {
  const payems = us(s, "payems");
  const unrate = us(s, "unrate");
  const une = (s.inflation.unemployment?.markets ?? []).map(unemploymentSeries);
  return [
    { id: "payrolls_3m", label: "Payroll gains, 3-month average", measure: "per month", group: "Employment", series: rollingMean(diff(payems, 1), 3), format: thousands, sign: 1, inIndex: true, sources: ["payems"] },
    { id: "payrolls_yoy", label: "Nonfarm payrolls", measure: "y/y", group: "Employment", series: pctChange(payems), format: pct(1), sign: 1, sources: ["payems"] },
    { id: "epop", label: "Prime-age employment rate", measure: "25–54", group: "Employment", series: us(s, "epop_prime"), format: pct(1), sign: 1, inIndex: true, sources: ["epop_prime"] },
    { id: "civpart", label: "Labor force participation", measure: "16+", group: "Employment", series: us(s, "civpart"), format: pct(1), sign: 1, sources: ["civpart"] },
    { id: "temp", label: "Temporary help employment", measure: "y/y", group: "Employment", series: pctChange(us(s, "temp_help")), format: pct(1), sign: 1, inIndex: true, sources: ["temp_help"], note: "Firms add and cut temporary staff first." },
    { id: "unrate", label: "Unemployment rate", measure: "U-3", group: "Slack", series: unrate, format: pct(1), sign: -1, inIndex: true, sources: ["unrate"] },
    { id: "u6", label: "Underemployment rate", measure: "U-6", group: "Slack", series: us(s, "u6"), format: pct(1), sign: -1, inIndex: true, sources: ["u6"] },
    { id: "sahm", label: "Sahm rule indicator", measure: "pp", group: "Slack", series: sahm(unrate), format: (v) => `${v.toFixed(2)} pp`, sign: -1, sources: ["unrate"], note: "3-month average unemployment rate less its low of the prior 12 months; 0.5 has marked the start of every recession since 1970." },
    { id: "v_u", label: "Job openings per unemployed", measure: "ratio", group: "Churn", series: ratio(us(s, "jolts_openings"), us(s, "unemployed")), format: (v) => `${v.toFixed(2)}x`, sign: 1, inIndex: true, sources: ["jolts_openings", "unemployed"] },
    { id: "openings", label: "Job openings", measure: "level", group: "Churn", series: us(s, "jolts_openings"), format: (v) => `${(v / 1000).toFixed(2)}m`, sign: 1, sources: ["jolts_openings"] },
    { id: "quits", label: "Quits rate", measure: "JOLTS", group: "Churn", series: us(s, "jolts_quits"), format: pct(1), sign: 1, inIndex: true, sources: ["jolts_quits"] },
    { id: "hires", label: "Hires rate", measure: "JOLTS", group: "Churn", series: us(s, "jolts_hires"), format: pct(1), sign: 1, sources: ["jolts_hires"] },
    { id: "layoffs", label: "Layoffs and discharges rate", measure: "JOLTS", group: "Churn", series: us(s, "jolts_layoffs"), format: pct(1), sign: -1, inIndex: true, sources: ["jolts_layoffs"] },
    { id: "ahe", label: "Average hourly earnings", measure: "y/y", group: "Wages and hours", series: pctChange(chainSplice(us(s, "ahe"), us(s, "ahe_prod"))), format: pct(1), sign: 1, inIndex: true, sources: ["ahe", "ahe_prod"], note: "All private employees from 2007; earlier years follow production and nonsupervisory workers, the series BLS kept before 2006." },
    { id: "hours", label: "Average weekly hours", measure: "private", group: "Wages and hours", series: chainSplice(us(s, "hours"), us(s, "hours_prod")), format: num(1), sign: 1, inIndex: true, sources: ["hours", "hours_prod"], note: "All private employees from 2006; earlier months follow production and nonsupervisory workers, rescaled to meet the all-employee series." },
    { id: "global_une_z", label: "Global unemployment vs trend", measure: "median market z", group: "Global", series: medianZAcross(une, { minMarkets: 7 }), format: z, sign: -1, inIndex: true, standardized: true, sources: ["@unemployment"], note: "Each market's unemployment rate scored against its own prior 10 years; the median, sign flipped so low unemployment reads as tight." },
  ];
}

function housingDefs(s: Snapshots): Def[] {
  const real = quarterlyMarkets(s, "spp_r", false);
  const nominal = quarterlyMarkets(s, "spp_n", false);
  return [
    { id: "starts", label: "Housing starts", measure: "annual rate", group: "Construction", series: us(s, "starts"), format: num(0, "k"), sign: 1, inIndex: true, sources: ["starts"] },
    { id: "permits", label: "Building permits", measure: "annual rate", group: "Construction", series: us(s, "permits"), format: num(0, "k"), sign: 1, inIndex: true, sources: ["permits"] },
    { id: "permits_yoy", label: "Building permits", measure: "y/y", group: "Construction", series: pctChange(us(s, "permits")), format: spct(1), sign: 1, inIndex: true, sources: ["permits"], note: "Whether builders are adding to or cutting their pipeline. The levels above say where activity sits against the last 10 years; this and new home sales y/y say which way it is heading." },
    { id: "new_sales", label: "New home sales", measure: "annual rate", group: "Sales and inventory", series: us(s, "new_home_sales"), format: num(0, "k"), sign: 1, inIndex: true, sources: ["new_home_sales"] },
    { id: "new_sales_yoy", label: "New home sales", measure: "y/y", group: "Sales and inventory", series: pctChange(us(s, "new_home_sales")), format: spct(1), sign: 1, inIndex: true, sources: ["new_home_sales"] },
    { id: "for_sale", label: "New homes for sale", measure: "end of month", group: "Sales and inventory", series: us(s, "new_homes_for_sale"), format: num(0, "k"), sign: -1, sources: ["new_homes_for_sale"] },
    { id: "supply", label: "Months' supply, new homes", measure: "months", group: "Sales and inventory", series: us(s, "months_supply"), format: num(1), sign: -1, inIndex: true, sources: ["months_supply"] },
    { id: "hpi", label: "FHFA house prices", measure: "y/y", group: "Prices and rents", series: pctChange(us(s, "fhfa_hpi")), format: pct(1), sign: 1, inIndex: true, sources: ["fhfa_hpi"] },
    { id: "oer", label: "Owners' equivalent rent", measure: "CPI y/y", group: "Prices and rents", series: pctChange(us(s, "oer")), format: pct(1), sign: 1, sources: ["oer"] },
    { id: "rent", label: "Rent of primary residence", measure: "CPI y/y", group: "Prices and rents", series: pctChange(us(s, "rent")), format: pct(1), sign: 1, sources: ["rent"] },
    { id: "mort30", label: "30-year mortgage rate", measure: "monthly average", group: "Financing", series: us(s, "mortgage30"), format: pct(2), sign: -1, inIndex: true, sources: ["mortgage30"] },
    { id: "mort15", label: "15-year mortgage rate", measure: "monthly average", group: "Financing", series: us(s, "mortgage15"), format: pct(2), sign: -1, sources: ["mortgage15"] },
    { id: "payment", label: "Mortgage payment on a typical home", measure: "y/y", group: "Financing", series: pctChange(paymentIndex(s)), format: pct(1), sign: -1, sources: ["fhfa_hpi", "mortgage30"], note: "Principal and interest on a 30-year loan for a home whose price moves with the FHFA index; higher means less affordable." },
    { id: "global_hpi", label: "Global house prices", measure: "median market y/y", group: "Global", series: medianAcross(nominal, 8), format: pct(1), sign: 1, maxCarry: 6, minObs: 20, sources: ["@bis_spp"] },
    { id: "global_hpi_z", label: "Global real house prices vs trend", measure: "median market z", group: "Global", series: medianZAcross(real, { minObs: 20, minMarkets: 8 }), format: z, sign: 1, inIndex: true, standardized: true, maxCarry: 6, minObs: 20, sources: ["@bis_spp"], note: "Each market's inflation-adjusted house price growth (BIS) scored against its own prior 40 quarters; the median of 15. Quarterly." },
  ];
}

function liquidityDefs(s: Snapshots): Def[] {
  const cb = buildCentralBankView(s.global, Object.keys(s.global.series).filter((k) => k.startsWith("cb_usd.")).map((k) => k.slice(7)), "2001-01");
  const money = buildMoneyView(s.global, "2001-01");
  const net = buildNetLiquidity(s.global, "2002-01-01");
  const credit = quarterlyMarkets(s, "credit", true);
  const netMonthly = net ? netLiquidityMonthly(net) : new Map();
  return [
    { id: "cb_total", label: "Global central bank assets", measure: "US$", group: "Central banks", series: cb ? asMonthly(cb.total.map(([m, v]) => [m, v * 1000])) : new Map(), format: tn, sign: 1, sources: ["@bis_cb"] },
    { id: "cb_yoy", label: "Global central bank assets", measure: "US$ y/y", group: "Central banks", series: cb ? asMonthly(cb.yoy) : new Map(), format: spct(1), sign: 1, inIndex: true, sources: ["@bis_cb"], note: "BIS total assets of 34 central banks in US dollars, like-for-like reporters." },
    { id: "fed_assets", label: "Fed total assets", measure: "weekly, month-end", group: "Central banks", series: gl(s, "fed_assets", "last"), format: tn, sign: 1, sources: ["fed_assets"] },
    { id: "net_liq", label: "Fed net liquidity", measure: "monthly average", group: "Central banks", series: netMonthly, format: tn, sign: 1, sources: ["fed_assets", "fed_tga", "fed_rrp"] },
    { id: "net_liq_yoy", label: "Fed net liquidity", measure: "y/y", group: "Central banks", series: pctChange(netMonthly), format: spct(1), sign: 1, inIndex: true, sources: ["fed_assets", "fed_tga", "fed_rrp"], note: "Fed total assets less the Treasury General Account and reverse repos." },
    { id: "g4_usd", label: "G4 broad money", measure: "US$ y/y", group: "Broad money", series: money ? asMonthly(money.yoyUsd) : new Map(), format: spct(1), sign: 1, inIndex: true, sources: ["m2_us", "m2_ea", "m2_jp", "m4_uk"], note: "US, euro area and Japan M2 and UK M4 in US dollars at each month's exchange rate." },
    { id: "g4_const", label: "G4 broad money", measure: "constant FX y/y", group: "Broad money", series: money ? asMonthly(money.yoyConstant) : new Map(), format: spct(1), sign: 1, sources: ["m2_us", "m2_ea", "m2_jp", "m4_uk"] },
    { id: "m2_us", label: "US M2", measure: "y/y", group: "Broad money", series: pctChange(gl(s, "m2_us")), format: spct(1), sign: 1, sources: ["m2_us"] },
    { id: "m2_ea", label: "Euro area M2", measure: "y/y", group: "Broad money", series: pctChange(gl(s, "m2_ea")), format: spct(1), sign: 1, sources: ["m2_ea"] },
    { id: "m2_jp", label: "Japan M2", measure: "y/y", group: "Broad money", series: pctChange(gl(s, "m2_jp")), format: spct(1), sign: 1, sources: ["m2_jp"] },
    { id: "m4_uk", label: "UK M4", measure: "y/y", group: "Broad money", series: pctChange(gl(s, "m4_uk")), format: spct(1), sign: 1, sources: ["m4_uk"] },
    { id: "bank_credit", label: "US bank credit", measure: "y/y", group: "Credit", series: pctChange(gl(s, "us_bank_credit")), format: spct(1), sign: 1, inIndex: true, sources: ["us_bank_credit"] },
    { id: "bank_loans", label: "US bank loans and leases", measure: "y/y", group: "Credit", series: pctChange(gl(s, "us_bank_loans")), format: spct(1), sign: 1, sources: ["us_bank_loans"] },
    { id: "global_credit", label: "Global private credit", measure: "median market y/y", group: "Credit", series: medianAcross(credit, 8), format: spct(1), sign: 1, maxCarry: 6, minObs: 20, sources: ["@bis_credit"] },
    { id: "global_credit_z", label: "Global credit growth vs trend", measure: "median market z", group: "Credit", series: medianZAcross(credit, { minObs: 20, minMarkets: 8 }), format: z, sign: 1, inIndex: true, standardized: true, maxCarry: 6, minObs: 20, sources: ["@bis_credit"], note: "BIS credit to households and non-financial firms, each market's growth scored against its own prior 40 quarters; the median. Quarterly." },
    { id: "real_policy", label: "Global real policy rate", measure: "median market", group: "Policy rates", series: realPolicyMedian(s), format: (v) => `${v > 0 ? "+" : ""}${v.toFixed(2)} pp`, sign: -1, inIndex: true, sources: ["@policy", "@cpi"], note: "Policy rate less headline CPI y/y, median of 16 markets. A higher real rate is tighter money, so it pulls the index down." },
  ];
}

/** 3-month average against the 3 months before it, annualized: a smoother read on recent momentum than a single month. */
function momentum(levels: Monthly): Monthly {
  return annualized(rollingMean(levels, 3), 3);
}

const MOMENTUM = "3m vs prior 3m, annualized";

// Industry (output, capacity use and the factory surveys) shares one vote
// between its three rows, and the two global surveys share another, so that
// manufacturing, about a tenth of the economy, does not set the index: in 2019
// a factory slowdown held the equal-weight index below -0.5 for a year while
// GDP grew at trend.
const THIRD = 1 / 3;

function growthDefs(s: Snapshots): Def[] {
  const gdp = act(s, "gdp_real");
  const empire = act(s, "empire");
  const philly = act(s, "philly");
  const hours = chainSplice(us(s, "agg_hours"), us(s, "agg_hours_prod"));
  return [
    { id: "gdp", label: "Real GDP", measure: "y/y", group: "Output, income and spending", series: pctChange(gdp), estimates: nowcastGdpYoy(gdp, s.nowcast.quarters ?? []), format: spct(1), sign: 1, inIndex: true, quarterly: true, maxCarry: 6, minObs: 20, sources: ["gdp_real", "gdpnow"], note: "Until BEA publishes a quarter, the index counts it at GDPNow's latest estimate (BEA's advance estimate once that is out), from the month the estimate was made." },
    { id: "gdp_saar", label: "Real GDP", measure: "q/q annualized", group: "Output, income and spending", series: annualized(gdp, 3), format: spct(1), sign: 1, quarterly: true, minObs: 20, sources: ["gdp_real"] },
    { id: "income", label: "Real income less transfers", measure: MOMENTUM, group: "Output, income and spending", series: momentum(act(s, "income_ex_transfers_real")), format: spct(1), sign: 1, inIndex: true, sources: ["income_ex_transfers_real"], note: "Personal income excluding government transfers, after inflation: one of the series the NBER uses to date recessions." },
    { id: "pce", label: "Real consumer spending", measure: MOMENTUM, group: "Output, income and spending", series: momentum(act(s, "pce_real")), format: spct(1), sign: 1, inIndex: true, sources: ["pce_real"], note: "About two-thirds of GDP, and mostly services. The consumer index uses its year-over-year change." },
    { id: "hours", label: "Aggregate weekly hours", measure: `private, ${MOMENTUM}`, group: "Output, income and spending", series: momentum(hours), format: spct(1), sign: 1, inIndex: true, sources: ["agg_hours", "agg_hours_prod"], note: "Jobs times the average workweek across private employers, so it catches shorter weeks before layoffs. Before 2006 it follows the index for production and nonsupervisory workers." },
    { id: "cfnai", label: "Chicago Fed activity index", measure: "3-month average", group: "Output, income and spending", series: act(s, "cfnai_ma3"), format: snum(2), sign: 1, inIndex: true, sources: ["cfnai_ma3"], note: "A weighted average of 85 monthly indicators. Zero is growth at trend; below −0.7 has tended to mark recessions." },
    { id: "ip", label: "Industrial production", measure: MOMENTUM, group: "Industry", series: momentum(act(s, "ip_total")), format: spct(1), sign: 1, inIndex: true, weight: THIRD, sources: ["ip_total"] },
    { id: "ip_yoy", label: "Industrial production", measure: "y/y", group: "Industry", series: pctChange(act(s, "ip_total")), format: spct(1), sign: 1, sources: ["ip_total"] },
    { id: "ip_mfg", label: "Manufacturing output", measure: "y/y", group: "Industry", series: pctChange(act(s, "ip_mfg")), format: spct(1), sign: 1, sources: ["ip_mfg"] },
    { id: "ip_equipment", label: "Business equipment output", measure: "y/y", group: "Industry", series: pctChange(act(s, "ip_equipment")), format: spct(1), sign: 1, sources: ["ip_equipment"], note: "Production of machinery and equipment: a monthly read on business investment." },
    { id: "cap_util", label: "Capacity utilization", measure: "total industry", group: "Industry", series: act(s, "cap_util"), format: pct(1), sign: 1, inIndex: true, weight: THIRD, sources: ["cap_util"] },
    { id: "regional", label: "Regional Fed manufacturing surveys", measure: "Empire and Philadelphia", group: "Industry", series: meanAligned([empire, philly]), format: snum(1), sign: 1, inIndex: true, weight: THIRD, sources: ["empire", "philly"], note: "Average of the two general-conditions diffusion indexes: the share of manufacturers reporting better conditions less the share reporting worse." },
    { id: "empire", label: "Empire State manufacturing", measure: "general conditions", group: "Industry", series: empire, format: snum(1), sign: 1, sources: ["empire"] },
    { id: "philly", label: "Philadelphia Fed manufacturing", measure: "general activity", group: "Industry", series: philly, format: snum(1), sign: 1, sources: ["philly"] },
    { id: "ads", label: "ADS business conditions index", measure: "Philadelphia Fed, daily, monthly average", group: "Real-time trackers", series: act(s, "ads"), format: snum(2), sign: 1, inIndex: true, standardized: true, sources: ["ads"], note: "A daily estimate of real activity from jobless claims, payrolls, industrial production, income, sales and GDP. Zero is average growth and the units are standard deviations, so it enters the index as is. The current month averages the days so far." },
    { id: "gdpnow", label: "GDPNow", measure: "Atlanta Fed, q/q annualized", group: "Real-time trackers", series: nc(s, "gdpnow"), format: spct(1), sign: 1, inIndex: true, minObs: 36, sources: ["gdpnow"], note: "Month-end estimate for the quarter being tracked then, scored against its history since 2011. It is built from many of the same releases as the rest of the index, but weights them as GDP does and reads them weeks sooner." },
    { id: "nyfed_nowcast", label: "New York Fed Staff Nowcast", measure: "q/q annualized", group: "Real-time trackers", series: nc(s, "nyfed"), format: spct(1), sign: 1, sources: ["nyfed"], note: "Month-end estimate for the quarter being tracked then. Not in the index: its history starts in late 2022, too short to score." },
    { id: "us_cli", label: "US leading indicator", measure: "OECD, 100 = trend", group: "Global", series: act(s, "cli.US"), format: num(1), sign: 1, sources: ["cli.US"] },
    { id: "global_cli", label: "Global leading indicators vs trend", measure: "median market z", group: "Global", series: medianZAcross(oecdMarkets(s, "cli"), { minMarkets: 8 }), format: z, sign: 1, inIndex: true, weight: 0.5, standardized: true, sources: ["@oecd_cli"], note: "OECD composite leading indicators for 14 economies, each scored against its own prior 10 years; the median." },
    { id: "global_bci", label: "Global business confidence vs trend", measure: "median market z", group: "Global", series: medianZAcross(oecdMarkets(s, "bci"), { minMarkets: 8 }), format: z, sign: 1, inIndex: true, weight: 0.5, standardized: true, sources: ["@oecd_bci"], note: "OECD business confidence indicators for 14 economies, each scored against its own prior 10 years; the median." },
  ];
}

function consumerDefs(s: Snapshots): Def[] {
  const cpi = bridgeGaps(us(s, "cpi"));
  return [
    { id: "pce", label: "Real consumer spending", measure: "y/y", group: "Spending", series: pctChange(act(s, "pce_real")), format: spct(1), sign: 1, inIndex: true, sources: ["pce_real"] },
    { id: "retail_real", label: "Real retail sales", measure: "y/y, CPI-deflated", group: "Spending", series: pctChange(ratio(act(s, "retail_sales"), cpi, 100)), format: spct(1), sign: 1, inIndex: true, sources: ["retail_sales", "cpi"], note: "Retail and food services sales divided by the CPI (October 2025, which BLS never published, bridged from its neighbours)." },
    { id: "retail", label: "Retail sales", measure: "y/y", group: "Spending", series: pctChange(act(s, "retail_sales")), format: spct(1), sign: 1, sources: ["retail_sales"] },
    { id: "retail_core", label: "Retail sales ex autos and gas", measure: "y/y", group: "Spending", series: pctChange(act(s, "retail_core")), format: spct(1), sign: 1, sources: ["retail_core"] },
    { id: "dpi", label: "Real disposable income", measure: "y/y", group: "Income and saving", series: pctChange(act(s, "dpi_real")), format: spct(1), sign: 1, inIndex: true, sources: ["dpi_real"] },
    { id: "saving", label: "Personal saving rate", measure: "% of disposable income", group: "Income and saving", series: act(s, "saving_rate"), format: pct(1), sign: 1, sources: ["saving_rate"], note: "Context, not in the index: a low rate can mean confident households or stretched ones." },
    { id: "sentiment", label: "Consumer sentiment", measure: "Michigan index", group: "Sentiment", series: act(s, "umich_sentiment"), format: num(1), sign: 1, inIndex: true, sources: ["umich_sentiment"] },
    { id: "current", label: "Current conditions", measure: "Michigan index", group: "Sentiment", series: act(s, "umich_current"), format: num(1), sign: 1, sources: ["umich_current"] },
    { id: "expectations", label: "Consumer expectations", measure: "Michigan index", group: "Sentiment", series: act(s, "umich_expectations"), format: num(1), sign: 1, sources: ["umich_expectations"] },
    { id: "global_cci", label: "Global consumer confidence vs trend", measure: "median market z", group: "Sentiment", series: medianZAcross(oecdMarkets(s, "cci"), { minMarkets: 8 }), format: z, sign: 1, inIndex: true, standardized: true, sources: ["@oecd_cci"], note: "OECD consumer confidence indicators for 14 economies, each scored against its own prior 10 years; the median." },
    { id: "credit", label: "Consumer credit", measure: "y/y", group: "Credit", series: pctChange(act(s, "consumer_credit")), format: spct(1), sign: 1, inIndex: true, sources: ["consumer_credit"] },
    { id: "revolving", label: "Revolving credit", measure: "y/y", group: "Credit", series: pctChange(act(s, "revolving_credit")), format: spct(1), sign: 1, sources: ["revolving_credit"], note: "Mostly credit card balances." },
    { id: "card_delinq", label: "Credit card delinquency rate", measure: "% of balances", group: "Credit", series: act(s, "delinq_cards"), format: pct(2), sign: -1, inIndex: true, quarterly: true, maxCarry: 6, minObs: 20, sources: ["delinq_cards"], note: "Share of card balances 30 days or more past due at commercial banks. Higher pulls the index down." },
    { id: "consumer_delinq", label: "Consumer loan delinquency rate", measure: "% of balances", group: "Credit", series: act(s, "delinq_consumer"), format: pct(2), sign: -1, quarterly: true, minObs: 20, sources: ["delinq_consumer"] },
  ];
}

function financialDefs(s: Snapshots): Def[] {
  const spx = mk(s, "spx");
  const t10 = mk(s, "t10y");
  return [
    { id: "nfci", label: "Chicago Fed financial conditions", measure: "NFCI, 0 = average", group: "Composite", series: mk(s, "nfci"), format: snum(2), sign: -1, inIndex: true, sources: ["nfci"], note: "105 measures of risk, credit and leverage. Positive is tighter than the average since 1971, so it pulls the index down." },
    { id: "anfci", label: "Adjusted NFCI", measure: "net of the economy", group: "Composite", series: mk(s, "anfci"), format: snum(2), sign: -1, sources: ["anfci"], note: "The NFCI less the part explained by growth and inflation: whether markets are tighter or looser than the economy alone would suggest." },
    { id: "nfci_risk", label: "NFCI risk subindex", measure: "volatility and funding", group: "Composite", series: mk(s, "nfci_risk"), format: snum(2), sign: -1, sources: ["nfci_risk"] },
    { id: "nfci_credit", label: "NFCI credit subindex", measure: "spreads and lending", group: "Composite", series: mk(s, "nfci_credit"), format: snum(2), sign: -1, sources: ["nfci_credit"] },
    { id: "nfci_leverage", label: "NFCI leverage subindex", measure: "debt and equity", group: "Composite", series: mk(s, "nfci_leverage"), format: snum(2), sign: -1, sources: ["nfci_leverage"] },
    { id: "spx", label: "S&P 500", measure: "12-month change", group: "Stocks and volatility", series: pctChange(spx), format: spct(1), sign: 1, inIndex: true, sources: ["spx"] },
    { id: "drawdown", label: "S&P 500 below its high", measure: "vs 12-month high", group: "Stocks and volatility", series: drawdown(spx, 12), format: spct(1), sign: 1, sources: ["spx"] },
    { id: "vix", label: "VIX", measure: "monthly average", group: "Stocks and volatility", series: mk(s, "vix"), format: num(1), sign: -1, inIndex: true, sources: ["vix"], note: "Expected S&P 500 volatility over the next 30 days, from option prices." },
    { id: "real10", label: "10-year real yield", measure: "TIPS", group: "Rates and the dollar", series: mk(s, "tips10y"), format: pct(2), sign: -1, inIndex: true, sources: ["tips10y"] },
    { id: "t10_chg", label: "10-year Treasury yield", measure: "12-month change", group: "Rates and the dollar", series: diff(t10, 12), format: pp(2), sign: -1, inIndex: true, sources: ["t10y"] },
    { id: "t10", label: "10-year Treasury yield", measure: "monthly average", group: "Rates and the dollar", series: t10, format: pct(2), sign: -1, sources: ["t10y"] },
    { id: "t2", label: "2-year Treasury yield", measure: "monthly average", group: "Rates and the dollar", series: mk(s, "t2y"), format: pct(2), sign: -1, sources: ["t2y"] },
    { id: "fed_funds", label: "Effective fed funds rate", measure: "monthly average", group: "Rates and the dollar", series: mk(s, "fed_funds"), format: pct(2), sign: -1, sources: ["fed_funds"] },
    { id: "curve", label: "Yield curve", measure: "10-year less 3-month", group: "Rates and the dollar", series: spread(t10, mk(s, "t3m")), format: pp(2), sign: 1, sources: ["t10y", "t3m"], note: "Below zero, the curve is inverted; inversions have come before most US recessions since the 1960s." },
    { id: "dollar", label: "Broad dollar", measure: "y/y", group: "Rates and the dollar", series: pctChange(mk(s, "dollar_broad")), format: spct(1), sign: -1, inIndex: true, sources: ["dollar_broad"], note: "A stronger dollar tightens conditions for borrowers abroad and for US exporters, so it pulls the index down." },
  ];
}

function fiscalDefs(s: Snapshots): Def[] {
  const gdpN = act(s, "gdp_nominal");
  const deficit = ratio(new Map([...act(s, "fed_net_saving")].map(([d, v]) => [d, -v])), gdpN, 100);
  const interest = act(s, "fed_interest");
  const mtsDeficit = sum12(act(s, "mts_deficit"));
  const mtsGdp = quarterlyFor(gdpN, mtsDeficit.keys(), 6);
  return [
    { id: "deficit", label: "Federal deficit", measure: "% of GDP", group: "Deficit", series: deficit, format: pct(1), sign: 1, inIndex: true, quarterly: true, maxCarry: 6, minObs: 20, sources: ["fed_net_saving", "gdp_nominal"], note: "Current spending less current receipts in the national accounts, at an annual rate. Capital transfers are left out, so one-offs such as the 2017 repatriation tax do not swamp a quarter." },
    { id: "impulse", label: "Fiscal impulse", measure: "4-quarter change in deficit", group: "Deficit", series: diff(deficit, 12), format: pp(1), sign: 1, inIndex: true, quarterly: true, maxCarry: 6, minObs: 20, sources: ["fed_net_saving", "gdp_nominal"], note: "Change in the deficit as a share of GDP over a year. A widening deficit adds to demand; a narrowing one takes it away." },
    { id: "mts_deficit", label: "Federal deficit, last 12 months", measure: "% of GDP, Treasury", group: "Deficit", series: ratio(mtsDeficit, mtsGdp, 100), format: pct(1), sign: 1, sources: ["mts_deficit", "gdp_nominal"], note: "Cash deficit from the Monthly Treasury Statement. It arrives a month after the month ends, a quarter ahead of the national accounts, but is not seasonally adjusted, so only 12-month sums are used." },
    { id: "mts_deficit_usd", label: "Federal deficit, last 12 months", measure: "US$, Treasury", group: "Deficit", series: mtsDeficit, format: tn, sign: 1, sources: ["mts_deficit"] },
    { id: "spending", label: "Federal spending", measure: "current, y/y", group: "Spending and revenue", series: pctChange(act(s, "fed_expenditures")), format: spct(1), sign: 1, inIndex: true, quarterly: true, maxCarry: 6, minObs: 20, sources: ["fed_expenditures"] },
    { id: "receipts", label: "Federal receipts", measure: "current, y/y", group: "Spending and revenue", series: pctChange(act(s, "fed_receipts")), format: spct(1), sign: -1, inIndex: true, quarterly: true, maxCarry: 6, minObs: 20, sources: ["fed_receipts"], note: "Faster revenue growth drains private income, so it pulls the index down." },
    { id: "outlays_12m", label: "Federal outlays, last 12 months", measure: "y/y, Treasury", group: "Spending and revenue", series: pctChange(sum12(act(s, "mts_outlays"))), format: spct(1), sign: 1, sources: ["mts_outlays"] },
    { id: "receipts_12m", label: "Federal receipts, last 12 months", measure: "y/y, Treasury", group: "Spending and revenue", series: pctChange(sum12(act(s, "mts_receipts"))), format: spct(1), sign: -1, sources: ["mts_receipts"] },
    { id: "interest", label: "Federal interest payments", measure: "% of GDP", group: "Debt service", series: ratio(interest, gdpN, 100), format: pct(1), sign: 1, quarterly: true, minObs: 20, sources: ["fed_interest", "gdp_nominal"] },
    { id: "interest_share", label: "Interest payments", measure: "% of federal receipts", group: "Debt service", series: ratio(interest, act(s, "fed_receipts"), 100), format: pct(1), sign: 1, quarterly: true, minObs: 20, sources: ["fed_interest", "fed_receipts"] },
  ];
}

const DEFS: Record<PillarKey, (s: Snapshots) => Def[]> = {
  growth: growthDefs,
  labor: laborDefs,
  consumer: consumerDefs,
  housing: housingDefs,
  inflation: inflationDefs,
  liquidity: liquidityDefs,
  financial: financialDefs,
  fiscal: fiscalDefs,
};

// --- views ------------------------------------------------------------------------

const SPARK_MONTHS = 60;

export function boardRow(def: Def, window = INDEX_WINDOW): BoardRow | null {
  const entries = [...def.series.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const last = entries[entries.length - 1];
  if (!last) return null;
  const [date, value] = last;
  let raw: number | null = null;
  if (def.standardized) raw = value;
  else {
    const history = trailing(def.series, date, window);
    raw = history.length >= (def.minObs ?? 60) ? robustZ(value, history) : null;
  }
  const z = raw == null || !Number.isFinite(raw) ? null : Math.round(Math.max(-3, Math.min(3, raw)) * 100) / 100;
  const score = z == null ? null : z * def.sign || 0;
  const at = (months: number) => {
    const v = def.series.get(addMonths(date, -months));
    return v == null ? null : def.format(v);
  };
  const from = addMonths(date, -SPARK_MONTHS);
  return {
    id: def.id,
    label: def.label,
    measure: def.measure,
    latest: def.format(value),
    date: periodLabel(def.quarterly ? quarterOfMonth(date) : date),
    ago3: at(3),
    ago12: at(12),
    z,
    score,
    sign: def.sign,
    inIndex: Boolean(def.inIndex),
    spark: entries.filter(([m]) => m > from).map(([m, v]) => [m, Number(v.toFixed(4))]),
    note: def.note,
  };
}

/** Board rows grouped as the defs list them. */
export function boardGroups(defs: Def[], window = INDEX_WINDOW): BoardGroup[] {
  const groups: BoardGroup[] = [];
  for (const def of defs) {
    const row = boardRow(def, window);
    if (!row) continue;
    let group = groups.find((g) => g.label === def.group);
    if (!group) groups.push((group = { label: def.group, rows: [] }));
    group.rows.push(row);
  }
  return groups;
}

export function currentMonth(now = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Months of history each index scores its components against. Growth and
 * consumer read growth rates, whose trend shifts slowly, so 20 years gives a
 * steadier baseline: against the scorecard's outside measures (real GDP,
 * GDPplus, real consumer spending) it fits better than 10 years does. Housing
 * reads levels with long cycles, and fits residential investment better
 * against the last 10 years. The rest keep 10 years.
 */
const INDEX_WINDOWS: Partial<Record<PillarKey, number>> = { growth: 240, consumer: 240 };

export function indexWindow(key: PillarKey): number {
  return INDEX_WINDOWS[key] ?? INDEX_WINDOW;
}

/** A def's series with its estimates appended after the last published month, and where they start. */
function withEstimates(d: Def): { series: Monthly; estimatedAfter?: string } {
  if (!d.estimates?.size) return { series: d.series };
  const last = [...d.series.keys()].sort().pop();
  if (!last) return { series: d.series };
  const later = [...d.estimates].filter(([m]) => m > last);
  if (!later.length) return { series: d.series };
  return { series: new Map([...d.series, ...later].sort((a, b) => a[0].localeCompare(b[0]))), estimatedAfter: last };
}

export function compositeOf(defs: Def[], cap: string, start = "2010-01", window = INDEX_WINDOW, minCoverage?: number): IndexView {
  const components: IndexComponentInput[] = defs
    .filter((d) => d.inIndex)
    .map((d) => ({
      id: d.id,
      label: d.label,
      measure: d.measure,
      ...withEstimates(d),
      sign: d.sign,
      standardized: d.standardized,
      maxCarry: d.maxCarry,
      minObs: d.minObs,
      weight: d.weight,
      format: d.format,
    }));
  const index = buildCompositeIndex(components, { start, cap, window, minCoverage });
  const band = index.latest ? describeIndex(index.latest.value) : { word: "No reading", tone: "neutral" as const };
  return { ...index, word: band.word, tone: band.tone };
}

/** Sources of rows built from more than one stored series or from the inflation snapshot. */
function groupSource(s: Snapshots, key: string): SourceLine | null {
  const inf = s.inflation;
  switch (key) {
    case "@cpi":
      return { name: "Headline CPI, 16 markets", source: "National statistics offices and central banks", sourceUrl: "/analytics/macro/inflation", detail: "Year-over-year consumer price inflation; each market's source is listed on the inflation page." };
    case "@pce":
      return inf.cpiContributions?.indexes.corePce?.length
        ? {
            name: "PCE and core PCE price indexes",
            source: "BEA",
            sourceUrl: "https://apps.bea.gov/iTable/?reqid=19&step=2&isuri=1&categories=underlying",
            detail: "NIPA table 2.8.4 (underlying detail), price indexes for personal consumption expenditures (DPCERG) and PCE excluding food and energy (DPCCRG), monthly.",
          }
        : null;
    case "@breakevens":
      return { name: "5y5y forward breakeven", source: inf.breakevens.source, sourceUrl: inf.breakevens.sourceUrl, detail: inf.breakevens.sourceDetail };
    case "@unemployment":
      return inf.unemployment ? { name: "Unemployment rates, 13 markets", source: inf.unemployment.source, sourceUrl: inf.unemployment.sourceUrl, detail: inf.unemployment.sourceDetail } : null;
    case "@policy":
      return inf.policyRates ? { name: "Policy rates, 16 markets", source: inf.policyRates.source, sourceUrl: inf.policyRates.sourceUrl, detail: inf.policyRates.sourceDetail } : null;
    case "@bis_spp":
      return { name: "Residential property prices, 15 markets", source: "BIS", sourceUrl: "https://data.bis.org/topics/RPP", detail: "Selected residential property prices, nominal and deflated by CPI, year over year (WS_SPP). Taiwan is not covered." };
    case "@bis_credit":
      return { name: "Private credit, 15 markets", source: "BIS", sourceUrl: "https://data.bis.org/topics/TOTAL_CREDIT", detail: "Credit to the private non-financial sector from all sectors, in local currency and as a percent of GDP, quarterly (WS_TC)." };
    case "@oecd_cli":
    case "@oecd_bci":
    case "@oecd_cci": {
      const prefix = key.slice(6);
      const n = OECD_CODES.filter((c) => s.activity.series[`${prefix}.${c}`]).length;
      const what = prefix === "cli" ? "Composite leading indicators" : prefix === "bci" ? "Business confidence indicators" : "Consumer confidence indicators";
      return {
        name: `${what}, ${n} economies`,
        source: "OECD",
        sourceUrl: "https://data-explorer.oecd.org/",
        detail: `${what}, amplitude adjusted (long-term average = 100), monthly (DF_CLI). The euro area's leading indicator is the OECD's aggregate of France, Germany, Italy and Spain.`,
      };
    }
    case "@bis_cb": {
      const n = Object.keys(s.global.series).filter((k) => k.startsWith("cb_usd.")).length;
      return { name: `Central bank total assets, ${n} central banks`, source: "BIS", sourceUrl: "https://data.bis.org/topics/CBTA", detail: "Total assets at the end of each month, converted to US dollars by the BIS (WS_CBTA)." };
    }
    default:
      return null;
  }
}

export function sourcesOf(s: Snapshots, defs: Def[]): SourceLine[] {
  return sourcesFor(s, defs.flatMap((d) => d.sources));
}

/** Source lines for stored series ids and "@" groups, each once. */
export function sourcesFor(s: Snapshots, ids: string[]): SourceLine[] {
  return [...new Set(ids)]
    .map((id) => {
      if (id.startsWith("@")) return groupSource(s, id);
      const x = s.us.series[id] ?? s.global.series[id] ?? s.activity.series[id] ?? s.markets.series[id] ?? s.signals.series[id] ?? s.nowcast.series[id] ?? s.assets?.series[id];
      return x ? { name: x.name, source: x.source, sourceUrl: x.sourceUrl, detail: x.detail } : null;
    })
    .filter((x): x is SourceLine => x != null);
}

export function buildPillar(key: PillarKey, s: Snapshots, now = new Date()): PillarView {
  const meta = PILLARS.find((p) => p.key === key)!;
  const defs = DEFS[key](s);
  return {
    key,
    title: meta.title,
    color: meta.color,
    positive: meta.positive,
    negative: meta.negative,
    index: compositeOf(defs, currentMonth(now), "2010-01", indexWindow(key)),
    window: indexWindow(key),
    board: boardGroups(defs, indexWindow(key)),
    sources: sourcesOf(s, defs),
  };
}

export function buildAllPillars(s: Snapshots, now = new Date()): PillarView[] {
  return PILLARS.map((p) => buildPillar(p.key, s, now));
}

/** A pillar's indicator definitions, for checks and the index scorecard. */
export function pillarDefs(key: PillarKey, s: Snapshots): Def[] {
  return DEFS[key](s);
}

/**
 * A pillar's index from an earlier start than the pages show, for the Signals
 * page's histories and the scorecard. `minCoverage` lowers the share of components a
 * month needs (default half), to reach back before every series starts.
 */
export function pillarIndexSince(key: PillarKey, s: Snapshots, start: string, now = new Date(), { minCoverage }: { minCoverage?: number } = {}): IndexView {
  return compositeOf(DEFS[key](s), currentMonth(now), start, indexWindow(key), minCoverage);
}

/** Short month label for chart axes and tooltips. */
export { monthLabel };
