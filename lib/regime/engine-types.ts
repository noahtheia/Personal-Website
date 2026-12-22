// Shared types of the regime engine (spec section 8, steps 3–7; contracts in
// lib/regime/ENGINE.md). Every engine module (realtime, state, returns,
// regimes, analog, macro, score, pricing, placebo, evaluate, takeaways,
// output) imports its cross-module shapes from here, so the eight
// implementers agree on one representation:
//
// - One Calendar per run, from engineStart() (the earliest target return
//   month in the config) to the decision month D. Every monthly quantity is a
//   Vec (Float64Array) of length cal.n, index t ↔ cal.months[t], NaN =
//   missing. Nothing after D exists in a run (truncation property).
// - Targets are indexed in TARGET_IDS order (0..9 the primitive targets, 10
//   the derived EQ_DUR spread); coordinates are keyed by CoordId; regime names
//   are indexed in NAME_IDS order; regime axes in REGIME_AXES order.
// - STATE-ONLY objects (panel, scores, analog weights, novelty, memberships)
//   are built once per run and never read an outcome. OUTCOME-DEPENDENT code
//   (slopes, residuals, tilts, forecasts, statistics) takes an OutcomeSet and
//   is called on the observed outcomes and on every placebo draw.
//
// Server and scripts only (imports config.ts, which reads the config file).
// The few helpers below are implemented here (calendar, index constants,
// number formatting) because every module needs them; everything else in this
// file is a type.

import { CONFIG, type Frame, type MemberUnit, type ReleaseKind as SeriesRelease, type VintageKind } from "./config.ts";
import { NAME_IDS, PRIMITIVE_TARGET_IDS, REGIME_AXES, TARGET_IDS } from "./ids.ts";
import { monthDiff, monthRange } from "./months.ts";
import type { Card, DrawFamilyId, MacroOutcome, NoCall, PricingRow, RegimeHistory, RegimeLog, RegimeLogEntry, RegimeNow, RegimeRecord, SpliceRow, TargetRow, Trigger, WhyLine } from "./schema.ts";
import type { AlfredRow } from "./sources.ts";
import type { BlockId, CoordId, CoordType, DailySeries, Grade, MacroOutcomeId, Month, MonthlySeries, NameId, PricingId, PrimitiveTargetId, TargetId } from "./types.ts";

// ================================================================ vectors and the calendar

/** A monthly vector aligned with a Calendar: index t ↔ cal.months[t]; NaN = missing. */
export type Vec = Float64Array;
/** 0/1 flags aligned with a Calendar (or with whatever the field says). */
export type Flags = Uint8Array;
/** A closed index range [from, to] on a Calendar (from > to means empty). */
export type Range = readonly [from: number, to: number];

/** The run's month axis. end is always the decision month D: no data after D is ever read. */
export type Calendar = {
  readonly start: Month;
  readonly end: Month;
  readonly n: number;
  readonly months: readonly Month[];
};

/** A calendar from start to end inclusive. */
export function makeCalendar(start: Month, end: Month): Calendar {
  if (monthDiff(start, end) < 0) throw new Error(`calendar ends (${end}) before it starts (${start})`);
  const months = Object.freeze(monthRange(start, end));
  return Object.freeze({ start, end, n: months.length, months });
}

/** First month of every engine calendar: the earliest firstReturnMonth of any target in the config (1926-01, IG). */
export function engineStart(): Month {
  let first = CONFIG.targets.list[0].firstReturnMonth;
  for (const t of CONFIG.targets.list) if (t.firstReturnMonth < first) first = t.firstReturnMonth;
  return first;
}

/** The engine calendar for decision month D: engineStart() .. D. */
export function engineCalendar(D: Month): Calendar {
  return makeCalendar(engineStart(), D);
}

/** Index of month m on the calendar, or −1 outside it. */
export function calIndex(cal: Calendar, m: Month): number {
  const i = monthDiff(cal.start, m);
  return i >= 0 && i < cal.n ? i : -1;
}

/** A NaN-filled vector of length n. */
export function nanVec(n: number): Vec {
  return new Float64Array(n).fill(NaN);
}

/** A MonthlySeries laid onto the calendar (NaN outside its span; values after cal.end are dropped). */
export function vecFromSeries(cal: Calendar, s: MonthlySeries): Vec {
  const out = nanVec(cal.n);
  const off = monthDiff(cal.start, s.start);
  for (let i = 0; i < s.values.length; i++) {
    const t = off + i;
    if (t >= 0 && t < cal.n) out[t] = s.values[i];
  }
  return out;
}

// ================================================================ index constants

/** Number of targets (10 primitive + EQ_DUR). */
export const N_TARGETS = TARGET_IDS.length;
/** Number of primitive targets (pooled statistics run over indices 0 .. N_PRIMITIVE − 1). */
export const N_PRIMITIVE = PRIMITIVE_TARGET_IDS.length;
/** Index of each target in TARGET_IDS order; EQ_DUR is last. */
export const TARGET_INDEX: Readonly<Record<TargetId, number>> = Object.freeze(Object.fromEntries(TARGET_IDS.map((id, i) => [id, i])) as Record<TargetId, number>);
export const EQ_DUR_INDEX = TARGET_INDEX.EQ_DUR;
/** Index of each named regime in NAME_IDS order. */
export const NAME_INDEX: Readonly<Record<NameId, number>> = Object.freeze(Object.fromEntries(NAME_IDS.map((id, i) => [id, i])) as Record<NameId, number>);

/** One of the four measurement-model axes [g_lvl, g_mom, i_lvl, i_mom]. */
export type RegimeAxis = (typeof REGIME_AXES)[number];

/**
 * Test identifiers shared by evaluate (statistics), output (record.power,
 * record.mde, record.nullSize) and regime-calibrate: "ladder:r1".."ladder:r4",
 * "h1:<TargetId>", "h12:<TargetId>", "macro:rec", "macro:inf",
 * "pricing:<PricingId>". The 31 tests of the v1 families are exactly these.
 */
