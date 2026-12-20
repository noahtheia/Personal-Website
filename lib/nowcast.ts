// GDP nowcasts: the Atlanta Fed's GDPNow and the New York Fed Staff Nowcast,
// each quarter's path of estimates, and how close each came to BEA's advance
// estimate. Reads data/macro-nowcast.json; no I/O of its own.

import type { LineChartModel } from "./macro-views.ts";
import { periodLabel, type SeriesPoint, type SeriesSnapshot } from "./macro-series.ts";

export type NowcastSource = "gdpnow" | "nyfed";

export type NowcastQuarter = {
  /** "2026-Q4". */
  quarter: string;
  /** BEA's advance estimate of real GDP growth, percent at an annual rate; null until it is out. */
  advance: number | null;
  /** The day the advance estimate came out. */
  advanceDate: string | null;
  /** GDPNow's estimate after each of its updates, by day. */
  gdpnow: SeriesPoint[];
  /** The data releases behind each GDPNow update, matching `gdpnow` point for point. */
  gdpnowReleases: string[];
  /** The New York Fed Staff Nowcast after each weekly update, by day. */
  nyfed: SeriesPoint[];
};

/**
 * The flat series (`gdpnow`, `nyfed`, `gdp_advance`) feed the indicator board
 * and the data status check; `quarters` holds each quarter's own path.
 */
export type NowcastSnapshot = SeriesSnapshot & { quarters: NowcastQuarter[] };

export const SOURCES: { key: NowcastSource; label: string; long: string }[] = [
  { key: "gdpnow", label: "GDPNow", long: "Atlanta Fed GDPNow" },
  { key: "nyfed", label: "New York Fed", long: "New York Fed Staff Nowcast" },
];

/**
 * One nowcast per update day: on each day, the estimate for the earliest
 * quarter whose advance estimate is not out yet. That is the quarter GDPNow
 * tracks; the New York Fed also forecasts the next quarter, which this skips.
 */
