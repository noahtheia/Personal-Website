// What the Signals pages read of Signals v2: the shape of data/signals-v2.json
// (scripts/v2/live-summary.ts writes it from the Stage 3 report, the frozen
// config and the live log) and the names of its members. Derived statistics
// only. Safe to import from a page: no I/O.

import { P8_MEMBER_LABELS } from "./labels.ts";
import type { LiveRecord } from "./engine.ts";
import { addMonths } from "../../regime/months.ts";
import { CALL_MONTHS, FIRST_LIVE, LIVE_ENTRIES, outcomeMonths, type LiveEntryId, type LiveState } from "./rules.ts";
import type { Month } from "../types.ts";

export type V2EntryId = 1 | 2 | 3 | 5;

/** One score of an entry: Brier skill against the base rate, as a fraction, and the net annualised Sharpe ratio. */
export type V2Score = { bss: number; netSharpe: number };

export type V2HeldOut = V2Score & {
  confirmed: boolean;
  /** Members scored, and the first and last forecast month. */
  members: number;
  months: [Month, Month];
  /** The p Holm's procedure read, and the bar it met or missed. */
  p: number;
  bar: number;
  netMaxDrawdown: number;
  /** Probability that the gross Sharpe ratio is above zero after allowing for the trials searched. */
  deflatedSharpe: number;
};

export type V2Live = {
  state: LiveState;
  /** The newest month's forecasts; null before the first run. */
  latest: {
    formation: Month;
    issuedAt: string;
    /** The base rate each probability is scored against. */
    clim: number;
    /** Highest first. */
    members: { id: string; p: number }[];
    without: string[];
  } | null;
  record: LiveRecord;
  /** Entry 3 on all 40 commodities; null for entry 2. */
  fullPanel: LiveRecord | null;
};

export type V2Entry = {
  entry: V2EntryId;
  explored: V2Score;
  heldOut: V2HeldOut;
  /** A33 (j)'s predictions, hopeful then cautious. */
  predicted: { bss: [number, number]; netSharpe: [number, number] };
  /** Entry 1 scored only from each paper's publication year on; null for the others. */
  sincePublication: (V2Score & { p: number }) | null;
  /** Null for the entries whose data have ended (1 and 5). */
  live: V2Live | null;
};

export type SignalsV2 = {
  about: string;
  /** "post hoc (A33)", the label A33 requires, and what it covers (A42 (e)). */
  label: string;
  /** The day the held-out test ran, UTC. */
  testedOn: string;
  trials: number;
  entries: V2Entry[];
  combined: { heldOutNetSharpe: number; predictedLiveNetSharpe: [number, number]; live: { bookMonths: number; netSharpe: number | null } };
};

export const V2_NAME: Readonly<Record<V2EntryId, string>> = { 1: "Anomaly momentum", 2: "Bond carry", 3: "Commodity reversal", 5: "Anomaly trend" };

export const NO_RECORD: LiveRecord = { liveMonths: 0, scoredMonths: 0, forecasts: 0, brier: null, climBrier: null, bss: null, bookMonths: 0, netSharpe: null };

export const entryOf = (v: SignalsV2, id: V2EntryId): V2Entry => {
  const e = v.entries.find((x) => x.entry === id);
  if (!e) throw new Error(`signals v2: no entry ${id}`);
  return e;
};

export const commodityLabel = (id: string): string => P8_MEMBER_LABELS[id] ?? id;

/** The month in which an entry's first forecast can be issued. */
export const firstIssue = (id: LiveEntryId): Month => addMonths(FIRST_LIVE, LIVE_ENTRIES[id].issueLag);

/** The months a live entry's newest forecast is about. */
export const covers = (id: LiveEntryId, formation: Month): [Month, Month] => outcomeMonths(LIVE_ENTRIES[id], formation);

/**
 * What a page can say of an entry's newest forecast in a given month: none
 * issued yet; current; or ended, when the months it is about are over (runs
 * were missed) and it may no longer be shown as a view.
 */
export function forecastStatus(id: LiveEntryId, live: V2Live, month: Month): "none" | "current" | "ended" {
  if (!live.latest) return "none";
  return covers(id, live.latest.formation)[1] < month ? "ended" : "current";
}

export { CALL_MONTHS };
