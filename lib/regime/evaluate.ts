// The pre-registered evaluation (owner I7; spec 5.2–5.8; config
// "evaluation", "calls"): windows, the STATE-ONLY precomputation, the
// OUTCOME-DEPENDENT evaluation of one outcome set (observed or a placebo
// draw), the two-pass placebo of the main family, the macro and pricing
// families, grading, integrity checks, the chance meter, power, the old-rule
// calibration, live statistics, the walk-forward status and the calibration
// gate.
//
// BLINDNESS: everything here that touches target outcomes runs on whatever
// OutcomeSet it is given. The build passes blinded outcomes unless it runs in
// real mode, which it refuses before unblinding (ENGINE.md "Blind mode").
//
// Structure (ENGINE.md "Runtime plan"):
//   precompute(…)                          once per variant (base, revised, splice)
//   evaluateOutcomes = ladderPass → selectLadder → forecastRun → targetPass
//   runMainFamily(pre, y, family)          pass 1 (ladder stats, all draws)
//                                          → per-draw ladder selection (ranks)
//                                          → pass 2 (forecasts, target stats)
//                                          → grading (observed and per draw)
//   runEvaluation(…)                       everything for the build
//
// IC_u conventions (spec 5.3): IC_u(x, y) = Σxy/√(Σx²Σy²) over the months
// where both are finite; 0 when Σx² = 0 or Σy² = 0 (an identically zero
// forecast, e.g. a draw whose own ladder selects nothing, has IC 0, not NaN, so
// it counts in the null as "not ≥" a positive observed statistic and as "≥"
// an observed 0); NaN only when there is no month.
//
// p-value conventions: a NaN p (a statistic that could not be computed) is
// treated as 1 wherever it enters a family-wise procedure (selectLadder,
// holm, benjaminiHochberg, familyTests), so it can never pass; the record's
// fields are therefore always finite. westfallYoung keeps NaN, as its
// contract says; the callers map it to 1.

import { contextTilts } from "./analog.ts";
import { CONFIG, CONFIG_SHA256, family as familyConfig, macroOutcome, penalise, target as targetConfig } from "./config.ts";
import { EQ_DUR_INDEX, N_PRIMITIVE, N_TARGETS, TARGET_INDEX, calIndex } from "./engine-types.ts";
import type {
  AnalogWeights,
  CalibrationFile,
  CalibrationOversize,
  Calendar,
  ChanceMeter,
  DrawFamily,
  EvalWindows,
  EvaluationResult,
  FamilyTest,
  Flags,
  ForecastRun,
  GateCheck,
  LadderRow,
  LadderStats,
  MacroPrepared,
  MacroResult,
  Memberships,
  NoveltyResult,
  OutcomeSet,
  PowerRow,
  Precomputed,
  PricingPrepared,
  PricingResult,
  Range,
  ReturnsBook,
  ScoreBook,
  TargetDerived,
  TargetDrawStats,
  TargetEvaluation,
  TestId,
  Vec,
} from "./engine-types.ts";
import { MACRO_OUTCOME_IDS, NAME_IDS, PRICING_IDS, PRIMITIVE_TARGET_IDS, TARGET_IDS } from "./ids.ts";
import { mapMacro, runMacro } from "./macro.ts";
import { monthDiff } from "./months.ts";
import {
  applyDraw,
  applyDrawWindow,
  band,
  drawFamily,
  drawMap,
  histogram,
  nullMean,
  observedP,
  observedPSorted,
  outcomeBuffers,
  percentile,
  percentileSorted,
  powerDraws,
  quantileSorted,
  rankPValues,
  rankPercentiles,
  sortedFinite,
} from "./placebo.ts";
import { mapPricing, pricingIcU } from "./pricing.ts";
import { realised12Pp } from "./returns.ts";
import { DrawFamilyIdSchema, type NullSizeMeta, type RegimeLog, type RegimeNow } from "./schema.ts";
import { callRecord, callStrength, episodeSpells, hysteresisPath, operativeMask, pooledSlope, spellAggregates } from "./score.ts";
import type { Grade, MacroOutcomeId, Month, PricingId, TargetId } from "./types.ts";

// ================================================================ config shortcuts

const EV = CONFIG.evaluation;
const K_SPEC = CONFIG.specSearch.kSpec;
const LADDER_FAMILY = familyConfig("ladder");
const H1_FAMILY = familyConfig("targetH1");
const GRADES = EV.grades;
const EPISODES = EV.episodes;
const [H_SHORT, H_LONG] = CONFIG.forecast.horizons;
const RUNGS: readonly (1 | 2 | 3 | 4)[] = [1, 2, 3, 4];

/** Below this |s| no call is possible, whatever the previous month (the lower of the enter and hysteresis bars). */
const MIN_CALL_BAR = Math.min(CONFIG.calls.enter, CONFIG.calls.hysteresis);

/**
 * The old |t| ≥ 2.5 rule of the previous Signals page (its library was removed
 * with that page; these two constants are not in the config): the in-state
 * months a state needed, and the minimum sample of its state statistic.
 */
const OLD_RULE_MIN_STATE_MONTHS = 24;
const OLD_RULE_MIN_MONTHS = 60;

/** Index of walkForwardFrom on the calendar (0 when the calendar starts later). */
function wfIndex(cal: Calendar): number {
  return Math.max(0, monthDiff(cal.start, EV.windows.walkForwardFrom));
}

function fin(x: number, fallback: number): number {
  return Number.isFinite(x) ? x : fallback;
}

function nanTo1(p: number): number {
  return Number.isNaN(p) ? 1 : p;
}

/** The rungs of an operative mask (bit r − 1 = rung r), ascending. */
export function rungsOfMask(bits: number): (1 | 2 | 3 | 4)[] {
  const out: (1 | 2 | 3 | 4)[] = [];
  for (let r = 0; r < 4; r++) if (bits & (1 << r)) out.push(RUNGS[r]);
  return out;
}

function hasTargetSplice(id: TargetId): boolean {
  const t = targetConfig(id);
  if (t.splices.length) return true;
  if (t.derived) return targetConfig(t.derived.long).splices.length > 0 || targetConfig(t.derived.short).splices.length > 0;
  return false;
}

// ================================================================ windows and precomputation (state only)

/** The evaluation windows for decision month D on the calendar (config evaluation.windows, targets inferenceStart, macroOutcomes.window, pricing rows' knownLag). */
export function evalWindows(cal: Calendar): EvalWindows {
  const W = EV.windows;
  const last = cal.n - 1;
  const at = (m: Month): number => Math.max(0, monthDiff(cal.start, m));
  const h1: Range[] = [];
  const h12: Range[] = [];
  for (const id of TARGET_IDS) {
    const s = at(targetConfig(id).inferenceStart);
    h1.push([s, last - W.perTarget.endLagH1]);
    h12.push([s, last - W.perTarget.endLagH12]);
  }
  const decades = EPISODES.lodoDecades.map((label) => {
    const y = Number(label.slice(0, 4));
    const from = Math.max(0, monthDiff(cal.start, `${y}-01`));
    const to = Math.min(last, monthDiff(cal.start, `${y + 9}-12`));
    return { label, range: [from, to] as Range };
  });
  const pricing = {} as Record<PricingId, Range>;
  for (const id of PRICING_IDS) {
    const row = CONFIG.pricing.rows.find((r) => r.id === id);
    if (!row) throw new Error(`pricing row missing in config: ${id}`);
    pricing[id] = [at(W.pricing.start), last - row.outcome.knownLag];
  }
  return {
    main: [at(W.ladder.start), last - W.ladder.endLag],
    rung4: [at(W.rung4.start), last - W.rung4.endLag],
    split: Math.min(cal.n, Math.max(0, monthDiff(cal.start, W.subPeriodSplit))),
    h1,
    h12,
    decades,
    macro: [at(W.macro.start), last - W.macro.endLag],
    pricing,
  };
}

/**
 * The STATE-ONLY bundle for one variant (built once; never re-run per draw):
 * score book, analog weights and novelty of the variant's panel, m and σ per
 * target (from derived), inputsOk per target (call condition 5 at every t:
 * every score input with a nonzero sign finite, the target's return at t
 * finite, and at D additionally health.targetsOk), memberships. Synthetic
 * callers (regime-calibrate, unit tests) build their own panel, derived,
 * weights and memberships and call this too.
 *
 * "The target's return at t finite" is read as m(t) and σ(t) finite: σ needs
 * the trailing 6 and 36 outcome returns through t (all finite), and the TR
 * input (sign +1 for every v1 target) needs the 12 predictor returns through
 * t. EQ_DUR: both legs ok and its own m, σ finite.
 */
export function precompute(args: {
  variant: Precomputed["variant"];
  cal: Calendar;
  scores: ScoreBook;
  weights: AnalogWeights;
  novelty: NoveltyResult;
  derived: TargetDerived;
  memberships: Memberships;
  targetsOkAtD: Readonly<Record<TargetId, boolean>>;
}): Precomputed {
  const { cal, scores, derived } = args;
  const n = cal.n;
  const D = n - 1;
  const inputsOk: Flags[] = [];
  for (let a = 0; a < N_PRIMITIVE; a++) {
    const id = PRIMITIVE_TARGET_IDS[a];
    const signs = targetConfig(id).signs;
    if (!signs) throw new Error(`target ${id} has no sign vector`);
    const ins = scores.inputs[a];
    const m = derived.m[a];
    const sg = derived.sigma[a];
    const ok = new Uint8Array(n);
    for (let t = 0; t < n; t++) {
      let good = Number.isFinite(m[t]) && Number.isFinite(sg[t]);
      for (let j = 0; good && j < signs.length; j++) if (signs[j] !== 0 && !Number.isFinite(ins[j][t])) good = false;
      ok[t] = good ? 1 : 0;
    }
    if (D >= 0 && !args.targetsOkAtD[id]) ok[D] = 0;
    inputsOk.push(ok);
  }
  {
    const eq = inputsOk[TARGET_INDEX.EQ];
    const dur = inputsOk[TARGET_INDEX.DUR];
    const m = derived.m[EQ_DUR_INDEX];
    const sg = derived.sigma[EQ_DUR_INDEX];
    const ok = new Uint8Array(n);
    for (let t = 0; t < n; t++) ok[t] = eq[t] && dur[t] && Number.isFinite(m[t]) && Number.isFinite(sg[t]) ? 1 : 0;
    if (D >= 0 && !args.targetsOkAtD.EQ_DUR) ok[D] = 0;
    inputsOk.push(ok);
  }
  return {
    cal,
    variant: args.variant,
    windows: evalWindows(cal),
    scores,
    weights: args.weights,
    novelty: args.novelty,
    m: derived.m,
    sigma: derived.sigma,
    inputsOk,
    memberships: args.memberships,
  };
}

// ================================================================ statistics

/** Σxy, Σx², Σy², n over [from, to] (clipped to the vectors) where both are finite; written into SUMS. */
const SUMS = new Float64Array(4);
function pairSums(x: Vec, y: Vec, from: number, to: number): void {
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  let n = 0;
  const lo = Math.max(0, from);
  const hi = Math.min(to, x.length - 1, y.length - 1);
  for (let t = lo; t <= hi; t++) {
    const xv = x[t];
    const yv = y[t];
    // x − x === 0 exactly when x is finite
    if (xv - xv === 0 && yv - yv === 0) {
      sxy += xv * yv;
      sxx += xv * xv;
      syy += yv * yv;
      n++;
    }
  }
  SUMS[0] = sxy;
  SUMS[1] = sxx;
  SUMS[2] = syy;
  SUMS[3] = n;
}

function icFromSums(sxy: number, sxx: number, syy: number, n: number): number {
  if (!(n > 0)) return NaN;
  if (!(sxx > 0) || !(syy > 0)) return 0;
  return sxy / Math.sqrt(sxx * syy);
}

/** IC_u over [from, to] for one pair of vectors (conventions in the header). */
export function icU(x: Vec, y: Vec, range: Range): number {
  pairSums(x, y, range[0], range[1]);
  return icFromSums(SUMS[0], SUMS[1], SUMS[2], SUMS[3]);
}

/** Pooled IC_u over primitive targets (EQ_DUR excluded) and months in range: Σ_a Σ_t x_a y_a / √(Σ x² Σ y²). */
export function pooledIcU(x: readonly Vec[], y: readonly Vec[], range: Range): number {
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  let n = 0;
  const m = Math.min(N_PRIMITIVE, x.length, y.length);
  for (let a = 0; a < m; a++) {
    pairSums(x[a], y[a], range[0], range[1]);
    sxy += SUMS[0];
    sxx += SUMS[1];
    syy += SUMS[2];
    n += SUMS[3];
  }
  return icFromSums(sxy, sxx, syy, n);
}

/**
 * Pooled pair sums over the primitive targets in range, split at index
 * `split`: SPLIT[0..3] = Σxy, Σx², Σy², n over t < split, SPLIT[4..7] over
 * t ≥ split. One pass gives the full-window, sub-period A and sub-period B
 * IC_u (the full sums are A + B).
 */
const SPLIT = new Float64Array(8);
function pooledSplitSums(x: readonly Vec[], y: readonly Vec[], range: Range, split: number): void {
  let a0 = 0;
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  const m = Math.min(N_PRIMITIVE, x.length, y.length);
  for (let a = 0; a < m; a++) {
    const xa = x[a];
    const ya = y[a];
    const lo = Math.max(0, range[0]);
    const hi = Math.min(range[1], xa.length - 1, ya.length - 1);
    const mid = Math.min(hi + 1, Math.max(lo, split));
    for (let t = lo; t < mid; t++) {
      const xv = xa[t];
      const yv = ya[t];
      if (xv - xv === 0 && yv - yv === 0) {
        a0 += xv * yv;
        a1 += xv * xv;
        a2 += yv * yv;
        a3++;
      }
    }
    for (let t = mid; t <= hi; t++) {
      const xv = xa[t];
      const yv = ya[t];
      if (xv - xv === 0 && yv - yv === 0) {
        b0 += xv * yv;
        b1 += xv * xv;
        b2 += yv * yv;
        b3++;
      }
    }
  }
  SPLIT[0] = a0;
  SPLIT[1] = a1;
  SPLIT[2] = a2;
  SPLIT[3] = a3;
  SPLIT[4] = b0;
  SPLIT[5] = b1;
  SPLIT[6] = b2;
  SPLIT[7] = b3;
}

/** Full, A and B IC_u from SPLIT into out[i] (out = [icU, icA, icB] arrays at index i). */
function splitIcs(i: number, icAll: Float64Array, icA: Float64Array, icB: Float64Array): void {
  icAll[i] = icFromSums(SPLIT[0] + SPLIT[4], SPLIT[1] + SPLIT[5], SPLIT[2] + SPLIT[6], SPLIT[3] + SPLIT[7]);
  icA[i] = icFromSums(SPLIT[0], SPLIT[1], SPLIT[2], SPLIT[3]);
  icB[i] = icFromSums(SPLIT[4], SPLIT[5], SPLIT[6], SPLIT[7]);
}

function ascendingOrder(p: readonly number[]): number[] {
  const idx = p.map((_, i) => i);
  idx.sort((i, j) => p[i] - p[j] || i - j);
  return idx;
}

/** Holm step-down adjusted p values (input order preserved; monotone; capped at 1). Input p already penalised where the family says so. A NaN p counts as 1. */
export function holm(p: readonly number[]): number[] {
  const m = p.length;
  const pp = p.map(nanTo1);
  const order = ascendingOrder(pp);
  const out = new Array<number>(m);
  let run = 0;
  for (let j = 0; j < m; j++) {
    const v = Math.min(1, (m - j) * pp[order[j]]);
    if (v > run) run = v;
    out[order[j]] = run;
  }
  return out;
}

/** Benjamini-Hochberg q values (input order preserved; monotone; capped at 1). A NaN p counts as 1. */
export function benjaminiHochberg(p: readonly number[]): number[] {
  const m = p.length;
  const pp = p.map(nanTo1);
  const order = ascendingOrder(pp);
  const out = new Array<number>(m);
  let run = 1;
  for (let j = m - 1; j >= 0; j--) {
    const v = Math.min(1, (m / (j + 1)) * pp[order[j]]);
    if (v < run) run = v;
    out[order[j]] = run;
  }
  return out;
}

/**
 * Westfall-Young step-down min-p (Westfall and Young 1993, alg. 4.1) with
 * rank-based per-draw p: observed raw p (length m) and per-draw p (drawP[i] =
 * rankPValues of test i's draws, length D each). Order tests by observed p
 * ascending; for each draw the successive minima q_k(r) = min over the tests
 * ranked r..m of drawP; adjusted p(r) = (1 + #{k : q_k(r) ≤ p(r)})/(1 + D),
 * then made monotone. The ×K_spec penalty is applied by the caller AFTER this
 * (config: "WY step-down min-p, then × K_spec"). NaN observed p stay NaN (and
 * their tests take no part in the minima).
 */
export function westfallYoung(p: readonly number[], drawP: readonly Float64Array[]): number[] {
  const m = p.length;
  const out = new Array<number>(m).fill(NaN);
  const idx: number[] = [];
  for (let i = 0; i < m; i++) if (!Number.isNaN(p[i])) idx.push(i);
  idx.sort((i, j) => p[i] - p[j] || i - j);
  const r = idx.length;
  if (!r) return out;
  const nD = drawP[idx[0]].length;
  const q = new Float64Array(nD).fill(Infinity);
  const adj = new Float64Array(r);
  for (let j = r - 1; j >= 0; j--) {
    const dp = drawP[idx[j]];
    const pj = p[idx[j]];
    let count = 0;
    for (let k = 0; k < nD; k++) {
      const v = dp[k];
      if (v < q[k]) q[k] = v;
      if (q[k] <= pj) count++;
    }
    adj[j] = (1 + count) / (1 + nD);
  }
  for (let j = 1; j < r; j++) if (adj[j] < adj[j - 1]) adj[j] = adj[j - 1];
  for (let j = 0; j < r; j++) out[idx[j]] = Math.min(1, adj[j]);
  return out;
}

/**
 * Campbell-Thompson OOS R² of f against the zero (historical-mean) forecast in
 * standardised units: 1 − Σ(y − f)²/Σy² over range (months where both are
 * finite). Always finite (record schema finiteNum): 0 when there is no month
 * or Σy² = 0; an identically zero f gives exactly 0.
 */
