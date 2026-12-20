// How current each series behind the macro pages is: how long ago its latest
// period ended, against how late its source normally publishes, and whether the
// last daily fetch worked. Used by the data status page and by
// scripts/check-data.ts, which fails the daily job on a fetch that keeps failing.
// Pure: no I/O.

import type { InflationSnapshot } from "./inflation-stats.ts";
import type { Freq, SeriesSnapshot } from "./macro-series.ts";

export type DatasetKey = "us" | "global" | "activity" | "markets" | "signals" | "nowcast" | "assets" | "inflation";

export const DATASETS: { key: DatasetKey; label: string; file: string }[] = [
  { key: "us", label: "US labor, prices and housing", file: "data/macro-us.json" },
  { key: "global", label: "Global liquidity, credit and house prices", file: "data/macro-global.json" },
  { key: "activity", label: "Growth, consumer and fiscal", file: "data/macro-activity.json" },
  { key: "markets", label: "Financial conditions", file: "data/macro-markets.json" },
  { key: "signals", label: "Recession, policy, commodity and valuation inputs", file: "data/macro-signals.json" },
  { key: "nowcast", label: "GDP and inflation nowcasts", file: "data/macro-nowcast.json" },
  { key: "assets", label: "Asset returns", file: "data/macro-assets.json" },
  { key: "inflation", label: "CPI, breakevens, policy rates and unemployment", file: "data/inflation.json" },
];

export type DataSnapshots = Record<Exclude<DatasetKey, "inflation">, SeriesSnapshot> & { inflation: InflationSnapshot };

/**
 * Days after a period ends by which its figure should be out: the usual
 * publication lag plus room for a release that slips. Monthly data mostly lands
 * 3 to 7 weeks after the month; quarterly GDP and delinquencies within about
 * 4 months of the quarter.
 */
export const LIMIT_DAYS: Record<Freq, number> = { D: 10, W: 21, M: 100, Q: 160 };

/**
 * Sources that collect national figures and so run later than the rest: BIS
 * central bank assets and credit (2 to 5 months; property prices and credit
 * 2 to 3 quarters) and OECD business and consumer confidence (2 to 5 months).
 */
export const SOURCE_LIMIT_DAYS: Record<string, Partial<Record<Freq, number>>> = {
  BIS: { M: 200, Q: 300 },
  OECD: { M: 150 },
};

/** A fetch failing for this many days in a row fails the daily job. */
export const PERSISTENT_FAILURE_DAYS = 3;

/**
 * current: the last fetch worked and the latest figure is within its limit.
 * late: the last fetch worked, but the latest figure is older than the limit.
 * retrying: the last fetch failed, for less than PERSISTENT_FAILURE_DAYS.
 * failing: the fetch has failed for PERSISTENT_FAILURE_DAYS or more.
 */
export type FreshnessStatus = "current" | "late" | "retrying" | "failing";

/** Worst first. */
export const STATUS_ORDER: FreshnessStatus[] = ["failing", "retrying", "late", "current"];

export type SeriesFreshness = {
  dataset: DatasetKey;
  id: string;
  name: string;
  source: string;
  freq: Freq;
  /** Latest period on file, as stored ("2026-11", "2026-Q3", "2026-12-17"). */
  latest: string | null;
  /** Days from the end of the latest period to now; negative while the period is still under way. */
  ageDays: number | null;
  limitDays: number;
  /** When its numbers last changed. */
  changedAt: string | null;
  failure: { message: string; since: string; days: number } | null;
  status: FreshnessStatus;
};

const DAY = 86_400_000;

/** The last day of a period: "2026-11" → 30 Nov, "2026-Q3" → 30 Sep, a date → itself (UTC midnight). */
export function periodEnd(period: string): Date | null {
  let m = /^(\d{4})-Q([1-4])$/.exec(period);
  if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) * 3, 0));
  m = /^(\d{4})-(\d{2})$/.exec(period);
  if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]), 0));
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period);
  if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return null;
}

export function limitDays(source: string, freq: Freq): number {
  return SOURCE_LIMIT_DAYS[source]?.[freq] ?? LIMIT_DAYS[freq];
}

