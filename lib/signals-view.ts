// The Signals page's view: what markets price against what the data show,
// what today's prices imply for the next months of data, where the data and
// markets sit on the growth-inflation map, and which regimes have mattered
// for what assets returned next. Built from the snapshots. Pure: no I/O.

import { currentMonth, monthlyOf, PILLARS, pillarIndexSince, SERIES_SLOTS, sourcesFor, type PillarKey, type Snapshots, type SourceLine } from "./macro-pillars.ts";
import type { RegimePoint } from "./macro-regime.ts";
import { addMonths, annualized, pctChange, percentileRank, robustZ, toMonthly, trailing, type Monthly } from "./macro-series.ts";
import { policySeries, recessionBands } from "./macro-signals.ts";
import type { LineChartModel } from "./macro-views.ts";
import { buildGaps, GAP_WINDOW, type Gap } from "./market-gaps.ts";
import {
  ahead,
  buildRegimeRecord,
  changeAhead,
  convergence,
  flagConflicts,
  leadFit,
  regimeFamilies,
  regimeFlags,
  REGIME_HORIZONS,
  type Convergence,
  type FlagConflict,
  type LeadFit,
  type RegimeFlag,
  type RegimeRecord,
} from "./regime-signals.ts";
import { buildRecord, forwardExcess, type RecordSignal } from "./signal-record.ts";

/** Short column labels for the record, by asset id. */
export const ASSET_SHORT: Record<string, string> = {
  us_stocks: "US stocks",
  us_small: "Small caps",
  intl_stocks: "Intl stocks",
  em_stocks: "EM stocks",
  treasuries_long: "Long Tsy",
  treasuries_mid: "7–10y Tsy",
  tips: "TIPS",
  ig_credit: "IG credit",
  hy_credit: "High yield",
  reits: "REITs",
  gold: "Gold",
  commodities: "Commod.",
  dollar: "Dollar",
  bitcoin: "Bitcoin",
};

/** Where the index histories start; the record itself starts in 1990. */
const HISTORY_START = "1985-01";
/**
 * Share of a pillar's components a month needs in the long histories. Many
 * series start after 1985, so early months rest on a third of them rather than
 * the half the index pages ask for.
 */
export const HISTORY_COVERAGE = 1 / 3;
/** Months of data ahead that today's prices are read against. */
export const LEAD_MONTHS = 6;
/** Months of rate changes the policy path is read against. */
export const POLICY_MONTHS = 12;
/** Months each trail on the regime map covers. */
export const TRAIL_MONTHS = 12;

/**
 * Each pillar index month by month from 1985. Early months rest on fewer
 * components; the history stops at the index pages' own latest month, so the
 * latest value matches them.
 */
export function indexHistories(s: Snapshots, now = new Date()): Record<PillarKey, Monthly> {
  const out = {} as Record<PillarKey, Monthly>;
  for (const p of PILLARS) {
    const last = pillarIndexSince(p.key, s, addMonths(currentMonth(now), -24), now).latest?.date ?? "";
    const points = pillarIndexSince(p.key, s, HISTORY_START, now, { minCoverage: HISTORY_COVERAGE }).points;
    out[p.key] = new Map(points.filter((x) => x.date <= last).map((x) => [x.date, x.value]));
  }
  return out;
}

const change = (x: Monthly, months = 3): Monthly => {
  const out: Monthly = new Map();
  for (const [m, v] of x) {
    const before = x.get(addMonths(m, -months));
    if (before != null) out.set(m, v - before);
  }
  return out;
};

/** Each gap's two sides over time, on one scale. */
export function gapChart(s: Snapshots, gap: Gap): LineChartModel {
  const from = gap.id === "inflation" ? "2008-01" : "2000-01";
  const points = (m: Monthly): [string, number][] =>
    [...m].filter(([d]) => d >= from).sort((a, b) => a[0].localeCompare(b[0])).map(([d, v]) => [d, Number(v.toFixed(2))]);
  const sigma = gap.unit === "σ";
  return {
    id: `gap-${gap.id}`,
    label: sigma
      ? `${gap.label} priced by markets (${gap.marketLabel.toLowerCase()}) and the ${gap.macroLabel}, standard deviations from each one's trend, with NBER recessions shaded`
      : "The rate path markets price (2-year Treasury yield less fed funds) and the one a Taylor rule calls for (rule less fed funds), percentage points, with NBER recessions shaded",
    unit: sigma ? "σ" : " pp",
    digits: 2,
    refs: [{ value: 0, label: "" }],
    bands: recessionBands(s, from),
    bandLabel: "NBER recessions",
    series: [
      { key: "market", label: sigma ? "Markets" : "Priced by markets", color: SERIES_SLOTS[0], points: points(gap.market) },
      { key: "macro", label: sigma ? gap.macroLabel.charAt(0).toUpperCase() + gap.macroLabel.slice(1) : "Taylor rule", color: SERIES_SLOTS[1], points: points(gap.macro) },
    ],
  };
}