export function ctR2(f: Vec, y: Vec, range: Range): number {
  let sse = 0;
  let syy = 0;
  let n = 0;
  const hi = Math.min(range[1], f.length - 1, y.length - 1);
  for (let t = Math.max(0, range[0]); t <= hi; t++) {
    const fv = f[t];
    const yv = y[t];
    if (!Number.isFinite(fv) || !Number.isFinite(yv)) continue;
    sse += (yv - fv) * (yv - fv);
    syy += yv * yv;
    n++;
  }
  if (!n || !(syy > 0)) return 0;
  const r2 = 1 - sse / syy;
  return Number.isFinite(r2) ? r2 : 0;
}

/**
 * Clark-West t: d = y² − (y − f)² + f² = 2yf over range (months where both
 * are finite); t = mean(d)/(sd(d)/√n). Always finite (record schema
 * finiteNum): 0 when n < 2 or sd(d) = 0. An identically zero f (no-edge, or a
 * target outside the operative types) has d ≡ 0 and t = 0; without this rule
 * 0/0 = NaN fails validation and the build keeps the previous files forever.
 */
export function cwT(f: Vec, y: Vec, range: Range): number {
  let n = 0;
  let mean = 0;
  let m2 = 0;
  const hi = Math.min(range[1], f.length - 1, y.length - 1);
  for (let t = Math.max(0, range[0]); t <= hi; t++) {
    const fv = f[t];
    const yv = y[t];
    if (!Number.isFinite(fv) || !Number.isFinite(yv)) continue;
    const d = yv * yv - (yv - fv) * (yv - fv) + fv * fv;
    n++;
    const delta = d - mean;
    mean += delta / n;
    m2 += delta * (d - mean);
  }
  if (n < 2) return 0;
  const sd = Math.sqrt(m2 / (n - 1));
  if (!(sd > 0)) return 0;
  const t = mean / (sd / Math.sqrt(n));
  return Number.isFinite(t) ? t : 0;
}

// ================================================================ one outcome set (the pure core)

/**
 * Preallocated buffers for one Precomputed (slopes, residuals, tilts,
 * forecasts, call strength, paths), reused across draws so that a draw
 * allocates nothing. One workspace per concurrent evaluation.
 */
export type Workspace = { readonly pre: Precomputed; readonly bufs: Readonly<Record<string, Float64Array | Uint8Array>> };

/** The structured view of a workspace's buffers (the same arrays as Workspace.bufs). */
type Bufs = {
  /** Reference arrays (primitive entries of the current y1 / y12), refilled per call. */
  yP1: Vec[];
  yP12: Vec[];
  b1: Vec;
  b12: Vec;
  b31: Vec;
  b312: Vec;
  e1: Vec[];
  e12: Vec[];
  A1: Vec[];
  A12: Vec[];
  x4: Vec[];
  f1: Vec[];
  f12: Vec[];
  s: Vec[];
  tilt: Vec[];
  normal: Vec[];
  path: Flags;
  /** Decade index of each month (−1 outside every lodoDecade) and per-decade pair sums (4 per decade). */
  decOf: Int8Array;
  dec: Float64Array;
};

const INTERNAL = new WeakMap<Workspace, Bufs>();

function bufsOf(ws: Workspace): Bufs {
  const b = INTERNAL.get(ws);
  if (!b) throw new Error("not a workspace from evaluate.workspace()");
  return b;
}

export function workspace(pre: Precomputed): Workspace {
  const n = pre.cal.n;
  const vec = (): Vec => new Float64Array(n).fill(NaN);
  const vecs = (k: number): Vec[] => Array.from({ length: k }, vec);
  const b: Bufs = {
    yP1: new Array<Vec>(N_PRIMITIVE),
    yP12: new Array<Vec>(N_PRIMITIVE),
    b1: vec(),
    b12: vec(),
    b31: vec(),
    b312: vec(),
    e1: vecs(N_PRIMITIVE),
    e12: vecs(N_PRIMITIVE),
    A1: vecs(N_PRIMITIVE),
    A12: vecs(N_PRIMITIVE),
    x4: vecs(N_PRIMITIVE),
    f1: vecs(N_TARGETS),
    f12: vecs(N_TARGETS),
    s: vecs(N_TARGETS),
    tilt: vecs(N_TARGETS),
    normal: vecs(N_TARGETS),
    path: new Uint8Array(n),
    decOf: new Int8Array(n).fill(-1),
    dec: new Float64Array(4 * pre.windows.decades.length),
  };
  pre.windows.decades.forEach((d, i) => {
    for (let t = Math.max(0, d.range[0]); t <= Math.min(n - 1, d.range[1]); t++) b.decOf[t] = i;
  });
  const flat: Record<string, Float64Array | Uint8Array> = { b1: b.b1, b12: b.b12, b31: b.b31, b312: b.b312, path: b.path };
  for (const [key, list] of [
    ["e1", b.e1],
    ["e12", b.e12],
    ["A1", b.A1],
    ["A12", b.A12],
    ["x4", b.x4],
    ["f1", b.f1],
    ["f12", b.f12],
    ["s", b.s],
    ["tilt", b.tilt],
    ["normal", b.normal],
  ] as const) {
    list.forEach((v, a) => (flat[`${key}:${a}`] = v));
  }
  const ws: Workspace = Object.freeze({ pre, bufs: Object.freeze(flat) });
  INTERNAL.set(ws, b);
  return ws;
}

/**
 * Rung-4 residuals and tilts at horizon h through index `to`: b3 =
 * pooledSlope(ĉ^3, y^h) over [wf, to]; e = y^h − b3·ĉ^3 (NaN before wf); A =
 * contextTilts(e) over [wf, to] (NaN where t has no weight row).
 */
function rung4Tilts(pre: Precomputed, refs: Vec[], y: readonly Vec[], h: number, to: number, b3: Vec, e: Vec[], A: Vec[]): void {
  const wf = wfIndex(pre.cal);
  const c3 = pre.scores.cHat[2];
  for (let a = 0; a < N_PRIMITIVE; a++) refs[a] = y[a];
  if (to < wf) {
    b3.fill(NaN);
    for (let a = 0; a < N_PRIMITIVE; a++) {
      e[a].fill(NaN);
      A[a].fill(NaN);
    }
    return;
  }
  pooledSlope(c3, refs, h, [wf, to], b3);
  b3.fill(NaN, 0, wf);
  for (let a = 0; a < N_PRIMITIVE; a++) {
    const ea = e[a];
    const ya = y[a];
    const ca = c3[a];
    ea.fill(NaN, 0, wf);
    for (let t = wf; t <= to; t++) ea[t] = ya[t] - b3[t] * ca[t];
    A[a].fill(NaN, 0, to + 1);
  }
  contextTilts(pre.weights, e, A, [wf, to]);
}

/** x4⊥ = A − γ4·ĉ^3 per primitive through `to`; γ4(t) = Σ_{s≤t−1} A ĉ^3 / Σ_{s≤t−1} (ĉ^3)² over months with both finite, NaN until gammaMinCount pairs. */
function rung4Perp(pre: Precomputed, A: readonly Vec[], out: Vec[], to: number): void {
  const wf = wfIndex(pre.cal);
  const c3 = pre.scores.cHat[2];
  const min = CONFIG.forecast.residualisation.gammaMinCount;
  for (let a = 0; a < N_PRIMITIVE; a++) {
    const o = out[a];
    const x = A[a];
    const c = c3[a];
    o.fill(NaN);
    let sxy = 0;
    let sxx = 0;
    let cnt = 0;
    for (let t = wf; t <= to; t++) {
      const xv = x[t];
      const cv = c[t];
      const ok = Number.isFinite(xv) && Number.isFinite(cv);
      if (ok && cnt >= min) o[t] = xv - (sxx > 0 ? sxy / sxx : 0) * cv;
      if (ok) {
        sxy += xv * cv;
        sxx += cv * cv;
        cnt++;
      }
    }
  }
}

/**
 * Stage A (spec 4.2, 5.3) on one outcome set: pooled IC_u at h = 1 of rung 1
 * (ĉ^1), rungs 2–3 (precomputed x⊥, state only) over windows.main, and rung 4:
 * b3_1 = pooledSlope(ĉ^3, y1), e^1 = y1 − b3_1·ĉ^3, A^1 = contextTilts(e^1),
 * x4⊥ = A^1 − γ4·ĉ^3 (γ4 expanding s ≤ t − 1, per target, ≥ gammaMinCount)
 * over windows.rung4; icA / icB on the sub-periods split at windows.split.
 * Overwrites the workspace's b31, e1, A1 and x4 buffers.
 */
export function ladderPass(ws: Workspace, y: OutcomeSet): LadderStats {
  const pre = ws.pre;
  const B = bufsOf(ws);
  const W = pre.windows;
  const sc = pre.scores;
  const icU1 = new Float64Array(4);
  const icA = new Float64Array(4);
  const icB = new Float64Array(4);
  const xs = [sc.cHat[0], sc.xPerp[0], sc.xPerp[1]];
  for (let r = 0; r < 3; r++) {
    pooledSplitSums(xs[r], y.y1, W.main, W.split);
    splitIcs(r, icU1, icA, icB);
  }
  const [r0, r1] = W.rung4;
  if (r1 >= r0) {
    rung4Tilts(pre, B.yP1, y.y1, H_SHORT, r1, B.b31, B.e1, B.A1);
    rung4Perp(pre, B.A1, B.x4, r1);
    pooledSplitSums(B.x4, y.y1, W.rung4, W.split);
    splitIcs(3, icU1, icA, icB);
  } else {
    icU1[3] = icA[3] = icB[3] = NaN;
  }
  return { icU: icU1, icA, icB };
}

/**
 * The ladder decision from statistics and their null (spec 5.5 ladder row):
 * pPen = penalise(p), pHolm = holm(pPen) over the 4 rungs, pass = pHolm ≤ alpha
 * ∧ icA > 0 ∧ icB > 0 ∧ pctB ≥ minPctB ∧ the rung is not blocked. The
 * observed run passes observed p and pctB (observedP / percentile); a draw
 * passes its rank p and rank percentile against the other draws. Returns
 * operative rungs (ascending) and the gate (≥ systemGate.minLadderPasses). A
 * NaN p counts as 1. blocked[r] (amendment A9, config calibration.onOversize
 * .ladderRung "cannot pass"): rung r + 1 is oversize in the accepted
 * calibration, so it cannot pass, cannot join the operative set and does not
 * count towards the gate. Holm still runs over all four rungs (m = 4), but
 * the other rungs' adjustment treats a blocked rung's p as 1, so a blocked
 * rung lends no step-down credit: its untrusted rejection cannot lower the
 * others' multipliers (lead decision A9-STAT-2, 2026-12-21, ENGINE.md choice
 * 47). The blocked rung's own pPen and pHolm stay what they would be without
 * the block, so the record shows what it would have scored. Applied alike to
 * the observed selection and to every draw's re-selection.
 */
export function selectLadder(
  p: readonly number[],
  pctB: readonly number[],
  stats: { icA: ArrayLike<number>; icB: ArrayLike<number> },
  blocked?: readonly boolean[],
): { pass: boolean[]; pHolm: number[]; pPen: number[]; operative: (1 | 2 | 3 | 4)[]; gate: boolean } {
  const alpha = LADDER_FAMILY.alpha ?? 0.05;
  const minPctB = LADDER_FAMILY.minPctB ?? 0;
  const needAB = LADDER_FAMILY.icPositiveInAB ?? true;
  const pen = (x: number): number => (LADDER_FAMILY.penalised ? penalise(nanTo1(x)) : nanTo1(x));
  const pPen = p.map(pen);
  const pHolm = holm(pPen);
  if (blocked?.some(Boolean)) {
    // A blocked rung enters the others' step-down as p = 1 (A9-STAT-2); it keeps its own adjusted p.
    const masked = holm(p.map((x, r) => (blocked[r] ? pen(1) : pen(x))));
    for (let r = 0; r < p.length; r++) if (!blocked[r]) pHolm[r] = masked[r];
  }
  const pass: boolean[] = [];
  const operative: (1 | 2 | 3 | 4)[] = [];
  for (let r = 0; r < p.length; r++) {
    const ok = pHolm[r] <= alpha && (!needAB || (stats.icA[r] > 0 && stats.icB[r] > 0)) && pctB[r] >= minPctB && !(blocked?.[r] ?? false);
    pass.push(ok);
    if (ok) operative.push(RUNGS[r]);
  }
  return { pass, pHolm, pPen, operative, gate: operative.length >= EV.systemGate.minLadderPasses };
}

/**
 * Stage B forecasts for one outcome set and operative set (spec 4.3–4.5):
 * mask = operativeMask(operative); b_h = pooledSlope(ĉ^op[mask], y^h) for h
 * = 1, 12; when rung 4 is operative: b3_h on ĉ^3, e^h = y^h − b3_h ĉ^3, A^h =
 * contextTilts(e^h); f^h_a = b_h ĉ^op_a + 1[rung 4]·A^h_a for primitive a;
 * EQ_DUR: f^h = (100 f_EQ σ_EQ − 100 f_DUR σ_DUR)√h / (100 σ_ED √h), i.e.
 * the pp difference re-standardised by σ_EQ_DUR; s = callStrength(f12) per
 * target; tiltPp12 and normalPp12 per target (EQ_DUR = EQ − DUR).
 * With operative = [] every f is 0 (IC 0). A target whose sign vector has no
 * nonzero entry among the operative types (e.g. CD, SL, CM, USD, INTL when
 * only rung 3 operates) has ĉ^op ≡ 0, hence f ≡ 0 and s ≡ 0 (score.ts
 * conventions), never NaN. Months before walkForwardFrom are NaN.
 * detail = false lets draws skip e/A storage beyond what targetPass reads
 * (they still live in the workspace). In this implementation b, b3, e, A, f
 * and s are always refreshed (when rung 4 is not operative, b3, e and A are
 * NaN); detail = false skips only tiltPp12 and normalPp12, which then hold
 * whatever the last detailed run left (draws never read them).
 *
 * ALIASING: every Vec of the returned ForecastRun is a view into ws.bufs and
 * is overwritten by the next forecastRun / evaluateOutcomes on the same
 * workspace. A caller that keeps a run (the observed run, the revised re-run)
 * must either own a separate workspace for it or copy it (copyRun) before the
 * workspace is reused for draws.
 */
export function forecastRun(ws: Workspace, y: OutcomeSet, operative: readonly (1 | 2 | 3 | 4)[], opts?: { detail?: boolean }): ForecastRun {
  const detail = opts?.detail !== false;
  const pre = ws.pre;
  const B = bufsOf(ws);
  const n = pre.cal.n;
  const last = n - 1;
  const wf = wfIndex(pre.cal);
  const ops = RUNGS.filter((r) => operative.includes(r));
  const mask = operativeMask(ops);
  const r4 = ops.includes(4);
  const cop = pre.scores.cOp[mask];

  if (mask !== 0 && last >= wf) {
    for (let a = 0; a < N_PRIMITIVE; a++) {
      B.yP1[a] = y.y1[a];
      B.yP12[a] = y.y12[a];
    }
    pooledSlope(cop, B.yP1, H_SHORT, [wf, last], B.b1);
    pooledSlope(cop, B.yP12, H_LONG, [wf, last], B.b12);
  } else {
    B.b1.fill(0);
    B.b12.fill(0);
  }
  B.b1.fill(NaN, 0, wf);
  B.b12.fill(NaN, 0, wf);

  if (r4) {
    rung4Tilts(pre, B.yP1, y.y1, H_SHORT, last, B.b31, B.e1, B.A1);
    rung4Tilts(pre, B.yP12, y.y12, H_LONG, last, B.b312, B.e12, B.A12);
  } else {
    B.b31.fill(NaN);
    B.b312.fill(NaN);
    for (let a = 0; a < N_PRIMITIVE; a++) {
      B.e1[a].fill(NaN);
      B.e12[a].fill(NaN);
      B.A1[a].fill(NaN);
      B.A12[a].fill(NaN);
    }
  }

  for (let a = 0; a < N_PRIMITIVE; a++) {
    const f1 = B.f1[a];
    const f12 = B.f12[a];
    const c = cop[a];
    const A1 = B.A1[a];
    const A12 = B.A12[a];
    f1.fill(NaN, 0, wf);
    f12.fill(NaN, 0, wf);
    for (let t = wf; t < n; t++) {
      let l1 = 0;
      let l12 = 0;
      if (mask !== 0) {
        l1 = B.b1[t] * c[t];
        l12 = B.b12[t] * c[t];
      }
      f1[t] = r4 ? l1 + A1[t] : l1;
      f12[t] = r4 ? l12 + A12[t] : l12;
    }
  }
  {
    const sE = pre.sigma[TARGET_INDEX.EQ];
    const sD = pre.sigma[TARGET_INDEX.DUR];
    const sED = pre.sigma[EQ_DUR_INDEX];
    const fE1 = B.f1[TARGET_INDEX.EQ];
    const fD1 = B.f1[TARGET_INDEX.DUR];
    const fE12 = B.f12[TARGET_INDEX.EQ];
    const fD12 = B.f12[TARGET_INDEX.DUR];
    const o1 = B.f1[EQ_DUR_INDEX];
    const o12 = B.f12[EQ_DUR_INDEX];
    o1.fill(NaN, 0, wf);
    o12.fill(NaN, 0, wf);
    for (let t = wf; t < n; t++) {
      o1[t] = (fE1[t] * sE[t] - fD1[t] * sD[t]) / sED[t];
      o12[t] = (fE12[t] * sE[t] - fD12[t] * sD[t]) / sED[t];
    }
  }
  for (let a = 0; a < N_TARGETS; a++) callStrength(B.f12[a], B.s[a]);
  if (detail) fillTilts(pre, B, wf);
  return {
    operative: ops,
    mask,
    b: [B.b1, B.b12],
    b3: [B.b31, B.b312],
    e: [B.e1, B.e12],
    A: [B.A1, B.A12],
    f1: B.f1,
    f12: B.f12,
    s: B.s,
    tiltPp12: B.tilt,
    normalPp12: B.normal,
  };
}