export type TestId = `ladder:r${1 | 2 | 3 | 4}` | `h1:${TargetId}` | `h12:${TargetId}` | `macro:${MacroOutcomeId}` | `pricing:${PricingId}`;

// ================================================================ number formatting (native strings)

/** U+2212 minus sign, used in every native string (the pages and fixtures use it). */
export const MINUS = "\u2212";

/** x with dp decimals, negative values with U+2212 ("−0.3", "1.2"); "n/a" when not finite. */
export function fmtNum(x: number, dp: number): string {
  if (!Number.isFinite(x)) return "n/a";
  const s = Math.abs(x).toFixed(dp);
  const zero = Number(s) === 0;
  return x < 0 && !zero ? `${MINUS}${s}` : s;
}

/** Signed: "+0.9", "−0.3", "0.0". */
export function fmtSigned(x: number, dp: number): string {
  const s = fmtNum(x, dp);
  return Number.isFinite(x) && x > 0 && Number(Math.abs(x).toFixed(dp)) !== 0 ? `+${s}` : s;
}

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-10" → "Oct". */
export function monthAbbr(m: Month): string {
  return MONTH_ABBR[Number(m.slice(5, 7)) - 1];
}

/** "2026-10" → "Oct 2026". */
export function monthLabel(m: Month): string {
  return `${monthAbbr(m)} ${m.slice(0, 4)}`;
}

/** "2027-01-13" → "13 Jan". */
export function dayMonth(date: string): string {
  return `${Number(date.slice(8, 10))} ${MONTH_ABBR[Number(date.slice(5, 7)) - 1]}`;
}

// ================================================================ run context

/**
 * real: the engine reads real target returns (only after unblinding; the
 * build refuses unless --unblind is passed or the committed record carries
 * unblindedAt). blind: every target's return series is blinded (returns.ts
 * blindTransform) before anything reads it; outputs go to .cache/regime/blind/
 * only. synthetic: regime-calibrate and unit tests (no cache read).
 */
export type RunMode = "real" | "blind" | "synthetic";

export type RunContext = {
  mode: RunMode;
  /** Official decision month D; cal ends here. */
  D: Month;
  cal: Calendar;
  /** Day of the run, "YYYY-MM-DD" (America/New_York). Used only for next-release lookups and the official-month candidate, never to select data. */
  runDate: string;
};

// ================================================================ series book (realtime.ts)

/**
 * A level series after the isolated-gap rule (spec 2.1): values on a
 * contiguous monthly grid from start, NaN = missing; filled[i] = 1 where a
 * single interior missing month was interpolated (log-linear in the level).
 * A filled month is usable at a decision month only once its right-hand
 * neighbour was known then (realtime.knownValue enforces this).
 */
export type FilledSeries = { start: Month; values: number[]; filled: Flags; last: Month | null };

/**
 * A logical input series of CONFIG.series, resolved from the raw cache:
 * splices done (ONE_YEAR = GS1 then DGS1 month-end; SHILLER_P = Shiller P then
 * the ^GSPC monthly average; DAILY_MKT = French daily then ^GSPC daily
 * returns), month-end reductions done, gap rule applied to level series.
 * lag = observation lag of the series' timing group (null for reference
 * series such as USREC). "target" series (RET_EQ, RET_CD, RET_CM) are the
 * returns.ts monthly log excess returns of the PREDICTOR copy
 * (ReturnsBook.rPred: blinded and decoupled from the outcomes in blind mode),
 * kind "monthly", filled all 0.
 */
export type ResolvedSeries =
  | { id: string; kind: "monthly"; lag: number | null; release: SeriesRelease; vintage: VintageKind; data: FilledSeries }
  | { id: string; kind: "alfred"; lag: number; release: SeriesRelease; rows: AlfredRow[]; firstVintage: string | null }
  | { id: string; kind: "daily"; lag: number; release: SeriesRelease; data: DailySeries; tailFrom: string | null };

/** Every logical series of the run. latestDate = lastDay(D), the newest information the run may use. */
export type SeriesBook = {
  cal: Calendar;
  D: Month;
  latestDate: string;
  series: Readonly<Record<string, ResolvedSeries>>;
};

// ================================================================ state panel (state.ts)

/** A coordinate member over the calendar. raw is in native units (unsigned); med/scale/z refer to sign·raw. */
export type MemberPanel = {
  coord: CoordId;
  id: string;
  label: string;
  sign: 1 | -1;
  unit: MemberUnit;
  /** Native raw value at decision month t, as known at the panel's knownAt date for t. */
  raw: Vec;
  /** median(H(t)) of the signed history the z at t used. */
  med: Vec;
  /** 1.4826·MAD(H(t)) of the signed history (the native-unit size of one z unit). */
  scale: Vec;
  /** clip((sign·raw − med) / scale, −3, 3); NaN when raw is missing, |H| < minCount or scale = 0. */
  z: Vec;
  /** 1 where an ALFRED input was read pseudo-real-time (before the series' first vintage). */
  pseudo: Flags;
  /** Release kinds of the member's inputs (for "released next" in native moves). */
  releases: SeriesRelease[];
};

/**
 * The 14-coordinate state over the calendar. vintage "realtime": each month t
 * as known at lastDay(t) (the official record); "latest": every month as known
 * at lastDay(D) (hindsight ribbon, real-time vs revised check).
 */
export type StatePanel = {
  cal: Calendar;
  vintage: "realtime" | "latest";
  /** Coordinate z = plain mean of its members' z (not re-standardised); NaN if any member z is NaN. */
  z: Readonly<Record<CoordId, Vec>>;
  members: Readonly<Record<CoordId, readonly MemberPanel[]>>;
  /** 1 where all 14 coordinates are finite. */
  full: Flags;
  /** First index with full = 1, or −1. */
  firstFull: number;
  /** 1 where any member used a pseudo-real-time vintage. */
  pseudo: Flags;
  /** Frame-sensitivity variants (regimes.frameSensitivity.coords on the expanding frame), realtime panel only. */
  alt: Readonly<Partial<Record<CoordId, Vec>>>;
};

