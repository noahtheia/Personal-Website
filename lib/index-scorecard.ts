// How closely a pillar's index tracks an outcome measured outside it: each
// quarter's mean of the monthly index against the same quarter's growth in
// real GDP, GDPplus, real consumer spending or real residential investment.
// The fit is the squared correlation, with the pandemic quarters (2020 Q1 to
// 2021 Q1) left out so that a few extreme swings do not set it. Labor,
// inflation, liquidity, financial conditions and fiscal have no outside series
// that measures the same thing without being one of their own inputs, so they
// are not scored.

import { pillarIndexSince, type PillarKey, type Snapshots } from "./macro-pillars.ts";
import { addMonths, annualized, toMonthly, type Monthly } from "./macro-series.ts";

export type FitStats = {
  /** Correlation of the index with the target. */
  r: number;
  /** r squared: the share of the target's quarter-to-quarter variation the index lines up with. */
  r2: number;
  /** Quarters compared. */
  n: number;
  /** First and last quarter-end months compared. */
  first: string;
  last: string;
};

export type ScoreTarget = { id: string; label: string; series: Monthly };

export type FitPeriod = { from: string; fit: FitStats | null };

export type ScoreRow = { pillar: PillarKey; target: string; label: string; periods: FitPeriod[] };

/** Quarters left out of every fit: the pandemic collapse and rebound. */
export const EXCLUDED_QUARTERS = { from: "2020-03", to: "2021-03" } as const;

/** Start months the scorecard reports fits from. */
export const SCORE_PERIODS = ["1990-01", "2000-01", "2012-01"] as const;

const MIN_QUARTERS = 12;

function isQuarterEnd(month: string): boolean {
  return Number(month.slice(5, 7)) % 3 === 0;
}

/** Mean of each quarter's three monthly values, on the quarter-end month. A quarter with a month missing is left out. */
export function quarterlyMean(monthly: Monthly): Monthly {
  const out: Monthly = new Map();
  for (const month of [...monthly.keys()].sort()) {
    if (!isQuarterEnd(month)) continue;
    const values = [month, addMonths(month, -1), addMonths(month, -2)].map((m) => monthly.get(m));
    if (values.some((v) => v == null || !Number.isFinite(v))) continue;
    out.set(month, (values as number[]).reduce((a, b) => a + b, 0) / 3);
  }
  return out;
}

/** Pearson correlation of two equal-length lists, or null when either does not vary. */
export function correlation(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 2 || b.length !== n) return null;
  const ma = a.reduce((x, y) => x + y, 0) / n;
  const mb = b.reduce((x, y) => x + y, 0) / n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

/**
 * Fit of a quarterly index against a quarterly target, both on quarter-end
 * months, over the quarters both have from `from` on (through `to`), less the
 * excluded quarters. Null with fewer than 12 quarters in common.
 */
export function fitStats(
  index: Monthly,
  target: Monthly,
  { from, to = "9999-12", exclude = EXCLUDED_QUARTERS }: { from: string; to?: string; exclude?: { from: string; to: string } | null },
): FitStats | null {
  const months = [...index.keys()]
    .filter((m) => m >= from && m <= to && target.has(m))
    .filter((m) => !exclude || m < exclude.from || m > exclude.to)
    .sort();
  if (months.length < MIN_QUARTERS) return null;
  const x = months.map((m) => index.get(m)!);
  const y = months.map((m) => target.get(m)!);
  const r = correlation(x, y);
  if (r == null) return null;
  return { r, r2: r * r, n: months.length, first: months[0], last: months[months.length - 1] };
}

/** The outside outcomes each scored pillar is compared with, as quarterly growth on quarter-end months. */
export function scoreTargets(s: Snapshots): Partial<Record<PillarKey, ScoreTarget[]>> {
  const act = (id: string): Monthly => {
    const x = s.activity.series[id];
    return x ? toMonthly(x) : new Map();
  };
  return {
    growth: [
      { id: "gdp", label: "Real GDP, q/q annualized", series: annualized(act("gdp_real"), 3) },
      { id: "gdpplus", label: "GDPplus, q/q annualized", series: act("gdpplus") },
    ],
    consumer: [{ id: "pce", label: "Real consumer spending, q/q annualized", series: annualized(quarterlyMean(act("pce_real")), 3) }],
    housing: [{ id: "resinv", label: "Real residential investment, y/y", series: yoyQuarterly(act("resinv_real")) }],
  };
}

function yoyQuarterly(levels: Monthly): Monthly {
  const out: Monthly = new Map();
  for (const [month, value] of levels) {
    const prev = levels.get(addMonths(month, -12));
    if (prev != null && prev > 0) out.set(month, (value / prev - 1) * 100);
  }
  return out;
}

/** Each scored pillar's index fit against each of its targets, from each start month. */
export function buildScorecard(
  s: Snapshots,
  {
    now = new Date(),
    periods = [...SCORE_PERIODS],
    indexOf = (key: PillarKey) => pillarIndexSince(key, s, "1960-01", now),
  }: { now?: Date; periods?: string[]; indexOf?: (key: PillarKey) => { points: { date: string; value: number }[] } } = {},
): ScoreRow[] {
  const rows: ScoreRow[] = [];
  for (const [pillar, targets] of Object.entries(scoreTargets(s)) as [PillarKey, ScoreTarget[]][]) {
    const quarterly = quarterlyMean(new Map(indexOf(pillar).points.map((p) => [p.date, p.value])));
    for (const t of targets) {
      rows.push({ pillar, target: t.id, label: t.label, periods: periods.map((from) => ({ from, fit: fitStats(quarterly, t.series, { from }) })) });
    }
  }
  return rows;
}