type Failure = { id: string; message: string; since?: string };

type Draft = Omit<SeriesFreshness, "ageDays" | "limitDays" | "failure" | "status">;

function assess(draft: Draft, failure: Failure | undefined, now: Date): SeriesFreshness {
  const end = draft.latest ? periodEnd(draft.latest) : null;
  const ageDays = end ? Math.floor((now.getTime() - end.getTime()) / DAY) : null;
  const limit = limitDays(draft.source, draft.freq);
  // A failure recorded before `since` was tracked counts from now, so it cannot fail the job on its first sighting.
  const since = failure?.since ?? now.toISOString();
  const failed = failure ? { message: failure.message, since, days: Math.max(0, (now.getTime() - Date.parse(since)) / DAY) } : null;
  const status: FreshnessStatus = failed
    ? failed.days >= PERSISTENT_FAILURE_DAYS
      ? "failing"
      : "retrying"
    : ageDays == null || ageDays > limit
      ? "late"
      : "current";
  return { ...draft, ageDays, limitDays: limit, failure: failed, status };
}

/** The latest official month of an unemployment market, skipping months filled by carrying a print forward. */
function lastOfficial(series: { date: string }[], carried: string[] = []): string | null {
  const skip = new Set(carried);
  for (let i = series.length - 1; i >= 0; i--) if (!skip.has(series[i].date)) return series[i].date;
  return null;
}

/** Every series behind the macro pages, worst status first, then by dataset order. */
export function dataFreshness(snaps: DataSnapshots, now: Date): SeriesFreshness[] {
  const out: SeriesFreshness[] = [];

  for (const { key } of DATASETS) {
    if (key === "inflation") continue;
    const snap = snaps[key];
    const failures = new Map((snap.failures ?? []).map((f) => [f.id, f as Failure]));
    for (const [id, s] of Object.entries(snap.series)) {
      const draft: Draft = {
        dataset: key,
        id,
        name: s.name,
        source: s.source,
        freq: s.freq,
        latest: s.points.length ? s.points[s.points.length - 1][0] : null,
        changedAt: s.retrievedAt || null,
      };
      out.push(assess(draft, failures.get(id), now));
      failures.delete(id);
    }
    // A failure for a series the snapshot has never held.
    for (const f of failures.values()) {
      out.push(assess({ dataset: key, id: f.id, name: f.id, source: "—", freq: "M", latest: null, changedAt: null }, f, now));
    }
  }

  const inf = snaps.inflation;
  const failures = new Map((inf.failures ?? []).map((f) => [f.id, f as Failure]));
  const take = (id: string) => {
    const f = failures.get(id);
    failures.delete(id);
    return f;
  };
  const beFailure = take("breakevens");
  const contribFailure = take("cpi-contrib");

  for (const m of inf.markets) {
    const draft: Draft = {
      dataset: "inflation",
      id: `cpi.${m.id}`,
      name: `CPI · ${m.name}`,
      source: m.source,
      freq: "M",
      latest: m.latest ?? m.series[m.series.length - 1]?.date ?? null,
      changedAt: m.retrievedAt || null,
    };
    out.push(assess(draft, take(m.id), now));
  }
  for (const s of inf.breakevens.series) {
    const draft: Draft = {
      dataset: "inflation",
      id: `breakeven.${s.id}`,
      name: s.name,
      source: inf.breakevens.source,
      freq: "D",
      latest: s.points[s.points.length - 1]?.date ?? null,
      changedAt: inf.breakevens.retrievedAt || null,
    };
    out.push(assess(draft, beFailure, now));
  }
  if (inf.cpiContributions) {
    const c = inf.cpiContributions;
    const headline = c.indexes.headline;
    const draft: Draft = {
      dataset: "inflation",
      id: "cpi-contrib",
      name: "US CPI components",
      source: c.source,
      freq: "M",
      latest: headline[headline.length - 1]?.date ?? null,
      changedAt: c.retrievedAt || null,
    };
    out.push(assess(draft, contribFailure, now));
  }
  for (const m of inf.policyRates?.markets ?? []) {
    const draft: Draft = {
      dataset: "inflation",
      id: `policy.${m.id}`,
      name: `Policy rate · ${m.name}`,
      source: m.source,
      freq: "M",
      latest: m.series[m.series.length - 1]?.date ?? null,
      changedAt: inf.policyRates?.retrievedAt || null,
    };
    out.push(assess(draft, undefined, now));
  }
  for (const m of inf.unemployment?.markets ?? []) {
    const draft: Draft = {
      dataset: "inflation",
      id: `unemployment.${m.id}`,
      name: `Unemployment · ${m.name}`,
      source: m.source,
      freq: "M",
      latest: lastOfficial(m.series, m.carriedForwardDates),
      changedAt: m.retrievedAt || null,
    };
    out.push(assess(draft, take(`unemployment.${m.id}`), now));
  }
  // Failures of a whole source (OECD, BLS, ...) that the markets above do not already show.
  for (const f of failures.values()) {
    out.push(assess({ dataset: "inflation", id: f.id, name: `${f.id} fetch`, source: "—", freq: "M", latest: null, changedAt: null }, f, now));
  }

  const rank = (s: FreshnessStatus) => STATUS_ORDER.indexOf(s);
  const datasetRank = (d: DatasetKey) => DATASETS.findIndex((x) => x.key === d);
  return out
    .map((row, i) => ({ row, i }))
    .sort((a, b) => rank(a.row.status) - rank(b.row.status) || datasetRank(a.row.dataset) - datasetRank(b.row.dataset) || a.i - b.i)
    .map(({ row }) => row);
}