/** A coordinate's (or member's) reading in native units, formatted for cards and chips. */
export type NativeReading = { value: number; unit: string; text: string; obsMonth: Month };

/**
 * A z move converted to native units (spec 4.6): a single-member coordinate
 * moves its member by Δz·scale; a coordinate of m members moves the member
 * released next by m·Δz·scale_member, the others held. nextRelease is a
 * "YYYY-MM-DD" from release-calendar.ts, "month-end" for market members, or
 * "next release" when the date is not verified (amendment A7).
 */
export type NativeMove = {
  coord: CoordId | "TR";
  member: string;
  memberLabel: string;
  dz: number;
  deltaNative: number;
  unit: string;
  /** e.g. "core CPI y/y momentum turns −0.3 pp", "1y yield falls 0.6 pp by month-end". */
  text: string;
  nextRelease: string;
};

// ================================================================ data health (realtime.ts)

/** An input not at its expected observation month at D. core = it feeds one of the 14 coordinates (holds the official month). */
export type StaleInput = { id: string; expected: Month; last: Month | null; core: boolean; affects: (CoordId | TargetId)[] };

/** One splice's overlap check (record.splices row) plus the month count behind it. */
export type SpliceCheck = SpliceRow & { n: number };

export type DataHealth = {
  D: Month;
  coordsOk: Readonly<Record<CoordId, boolean>>;
  /** Every input of the target at its expected observation month, its return (tail) through D, no failed splice; EQ_DUR = both legs. */
  targetsOk: Readonly<Record<TargetId, boolean>>;
  stale: StaleInput[];
  /** State-input splices (s_vol_daily, v_eq_price). A failed one makes its coordinate stale. */
  stateSplices: SpliceCheck[];
  /** Config firstStateMonth vs the emergent first finite month (informational; the engine does not enforce config values). */
  firstStateMonths: { coord: CoordId; config: Month; actual: Month | null }[];
  /** All 14 coordinates ok and every primitive target's legs have data through D (ReturnsBook.availableAtD; a failed target splice makes the target stale, it does not hold the month). */
  official: boolean;
};

export type OfficialMonth = {
  /** The month before the run date's month. */
  candidate: Month;
  /** The official D this run uses (the candidate, or the previous official month when held). */
  decisionMonth: Month;
  held: boolean;
  health: DataHealth;
  previous: Month | null;
  /**
   * Set only when a first run (no previous official month) stepped back to an
   * earlier official month: the candidate's own (failing) health. The build
   * then writes the stepped-back month in full (held stays false, so the log
   * gets its entry), but regime-now.json says the official month is held:
   * officialHeld true, staleInputs from this health, nextOfficialUpdate the
   * day after the run date (reviewer fix R8).
   */
  candidateHealth?: DataHealth;
};

/** record.dataDepth row. */
export type DataDepthRow = RegimeRecord["dataDepth"][number];

// ================================================================ returns (returns.ts)

/**
 * Monthly target returns. r[a] is target a's monthly LOG excess return
 * log(1 + r_long) − log(1 + r_short) (short = cash, a second leg, or none),
 * calendar-aligned, NaN where unavailable or failed closed. r[EQ_DUR] =
 * r[EQ] − r[DUR]. In blind mode r holds the blinded series.
 *
 * Two copies (reviewer fix, ENGINE.md section 5): r is the OUTCOME copy (m, σ,
 * y^h, realised12Pp, live statistics, spell outcomes, ranges); rPred is the
 * PREDICTOR copy (TR via deriveTargets, the state's RET_* members via
 * realtime.resolveSeries). In real and synthetic mode they are the same
 * arrays. In blind mode rPred = returns.blindPredictorCopy(r): the blinded
 * outcome copy rotated by half its span, so that a predictor at t and the
 * outcome at t + h never come from neighbouring real months.
 */
export type ReturnsBook = {
  cal: Calendar;
  blind: boolean;
  /** Months the splice boundaries were moved earlier (0 base, CONFIG.targets.spliceShiftMonths for the sensitivity variant). */
  spliceShift: number;
  /** Cash, simple monthly return (decimal): French RF, then DGS1MO(month-end t−1)/100/12. Blind mode: blindTransform'd (DUR is exactly par bond − cash, so real legs would carry a real target). */
  cash: Vec;
  /** 8.5-year par bond, simple monthly return (decimal), from 1962-02. Blind mode: blindTransform'd, as cash. */
  parBond: Vec;
  /** Per TargetId index: the OUTCOME copy (blinded in blind mode). Only outcome-side code reads it. */
  r: readonly Vec[];
  /** Per TargetId index: the PREDICTOR copy (=== r outside blind mode). TR reads only this; so do the RET_* state members unless rState differs. EQ_DUR = rPred[EQ] − rPred[DUR]. */
  rPred: readonly Vec[];
  /**
   * Per TargetId index: the STATE copy the RET_* members read (reviewer fix
   * R1). === rPred[a] unless a splice of target a (or the cash splice under an
   * excess segment) failed; then the same segments WITHOUT the fail-close (raw
   * cash), blinded in blind mode exactly as rPred (blindPredictorCopy of
   * blindTransform). A failed target splice makes the target stale with no
   * tilt but must not hold the official month (choice 27); a RET_* member
   * reading the gated copy would be missing at D and hold it for as long as the
   * overlap failure lasts. Absent (synthetic books) = rPred.
   */
  rState?: readonly Vec[];
  /**
   * Per TargetId index: the target's legs (each segment's raw inputs, cash
   * included) have a value at D, whatever the splice checks say (EQ_DUR: both
   * legs). dataHealth.official reads this, not r(D): a failed target splice
   * makes the target stale with no tilt (config targets._doc, "fails closed:
   * the target is stale") but must not hold the official month, which would
   * otherwise stay held for as long as the overlap correlation stays below
   * minCorr. Mode-independent (blinding never changes it).
   */
  availableAtD: readonly boolean[];
  /** Per TargetId index: segment index serving each month (−1 none); EQ_DUR all −1. */
  segment: readonly Int8Array[];
  /** Per TargetId index: first month index served by the live tail (the last segment), or −1. */
  tailFrom: readonly number[];
  /** Per TargetId index: why the target is stale at D (failed splice, tail not through D), or null. */
  stale: readonly (string | null)[];
  /** Target splices in config order, then cash (record.splices rows; state splices come from realtime). */
  splices: SpliceCheck[];
};

