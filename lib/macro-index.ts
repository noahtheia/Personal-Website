// Composite indexes for the macro pillars (inflation, labor, housing,
// liquidity). Each component reading is turned into a robust z-score against
// its own prior 10 years, signed so that a positive score always pushes the
// pillar "above trend" (hotter prices, a tighter labor market, more housing
// activity, easier liquidity), clipped at ±3, and the index is the weighted mean
// of the components that have a reading (equal weights unless a component says
// otherwise). Pure: no I/O.

import {
  addMonths,
  median,
  robustZ,
  trailing,
  type Monthly,
} from "./macro-series.ts";

export type IndexComponentInput = {
  id: string;
  label: string;
  /** Monthly values; a quarterly series sits on its quarter-end months. */
  series: Monthly;
  /** +1 when a higher reading pushes the index up, −1 when it pulls it down. */
  sign: 1 | -1;
  /** The series is already a z-score (a cross-market median); used as is. */
  standardized?: boolean;
  /** Months a print may stand in for later months while the next is pending. Default 3. */
  maxCarry?: number;
  /** Prior readings needed before a z-score is computed. Default 60 (five years of months). */
  minObs?: number;
  /** Formats a raw reading for the components table. */
  format: (v: number) => string;
  /** What the reading is, for the components table: "y/y", "3m annualized". */
  measure?: string;
  /** Relative weight in the index. Default 1. */
  weight?: number;
  /** Months after this one are estimates (a nowcast) standing in until the official figure comes out. */
  estimatedAfter?: string;
};

export type IndexPoint = { date: string; value: number; breadth: number; n: number };

export type ComponentReading = {
  id: string;
  label: string;
  measure: string;
  /** Month of the print used at the index's latest month. */
  date: string;
  value: number;
  display: string;
  /** Signed, clipped score: what this component adds to the index. */
  score: number;
  /** The print is older than the index month (carried forward). */
  carried: boolean;
  /** Change in this component's score since the previous index month, or null. */
  scoreChange: number | null;
  /** This component's share of the index's weight at its latest month, 0–1. */
  share: number;
  /** The reading is an estimate standing in for a figure not yet published. */
  estimated: boolean;
};

export type CompositeIndex = {
  points: IndexPoint[];
  latest: IndexPoint | null;
  components: ComponentReading[];
  /** Components that never had a usable reading in range. */
  missing: string[];
  count: number;
  change: { m1: number | null; m3: number | null; m12: number | null };
};

export type IndexOptions = {
  start?: string;
  window?: number;
  clip?: number;
  /** Share of components needed for a month to have an index value. */
  minCoverage?: number;
  /** Latest month allowed (the current month). */
  cap?: string;
};

export const INDEX_WINDOW = 120;
export const INDEX_CLIP = 3;