/** tiltPp12 and normalPp12 per target from the workspace's f12 (EQ_DUR = EQ − DUR). */
function fillTilts(pre: Precomputed, B: Bufs, wf: number): void {
  const n = pre.cal.n;
  const root = 100 * Math.sqrt(H_LONG);
  for (let a = 0; a < N_TARGETS; a++) {
    const tilt = B.tilt[a];
    const normal = B.normal[a];
    tilt.fill(NaN, 0, wf);
    normal.fill(NaN, 0, wf);
    if (a === EQ_DUR_INDEX) continue;
    const f12 = B.f12[a];
    const sg = pre.sigma[a];
    const m = pre.m[a];
    for (let t = wf; t < n; t++) {
      tilt[t] = root * f12[t] * sg[t];
      normal[t] = 100 * H_LONG * m[t];
    }
  }
  {
    const tE = B.tilt[TARGET_INDEX.EQ];
    const tD = B.tilt[TARGET_INDEX.DUR];
    const nE = B.normal[TARGET_INDEX.EQ];
    const nD = B.normal[TARGET_INDEX.DUR];
    const tilt = B.tilt[EQ_DUR_INDEX];
    const normal = B.normal[EQ_DUR_INDEX];
    for (let t = wf; t < n; t++) {
      tilt[t] = tE[t] - tD[t];
      normal[t] = nE[t] - nD[t];
    }
  }
}

/** A deep copy of a ForecastRun whose vectors no longer alias any workspace (see forecastRun, ALIASING). */
export function copyRun(run: ForecastRun): ForecastRun {
  const cp = (v: Vec): Vec => v.slice();
  const cps = (vs: readonly Vec[]): Vec[] => vs.map(cp);
  return {
    operative: [...run.operative],
    mask: run.mask,
    b: [cp(run.b[0]), cp(run.b[1])],
    b3: [cp(run.b3[0]), cp(run.b3[1])],
    e: [cps(run.e[0]), cps(run.e[1])],
    A: [cps(run.A[0]), cps(run.A[1])],
    f1: cps(run.f1),
    f12: cps(run.f12),
    s: cps(run.s),
    tiltPp12: cps(run.tiltPp12),
    normalPp12: cps(run.normalPp12),
  };
}

/** The descriptive f (state only): ĉ^op[mask 7] per primitive (NaN before walkForwardFrom); EQ_DUR re-standardised from the legs as in forecastRun. */
function descriptiveF(pre: Precomputed): Vec[] {
  const n = pre.cal.n;
  const wf = wfIndex(pre.cal);
  const out: Vec[] = [];
  const c7 = pre.scores.cOp[7];
  for (let a = 0; a < N_PRIMITIVE; a++) {
    const f = new Float64Array(n).fill(NaN);
    for (let t = wf; t < n; t++) f[t] = c7[a][t];
    out.push(f);
  }
  const fE = out[TARGET_INDEX.EQ];
  const fD = out[TARGET_INDEX.DUR];
  const sE = pre.sigma[TARGET_INDEX.EQ];
  const sD = pre.sigma[TARGET_INDEX.DUR];
  const sED = pre.sigma[EQ_DUR_INDEX];
  const ed = new Float64Array(n).fill(NaN);
  for (let t = wf; t < n; t++) ed[t] = (fE[t] * sE[t] - fD[t] * sD[t]) / sED[t];
  out.push(ed);
  return out;
}

/**
 * Descriptive scores (spec 5.5: under "no demonstrated edge" "every score is
 * labelled descriptive"; the page fixtures' no-edge scenario shows nonzero s
 * with operativeRungs []). STATE ONLY, no outcome is read: per primitive a,
 * f12 = ĉ^op[mask 7]_a (all of rungs 1–3, unit slope, no rung 4); EQ_DUR from
 * the legs with forecastRun's re-standardisation; s = score.callStrength(f12).
 * Used for targets[].s, history.scores and the log's s whenever the observed
 * operative set is empty (EvaluationResult.scoreKind "descriptive"); with an
 * empty operative set the observed s would be 0/0 everywhere. Reviewer
 * decision for the lead (ENGINE.md section 8, choice 23).
 */
export function descriptiveScores(pre: Precomputed): Vec[] {
  return descriptiveF(pre).map((f) => callStrength(f));
}

/** Σ over [from, to] ∩ window of the pair sums (for leave-out ICs). */
function leaveOutIc(x: Vec, y: Vec, win: Range, drop: Range, tot: { sxy: number; sxx: number; syy: number; n: number }): number {
  const lo = Math.max(win[0], drop[0]);
  const hi = Math.min(win[1], drop[1]);
  if (hi < lo) return icFromSums(tot.sxy, tot.sxx, tot.syy, tot.n);
  pairSums(x, y, lo, hi);
  return icFromSums(tot.sxy - SUMS[0], tot.sxx - SUMS[1], tot.syy - SUMS[2], tot.n - SUMS[3]);
}

/**
 * Stage B statistics per TargetId for one forecast run (spec 5.3, 5.5):
 * icU1 = IC_u(f1, y1) over windows.h1[a], icU12 = IC_u(f12, y12) over
 * windows.h12[a], icA/icB (h1, split), decades (h1 window ∩ decade), strong
 * spells of s over the h1 window with today's sign (episodeSpells), their hit
 * rate (a hit: mean y1 over the spell has the spell's sign), LOEO (IC_u(f1,
 * y1) > 0 with each spell's months dropped in turn, every spell of either
 * sign), LODO (> 0 with each lodoDecade dropped), sToday = s(D), f1Today,
 * f12Today, callEligible (conditions 2–5 at D on this run's own hysteresis
 * path from walkForwardFrom with seed false; the observed run's seed is
 * applied by runEvaluation), watchEligible = |s(D)| ≥ watch.absSMin.
 *
 * Details: today's sign is sign(s(D)) (no sign, hence no spells "with today's
 * sign", when s(D) is 0 or NaN); the spell mean of y1 runs over the spell's
 * months [from, to] with finite y1, a zero mean counting as +1
 * (score.spellAggregates' tie rule); hitRate = hits / spells with today's sign
 * (0 when none). LOEO and LODO also require the full-window IC_u > 0 (with no
 * spell, or no decade with months, they reduce to it); a decade without months
 * in the h1 window is not dropped (dropping it changes nothing), and a
 * leave-out with no month left fails.
 */
export function targetPass(ws: Workspace, y: OutcomeSet, run: ForecastRun): TargetDrawStats[] {
  const pre = ws.pre;
  const B = bufsOf(ws);
  const W = pre.windows;
  const last = pre.cal.n - 1;
  const wf = wfIndex(pre.cal);
  const absWatch = GRADES.watch.absSMin;
  const split = W.split;
  const out: TargetDrawStats[] = [];
  for (let a = 0; a < N_TARGETS; a++) {
    const f1 = run.f1[a];
    const f12 = run.f12[a];
    const s = run.s[a];
    const y1 = y.y1[a];
    const win = W.h1[a];
    // one pass over the h1 window: sub-periods A and B, and the decades
    const dec = B.dec.fill(0);
    let a0 = 0;
    let a1 = 0;
    let a2 = 0;
    let a3 = 0;
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    const hi = Math.min(win[1], last);
    for (let t = Math.max(0, win[0]); t <= hi; t++) {
      const xv = f1[t];
      const yv = y1[t];
      if (xv - xv !== 0 || yv - yv !== 0) continue;
      const xy = xv * yv;
      const xx = xv * xv;
      const yy = yv * yv;
      if (t < split) {
        a0 += xy;
        a1 += xx;
        a2 += yy;
        a3++;
      } else {
        b0 += xy;
        b1 += xx;
        b2 += yy;
        b3++;
      }
      const d = B.decOf[t];
      if (d >= 0) {
        dec[4 * d] += xy;
        dec[4 * d + 1] += xx;
        dec[4 * d + 2] += yy;
        dec[4 * d + 3]++;
      }
    }
    const tot = { sxy: a0 + b0, sxx: a1 + b1, syy: a2 + b2, n: a3 + b3 };
    const icU1 = icFromSums(tot.sxy, tot.sxx, tot.syy, tot.n);
    const icU12 = icU(f12, y.y12[a], W.h12[a]);
    const icA = icFromSums(a0, a1, a2, a3);
    const icB = icFromSums(b0, b1, b2, b3);
    const decades = new Float64Array(W.decades.length);
    let lodo = icU1 > 0;
    for (let d = 0; d < W.decades.length; d++) {
      const r = W.decades[d].range;
      if (Math.min(win[1], r[1]) < Math.max(win[0], r[0])) {
        decades[d] = NaN;
        continue;
      }
      decades[d] = icFromSums(dec[4 * d], dec[4 * d + 1], dec[4 * d + 2], dec[4 * d + 3]);
      if (lodo && !(icFromSums(tot.sxy - dec[4 * d], tot.sxx - dec[4 * d + 1], tot.syy - dec[4 * d + 2], tot.n - dec[4 * d + 3]) > 0)) lodo = false;
    }
    const sToday = s[last];
    const sign = sToday > 0 ? 1 : sToday < 0 ? -1 : 0;
    const spells = win[1] >= win[0] ? episodeSpells(s, win) : [];
    let today = 0;
    let hits = 0;
    let loeo = icU1 > 0;
    for (const sp of spells) {
      if (loeo && !(leaveOutIc(f1, y1, win, [sp.from, sp.to], tot) > 0)) loeo = false;
      if (sign === 0 || sp.sign !== sign) continue;
      today++;
      let sum = 0;
      let cnt = 0;
      for (let t = sp.from; t <= sp.to; t++) {
        const v = y1[t];
        if (Number.isFinite(v)) {
          sum += v;
          cnt++;
        }
      }
      const meanSign = cnt && sum < 0 ? -1 : 1;
      if (meanSign === sp.sign) hits++;
    }
    // The path at D from walkForwardFrom (seed false) equals the path from the
    // latest month t0 where no call is possible (|s| below both bars, or s
    // missing): called(t0) = 0 on both, and called(t) depends on the past only
    // through called(t − 1). Starting there gives the same result for less work.
    let callEligible = false;
    if (last >= wf) {
      let t0 = wf;
      for (let t = last; t > wf; t--) {
        if (!(Math.abs(s[t]) >= MIN_CALL_BAR)) {
          t0 = t;
          break;
        }
      }
      const path = hysteresisPath(s, f1, f12, pre.novelty.unusual, pre.inputsOk[a], [t0, last], false, B.path);
      callEligible = path[last] === 1;
    }
    out.push({
      icU1,
      icU12,
      icA,
      icB,
      decades,
      sToday,
      f1Today: f1[last],
      f12Today: f12[last],
      spellsTodaySign: today,
      hits,
      hitRate: today ? hits / today : 0,
      loeo,
      lodo,
      callEligible,
      watchEligible: Math.abs(sToday) >= absWatch,
    });
  }
  return out;
}

/**
 * evaluateOutcomes: the whole outcome-dependent pipeline for one outcome set
 * when the operative set is already decided (observed run, power, calibration
 * smoke tests): forecastRun then targetPass.
 */
export function evaluateOutcomes(ws: Workspace, y: OutcomeSet, operative: readonly (1 | 2 | 3 | 4)[]): { run: ForecastRun; targets: TargetDrawStats[] } {
  const run = forecastRun(ws, y, operative);
  return { run, targets: targetPass(ws, y, run) };
}

// ================================================================ grading

/** Inputs of the grade rule for one target in one run (observed or draw). */
export type GradeInput = {
  /** System gate of this run (and the calibration gate for the observed run). */
  gate: boolean;
  /** Penalised WY p (h = 1); NaN in draws (Strong is unreachable there while the live record is < 36 months; see gradeDraw). */
  pWYPen: number;
  /** Penalised BH q (h = 1). */
  qPen: number;
  /** One-sided placebo percentiles (h = 1, h = 12): observed vs draws, or a draw's rank percentile against the other draws. */
  pct1: number;
  pct12: number;
  icA: number;
  icB: number;
  spellsTodaySign: number;
  hitRate: number;
  loeo: boolean;
  lodo: boolean;
  revisionDependent: boolean;
  liveMonths: number;
  liveIcU: number | null;
  decisionMonth: Month;
  absSToday: number;
};

type GradeFlags = { episodes: boolean; strong: boolean; moderate: boolean; watch: boolean; grade: Grade };

/**
 * The episode condition of the Strong and Moderate grades (config
 * grades.strong.episodes): spellsTodaySign ≥ minSpells ∧ hitRate ≥ minHitRate
 * ∧ (LOEO when configured) ∧ LODO. The one rule gradeFlags and
 * record.targets[].episodes share.
 */
export function episodeCondition(g: { spellsTodaySign: number; hitRate: number; loeo: boolean; lodo: boolean }): boolean {
  return g.spellsTodaySign >= EPISODES.minSpells && g.hitRate >= EPISODES.minHitRate && (!EPISODES.loeo || g.loeo) && g.lodo;
}

function gradeFlags(g: GradeInput): GradeFlags {
  const S = GRADES.strong;
  const M = GRADES.moderate;
  const Wt = GRADES.watch;
  const episodes = episodeCondition(g);
  const ab = g.icA > 0 && g.icB > 0;
  const strong =
    g.pWYPen <= S.pWYPenMax &&
    g.pct12 >= S.h12PctMin &&
    (!S.icPositiveInAB || ab) &&
    (!S.episodes || episodes) &&
    (!S.notRevisionDependent || !g.revisionDependent) &&
    g.liveMonths >= S.liveMonthsMin &&
    (!S.liveIcPositive || (g.liveIcU !== null && g.liveIcU > 0)) &&
    g.decisionMonth >= S.earliestDecisionMonth;
  const moderate = g.qPen <= M.qBHPenMax && g.pct12 >= M.h12PctMin && (!M.icPositiveInAB || ab) && (!M.episodes || episodes);
  const pctHit = (Wt.horizons.includes(H_SHORT) && g.pct1 >= Wt.pctMin) || (Wt.horizons.includes(H_LONG) && g.pct12 >= Wt.pctMin);
  const watch = pctHit && g.absSToday >= Wt.absSMin;
  const grade: Grade = !g.gate ? "none" : strong ? "strong" : moderate ? "moderate" : watch ? "watch" : "none";
  return { episodes, strong, moderate, watch, grade };
}

/**
 * Grade rule (spec 5.5; config evaluation.grades, episodes): gate false →
 * "none". Strong: pWYPen ≤ 0.05, pct12 ≥ 90, icA > 0, icB > 0, episodes,
 * !revisionDependent, liveMonths ≥ 36, liveIcU > 0, decisionMonth ≥
 * earliestDecisionMonth. Moderate: qPen ≤ 0.10, pct12 ≥ 80, icA > 0, icB > 0,
 * episodes. Watch: (pct1 ≥ 90 or pct12 ≥ 90) and absSToday ≥ 0.75. Else
 * "none". Episodes = spellsTodaySign ≥ 8 ∧ hitRate ≥ 0.6 ∧ loeo ∧ lodo.
 * gates = every check with its value and bar (for the no-call card's
 * "lacks" lines and the basis line), in this order and with these ids:
 * - what a Moderate grade (and so a call) needs: "systemGate" (value 1/0, bar
 *   1), "q" (penalised BH q, pass ≤ bar), "pct12" (h = 12 percentile, pass ≥
 *   bar 80), "icA" and "icB" (pass > bar 0), "spells" (strong-score spells
 *   with today's sign, pass ≥ bar 8), "hitRate" (pass ≥ bar 0.6), "loeo" and
 *   "lodo" (value 1/0, bar 1);
 * - Watch: "watchPct" (max of the h = 1 and h = 12 percentiles, pass ≥ bar
 *   90), "strength" (|s(D)|, pass ≥ bar 0.75);
 * - Strong extras: "strong:pWY" (penalised WY p, pass ≤ bar 0.05),
 *   "strong:pct12" (pass ≥ bar 90), "strong:revision" (value 1 when
 *   revision-dependent, pass when 0), "strong:liveMonths" (pass ≥ bar 36),
 *   "strong:liveIc" (live IC_u, pass > bar 0), "strong:earliest" (value =
 *   months from earliestDecisionMonth to D, pass ≥ bar 0).
 * Every value is finite: a statistic that could not be computed shows as 0
 * (an IC, a percentile, the live IC when there is none) or 1 (a p or q), and
 * fails its check.
 */
export function gradeTarget(g: GradeInput): { grade: Grade; gates: GateCheck[] } {
  const f = gradeFlags(g);
  const S = GRADES.strong;
  const M = GRADES.moderate;
  const Wt = GRADES.watch;
  const pctMax = Math.max(fin(g.pct1, 0), fin(g.pct12, 0));
  const live = g.liveIcU === null ? NaN : g.liveIcU;
  const gates: GateCheck[] = [
    { gate: "systemGate", pass: g.gate, value: g.gate ? 1 : 0, bar: 1 },
    { gate: "q", pass: g.qPen <= M.qBHPenMax, value: fin(g.qPen, 1), bar: M.qBHPenMax },
    { gate: "pct12", pass: g.pct12 >= M.h12PctMin, value: fin(g.pct12, 0), bar: M.h12PctMin },
    { gate: "icA", pass: g.icA > 0, value: fin(g.icA, 0), bar: 0 },
    { gate: "icB", pass: g.icB > 0, value: fin(g.icB, 0), bar: 0 },
    { gate: "spells", pass: g.spellsTodaySign >= EPISODES.minSpells, value: g.spellsTodaySign, bar: EPISODES.minSpells },
    { gate: "hitRate", pass: g.hitRate >= EPISODES.minHitRate, value: fin(g.hitRate, 0), bar: EPISODES.minHitRate },
    { gate: "loeo", pass: g.loeo, value: g.loeo ? 1 : 0, bar: 1 },
    { gate: "lodo", pass: g.lodo, value: g.lodo ? 1 : 0, bar: 1 },
    { gate: "watchPct", pass: pctMax >= Wt.pctMin, value: pctMax, bar: Wt.pctMin },
    { gate: "strength", pass: g.absSToday >= Wt.absSMin, value: fin(g.absSToday, 0), bar: Wt.absSMin },
    { gate: "strong:pWY", pass: g.pWYPen <= S.pWYPenMax, value: fin(g.pWYPen, 1), bar: S.pWYPenMax },
    { gate: "strong:pct12", pass: g.pct12 >= S.h12PctMin, value: fin(g.pct12, 0), bar: S.h12PctMin },
    { gate: "strong:revision", pass: !g.revisionDependent, value: g.revisionDependent ? 1 : 0, bar: 0 },
    { gate: "strong:liveMonths", pass: g.liveMonths >= S.liveMonthsMin, value: g.liveMonths, bar: S.liveMonthsMin },
    { gate: "strong:liveIc", pass: live > 0, value: fin(live, 0), bar: 0 },
    { gate: "strong:earliest", pass: g.decisionMonth >= S.earliestDecisionMonth, value: monthDiff(S.earliestDecisionMonth, g.decisionMonth), bar: 0 },
  ];
  return { grade: f.grade, gates };
}

const GRADE_RANK: Readonly<Record<Grade, number>> = { none: 0, watch: 1, moderate: 2, strong: 3 };