/** Standardised outcomes y^h_a(t), per TargetId index (spec 4.1). NaN where the window is incomplete or a scale is missing. */
export type OutcomeSet = { y1: readonly Vec[]; y12: readonly Vec[] };

/** Target-specific predictors and scales derived from returns (state-only: fixed under placebo). */
export type TargetDerived = {
  /** Per primitive index (EQ_DUR entry all NaN): trailing 12-month cumulative log excess return through t. */
  trRaw: readonly Vec[];
  /** TR_a z (expanding from the target's start, ≥ forecast.trend.minCount values, clipped). */
  tr: readonly Vec[];
  trMed: readonly Vec[];
  trScale: readonly Vec[];
  /** Per TargetId index: normal m_a(t) (expanding mean, ≥ 120 months; EQ_DUR = m_EQ − m_DUR). */
  m: readonly Vec[];
  /** Per TargetId index: σ_a(t) = max(sd 36, sd 6), monthly; EQ_DUR from the spread's own returns. */
  sigma: readonly Vec[];
  outcomes: OutcomeSet;
};

// ================================================================ scores (score.ts)

/**
 * State-only score arrays per primitive target. Rung arrays are indexed
 * [k − 1][a] for rungs k = 1..3. Operative arrays are indexed by an operative
 * bitmask (bit 0: rung 1 passed, types {TR}; bit 1: rung 2, {G, I, P}; bit 2:
 * rung 3, {V}); mask 0 is all zeros (no linear part).
 */
export type ScoreBook = {
  c: readonly (readonly Vec[])[];
  rmsC: readonly (readonly Vec[])[];
  cHat: readonly (readonly Vec[])[];
  /** Nonzero signs in J_k per target: n[k − 1][a]. */
  n: readonly (readonly number[])[];
  /** x^k_⊥ for rungs 2 and 3: xPerp[0] = rung 2, xPerp[1] = rung 3; gamma likewise. */
  xPerp: readonly (readonly Vec[])[];
  gamma: readonly (readonly Vec[])[];
  /** ĉ^op per mask 0..7 per target, its RMS and n. */
  cOp: readonly (readonly Vec[])[];
  rmsOp: readonly (readonly Vec[])[];
  nOp: readonly (readonly number[])[];
  /** Per primitive target: the five score inputs in COORD_TYPES order [G, I, P, TR, V·vSign] (z units). */
  inputs: readonly (readonly Vec[])[];
};

/** A strong-score spell (episode definition, spec 5.5): |s| ≥ absS for ≥ minLength months, gaps ≤ mergeGap merged. Indices on the calendar. */
export type EpisodeSpell = { from: number; to: number; sign: 1 | -1; months: number };

// ================================================================ analog (analog.ts)

/**
 * Analog weights, one row per decision month (spec 3.5), state only.
 * rows[t] (when not null) holds w_i for pool months i = p0 .. t − embargo,
 * i.e. rows[t][j] is the weight of month p0 + j; w = 0 where i lacks a full
 * state. Weights are unnormalised (max 1); sumW[t] = Σ w. null rows: t lacks
 * a full state, or the pool has fewer than poolMin full-state months.
 */
export type AnalogWeights = {
  p0: number;
  embargo: number;
  rows: readonly (Float64Array | null)[];
  sumW: Vec;
  /** Kish N = (Σw)²/Σw² on the full pool (the number printed as "Kish N"). */
  kish: Vec;
  /** λ_t = K_t / (K_t + κ), κ = forecast.regimeContext.kappa. */
  lambda: Vec;
  beta: Vec;
  /** |P_t|: full-state pool months. */
  poolSize: Vec;
};

/** Novelty (spec 3.5): stat = mean distance to the k nearest full-state months i ≤ t − lag; pct against earlier months (≥ minHistory). */
export type NoveltyResult = { stat: Vec; pct: Vec; unusual: Flags };

/** A nearest analog spell at D (regime-now.regime.analogs.spells[] before rounding). */
export type AnalogSpell = { start: Month; end: Month; share: number; regime: NameId; outcomes: { target: TargetId; pp12: number }[] };

// ================================================================ regimes (regimes.ts)

/** Calibrated soft memberships over the calendar. */
export type Memberships = {
  /** [8] in NAME_IDS order; each month sums to 1 where defined (NaN where any axis is missing). */
  names: readonly Vec[];
  /** [4] in REGIME_AXES order: P(axis ≥ 0). */
  axisP: readonly Vec[];
  /** 1 where Σ_t is the firstEstimate stand-in (months before 1977-01; descriptive only). */
  flagged: Flags;
};

/** Spec 3.1. errors[a][s] = x_rev(s + 3) − x_rt(s) (NaN unless settled); sigma[t] / chol[t] = Σ_t and its Cholesky factor in REGIME_AXES order. */
export type MeasurementModel = {
  errors: readonly Vec[];
  sigma: readonly (number[][] | null)[];
  chol: readonly (number[][] | null)[];
  /** Index of the first month with its own estimate (CONFIG firstEstimate when data allow). */
  firstEstimate: number;
};

/** Per-axis calibration (record.calibration row). */
export type AxisCalibration = RegimeRecord["calibration"][number];

/** regime-now.regime chips element. */
export type Chip = RegimeNow["regime"]["chips"][number];
/** regime-now.regime flips element. */
export type Flip = Exclude<RegimeNow["regime"]["flips"], string>[number];

/** Everything regimes.ts hands to output. */
export type RegimeResult = {
  model: MeasurementModel;
  realtime: Memberships;
  hindsight: Memberships;
  /** Real-time names with live months replaced by the logged memberships (spec 3.8: never recomputed). */
  published: readonly Vec[];
  calibration: AxisCalibration[];
  /** regime-now.regime except analogs, novelty and forward12 (analog.ts) — full precision; output rounds. */
  now: Omit<RegimeNow["regime"], "analogs" | "novelty" | "forward12">;
};

