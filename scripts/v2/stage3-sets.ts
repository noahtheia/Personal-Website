// The sets of members and months the short list is confirmed on, and how one
// entry is scored on one of them (Stage 3; research/v2/PROTOCOL.md amendments
// A28, A33 (a), (b) and (g), A34 (b) and A36). No I/O.
//
// A set is made from a confirm-mode panel, which only a run holding the frozen
// config's hash can have (lib/v2/quarantine.ts):
//   held-out   the panel's held-out members alone, at any date (entries 1, 2, 3);
//   pre-1964   every member of P9, on its calendar cut to end at 1963-12
//              (entry 5's deciding set);
//   broad      every held-out member of P9 at all dates and every explored one
//              before 1964-01 (entry 5, reported only): the explored members'
//              arrays are blanked from 1964-01, and so is their z at each
//              formation month t with t + h at or after 1964-01.
// W is the first month in which at least 3 of the set's members have a return,
// and every array is blanked before it. A publication-year variant (A33 (g))
// first blanks each member's months before January of its paper's year, so its
// W is its own.
//
// The scoring is the lab's, function for function as explore.ts evaluateTrial
// and realityTrial run it, with the z-scores fixed first so that the broad set's
// mask is the same in every placebo draw (nothing is re-blanked after a shift).
// explorationSet gives the same scorer an explore-mode panel, on which it must
// reproduce the exploration run.

import { addMonths } from "../../lib/regime/months.ts";
import { evaluateForecast, type ForecastMetrics } from "../../lib/v2/lab/metrics.ts";
import { forecast, zScores, type Forecast, type ForecastSpec } from "../../lib/v2/lab/forecast.ts";
import { specHash, type TrialSpec } from "../../lib/v2/lab/ledger.ts";
import { buyAndHoldInput, prepareBook, tiltBook, type BookPrep, type BookResult, type BookStats, type Deflation, type Range } from "../../lib/v2/lab/portfolio.ts";
import { realityCheck } from "../../lib/v2/lab/reality-check.ts";
import { computeSignal } from "../../lib/v2/lab/signals.ts";
import { blankBeforePublicationYear } from "../../lib/v2/panels/anomalies.ts";
import { assertExplorePanel, windowStart, type ExplorePanel } from "../../lib/v2/panels/index.ts";
import { isHeldOut, TIME_HOLDOUT_BEFORE } from "../../lib/v2/quarantine.ts";
import type { Member, Month, Panel, QuarantinedPanel } from "../../lib/v2/types.ts";
import { BLANK_PUBLICATION_YEAR, blankBeforeOf, checkIdentity, forecastSpecOf, panelGap, realityTrial, trialReach } from "./explore.ts";
import { signalDocYearProblem } from "./sources/osap.ts";

export type SetKind = "held-out" | "pre-1964" | "broad";

/** A set needs a month in which this many of its members have a return (A33 (a)). */
export const STAGE3_MIN_MEMBERS = 3;
/** The latest publication year the variants accept: the OSAP release's (2026.10), whatever the year of the run (A36). */
export const PUBLICATION_YEAR_MAX = 2026;

export type Stage3Set = {
  kind: SetKind | "exploration";
  /** Whether each member's months before January of its paper's year are blanked (A33 (g)). */
  variant: boolean;
  /** The set's members on its calendar, blanked as the header says. */
  panel: Panel;
  /** Per member: whether exploration read it. */
  explored: boolean[];
  /** W and its calendar index. */
  windowStart: Month;
  from: number;
  /** The broad set: explored members have no z at t with t + h at or after this month. */
  exploredOutcomesBefore: Month | null;
  /** Members left out of a variant because SignalDoc.csv gives them no valid year (A36). */
  leftOut: { id: string; why: string }[];
};

export type SetOutcome = { set: Stage3Set; notScored: null } | { set: null; notScored: string };

/** v with [a, b) set to NaN. */
function blank(v: Float64Array, a: number, b: number): Float64Array {
  const out = Float64Array.from(v);
  out.fill(NaN, Math.max(0, a), Math.max(0, Math.min(b, out.length)));
  return out;
}

const mapArrays = (m: Member, f: (v: Float64Array) => Float64Array): Member => ({ ...m, excess: f(m.excess), inputs: Object.fromEntries(Object.entries(m.inputs).map(([k, v]) => [k, f(v)])) });

/** Index of the first month at or after `from` (the calendar's length when there is none). */
function monthIndex(months: readonly Month[], from: Month): number {
  const k = months.findIndex((m) => m >= from);
  return k < 0 ? months.length : k;
}

