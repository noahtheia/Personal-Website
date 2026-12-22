// How current the regime engine's official month is, and how long the release
// calendar behind its "what would change it" dates still runs. Pure; the
// freshness check (scripts/check-data.ts) supplies the inputs.
//
// Decision month D becomes official once its month-end market data and the
// macro releases for D−1 are in, which happens in the first days of D+1. The
// engine is late once the 7th of a month passes without the previous month
// official, and failing once it has been late for PERSISTENT_FAILURE_DAYS.

import { PERSISTENT_FAILURE_DAYS } from "./data-status.ts";

export type RegimeFreshnessStatus = "current" | "late" | "failing" | "missing";

export type RegimeFreshness = {
  status: RegimeFreshnessStatus;
  /** Official decision month on file ("YYYY-MM"), or null when there is no output. */
  decisionMonth: string | null;
  /** Latest decision month that should be official by now. */
  expected: string;
  /** Days since the engine became late (0 when current). */
  lateDays: number;
  message: string;
};

/** Days of the month by which the previous month should be official. */
export const OFFICIAL_BY_DAY = 7;
/** The release calendar warns when any list ends within this many days. */
export const CALENDAR_WARN_DAYS = 60;

const DAY_MS = 86_400_000;

function monthIndex(m: string): number {
  return Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
}

function monthLabel(n: number): string {
  const y = Math.floor(n / 12);
  return `${y}-${String(n - y * 12 + 1).padStart(2, "0")}`;
}

/** The 8th (day after OFFICIAL_BY_DAY) of month index n, UTC. */
function dueAfter(n: number): number {
  return Date.UTC(Math.floor(n / 12), n % 12, OFFICIAL_BY_DAY + 1);
}

export function regimeFreshness(
  now: Date,
  output: { decisionMonth: string; officialHeld?: boolean; staleInputs?: { id: string; expected: string; last: string }[] } | null,
): RegimeFreshness {
  const current = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const expectedIdx = now.getUTCDate() > OFFICIAL_BY_DAY ? current - 1 : current - 2;
  const expected = monthLabel(expectedIdx);
  if (!output) {
    return { status: "missing", decisionMonth: null, expected, lateDays: 0, message: "no regime output on file (data/regime-now.json)" };
  }
  const d = monthIndex(output.decisionMonth);
  if (d >= expectedIdx) {
    return { status: "current", decisionMonth: output.decisionMonth, expected, lateDays: 0, message: `official month ${output.decisionMonth}` };
  }
  // Month d+1 was due by the 7th of month d+2.
  const lateDays = Math.max(0, Math.floor((now.getTime() - dueAfter(d + 2)) / DAY_MS) + 1);
  const stale = (output.staleInputs ?? []).map((s) => `${s.id} (last ${s.last}, expected ${s.expected})`);
  const why = output.officialHeld && stale.length ? `; held for ${stale.join(", ")}` : output.officialHeld ? "; official month held" : "";
  return {
    status: lateDays >= PERSISTENT_FAILURE_DAYS ? "failing" : "late",
    decisionMonth: output.decisionMonth,
    expected,
    lateDays,
    message: `official month ${output.decisionMonth}, expected ${expected} (late ${lateDays} day${lateDays === 1 ? "" : "s"})${why}`,
  };
}

/** Release lists that end within CALENDAR_WARN_DAYS of now (or have ended). */
export function calendarWarnings(now: Date, ends: Record<string, string | null>, warnDays = CALENDAR_WARN_DAYS): string[] {
  const out: string[] = [];
  for (const [kind, end] of Object.entries(ends)) {
    if (!end) {
      out.push(`${kind}: no release dates on file`);
      continue;
    }
    const days = Math.floor((Date.parse(`${end}T00:00:00Z`) - now.getTime()) / DAY_MS);
    if (days < warnDays) out.push(`${kind}: release dates run out ${end} (${days < 0 ? "already passed" : `${days} days left`})`);
  }
  return out;
}