// ================================================================ evaluation windows and precomputation (evaluate.ts)

/** Index windows of the walk-forward evaluation (spec 5.2), all ending at or before D. */
export type EvalWindows = {
  /** Ladder rungs 1–3 and the common placebo window [ladder.start, D − ladder.endLag]. */
  main: Range;
  /** Rung 4 [rung4.start, D − rung4.endLag]. */
  rung4: Range;
  /** First index of sub-period B (subPeriodSplit); A ends at split − 1. */
  split: number;
  /** Per TargetId: [inferenceStart, D − endLagH1] and [inferenceStart, D − endLagH12]. */
  h1: readonly Range[];
  h12: readonly Range[];
  /** Decades for IC by decade and leave-one-decade-out (lodoDecades), clipped to the calendar. */
  decades: readonly { label: string; range: Range }[];
  /** Macro outcomes [macro.start, D − macro.endLag]. */
  macro: Range;
  /** Per pricing row [pricing.start, D − knownLag]. */
  pricing: Readonly<Record<PricingId, Range>>;
};

/**
 * The STATE-ONLY bundle evaluateOutcomes-style functions read. Built once per
 * variant: "base" (real-time panel, base returns), "revised" (latest-vintage
 * panel; observed run only), "splice" (base panel, returns with splices moved
 * spliceShiftMonths earlier).
 */
export type Precomputed = {
  cal: Calendar;
  variant: "base" | "revised" | "splice";
  windows: EvalWindows;
  scores: ScoreBook;
  weights: AnalogWeights;
  novelty: NoveltyResult;
  /** Per TargetId: m and σ (pp conversion, EQ_DUR re-standardisation, sizes). */
  m: readonly Vec[];
  sigma: readonly Vec[];
  /** Per TargetId: 1 where every score input and the target's return are available at t (call condition 5 at t). */
  inputsOk: readonly Flags[];
  /** Real-time memberships (π decomposition, analog spells, old-rule states). */
  memberships: Memberships;
};

// ================================================================ placebo (placebo.ts)

export type DrawDirection = "forward" | "reversed";
/** One placebo draw: forward σ(t) = W0 + ((t − W0 + k) mod L); reversed σ(t) = W1 − ((t − W0 + k) mod L). */
export type Draw = { direction: DrawDirection; offset: number };

/** A family's draws over its window; maps[k][t − w0] = σ_k(t) (a calendar index inside the window). */
export type DrawFamily = { id: string; window: Range; L: number; draws: readonly Draw[]; maps: readonly Int32Array[] };

// ================================================================ outcome-dependent results (evaluate.ts, score.ts, analog.ts)

/** Stage A, per outcome set: pooled ladder statistics (rung order 1..4). */
export type LadderStats = { icU: Float64Array; icA: Float64Array; icB: Float64Array };

/** The walk-forward forecasts of one outcome set (observed runs keep these; draws discard them). */
export type ForecastRun = {
  operative: (1 | 2 | 3 | 4)[];
  /** Operative bitmask over rungs 1–3 (ScoreBook.cOp index). */
  mask: number;
  /** b_h(t) on ĉ^op after shrinkage and floor, [h=1, h=12]. */
  b: readonly [Vec, Vec];
  /** b_h(t) on ĉ^3 (for the rung-4 residuals), [h=1, h=12]. */
  b3: readonly [Vec, Vec];
  /** e^h_a(i) = y^h_a(i) − b3_h(i) ĉ^3_a(i), per primitive, [h=1, h=12]. */
  e: readonly [readonly Vec[], readonly Vec[]];
  /** A^h_a(t), per primitive, [h=1, h=12] (NaN where no weights). */
  A: readonly [readonly Vec[], readonly Vec[]];
  /** f^h per TargetId (EQ_DUR derived and re-standardised by σ_EQ_DUR). */
  f1: readonly Vec[];
  f12: readonly Vec[];
  /** Call strength s per TargetId. */
  s: readonly Vec[];
  /** 100·f12·σ·√12 per TargetId (EQ_DUR = EQ − DUR); 100·12·m per TargetId (EQ_DUR = EQ − DUR). */
  tiltPp12: readonly Vec[];
  normalPp12: readonly Vec[];
};

/** Stage B, per outcome set and target: everything the grade logic needs except p values. */
export type TargetDrawStats = {
  icU1: number;
  icU12: number;
  icA: number;
  icB: number;
  /** IC_u per EvalWindows.decades entry (NaN when the decade has no months). */
  decades: Float64Array;
  sToday: number;
  f1Today: number;
  f12Today: number;
  /** Strong-score spells (whole h1 window) with today's sign, how many were hits, their hit rate (0 when none), LOEO and LODO. */
  spellsTodaySign: number;
  hits: number;
  hitRate: number;
  loeo: boolean;
  lodo: boolean;
  /** Call conditions 2–5 at D assuming the grade allows a call, hysteresis from this run's own path. */
  callEligible: boolean;
  /** |s_D| ≥ grades.watch.absSMin. */
  watchEligible: boolean;
};

/** record.targets[].episodes (see TargetEvaluation.episodes). */
export type TargetEpisodes = { spells: number; hits: number; hitRate: number | null; loeoPass: boolean; lodoPass: boolean; pass: boolean };

/** A gate a target passed or failed (for the no-call card's "lacks" and the basis line). */
export type GateCheck = { gate: string; pass: boolean; value: number; bar: number };

/** A ladder row as evaluate builds it (record.ladder plus the raw p; oversize is always set, amendment A9). */
export type LadderRow = RegimeRecord["ladder"][number] & { p: number; oversize: boolean };

/**
 * What an accepted calibration file makes oversize (amendment A9), recomputed
 * by evaluate.calibrationGate from the file's test rows (a gated test exercised
 * with rejection5 > config maxRejection); empty when the file is refused.
 * rungs ascending, targets in TARGET_IDS order, each with its rejection rate
 * at nominal 5% (0–1, unrounded).
 */
