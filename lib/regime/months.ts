// Month arithmetic and series alignment for the regime engine. Pure.

import type { Month, MonthlySeries } from "./types.ts";

function parse(m: Month): number {
  const y = Number(m.slice(0, 4));
  const mo = Number(m.slice(5, 7));
  if (!Number.isInteger(y) || !Number.isInteger(mo) || mo < 1 || mo > 12 || m.length !== 7 || m[4] !== "-") {
    throw new Error(`bad month: ${m}`);
  }
  return y * 12 + (mo - 1);
}

function format(n: number): Month {
  const y = Math.floor(n / 12);
  const mo = n - y * 12 + 1;
  return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}`;
}

/** m shifted by k months. */
export function addMonths(m: Month, k: number): Month {
  return format(parse(m) + k);
}

/** Months from a to b (b − a). */
export function monthDiff(a: Month, b: Month): number {
  return parse(b) - parse(a);
}

/** Every month from a to b inclusive (empty when b < a). */
export function monthRange(a: Month, b: Month): Month[] {
  const out: Month[] = [];
  for (let n = parse(a), end = parse(b); n <= end; n++) out.push(format(n));
  return out;
}

/** Last calendar day of the month, "YYYY-MM-DD". */
export function lastDay(m: Month): string {
  const n = parse(m) + 1;
  const d = new Date(Date.UTC(Math.floor(n / 12), n % 12, 0));
  return d.toISOString().slice(0, 10);
}

/** Month of a "YYYY-MM-DD" (or longer ISO) date. */
export function monthOf(date: string): Month {
  return date.slice(0, 7);
}

/** Value of the series at m; NaN outside its span. */
export function at(s: MonthlySeries, m: Month): number {
  const i = monthDiff(s.start, m);
  return i >= 0 && i < s.values.length ? s.values[i] : NaN;
}

/** Last month of the series (its start when empty). */
export function endOf(s: MonthlySeries): Month {
  return addMonths(s.start, Math.max(0, s.values.length - 1));
}

/** Last month with a finite value, or null. */
export function lastValid(s: MonthlySeries): Month | null {
  for (let i = s.values.length - 1; i >= 0; i--) if (Number.isFinite(s.values[i])) return addMonths(s.start, i);
  return null;
}

/** Contiguous series from a month → value map; gaps become NaN. */
export function seriesFrom(map: Map<Month, number> | Record<Month, number>): MonthlySeries {
  const entries = map instanceof Map ? [...map.entries()] : Object.entries(map);
  if (!entries.length) return { start: "1900-01", values: [] };
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const start = entries[0][0];
  const values = new Array<number>(monthDiff(start, entries[entries.length - 1][0]) + 1).fill(NaN);
  for (const [m, v] of entries) values[monthDiff(start, m)] = v;
  return { start, values };
}

/** The series restricted to [a, b], padded with NaN outside its span. */
export function slice(s: MonthlySeries, a: Month, b: Month): MonthlySeries {
  return { start: a, values: monthRange(a, b).map((m) => at(s, m)) };
}

/** Each series' values over [a, b], one row per series. */
export function align(series: MonthlySeries[], a: Month, b: Month): number[][] {
  return series.map((s) => slice(s, a, b).values);
}