export function trackedPath(quarters: NowcastQuarter[], source: NowcastSource): SeriesPoint[] {
  const byDay = new Map<string, number>();
  const sorted = [...quarters].sort((a, b) => b.quarter.localeCompare(a.quarter));
  // Latest quarter first, so an earlier quarter's estimate on the same day overwrites it.
  for (const q of sorted) {
    for (const [day, value] of q[source]) {
      if (q.advanceDate && q.advanceDate <= day) continue;
      byDay.set(day, value);
    }
  }
  return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

/**
 * A source's final estimate for a quarter: its last update for that quarter, as
 * each publishes it. GDPNow's last comes the day before BEA's advance estimate;
 * the New York Fed's comes in the week of it, sometimes the day after.
 */
export function finalNowcast(q: NowcastQuarter, source: NowcastSource): SeriesPoint | null {
  const points = q[source];
  return points.length ? points[points.length - 1] : null;
}

export type Accuracy = {
  source: NowcastSource;
  quarters: number;
  from: string | null;
  /** Mean absolute error of the final nowcast against the advance estimate, percentage points. */
  mae: number | null;
  rmse: number | null;
  /** Share of quarters within one percentage point. */
  within1: number | null;
};

/** Final nowcast less the advance estimate, for every quarter with both. */
export function errors(quarters: NowcastQuarter[], source: NowcastSource, from = ""): SeriesPoint[] {
  return quarters.flatMap((q) => {
    const last = finalNowcast(q, source);
    return q.advance != null && last && q.quarter >= from ? [[q.quarter, last[1] - q.advance] as SeriesPoint] : [];
  });
}

export function accuracy(quarters: NowcastQuarter[], source: NowcastSource, from = ""): Accuracy {
  const errs = errors(quarters, source, from).map(([, e]) => e);
  const n = errs.length;
  return {
    source,
    quarters: n,
    from: errors(quarters, source, from)[0]?.[0] ?? null,
    mae: n ? errs.reduce((a, e) => a + Math.abs(e), 0) / n : null,
    rmse: n ? Math.sqrt(errs.reduce((a, e) => a + e * e, 0) / n) : null,
    within1: n ? errs.filter((e) => Math.abs(e) <= 1).length / n : null,
  };
}

export type Latest = { day: string; value: number; change: number | null; previousDay: string | null } | null;

function latestOf(points: SeriesPoint[]): Latest {
  if (!points.length) return null;
  const [day, value] = points[points.length - 1];
  const prev = points.length > 1 ? points[points.length - 2] : null;
  return { day, value, change: prev ? value - prev[1] : null, previousDay: prev?.[0] ?? null };
}

export type UpdateRow = { day: string; gdpnow: number | null; gdpnowChange: number | null; releases: string; nyfed: number | null; nyfedChange: number | null };

export type NowcastView = {
  /** The quarter both models are tracking: the earliest without an advance estimate. */
  quarter: string;
  quarterLabel: string;
  latest: Record<NowcastSource, Latest>;
  /** The latest quarter with an advance estimate, and where each model ended up. */
  lastReleased: { quarter: string; quarterLabel: string; advance: number; advanceDate: string; finals: Record<NowcastSource, number | null> } | null;
  currentChart: LineChartModel;
  /** Every update this quarter, newest first. */
  updates: UpdateRow[];
  errorChart: LineChartModel;
  accuracy: { all: Record<NowcastSource, Accuracy>; common: Record<NowcastSource, Accuracy> };
};

export const NOWCAST_COLORS: Record<NowcastSource, string> = { gdpnow: "#c2502a", nyfed: "#2563b8" };

const quarterEndMonth = (quarter: string) => `${quarter.slice(0, 4)}-${String(Number(quarter.slice(6)) * 3).padStart(2, "0")}`;

export function buildNowcastView(n: NowcastSnapshot | undefined): NowcastView | null {
  const quarters = [...(n?.quarters ?? [])].sort((a, b) => a.quarter.localeCompare(b.quarter));
  const current = quarters.find((q) => q.advance == null && (q.gdpnow.length || q.nyfed.length));
  if (!current) return null;
  const released = quarters.filter((q) => q.advance != null && q.advanceDate);
  const last = released[released.length - 1] ?? null;
  const quarterLabel = periodLabel(current.quarter);

  // Each source's path for this quarter. The New York Fed starts months before GDPNow does.
  const changes = (points: SeriesPoint[]) => new Map(points.map(([day, v], i) => [day, { v, change: i ? v - points[i - 1][1] : null }]));
  const g = changes(current.gdpnow);
  const y = changes(current.nyfed);
  const releases = new Map(current.gdpnow.map(([day], i) => [day, current.gdpnowReleases[i] ?? ""]));
  const days = [...new Set([...g.keys(), ...y.keys()])].sort().reverse();
  const updates = days.map((day) => ({
    day,
    gdpnow: g.get(day)?.v ?? null,
    gdpnowChange: g.get(day)?.change ?? null,
    releases: releases.get(day) ?? "",
    nyfed: y.get(day)?.v ?? null,
    nyfedChange: y.get(day)?.change ?? null,
  }));

  const firstNyfed = quarters.find((q) => q.nyfed.length && q.advance != null)?.quarter ?? "";
  const acc = (from = "") => Object.fromEntries(SOURCES.map((s) => [s.key, accuracy(quarters, s.key, from)])) as Record<NowcastSource, Accuracy>;

  return {
    quarter: current.quarter,
    quarterLabel,
    latest: { gdpnow: latestOf(current.gdpnow), nyfed: latestOf(current.nyfed) },
    lastReleased: last
      ? {
          quarter: last.quarter,
          quarterLabel: periodLabel(last.quarter),
          advance: last.advance!,
          advanceDate: last.advanceDate!,
          finals: { gdpnow: finalNowcast(last, "gdpnow")?.[1] ?? null, nyfed: finalNowcast(last, "nyfed")?.[1] ?? null },
        }
      : null,
    currentChart: {
      id: "nowcast-current",
      label: `GDPNow and New York Fed Staff Nowcast of ${quarterLabel} real GDP growth, percent at an annual rate, by day of update`,
      unit: "%",
      digits: 1,
      daily: true,
      // An estimate stands until the next update, which can be two weeks off around holidays.
      holdDays: 31,
      series: SOURCES.filter((s) => current[s.key].length).map((s) => ({
        key: s.key,
        label: s.label,
        color: NOWCAST_COLORS[s.key],
        points: current[s.key],
      })),
    },
    updates,
    errorChart: {
      id: "nowcast-errors",
      label: "Final GDPNow and New York Fed nowcasts less BEA's advance estimate of real GDP growth, percentage points, by quarter",
      unit: " pp",
      digits: 1,
      quarterly: true,
      byQuarter: true,
      refs: [{ value: 0, label: "" }],
      series: SOURCES.map((s) => ({
        key: s.key,
        label: s.label,
        color: NOWCAST_COLORS[s.key],
        points: errors(quarters, s.key).map(([q, e]) => [quarterEndMonth(q), e] as SeriesPoint),
      })).filter((s) => s.points.length),
    },
    accuracy: { all: acc(), common: acc(firstNyfed) },
  };
}