export type CalibrationOversize = { rungs: { rung: 1 | 2 | 3 | 4; rejection5: number }[]; targets: { target: TargetId; rejection5: number }[] };

export type TargetEvaluation = {
  id: TargetId;
  start: Month;
  /**
   * p = raw one-sided placebo p; pPen = penalise(p); pWY = min(1, K_spec ×
   * WY-adjusted p) (the PENALISED family-wise p the Strong bar compares, as
   * the config orders it: "WY step-down min-p, then × K_spec"); q = min(1,
   * K_spec × BH q on raw p). The record publishes pWY, pPen and q as is.
   */
  h1: { icU: number; pct: number; p: number; pWY: number; pPen: number; q: number };
  h12: { icU: number; pct: number; p: number };
  icA: number;
  icB: number;
  /** Only decades in which the target's h1 window has months (HY starts 1995, AU 1989, …): the record's icU is finiteNum, so a decade without months is omitted, never NaN. LODO runs over the same list. */
  decades: { decade: string; icU: number }[];
  lodo: boolean;
  loeo: boolean;
  /** Strong-score spells of the observed run with per-spell aggregates (full precision; output rounds to 0.5 pp). */
  spells: { start: Month; end: Month; sign: 1 | -1; meanYSign: 1 | -1; meanVsNormalPp: number }[];
  callRecord: { spells: number; hit: number; meanVsNormalPp: number };
  nullMean: number;
  placeboHist: number[];
  placeboRange: [number, number];
  ctR2: number;
  cwT: number;
  realtimeVsRevised: { rt: number; rev: number; flag: boolean };
  /** Grade on the splice variant differs from the base grade (both before the splice cap). Only targets with a target splice can be flagged (EQ, IG, CD, SL, CM, AU, INTL; EQ_DUR through EQ): DUR, HY and USD have no tail to move, so their variant is identical and the flag is false by construction. */
  spliceSensitive: boolean;
  /**
   * The episode condition of the Strong grade (grades.strong.episodes) as
   * this run measured it, whatever the grade (spec 5.3; record.targets[].
   * episodes): strong-score spells with today's sign over the h1 window, how
   * many were hits, the hit rate (null when spells = 0), LOEO and LODO, and
   * whether the whole condition holds. Optional so hand-built fixtures need
   * not carry it.
   */
  episodes?: TargetEpisodes;
  /**
   * Integrity flags. calibrationOversize (amendment A9): the target's h = 1
   * test is oversize in the accepted calibration file (rate above
   * maxRejection), so its grade is capped at Watch (config onOversize; flag
   * text "calibration oversize"). Optional so hand-built fixtures need not
   * carry it (absent = false).
   */
  flags: { nullOffCentre: boolean; revisionDependent: boolean; spliceSensitive: boolean; novelty: boolean; calibrationOversize?: boolean };
  grade: Grade;
  /** The grade before integrity caps (for "lacks" lines). */
  gradeUncapped: Grade;
  gates: GateCheck[];
  isCall: boolean;
  /** evaluate.isWatchNow (the one Watch rule shared by cards, counts, the log and history.status). */
  isWatch: boolean;
  live: RegimeRecord["targets"][number]["live"];
};

export type ChanceMeter = {
  tests: number;
  rawPasses: number;
  /** [mean, 5th, 95th] placebo percentiles. */
  rawExpected: [number, number, number];
  watch: number;
  watchExpected: [number, number, number];
  calls: number;
  callsExpected: [number, number, number];
  watchOnMain: boolean;
  /**
   * Share (0–1) of the main family's placebo draws whose OWN ladder
   * re-selection (pass 1, selectLadder on the draw's rank p and rank pctB)
   * opens the system gate: how often chance alone opens the gate on these
   * data. The one system-level quantity that reads the per-draw re-selection
   * (reviewer fix F1, confirmed with amendment A8); the Watch and call bands
   * above are conditional on the observed selection and the effective gate.
   */
  gateOpenRate: number;
};

export type PowerRow = { test: TestId; rho: number; power: number };

export type FamilyTest = { id: TestId; stat: number; pct: number; p: number; pPen: number; pHolm: number; nullMean: number };

/** Everything evaluate.ts hands to takeaways and output. */
export type EvaluationResult = {
  /**
   * Calibration gate (amendments A6, A9): ok false → verdict no-edge, no
   * grades. oversize = the rungs that cannot pass and the targets capped at
   * Watch under the accepted file (empty when ok is false).
   */
  calibration: { ok: boolean; reason: string | null; oversize: CalibrationOversize };
  systemGate: boolean;
  operative: (1 | 2 | 3 | 4)[];
  ladder: LadderRow[];
  targets: TargetEvaluation[];
  /** The observed run (owned copy; never a workspace view). */
  observed: ForecastRun;
  /**
   * "call-strength" when the observed operative set is non-empty (scores =
   * observed.s); "descriptive" when it is empty (scores =
   * evaluate.descriptiveScores, state only), so targets[].s, history.scores
   * and the log's s are finite and labelled descriptive (spec 5.5). Under a
   * failed gate the page labels every score descriptive whatever the kind.
   */
  scoreKind: "call-strength" | "descriptive";
  /** Per TargetId: the s path published in targets[].s (at D), history.scores and the log. */
  scores: readonly Vec[];
  /** evaluate.applyDemotions: the system demotion (verdict no-edge) and every demotion applied this run (logged in record.variantLog). */
  systemDemoted: boolean;
  demotions: { target: TargetId | "system"; reason: string }[];
  /** Walk-forward C/W/"" per TargetId over the calendar (history.status). */
  status: readonly ("C" | "W" | "")[][];
  noCallShare: number;
  macro: Record<MacroOutcomeId, FamilyTest & { supported: boolean; loroOk: boolean | null }>;
  pricing: Record<PricingId, FamilyTest & { badge: boolean }>;
  chance: ChanceMeter;
  power: PowerRow[];
  mde: Record<string, number | null>;
  oldRule: { nominal: number; placebo: number };
  /** record.meta.draws: each placebo family's window, draw count and id ("main", "macro", "pricing:<row>"), in that order. */
  draws: { window: [Month, Month]; n: number; family: DrawFamilyId }[];
};