/** The grade an oversize target is capped at (amendment A9; config calibration.onOversize.target, "watch"). */
const OVERSIZE_CAP: Grade = EV.calibration.onOversize.target;

function minGrade(a: Grade, b: Grade): Grade {
  return GRADE_RANK[a] <= GRADE_RANK[b] ? a : b;
}

/**
 * Integrity caps on the observed grade (spec 5.6): null off-centre ("mean of
 * the null IC per test": |mean null IC| > 0.01 for the target's h = 1 OR h = 12
 * test; the record's nullMean shows h = 1) → at most Watch; splice-sensitive →
 * at most Watch; novelty ≥ 99th percentile at D → at most Watch (all targets);
 * revision-dependent → no Strong (already in gradeTarget); calibration
 * oversize (amendment A9: the target's h = 1 test rejected more than
 * maxRejection of the time in the accepted calibration) → at most
 * calibration.onOversize.target (Watch). Draws apply no integrity caps (they
 * are properties of the observed run) EXCEPT the calibration-oversize cap,
 * which runMainFamily applies to every draw's grade too, so the chance
 * meter's call counts follow the same rule (A9). Ladder rungs with an
 * off-centre null are reported through ladder[].nullMean (no grade to cap).
 */
export function capGrade(grade: Grade, flags: { nullOffCentre: boolean; spliceSensitive: boolean; novelty: boolean; calibrationOversize?: boolean }): Grade {
  const I = EV.integrity;
  let g = grade;
  if (flags.nullOffCentre) g = minGrade(g, I.nullCentring.cap);
  if (flags.spliceSensitive) g = minGrade(g, I.spliceSensitivity.cap);
  if (flags.novelty) g = minGrade(g, I.novelty.cap);
  if (flags.calibrationOversize) g = minGrade(g, OVERSIZE_CAP);
  return g;
}

function callGrade(grade: Grade): boolean {
  return grade === "moderate" || grade === "strong";
}

/**
 * Call now (spec 4.7) for the observed run: grade ∈ {moderate, strong},
 * callEligible with the observed seed (the target was a call in the previous
 * committed regime-now, else the walk-forward path at D − 1), not flagged null
 * off-centre or splice-sensitive, target not stale. Draws use
 * grade ∈ {moderate, strong} ∧ their own callEligible (conditions 1–5).
 */
export function isCallNow(grade: Grade, stats: TargetDrawStats, flags: { nullOffCentre: boolean; spliceSensitive: boolean; stale: boolean }): boolean {
  return callGrade(grade) && stats.callEligible && !flags.nullOffCentre && !flags.spliceSensitive && !flags.stale;
}

function watchRule(grade: Grade, watchEligible: boolean, gate: boolean, isCall: boolean, stale: boolean): boolean {
  return gate && !isCall && grade !== "none" && watchEligible && !stale;
}

/**
 * The ONE Watch rule, used for the Watch cards (takeaways.buildCards), the
 * observed and per-draw Watch counts of the chance meter (and watchOnMain),
 * the log's watch list and history.status "W" at D: gate ∧ !isCall ∧ grade ≠
 * "none" ∧ watchEligible (|s(D)| ≥ grades.watch.absSMin) ∧ !stale. A Moderate
 * or Strong target that is not a call (e.g. f1 and f12 disagree) is therefore
 * a Watch card sized 0 (CardSchema allows kind "watch" with any grade). The
 * EQ_DUR rule (calls.spreadOnlyIfNoLegCall) is applied after both flags, in
 * the observed run and in every draw alike: when EQ or DUR is a call, EQ_DUR
 * is neither a call nor a Watch item (the leg's card carries it). Counts are
 * uncapped (calls.maxCards limits the cards shown, not the counts).
 */
export function isWatchNow(grade: Grade, stats: TargetDrawStats, flags: { gate: boolean; isCall: boolean; stale: boolean }): boolean {
  return watchRule(grade, stats.watchEligible, flags.gate, flags.isCall, flags.stale);
}

/** The EQ_DUR rule on call / Watch flags (in place). */
function spreadRule(isCall: boolean[], isWatch: boolean[]): void {
  if (!CONFIG.calls.spreadOnlyIfNoLegCall) return;
  if (isCall[TARGET_INDEX.EQ] || isCall[TARGET_INDEX.DUR]) {
    isCall[EQ_DUR_INDEX] = false;
    isWatch[EQ_DUR_INDEX] = false;
  }
}

// ================================================================ the main family (two passes)

/** Per-draw results of the main family (columns per test, rows per draw), kept for p values, power and the chance meter. */
export type MainFamilyResult = {
  family: DrawFamily;
  observed: {
    ladder: LadderStats;
    rows: LadderRow[];
    operative: (1 | 2 | 3 | 4)[];
    gate: boolean;
    run: ForecastRun;
    targets: TargetDrawStats[];
  };
  /** Pass 1: per rung r (0..3) the draws' icU, icA, icB (length D). */
  ladderDraws: { icU: Float64Array[]; icA: Float64Array[]; icB: Float64Array[] };
  /**
   * Pass 1, per draw: the draw's OWN ladder selection (operative mask over
   * rungs 1–4, bit r − 1; a diagnostic; an oversize rung of amendment A9
   * cannot pass here either) and gate. drawGate is the one
   * system-level quantity the re-selection feeds: its mean is
   * chance.gateOpenRate, how often chance alone opens the gate. Nothing else
   * reads them (the per-target null, the grades and the chance meter's Watch
   * and call counts hold the observed selection fixed: F1).
   */
  drawOperative: Uint8Array;
  drawGate: Uint8Array;
  /**
   * Pass 2: per TargetId the draws' statistics (length D each) under the
   * CONDITIONAL null: every draw re-runs the forecasts with the observed
   * operative set held fixed (reviewer fix F1; spec 5.4 re-runs the
   * selection too, which made this null a point mass at 0).
   */
  targetDraws: { icU1: Float64Array[]; icU12: Float64Array[]; sToday: Float64Array[] };
  /** Per draw, under the conditional null (observed operative set and observed ladder gate; the calibration-oversize Watch cap of amendment A9; chanceMeter zeroes Watch and calls when the effective gate is closed): Watch count, call count, raw passes among the 26 main-family tests (ladder 4 from pass 1, h1 11, h12 11). */
  drawWatch: Uint16Array;
  drawCalls: Uint16Array;
  drawRawPasses: Uint16Array;
  /** Per TargetId: grade of the observed run before integrity caps and before the calibration gate. */
  gradesUncapped: Grade[];
  /** Observed per-target test results (h1 p, pct, pWY, pPen, q; h12 pct). */
  tests: { h1: { p: number; pct: number; pWY: number; pPen: number; q: number }[]; h12: { p: number; pct: number }[] };
};

/** The observed grade input of target a from a main-family result. */
function observedGradeInput(main: MainFamilyResult, a: number, o: { gate: boolean; live: readonly TargetEvaluation["live"][]; revisionDependent: readonly boolean[]; decisionMonth: Month }): GradeInput {
  const t = main.observed.targets[a];
  const h1 = main.tests.h1[a];
  return {
    gate: o.gate,
    pWYPen: h1.pWY,
    qPen: h1.q,
    pct1: h1.pct,
    pct12: main.tests.h12[a].pct,
    icA: t.icA,
    icB: t.icB,
    spellsTodaySign: t.spellsTodaySign,
    hitRate: t.hitRate,
    loeo: t.loeo,
    lodo: t.lodo,
    revisionDependent: o.revisionDependent[a] ?? false,
    liveMonths: o.live[a]?.months ?? 0,
    liveIcU: o.live[a]?.icU ?? null,
    decisionMonth: o.decisionMonth,
    absSToday: Math.abs(t.sToday),
  };
}

/**
 * The main family for one Precomputed and one (observed or blinded) outcome
 * set, over family = drawFamily("main", windows.main) (forward shifts only,
 * L − 119 draws: amendment A8):
 * 1. pass 1: ladderPass on the observed set and on every draw (applyDrawSet
 *    into reused buffers);
 * 2. observed ladder rows and operative set; per-draw ladder selection from
 *    rank p (rankPValues per rung) and rank pctB;
 * 3. pass 2: forecastRun + targetPass for the observed set and for every
 *    draw, both with the OBSERVED operative set (the conditional per-target
 *    null, reviewer fix F1; the draws' own selections from step 2 are kept as
 *    drawOperative / drawGate, and drawGate feeds only chance.gateOpenRate);
 * 4. observed per-target tests (observedP, percentile, westfallYoung ×
 *    K_spec, BH × K_spec) and observed uncapped grades (live record from
 *    `live`, revision flags from `revisionDependent`);
 * 5. per-draw grades under the conditional null, gate = the observed gate
 *    (rank p → BH within the draw × K_spec; rank percentiles; episode
 *    conditions; Strong evaluated only when live.months ≥ 36; an oversize
 *    target capped at Watch, as in the observed run), Watch and call counts
 *    with the observed run's rules (isCallNow, isWatchNow, the EQ_DUR rule),
 *    raw passes at rawPassPct.
 * oversize (amendment A9; evaluate.calibrationGate's lists for the accepted
 * calibration file, empty by default): an oversize rung cannot pass in the
 * observed selection (steps 2–3: it cannot open the gate or join the
 * operative set; its row carries oversize true) nor in any draw's own
 * re-selection (drawGate, hence chance.gateOpenRate); an oversize target's
 * grade is capped at calibration.onOversize.target (Watch) in every draw of
 * step 5. gradesUncapped stays the observed grade before that cap (runEvaluation
 * applies it with the integrity caps). An oversize test lends the others
 * nothing: an oversize target stays in the h = 1 Westfall-Young and BH
 * families (m = 11) but the other targets' adjustments see its p as 1, and an
 * oversize rung stays in Holm (m = 4) with p = 1 for the other rungs, observed
 * and per draw; its own adjusted p values are those of the unmasked family
 * (lead decisions A9-STAT-1 and A9-STAT-2, 2026-12-21, ENGINE.md section 12
 * item 14). No raw p changes. The calibration (scripts/
 * regime-calibrate.ts) runs with no oversize lists: what it measures is the
 * engine as built.
 * The observed run of step 3 is evaluated in a workspace of its own (or
 * copied with copyRun) BEFORE the draws reuse ws: forecastRun returns views
 * of the workspace buffers (ALIASING), and observed.run must survive the
 * 539 draws (L = 658).
 * onProgress is called every 100 draws (the build logs timing); done counts
 * both passes, total = 2 × draws.
 * In draws a target is stale when its inputsOk at D is 0 (precompute folds
 * health.targetsOk into it), the same information the observed run reads
 * from staleTargets.
 */
export function runMainFamily(
  ws: Workspace,
  y: OutcomeSet,
  opts: {
    family: DrawFamily;
    live: TargetEvaluation["live"][];
    revisionDependent: readonly boolean[];
    decisionMonth: Month;
    onProgress?: (done: number, total: number) => void;
    oversize?: CalibrationOversize;
  },
): MainFamilyResult {
  const pre = ws.pre;
  const fam = opts.family;
  const blocked = RUNGS.map((r) => opts.oversize?.rungs.some((x) => x.rung === r) ?? false);
  const capT = TARGET_IDS.map((id) => opts.oversize?.targets.some((t) => t.target === id) ?? false);
  const nD = fam.draws.length;
  const w0 = fam.window[0];
  const last = pre.cal.n - 1;
  const total = 2 * nD;
  let done = 0;
  const tick = (): void => {
    done++;
    if (opts.onProgress && (done % 100 === 0 || done === total)) opts.onProgress(done, total);
  };

  // ---- pass 1
  const obsLadder = ladderPass(ws, y);
  const ld = {
    icU: RUNGS.map(() => new Float64Array(nD)),
    icA: RUNGS.map(() => new Float64Array(nD)),
    icB: RUNGS.map(() => new Float64Array(nD)),
  };
  // Draw buffers hold the observed outcomes outside the family window (set
  // once); each draw rewrites the window only (placebo.applyDrawWindow), which
  // equals applyDrawSet. Pass 1 reads y^1 only.
  const buf = outcomeBuffers(y);
  for (let a = 0; a < y.y1.length; a++) buf.y1[a].set(y.y1[a]);
  for (let a = 0; a < y.y12.length; a++) buf.y12[a].set(y.y12[a]);
  for (let k = 0; k < nD; k++) {
    for (let a = 0; a < y.y1.length; a++) applyDrawWindow(y.y1[a], fam.maps[k], w0, buf.y1[a]);
    const st = ladderPass(ws, buf);
    for (let r = 0; r < 4; r++) {
      ld.icU[r][k] = st.icU[r];
      ld.icA[r][k] = st.icA[r];
      ld.icB[r][k] = st.icB[r];
    }
    tick();
  }

  // ---- observed ladder rows and selection
  const months = pre.cal.months;
  const pObs: number[] = [];
  const pctBObs: number[] = [];
  for (let r = 0; r < 4; r++) {
    pObs.push(observedP(obsLadder.icU[r], ld.icU[r]));
    pctBObs.push(percentile(obsLadder.icB[r], ld.icB[r]));
  }
  const sel = selectLadder(pObs, pctBObs, obsLadder, blocked);
  const rows: LadderRow[] = RUNGS.map((rung, r) => {
    const w = r < 3 ? pre.windows.main : pre.windows.rung4;
    return {
      rung,
      window: [months[Math.max(0, w[0])], months[Math.max(0, Math.min(last, w[1]))]] as [Month, Month],
      icU: fin(obsLadder.icU[r], 0),
      pct: percentile(obsLadder.icU[r], ld.icU[r]),
      pPen: sel.pPen[r],
      pHolm: sel.pHolm[r],
      icA: fin(obsLadder.icA[r], 0),
      icB: fin(obsLadder.icB[r], 0),
      pctB: pctBObs[r],
      pass: sel.pass[r],
      nullMean: fin(nullMean(ld.icU[r]), 0),
      p: nanTo1(pObs[r]),
      oversize: blocked[r],
    };
  });

  // ---- per-draw ladder selection
  const rpL = ld.icU.map(rankPValues);
  const rpctB = ld.icB.map(rankPercentiles);
  const rpctL = ld.icU.map(rankPercentiles);
  const drawOperative = new Uint8Array(nD);
  const drawGate = new Uint8Array(nD);
  {
    const p = [0, 0, 0, 0];
    const pb = [0, 0, 0, 0];
    const ia = new Float64Array(4);
    const ib = new Float64Array(4);
    for (let k = 0; k < nD; k++) {
      for (let r = 0; r < 4; r++) {
        p[r] = rpL[r][k];
        pb[r] = rpctB[r][k];
        ia[r] = ld.icA[r][k];
        ib[r] = ld.icB[r][k];
      }
      const s = selectLadder(p, pb, { icA: ia, icB: ib }, blocked);
      let bits = 0;
      for (const rung of s.operative) bits |= 1 << (rung - 1);
      drawOperative[k] = bits;
      drawGate[k] = s.gate ? 1 : 0;
    }
  }

  // ---- pass 2, observed (copied before the draws reuse the workspace)
  const run0 = forecastRun(ws, y, sel.operative);
  const tObs = targetPass(ws, y, run0);
  const obsRun = copyRun(run0);

  // ---- pass 2, draws: the per-target null with the OBSERVED operative set
  // held fixed (reviewer fix F1). Everything else is re-run on the shifted
  // outcomes (b_1, b_12, γ, rung-4 tilts, f, s, the per-target statistics and
  // the grade logic); only the ladder selection is not. With each draw's own
  // selection (spec 5.4 read literally) ~99% of draws select nothing, so the
  // per-target null was a point mass at IC 0 and any positive observed IC
  // looked significant once the observed gate opened (a partial null's null
  // targets were graded). The re-selection still runs in pass 1
  // (drawOperative, drawGate); drawGate feeds chance.gateOpenRate (how often
  // chance alone opens the gate) and nothing else.
  // With an empty observed operative set forecastRun does not read the
  // outcomes (f ≡ 0, s = callStrength(0)), so one zero run serves every draw.
  const condOps = sel.operative;
  const zeroRun = condOps.length === 0 ? copyRun(forecastRun(ws, y, [], { detail: false })) : null;
  const F = (): Float64Array[] => TARGET_IDS.map(() => new Float64Array(nD));
  const U = (): Uint8Array[] => TARGET_IDS.map(() => new Uint8Array(nD));
  const td = { icU1: F(), icU12: F(), sToday: F(), icA: F(), icB: F(), spells: F(), hit: F(), loeo: U(), lodo: U(), callEl: U(), watchEl: U() };
  for (let k = 0; k < nD; k++) {
    for (let a = 0; a < y.y1.length; a++) applyDrawWindow(y.y1[a], fam.maps[k], w0, buf.y1[a]);
    for (let a = 0; a < y.y12.length; a++) applyDrawWindow(y.y12[a], fam.maps[k], w0, buf.y12[a]);
    const run = zeroRun ?? forecastRun(ws, buf, condOps, { detail: false });
    const st = targetPass(ws, buf, run);
    for (let a = 0; a < N_TARGETS; a++) {
      const x = st[a];
      td.icU1[a][k] = x.icU1;
      td.icU12[a][k] = x.icU12;
      td.sToday[a][k] = x.sToday;
      td.icA[a][k] = x.icA;
      td.icB[a][k] = x.icB;
      td.spells[a][k] = x.spellsTodaySign;
      td.hit[a][k] = x.hitRate;
      td.loeo[a][k] = x.loeo ? 1 : 0;
      td.lodo[a][k] = x.lodo ? 1 : 0;
      td.callEl[a][k] = x.callEligible ? 1 : 0;
      td.watchEl[a][k] = x.watchEligible ? 1 : 0;
    }
    tick();
  }

  // ---- observed per-target tests
  const p1: number[] = [];
  const h1Tests: MainFamilyResult["tests"]["h1"] = [];
  const h12Tests: MainFamilyResult["tests"]["h12"] = [];
  for (let a = 0; a < N_TARGETS; a++) {
    p1.push(observedP(tObs[a].icU1, td.icU1[a]));
    h12Tests.push({ p: nanTo1(observedP(tObs[a].icU12, td.icU12[a])), pct: percentile(tObs[a].icU12, td.icU12[a]) });
  }
  const rp1 = td.icU1.map(rankPValues);
  // Amendment A9, lead decision A9-STAT-1 (2026-12-21): an oversize target
  // stays in the m = 11 family but enters the others' WY and BH as p = 1
  // (its draws still enter WY's successive minima, so the others' adjusted p
  // can only rise). It cannot help another target qualify. Its own pWY and q
  // are those of the unmasked family: what it would have scored.
  const anyCap = capT.some(Boolean);
  const p1Masked = anyCap ? p1.map((x, a) => (capT[a] ? 1 : x)) : p1;
  const wyFull = westfallYoung(p1, rp1);
  const bhFull = benjaminiHochberg(p1);
  const wyMasked = anyCap ? westfallYoung(p1Masked, rp1) : wyFull;
  const bhMasked = anyCap ? benjaminiHochberg(p1Masked) : bhFull;
  const wy = wyFull.map((x, a) => (capT[a] ? x : wyMasked[a]));
  const bh = bhFull.map((x, a) => (capT[a] ? x : bhMasked[a]));
  for (let a = 0; a < N_TARGETS; a++) {
    h1Tests.push({
      p: nanTo1(p1[a]),
      pct: percentile(tObs[a].icU1, td.icU1[a]),
      pWY: Math.min(1, K_SPEC * nanTo1(wy[a])),
      pPen: penalise(nanTo1(p1[a])),
      q: Math.min(1, K_SPEC * bh[a]),
    });
  }
  const partial: MainFamilyResult = {
    family: fam,
    observed: { ladder: obsLadder, rows, operative: sel.operative, gate: sel.gate, run: obsRun, targets: tObs },
    ladderDraws: ld,
    drawOperative,
    drawGate,
    targetDraws: { icU1: td.icU1, icU12: td.icU12, sToday: td.sToday },
    drawWatch: new Uint16Array(nD),
    drawCalls: new Uint16Array(nD),
    drawRawPasses: new Uint16Array(nD),
    gradesUncapped: [],
    tests: { h1: h1Tests, h12: h12Tests },
  };
  const gOpts = { gate: sel.gate, live: opts.live, revisionDependent: opts.revisionDependent, decisionMonth: opts.decisionMonth };
  for (let a = 0; a < N_TARGETS; a++) partial.gradesUncapped.push(gradeFlags(observedGradeInput(partial, a, gOpts)).grade);

  // ---- per-draw grades, counts and raw passes
  const rpct1 = td.icU1.map(rankPercentiles);
  const rpct12 = td.icU12.map(rankPercentiles);
  const strongReachable = TARGET_IDS.some((_, a) => (opts.live[a]?.months ?? 0) >= GRADES.strong.liveMonthsMin);
  const rawPct = EV.chance.rawPassPct;
  const staleAtD = TARGET_IDS.map((_, a) => !(last >= 0 && pre.inputsOk[a][last] === 1));
  const pk = new Array<number>(N_TARGETS).fill(1);
  const pkMasked = new Array<number>(N_TARGETS).fill(1);
  const isCall = new Array<boolean>(N_TARGETS).fill(false);
  const isWatch = new Array<boolean>(N_TARGETS).fill(false);
  const g: GradeInput = {
    gate: false,
    pWYPen: NaN,
    qPen: 1,
    pct1: 0,
    pct12: 0,
    icA: 0,
    icB: 0,
    spellsTodaySign: 0,
    hitRate: 0,
    loeo: false,
    lodo: false,
    revisionDependent: false,
    liveMonths: 0,
    liveIcU: null,
    decisionMonth: opts.decisionMonth,
    absSToday: 0,
  };
  for (let k = 0; k < nD; k++) {
    // The conditional null keeps the observed operative set, hence the observed gate (F1).
    const gate = sel.gate;
    for (let a = 0; a < N_TARGETS; a++) pk[a] = rp1[a][k];
    // A9-STAT-1, as in the observed run: the others see an oversize target as p = 1; it keeps its own unmasked q and pWY.
    const qkFull = benjaminiHochberg(pk);
    const wykFull = strongReachable ? westfallYoung(pk, rp1) : null;
    let qk = qkFull;
    let wyk = wykFull;
    if (anyCap) {
      for (let a = 0; a < N_TARGETS; a++) pkMasked[a] = capT[a] ? 1 : pk[a];
      const qkM = benjaminiHochberg(pkMasked);
      const wykM = strongReachable ? westfallYoung(pkMasked, rp1) : null;
      qk = qkFull.map((x, a) => (capT[a] ? x : qkM[a]));
      wyk = wykFull && wykM ? wykFull.map((x, a) => (capT[a] ? x : wykM[a])) : null;
    }
    let raw = 0;
    for (let r = 0; r < 4; r++) if (rpctL[r][k] >= rawPct) raw++;
    for (let a = 0; a < N_TARGETS; a++) {
      if (rpct1[a][k] >= rawPct) raw++;
      if (rpct12[a][k] >= rawPct) raw++;
      g.gate = gate;
      g.pWYPen = wyk ? Math.min(1, K_SPEC * nanTo1(wyk[a])) : NaN;
      g.qPen = Math.min(1, K_SPEC * qk[a]);
      g.pct1 = rpct1[a][k];
      g.pct12 = rpct12[a][k];
      g.icA = td.icA[a][k];
      g.icB = td.icB[a][k];
      g.spellsTodaySign = td.spells[a][k];
      g.hitRate = td.hit[a][k];
      g.loeo = td.loeo[a][k] === 1;
      g.lodo = td.lodo[a][k] === 1;
      g.liveMonths = opts.live[a]?.months ?? 0;
      g.liveIcU = opts.live[a]?.icU ?? null;
      g.absSToday = Math.abs(td.sToday[a][k]);
      const graded = gradeFlags(g).grade;
      // amendment A9: an oversize target is capped at Watch in every draw, as in the observed run
      const grade = capT[a] ? minGrade(graded, OVERSIZE_CAP) : graded;
      isCall[a] = callGrade(grade) && td.callEl[a][k] === 1 && !staleAtD[a];
      isWatch[a] = watchRule(grade, td.watchEl[a][k] === 1, gate, isCall[a], staleAtD[a]);
    }
    spreadRule(isCall, isWatch);
    let calls = 0;
    let watch = 0;
    for (let a = 0; a < N_TARGETS; a++) {
      if (isCall[a]) calls++;
      if (isWatch[a]) watch++;
    }
    partial.drawCalls[k] = calls;
    partial.drawWatch[k] = watch;
    partial.drawRawPasses[k] = raw;
  }
  return partial;
}

