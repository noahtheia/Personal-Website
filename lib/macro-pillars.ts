// The four macro pillars (inflation, labor, housing, liquidity): which
// indicators each tracks, how each is transformed, which feed the pillar's
// composite index and in which direction, and the view models the pages draw.
// Reads the three committed snapshots passed in; no I/O of its own.

import { buildCompositeIndex, describeIndex, medianZAcross, type CompositeIndex, type IndexComponentInput } from "./macro-index.ts";
import {
  addMonths,
  annualized,
  diff,
  median,
  monthLabel,
  pctChange,
  periodLabel,
  ratio,
  robustZ,
  rollingMean,
  toMonthly,
  trailing,
  type Monthly,
  type SeriesSnapshot,
} from "./macro-series.ts";
import { buildCentralBankView, buildMoneyView, buildNetLiquidity, asMonthly, netLiquidityMonthly } from "./liquidity.ts";
import type { InflationSnapshot } from "./inflation-stats.ts";

export type PillarKey = "inflation" | "labor" | "housing" | "liquidity";

export const PILLARS: { key: PillarKey; title: string; href: string; color: string; positive: string; negative: string; blurb: string }[] = [
  { key: "inflation", title: "Inflation", href: "/analytics/macro/inflation", color: "#c2502a", positive: "hotter prices", negative: "cooler prices", blurb: "Consumer, producer and import prices, expectations, and how many markets run above their own trend." },
  { key: "labor", title: "Labor", href: "/analytics/macro/labor", color: "#2563b8", positive: "a tighter labor market", negative: "a looser labor market", blurb: "Hiring, slack, churn, wages and hours in the US, and unemployment across 16 markets." },
  { key: "housing", title: "Housing", href: "/analytics/macro/housing", color: "#b88a12", positive: "more housing activity", negative: "less housing activity", blurb: "US construction, sales, inventory, prices and mortgage rates, and house prices across 15 markets." },
  { key: "liquidity", title: "Liquidity", href: "/analytics/macro/liquidity", color: "#7048c8", positive: "easier liquidity", negative: "tighter liquidity", blurb: "Central bank balance sheets, broad money, bank and private credit, and real policy rates." },
];

/** Categorical slots for multi-line charts, in fixed order (validated for adjacent pairs). */
export const SERIES_SLOTS = ["#c2502a", "#2563b8", "#b88a12", "#7048c8"] as const;

export type Snapshots = { us: SeriesSnapshot; global: SeriesSnapshot; inflation: InflationSnapshot };

