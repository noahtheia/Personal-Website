// Unemployment rate heatmap (same layout as inflation; z-scores on the rate level).

import {
  buildAnalyticsView,
  formatGenerated,
  type AnalyticsView,
  type InflationSnapshot,
  type SnapshotMarket,
} from "./inflation-stats.ts";

export type UnemploymentPoint = { date: string; rate: number; carriedForward?: boolean };
export type UnemploymentQuarter = { quarter: string; rate: number };

export type UnemploymentMarket = {
  id: string;
  name: string;
  group: SnapshotMarket["group"];
  source: string;
  sourceDetail: string;
  sourceUrl: string;
  retrievedAt: string;
  notes: string;
  zHistory: "monthly" | "quarterly";
  latest?: string | null;
  series: UnemploymentPoint[];
  quarterly: UnemploymentQuarter[];
  /** Months filled from a prior official print (low-frequency or delayed sources). */
  carriedForwardDates?: string[];
};

export type UnemploymentBlock = {
  source: string;
  sourceDetail: string;
  sourceUrl: string;
  retrievedAt: string;
  markets: UnemploymentMarket[];
};

const METHOD =
  "Each cell is the unemployment rate (percent). Quarterly cells are the average of monthly prints (or the official quarterly rate when a month is missing). Color is the z-score of that reading against the market's own prior 10 years: green is below that market's trend, red is above. A hatched cell is not yet published; a fine diagonal stripe means the month reuses the last official print (semiannual, quarterly, or stale open-data). Monthly columns are the last 12 months, extended back to the start of that quarter.";

function asInflationMarkets(block: UnemploymentBlock): SnapshotMarket[] {
  return block.markets.map((m) => ({
    id: m.id,
    name: m.name,
    group: m.group,
    source: m.source,
    sourceDetail: m.sourceDetail,
    sourceUrl: m.sourceUrl,
    retrievedAt: m.retrievedAt,
    notes: m.notes,
    zHistory: m.zHistory,
    latest: m.latest,
    historyStart: m.series[0]?.date ?? null,
    series: m.series.map((p) => ({
      date: p.date,
      yoy: p.rate,
      carriedForward: p.carriedForward,
    })),
    quarterly: m.quarterly.map((q) => ({ quarter: q.quarter, yoy: q.rate })),
  }));
}

export function buildUnemploymentHeatmap(
  block: UnemploymentBlock,
  now = new Date(),
): AnalyticsView["heatmap"] {
  const fake: InflationSnapshot = {
    generatedAt: block.retrievedAt,
    markets: asInflationMarkets(block),
    breakevens: { source: "", sourceDetail: "", sourceUrl: "", retrievedAt: "", series: [] },
  };
  const view = buildAnalyticsView(fake, now);
  const heatmap = view.heatmap;
  heatmap.method = METHOD;
  heatmap.retrieved = formatGenerated(block.retrievedAt);
  const carriedByMarket = new Map(
    block.markets.map((m) => [m.id, new Set(m.carriedForwardDates ?? [])]),
  );
  for (const row of heatmap.rows) {
    const carried = carriedByMarket.get(row.id);
    for (const cell of row.cells) {
      if (cell.tip.includes("year-over-year")) {
        cell.tip = cell.tip.replace(/year-over-year/g, "unemployment rate").replace(/Y-o-Y/gi, "rate");
        cell.aria = cell.tip;
      }
      if (carried?.has(cell.period)) {
        cell.carriedForward = true;
        cell.tip = `${cell.tip} (carried forward from last official print)`;
        cell.aria = cell.tip;
        if (cell.sublabel == null) cell.sublabel = "cf";
      }
    }
  }
  return heatmap;
}