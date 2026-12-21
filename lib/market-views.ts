// The market pages' views: the market-versus-macro gaps and the signal track
// record, built from the snapshots. Pure: no I/O.

import { ANALOG_COVERAGE } from "./macro-analogs.ts";
import { currentMonth, monthlyOf, PILLARS, pillarIndexSince, SERIES_SLOTS, sourcesFor, type PillarKey, type Snapshots, type SourceLine } from "./macro-pillars.ts";
import { recessionBands } from "./macro-signals.ts";
import type { LineChartModel } from "./macro-views.ts";
import { addMonths, toMonthly, type Monthly } from "./macro-series.ts";
import { buildGaps, type Gap } from "./market-gaps.ts";
import { buildRecord, forwardExcess, standing, type CellStat, type RecordSignal, type RecordView, type Standing } from "./signal-record.ts";

/** Short column labels for the track record, by asset id. */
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

/** Where the signal histories start; the track record itself starts in 1990. */
const HISTORY_START = "1985-01";

const signedSigma = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}σ`;
const signedPp = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} pp`;

/**
 * Each pillar index month by month from 1985. Early months rest on fewer
 * components (a third, as in the analog search); the history stops at the
 * pages' own latest month, so the latest value matches the pages.
 */
export function indexHistories(s: Snapshots, now = new Date()): Record<PillarKey, Monthly> {
  const out = {} as Record<PillarKey, Monthly>;
  for (const p of PILLARS) {
    const last = pillarIndexSince(p.key, s, addMonths(currentMonth(now), -24), now).latest?.date ?? "";
    const points = pillarIndexSince(p.key, s, HISTORY_START, now, { minCoverage: ANALOG_COVERAGE }).points;
    out[p.key] = new Map(points.filter((x) => x.date <= last).map((x) => [x.date, x.value]));
  }
  return out;
}

function change(x: Monthly, months = 3): Monthly {
  const out: Monthly = new Map();
  for (const [m, v] of x) {
    const before = x.get(addMonths(m, -months));
    if (before != null) out.set(m, v - before);
  }
  return out;
}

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

const GAP_SOURCES = ["us_stocks", "us_small", "hy_credit", "treasuries_mid", "commodities", "copper", "gold", "t10y", "tips10y", "t2y", "fed_funds", "rstar_lw", "output_gap_lw", "@pce"];

/** A signal and asset that pass the bar at 3 or 12 months, and where the signal stands now. */
export type ReliablePair = {
  signal: string;
  signalLabel: string;
  asset: string;
  assetLabel: string;
  short: CellStat | null;
  long: CellStat | null;
  /** The horizon `now` is measured over: 12 months where that passes, else 3. */
  horizon: number;
  display: string;
  now: Standing;
};

export type MarketViews = {
  gaps: Gap[];
  charts: LineChartModel[];
  sources: { gaps: SourceLine[]; record: SourceLine[] };
  record: { short: RecordView; long: RecordView };
  reliable: ReliablePair[];
  assets: { id: string; label: string; short: string; from: string; detail: string }[];
};

export function buildMarketViews(s: Snapshots, now = new Date()): MarketViews {
  const histories = indexHistories(s, now);
  const gaps = buildGaps(s, { growth: histories.growth, inflation: histories.inflation });
  const signals: RecordSignal[] = [
    ...PILLARS.map((p) => ({ id: p.key, label: `${p.title} index`, short: p.title, group: "Index level", series: histories[p.key], format: signedSigma })),
    ...PILLARS.map((p) => ({ id: `${p.key}_3m`, label: `${p.title}, 3-month change`, short: p.title, group: "Index, 3-month change", series: change(histories[p.key]), format: signedSigma })),
    ...gaps.map((g) => ({ id: `gap_${g.id}`, label: `${g.label} gap`, short: g.label, group: "Markets less data", series: g.gap, format: g.unit === "pp" ? signedPp : signedSigma })),
  ];
  const cash = monthlyOf(s, "t3m");
  const entries = Object.entries(s.assets?.series ?? {});
  const levels = entries.map(([id, series]) => ({ id, label: series.name, level: toMonthly(series, "last") }));
  const forwards = (horizon: number) => levels.map((a) => ({ id: a.id, label: a.label, forward: forwardExcess(a.level, cash, { horizon }) }));
  const shortAssets = forwards(3);
  const longAssets = forwards(12);
  const short = buildRecord(signals, shortAssets, { horizon: 3 });
  const long = buildRecord(signals, longAssets, { horizon: 12 });
  const reliable: ReliablePair[] = [];
  signals.forEach((sig, i) => {
    levels.forEach((a, j) => {
      const s3 = short.rows[i].cells[j];
      const s12 = long.rows[i].cells[j];
      if (!s3?.reliable && !s12?.reliable) return;
      const horizon = s12?.reliable ? 12 : 3;
      const now = horizon === 12 ? standing(sig.series, longAssets[j].forward, s12!, 12) : standing(sig.series, shortAssets[j].forward, s3!, 3);
      if (now) reliable.push({ signal: sig.id, signalLabel: sig.label, asset: a.id, assetLabel: a.label, short: s3, long: s12, horizon, display: sig.format(now.value), now });
    });
  });
  const strength = (p: ReliablePair) => Math.max(Math.abs(p.short?.t ?? 0), Math.abs(p.long?.t ?? 0));
  reliable.sort((a, b) => strength(b) - strength(a));
  return {
    gaps,
    charts: gaps.map((g) => gapChart(s, g)),
    sources: {
      gaps: sourcesFor(s, GAP_SOURCES),
      // Asset ids can repeat other snapshots' ids ("gold"), so these come from the asset file itself.
      record: [...entries.map(([, x]) => ({ name: x.name, source: x.source, sourceUrl: x.sourceUrl, detail: x.detail })), ...sourcesFor(s, ["t3m"])],
    },
    record: { short, long },
    reliable,
    assets: entries.map(([id, series]) => ({
      id,
      label: series.name,
      short: ASSET_SHORT[id] ?? series.name,
      from: series.points[0]?.[0] ?? "",
      detail: series.detail,
    })),
  };
}
