// The macro tracker's signal pages: recession risk (six warning lights with
// thresholds set from past recessions), policy stance (the fed funds rate
// against neutral and a Taylor rule), commodity pressure (an index of commodity
// prices and supply-chain strain, built like the pillar indexes) and valuation
// (where stocks, bonds, housing and commodities sit in their own history).
// Reads the committed snapshots passed in; no I/O of its own.

import {
  boardGroups,
  compositeOf,
  currentMonth,
  fmt,
  monthlyOf,
  sahm,
  sourcesOf,
  type BoardGroup,
  type Def,
  type IndexView,
  type Snapshots,
  type SourceLine,
} from "./macro-pillars.ts";
import {
  addMonths,
  bridgeGaps,
  diff,
  lastEntry,
  median,
  pctChange,
  periodLabel,
  quarterOfMonth,
  quarterlyFor,
  ratio,
  type Monthly,
} from "./macro-series.ts";

// --- shared ----------------------------------------------------------------------

export type Status = "clear" | "watch" | "warning";

export type Threshold = { watch: number; warning: number; direction: "above" | "below" };

export function statusOf(value: number, t: Threshold): Status {
  const hit = (x: number) => (t.direction === "above" ? value >= x : value <= x);
  return hit(t.warning) ? "warning" : hit(t.watch) ? "watch" : "clear";
}