/** One of the data a market reading is set against, and what today's prices imply for it. */
export type Translation = {
  label: string;
  /** "σ" for an index, "%" for an inflation rate, " pp" for a change in rates. */
  unit: "σ" | "%" | " pp";
  /** What the prediction is of, in a few words. */
  outcome: string;
  /** The latest reading the prediction starts from, when there is one. */
  now: { label: string; value: number } | null;
  lead: LeadFit;
};

export type PricingRow = {
  id: Gap["id"];
  label: string;
  unit: "σ" | "pp";
  dataLabel: string;
  /** The data side as it reads after "against the": lower case but for proper nouns. */
  dataPhrase: string;
  marketLabel: string;
  data: number;
  market: number;
  date: string;
  gap: number;
  percentile: number | null;
  /** First month of the gap's history. */
  since: string;
  /** The headline outcome markets have led, and others underneath. */
  translations: Translation[];
  /** When the two sides sat 0.5 or more apart, how often the data then moved toward markets. */
  convergence: Convergence | null;
  /** The gap sits in the outer 15% of its history. */
  extreme: boolean;
};

export type MarketReading = { id: string; side: string; label: string; display: string; score: number | null; percentile: number | null; since: string };

export type SignalsView = {
  gaps: Gap[];
  charts: LineChartModel[];
  pricing: PricingRow[];
  board: MarketReading[];
  trails: { data: RegimePoint[]; markets: RegimePoint[] };
  record: RegimeRecord;
  flags: RegimeFlag[];
  conflicts: FlagConflict[];
  /** The same bar applied to single indexes, their 3-month changes and the gaps, one at a time. */
  single: { tested: number; passed: number };
  assets: { id: string; label: string; short: string; from: string; detail: string }[];
  sources: SourceLine[];
};

const GAP_SOURCES = ["copper", "gold", "t10y", "tips10y", "t2y", "fed_funds", "rstar_lw", "output_gap_lw", "@pce", "cpi", "core_cpi"];

function trail(a: Monthly, b: Monthly, months: number): RegimePoint[] {
  const dates = [...a.keys()].filter((d) => b.has(d)).sort().slice(-months);
  return dates.map((date) => ({ date, growth: a.get(date)!, inflation: b.get(date)! }));
}

function lastEntryOf(x: Monthly): [string, number] | null {
  const d = [...x.keys()].sort().pop();
  return d ? [d, x.get(d)!] : null;
}

/** How many single indexes, index changes and gaps pass the record's bar on their own. */
function singleVariableCount(signals: RecordSignal[], levels: { id: string; label: string; level: Monthly }[], cash: Monthly): { tested: number; passed: number } {
  let tested = 0;
  let passed = 0;
  for (const horizon of REGIME_HORIZONS) {
    const assets = levels.map((a) => ({ id: a.id, label: a.label, forward: forwardExcess(a.level, cash, { horizon }) }));
    const record = buildRecord(signals, assets, { horizon });
    tested += record.tested;
    passed += record.now.length;
  }
  return { tested, passed };
}

