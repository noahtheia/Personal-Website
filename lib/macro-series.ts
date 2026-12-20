// Series store and time-series math shared by the macro trackers (housing,
// labor, inflation, liquidity) and their composite indexes. Pure: no I/O.
//
// A snapshot file (data/macro-us.json, data/macro-global.json) is a flat
// record of series keyed by id. Dates are "YYYY-MM" (monthly), "YYYY-Qn"
// (quarterly) or "YYYY-MM-DD" (weekly or daily).

export type Freq = "D" | "W" | "M" | "Q";
export type SeriesPoint = [string, number];

export type StoredSeries = {
  name: string;
  source: string;
  sourceUrl: string;
  detail: string;
  unit: string;
  freq: Freq;
  retrievedAt: string;
  points: SeriesPoint[];
};

export type SeriesSnapshot = {
  generatedAt: string;
  series: Record<string, StoredSeries>;
  /** The latest run's failures; `since` is when each was first seen failing in a row. */
  failures?: { id: string; message: string; since?: string }[];
};

/** A monthly series as an ordered map of "YYYY-MM" to value. */
export type Monthly = Map<string, number>;

export function roundTo(n: number, places = 2): number {
  const f = 10 ** places;
  return Math.round((n + Number.EPSILON) * f) / f;
}

export function addMonths(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthsBetween(a: string, b: string): number {
  const [ya, ma] = a.split("-").map(Number);
  const [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

/** Last month of a quarter: "2026-Q2" → "2026-06". */
export function quarterEndMonth(quarter: string): string {
  const match = /^(\d{4})-Q([1-4])$/.exec(quarter);
  if (!match) throw new Error(`Bad quarter ${quarter}`);
  return `${match[1]}-${String(Number(match[2]) * 3).padStart(2, "0")}`;
}

export function quarterOfMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
}

function sortedEntries(map: Monthly): [string, number][] {
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function fromEntries(entries: [string, number][]): Monthly {
  return new Map(entries.sort((a, b) => a[0].localeCompare(b[0])));
}

/**
 * Any stored series as monthly values. Weekly and daily points average within
 * the month (`how: "mean"`) or take the month's last print (`how: "last"`, for
 * stocks such as a balance sheet). A quarterly print lands on its quarter's
 * last month.
 */
export function toMonthly(series: Pick<StoredSeries, "freq" | "points">, how: "mean" | "last" = "mean"): Monthly {
  if (series.freq === "M") return fromEntries(series.points.map(([d, v]) => [d, v]));
  if (series.freq === "Q") return fromEntries(series.points.map(([d, v]) => [quarterEndMonth(d), v]));
  const buckets = new Map<string, { sum: number; n: number; last: number; lastDate: string }>();
  for (const [date, value] of series.points) {
    const month = date.slice(0, 7);
    const b = buckets.get(month) ?? { sum: 0, n: 0, last: value, lastDate: "" };
    b.sum += value;
    b.n += 1;
    if (date >= b.lastDate) {
      b.last = value;
      b.lastDate = date;
    }
    buckets.set(month, b);
  }
  return fromEntries([...buckets.entries()].map(([m, b]) => [m, how === "last" ? b.last : b.sum / b.n]));
}

/** Percent change over `lag` months (12 = year over year). */
export function pctChange(map: Monthly, lag = 12): Monthly {
  const out: [string, number][] = [];
  for (const [date, value] of sortedEntries(map)) {
    const prev = map.get(addMonths(date, -lag));
    if (prev == null || prev === 0) continue;
    const v = (value / prev - 1) * 100;
    if (Number.isFinite(v)) out.push([date, v]);
  }
  return fromEntries(out);
}

/** Compound annualized percent change over `months` (3 = three-month annualized). */
export function annualized(map: Monthly, months = 3): Monthly {
  const out: [string, number][] = [];
  for (const [date, value] of sortedEntries(map)) {
    const prev = map.get(addMonths(date, -months));
    if (prev == null || prev <= 0 || value <= 0) continue;
    const v = (Math.pow(value / prev, 12 / months) - 1) * 100;
    if (Number.isFinite(v)) out.push([date, v]);
  }
  return fromEntries(out);
}

/** Difference over `lag` months, in the series' own units. */
export function diff(map: Monthly, lag = 1): Monthly {
  const out: [string, number][] = [];
  for (const [date, value] of sortedEntries(map)) {
    const prev = map.get(addMonths(date, -lag));
    if (prev == null) continue;
    out.push([date, value - prev]);
  }
  return fromEntries(out);
}

/** Trailing mean over `window` consecutive months; a month with a gap in its window is skipped. */
export function rollingMean(map: Monthly, window = 3): Monthly {
  const out: [string, number][] = [];
  for (const [date] of sortedEntries(map)) {
    let sum = 0;
    let ok = true;
    for (let k = 0; k < window; k++) {
      const v = map.get(addMonths(date, -k));
      if (v == null) {
        ok = false;
        break;
      }
      sum += v;
    }
    if (ok) out.push([date, sum / window]);
  }
  return fromEntries(out);
}

/** a / b × scale on months both have. */
export function ratio(a: Monthly, b: Monthly, scale = 1): Monthly {
  const out: [string, number][] = [];
  for (const [date, value] of a) {
    const d = b.get(date);
    if (d == null || d === 0) continue;
    out.push([date, (value / d) * scale]);
  }
  return fromEntries(out);
}

/** Sum of several monthly series on the months all of them have. */
export function sumAligned(parts: Monthly[]): Monthly {
  if (!parts.length) return new Map();
  const out: [string, number][] = [];
  for (const [date] of parts[0]) {
    let sum = 0;
    let ok = true;
    for (const part of parts) {
      const v = part.get(date);
      if (v == null) {
        ok = false;
        break;
      }
      sum += v;
    }
    if (ok) out.push([date, sum]);
  }
  return fromEntries(out);
}

/**
 * Fills a one-month hole between two prints with their geometric mean, for use
 * as a deflator only (BLS published no CPI for October 2025).
 */
export function bridgeGaps(map: Monthly): Monthly {
  const out: Monthly = new Map(map);
  for (const [date, value] of map) {
    const gap = addMonths(date, 1);
    const next = map.get(addMonths(date, 2));
    if (!map.has(gap) && next != null && value > 0 && next > 0) out.set(gap, Math.sqrt(value * next));
  }
  return fromEntries([...out]);
}

/**
 * A longer history for `recent` from an older, related level series: months
 * before `recent` starts take `older` rescaled to meet `recent` at its first
 * month, so growth rates before the join are the older series' own. Months
 * `recent` has are left as they are. Returns `recent` unchanged when `older`
 * has no print in `recent`'s first month.
 */
export function chainSplice(recent: Monthly, older: Monthly): Monthly {
  const entries = sortedEntries(recent);
  if (!entries.length) return new Map(older);
  const [join, value] = entries[0];
  const base = older.get(join);
  if (base == null || base === 0) return new Map(recent);
  const scale = value / base;
  const out: [string, number][] = [...entries];
  for (const [date, v] of older) if (date < join) out.push([date, v * scale]);
  return fromEntries(out);
}

/**
 * `levels` carried on past its last month by the percent changes in `changes`
 * (a nowcast of month-over-month inflation, say), one month at a time until
 * `changes` has no figure for the next month.
 */
export function extendByChange(levels: Monthly, changes: Monthly): Monthly {
  const out = new Map(levels);
  const last = lastEntry(levels);
  if (!last) return out;
  let [month, level] = last;
  for (let c = changes.get(addMonths(month, 1)); c != null; c = changes.get(addMonths(month, 1))) {
    month = addMonths(month, 1);
    level *= 1 + c / 100;
    out.set(month, level);
  }
  return out;
}

/** a − b on months both have (a yield spread, say). */
export function spread(a: Monthly, b: Monthly): Monthly {
  const out: [string, number][] = [];
  for (const [date, value] of a) {
    const d = b.get(date);
    if (d != null) out.push([date, value - d]);
  }
  return fromEntries(out);
}

/** Percent below the highest value of the trailing `months` months (this month included); 0 at a new high. */
export function drawdown(map: Monthly, months = 12): Monthly {
  const out: [string, number][] = [];
  for (const [date, value] of sortedEntries(map)) {
    let high = value;
    for (let k = 1; k < months; k++) {
      const v = map.get(addMonths(date, -k));
      if (v != null && v > high) high = v;
    }
    out.push([date, (value / high - 1) * 100]);
  }
  return fromEntries(out);
}

/**
 * A quarterly series (on quarter-end months) read for each month of `months`:
 * the month's own quarter when published, else the latest earlier quarter no
 * more than `maxCarry` months back. Puts a monthly flow over quarterly GDP.
 */
export function quarterlyFor(quarterly: Monthly, months: Iterable<string>, maxCarry = 6): Monthly {
  const out: [string, number][] = [];
  for (const month of months) {
    const own = quarterly.get(quarterEndMonth(quarterOfMonth(month)));
    if (own != null) {
      out.push([month, own]);
      continue;
    }
    for (let k = 0; k <= maxCarry; k++) {
      const v = quarterly.get(addMonths(month, -k));
      if (v != null) {
        out.push([month, v]);
        break;
      }
    }
  }
  return fromEntries(out);
}

export function lastEntry(map: Monthly): [string, number] | null {
  let best: [string, number] | null = null;
  for (const entry of map) if (!best || entry[0] > best[0]) best = entry;
  return best;
}

export function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Robust z-score of `value` against `history`: distance from the median in
 * units of the scaled median absolute deviation (1.4826 × MAD, which equals
 * the standard deviation for normal data). One extreme stretch, such as the
 * 2020 lockdown months, barely moves it, where it would swamp a standard
 * deviation for the following decade. Falls back to the standard deviation
 * when more than half the history is identical (MAD of zero).
 */
export function robustZ(value: number, history: number[]): number | null {
  if (history.length < 2) return null;
  const med = median(history);
  const mad = median(history.map((x) => Math.abs(x - med))) * 1.4826;
  if (mad > 1e-9) return (value - med) / mad;
  const mean = history.reduce((a, b) => a + b, 0) / history.length;
  const sd = Math.sqrt(history.reduce((a, b) => a + (b - mean) ** 2, 0) / (history.length - 1));
  return sd > 1e-9 ? (value - mean) / sd : null;
}

/** Share of `history` at or below `value`, 0–100. */
export function percentileRank(value: number, history: number[]): number | null {
  if (!history.length) return null;
  let below = 0;
  for (const x of history) if (x <= value) below += 1;
  return (below / history.length) * 100;
}

/** Values in the `months` before `anchor` (exclusive). */
export function trailing(map: Monthly, anchor: string, months: number): number[] {
  const start = addMonths(anchor, -months);
  const out: number[] = [];
  for (const [date, value] of map) if (date >= start && date < anchor) out.push(value);
  return out;
}

export const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function monthLabel(ym: string, long = false): string {
  const [y, m] = ym.split("-").map(Number);
  return long ? `${MONTH_SHORT[m - 1]} ${y}` : `${MONTH_SHORT[m - 1]} ${String(y).slice(2)}`;
}

export function dayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTH_SHORT[m - 1]} ${y}`;
}

/** "2026-Q2" → "Q2 2026"; "2026-11" → "Nov 2026"; a day → "17 Dec 2026". */
export function periodLabel(date: string): string {
  if (/^\d{4}-Q[1-4]$/.test(date)) return `${date.slice(5)} ${date.slice(0, 4)}`;
  if (/^\d{4}-\d{2}$/.test(date)) return monthLabel(date, true);
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return dayLabel(date);
  return date;
}