// ================================================================ other families

/** Family tests of one family from observed statistics and draws (shared by macro and pricing): p, pct, pPen, Holm across the family, null mean. A NaN statistic gets p = 1 and percentile 0; a family without finite draws has null mean 0. */
export function familyTests(ids: readonly FamilyTest["id"][], observed: readonly number[], draws: readonly Float64Array[]): FamilyTest[] {
  const p = ids.map((_, i) => nanTo1(observedP(observed[i], draws[i])));
  const pPen = p.map(penalise);
  const pHolm = holm(pPen);
  return ids.map((id, i) => ({
    id,
    stat: observed[i],
    pct: percentile(observed[i], draws[i]),
    p: p[i],
    pPen: pPen[i],
    pHolm: pHolm[i],
    nullMean: fin(nullMean(draws[i]), 0),
  }));
}

/** Macro family (spec 5.4 macro row): draws over windows.macro (888 at D = 2026-11); per draw both outcomes via macro.mapMacro + macro.runMacro(detail false); observed p, pct, pPen, Holm over 2; supported = pHolm ≤ alpha ∧ (REC: loro ok). loro ok = every leave-one-recession-out dBrier > 0, and at least one recession left out. */
export function runMacroFamily(macro: MacroResult, weights: AnalogWeights, windows: EvalWindows): { tests: EvaluationResult["macro"]; draws: Float64Array[]; family: DrawFamily } {
  const fam = drawFamily("macro", windows.macro);
  const nD = fam.draws.length;
  const w0 = fam.window[0];
  const draws: Float64Array[] = [];
  for (const id of MACRO_OUTCOME_IDS) {
    const prep = macro.prepared[id];
    const out = new Float64Array(nD);
    let into: MacroPrepared | undefined;
    for (let k = 0; k < nD; k++) {
      into = mapMacro(prep, fam.maps[k], w0, into);
      out[k] = runMacro(into, weights, { detail: false }).dBrier;
    }
    draws.push(out);
  }
  const ids = MACRO_OUTCOME_IDS.map((id) => `macro:${id}` as TestId);
  const observed = MACRO_OUTCOME_IDS.map((id) => macro.runs[id].dBrier);
  const tests = familyTests(ids, observed, draws);
  const alpha = CONFIG.macroOutcomes.alpha;
  const loroOk = macro.loro.length > 0 && macro.loro.every((l) => l.dBrier > 0);
  const res = {} as EvaluationResult["macro"];
  MACRO_OUTCOME_IDS.forEach((id: MacroOutcomeId, i) => {
    const usesLoro = macroOutcome(id).loro;
    res[id] = { ...tests[i], supported: tests[i].pHolm <= alpha && (!usesLoro || loroOk), loroOk: usesLoro ? loroOk : null };
  });
  return { tests: res, draws, family: fam };
}

/** Pricing families (one per row, window [pricing.start, D − knownLag]); per draw pricing.mapPricing + pricing.pricingIcU; Holm over 3 on penalised p; badge = pHolm ≤ alpha. */
export function runPricingFamily(pricing: PricingResult, windows: EvalWindows): { tests: EvaluationResult["pricing"]; draws: Float64Array[]; families: DrawFamily[] } {
  const families: DrawFamily[] = [];
  const draws: Float64Array[] = [];
  for (const id of PRICING_IDS) {
    const fam = drawFamily(`pricing:${id}`, windows.pricing[id]);
    families.push(fam);
    const prep = pricing.prepared[id];
    const out = new Float64Array(fam.draws.length);
    let into: PricingPrepared | undefined;
    for (let k = 0; k < fam.draws.length; k++) {
      into = mapPricing(prep, fam.maps[k], fam.window[0], into);
      out[k] = pricingIcU(into);
    }
    draws.push(out);
  }
  const ids = PRICING_IDS.map((id) => `pricing:${id}` as TestId);
  const observed = PRICING_IDS.map((id) => pricing.runs[id].icU);
  const tests = familyTests(ids, observed, draws);
  const res = {} as EvaluationResult["pricing"];
  PRICING_IDS.forEach((id, i) => {
    res[id] = { ...tests[i], badge: tests[i].pHolm <= CONFIG.pricing.alpha };
  });
  return { tests: res, draws, families };
}

// ================================================================ reported extras

function identicallyZero(f: Vec, range: Range): boolean {
  const hi = Math.min(range[1], f.length - 1);
  for (let t = Math.max(0, range[0]); t <= hi; t++) if (Number.isFinite(f[t]) && f[t] !== 0) return false;
  return true;
}

/** 1/RMS of the finite values of x over range (0 when none or RMS = 0). */
function invRms(x: Vec, range: Range): number {
  let ss = 0;
  let n = 0;
  const hi = Math.min(range[1], x.length - 1);
  for (let t = Math.max(0, range[0]); t <= hi; t++) {
    const v = x[t];
    if (Number.isFinite(v)) {
      ss += v * v;
      n++;
    }
  }
  return n && ss > 0 ? 1 / Math.sqrt(ss / n) : 0;
}

/**
 * Power (spec 5.8 with amendments A5 and A8) on the base variant: for each ρ
 * in evaluation.power.rhos and each power draw (placebo.powerDraws over the
 * main window: offsetStride, maxDraws and power.directions, i.e. every 2nd
 * forward offset, the first 200, matching the main family's forward-only
 * null):
 * y_sim = ρ·x̃ + √(1 − ρ²)·y_shifted, x̃ = the tested predictor standardised
 * to unit RMS over the test window (ladder rung k: ĉ^1 / x⊥ / x4⊥ of the
 * observed run; per target: the observed f1, or, when it is identically zero
 * over the window (no-edge, which spec 5.9 still shows with power and MDE,
 * and the usual case in blind runs), the descriptive f1 = ĉ^op[mask 7] of
 * descriptiveScores, EQ_DUR re-standardised), y_shifted = the draw-mapped
 * observed y^1 (NaN where either is missing). The tested predictor is FIXED
 * in every simulated dataset, and its statistic IC_u(x̃, y_sim) is compared
 * against a placebo null of a statistic of the same kind (no nested placebo):
 * - ladder rung k (1–4): the main family's real ladder null (pass 1, rung k);
 *   the rung passes if, with the other rungs' observed penalised p, Holm and
 *   the A/B/pctB conditions pass. Rung 4 (reviewer fix F3): x4⊥ is the
 *   observed x4⊥, held fixed, and the statistic is its pooled IC_u with y_sim
 *   over the rung-4 window with the A/B split (re-running ladderPass on y_sim
 *   re-estimated γ4 and the tilts from y_sim, so the injected relation was
 *   not the one tested);
 * - a single target (reviewer fix F2): the null of the FIXED predictor,
 *   IC_u(x̃_a, y^1_a∘σ_k) over the main family's draws σ_k (the conditional
 *   null of runMainFamily re-estimates the forecast per draw, and before F1
 *   it was a point mass at 0; neither is the null of a fixed x̃). The
 *   simulated dataset carries ρ in target a only; every other target b keeps
 *   its own fixed predictor against y_shifted (null). Target a passes if
 *   K_spec × its Westfall-Young step-down adjusted p (westfallYoung over the
 *   11 targets with the null's rank p) ≤ alpha. Per-target power assumes the
 *   system gate is open (grades need it).
 * oversize (amendment A9, the accepted calibration's lists; lead decisions
 * A9-STAT-1/2): an oversize rung or target cannot pass, so its power is 0
 * and its mde null; in the other tests' corrections it enters as p = 1 (a
 * blocked rung's penalised p in Holm; an oversize target's observed p in
 * WY, its null draws still in the successive minima), as in the real test.
 * power = share of passing draws; mde[test] = smallest ρ with power ≥
 * mdePower, else null. power is never NaN (schema ProbSchema): a test with no
 * usable month has power 0. Tests: ladder:r1..r4 and h1:<target> (macro and
 * pricing power not computed; ENGINE.md open issue).
 *
 * Standardisation is per target (x̃_a = x_a / RMS_a over the window), so every
 * target's simulated outcome carries correlation ρ with its own predictor;
 * the statistic is the test's own (pooled IC_u of the raw predictor).
 */
export function powerAnalysis(
  ws: Workspace,
  y: OutcomeSet,
  main: MainFamilyResult,
  oversize: CalibrationOversize = { rungs: [], targets: [] },
): { power: PowerRow[]; mde: Record<string, number | null> } {
  const pre = ws.pre;
  const B = bufsOf(ws);
  const W = pre.windows;
  const n = pre.cal.n;
  const P = EV.power;
  const rhos = P.rhos;
  const tests: TestId[] = [...RUNGS.map((r) => `ladder:r${r}` as TestId), ...TARGET_IDS.map((id) => `h1:${id}` as TestId)];
  const nT = tests.length;
  const passes = tests.map(() => new Float64Array(rhos.length));
  const usable = new Array<boolean>(nT).fill(false);
  const [m0, m1] = W.main;
  const L = m1 - m0 + 1;
  let nPD = 0;

  if (L >= 2 * EV.placebo.minOffset + 1) {
    const draws = powerDraws(L);
    const maps = draws.map((d) => drawMap(d, m0, m1));
    nPD = draws.length;

    // tested predictors and their unit-RMS scales
    const sc = pre.scores;
    ladderPass(ws, y);
    const x4: Vec[] = B.x4.map((v) => v.slice());
    const ladderX: (readonly Vec[])[] = [sc.cHat[0], sc.xPerp[0], sc.xPerp[1], x4];
    const ladderWin: Range[] = [W.main, W.main, W.main, W.rung4];
    const ladderScale = ladderX.map((xs, r) => xs.slice(0, N_PRIMITIVE).map((x) => invRms(x, ladderWin[r])));
    const desc = descriptiveF(pre);
    const tgtX: Vec[] = TARGET_IDS.map((_, a) => (identicallyZero(main.observed.run.f1[a], W.h1[a]) ? desc[a] : main.observed.run.f1[a]));
    const tgtScale = tgtX.map((x, a) => invRms(x, W.h1[a]));
    for (let r = 0; r < 4; r++) usable[r] = ladderScale[r].some((s) => s > 0);
    for (let a = 0; a < N_TARGETS; a++) usable[4 + a] = tgtScale[a] > 0;

    // ladder nulls (pass 1 of the main family)
    const nullL = main.ladderDraws.icU.map(sortedFinite);
    const nullB = main.ladderDraws.icB.map(sortedFinite);
    // Amendment A9 as in the real test (lead decisions A9-STAT-1/2): an oversize rung or target cannot pass, so its power is 0,
    // and the other tests' corrections see it as p = 1.
    const blockedR = RUNGS.map((r) => oversize.rungs.some((x) => x.rung === r));
    const capA = TARGET_IDS.map((id) => oversize.targets.some((t) => t.target === id));
    const obsPPen = main.observed.rows.map((row, r) => (blockedR[r] ? penalise(1) : row.pPen));
    const alphaL = LADDER_FAMILY.alpha ?? 0.05;
    const alphaT = H1_FAMILY.alpha ?? 0.05;
    const minPctB = LADDER_FAMILY.minPctB ?? 0;
    const needAB = LADDER_FAMILY.icPositiveInAB ?? true;
    const ladderPasses = (r: number, ic: number, icA: number, icB: number): boolean => {
      const pp = obsPPen.slice();
      pp[r] = penalise(nanTo1(observedPSorted(ic, nullL[r])));
      const ph = holm(pp);
      return ph[r] <= alphaL && (!needAB || (icA > 0 && icB > 0)) && percentileSorted(icB, nullB[r]) >= minPctB;
    };

    // per-target null of the fixed tested predictor over the main family's draws (F2)
    const fam = main.family;
    const nMain = fam.draws.length;
    const nullX = TARGET_IDS.map(() => new Float64Array(nMain).fill(NaN));
    {
      const tmp = new Float64Array(n);
      for (let k = 0; k < nMain; k++) {
        for (let a = 0; a < N_TARGETS; a++) {
          if (!usable[4 + a]) continue;
          applyDraw(y.y1[a], fam.maps[k], fam.window[0], tmp);
          nullX[a][k] = icU(tgtX[a], tmp, W.h1[a]);
        }
      }
    }
    const nullXSorted = nullX.map(sortedFinite);
    const rpX = nullX.map(rankPValues);

    const yS: Vec[] = TARGET_IDS.map(() => new Float64Array(n));
    const split = W.split;
    const SIM = new Float64Array(3);
    /** Pooled IC_u of the fixed predictor xs (primitive targets) with ρ·x̃ + c·y_shifted over win, and its A/B parts, into SIM. */
    const pooledSim = (xs: readonly Vec[], scale: readonly number[], win: Range, rho: number, c: number): void => {
      let axy = 0;
      let axx = 0;
      let ayy = 0;
      let an = 0;
      let bxy = 0;
      let bxx = 0;
      let byy = 0;
      let bn = 0;
      for (let a = 0; a < N_PRIMITIVE; a++) {
        const x = xs[a];
        const s = scale[a];
        const ya = yS[a];
        for (let t = Math.max(0, win[0]); t <= win[1]; t++) {
          const xv = x[t];
          const yv = ya[t];
          if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
          const v = rho * xv * s + c * yv;
          if (t < split) {
            axy += xv * v;
            axx += xv * xv;
            ayy += v * v;
            an++;
          } else {
            bxy += xv * v;
            bxx += xv * xv;
            byy += v * v;
            bn++;
          }
        }
      }
      SIM[0] = icFromSums(axy + bxy, axx + bxx, ayy + byy, an + bn);
      SIM[1] = icFromSums(axy, axx, ayy, an);
      SIM[2] = icFromSums(bxy, bxx, byy, bn);
    };
    /** IC_u of target a's fixed predictor with ρ·x̃ + c·y_shifted over its h1 window. */
    const targetSim = (a: number, rho: number, c: number): number => {
      const x = tgtX[a];
      const s = tgtScale[a];
      const ya = yS[a];
      const [h0, h1] = W.h1[a];
      let sxy = 0;
      let sxx = 0;
      let syy = 0;
      let cnt = 0;
      for (let t = Math.max(0, h0); t <= h1; t++) {
        const xv = x[t];
        const yv = ya[t];
        if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
        const v = rho * xv * s + c * yv;
        sxy += xv * v;
        sxx += xv * xv;
        syy += v * v;
        cnt++;
      }
      return icFromSums(sxy, sxx, syy, cnt);
    };
    const pNull = new Array<number>(N_TARGETS).fill(NaN);
    const pVec = new Array<number>(N_TARGETS).fill(NaN);
    for (let d = 0; d < nPD; d++) {
      for (let a = 0; a < N_TARGETS; a++) applyDraw(y.y1[a], maps[d], m0, yS[a]);
      // every target at the null (ρ = 0): its fixed predictor against y_shifted
      for (let a = 0; a < N_TARGETS; a++) pNull[a] = usable[4 + a] ? nanTo1(observedPSorted(targetSim(a, 0, 1), nullXSorted[a])) : NaN;
      for (let ri = 0; ri < rhos.length; ri++) {
        const rho = rhos[ri];
        const c = Math.sqrt(1 - rho * rho);
        // ladder rungs 1–4, fixed predictors
        for (let r = 0; r < 4; r++) {
          if (!usable[r] || blockedR[r]) continue;
          pooledSim(ladderX[r], ladderScale[r], ladderWin[r], rho, c);
          if (ladderPasses(r, SIM[0], SIM[1], SIM[2])) passes[r][ri]++;
        }
        // per target: ρ in target a only, WY step-down over the 11 targets, then × K_spec
        for (let a = 0; a < N_TARGETS; a++) {
          if (!usable[4 + a] || capA[a]) continue;
          // an oversize target keeps its null draws in the minima but enters as p = 1 (NaN stays NaN: no usable predictor)
          for (let b = 0; b < N_TARGETS; b++) pVec[b] = capA[b] && !Number.isNaN(pNull[b]) ? 1 : pNull[b];
          pVec[a] = nanTo1(observedPSorted(targetSim(a, rho, c), nullXSorted[a]));
          // With no NaN draw the step-down adjusted p is never below the raw p (every draw at or above the observed statistic has rank p ≤ p), so K_spec·p > alpha fails without the step-down.
          if (nullXSorted[a].length === nMain && K_SPEC * pVec[a] > alphaT) continue;
          const wy = westfallYoung(pVec, rpX);
          if (K_SPEC * nanTo1(wy[a]) <= alphaT) passes[4 + a][ri]++;
        }
      }
    }
  }

  const power: PowerRow[] = [];
  const mde: Record<string, number | null> = {};
  for (let i = 0; i < nT; i++) {
    let found: number | null = null;
    for (let ri = 0; ri < rhos.length; ri++) {
      const pw = usable[i] && nPD > 0 ? passes[i][ri] / nPD : 0;
      power.push({ test: tests[i], rho: rhos[ri], power: pw });
      if (found === null && pw >= P.mdePower) found = rhos[ri];
    }
    mde[tests[i]] = found;
  }
  return { power, mde };
}