/** One set of a confirm-mode panel (the header). `notScored` says why a set has no month with 3 members. */
export function buildSet(panel: QuarantinedPanel, kind: SetKind, o: { variant?: boolean } = {}): SetOutcome {
  if (panel.mode !== "confirm") throw new Error(`stage 3: ${panel.id} is not in confirm mode`);
  if (kind !== "held-out" && panel.id !== "P9") throw new Error(`stage 3: the ${kind} set is P9's only (A33 (a), (b)), not ${panel.id}'s`);
  const variant = o.variant ?? false;
  if (variant && panel.id !== "P9") throw new Error(`stage 3: a publication-year variant is P9's only, not ${panel.id}'s`);
  const cut = monthIndex(panel.months, TIME_HOLDOUT_BEFORE);
  let months = panel.months;
  let members = panel.members;
  if (kind === "held-out") members = members.filter((m) => isHeldOut(panel.id, m.id));
  else if (kind === "pre-1964") {
    months = months.slice(0, cut);
    members = members.map((m) => mapArrays(m, (v) => v.slice(0, cut)));
  } else members = members.map((m) => (isHeldOut(panel.id, m.id) ? m : mapArrays(m, (v) => blank(v, cut, v.length))));
  let set: Panel = { id: panel.id, label: panel.label, months, members, basis: panel.basis, sources: panel.sources, averaged: panel.averaged, publicationGap: panel.publicationGap };
  const leftOut: Stage3Set["leftOut"] = [];
  if (variant) {
    const keep = members.filter((m) => {
      const why = signalDocYearProblem(m.publicationYear, PUBLICATION_YEAR_MAX);
      if (why !== null) leftOut.push({ id: m.id, why });
      return why === null;
    });
    set = blankBeforePublicationYear({ ...set, members: keep }, PUBLICATION_YEAR_MAX);
  }
  const none: SetOutcome = { set: null, notScored: `no month in which ${STAGE3_MIN_MEMBERS} of its members have a return` };
  if (!months.length || !set.members.length) return none;
  let start: Month;
  try {
    start = windowStart(set, { notBefore: months[0], minExplore: STAGE3_MIN_MEMBERS });
  } catch (error) {
    // The one error that means the set cannot be scored; any other stops the run (A36 (c)).
    if (error instanceof Error && /: no month from \S+ has \d+ exploration members with a return$/.test(error.message)) return none;
    throw error;
  }
  const from = months.indexOf(start);
  return {
    set: {
      kind,
      variant,
      panel: { ...set, members: set.members.map((m) => mapArrays(m, (v) => blank(v, 0, from))) },
      explored: set.members.map((m) => !isHeldOut(panel.id, m.id)),
      windowStart: start,
      from,
      exploredOutcomesBefore: kind === "broad" ? TIME_HOLDOUT_BEFORE : null,
      leftOut,
    },
    notScored: null,
  };
}

/** An explore-mode panel as a set (with `variant`, its publication-year copy), to check the scorer against the exploration run (A36 (a)). */
export function explorationSet(panel: ExplorePanel, o: { variant?: boolean } = {}): Stage3Set {
  assertExplorePanel(panel);
  const from = panel.months.indexOf(panel.explorationFrom);
  if (from < 0) throw new Error(`stage 3: ${panel.id}'s exploration window starts outside its calendar`);
  const variant = o.variant ?? false;
  return { kind: "exploration", variant, panel: variant ? blankBeforePublicationYear(panel, PUBLICATION_YEAR_MAX) : panel, explored: panel.members.map(() => true), windowStart: panel.explorationFrom, from, exploredOutcomesBefore: null, leftOut: [] };
}

export type SetScore = {
  set: Stage3Set;
  spec: TrialSpec;
  specHash: string;
  /** The spec's forecast settings, with the z given (the header). */
  fspec: ForecastSpec;
  z: Float64Array[];
  excess: Float64Array[];
  prep: BookPrep;
  range: Range;
  fc: Forecast;
  forecast: ForecastMetrics;
  /** The tilt book, with its held weights. */
  book: BookResult;
  /** A5: the matching buy-and-hold book of a directional entry. */
  buyAndHold: BookStats | null;
  /** Member-months in which an explored member's z was masked. */
  masked: number;
};

/** The entry's z on a set, with the broad set's mask. */
function setZ(set: Stage3Set, spec: TrialSpec, fspec: ForecastSpec): { z: Float64Array[]; masked: number } {
  const z = zScores(computeSignal(set.panel, spec.signal), fspec);
  let masked = 0;
  const before = set.exploredOutcomesBefore;
  if (before !== null) {
    if (fspec.gap) throw new Error("stage 3: the broad set's mask is written for a panel without a gap (A33 (b))");
    set.panel.months.forEach((m, t) => {
      if (addMonths(m, spec.h) < before) return;
      z.forEach((row, i) => {
        if (!set.explored[i] || Number.isNaN(row[t])) return;
        row[t] = NaN;
        masked++;
      });
    });
  }
  return { z, masked };
}