function sorted(map: Monthly): [string, number][] {
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function since(map: Monthly, from: string, digits = 3): [string, number][] {
  return sorted(map)
    .filter(([d]) => d >= from)
    .map(([d, v]) => [d, Number(v.toFixed(digits))]);
}

/** a − b on the months both have. */
function minus(a: Monthly, b: Monthly): Monthly {
  const out: Monthly = new Map();
  for (const [d, v] of a) {
    const w = b.get(d);
    if (w != null) out.set(d, v - w);
  }
  return out;
}

/** A quarterly series spread over every month of `months`, carried up to two quarters. */
function onMonths(quarterly: Monthly, months: Iterable<string>): Monthly {
  return quarterlyFor(quarterly, months, 6);
}

/** Months the NBER dates as recession, as [first, last] runs. */
export function recessionRuns(nber: Monthly, from = "0000-00"): { from: string; to: string }[] {
  const runs: { from: string; to: string }[] = [];
  let open: string | null = null;
  let prev = "";
  for (const [d, v] of sorted(nber)) {
    if (v >= 0.5 && open == null) open = d;
    if (v < 0.5 && open != null) {
      runs.push({ from: open, to: prev });
      open = null;
    }
    prev = d;
  }
  if (open != null) runs.push({ from: open, to: prev });
  return runs.filter((r) => r.to >= from);
}

export function recessionBands(s: Snapshots, from: string): { from: string; to: string }[] {
  return recessionRuns(monthlyOf(s, "nber_recession"), from).map((r) => ({ from: r.from < from ? from : r.from, to: r.to }));
}

// --- recession risk -----------------------------------------------------------------

export type Signal = {
  id: string;
  label: string;
  measure: string;
  value: number;
  display: string;
  /** What the reading refers to, e.g. "Oct 2026". */
  date: string;
  status: Status;
  threshold: Threshold;
  /** The thresholds in words. */
  rule: string;
  /** How the signal behaved before past recessions. */
  record: string;
  spark: [string, number][];
  sources: string[];
};

export type RecessionView = {
  signals: Signal[];
  warnings: number;
  watches: number;
  sources: SourceLine[];
};

/** The four monthly series the NBER leans on that the tracker holds. */
export const COINCIDENT = [
  { id: "payems", label: "Payroll employment" },
  { id: "income_ex_transfers_real", label: "Real income less transfers" },
  { id: "pce_real", label: "Real consumer spending" },
  { id: "ip_total", label: "Industrial production" },
] as const;

/** How many of the series are lower than six months earlier, in months where at least three have a reading. */
export function fallingCount(series: Monthly[], months = 6, minSeries = 3): Monthly {
  const all = new Set<string>();
  for (const m of series) for (const d of m.keys()) all.add(d);
  const out: Monthly = new Map();
  for (const d of [...all].sort()) {
    let n = 0;
    let falling = 0;
    for (const m of series) {
      const now = m.get(d);
      const then = m.get(addMonths(d, -months));
      if (now == null || then == null) continue;
      n += 1;
      if (now < then) falling += 1;
    }
    if (n >= minSeries) out.set(d, falling);
  }
  return out;
}

function signalFrom(
  base: Omit<Signal, "value" | "display" | "date" | "status" | "spark" | "threshold">,
  series: Monthly,
  threshold: Threshold,
  format: (v: number) => string,
  dateLabel: (d: string) => string = periodLabel,
): Signal | null {
  const last = lastEntry(series);
  if (!last) return null;
  const [date, value] = last;
  return {
    ...base,
    value,
    display: format(value),
    date: dateLabel(date),
    status: statusOf(value, threshold),
    threshold,
    spark: since(series, addMonths(date, -120), 3),
  };
}

export function buildRecession(s: Snapshots): RecessionView {
  const prob = monthlyOf(s, "rec_prob");
  const spreadNow = lastEntry(monthlyOf(s, "curve_spread"));
  const falling = fallingCount(COINCIDENT.map((c) => monthlyOf(s, c.id)));
  const fallingOf = lastEntry(falling);
  const nAt = fallingOf ? COINCIDENT.filter((c) => {
    const m = monthlyOf(s, c.id);
    return m.has(fallingOf[0]) && m.has(addMonths(fallingOf[0], -6));
  }).length : 4;
  const signals = [
    signalFrom(
      {
        id: "curve",
        label: "Yield curve recession probability",
        measure: "New York Fed model, 12 months ahead",
        rule: "Warning at 25% or more; watch from 15%.",
        record: "Reached 25% within the year before every recession since 1970.",
        sources: ["rec_prob", "curve_spread"],
      },
      prob,
      { watch: 15, warning: 25, direction: "above" },
      (v) => `${v.toFixed(0)}%`,
      (d) => `for ${periodLabel(d)}${spreadNow ? `, from the ${periodLabel(spreadNow[0])} curve (${spreadNow[1] > 0 ? "+" : ""}${spreadNow[1].toFixed(2)} pp)` : ""}`,
    ),
    signalFrom(
      {
        id: "sahm",
        label: "Sahm rule",
        measure: "3-month unemployment rate less its 12-month low",
        rule: "Warning at 0.5 pp or more; watch from 0.3 pp.",
        record: "Crossed 0.5 at the start of every recession since 1970.",
        sources: ["unrate"],
      },
      sahm(monthlyOf(s, "unrate")),
      { watch: 0.3, warning: 0.5, direction: "above" },
      (v) => `${v.toFixed(2)} pp`,
    ),
    signalFrom(
      {
        id: "cfnai",
        label: "Chicago Fed activity index",
        measure: "3-month average",
        rule: "Warning at −0.7 or below; watch from −0.35.",
        record: "The Chicago Fed reads below −0.7 after an expansion as a sign that a recession has likely begun.",
        sources: ["cfnai_ma3"],
      },
      monthlyOf(s, "cfnai_ma3"),
      { watch: -0.35, warning: -0.7, direction: "below" },
      fmt.snum(2),
    ),
    signalFrom(
      {
        id: "lending",
        label: "Banks tightening business lending",
        measure: "net % of banks, large and mid-sized firms",
        rule: "Warning at 30% or more; watch from 15%.",
        record: "Above 30% before the 1990, 2001 and 2008 recessions; also in 2023, without one.",
        sources: ["sloos_ci_large"],
      },
      monthlyOf(s, "sloos_ci_large"),
      { watch: 15, warning: 30, direction: "above" },
      (v) => `${v.toFixed(1)}%`,
      (d) => `${periodLabel(d)} survey`,
    ),
    signalFrom(
      {
        id: "leading",
        label: "US leading indicator",
        measure: "OECD, change over 6 months",
        rule: "Warning at a fall of 1 point or more; watch from 0.5.",
        record: "Fell by 0.7 to 1.9 points in the year before the 2001, 2008 and 2020 recessions.",
        sources: ["cli.US"],
      },
      diff(monthlyOf(s, "cli.US"), 6),
      { watch: -0.5, warning: -1, direction: "below" },
      fmt.snum(2),
    ),
    signalFrom(
      {
        id: "coincident",
        label: "Coincident indicators falling",
        measure: "lower than 6 months earlier",
        rule: "Warning when 3 or more are falling; watch at 2.",
        record: "Payrolls, real income less transfers, real spending and industrial production: series the NBER uses to date recessions.",
        sources: COINCIDENT.map((c) => c.id),
      },
      falling,
      { watch: 2, warning: 3, direction: "above" },
      (v) => `${v.toFixed(0)} of ${nAt}`,
    ),
  ].filter((x): x is Signal => x != null);
  const defs: Def[] = signals.map((sig) => ({ id: sig.id, label: sig.label, measure: sig.measure, group: "", series: new Map(), format: String, sign: 1, sources: sig.sources }));
  return {
    signals,
    warnings: signals.filter((x) => x.status === "warning").length,
    watches: signals.filter((x) => x.status === "watch").length,
    sources: [...sourcesOf(s, defs), ...sourcesOf(s, [{ ...defs[0], sources: ["nber_recession"] }])],
  };
}

// --- policy stance ---------------------------------------------------------------------

export type PolicySeries = {
  fedFunds: Monthly;
  corePce: Monthly;
  realRate: Monthly;
  rstarLw: Monthly;
  rstarHlw: Monthly;
  neutral: Monthly;
  stance: Monthly;
  taylor: Monthly;
  ruleGap: Monthly;
  marketPath: Monthly;
};

/**
 * Taylor (1993) with a moving neutral rate: r* + inflation + ½(inflation − 2)
 * + ½ × output gap, using core PCE inflation and the Laubach-Williams r* and
 * output gap.
 */
export function taylorRule(inflation: Monthly, rstar: Monthly, gap: Monthly): Monthly {
  const out: Monthly = new Map();
  for (const [d, pi] of inflation) {
    const r = rstar.get(d);
    const g = gap.get(d);
    if (r != null && g != null) out.set(d, r + pi + 0.5 * (pi - 2) + 0.5 * g);
  }
  return out;
}

export function policySeries(s: Snapshots): PolicySeries {
  const fedFunds = monthlyOf(s, "fed_funds");
  const pce = s.inflation.cpiContributions?.indexes.corePce ?? [];
  const corePce = pctChange(new Map(pce.map((p) => [p.date, p.value])));
  const months = [...new Set([...fedFunds.keys(), ...corePce.keys()])].sort();
  const rstarLw = onMonths(monthlyOf(s, "rstar_lw"), months);
  const rstarHlw = onMonths(monthlyOf(s, "rstar_hlw"), months);
  const gap = onMonths(monthlyOf(s, "output_gap_lw"), months);
  const realRate = minus(fedFunds, corePce);
  const neutral: Monthly = new Map();
  for (const [d, a] of rstarLw) {
    const b = rstarHlw.get(d);
    if (b != null) neutral.set(d, (a + b) / 2);
  }
  const taylor = taylorRule(corePce, rstarLw, gap);
  return {
    fedFunds,
    corePce,
    realRate,
    rstarLw,
    rstarHlw,
    neutral,
    stance: minus(realRate, neutral),
    taylor,
    ruleGap: minus(fedFunds, taylor),
    marketPath: minus(monthlyOf(s, "t2y"), fedFunds),
  };
}

export function stanceWord(gap: number): string {
  if (gap >= 0.75) return "Restrictive";
  if (gap >= 0.25) return "Mildly restrictive";
  if (gap > -0.25) return "Near neutral";
  if (gap > -0.75) return "Mildly accommodative";
  return "Accommodative";
}

export type PolicyView = {
  stance: { value: number; date: string; word: string } | null;
  rule: { value: number; date: string; taylor: number } | null;
  path: { value: number; date: string } | null;
  realRate: { value: number; date: string } | null;
  neutral: { value: number; lw: number; hlw: number; date: string } | null;
  board: BoardGroup[];
  sources: SourceLine[];
};

export function buildPolicy(s: Snapshots): PolicyView {
  const p = policySeries(s);
  const pp = fmt.pp(2);
  const pct2 = fmt.pct(2);
  const defs: Def[] = [
    { id: "fed_funds", label: "Effective fed funds rate", measure: "monthly average", group: "The policy rate", series: p.fedFunds, format: pct2, sign: 1, sources: ["fed_funds"] },
    { id: "core_pce", label: "Core PCE inflation", measure: "y/y", group: "The policy rate", series: p.corePce, format: fmt.pct(1), sign: -1, sources: ["@pce"], note: "The Fed's 2% target is set on the headline PCE index; core strips out food and energy." },
    { id: "real", label: "Real fed funds rate", measure: "less core PCE inflation", group: "The policy rate", series: p.realRate, format: pp, sign: 1, sources: ["fed_funds", "@pce"] },
    { id: "rstar_lw", label: "Neutral real rate (Laubach-Williams)", measure: "r*, one-sided", group: "Neutral", series: monthlyOf(s, "rstar_lw"), format: pct2, sign: -1, quarterly: true, minObs: 20, sources: ["rstar_lw"], note: "The real rate that neither speeds up nor slows the economy, estimated from output, inflation and rates. Quarterly, carried to the months after." },
    { id: "rstar_hlw", label: "Neutral real rate (Holston-Laubach-Williams)", measure: "r*, one-sided", group: "Neutral", series: monthlyOf(s, "rstar_hlw"), format: pct2, sign: -1, quarterly: true, minObs: 20, sources: ["rstar_hlw"] },
    { id: "stance", label: "Real rate less neutral", measure: "average of the two r*", group: "Neutral", series: p.stance, format: pp, sign: 1, sources: ["fed_funds", "@pce", "rstar_lw", "rstar_hlw"], note: "Above zero, policy is pushing down on demand; below zero, it is adding to it." },
    { id: "taylor", label: "Taylor rule rate", measure: "1993 rule, moving r*", group: "Rules and markets", series: p.taylor, format: pct2, sign: -1, sources: ["rstar_lw", "output_gap_lw", "@pce"], note: "r* + inflation + ½(inflation − 2) + ½ × output gap, with core PCE inflation and the Laubach-Williams r* and output gap." },
    { id: "rule_gap", label: "Fed funds less the rule", measure: "pp", group: "Rules and markets", series: p.ruleGap, format: pp, sign: 1, sources: ["fed_funds", "rstar_lw", "output_gap_lw", "@pce"] },
    { id: "path", label: "2-year yield less fed funds", measure: "market's expected path", group: "Rules and markets", series: p.marketPath, format: pp, sign: 1, sources: ["t2y", "fed_funds"], note: "Below zero, markets price rate cuts over the next two years; above zero, hikes. A free stand-in for futures-implied paths." },
    { id: "output_gap", label: "Output gap (Laubach-Williams)", measure: "% of potential GDP", group: "Rules and markets", series: monthlyOf(s, "output_gap_lw"), format: fmt.spct(2), sign: -1, quarterly: true, minObs: 20, sources: ["output_gap_lw"] },
  ];
  const at = (m: Monthly) => {
    const last = lastEntry(m);
    return last ? { value: last[1], date: last[0] } : null;
  };
  const stance = at(p.stance);
  const rule = at(p.ruleGap);
  const neutral = at(p.neutral);
  return {
    stance: stance ? { ...stance, word: stanceWord(stance.value) } : null,
    rule: rule ? { ...rule, taylor: p.taylor.get(rule.date)! } : null,
    path: at(p.marketPath),
    realRate: at(p.realRate),
    neutral: neutral ? { ...neutral, lw: p.rstarLw.get(neutral.date)!, hlw: p.rstarHlw.get(neutral.date)! } : null,
    board: boardGroups(defs),
    sources: sourcesOf(s, defs),
  };
}

// --- commodity pressure ------------------------------------------------------------------

export type LensView = {
  key: string;
  title: string;
  color: string;
  positive: string;
  negative: string;
  index: IndexView;
  board: BoardGroup[];
  sources: SourceLine[];
};

/** A single hue for the signal pages' own indexes; they never share a chart with the pillars. */
export const LENS_COLOR = "#3d5a80";

function commodityDefs(s: Snapshots): Def[] {
  const yoy = (id: string) => pctChange(monthlyOf(s, id));
  const usd = (d = 0) => (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
  return [
    { id: "energy", label: "Energy prices", measure: "World Bank index, y/y", group: "Price indexes", series: yoy("wb_energy"), format: fmt.spct(1), sign: 1, inIndex: true, sources: ["wb_energy"], note: "Oil, natural gas and coal, weighted by trade." },
    { id: "food", label: "Food prices", measure: "World Bank index, y/y", group: "Price indexes", series: yoy("wb_food"), format: fmt.spct(1), sign: 1, inIndex: true, sources: ["wb_food"] },
    { id: "metals", label: "Metals and minerals", measure: "World Bank index, y/y", group: "Price indexes", series: yoy("wb_metals"), format: fmt.spct(1), sign: 1, inIndex: true, sources: ["wb_metals"] },
    { id: "fertilizers", label: "Fertilizers", measure: "World Bank index, y/y", group: "Price indexes", series: yoy("wb_fertilizers"), format: fmt.spct(1), sign: 1, inIndex: true, sources: ["wb_fertilizers"], note: "Feeds into food prices with a lag of a season or two." },
    { id: "nonenergy", label: "Non-energy commodities", measure: "World Bank index, y/y", group: "Price indexes", series: yoy("wb_nonenergy"), format: fmt.spct(1), sign: 1, sources: ["wb_nonenergy"] },
    { id: "agriculture", label: "Agriculture", measure: "World Bank index, y/y", group: "Price indexes", series: yoy("wb_agriculture"), format: fmt.spct(1), sign: 1, sources: ["wb_agriculture"] },
    { id: "precious", label: "Precious metals", measure: "World Bank index, y/y", group: "Price indexes", series: yoy("wb_precious"), format: fmt.spct(1), sign: 1, sources: ["wb_precious"], note: "Context, not in the index: gold and silver trade as stores of value more than as inputs." },
    { id: "brent", label: "Brent crude", measure: "$ per barrel", group: "Energy", series: monthlyOf(s, "brent"), format: usd(1), sign: 1, sources: ["brent"] },
    { id: "wti", label: "WTI crude", measure: "$ per barrel", group: "Energy", series: monthlyOf(s, "wti"), format: usd(1), sign: 1, sources: ["wti"] },
    { id: "natgas_us", label: "US natural gas", measure: "Henry Hub, $/mmbtu", group: "Energy", series: monthlyOf(s, "natgas_us"), format: usd(2), sign: 1, sources: ["natgas_us"] },
    { id: "natgas_eu", label: "European natural gas", measure: "TTF, $/mmbtu", group: "Energy", series: monthlyOf(s, "natgas_eu"), format: usd(2), sign: 1, sources: ["natgas_eu"] },
    { id: "copper", label: "Copper", measure: "$ per tonne", group: "Metals", series: monthlyOf(s, "copper"), format: usd(0), sign: 1, sources: ["copper"] },
    { id: "aluminum", label: "Aluminum", measure: "$ per tonne", group: "Metals", series: monthlyOf(s, "aluminum"), format: usd(0), sign: 1, sources: ["aluminum"] },
    { id: "iron_ore", label: "Iron ore", measure: "$ per dry tonne unit", group: "Metals", series: monthlyOf(s, "iron_ore"), format: usd(1), sign: 1, sources: ["iron_ore"] },
    { id: "gold", label: "Gold", measure: "$ per troy ounce", group: "Metals", series: monthlyOf(s, "gold"), format: usd(0), sign: 1, sources: ["gold"] },
    { id: "wheat", label: "Wheat", measure: "$ per tonne", group: "Crops and fertilizer", series: monthlyOf(s, "wheat"), format: usd(0), sign: 1, sources: ["wheat"] },
    { id: "maize", label: "Maize", measure: "$ per tonne", group: "Crops and fertilizer", series: monthlyOf(s, "maize"), format: usd(0), sign: 1, sources: ["maize"] },
    { id: "soybeans", label: "Soybeans", measure: "$ per tonne", group: "Crops and fertilizer", series: monthlyOf(s, "soybeans"), format: usd(0), sign: 1, sources: ["soybeans"] },
    { id: "urea", label: "Urea", measure: "$ per tonne", group: "Crops and fertilizer", series: monthlyOf(s, "urea"), format: usd(0), sign: 1, sources: ["urea"] },
    { id: "gscpi", label: "Global supply chain pressure", measure: "New York Fed, σ from average", group: "Supply chains", series: monthlyOf(s, "gscpi"), format: fmt.z, sign: 1, inIndex: true, sources: ["gscpi"], note: "Shipping costs and factory-survey delivery times, backlogs and inventories in seven economies. Zero is the average since 1998." },
  ];
}

export function buildCommodities(s: Snapshots, now = new Date()): LensView {
  const defs = commodityDefs(s);
  return {
    key: "commodities",
    title: "Commodity pressure",
    color: LENS_COLOR,
    positive: "more upstream price pressure",
    negative: "less",
    index: compositeOf(defs, currentMonth(now)),
    board: boardGroups(defs),
    sources: sourcesOf(s, defs),
  };
}

// --- valuation ----------------------------------------------------------------------------

export type ValuationRow = {
  id: string;
  label: string;
  measure: string;
  latest: string;
  date: string;
  /** Share of the history this reading is more expensive than, 0–100. */
  rich: number;
  median: string;
  since: string;
  /** +1 when a higher reading is dearer, −1 when lower is (a yield or premium). */
  sign: 1 | -1;
  spark: [string, number][];
  note?: string;
};

export type ValuationGroup = { label: string; rows: ValuationRow[]; rich: number };

export type ValuationView = { groups: ValuationGroup[]; rich: number; word: string; sources: SourceLine[] };

/** Share of `history` that `value` is dearer than: higher readings dearer when sign is +1. */
export function richness(value: number, history: number[], sign: 1 | -1): number | null {
  if (!history.length) return null;
  let cheaper = 0;
  for (const x of history) if (sign > 0 ? x <= value : x >= value) cheaper += 1;
  return (cheaper / history.length) * 100;
}

export function valuationWord(rich: number): string {
  if (rich >= 80) return "Expensive";
  if (rich >= 60) return "Rich";
  if (rich > 40) return "Middle of the range";
  if (rich > 20) return "Cheap side";
  return "Cheap";
}

type ValDef = { id: string; label: string; measure: string; group: string; series: Monthly; format: (v: number) => string; sign: 1 | -1; quarterly?: boolean; sources: string[]; note?: string };

/** Each month's value in the latest month's prices. */
/** A price in today's dollars: deflated by CPI to its latest month (months past the CPI use its latest print). */
export function inTodaysDollars(price: Monthly, cpi: Monthly): Monthly {
  const last = lastEntry(cpi);
  const out: Monthly = new Map();
  if (!last) return out;
  for (const [d, v] of price) {
    const c = cpi.get(d) ?? (d > last[0] ? last[1] : undefined);
    if (c) out.set(d, (v * last[1]) / c);
  }
  return out;
}

function rebased(map: Monthly, base: string): Monthly {
  const b = map.get(base);
  return b ? new Map([...map].map(([d, v]) => [d, (v / b) * 100])) : new Map();
}

export function valuationSeries(s: Snapshots) {
  const eq = monthlyOf(s, "eq_nonfin");
  const gdp = monthlyOf(s, "gdp_nominal");
  const profits = monthlyOf(s, "profits_nonfin");
  const tips = monthlyOf(s, "tips10y");
  // BLS published no CPI for October 2025; bridge it so the real prices do not break there.
  const cpi = bridgeGaps(monthlyOf(s, "cpi"));
  const hpi = monthlyOf(s, "fhfa_hpi");
  const profitYield = ratio(profits, eq, 100);
  return {
    eqGdp: ratio(eq, gdp, 100),
    eqProfits: ratio(eq, profits),
    profitYield,
    premium: minus(profitYield, tips),
    realYield: tips,
    termPremium: monthlyOf(s, "acm_tp10"),
    realHouse: rebased(ratio(hpi, cpi), "2000-01"),
    priceRent: rebased(ratio(hpi, monthlyOf(s, "rent")), "2000-01"),
    realOil: inTodaysDollars(monthlyOf(s, "brent"), cpi),
    realGold: inTodaysDollars(monthlyOf(s, "gold"), cpi),
  };
}

export function buildValuation(s: Snapshots): ValuationView {
  const v = valuationSeries(s);
  const usd = (v: number) => `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  const defs: ValDef[] = [
    { id: "eq_gdp", label: "Stock market value to GDP", measure: "nonfinancial corporate equity, % of GDP", group: "Stocks", series: v.eqGdp, format: fmt.pct(0), sign: 1, quarterly: true, sources: ["eq_nonfin", "gdp_nominal"], note: "Market value of US nonfinancial companies' shares over nominal GDP." },
    { id: "eq_profits", label: "Stock market value to profits", measure: "times after-tax domestic profits", group: "Stocks", series: v.eqProfits, format: (x) => `${x.toFixed(1)}x`, sign: 1, quarterly: true, sources: ["eq_nonfin", "profits_nonfin"], note: "A whole-economy price-earnings ratio. Domestic profits leave out foreign earnings, so the level runs high; the comparison with its own past is what counts." },
    { id: "premium", label: "Profit yield less real bond yield", measure: "pp", group: "Stocks", series: v.premium, format: fmt.pp(2), sign: -1, quarterly: true, sources: ["eq_nonfin", "profits_nonfin", "tips10y"], note: "After-tax profits over market value, less the 10-year TIPS yield: what stocks pay over safe real bonds. A thin premium is dear." },
    { id: "real10", label: "10-year real yield", measure: "TIPS", group: "Bonds", series: v.realYield, format: fmt.pct(2), sign: -1, sources: ["tips10y"], note: "A higher real yield makes bonds cheaper." },
    { id: "term_premium", label: "10-year term premium", measure: "Adrian-Crump-Moench", group: "Bonds", series: v.termPremium, format: fmt.pct(2), sign: -1, sources: ["acm_tp10"], note: "The extra yield for holding a 10-year bond over rolling short bills. Below zero, investors pay for duration." },
    { id: "real_house", label: "Real house prices", measure: "FHFA index over CPI, 2000 = 100", group: "Housing", series: v.realHouse, format: fmt.num(0), sign: 1, sources: ["fhfa_hpi", "cpi"] },
    { id: "price_rent", label: "House prices to rents", measure: "FHFA index over CPI rent, 2000 = 100", group: "Housing", series: v.priceRent, format: fmt.num(0), sign: 1, sources: ["fhfa_hpi", "rent"] },
    { id: "real_oil", label: "Brent crude in today's dollars", measure: "$ per barrel, CPI-adjusted", group: "Commodities", series: v.realOil, format: usd, sign: 1, sources: ["brent", "cpi"] },
    { id: "real_gold", label: "Gold in today's dollars", measure: "$ per ounce, CPI-adjusted", group: "Commodities", series: v.realGold, format: usd, sign: 1, sources: ["gold", "cpi"] },
  ];
  const groups: ValuationGroup[] = [];
  for (const def of defs) {
    const entries = sorted(def.series);
    const last = entries[entries.length - 1];
    if (!last || entries.length < 40) continue;
    const values = entries.map(([, x]) => x);
    const rich = richness(last[1], values, def.sign);
    if (rich == null) continue;
    let group = groups.find((g) => g.label === def.group);
    if (!group) groups.push((group = { label: def.group, rows: [], rich: 0 }));
    group.rows.push({
      id: def.id,
      label: def.label,
      measure: def.measure,
      latest: def.format(last[1]),
      date: periodLabel(def.quarterly ? quarterOfMonth(last[0]) : last[0]),
      rich: Math.round(rich),
      median: def.format(median(values)),
      since: periodLabel(def.quarterly ? quarterOfMonth(entries[0][0]) : entries[0][0]),
      sign: def.sign,
      spark: entries.map(([d, x]) => [d, Number(x.toFixed(3))]),
      note: def.note,
    });
  }
  for (const g of groups) g.rich = Math.round(g.rows.reduce((a, r) => a + r.rich, 0) / g.rows.length);
  const rich = groups.length ? Math.round(groups.reduce((a, g) => a + g.rich, 0) / groups.length) : 50;
  const asDefs: Def[] = defs.map((d) => ({ ...d, sources: d.sources }));
  return { groups, rich, word: valuationWord(rich), sources: sourcesOf(s, asDefs) };
}