/** Newey-West t of the dummy coefficient in OLS of ys on [1, 1(state = name)] (Bartlett weights over sample lags, as the previous Signals page's OLS computed it); NaN when not tested. */
function dummyNwT(ys: Float64Array, st: Int8Array, nObs: number, name: number, lag: number, h: Float64Array): number {
  let n1 = 0;
  let s1 = 0;
  let s0 = 0;
  for (let j = 0; j < nObs; j++) {
    if (st[j] === name) {
      n1++;
      s1 += ys[j];
    } else s0 += ys[j];
  }
  const n0 = nObs - n1;
  if (n1 < OLD_RULE_MIN_STATE_MONTHS || n0 < 1) return NaN;
  const mIn = s1 / n1;
  const mOut = s0 / n0;
  const beta = mIn - mOut;
  for (let j = 0; j < nObs; j++) h[j] = st[j] === name ? (ys[j] - mIn) / n1 : -(ys[j] - mOut) / n0;
  // v = Σ h² + 2 Σ_{l=1..L} (1 − l/(L + 1)) Σ_j h_j h_{j−l}, in O(n): with
  // A_j = Σ_{l=1..L} h_{j−l} and B_j = Σ_{l=1..L} (L + 1 − l) h_{j−l},
  // the cross term is Σ_j h_j B_j / (L + 1); B_{j+1} = L h_j + B_j − A_j,
  // A_{j+1} = A_j + h_j − h_{j−L}.
  const L = Math.max(0, Math.min(lag, nObs - 1));
  let v = 0;
  let cross = 0;
  let A = 0;
  let Bs = 0;
  for (let j = 0; j < nObs; j++) {
    const hj = h[j];
    v += hj * hj;
    cross += hj * Bs;
    Bs = L * hj + Bs - A;
    A += hj - (j >= L ? h[j - L] : 0);
  }
  if (L > 0) v += (2 / (L + 1)) * cross;
  return v > 0 ? beta / Math.sqrt(v) : 0;
}

/**
 * The old |t| ≥ 2.5 rule under placebo (record.oldRuleCalibration; draws
 * only, never on the observed outcomes): per main draw, for each named regime
 * n and primitive target a, OLS of the mapped y^12_a(t) on [1, 1[modal
 * real-time name at t = n]] over windows.main with ≥ 24 in-state months
 * (the old rule's minimum), Newey-West lag max(2h, 12) = 24;
 * a pass is |t| ≥ oldRule.tAbs. placebo = mean over draws of passes / tests
 * run. nominal = oldRule.nominal.
 * As in the old rule's stateStat: the sample is the window's months with a
 * finite mapped y^12 and a defined modal name, at least 60 of them, and a
 * name that covers every month is not tested; NW lags run over the sample.
 */
export function oldRuleRate(pre: Precomputed, y: OutcomeSet, family: DrawFamily): { nominal: number; placebo: number } {
  const nominal = EV.oldRule.nominal;
  const tAbs = EV.oldRule.tAbs;
  const lag = Math.max(2 * H_LONG, 12);
  const [w0, w1] = pre.windows.main;
  const n = pre.cal.n;
  const lo = Math.max(0, w0);
  const hi = Math.min(n - 1, w1);
  if (hi < lo) return { nominal, placebo: 0 };
  const names = pre.memberships.names;
  const modal = new Int8Array(n).fill(-1);
  for (let t = lo; t <= hi; t++) {
    let best = -1;
    let bestP = -Infinity;
    let ok = true;
    for (let k = 0; k < NAME_IDS.length; k++) {
      const v = names[k]?.[t];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      if (v > bestP) {
        bestP = v;
        best = k;
      }
    }
    modal[t] = ok ? best : -1;
  }
  const buf = new Float64Array(n);
  const ys = new Float64Array(hi - lo + 1);
  const st = new Int8Array(hi - lo + 1);
  const h = new Float64Array(hi - lo + 1);
  let sum = 0;
  let used = 0;
  for (let k = 0; k < family.maps.length; k++) {
    let testsRun = 0;
    let passed = 0;
    for (let a = 0; a < N_PRIMITIVE; a++) {
      applyDraw(y.y12[a], family.maps[k], family.window[0], buf);
      let m = 0;
      for (let t = lo; t <= hi; t++) {
        if (modal[t] < 0 || !Number.isFinite(buf[t])) continue;
        ys[m] = buf[t];
        st[m] = modal[t];
        m++;
      }
      if (m < OLD_RULE_MIN_MONTHS) continue;
      for (let nm = 0; nm < NAME_IDS.length; nm++) {
        const tv = dummyNwT(ys, st, m, nm, lag, h);
        if (Number.isNaN(tv)) continue;
        testsRun++;
        if (Math.abs(tv) >= tAbs) passed++;
      }
    }
    if (testsRun > 0) {
      sum += passed / testsRun;
      used++;
    }
  }
  return { nominal, placebo: used ? sum / used : 0 };
}

type LiveEntry = { t: number; e: RegimeLog["entries"][number] };