// ================================================================ pricing (pricing.ts)

/** One readout's walk-forward inputs, fixed under placebo except where a map is applied. */
export type PricingPrepared = {
  id: PricingId;
  unit: "pp" | "bp";
  window: Range;
  knownLag: number;
  /** Realised outcome change at t (native units), NaN until published (t + knownLag > D) or missing. */
  outcome: Vec;
  /** Level of the underlying reading at t (payrolls y/y, core y/y, fed funds; %) and its observation month offset (lag). */
  level: Vec;
  levelLag: number;
  /** Data-only regressors (const first), each a Vec. */
  dataX: readonly Vec[];
  /** Extra market regressors of the augmented model. */
  mktX: readonly Vec[];
  /** Policy only: regressors of the pure market-implied model [1, 1y − FF]; null otherwise. */
  impliedX: readonly Vec[] | null;
  /**
   * Context reading of the row (config pricing.rows[].context; never a
   * regressor, never mapped by a placebo draw): inflation = T10YIE month-end
   * (%) from its config from-month, policy = DGS2 − FEDFUNDS (pp), as known at
   * t; null when the row has none or the book lacks the series. Optional
   * (addition by I6): pricingRowAt reads it for the "10y breakeven" clause.
   */
  context?: Vec | null;
};

export type PricingRun = {
  dataOnly: Vec;
  augmented: Vec;
  /** Policy: the pure market-implied change; growth and inflation: equal to augmented. */
  marketImplied: Vec;
  gap: Vec;
  /** Data-only out-of-sample RMSE known at t (forecast errors of months s with s + knownLag ≤ t). */
  oosRmse: Vec;
  flagged: Flags;
  icU: number;
  /** Share of flagged window months with a published outcome where the data then moved toward markets; 0 when convergenceN = 0. */
  convergenceShare: number;
  /** How many flagged window months with a published outcome the share is over (reviewer fix CONF-3: 0 = no evidence, not a 0% record). */
  convergenceN: number;
  /** How many of those convergenceN months the data then moved toward markets (convergenceShare = convergenceHits / convergenceN; addition for the page's exact "X of N"). Optional so hand-built test runs need not carry it; runPricing always sets it. */
  convergenceHits?: number;
};

export type PricingResult = {
  prepared: Readonly<Record<PricingId, PricingPrepared>>;
  runs: Readonly<Record<PricingId, PricingRun>>;
  /**
   * The run's calendar (set by runPricingAll; optional so hand-built test
   * fixtures need not carry it). pricingHistory uses it to align its arrays
   * with the history months regimes.historyFrom..D (addition by I6).
   */
  cal?: Calendar;
};

// ================================================================ macro outcomes (macro.ts)

export type MacroPrepared = {
  id: MacroOutcomeId;
  window: Range;
  /** O_i ∈ {0, 1}; NaN where undefined (incomplete horizon or missing data). */
  outcome: Vec;
  /** 1 where month i is evaluated and enters fits (REC: NBER expansion months; INF: all). */
  eligible: Flags;
  /** Benchmark regressors, const first. */
  X: readonly Vec[];
  /** REC: onset months (first USREC = 1 after a 0) inside or near the window; INF: []. */
  onsets: readonly number[];
};

export type MacroRun = {
  dBrier: number;
  brierBench: number;
  brierCombo: number;
  n: number;
  /** Walk-forward series (detail runs only). */
  pAnalog: Vec | null;
  pBench: Vec | null;
  pCombo: Vec | null;
  baseRate: Vec | null;
};

export type MacroResult = {
  prepared: Readonly<Record<MacroOutcomeId, MacroPrepared>>;
  runs: Readonly<Record<MacroOutcomeId, MacroRun>>;
  loro: { left: Month; dBrier: number }[];
  reliability: Readonly<Record<MacroOutcomeId, RegimeRecord["macro"][number]["reliability"]>>;
  nber: [Month, Month][];
};

// ================================================================ analog summary (analog.ts)

export type AnalogResult = {
  weights: AnalogWeights;
  novelty: NoveltyResult;
  /** At D: Kish N, spells carrying countCover, the nearest spells covering listCover. */
  kish: number;
  spells80: number;
  spells: AnalogSpell[];
  /** At D: Σ w_i m(i + 12) / Σ w_i in NAME_IDS order (empty when D has no weights). */
  forward12: number[];
};

// ================================================================ takeaways and output (takeaways.ts, output.ts)

export type TakeawaysResult = {
  verdict: RegimeNow["verdict"];
  calls: Card[];
  watch: Card[];
  noCall: NoCall | null;
  targets: TargetRow[];
  macro: { rec: MacroOutcome; inf: MacroOutcome };
  pricing: PricingRow[];
};

/**
 * Calibration file written by scripts/regime-calibrate.ts (amendment A8:
 * config.evaluation.calibration.file = data/regime-calibration.json, committed
 * by hand after the lead's full run; the build and calibrationGate read it,
 * CI never produces it). Synthetic data only: it carries no real return.
 */