export function statusCounts(rows: SeriesFreshness[]): Record<FreshnessStatus, number> {
  const counts: Record<FreshnessStatus, number> = { failing: 0, retrying: 0, late: 0, current: 0 };
  for (const r of rows) counts[r.status] += 1;
  return counts;
}

/** Days past the limit (positive when late), for ordering late series. */
export function overdueDays(row: SeriesFreshness): number {
  return row.ageDays == null ? Infinity : row.ageDays - row.limitDays;
}

/** Series that need a look, worst first: failing fetches by how long they have failed, late series by how late. */
export function needsAttention(rows: SeriesFreshness[]): SeriesFreshness[] {
  const rank = (s: FreshnessStatus) => STATUS_ORDER.indexOf(s);
  return rows
    .filter((r) => r.status !== "current")
    .sort(
      (a, b) =>
        rank(a.status) - rank(b.status) ||
        (b.failure?.days ?? 0) - (a.failure?.days ?? 0) ||
        overdueDays(b) - overdueDays(a),
    );
}

export type SourceSummary = {
  source: string;
  total: number;
  counts: Record<FreshnessStatus, number>;
  /** Median days since the latest period ended, across the source's series. */
  medianAgeDays: number | null;
};

/** One row per source, the ones with problems first, then the largest. */
export function bySource(rows: SeriesFreshness[]): SourceSummary[] {
  const groups = new Map<string, SeriesFreshness[]>();
  for (const r of rows) groups.set(r.source, [...(groups.get(r.source) ?? []), r]);
  const out: SourceSummary[] = [...groups.entries()].map(([source, list]) => {
    const ages = list.map((r) => r.ageDays).filter((a): a is number => a != null).sort((a, b) => a - b);
    return {
      source,
      total: list.length,
      counts: statusCounts(list),
      medianAgeDays: ages.length ? ages[Math.floor((ages.length - 1) / 2)] : null,
    };
  });
  const problems = (s: SourceSummary) => s.total - s.counts.current;
  return out.sort((a, b) => Number(problems(b) > 0) - Number(problems(a) > 0) || b.total - a.total || a.source.localeCompare(b.source));
}

/**
 * Carry each failure's first sighting forward from the previous snapshot, so
 * `since` says how long a source has been failing. A series that recovered and
 * then failed again starts over.
 */
export function withSince<T extends { id: string; message: string }>(
  failures: T[],
  previous: { id: string; since?: string }[] | undefined,
  now: string,
): (T & { since: string })[] {
  const before = new Map((previous ?? []).map((f) => [f.id, f.since ?? now]));
  return failures.map((f) => ({ ...f, since: before.get(f.id) ?? now }));
}