export function buildSignalsView(s: Snapshots, now = new Date()): SignalsView {
  const histories = indexHistories(s, now);
  const gaps = buildGaps(s, { growth: histories.growth, inflation: histories.inflation });
  const [growthGap, inflationGap, policyGap] = gaps;
  const cash = monthlyOf(s, "t3m");
  const entries = Object.entries(s.assets?.series ?? {});
  const levels = entries.map(([id, series]) => ({ id, label: series.name, level: toMonthly(series, "last") }));

  // Regimes and the record.
  const families = regimeFamilies({
    growth: histories.growth,
    inflation: histories.inflation,
    marketGrowth: growthGap.market,
    marketInflation: inflationGap.market,
    policyGap: policyGap.gap,
  });
  const regimeAssets = levels.map((a) => ({
    id: a.id,
    label: a.label,
    short: ASSET_SHORT[a.id] ?? a.label,
    forward: Object.fromEntries(REGIME_HORIZONS.map((h) => [h, forwardExcess(a.level, cash, { horizon: h })])),
  }));
  const latest = [...histories.growth.keys(), ...growthGap.market.keys()].sort().pop() ?? currentMonth(now);
  const record = buildRegimeRecord(families, regimeAssets, latest);
  const flags = regimeFlags(record);

  // What today's prices imply for the data.
  const fedFunds = policySeries(s).fedFunds;
  const lead = (outcome: Monthly, base: Monthly[], market: Monthly, from: string, lag = LEAD_MONTHS) => leadFit(outcome, base, market, { from, lag });
  const inflationFrom = [...inflationGap.market.keys()].sort()[0] ?? "2008-01";
  const indexTranslation = (key: PillarKey, market: Monthly, from: string, label: string): Translation | null => {
    const fit = lead(changeAhead(histories[key], LEAD_MONTHS), [histories[key]], market, from);
    const latestIndex = lastEntryOf(histories[key]);
    return fit ? { label, unit: "σ", outcome: `change over the next ${LEAD_MONTHS} months`, now: latestIndex ? { label: "now", value: latestIndex[1] } : null, lead: fit } : null;
  };
  const priceTranslation = (id: string, label: string): Translation | null => {
    const level = monthlyOf(s, id);
    const yoy = pctChange(level, 12);
    const fit = lead(ahead(annualized(level, LEAD_MONTHS), LEAD_MONTHS), [yoy], inflationGap.market, inflationFrom);
    const past = lastEntryOf(yoy);
    return fit ? { label, unit: "%", outcome: `annualized over the next ${LEAD_MONTHS} months`, now: past ? { label: "past 12 months", value: past[1] } : null, lead: fit } : null;
  };
  const fundsFit = lead(changeAhead(fedFunds, POLICY_MONTHS), [], policyGap.market, "1990-01", POLICY_MONTHS);
  const defined = <T,>(xs: (T | null)[]): T[] => xs.filter((x): x is T => x != null);

  const translations: Record<Gap["id"], Translation[]> = {
    growth: defined([
      indexTranslation("growth", growthGap.market, "1990-01", "Growth index"),
      indexTranslation("labor", growthGap.market, "1990-01", "Labor index"),
      indexTranslation("consumer", growthGap.market, "1990-01", "Consumer index"),
    ]),
    inflation: defined([
      indexTranslation("inflation", inflationGap.market, inflationFrom, "Inflation index"),
      priceTranslation("cpi", "CPI"),
      priceTranslation("core_cpi", "Core CPI"),
    ]),
    policy: fundsFit ? [{ label: "Fed funds rate", unit: " pp", outcome: `change over the next ${POLICY_MONTHS} months`, now: null, lead: fundsFit }] : [],
  };
  const converge: Record<Gap["id"], Convergence | null> = {
    growth: convergence(histories.growth, growthGap.market, LEAD_MONTHS),
    inflation: convergence(histories.inflation, inflationGap.market, LEAD_MONTHS, { from: inflationFrom }),
    policy: null,
  };
  const pricing: PricingRow[] = gaps.flatMap((g) => {
    if (!g.latest) return [];
    const p = g.latest.percentile;
    return [
      {
        id: g.id,
        label: g.label,
        unit: g.unit,
        dataLabel: g.unit === "pp" ? "Taylor rule less fed funds" : g.macroLabel.charAt(0).toUpperCase() + g.macroLabel.slice(1),
        dataPhrase: g.macroLabel,
        marketLabel: g.marketLabel,
        data: g.latest.macro,
        market: g.latest.market,
        date: g.latest.date,
        gap: g.latest.gap,
        percentile: p,
        since: [...g.gap.keys()].sort()[0] ?? g.latest.date,
        translations: translations[g.id],
        convergence: converge[g.id],
        extreme: p != null && (p <= 15 || p >= 85),
      },
    ];
  });

  // Each market reading against its own history.
  const board: MarketReading[] = [
    ...growthGap.components.map((c) => ({ ...c, side: "Growth" })),
    ...inflationGap.components.map((c) => ({ ...c, side: "Inflation" })),
  ];
  const priced = lastEntryOf(policyGap.market);
  if (priced) {
    const [date, value] = priced;
    const earlier = [...policyGap.market].filter(([d]) => d < date).sort((a, b) => a[0].localeCompare(b[0]));
    board.push({
      id: "priced_path",
      side: "Policy",
      label: "2-year yield less fed funds",
      display: `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)} pp`,
      score: robustZ(value, trailing(policyGap.market, date, GAP_WINDOW)),
      percentile: percentileRank(value, earlier.map(([, v]) => v)),
      since: earlier[0]?.[0] ?? date,
    });
  }

  // The same bar, one reading at a time, for comparison.
  const pct = (v: number) => v.toFixed(2);
  const single = singleVariableCount(
    [
      ...PILLARS.map((p) => ({ id: p.key, label: p.title, group: "level", series: histories[p.key], format: pct })),
      ...PILLARS.map((p) => ({ id: `${p.key}_3m`, label: p.title, group: "change", series: change(histories[p.key]), format: pct })),
      ...gaps.map((g) => ({ id: `gap_${g.id}`, label: g.label, group: "gap", series: g.gap, format: pct })),
    ],
    levels,
    cash,
  );

  return {
    gaps,
    charts: gaps.map((g) => gapChart(s, g)),
    pricing,
    board,
    trails: { data: trail(histories.growth, histories.inflation, TRAIL_MONTHS), markets: trail(growthGap.market, inflationGap.market, TRAIL_MONTHS) },
    record,
    flags,
    conflicts: flagConflicts(flags),
    single,
    assets: entries.map(([id, series]) => ({ id, label: series.name, short: ASSET_SHORT[id] ?? series.name, from: series.points[0]?.[0] ?? "", detail: series.detail })),
    // Asset ids can repeat other snapshots' ids ("gold"), so the asset lines come from the asset file itself.
    sources: [
      ...sourcesFor(s, GAP_SOURCES),
      ...entries.map(([, x]) => ({ name: x.name, source: x.source, sourceUrl: x.sourceUrl, detail: x.detail })),
      ...sourcesFor(s, ["t3m"]),
    ],
  };
}
