// "What happened next": the past months whose eight pillar index readings sit
// closest to today's, and what markets and the economy did in the 12 months
// after each. The search itself is pure; buildAnalogs reads the snapshots.

import { PILLARS, pillarIndexSince, type PillarKey, type Snapshots, monthlyOf } from "./macro-pillars.ts";
import { addMonths, lastEntry, monthsBetween, pctChange, type Monthly } from "./macro-series.ts";

export type AnalogMonth = { month: string; distance: number; values: Record<string, number> };

/**
 * Months between `from` and `to` with a reading for every key, ranked by
 * root-mean-square distance from `target` (in index units), keeping only
 * months at least `minGap` months from a closer pick so each is its own episode.
 */
export function findAnalogs(
  histories: Record<string, Monthly>,
  target: Record<string, number>,
  { from, to, count = 5, minGap = 12 }: { from: string; to: string; count?: number; minGap?: number },
): AnalogMonth[] {
  const picked: AnalogMonth[] = [];
  for (const a of distances(histories, target, { from, to }).sort((x, y) => x.distance - y.distance)) {
    if (picked.some((p) => Math.abs(monthsBetween(p.month, a.month)) < minGap)) continue;
    picked.push(a);
    if (picked.length === count) break;
  }
  return picked;
}

/** Every month's distance from `target`, in date order. */
export function distances(histories: Record<string, Monthly>, target: Record<string, number>, { from, to }: { from: string; to: string }): AnalogMonth[] {
  const keys = Object.keys(target);
  const out: AnalogMonth[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) {
    const values: Record<string, number> = {};
    let sum = 0;
    let ok = true;
    for (const k of keys) {
      const v = histories[k]?.get(m);
      if (v == null) {
        ok = false;
        break;
      }
      values[k] = v;
      sum += (v - target[k]) ** 2;
    }
    if (ok && keys.length) out.push({ month: m, distance: Math.sqrt(sum / keys.length), values });
  }
  return out;
}

export type OutcomeDef = { id: string; label: string; unit: string; digits: number; kind: "pct" | "diff" | "any"; series: Monthly };

/** The outcome `horizon` months after `month`: a percent change, a difference, or whether any month was flagged (1/0). */
export function outcomeAfter(o: Pick<OutcomeDef, "kind" | "series">, month: string, horizon = 12): number | null {
  if (o.kind === "any") {
    let seen = 0;
    for (let k = 1; k <= horizon; k++) {
      const v = o.series.get(addMonths(month, k));
      if (v == null) return null;
      if (v >= 0.5) seen = 1;
    }
    return seen;
  }
  const a = o.series.get(month);
  const b = o.series.get(addMonths(month, horizon));
  if (a == null || b == null) return null;
  return o.kind === "pct" ? (a === 0 ? null : (b / a - 1) * 100) : b - a;
}

export type AnalogsView = {
  today: { key: PillarKey; title: string; color: string; value: number; date: string }[];
  analogs: (AnalogMonth & { outcomes: (number | null)[] })[];
  outcomes: Omit<OutcomeDef, "series">[];
  /** Mean outcome over the analogs, and over every eligible month (the base rate). */
  analogMean: (number | null)[];
  baseMean: (number | null)[];
  window: { from: string; to: string; months: number };
  distance: [string, number][];
  /** Months excluded at the end for being too recent to compare. */
  recentGap: number;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function buildAnalogs(s: Snapshots, now = new Date(), { start = "2006-01", recentGap = 24, horizon = 12 } = {}): AnalogsView {
  const histories: Record<string, Monthly> = {};
  const today: AnalogsView["today"] = [];
  for (const p of PILLARS) {
    const index = pillarIndexSince(p.key, s, start, now);
    histories[p.key] = new Map(index.points.map((x) => [x.date, x.value]));
    if (index.latest) today.push({ key: p.key, title: p.title, color: p.color, value: index.latest.value, date: index.latest.date });
  }
  const target = Object.fromEntries(today.map((t) => [t.key, t.value]));
  const latest = today.map((t) => t.date).sort().pop() ?? start;

  const coreCpi = pctChange(monthlyOf(s, "core_cpi"));
  const outcomeDefs: OutcomeDef[] = [
    { id: "spx", label: "S&P 500", unit: "%", digits: 1, kind: "pct", series: monthlyOf(s, "spx") },
    { id: "unrate", label: "Unemployment rate", unit: " pp", digits: 2, kind: "diff", series: monthlyOf(s, "unrate") },
    { id: "core_cpi", label: "Core CPI inflation", unit: " pp", digits: 2, kind: "diff", series: coreCpi },
    { id: "t10y", label: "10-year yield", unit: " pp", digits: 2, kind: "diff", series: monthlyOf(s, "t10y") },
    { id: "recession", label: "Recession began or ran", unit: "", digits: 0, kind: "any", series: monthlyOf(s, "nber_recession") },
  ];
  // The search runs to the last month whose 12 months after are all on file, and stops short of the recent past.
  const ends = outcomeDefs.map((o) => lastEntry(o.series)?.[0] ?? start).sort();
  const outcomeEnd = addMonths(ends[0], -horizon);
  const recentEnd = addMonths(latest, -recentGap);
  const to = outcomeEnd < recentEnd ? outcomeEnd : recentEnd;
  const all = distances(histories, target, { from: start, to });
  const from = all[0]?.month ?? start;
  const analogs = findAnalogs(histories, target, { from, to }).map((a) => ({ ...a, outcomes: outcomeDefs.map((o) => outcomeAfter(o, a.month, horizon)) }));
  const avg = (rows: (number | null)[][], i: number) => mean(rows.map((r) => r[i]).filter((v): v is number => v != null));
  const baseRows = all.map((a) => outcomeDefs.map((o) => outcomeAfter(o, a.month, horizon)));
  return {
    today,
    analogs,
    outcomes: outcomeDefs.map(({ series: _series, ...rest }) => rest),
    analogMean: outcomeDefs.map((_, i) => avg(analogs.map((a) => a.outcomes), i)),
    baseMean: outcomeDefs.map((_, i) => avg(baseRows, i)),
    window: { from, to, months: all.length },
    distance: all.map((a) => [a.month, Number(a.distance.toFixed(3))]),
    recentGap,
  };
}
