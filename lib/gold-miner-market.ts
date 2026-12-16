// Implied free cash flow yield over time for the gold miners.
//
// For each past trading day: today's model cash flows (mine plans, costs and
// balance sheets as researched now), run at that day's gold price, over that
// day's market value (close in US dollars x shares outstanding then). The
// median across a group of companies is the index.
//
// So the history shows how the market's pricing of today's estimates moved
// with share prices and gold, not what the model would have said at the time.
//
// Pure functions over data/gold-miner-daily.json (written by
// scripts/fetch-miner-daily.ts); the model itself is passed in as a function.

export type DailyCompany = {
  symbol: string;
  /** Currency of the quote line. */
  currency: string;
  /** Close in US dollars on each calendar date, carried over exchange holidays; null before listing. */
  closeUsd: (number | null)[];
  /** Reported shares outstanding in millions, [date, shares], oldest first. Empty when none are reported. */
  shares: [string, number][];
};

export type MinerDaily = {
  retrievedAt: string;
  source: string;
  /** Trading days of COMEX gold, oldest first. */
  dates: string[];
  /** Gold close (US$/oz) on each date. */
  gold: number[];
  companies: Record<string, DailyCompany>;
};

// ---------------------------------------------------------------------------
// Calendar and share counts
// ---------------------------------------------------------------------------

const dayNumber = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000;

/**
 * Align dated bars to a calendar: each date takes the latest bar on or before
 * it, if that bar is at most `maxGapDays` old (exchange holidays), else null.
 */
export function alignToDates(dates: string[], bars: [string, number][], maxGapDays = 7): (number | null)[] {
  const sorted = [...bars].sort(([a], [b]) => a.localeCompare(b));
  let j = 0;
  let last: [string, number] | null = null;
  return dates.map((d) => {
    while (j < sorted.length && sorted[j][0] <= d) last = sorted[j++];
    return last && dayNumber(d) - dayNumber(last[0]) <= maxGapDays ? last[1] : null;
  });
}

/**
 * Past share counts above this multiple of the latest are taken to be from
 * before a consolidation the series was not adjusted for (prices are), and
 * dropped: share counts rarely fall by much otherwise.
 */
export const MAX_PAST_SHARES = 1.25;

/**
 * Shares outstanding on each date as a multiple of the latest report: the
 * latest report on or before the date (the first report for earlier dates),
 * over the most recent one. All ones when nothing is reported.
 */
export function shareScale(dates: string[], reports: [string, number][]): number[] {
  const valid = reports.filter(([, v]) => v > 0).sort(([a], [b]) => a.localeCompare(b));
  if (!valid.length) return dates.map(() => 1);
  const latest = valid[valid.length - 1][1];
  const sorted = valid.filter(([, v]) => v <= latest * MAX_PAST_SHARES);
  let j = 0;
  return dates.map((d) => {
    while (j + 1 < sorted.length && sorted[j + 1][0] <= d) j++;
    return sorted[j][1] / latest;
  });
}

/**
 * A company counts from the first day it had at least this share of today's
 * shares: before a merger or a transforming raise, today's mine plans belong
 * to a different company.
 */
export const MIN_SHARE_SCALE = 0.5;

/** Market value (US$ millions) on each date: close x today's shares x the share scale; null outside the comparable period. */
export function marketCaps(closeUsd: (number | null)[], scale: number[], sharesM: number): (number | null)[] {
  return closeUsd.map((c, i) => (c != null && c > 0 && scale[i] >= MIN_SHARE_SCALE ? c * sharesM * scale[i] : null));
}

// ---------------------------------------------------------------------------
// Horizons
// ---------------------------------------------------------------------------

/** Next twelve months, then fixed calendar years. */
export const HORIZONS = ["NTM", "2027", "2028", "2029", "2030"] as const;
export type Horizon = (typeof HORIZONS)[number];
/** NTM cash flow with gold held at today's price, so only share prices move the line. */
export const FIXED_GOLD = "NTM@today";
export type LineKey = Horizon | typeof FIXED_GOLD;
export const LINE_KEYS: LineKey[] = [...HORIZONS, FIXED_GOLD];