/** Log entries inside the calendar, in month order, with their calendar index. */
function logEntries(log: RegimeLog | null, cal: Calendar): LiveEntry[] {
  const out: LiveEntry[] = [];
  for (const e of log?.entries ?? []) {
    const t = calIndex(cal, e.decisionMonth);
    if (t >= 0) out.push({ t, e });
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Live statistics (spec 5.7) from the committed log and the run's returns:
 * per TargetId, months = log entries t with t + 1 ≤ D; icU = IC_u(logged s,
 * y^1) over them (null when months = 0); callOutcomes for logged calls with t
 * + 12 ≤ D: hit = dir·(realised12Pp − normalPp12(t)) > 0, vsNormalPp =
 * dir·(…) (output rounds to 1 pp). In blind mode the returns are blinded.
 * icU is also null when no live month has a finite y^1 yet; a call whose
 * realised outcome is missing (stale target) is left out of callOutcomes.
 */
export function liveStats(log: RegimeLog | null, returns: ReturnsBook, derived: TargetDerived, cal: Calendar): TargetEvaluation["live"][] {
  const D = cal.n - 1;
  const entries = logEntries(log, cal).filter((x) => x.t + 1 <= D);
  return TARGET_IDS.map((id, a) => {
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    let cnt = 0;
    const y1 = derived.outcomes.y1[a];
    const callOutcomes: TargetEvaluation["live"]["callOutcomes"] = [];
    for (const { t, e } of entries) {
      const s = e.s[id];
      const yv = y1[t];
      if (Number.isFinite(s) && Number.isFinite(yv)) {
        sxy += s * yv;
        sxx += s * s;
        syy += yv * yv;
        cnt++;
      }
      if (t + 12 > D) continue;
      for (const c of e.calls) {
        if (c.target !== id) continue;
        const realised = realised12Pp(returns, id, t);
        const normal = 100 * H_LONG * derived.m[a][t];
        const v = c.dir * (realised - normal);
        if (Number.isFinite(v)) callOutcomes.push({ month: e.decisionMonth, hit: v > 0, vsNormalPp: v });
      }
    }
    const ic = icFromSums(sxy, sxx, syy, cnt);
    return { months: entries.length, icU: entries.length && Number.isFinite(ic) ? ic : null, callOutcomes };
  });
}

/**
 * history.status (descriptive): per TargetId and month from walkForwardFrom
 * to D: "C" when the final grade is moderate/strong and the observed
 * hysteresis path (seed false) calls at t; "W" when not "C", the final grade
 * is not "none" and |s(t)| ≥ watch.absSMin (isWatchNow's rule applied to the
 * path); else "". All "" when the system gate or the calibration gate fails.
 * Indices before walkForwardFrom are "".
 * HISTORY IS NOT REWRITTEN (spec 6.5, 3.8): every live month t < D with a log
 * entry takes "C" / "W" from that entry's calls / watch lists, whatever the
 * recomputed path says; month D takes atD (the run's own observed isCall /
 * isWatch, which become this month's log entry). The walk-forward path fills
 * only months before the first log entry.
 * noCallShare = share of months in [windows.main[0], D] with no "C".
 * The EQ_DUR rule applies month by month on the recomputed path (EQ_DUR is
 * "" where EQ or DUR is "C"); a month at or after the first log entry without
 * an entry of its own (a held month) is "" (no official decision); log entries
 * are copied even when the gate fails now (they are history).
 */
export function walkForwardStatus(
  run: ForecastRun,
  grades: readonly Grade[],
  pre: Precomputed,
  gate: boolean,
  live: { log: RegimeLog | null; atD: { isCall: readonly boolean[]; isWatch: readonly boolean[] } },
): { status: ("C" | "W" | "")[][]; noCallShare: number } {
  const n = pre.cal.n;
  const last = n - 1;
  const wf = wfIndex(pre.cal);
  const absWatch = GRADES.watch.absSMin;
  const entries = logEntries(live.log, pre.cal).filter((x) => x.t < last);
  const firstLog = entries.length ? entries[0].t : last;
  const status: ("C" | "W" | "")[][] = TARGET_IDS.map(() => new Array<"C" | "W" | "">(n).fill(""));
  if (gate && last >= wf) {
    for (let a = 0; a < N_TARGETS; a++) {
      const g = grades[a];
      if (g === "none") continue;
      const path = hysteresisPath(run.s[a], run.f1[a], run.f12[a], pre.novelty.unusual, pre.inputsOk[a], [wf, last], false);
      const st = status[a];
      const s = run.s[a];
      for (let t = wf; t < Math.min(firstLog, last); t++) {
        if (callGrade(g) && path[t] === 1) st[t] = "C";
        else if (Math.abs(s[t]) >= absWatch) st[t] = "W";
      }
    }
    if (CONFIG.calls.spreadOnlyIfNoLegCall) {
      const se = status[TARGET_INDEX.EQ];
      const sd = status[TARGET_INDEX.DUR];
      const sx = status[EQ_DUR_INDEX];
      for (let t = wf; t < Math.min(firstLog, last); t++) if (se[t] === "C" || sd[t] === "C") sx[t] = "";
    }
  }
  for (const { t, e } of entries) {
    const calls = new Set(e.calls.map((c) => c.target));
    const watch = new Set(e.watch);
    TARGET_IDS.forEach((id, a) => (status[a][t] = calls.has(id) ? "C" : watch.has(id) ? "W" : ""));
  }
  if (last >= 0) {
    for (let a = 0; a < N_TARGETS; a++) status[a][last] = live.atD.isCall[a] ? "C" : live.atD.isWatch[a] ? "W" : "";
  }
  const m0 = Math.max(0, pre.windows.main[0]);
  let months = 0;
  let noCall = 0;
  for (let t = m0; t <= last; t++) {
    months++;
    let any = false;
    for (let a = 0; a < N_TARGETS; a++) if (status[a][t] === "C") any = true;
    if (!any) noCall++;
  }
  return { status, noCallShare: months ? noCall / months : 1 };
}

/**
 * Demotion (spec 5.7; config live.demotion), applied in runEvaluation step 6
 * after the integrity caps; a no-op until live.demotion.*.minLiveMonths live
 * months exist (first possible at D = 2029-11):
 * - target: ≥ target.minLiveMonths live months and ≥ target.minCallEpisodes
 *   live call episodes (runs of consecutive logged calls with one direction)
 *   and the mean live call-bucket outcome (live.callOutcomes vsNormalPp, in
 *   the call's direction) < 0 → grade capped at Watch (so no call);
 * - system: ≥ system.minLiveMonths live months and the pooled live IC_u of
 *   the logged operative s over the primitives < the system.pct percentile of
 *   the backtest's rolling system.rollingWindow-month pooled IC_u of the
 *   observed run's s (windows ending in [windows.main[0] + 35, first live
 *   month − 1]) → systemDemoted: the verdict is no-edge until a new config
 *   version (the condition is re-evaluated every run from the log, so it is
 *   sticky for the version). Logging: every demotion is listed in
 *   EvaluationResult.demotions; output appends it to variantLog in the record
 *   (open issue: the schema has no dedicated field; ENGINE.md section 12).
 * A target demotion is listed only when it lowers the grade (a target already
 * at Watch or below is not "demoted" again each month). "Consecutive" calls
 * are calls in consecutive calendar months. Live months are the log entries t
 * with t + 1 ≤ D (liveStats' count).
 */
export function applyDemotions(args: {
  grades: readonly Grade[];
  live: readonly TargetEvaluation["live"][];
  log: RegimeLog | null;
  observed: ForecastRun;
  y: OutcomeSet;
  pre: Precomputed;
}): { grades: Grade[]; systemDemoted: boolean; demotions: { target: TargetId | "system"; reason: string }[] } {
  const dem = CONFIG.live.demotion;
  const grades = [...args.grades];
  const demotions: { target: TargetId | "system"; reason: string }[] = [];
  const cal = args.pre.cal;
  const D = cal.n - 1;
  const entries = logEntries(args.log, cal).filter((x) => x.t <= D);
  TARGET_IDS.forEach((id, a) => {
    const L = args.live[a];
    if (!L || L.months < dem.target.minLiveMonths) return;
    let episodes = 0;
    let prevT = -2;
    let prevDir = 0;
    for (const { t, e } of entries) {
      const c = e.calls.find((x) => x.target === id);
      if (!c) {
        prevDir = 0;
        continue;
      }
      if (!(prevDir === c.dir && prevT === t - 1)) episodes++;
      prevDir = c.dir;
      prevT = t;
    }
    if (episodes < dem.target.minCallEpisodes || !L.callOutcomes.length) return;
    let sum = 0;
    for (const o of L.callOutcomes) sum += o.vsNormalPp;
    const mean = sum / L.callOutcomes.length;
    if (mean < 0) {
      const capped = minGrade(grades[a], "watch");
      if (capped !== grades[a]) {
        grades[a] = capped;
        demotions.push({ target: id, reason: `demotion: ${id} capped at Watch (${L.months} live months, ${episodes} live call episodes, mean call outcome ${mean.toFixed(1)} pp vs normal): ${dem.target.rule}` });
      }
    }
  });

  let systemDemoted = false;
  const liveEntries = entries.filter((x) => x.t + 1 <= D);
  if (liveEntries.length >= dem.system.minLiveMonths) {
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    let cnt = 0;
    for (const { t, e } of liveEntries) {
      for (let a = 0; a < N_PRIMITIVE; a++) {
        const s = e.s[PRIMITIVE_TARGET_IDS[a]];
        const yv = args.y.y1[a][t];
        if (!Number.isFinite(s) || !Number.isFinite(yv)) continue;
        sxy += s * yv;
        sxx += s * s;
        syy += yv * yv;
        cnt++;
      }
    }
    const liveIc = icFromSums(sxy, sxx, syy, cnt);
    const Wn = dem.system.rollingWindow;
    const first = liveEntries[0].t;
    const rolling: number[] = [];
    for (let e = Math.max(0, args.pre.windows.main[0]) + Wn - 1; e <= first - 1; e++) {
      const ic = pooledIcU(args.observed.s, args.y.y1, [e - Wn + 1, e]);
      if (Number.isFinite(ic)) rolling.push(ic);
    }
    const thr = quantileSorted(Float64Array.from(rolling).sort(), dem.system.pct / 100);
    if (Number.isFinite(liveIc) && Number.isFinite(thr) && liveIc < thr) {
      systemDemoted = true;
      demotions.push({
        target: "system",
        reason: `demotion: system (${liveEntries.length} live months, pooled live IC ${liveIc.toFixed(3)} below the backtest's ${dem.system.pct}th percentile ${thr.toFixed(3)}): ${dem.system.rule}`,
      });
    }
  }
  return { grades, systemDemoted, demotions };
}

/**
 * The calibration method calibrationGate accepts. "forced-operative-v4-forward"
 * (amendment A9): the measured statistics are those of v3 (A8): the
 * per-target tests calibrated under forced operative sets (forcedTargetNull,
 * reviewer fix F5), leaving out only the structural zeros (a forecast that is
 * zero in the observed run and every draw), on the main family's production
 * draw set (every forward offset, L − 119 draws), so the ladder gate can open
 * in calibration as it can in production and the system gate's
 * false-opening rate is measured and gated. v4 changes what the file's pass
 * means (system-level checks only; an oversize gated test is listed in
 * `oversize` and handled by onOversize instead of failing the file) and adds
 * the p-floor rows and the echoed runRule. Files written by the earlier
 * methods are refused: no method (per-target tests at the datasets' own,
 * almost always empty, operative set: never exercised), "forced-operative-v1"
 * (it also left out datasets whose observed pooled slope was floored at 0,
 * which overstated the per-target rejection rates), "forced-operative-v2"
 * (every 4th offset in both directions: the gate could not open, and the
 * reversed draws made the own-trend tests undersized) and
 * "forced-operative-v3-forward" (its pass also required every gated test
 * within maxRejection, the rule A9 replaced).
 */
export const CALIBRATION_METHOD = "forced-operative-v4-forward";

/** The gated tests (amendment A6): ladder:r1..r4 and h1:<target>. Every one must be exercised by the calibration. */
export const GATED_TESTS: readonly TestId[] = [...RUNGS.map((r) => `ladder:r${r}` as TestId), ...TARGET_IDS.map((id) => `h1:${id}` as TestId)];

/** The calibration file's family-wise row of the system gate as built (penalised Holm over the four rungs with the A/B and pctB conditions, ≥ minLadderPasses rungs). */
export const SYSTEM_GATE_TEST = "system-gate";

/**
 * The calibration file's p-floor rows (amendment A9; reported, not gated): the
 * share of ladder tests (dataset × rung) and of exercised h = 1 tests (dataset
 * × forced set × target) whose placebo p is the floor 1/(1 + draws), i.e. the
 * observed statistic beat every draw, beside that floor as design level.
 */
export const LADDER_P_FLOOR_TEST = "ladder:p-floor";
export const H1_P_FLOOR_TEST = "h1:p-floor";

function sameDirections(a: readonly string[] | undefined, b: readonly string[]): boolean {
  return a !== undefined && a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * What onOversize does to an oversize gated test in the real build, in plain
 * words (amendment A9; config calibration.onOversize): a ladder rung "cannot
 * pass" (it cannot open the system gate or join the signals in use); a target
 * is capped at Watch and carries the flag "calibration oversize".
 */
export function oversizeConsequence(test: TestId | string): string {
  const O = EV.calibration.onOversize;
  if (test.startsWith("ladder:")) return `${O.ladderRung}: this rung cannot open the system gate or join the signals in use`;
  const cap = O.target === "watch" ? "Watch" : O.target;
  return `capped at ${cap}: this asset can be on ${cap} but never a call (flag "${O.flag}")`;
}

/**
 * The oversize gated tests of a calibration file, RECOMPUTED from its test
 * rows (amendment A9; the file's own `oversize` list is never read): every
 * gated test (GATED_TESTS order) with a row marked gated, exercised (n > 0)
 * and with rejection5 > config maxRejection; rejection5 = the largest such
 * rate when a test has several rows.
 */
export function calibrationOversizeTests(file: CalibrationFile): { test: TestId; rejection5: number }[] {
  const max = EV.calibration.maxRejection;
  const out: { test: TestId; rejection5: number }[] = [];
  for (const id of GATED_TESTS) {
    let worst = -Infinity;
    for (const t of file.tests) if (t.test === id && t.gated && t.n > 0 && Number.isFinite(t.rejection5) && t.rejection5 > worst) worst = t.rejection5;
    if (worst > max) out.push({ test: id, rejection5: worst });
  }
  return out;
}

/**
 * The calibration gate (amendments A6, A8 and A9). A9 scopes the
 * consequences: the file FAILS (ok false, the build refuses to grade) only on
 * system-level problems, i.e. it is ok only when the file exists and
 * - describes this configuration and method: configSha256 = CONFIG_SHA256,
 *   method = CALIBRATION_METHOD;
 * - passed by its own system-level checks (pass true);
 * - was a full run at the configured density: datasets ≥ minDatasets,
 *   drawStride = calibration.drawStride and directions = calibration.directions
 *   (a smoke or scratch run written with --out is refused);
 * - has, for every gated test, rows that are all marked gated, exercised (n >
 *   0: a test no synthetic dataset exercised is not calibrated, reviewer fix
 *   F5) and with a finite rate;
 * - has the system gate's row, marked calibrated (A8-MIN-6), with a
 *   false-opening rate ≤ maxRejection. At the configured density (drawStride
 *   1, forward: L − 119 draws) the smallest Holm-penalised ladder p is
 *   4·K_spec/(L − 118) ≤ alpha for every main window of at least 518 months
 *   (decision months from 2015-03 on), so the gate can open and must be
 *   calibrated.
 * Otherwise reason = config.evaluation.calibration.onMissingOrFailed.reason
 * ("calibration failed or missing"), the verdict is no-edge and oversize is
 * empty.
 *
 * A gated test whose rate exceeds maxRejection no longer fails the file: it
 * is OVERSIZE, and the accepted file's oversize lists (recomputed here from
 * the test rows by calibrationOversizeTests, never read from the file's own
 * `oversize`) feed onOversize in runEvaluation: an oversize ladder rung cannot
 * pass (observed selection and every draw's re-selection), an oversize target
 * is capped at Watch with the flag "calibration oversize" (observed grade and
 * every draw's grade).
 */
export function calibrationGate(file: CalibrationFile | null): { ok: boolean; reason: string | null; oversize: CalibrationOversize } {
  const C = EV.calibration;
  const max = C.maxRejection;
  const sys = file?.familyWise?.find((f) => f.family === SYSTEM_GATE_TEST);
  const ok =
    file !== null &&
    file.configSha256 === CONFIG_SHA256 &&
    file.method === CALIBRATION_METHOD &&
    file.pass === true &&
    file.datasets >= C.minDatasets &&
    file.drawStride === C.drawStride &&
    sameDirections(file.directions, C.directions) &&
    GATED_TESTS.every((id) => {
      const rows = file.tests.filter((t) => t.test === id);
      return rows.length > 0 && rows.every((t) => t.gated && t.n > 0 && Number.isFinite(t.rejection5));
    }) &&
    sys !== undefined &&
    sys.calibrated === true &&
    Number.isFinite(sys.rejection5) &&
    sys.rejection5 <= max;
  if (!ok) return { ok: false, reason: C.onMissingOrFailed.reason, oversize: { rungs: [], targets: [] } };
  const over = calibrationOversizeTests(file);
  const rungs: CalibrationOversize["rungs"] = [];
  const targets: CalibrationOversize["targets"] = [];
  for (const o of over) {
    if (o.test.startsWith("ladder:r")) rungs.push({ rung: Number(o.test.slice("ladder:r".length)) as 1 | 2 | 3 | 4, rejection5: o.rejection5 });
    else targets.push({ target: o.test.slice(o.test.indexOf(":") + 1) as TargetId, rejection5: o.rejection5 });
  }
  return { ok: true, reason: null, oversize: { rungs, targets } };
}

/** The calibration file's family-wise rows of the two grading bars as built (reported, not gated; A8 review, A8-STAT-2). */
export const STRONG_BAR_TEST = "h1:strong-bar";
export const MODERATE_BAR_TEST = "h1:moderate-bar";

/**
 * Smallest penalised BH q a lone target can reach with D main-family draws
 * (A8 review, A8-STAT-1): its best raw p is 1/(1 + D) (it beats every draw),
 * the other targets' p are at most 1, so BH gives q = min(1, m·p) with m =
 * the 11 h = 1 tests and the grade reads min(1, K_spec·q). At D = 539 (L =
 * 658) that is 55/540 ≈ 0.102, above grades.moderate.qBHPenMax 0.10: a lone
 * target cannot be Moderate until D reaches 549 (L = 668, decision month
 * 2027-09); before that a Moderate grade needs k ≥ 2 targets whose raw p are
 * all ≤ (k − 1)/(1 + D) (two that beat every draw, three within the top two,
 * …). The same arithmetic as runMainFamily (benjaminiHochberg, then × K_spec).
 */
export function loneTargetQFloor(draws: number): number {
  const m = TARGET_IDS.length;
  const p = new Array<number>(m).fill(1);
  p[0] = 1 / (1 + draws);
  return Math.min(1, K_SPEC * benjaminiHochberg(p)[0]);
}

/**
 * What record.nullSize publishes from a calibration file (amendment A8; the
 * build's skip key compares the same list): per gated test the calibration
 * exercised (n > 0), its rejection rate at nominal 5%, in the file's order,
 * unrounded (output rounds to 3 dp). Empty when the file is missing or
 * describes another configuration or method: its rates are not the size of
 * these tests. A file of this configuration and method that fails the gate
 * (too few datasets, the system gate opening too often) is still published,
 * so the Method page can show why the gate is closed; an oversize test
 * (amendment A9) is published with its rate like any other.
 */
export function calibrationNullSize(file: CalibrationFile | null): { test: TestId; rejection5: number }[] {
  if (!calibrationDescribesThisRun(file)) return [];
  return file.tests.filter((x) => x.gated && x.n > 0).map((x) => ({ test: x.test, rejection5: x.rejection5 }));
}

/** A calibration file of this configuration and method (its rates are the size of these tests, whether or not it passed). */
function calibrationDescribesThisRun(file: CalibrationFile | null): file is CalibrationFile {
  return file !== null && file.configSha256 === CONFIG_SHA256 && file.method === CALIBRATION_METHOD;
}

/**
 * What record.nullSizeMeta publishes about the calibration behind nullSize
 * (addition for the Method page, A8 round; same condition as
 * calibrationNullSize: null when the file is missing or describes another
 * configuration or method): datasets, method, drawStride, directions (the
 * file's; [] when an older file lacks them), pass (the run's own verdict on
 * the system-level checks), accepted (calibrationGate's answer: the gate also
 * checks datasets ≥ minDatasets, the configured density and every gated test
 * exercised), createdAt, the system gate's family-wise false-opening rate
 * with its calibrated flag (null when the file has no system-gate row), every
 * family-wise row with its design level, n and se (null when the file does
 * not state them; A8 review round: the grading bars' false-alarm rates beside
 * their design levels; A9: the p-floor rows), and (amendment A9) oversize =
 * the gated tests above config maxRejection, recomputed from the test rows
 * (calibrationOversizeTests; the file's own list is never read), each with
 * its rate and the consequence onOversize gives it (it applies only when
 * accepted is true), runRule = the file's echoed run rule (null when the
 * file lacks it), and byTargetSet (A9 review, A9-STAT-3; reported, never
 * gated) = the file's per (target, forced operative set) h = 1 rejection
 * rates over the exercised datasets, with n and se ([] when the file lacks
 * them): oversize is judged on the pooled h1:<target> row, which averages
 * the five forced sets, while a production test runs under one set.
 * Unrounded (output rounds the rates).
 */
export function calibrationNullSizeMeta(file: CalibrationFile | null): NullSizeMeta | null {
  if (!calibrationDescribesThisRun(file)) return null;
  const sys = file.familyWise?.find((f) => f.family === SYSTEM_GATE_TEST);
  return {
    datasets: file.datasets,
    method: file.method ?? "",
    drawStride: file.drawStride,
    directions: [...(file.directions ?? [])],
    pass: file.pass,
    accepted: calibrationGate(file).ok,
    createdAt: file.createdAt,
    // the gate's own test (calibrationGate: calibrated === true), so a file without the flag is not shown as calibrated (A9 review, A9-META-1)
    systemGate: sys ? { rejection5: sys.rejection5, calibrated: sys.calibrated === true } : null,
    familyWise: (file.familyWise ?? []).map((f) => ({ family: f.family, rejection5: f.rejection5, designLevel: f.designLevel ?? null, n: f.n ?? null, se: f.se ?? null })),
    oversize: calibrationOversizeTests(file).map((o) => ({ test: o.test, rejection5: o.rejection5, consequence: oversizeConsequence(o.test) })),
    runRule: file.runRule ?? null,
    byTargetSet: (file.byTargetSet ?? []).filter((b) => b.n > 0).map((b) => ({ target: b.target, set: b.set, rejection5: b.rejection5, n: b.n, se: b.se ?? null })),
  };
}

/**
 * The per-target null with the operative set FORCED (calibration, reviewer
 * fix F5; the same conditional null runMainFamily uses with the observed
 * set): the observed run and every draw of `family` re-run forecastRun with
 * `operative` (b, γ, rung-4 tilts re-estimated on the shifted outcomes) and
 * take IC_u(f^1_a, y^1_a) over windows.h1[a] and IC_u(f^12_a, y^12_a) over
 * windows.h12[a]. exercised1[a] / exercised12[a]: the observed statistic is
 * finite and the forecast is not identically zero over the window in the
 * observed run OR in some draw. Only a STRUCTURAL zero (f ≡ 0 in every run:
 * a target whose sign vector has no entry among the forced rungs' types)
 * says nothing about size and is left out. A zero that depends on the
 * outcomes (score.pooledSlope sets b to 0 under its t-shrinkage and its sign
 * floor) is part of the test and counts, as a p near 1: leaving it out
 * would keep only datasets whose observed pooled slope came out positive
 * and overstate the rejection rate. p1 / p12 = the observed one-sided
 * placebo p (NaN where not exercised); wy1 = the Westfall-Young step-down
 * adjusted p over the exercised h = 1 tests (unpenalised); bh1 = the
 * Benjamini-Hochberg q over the 11 h = 1 p (unpenalised; a test not
 * exercised counts as p = 1, as a structural zero does in runMainFamily, and
 * its own q is NaN). The grading bars as built are K_spec × wy1 ≤
 * grades.strong.pWYPenMax and K_spec × bh1 ≤ grades.moderate.qBHPenMax (A8
 * review, A8-STAT-2). Reuses ws (ALIASING: nothing of the workspace is kept).
 */
export function forcedTargetNull(
  ws: Workspace,
  y: OutcomeSet,
  family: DrawFamily,
  operative: readonly (1 | 2 | 3 | 4)[],
): { p1: number[]; p12: number[]; exercised1: boolean[]; exercised12: boolean[]; wy1: number[]; bh1: number[] } {
  const W = ws.pre.windows;
  const run0 = forecastRun(ws, y, operative, { detail: false });
  const obs1 = TARGET_IDS.map((_, a) => icU(run0.f1[a], y.y1[a], W.h1[a]));
  const obs12 = TARGET_IDS.map((_, a) => icU(run0.f12[a], y.y12[a], W.h12[a]));
  // live: the forecast moves in the observed run or in some draw (a structural zero never does)
  const live1 = TARGET_IDS.map((_, a) => !identicallyZero(run0.f1[a], W.h1[a]));
  const live12 = TARGET_IDS.map((_, a) => !identicallyZero(run0.f12[a], W.h12[a]));
  const nD = family.draws.length;
  const w0 = family.window[0];
  const d1 = TARGET_IDS.map(() => new Float64Array(nD));
  const d12 = TARGET_IDS.map(() => new Float64Array(nD));
  const buf = outcomeBuffers(y);
  for (let a = 0; a < y.y1.length; a++) buf.y1[a].set(y.y1[a]);
  for (let a = 0; a < y.y12.length; a++) buf.y12[a].set(y.y12[a]);
  for (let k = 0; k < nD; k++) {
    for (let a = 0; a < y.y1.length; a++) applyDrawWindow(y.y1[a], family.maps[k], w0, buf.y1[a]);
    for (let a = 0; a < y.y12.length; a++) applyDrawWindow(y.y12[a], family.maps[k], w0, buf.y12[a]);
    const run = forecastRun(ws, buf, operative, { detail: false });
    for (let a = 0; a < N_TARGETS; a++) {
      d1[a][k] = icU(run.f1[a], buf.y1[a], W.h1[a]);
      d12[a][k] = icU(run.f12[a], buf.y12[a], W.h12[a]);
      if (!live1[a]) live1[a] = !identicallyZero(run.f1[a], W.h1[a]);
      if (!live12[a]) live12[a] = !identicallyZero(run.f12[a], W.h12[a]);
    }
  }
  const exercised1 = TARGET_IDS.map((_, a) => Number.isFinite(obs1[a]) && live1[a]);
  const exercised12 = TARGET_IDS.map((_, a) => Number.isFinite(obs12[a]) && live12[a]);
  const p1 = TARGET_IDS.map((_, a) => (exercised1[a] ? nanTo1(observedP(obs1[a], d1[a])) : NaN));
  const p12 = TARGET_IDS.map((_, a) => (exercised12[a] ? nanTo1(observedP(obs12[a], d12[a])) : NaN));
  const wy1 = westfallYoung(p1, d1.map(rankPValues));
  const bhAll = benjaminiHochberg(p1);
  const bh1 = TARGET_IDS.map((_, a) => (exercised1[a] ? bhAll[a] : NaN));
  return { p1, p12, exercised1, exercised12, wy1, bh1 };
}

// ================================================================ the build's entry point

/**
 * The previous official month's call state of every target (the hysteresis
 * seed of the observed run): the latest log entry before D, else the previous
 * committed regime-now when its decision month is before D, else the
 * walk-forward path at D − 1 (computed by the caller).
 */
function previousCalls(log: RegimeLog | null, previousNow: RegimeNow | null, D: Month): Set<TargetId> | null {
  let best: RegimeLog["entries"][number] | null = null;
  for (const e of log?.entries ?? []) if (e.decisionMonth < D && (!best || e.decisionMonth > best.decisionMonth)) best = e;
  if (best) return new Set(best.calls.map((c) => c.target));
  if (previousNow && previousNow.meta.decisionMonth < D) return new Set(previousNow.calls.map((c) => c.target));
  return null;
}

/**
 * Everything the build needs from evaluation, in this order:
 * 1. calibration gate (with the accepted file's oversize rungs and targets,
 *    amendment A9);
 * 2. main family on the base variant (runMainFamily) with the observed (real
 *    or blinded) outcomes; oversize rungs cannot pass (observed selection and
 *    every draw's re-selection), oversize targets are capped at Watch in every
 *    draw;
 * 3. revised: evaluateOutcomes on the revised variant with the base operative
 *    rungs (no placebo) → realtimeVsRevised and revision flags (computed
 *    before step 2's grading uses them: run it first);
 * 4. splice sensitivity: runMainFamily on the splice variant (its own
 *    outcomes from the shifted-splice returns; full placebo; the same oversize
 *    lists) → grades compared with the base grades before the splice cap →
 *    spliceSensitive flags;
 * 5. macro and pricing families;
 * 6. integrity caps (with the calibration-oversize cap at Watch and its flag,
 *    amendment A9), demotions (applyDemotions; systemDemoted → verdict
 *    no-edge), the calibration gate (ok false → verdict no-edge, every grade
 *    "none", no tilts), calls with the observed seed from previousNow
 *    (isCallNow), Watch (isWatchNow), the EQ_DUR rule;
 * 7. chance meter: raw passes over all 31 tests (main draw k paired with draw
 *    ⌊k·D_f/D_main⌋ of the macro family and of each pricing row, which spreads
 *    every family's draws evenly over the main draws although the counts
 *    differ: A8 made the main family forward only), Watch and call counts
 *    conditional on the observed selection, zero when the effective gate
 *    (ladder gate, calibration gate, no system demotion) is closed;
 *    watchOnMain = observed Watch count > band[95th]; gateOpenRate = share of
 *    draws whose own re-selection opens the gate;
 * 8. power and MDE; old-rule rate; walk-forward status (with the log and the
 *    D flags of step 6); CT R², CW t, placebo histograms (20 bins), null
 *    means; scoreKind and scores (descriptiveScores when the observed
 *    operative set is empty); draws list for record.meta (window, count and
 *    family id per family: main, macro, pricing:<row>).
 * staleTargets[a] (from health.targetsOk) bars calls and Watch for a; it does
 * not remove the target from the evaluation (its failed-closed months are
 * already NaN in the returns).
 *
 * Implementation order: the revision flags only change the observed grade
 * (Strong needs !revisionDependent; draws never use them), so the main family
 * runs first with no revision flags, the revised re-run uses its operative
 * rungs, and the observed grades are then recomputed with the flags. This is
 * the same result as the listed order. The splice variant's grades use the
 * same revision flags. A splice flag is possible only for targets with a
 * target splice (EQ_DUR through EQ). The hysteresis seed is the latest log
 * entry before D, else previousNow when its month is before D, else the
 * observed walk-forward path at D − 1. Statistics that cannot be computed
 * (NaN, e.g. a window without months) are published as 0 (IC, null mean) or
 * as p = 1 and percentile 0, so the record stays valid.
 */
export function runEvaluation(args: {
  base: Precomputed;
  revised: Precomputed;
  splice: Precomputed;
  yBase: OutcomeSet;
  ySplice: OutcomeSet;
  macro: MacroResult;
  pricing: PricingResult;
  returns: ReturnsBook;
  derived: TargetDerived;
  log: RegimeLog | null;
  previousNow: RegimeNow | null;
  calibration: CalibrationFile | null;
  staleTargets: readonly boolean[];
  unusualAtD: boolean;
  onProgress?: (stage: string, done: number, total: number) => void;
}): EvaluationResult {
  const { base, yBase } = args;
  const cal = base.cal;
  const D = cal.end;
  const last = cal.n - 1;
  const W = base.windows;
  const progress = (stage: string) => (done: number, total: number) => args.onProgress?.(stage, done, total);

  // 1. calibration gate and live record
  const calibration = calibrationGate(args.calibration);
  const live = liveStats(args.log, args.returns, args.derived, cal);
  const noFlags = TARGET_IDS.map(() => false);

  // 2. main family (base)
  const family = drawFamily("main", W.main);
  const wsBase = workspace(base);
  // amendment A9: the accepted file's oversize rungs cannot pass and its oversize targets are capped at Watch (observed and every draw)
  const oversize = calibration.oversize;
  const oversizeT = TARGET_IDS.map((id) => oversize.targets.some((t) => t.target === id));
  const main = runMainFamily(wsBase, yBase, { family, live, revisionDependent: noFlags, decisionMonth: D, onProgress: progress("main"), oversize });

  // 3. revised re-run with the base operative rungs
  const revOut = evaluateOutcomes(workspace(args.revised), yBase, main.observed.operative);
  const ratio = EV.integrity.revisionDependence.ratio;
  const rtRev = TARGET_IDS.map((_, a) => {
    const rt = fin(main.observed.targets[a].icU1, 0);
    const rev = fin(revOut.targets[a].icU1, 0);
    return { rt, rev, flag: rev > 0 && rt < ratio * rev };
  });
  const revisionDependent = rtRev.map((x) => x.flag);
  const gOpts = { gate: main.observed.gate, live, revisionDependent, decisionMonth: D };
  const baseGrades = TARGET_IDS.map((_, a) => gradeTarget(observedGradeInput(main, a, gOpts)));
  main.gradesUncapped = baseGrades.map((g) => g.grade);

  // 4. splice sensitivity
  const sw = args.splice.windows.main;
  const spliceFamily = sw[0] === W.main[0] && sw[1] === W.main[1] ? family : drawFamily("main", sw);
  const sp = runMainFamily(workspace(args.splice), args.ySplice, { family: spliceFamily, live, revisionDependent, decisionMonth: D, onProgress: progress("splice"), oversize });
  const spliceSensitive = TARGET_IDS.map((id, a) => hasTargetSplice(id) && sp.gradesUncapped[a] !== baseGrades[a].grade);

  // 5. macro and pricing families
  args.onProgress?.("macro", 0, 1);
  const mac = runMacroFamily(args.macro, base.weights, W);
  args.onProgress?.("macro", 1, 1);
  args.onProgress?.("pricing", 0, 1);
  const pri = runPricingFamily(args.pricing, W);
  args.onProgress?.("pricing", 1, 1);

  // 6. caps, demotions, gates, calls and Watch
  const maxNull = EV.integrity.nullCentring.maxAbsMean;
  const nullOffCentre = TARGET_IDS.map((_, a) => Math.abs(fin(nullMean(main.targetDraws.icU1[a]), 0)) > maxNull || Math.abs(fin(nullMean(main.targetDraws.icU12[a]), 0)) > maxNull);
  const capped = TARGET_IDS.map((_, a) => capGrade(baseGrades[a].grade, { nullOffCentre: nullOffCentre[a], spliceSensitive: spliceSensitive[a], novelty: args.unusualAtD, calibrationOversize: oversizeT[a] }));
  const dem = applyDemotions({ grades: capped, live, log: args.log, observed: main.observed.run, y: yBase, pre: base });
  const gate = main.observed.gate && calibration.ok && !dem.systemDemoted;
  const finalGrades: Grade[] = gate ? dem.grades : TARGET_IDS.map(() => "none");

  const run = main.observed.run;
  const prev = previousCalls(args.log, args.previousNow, D);
  const wf = wfIndex(cal);
  const isCall: boolean[] = [];
  const isWatch: boolean[] = [];
  const statsAtD: TargetDrawStats[] = [];
  TARGET_IDS.forEach((id, a) => {
    let seed: boolean;
    if (prev) seed = prev.has(id);
    else if (last - 1 >= wf) seed = hysteresisPath(run.s[a], run.f1[a], run.f12[a], base.novelty.unusual, base.inputsOk[a], [wf, last - 1], false)[last - 1] === 1;
    else seed = false;
    const eligible = last >= 0 && hysteresisPath(run.s[a], run.f1[a], run.f12[a], base.novelty.unusual, base.inputsOk[a], [last, last], seed)[last] === 1;
    const stats = { ...main.observed.targets[a], callEligible: eligible };
    statsAtD.push(stats);
    const stale = args.staleTargets[a] ?? false;
    isCall.push(isCallNow(finalGrades[a], stats, { nullOffCentre: nullOffCentre[a], spliceSensitive: spliceSensitive[a], stale }));
  });
  TARGET_IDS.forEach((_, a) => isWatch.push(isWatchNow(finalGrades[a], statsAtD[a], { gate, isCall: isCall[a], stale: args.staleTargets[a] ?? false })));
  spreadRule(isCall, isWatch);

  // 7. chance meter
  const rawPct = EV.chance.rawPassPct;
  let rawPasses = 0;
  for (const r of main.observed.rows) if (r.pct >= rawPct) rawPasses++;
  for (let a = 0; a < N_TARGETS; a++) {
    if (main.tests.h1[a].pct >= rawPct) rawPasses++;
    if (main.tests.h12[a].pct >= rawPct) rawPasses++;
  }
  for (const id of MACRO_OUTCOME_IDS) if (mac.tests[id].pct >= rawPct) rawPasses++;
  for (const id of PRICING_IDS) if (pri.tests[id].pct >= rawPct) rawPasses++;
  const chance = chanceMeter(
    main,
    mac.draws,
    pri.draws,
    {
      rawPasses,
      watch: isWatch.filter(Boolean).length,
      calls: isCall.filter(Boolean).length,
    },
    gate,
  );

  // 8. power, old rule, status, per-target records
  args.onProgress?.("power", 0, 1);
  const pw = powerAnalysis(wsBase, yBase, main, oversize);
  args.onProgress?.("power", 1, 1);
  args.onProgress?.("oldRule", 0, 1);
  const oldRule = oldRuleRate(base, yBase, family);
  args.onProgress?.("oldRule", 1, 1);
  const wfs = walkForwardStatus(run, finalGrades, base, gate, { log: args.log, atD: { isCall, isWatch } });

  const months = cal.months;
  const bins = CONFIG.output.placeboHistBins;
  const targets: TargetEvaluation[] = TARGET_IDS.map((id, a) => {
    const obs = main.observed.targets[a];
    const win = W.h1[a];
    const s = run.s[a];
    const spells = win[1] >= win[0] ? episodeSpells(s, win) : [];
    const r = args.returns.r[a];
    const m = base.m[a];
    const called = new Uint8Array(cal.n);
    for (let t = 0; t < cal.n; t++) called[t] = wfs.status[a][t] === "C" ? 1 : 0;
    const hist = histogram(main.targetDraws.icU1[a], bins);
    const decades: { decade: string; icU: number }[] = [];
    W.decades.forEach((d, i) => {
      if (Number.isFinite(obs.decades[i])) decades.push({ decade: d.label, icU: obs.decades[i] });
    });
    const h1 = main.tests.h1[a];
    return {
      id,
      start: targetConfig(id).inferenceStart,
      h1: { icU: fin(obs.icU1, 0), pct: h1.pct, p: h1.p, pWY: h1.pWY, pPen: h1.pPen, q: h1.q },
      h12: { icU: fin(obs.icU12, 0), pct: main.tests.h12[a].pct, p: main.tests.h12[a].p },
      icA: fin(obs.icA, 0),
      icB: fin(obs.icB, 0),
      decades,
      lodo: obs.lodo,
      loeo: obs.loeo,
      spells: spells.map((spl) => {
        const agg = spellAggregates(spl, yBase.y1[a], r, m);
        return { start: months[spl.from], end: months[spl.to], sign: spl.sign, meanYSign: agg.meanYSign, meanVsNormalPp: fin(agg.meanVsNormalPp, 0) };
      }),
      callRecord: last >= win[0] ? callRecord(called, s, r, m, [win[0], last]) : { spells: 0, hit: 0, meanVsNormalPp: 0 },
      nullMean: fin(nullMean(main.targetDraws.icU1[a]), 0),
      placeboHist: hist.counts,
      placeboRange: hist.range,
      ctR2: ctR2(run.f1[a], yBase.y1[a], win),
      cwT: cwT(run.f1[a], yBase.y1[a], win),
      realtimeVsRevised: rtRev[a],
      spliceSensitive: spliceSensitive[a],
      episodes: {
        spells: obs.spellsTodaySign,
        hits: obs.hits,
        hitRate: obs.spellsTodaySign > 0 ? obs.hitRate : null,
        loeoPass: obs.loeo,
        lodoPass: obs.lodo,
        pass: episodeCondition(obs),
      },
      flags: { nullOffCentre: nullOffCentre[a], revisionDependent: revisionDependent[a], spliceSensitive: spliceSensitive[a], novelty: args.unusualAtD, calibrationOversize: oversizeT[a] },
      grade: finalGrades[a],
      gradeUncapped: baseGrades[a].grade,
      gates: baseGrades[a].gates,
      isCall: isCall[a],
      isWatch: isWatch[a],
      live: live[a],
    };
  });

  const descriptive = main.observed.operative.length === 0;
  const fw = (f: DrawFamily) => ({ window: [months[f.window[0]], months[f.window[1]]] as [Month, Month], n: f.draws.length, family: DrawFamilyIdSchema.parse(f.id) });
  return {
    calibration,
    systemGate: main.observed.gate,
    operative: main.observed.operative,
    ladder: main.observed.rows,
    targets,
    observed: run,
    scoreKind: descriptive ? "descriptive" : "call-strength",
    scores: descriptive ? descriptiveScores(base) : run.s,
    systemDemoted: dem.systemDemoted,
    demotions: dem.demotions,
    status: wfs.status,
    noCallShare: wfs.noCallShare,
    macro: mac.tests,
    pricing: pri.tests,
    chance,
    power: pw.power,
    mde: pw.mde,
    oldRule,
    draws: [fw(family), fw(mac.family), ...pri.families.map(fw)],
  };
}

/** The draw of a family with dF draws paired with main draw k of nMain (chance meter): ⌊k·dF/nMain⌋, in [0, dF − 1]; every family draw is used ⌊dF/nMain⌋ or ⌈dF/nMain⌉ times when dF ≤ nMain, and the pairs spread evenly over the family when dF > nMain. */
export function pairedDraw(k: number, nMain: number, dF: number): number {
  if (!(nMain > 0) || !(dF > 0)) return 0;
  return Math.min(dF - 1, Math.floor((k * dF) / nMain));
}

/**
 * The chance meter from the families (step 7 of runEvaluation). Draw k of the
 * main family (D_main draws) is paired with draw pairedDraw(k, D_main, D_f) =
 * ⌊k·D_f/D_main⌋ of each macro and pricing test (D_f draws): since amendment
 * A8 the main family is forward only (L − 119 draws) while macro and pricing
 * keep both directions (2(L_f − 119)), and the proportional pairing samples
 * each family's draws evenly, both directions alike, whatever the counts
 * (k mod D_f, used before, would have read only the first D_main of them:
 * every forward draw and a few reversed ones). Each family's per-draw rank
 * percentile is taken against all its own draws. Raw passes count rank
 * percentiles ≥ rawPassPct; watchOnMain = observed Watch count > the
 * watchOnMainPct percentile of the placebo Watch counts.
 *
 * The Watch and call bands are CONDITIONAL on the observed run's selection
 * (reviewer fix F1, confirmed with amendment A8): runMainFamily grades every
 * draw with the observed operative set and the observed ladder gate.
 * `effectiveGate` is the gate the observed grades actually used (the ladder
 * gate AND the calibration gate AND no system demotion): when it is closed
 * every observed count of calls and Watch is 0, so the draws' counts are 0
 * too (A8 review, A8-MIN-5; before, a closed calibration gate left the draws
 * graded with the open ladder gate, and the meter showed calls and Watch
 * expected by chance against an observed 0 that the calibration forced).
 * gateOpenRate = the share of draws whose OWN ladder re-selection opens the
 * gate (main.drawGate): the system-level quantity the re-selection feeds.
 */
export function chanceMeter(
  main: MainFamilyResult,
  macroDraws: readonly Float64Array[],
  pricingDraws: readonly Float64Array[],
  observed: { rawPasses: number; watch: number; calls: number },
  effectiveGate: boolean,
): ChanceMeter {
  const nD = main.drawRawPasses.length;
  const rawPct = EV.chance.rawPassPct;
  const extra = [...macroDraws, ...pricingDraws].map(rankPercentiles);
  const raw = new Float64Array(nD);
  for (let k = 0; k < nD; k++) {
    let c = main.drawRawPasses[k];
    for (const e of extra) if (e.length && e[pairedDraw(k, nD, e.length)] >= rawPct) c++;
    raw[k] = c;
  }
  const drawWatch = effectiveGate ? main.drawWatch : new Uint16Array(nD);
  const drawCalls = effectiveGate ? main.drawCalls : new Uint16Array(nD);
  const watchSorted = sortedFinite(drawWatch);
  const watchBar = watchSorted.length ? quantileSorted(watchSorted, EV.chance.watchOnMainPct / 100) : 0;
  let opened = 0;
  for (let k = 0; k < main.drawGate.length; k++) opened += main.drawGate[k];
  return {
    tests: EV.totalTests,
    rawPasses: observed.rawPasses,
    rawExpected: band(raw),
    watch: observed.watch,
    watchExpected: band(drawWatch),
    calls: observed.calls,
    callsExpected: band(drawCalls),
    watchOnMain: observed.watch > 0 && observed.watch > watchBar,
    gateOpenRate: main.drawGate.length ? opened / main.drawGate.length : 0,
  };
}

/** Helper for tests and the integrator: number of months with called status in a flags vector over range. */
export function countFlags(f: Flags, range: Range): number {
  let c = 0;
  const hi = Math.min(range[1], f.length - 1);
  for (let t = Math.max(0, range[0]); t <= hi; t++) if (f[t]) c++;
  return c;
}