/** One entry on one set: the walk-forward forecast, its accuracy from W and its book over the return months from W + 1. */
export function scoreSet(set: Stage3Set, spec: TrialSpec, deflate?: Deflation): SetScore {
  const { panel, from } = set;
  if (spec.panel !== panel.id) throw new Error(`stage 3: an entry on ${spec.panel} given ${panel.id}'s set`);
  if ((blankBeforeOf(spec) !== null) !== set.variant) throw new Error(`stage 3: ${set.variant ? "a publication-year set" : "a set"} given ${set.variant ? "a spec that is not a publication-year variant" : "a publication-year variant"}`);
  const own = forecastSpecOf(spec);
  if ((own.gap ?? 0) !== panelGap(panel)) throw new Error(`stage 3: the entry has gap ${own.gap ?? 0}, ${panel.id} needs ${panelGap(panel)}`);
  const { z, masked } = setZ(set, spec, own);
  const fspec: ForecastSpec = { ...own, zGiven: true };
  const T = panel.months.length;
  const excess = panel.members.map((m) => m.excess);
  const range: Range = [Math.min(from + 1, T - 1), T - 1];
  const fc = forecast(z, excess, fspec, panel.months);
  const prep = prepareBook(excess);
  const opts = { event: spec.event, h: spec.h, gap: own.gap ?? 0, scaleLag: panel.publicationGap ?? 0, costBp: spec.costsBp, range, months: panel.months };
  return {
    set,
    spec,
    specHash: specHash(spec),
    fspec,
    z,
    excess,
    prep,
    range,
    fc,
    forecast: evaluateForecast(fc, { from }),
    book: tiltBook(prep, { p: fc.p, centre: fc.clim }, { ...opts, keepWeights: true, deflate }),
    buyAndHold: spec.event === "directional" ? tiltBook(prep, buyAndHoldInput(fc.p), opts).stats : null,
    masked,
  };
}

export type Placebo = {
  /** p = (1 + e)/(1 + n); null, with the reason in note, when the entry has none (A33 (h)). */
  p: number | null;
  note: string | null;
  /** A33 (d)5: the finite draws whose BSS is at least the observed BSS, and the finite draws. */
  e: number | null;
  n: number | null;
  /** The same p on net Sharpe (section 4), reported only. */
  pNetSharpe: number | null;
  draws: number | null;
  reach: number;
  window: [Month, Month] | null;
};

const NO_DRAW = /placebo window too short|no finite outcome/;

/** Section 4's reality check over the entry alone on its set (A33 (a), "Placebo p"): stride 1, the window readableSpan's. */
export function placebo(s: SetScore, onDraw?: (k: number, D: number) => void): Placebo {
  const reach = trialReach(s.spec);
  const none = (note: string): Placebo => ({ p: null, note, e: null, n: null, pNetSharpe: null, draws: null, reach, window: null });
  if (!s.forecast.n) return none("no scored forecast");
  if (!Number.isFinite(s.forecast.bss)) return none("its BSS is not finite");
  const { panel, from } = s.set;
  const tr = realityTrial({ panel, excess: s.excess, prep: s.prep, from, range: s.range, ...(s.set.variant ? { blankBefore: BLANK_PUBLICATION_YEAR } : {}) }, { spec: s.spec, specHash: s.specHash, fspec: s.fspec, scores: s.z, forecast: s.forecast, book: s.book.stats });
  let rc: ReturnType<typeof realityCheck>;
  try {
    checkIdentity(tr);
    rc = realityCheck([tr], { onDraw });
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    if (NO_DRAW.test(why)) return none(`the placebo test leaves no draw (${why})`);
    throw error;
  }
  let e = 0;
  for (const v of rc.drawMax.bss) if (v >= rc.observed.bss) e++;
  const n = rc.finiteDraws.bss;
  if (!n || !Number.isFinite(rc.p)) return none("no placebo draw has a finite BSS");
  if (Math.abs((1 + e) / (1 + n) - rc.p) > 1e-12) throw new Error(`stage 3: e = ${e} and n = ${n} do not give the reality check's p ${rc.p}`);
  const w = rc.calendars[0].window;
  return { p: rc.p, note: null, e, n, pNetSharpe: Number.isFinite(rc.pNetSharpe) ? rc.pNetSharpe : null, draws: rc.draws, reach, window: [panel.months[w[0]], panel.months[w[1]]] };
}