/** Share of the calendar year gone by the close of `date`. */
export function yearFraction(date: string): number {
  const y = Number(date.slice(0, 4));
  const start = Date.UTC(y, 0, 1) / 86400000;
  const days = (Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / 86400000;
  return (dayNumber(date) - start + 1) / days;
}

/** Cash flow over the twelve months after `date`: the rest of this year and the same share of next year. */
export function ntm(fcf: (year: number) => number | null, date: string): number | null {
  const y = Number(date.slice(0, 4));
  const a = fcf(y);
  const b = fcf(y + 1);
  if (a == null || b == null) return null;
  const f = yearFraction(date);
  return (1 - f) * a + f * b;
}

/** Piecewise-linear lookup on an ascending grid, held flat beyond its ends. */
export function interpolate(xs: number[], ys: number[], x: number): number {
  if (!xs.length) return NaN;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const t = (x - xs[lo]) / (xs[hi] - xs[lo]);
  return ys[lo] + t * (ys[hi] - ys[lo]);
}

/** Gold prices on a round step covering every value given. */
export function goldGrid(values: number[], step = 25): number[] {
  const lo = Math.floor(Math.min(...values) / step) * step;
  const hi = Math.ceil(Math.max(...values) / step) * step;
  const out: number[] = [];
  for (let g = lo; g <= hi + step / 2; g += step) out.push(g);
  return out;
}

// ---------------------------------------------------------------------------
// The index
// ---------------------------------------------------------------------------

function middle(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export type IndexCompany = {
  slug: string;
  /** Groups the company counts in, e.g. ["All", "Junior", "TSX"]. */
  groups: string[];
  /** Market value in US$ millions on each calendar date; null when not trading. */
  marketCap: (number | null)[];
  /** Model free cash flow (US$ millions) for a calendar year at a gold price. */
  fcf: (gold: number, year: number) => number | null;
};

export type YieldHistory = {
  dates: string[];
  gold: number[];
  todayGold: number;
  /**
   * Per group: the median yield in basis points on each date for each line,
   * and how many companies the median covers, run-length encoded as
   * [first date index, count] pairs.
   */
  groups: Record<string, { n: [number, number][]; lines: Record<LineKey, (number | null)[]> }>;
};

/** Run-length encode a series of counts as [index, value] at each change. */
export function runLength(values: number[]): [number, number][] {
  const out: [number, number][] = [];
  values.forEach((v, i) => {
    if (!out.length || out[out.length - 1][1] !== v) out.push([i, v]);
  });
  return out;
}

/** The count in force at date index `i`. */
export function countAt(runs: [number, number][], i: number): number {
  let n = 0;
  for (const [start, v] of runs) {
    if (start > i) break;
    n = v;
  }
  return n;
}

/** Median implied free cash flow yield per group, line and date. */
export function yieldHistory(dates: string[], gold: number[], todayGold: number, companies: IndexCompany[]): YieldHistory {
  const groupNames = [...new Set(companies.flatMap((c) => c.groups))];
  const groups: YieldHistory["groups"] = {};
  for (const name of groupNames) {
    const members = companies.filter((c) => c.groups.includes(name));
    const lines = Object.fromEntries(LINE_KEYS.map((k) => [k, [] as (number | null)[]])) as Record<LineKey, (number | null)[]>;
    const counts: number[] = [];
    dates.forEach((date, i) => {
      const g = gold[i];
      const trading = members.filter((c) => (c.marketCap[i] ?? 0) > 0);
      counts.push(trading.length);
      for (const key of LINE_KEYS) {
        const values: number[] = [];
        for (const c of trading) {
          const atGold = key === FIXED_GOLD ? todayGold : g;
          const cash = key === "NTM" || key === FIXED_GOLD ? ntm((y) => c.fcf(atGold, y), date) : c.fcf(atGold, Number(key));
          if (cash != null) values.push(cash / c.marketCap[i]!);
        }
        const m = middle(values);
        lines[key].push(m == null ? null : Math.round(m * 10000));
      }
    });
    groups[name] = { n: runLength(counts), lines };
  }
  return { dates, gold, todayGold, groups };
}
