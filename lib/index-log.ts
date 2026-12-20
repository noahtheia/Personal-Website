// A running log of each pillar index's latest reading, kept by the daily
// workflow (scripts/log-index-readings.ts), so the site can show how much a
// month's first reading moved once later releases and revisions came in. The
// log holds only readings the site actually showed; it is never backfilled
// with simulated ones.

import type { Monthly } from "./macro-series.ts";

export type IndexLogEntry = {
  /** Day the reading was logged, "YYYY-MM-DD". */
  logged: string;
  /** The index month the reading is for, "YYYY-MM". */
  month: string;
  value: number;
};

export type IndexLog = {
  about: string;
  /** Entries by pillar key, oldest first. */
  readings: Record<string, IndexLogEntry[]>;
};

export const INDEX_LOG_ABOUT =
  "Each pillar index's latest reading, appended by the daily workflow when the month or the value changes. Used to measure how far first readings are revised.";

export function emptyIndexLog(): IndexLog {
  return { about: INDEX_LOG_ABOUT, readings: {} };
}

/**
 * Appends each pillar's latest reading for `logged`, skipping one that matches
 * the pillar's last entry (same month and value) and pillars with no reading.
 * Returns a new log and how many entries were added.
 */
export function appendReadings(
  log: IndexLog,
  logged: string,
  latest: Record<string, { date: string; value: number } | null | undefined>,
): { log: IndexLog; added: number } {
  const readings: Record<string, IndexLogEntry[]> = {};
  for (const [key, entries] of Object.entries(log.readings)) readings[key] = [...entries];
  let added = 0;
  for (const [key, reading] of Object.entries(latest)) {
    if (!reading) continue;
    const entries = (readings[key] ??= []);
    const last = entries[entries.length - 1];
    if (last && last.month === reading.date && last.value === reading.value) continue;
    entries.push({ logged, month: reading.date, value: reading.value });
    added++;
  }
  return { log: { about: log.about || INDEX_LOG_ABOUT, readings }, added };
}

/** The first logged reading for each month, with the day it was logged. */
export function firstReadings(entries: IndexLogEntry[]): Map<string, { logged: string; value: number }> {
  const out = new Map<string, { logged: string; value: number }>();
  for (const e of entries) if (!out.has(e.month)) out.set(e.month, { logged: e.logged, value: e.value });
  return out;
}

export type RevisionStats = {
  /** Months compared: logged first readings of months the index has since moved past. */
  months: number;
  /** Mean of the current reading less the first, index points. */
  mean: number;
  /** Root mean square of the same, index points. */
  rms: number;
  /** The month revised most, either way. */
  largest: { month: string; first: number; now: number };
};

/**
 * How far first readings have moved, comparing each month's first logged
 * reading with the index's current value for that month. Only months before
 * the index's latest month count, since the latest is still a first reading.
 * Null with fewer than `minMonths` such months.
 */
export function revisionStats(entries: IndexLogEntry[], current: Monthly, { minMonths = 3 } = {}): RevisionStats | null {
  const latest = [...current.keys()].sort().pop();
  if (!latest) return null;
  const diffs: { month: string; first: number; now: number; d: number }[] = [];
  for (const [month, first] of firstReadings(entries)) {
    const now = current.get(month);
    if (month >= latest || now == null) continue;
    diffs.push({ month, first: first.value, now, d: now - first.value });
  }
  if (diffs.length < minMonths) return null;
  const mean = diffs.reduce((a, x) => a + x.d, 0) / diffs.length;
  const rms = Math.sqrt(diffs.reduce((a, x) => a + x.d * x.d, 0) / diffs.length);
  const top = diffs.reduce((a, x) => (Math.abs(x.d) > Math.abs(a.d) ? x : a));
  return { months: diffs.length, mean, rms, largest: { month: top.month, first: top.first, now: top.now } };
}

/** The first day in the log, across pillars. */
export function logStart(log: IndexLog): string | null {
  const days = Object.values(log.readings).flatMap((e) => (e.length ? [e[0].logged] : []));
  return days.sort()[0] ?? null;
}