export type CalibrationFile = {
  configSha256: string;
  /** codeRevision() of the calibrating checkout (provenance; the gate does not compare it). */
  codeRev: string;
  createdAt: string;
  datasets: number;
  drawStride: number;
  /** Directions of the main-family draws the run used (A8: ["forward"]); calibrationGate requires calibration.directions. */
  directions?: ("forward" | "reversed")[];
  /** Decision month D the synthetic datasets were built at (calendar shape only). */
  decisionMonth?: string;
  /** calibration.maxRejection the pass was judged against. */
  maxRejection?: number;
  seconds: number;
  /**
   * evaluate.CALIBRATION_METHOD of the run (reviewer fix F5, A8, A9:
   * "forced-operative-v4-forward"). calibrationGate refuses any other value.
   */
  method?: string;
  /** Operative sets the per-target tests were calibrated under (e.g. "1", "1+2+3+4"). */
  forcedSets?: string[];
  /**
   * Per test: rejection rate at nominal 5% (raw one-sided p ≤ nominal) over
   * the n observations that EXERCISED it (ladder: datasets; per target:
   * dataset × forced set pairs where the target's forecast is not zero in
   * the observed run and every draw, i.e. not a structural zero), and
   * whether it gates. n = 0: not calibrated (the gate
   * refuses a gated test with n = 0).
   * se = standard error of rejection5 clustered by dataset (A8 review,
   * A8-MIN-7: a dataset's 5 forced sets all contain TR's target and are
   * strongly correlated, so a binomial se over the n pairs understates it;
   * for the ladder rows, one observation per dataset, it is the binomial se);
   * clusters = datasets contributing at least one observation. Both optional:
   * files written before them still parse.
   */
  tests: { test: TestId; rejection5: number; n: number; gated: boolean; se?: number; clusters?: number }[];
  /**
   * Family-wise rejection rates (Holm ladder, WY per-target h = 1, the system
   * gate as built, and the two grading bars as built). The system gate's row
   * ("system-gate") gates (amendment A8): at drawStride 1 forward the
   * smallest Holm-penalised p, 4·K_spec/(1 + D), is below alpha, so the gate
   * can open and its false-opening rate must be ≤ maxRejection; calibrated =
   * false with a note only when the draw density makes the gate structurally
   * unable to open (a scratch run at a coarser stride), when the rate is
   * reported, not gated, and calibrationGate refuses such a file. The other
   * rows are reported, not gated (A8 review, A8-STAT-2): "h1:strong-bar" =
   * any target with K_spec × WY p ≤ grades.strong.pWYPenMax, "h1:moderate-bar"
   * = any target with K_spec × BH q ≤ grades.moderate.qBHPenMax, each over
   * the (dataset, forced set) pairs exercising at least one h = 1 test.
   * designLevel = the rate the row's bar is built to hold under the complete
   * null (ladder Holm and WY at the unpenalised nominal: 0.05; the system
   * gate and the Strong bar: alpha / K_spec = 0.01; the Moderate bar: q /
   * K_spec = 0.02, BH controlling the family-wise rate at q when every null
   * is true); n = observations behind the rate. Both optional. Amendment A9
   * adds two reported rows: "ladder:p-floor" (share of the (dataset, rung)
   * tests whose p is the floor 1/(1 + draws)) and "h1:p-floor" (the same over
   * the exercised (dataset, forced set, target) h = 1 tests), each with
   * designLevel = 1/(1 + draws), n and se (clustered by dataset; optional).
   */
  familyWise: { family: string; rejection5: number; calibrated?: boolean; note?: string; designLevel?: number; n?: number; se?: number }[];
  /**
   * The run's verdict on the system-level checks only (amendment A9): every
   * gated test exercised and, at a density where the gate can open, the
   * system gate's false-opening rate ≤ maxRejection. An oversize gated test
   * does not make it false.
   */
  pass: boolean;
  /**
   * Gated tests whose rate exceeds the run's maxRejection, with the
   * consequence onOversize gives them in the real build (amendment A9;
   * informational: calibrationGate recomputes the list from `tests` against
   * config maxRejection and never reads this one). Optional: files written
   * before A9 lack it.
   */
  oversize?: { test: TestId; rejection5: number; consequence: string }[];
  /** Tests whose rejection rate is below nominal (reported, not failing). */
  undersize: TestId[];
  /** config evaluation.calibration.runRule, echoed (amendment A9; optional: files written before A9 lack it). */
  runRule?: string;
  /**
   * Reported, never gated (A9 review, A9-STAT-3): per target and forced
   * operative set (FORCED_SETS label), the h = 1 rejection rate at nominal 5%
   * over the datasets that exercised the test under that set, n = those
   * datasets, se (clustered by dataset; one observation each, so binomial up
   * to G/(G − 1)). Oversize is judged on the pooled h1:<target> row
   * (calibrationOversizeTests); these rows show the size of the test as it
   * runs under each single set. Rows with n = 0 are left out. Optional:
   * files written before them lack it.
   */
  byTargetSet?: { target: TargetId; set: string; rejection5: number; n: number; se?: number }[];
};

/** The previously committed files (null when absent), read before the run. */
export type PreviousOutputs = {
  now: RegimeNow | null;
  history: RegimeHistory | null;
  record: RegimeRecord | null;
  log: RegimeLog | null;
};

/** Everything output.ts assembles the four files from. */
export type EngineBundle = {
  ctx: RunContext;
  official: OfficialMonth;
  inputsSha256: string;
  codeRev: string;
  generatedAt: string;
  /** meta.marketsAsOf: realtime.marketsAsOf(book) of the run's SeriesBook ("YYYY-MM-DD"; the bundle carries no book). Addition by I8. */
  marketsAsOf: string;
  /** Real mode: the first real run's date "YYYY-MM-DD", carried forward. Blind mode: "blind run" (never a date, so a blind record can never pass the real-mode guard). */
  unblindedAt: string;
  panel: StatePanel;
  panelLatest: StatePanel;
  returns: ReturnsBook;
  derived: TargetDerived;
  splices: SpliceCheck[];
  dataDepth: DataDepthRow[];
  regimes: RegimeResult;
  analog: AnalogResult;
  pricing: PricingResult;
  macro: MacroResult;
  evaluation: EvaluationResult;
  takeaways: TakeawaysResult;
  calibration: CalibrationFile | null;
  previous: PreviousOutputs;
};

/** The four files as written. */
export type RegimeOutputs = { now: RegimeNow; history: RegimeHistory; record: RegimeRecord; log: RegimeLog };

// Re-exports used by several modules (types only).
export type { BlockId, Card, CoordId, CoordType, Frame, Grade, MacroOutcomeId, Month, NameId, PricingId, PrimitiveTargetId, RegimeLogEntry, SeriesRelease, TargetId, Trigger, WhyLine };
