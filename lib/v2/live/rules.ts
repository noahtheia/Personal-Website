// What the Signals v2 live log runs and when (research/v2/PROTOCOL.md
// amendments A33 (i) and (j), A35 and A41): the two entries that can have a
// live forecast, the days on which an attempt is due, and the state rules.
// Pure; no I/O.

import { addMonths, lastDay } from "../../regime/months.ts";
import type { Month } from "../types.ts";

/** The first formation month after the freeze of 2026-12 (A38 (d)). */
export const FIRST_LIVE: Month = "2027-01";

export type LiveEntryId = 2 | 3;
export type LiveEntry = {
  entry: LiveEntryId;
  panel: "P8" | "P13";
  signal: string;
  h: number;
  /** Months between formation and the first outcome month. */
  gap: number;
  /** The scale at the trade of month m reads 60 months of returns to m − scaleLag (A27); null: to the last month whose return is fixed (P8, A35 (d)). */
  scaleLag: number | null;
  costBp: number;
  /** The forecast for t is issued, and the month's trade made, in month t + issueLag. */
  issueLag: number;
  /** Last month of the exploration calendar (A35 (a)). */
  exploredTo: Month;
  /** Whether Stage 3 confirmed it; an entry it did not confirm is never a call (A33 (j) 1). */
  confirmed: boolean;
};

/** Entries 2 and 3 of research/v2/config-v2.json (rules.test.ts checks they agree). */
export const LIVE_ENTRIES: Readonly<Record<LiveEntryId, LiveEntry>> = {
  2: { entry: 2, panel: "P13", signal: "carry", h: 3, gap: 3, scaleLag: 2, costBp: 20, issueLag: 2, exploredTo: "2026-11", confirmed: false },
  3: { entry: 3, panel: "P8", signal: "rev_12_60", h: 3, gap: 1, scaleLag: null, costBp: 20, issueLag: 1, exploredTo: "2026-10", confirmed: true },
};

/** The months a forecast formed at t is about: t + gap + 1 .. t + gap + h. */
export const outcomeMonths = (e: Pick<LiveEntry, "h" | "gap">, t: Month): [Month, Month] => [addMonths(t, e.gap + 1), addMonths(t, e.gap + e.h)];

/** The last month in which the forecast for t can be issued. */
export const deadlineMonth = (e: Pick<LiveEntry, "issueLag">, t: Month): Month => addMonths(t, e.issueLag);

const centralDate = (now: Date): string => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

export type Attempt = { entry: LiveEntryId; formation: Month; /** The UTC date. */ date: string; /** The deadline month's last day: entry 2's attempt is then the run whatever it gets. */ lastDay: boolean };

/** What the log says of an entry's earlier attempts. */
export type AttemptRecord = { entry: LiveEntryId; formation: Month; at: string; run: unknown };

/**
 * The attempt due for an entry now, or null (A35 (b) and (c), A41 (b)): at most
 * one a UTC day, none once the month has its run, none from 23:00 UTC on the
 * deadline's last day. Entry 3: any day of t + 1. Entry 2: the last three days
 * of t + 2, from 12:00 to 23:00 UTC, when the UTC and US Central dates agree.
 */
export function dueAttempt(e: LiveEntry, now: Date, log: readonly AttemptRecord[]): Attempt | null {
  const iso = now.toISOString();
  const date = iso.slice(0, 10);
  const month = iso.slice(0, 7);
  const hour = now.getUTCHours();
  const formation = addMonths(month, -e.issueLag);
  if (formation < FIRST_LIVE) return null;
  const mine = log.filter((l) => l.entry === e.entry && l.formation === formation);
  if (mine.some((l) => l.run !== null || l.at.slice(0, 10) === date)) return null;
  const last = lastDay(month);
  if (date === last && hour >= 23) return null;
  if (e.entry === 2) {
    if (Number(last.slice(8)) - Number(date.slice(8)) > 2) return null;
    if (hour < 12 || hour >= 23 || centralDate(now) !== date) return null;
  }
  return { entry: e.entry, formation, date, lastDay: date === last };
}

/** Both entries' due attempts, entry 3 first. */
export const dueAttempts = (now: Date, log: readonly AttemptRecord[]): Attempt[] =>
  ([3, 2] as const).flatMap((id) => {
    const a = dueAttempt(LIVE_ENTRIES[id], now, log);
    return a ? [a] : [];
  });

export const CALL_MONTHS = 36;
export type LiveState = "tilt" | "call" | "withdrawn" | "not confirmed at Stage 3";

/**
 * An entry's state after a run (section 6; A33 (j) 1 to 3; A41 (g)). A number
 * that does not exist yet (null) meets neither the call nor the withdrawal
 * rule. Withdrawal is final.
 */
export function stateAfter(e: Pick<LiveEntry, "confirmed">, before: LiveState | null, r: { liveMonths: number; bss: number | null; netSharpe: number | null }): LiveState {
  if (before === "withdrawn") return before;
  const enough = r.liveMonths >= CALL_MONTHS && r.bss !== null && r.netSharpe !== null;
  if (enough && r.bss! <= 0 && r.netSharpe! <= 0) return "withdrawn";
  if (!e.confirmed) return "not confirmed at Stage 3";
  return enough && r.bss! > 0 && r.netSharpe! > 0 ? "call" : "tilt";
}