type Def = {
  id: string;
  label: string;
  measure: string;
  group: string;
  series: Monthly;
  format: (v: number) => string;
  /** +1 when a higher reading is "above trend" for the pillar, −1 when lower is. */
  sign: 1 | -1;
  inIndex?: boolean;
  standardized?: boolean;
  maxCarry?: number;
  minObs?: number;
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
  /** Robust z of the latest reading against its own prior 10 years, clipped at ±3. */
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

// --- series access ---------------------------------------------------------------

function us(s: Snapshots, id: string, how: "mean" | "last" = "mean"): Monthly {
  const series = s.us.series[id];
  return series ? toMonthly(series, how) : new Map();
}

function gl(s: Snapshots, id: string, how: "mean" | "last" = "mean"): Monthly {
  const series = s.global.series[id];
  return series ? toMonthly(series, how) : new Map();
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

function sahm(unrate: Monthly): Monthly {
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
    { id: "cpi_yoy", label: "CPI, all items", measure: "y/y", group: "US consumer prices", series: pctChange(cpi), format: pct(1), sign: 1, inIndex: true, sources: ["cpi"] },
    { id: "core_yoy", label: "Core CPI", measure: "y/y", group: "US consumer prices", series: pctChange(core), format: pct(1), sign: 1, sources: ["core_cpi"] },
    { id: "core_3m", label: "Core CPI", measure: "3m annualized", group: "US consumer prices", series: annualized(core, 3), format: pct(1), sign: 1, inIndex: true, sources: ["core_cpi"] },
    { id: "supercore", label: "Services less shelter", measure: "y/y", group: "US consumer prices", series: pctChange(us(s, "supercore")), format: pct(1), sign: 1, inIndex: true, sources: ["supercore"] },
    { id: "core_goods", label: "Core goods", measure: "y/y", group: "US consumer prices", series: pctChange(us(s, "core_goods")), format: pct(1), sign: 1, sources: ["core_goods"] },
    { id: "shelter_yoy", label: "Shelter", measure: "y/y", group: "US consumer prices", series: pctChange(us(s, "shelter")), format: pct(1), sign: 1, sources: ["shelter"] },
    { id: "pce_yoy", label: "PCE price index", measure: "y/y", group: "US consumer prices", series: pctChange(headPce), format: pct(1), sign: 1, sources: ["@pce"] },
    { id: "core_pce", label: "Core PCE", measure: "y/y", group: "US consumer prices", series: pctChange(corePce), format: pct(1), sign: 1, inIndex: true, sources: ["@pce"], note: "The Fed's target measure." },
    { id: "ppi", label: "PPI, final demand", measure: "y/y", group: "US producer and import prices", series: pctChange(us(s, "ppi_fd")), format: pct(1), sign: 1, inIndex: true, sources: ["ppi_fd"] },
    { id: "ppi_core", label: "PPI ex food, energy, trade", measure: "y/y", group: "US producer and import prices", series: pctChange(us(s, "ppi_core")), format: pct(1), sign: 1, sources: ["ppi_core"] },
    { id: "imports", label: "Import prices", measure: "y/y", group: "US producer and import prices", series: pctChange(us(s, "import_prices")), format: pct(1), sign: 1, inIndex: true, sources: ["import_prices"] },
    { id: "imports_xf", label: "Import prices ex fuel", measure: "y/y", group: "US producer and import prices", series: pctChange(us(s, "import_ex_fuel")), format: pct(1), sign: 1, sources: ["import_ex_fuel"] },
    { id: "umich_1y", label: "Expected inflation, 1 year", measure: "consumers' median", group: "Expectations", series: us(s, "umich_1y"), format: pct(1), sign: 1, inIndex: true, sources: ["umich_1y"] },
    { id: "umich_5y", label: "Expected inflation, 5–10 years", measure: "consumers' median", group: "Expectations", series: us(s, "umich_5y"), format: pct(1), sign: 1, inIndex: true, sources: ["umich_5y"] },
    { id: "fwd5y5y", label: "5y5y forward breakeven", measure: "monthly average", group: "Expectations", series: fwd, format: pct(2), sign: 1, sources: ["@breakevens"], note: "Daily history in the snapshot covers three years, too short for a 10-year score." },
    { id: "global_cpi", label: "Global CPI", measure: "median market y/y", group: "Global", series: medianAcross(markets, 10), format: pct(1), sign: 1, sources: ["@cpi"] },
    { id: "global_cpi_z", label: "Global CPI vs trend", measure: "median market z", group: "Global", series: medianZAcross(markets, { minMarkets: 10 }), format: z, sign: 1, inIndex: true, standardized: true, sources: ["@cpi"], note: "Each market's CPI y/y scored against its own prior 10 years; the median of the 16." },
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
    { id: "ahe", label: "Average hourly earnings", measure: "y/y", group: "Wages and hours", series: pctChange(us(s, "ahe")), format: pct(1), sign: 1, inIndex: true, sources: ["ahe"] },
    { id: "hours", label: "Average weekly hours", measure: "private", group: "Wages and hours", series: us(s, "hours"), format: num(1), sign: 1, inIndex: true, sources: ["hours"] },
    { id: "global_une_z", label: "Global unemployment vs trend", measure: "median market z", group: "Global", series: medianZAcross(une, { minMarkets: 7 }), format: z, sign: -1, inIndex: true, standardized: true, sources: ["@unemployment"], note: "Each market's unemployment rate scored against its own prior 10 years; the median, sign flipped so low unemployment reads as tight." },
  ];
}

function housingDefs(s: Snapshots): Def[] {
  const real = quarterlyMarkets(s, "spp_r", false);
  const nominal = quarterlyMarkets(s, "spp_n", false);
  return [
    { id: "starts", label: "Housing starts", measure: "annual rate", group: "Construction", series: us(s, "starts"), format: num(0, "k"), sign: 1, inIndex: true, sources: ["starts"] },
    { id: "permits", label: "Building permits", measure: "annual rate", group: "Construction", series: us(s, "permits"), format: num(0, "k"), sign: 1, inIndex: true, sources: ["permits"] },
    { id: "new_sales", label: "New home sales", measure: "annual rate", group: "Sales and inventory", series: us(s, "new_home_sales"), format: num(0, "k"), sign: 1, inIndex: true, sources: ["new_home_sales"] },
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

const DEFS: Record<PillarKey, (s: Snapshots) => Def[]> = {
  inflation: inflationDefs,
  labor: laborDefs,
  housing: housingDefs,
  liquidity: liquidityDefs,
};

// --- views ------------------------------------------------------------------------

const SPARK_MONTHS = 60;

function boardRow(def: Def): BoardRow | null {
  const entries = [...def.series.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const last = entries[entries.length - 1];
  if (!last) return null;
  const [date, value] = last;
  let raw: number | null = null;
  if (def.standardized) raw = value;
  else {
    const history = trailing(def.series, date, 120);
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
    date: periodLabel(date),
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

function indexOf(defs: Def[], cap: string): IndexView {
  const components: IndexComponentInput[] = defs
    .filter((d) => d.inIndex)
    .map((d) => ({
      id: d.id,
      label: d.label,
      measure: d.measure,
      series: d.series,
      sign: d.sign,
      standardized: d.standardized,
      maxCarry: d.maxCarry,
      minObs: d.minObs,
      format: d.format,
    }));
  const index = buildCompositeIndex(components, { start: "2010-01", cap });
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
      return inf.cpiContributions ? { name: "PCE and core PCE price indexes", source: inf.cpiContributions.source, sourceUrl: inf.cpiContributions.sourceUrl, detail: inf.cpiContributions.sourceDetail } : null;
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
    case "@bis_cb": {
      const n = Object.keys(s.global.series).filter((k) => k.startsWith("cb_usd.")).length;
      return { name: `Central bank total assets, ${n} central banks`, source: "BIS", sourceUrl: "https://data.bis.org/topics/CBTA", detail: "Total assets at the end of each month, converted to US dollars by the BIS (WS_CBTA)." };
    }
    default:
      return null;
  }
}

function sourcesOf(s: Snapshots, defs: Def[]): SourceLine[] {
  const ids = [...new Set(defs.flatMap((d) => d.sources))];
  return ids
    .map((id) => {
      if (id.startsWith("@")) return groupSource(s, id);
      const x = s.us.series[id] ?? s.global.series[id];
      return x ? { name: x.name, source: x.source, sourceUrl: x.sourceUrl, detail: x.detail } : null;
    })
    .filter((x): x is SourceLine => x != null);
}

export function buildPillar(key: PillarKey, s: Snapshots, now = new Date()): PillarView {
  const meta = PILLARS.find((p) => p.key === key)!;
  const defs = DEFS[key](s);
  const cap = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const groups: BoardGroup[] = [];
  for (const def of defs) {
    const row = boardRow(def);
    if (!row) continue;
    let group = groups.find((g) => g.label === def.group);
    if (!group) groups.push((group = { label: def.group, rows: [] }));
    group.rows.push(row);
  }
  return {
    key,
    title: meta.title,
    color: meta.color,
    positive: meta.positive,
    negative: meta.negative,
    index: indexOf(defs, cap),
    board: groups,
    sources: sourcesOf(s, defs),
  };
}

export function buildAllPillars(s: Snapshots, now = new Date()): PillarView[] {
  return PILLARS.map((p) => buildPillar(p.key, s, now));
}

/** Short month label for chart axes and tooltips. */
export { monthLabel };