/** Signed, clipped score of every print of a component, by print month. */
export function componentScores(c: IndexComponentInput, { window = INDEX_WINDOW, clip = INDEX_CLIP, from = "" } = {}): Monthly {
  const out: Monthly = new Map();
  const minObs = c.minObs ?? 60;
  for (const [date, value] of [...c.series.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (date < from) continue;
    let z: number | null;
    if (c.standardized) z = value;
    else {
      const history = trailing(c.series, date, window);
      z = history.length >= minObs ? robustZ(value, history) : null;
    }
    if (z == null || !Number.isFinite(z)) continue;
    out.set(date, c.sign * Math.max(-clip, Math.min(clip, z)));
  }
  return out;
}

/** The print at or before `month`, no more than `maxCarry` months old. */
function printAt(scores: Monthly, month: string, maxCarry: number): string | null {
  for (let k = 0; k <= maxCarry; k++) {
    const m = addMonths(month, -k);
    if (scores.has(m)) return m;
  }
  return null;
}

export function buildCompositeIndex(components: IndexComponentInput[], opts: IndexOptions = {}): CompositeIndex {
  const start = opts.start ?? "2010-01";
  const window = opts.window ?? INDEX_WINDOW;
  const clip = opts.clip ?? INDEX_CLIP;
  const minCoverage = opts.minCoverage ?? 0.5;
  const scored = components.map((c) => ({
    c,
    carry: c.maxCarry ?? 3,
    scores: componentScores(c, { window, clip, from: addMonths(start, -(c.maxCarry ?? 3)) }),
  }));
  const usable = scored.filter((s) => s.scores.size > 0);
  const missing = scored.filter((s) => s.scores.size === 0).map((s) => s.c.label);
  const need = Math.max(1, Math.ceil(usable.length * minCoverage));

  // The index runs to the latest month at least half the components have printed.
  // Estimates fill in months inside that span but do not count toward it.
  const fresh = new Map<string, number>();
  for (const s of usable) {
    for (const m of s.scores.keys()) if (!s.c.estimatedAfter || m <= s.c.estimatedAfter) fresh.set(m, (fresh.get(m) ?? 0) + 1);
  }
  let end = "";
  for (const [m, n] of fresh) {
    if (n >= Math.max(1, Math.ceil(usable.length / 2)) && m > end && (!opts.cap || m <= opts.cap)) end = m;
  }

  const points: IndexPoint[] = [];
  if (end) {
    for (let month = start; month <= end; month = addMonths(month, 1)) {
      const values: number[] = [];
      let weighted = 0;
      let weights = 0;
      for (const s of usable) {
        const at = printAt(s.scores, month, s.carry);
        if (!at) continue;
        const v = s.scores.get(at)!;
        const w = s.c.weight ?? 1;
        values.push(v);
        weighted += w * v;
        weights += w;
      }
      if (values.length < need || weights <= 0) continue;
      const mean = weighted / weights;
      points.push({
        date: month,
        value: Math.round(mean * 1000) / 1000,
        breadth: Math.round((values.filter((v) => v > 0).length / values.length) * 1000) / 10,
        n: values.length,
      });
    }
  }
  const latest = points[points.length - 1] ?? null;
  const readings: ComponentReading[] = [];
  if (latest) {
    const reporting = usable.filter((s) => printAt(s.scores, latest.date, s.carry));
    const total = reporting.reduce((a, s) => a + (s.c.weight ?? 1), 0);
    for (const s of usable) {
      const at = printAt(s.scores, latest.date, s.carry);
      if (!at) continue;
      const value = s.c.series.get(at)!;
      const prevAt = printAt(s.scores, addMonths(latest.date, -1), s.carry);
      const score = s.scores.get(at)!;
      readings.push({
        id: s.c.id,
        label: s.c.label,
        measure: s.c.measure ?? "",
        date: at,
        value,
        display: s.c.format(value),
        score: Math.round(score * 100) / 100,
        carried: at < latest.date,
        scoreChange: prevAt ? Math.round((score - s.scores.get(prevAt)!) * 100) / 100 : null,
        share: total > 0 ? (s.c.weight ?? 1) / total : 0,
        estimated: s.c.estimatedAfter != null && at > s.c.estimatedAfter,
      });
    }
    readings.sort((a, b) => b.score - a.score);
  }
  const byDate = new Map(points.map((p) => [p.date, p.value]));
  const changeOver = (months: number) => {
    if (!latest) return null;
    const prev = byDate.get(addMonths(latest.date, -months));
    return prev == null ? null : Math.round((latest.value - prev) * 100) / 100;
  };
  return {
    points,
    latest,
    components: readings,
    missing,
    count: usable.length,
    change: { m1: changeOver(1), m3: changeOver(3), m12: changeOver(12) },
  };
}

/**
 * Median across markets of each market's own z-score, month by month: how far
 * the typical market sits from its own trend. A market counts in a month only
 * with at least `minObs` prior readings; a month needs `minMarkets` markets.
 */
export type MoveDriver = { id: string; label: string; display: string; contribution: number };

/**
 * The components behind the index's latest one-month move. A component's
 * contribution is its score change times its share of the weight, which is
 * what it added to the weighted mean when the set of reporting components is
 * unchanged. Returns the largest contributions in the move's direction and
 * the largest pushing the other way; contributions under 0.01 are dropped.
 */
export function moveDrivers(
  index: Pick<CompositeIndex, "components" | "change">,
  count = 2,
): { direction: 1 | -1 | 0; with: MoveDriver[]; against: MoveDriver | null } {
  const n = index.components.length;
  const move = index.change.m1;
  if (!n || move == null) return { direction: 0, with: [], against: null };
  const shareOf = (c: ComponentReading) => c.share ?? 1 / n;
  const direction = move > 0 ? 1 : move < 0 ? -1 : 0;
  const all: MoveDriver[] = index.components
    .filter((c) => c.scoreChange != null)
    .map((c) => ({ id: c.id, label: c.label, display: c.display, contribution: Math.round(c.scoreChange! * shareOf(c) * 100) / 100 }))
    .filter((d) => Math.abs(d.contribution) >= 0.01);
  if (direction === 0) return { direction, with: [], against: null };
  const along = all.filter((d) => d.contribution * direction > 0).sort((a, b) => (b.contribution - a.contribution) * direction);
  const other = all.filter((d) => d.contribution * direction < 0).sort((a, b) => (a.contribution - b.contribution) * direction);
  return { direction, with: along.slice(0, count), against: other[0] ?? null };
}

export function medianZAcross(
  markets: Monthly[],
  { window = INDEX_WINDOW, minObs = 60, minMarkets = 6, from = "2000-01" }: { window?: number; minObs?: number; minMarkets?: number; from?: string } = {},
): Monthly {
  const perMarket = markets.map((series) => {
    const z: Monthly = new Map();
    for (const [date, value] of series) {
      if (date < from) continue;
      const history = trailing(series, date, window);
      if (history.length < minObs) continue;
      const score = robustZ(value, history);
      if (score != null && Number.isFinite(score)) z.set(date, score);
    }
    return z;
  });
  const months = new Set<string>();
  for (const z of perMarket) for (const m of z.keys()) months.add(m);
  const out: Monthly = new Map();
  for (const month of [...months].sort()) {
    const values = perMarket.map((z) => z.get(month)).filter((v): v is number => v != null);
    if (values.length >= minMarkets) out.set(month, Math.round(median(values) * 1000) / 1000);
  }
  return out;
}

/** Plain-language band for an index value. */
export function describeIndex(value: number): { word: string; tone: "hot" | "warm" | "neutral" | "cool" | "cold" } {
  if (value >= 1) return { word: "Well above trend", tone: "hot" };
  if (value >= 0.25) return { word: "Above trend", tone: "warm" };
  if (value > -0.25) return { word: "Near trend", tone: "neutral" };
  if (value > -1) return { word: "Below trend", tone: "cool" };
  return { word: "Well below trend", tone: "cold" };
}
