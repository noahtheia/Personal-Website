// Macro outcomes REC and INF (owner I4; spec 3.6; config "macroOutcomes").
// Analog probability, walk-forward logit benchmark and combo, ΔBrier,
// leave-one-recession-out and reliability tables. The placebo of this family
// (evaluate.ts) calls runMacro with a draw map.
//
// MACRO DATA ONLY: outcomes are macro series (USREC, CPILFENS), never asset
// returns, so the real-data results are not return-forecast results and may
// be computed in any mode (BLINDNESS RULE 3).
//
// Timing:
// - REC: O_i = 1 when an NBER recession begins in (i, i + 12] (an onset is the
//   first month with USREC = 1 after a 0); eligible_i = USREC(i) = 0 (months
//   NBER later dated as expansion). USREC is read at the latest vintage: it is
//   the outcome definition, not a predictor, and the embargo (36) covers the
//   NBER announcement lag. O_i is defined once USREC(i .. i + 12) are known.
// - INF: O_i = 1[core CPI y/y (CPILFENS, obs i + 11) > core CPI y/y (obs
//   i − 1)], read with everything published by D (CPI is unrevised; a gap-filled
//   month counts once its right neighbour is published); eligible every month
//   with O defined.
// - Benchmark regressors are real-time readings at i: REC [1, GS10 − TB3MS
//   (obs i), SAHMREALTIME (obs i − 1)]; INF [1, i_lvl z, i_mom z] from the
//   realtime panel. A series observation is used at decision i only if it was
//   published by then (observation ≤ i − the series' timing lag) and, if it is
//   a gap-filled month, its right neighbour was too (the realtime.knownValue
//   rule, re-implemented locally so this module depends on no data module).
//
// Fit rule (architect choice; the config has no minimum sample): a logit is
// fitted at t on the eligible months i ≤ t − embargo with O_i and all
// regressors finite, only when that sample has both classes; otherwise the
// prediction is the sample base rate (or NaN with no sample). The combo uses
// the walk-forward P_bench(i) and P_analog(i) as regressors (logits clamped
// by logitClamp) and falls back to P_bench when it cannot be fitted, so such
// months add 0 to ΔBrier. The logits are a local IRLS with exactly the
// algorithm and constants of linalg.logitFit (Newton steps with step halving,
// linear predictor clamped at ±30, relative deviance tolerance 1e-10, at most
// 25 iterations; unit test: equal to linalg.logitFit), warm-started from the
// previous fit's coefficients when that fit was unclamped (ENGINE.md
// "Coordination"; a clamped or singular warm fit is redone from 0, so every
// fit equals logitFit's cold fit) and fused so one pass over the sample gives
// the deviance, gradient and Hessian of a candidate. A month whose sample did
// not grow reuses the previous coefficients.

import { CONFIG, macroOutcome, type RegressorTerm } from "./config.ts";
import type { AnalogWeights, Calendar, FilledSeries, Flags, MacroPrepared, MacroResult, MacroRun, Range, SeriesBook, StatePanel, Vec } from "./engine-types.ts";
import { fmtNum, nanVec } from "./engine-types.ts";
import { MACRO_OUTCOME_IDS } from "./ids.ts";
import { cholesky, choleskySolve, logistic, logit } from "./linalg.ts";
import { monthDiff } from "./months.ts";
import type { MacroOutcome, RegimeRecord } from "./schema.ts";
import type { MacroOutcomeId, Month } from "./types.ts";

// ---------------------------------------------------------------- series access

/** Year-over-year span in months (a definition, not a parameter). */
const YOY = 12;

function monthlySeries(book: SeriesBook, id: string): { data: FilledSeries; lag: number } {
  const s = book.series[id];
  if (!s) throw new Error(`macro: series ${id} is missing from the series book`);
  if (s.kind !== "monthly") throw new Error(`macro: series ${id} is ${s.kind}, expected monthly`);
  return { data: s.data, lag: s.lag ?? 0 };
}

/**
 * Value of a filled series at calendar index obs as known when the newest
 * published observation is calendar index lastKnown (realtime.knownValue):
 * NaN after lastKnown, outside the series, or for a filled month whose right
 * neighbour was not yet published. off = calendar index → series index.
 */
function knownAt(fs: FilledSeries, off: number, obs: number, lastKnown: number): number {
  if (obs > lastKnown) return NaN;
  const k = obs + off;
  if (k < 0 || k >= fs.values.length) return NaN;
  if (fs.filled[k] && obs + 1 > lastKnown) return NaN;
  return fs.values[k];
}

/** USREC on the calendar (latest vintage): 0/1, NaN where missing or not 0/1. */
function usrecVec(book: SeriesBook, cal: Calendar): Vec {
  const { data } = monthlySeries(book, "USREC");
  const off = monthDiff(data.start, cal.start);
  const out = nanVec(cal.n);
  for (let t = 0; t < cal.n; t++) {
    const k = t + off;
    if (k < 0 || k >= data.values.length) continue;
    const v = data.values[k];
    if (v === 0 || v === 1) out[t] = v;
  }
  return out;
}

/** Indices t with USREC(t) = 1 and USREC(t − 1) = 0 (NaN treated as unknown: no onset). */
export function recessionOnsets(usrec: Vec): number[] {
  const out: number[] = [];
  for (let t = 1; t < usrec.length; t++) if (usrec[t] === 1 && usrec[t - 1] === 0) out.push(t);
  return out;
}

/** NBER recession spells [first month, last month] with USREC = 1, for history.nber (shading only), from regimes.historyFrom onward (a spell running at historyFrom starts there). */
export function nberSpells(book: SeriesBook): [Month, Month][] {
  const cal = book.cal;
  const u = usrecVec(book, cal);
  const from = Math.max(0, monthDiff(cal.start, CONFIG.regimes.historyFrom));
  const out: [Month, Month][] = [];
  let start = -1;
  for (let t = from; t < cal.n; t++) {
    if (u[t] === 1) {
      if (start < 0) start = t;
    } else if (start >= 0) {
      out.push([cal.months[start], cal.months[t - 1]]);
      start = -1;
    }
  }
  if (start >= 0) out.push([cal.months[start], cal.months[cal.n - 1]]);
  return out;
}

// ---------------------------------------------------------------- preparation

type Term = RegressorTerm;

/** A benchmark regressor over the calendar: its real-time reading at each decision month. */
function regressor(term: Term, panel: StatePanel, book: SeriesBook, cal: Calendar): Vec {
  const n = cal.n;
  switch (term.term) {
    case "const":
      return new Float64Array(n).fill(1);
    case "coord":
      return Float64Array.from(panel.z[term.coord]);
    case "series":
    case "spread": {
      const ids = term.term === "series" ? [term.series] : [term.a, term.b];
      const legs = ids.map((id) => {
        const s = monthlySeries(book, id);
        return { ...s, off: monthDiff(s.data.start, cal.start) };
      });
      const out = nanVec(n);
      for (let t = 0; t < n; t++) {
        const obs = t - term.obsLag;
        const a = knownAt(legs[0].data, legs[0].off, obs, t - legs[0].lag);
        out[t] = legs.length === 1 ? a : a - knownAt(legs[1].data, legs[1].off, obs, t - legs[1].lag);
      }
      return out;
    }
    default:
      throw new Error(`macro: unsupported benchmark term ${term.term}`);
  }
}

/** Outcome, eligibility, benchmark regressors and onsets of one macro outcome over the calendar (window = [macro.window.start, D − macro.window.endLag]). */
export function prepareMacro(id: MacroOutcomeId, panel: StatePanel, book: SeriesBook, cal: Calendar): MacroPrepared {
  if (panel.cal.n !== cal.n || book.cal.n !== cal.n) throw new Error("macro: panel, book and run calendars differ");
  const cfg = macroOutcome(id);
  const h = cfg.horizon;
  const n = cal.n;
  const { start, endLag } = CONFIG.macroOutcomes.window;
  const window: Range = [Math.max(0, monthDiff(cal.start, start)), n - 1 - endLag];
  const outcome = nanVec(n);
  const eligible = new Uint8Array(n);
  let onsets: number[] = [];
  if (id === "rec") {
    const u = usrecVec(book, cal);
    const isOnset = new Uint8Array(n);
    const all = recessionOnsets(u);
    for (const o of all) isOnset[o] = 1;
    for (let i = 0; i + h < n; i++) {
      let known = true;
      let hit = 0;
      for (let k = 0; k <= h; k++) {
        if (u[i + k] !== u[i + k]) {
          known = false;
          break;
        }
        if (k > 0 && isOnset[i + k]) hit = 1;
      }
      if (known) outcome[i] = hit;
    }
    onsets = all.filter((o) => o - 1 >= window[0] && o - h <= window[1]);
  } else {
    const { data, lag } = monthlySeries(book, "CPILFENS");
    const off = monthDiff(data.start, cal.start);
    const lastKnown = n - 1 - lag;
    const yoy = (obs: number): number => {
      const a = knownAt(data, off, obs, lastKnown);
      const b = knownAt(data, off, obs - YOY, lastKnown);
      return Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? 100 * (a / b - 1) : NaN;
    };
    for (let i = 0; i < n; i++) {
      const now = yoy(i - lag);
      const later = yoy(i - lag + h);
      if (Number.isFinite(now) && Number.isFinite(later)) outcome[i] = later > now ? 1 : 0;
    }
  }
  if (cfg.evaluatedOn === "expansion") {
    const u = usrecVec(book, cal);
    for (let i = 0; i < n; i++) eligible[i] = u[i] === 0 ? 1 : 0;
  } else {
    for (let i = 0; i < n; i++) eligible[i] = Number.isFinite(outcome[i]) ? 1 : 0;
  }
  const X = cfg.benchmark.map((term) => regressor(term, panel, book, cal));
  return { id, window, outcome, eligible, X, onsets };
}

/**
 * A draw-mapped view of a prepared outcome: the outcome block (O, eligible,
 * benchmark regressors; X[0] is the constant) taken at σ(t) for t in the map's
 * window [w0, w0 + map.length − 1], unchanged outside it (spec 5.4: the outcome
 * block and the benchmark's inputs are shifted together against the fixed
 * state; the analog weights and λ are not shifted). Months whose σ(t) has no
 * outcome drop (O NaN). Writes into `into` when given (no allocation per draw;
 * pass the result of a first call). onsets are not mapped (LORO is observed
 * only).
 */
export function mapMacro(prep: MacroPrepared, map: Int32Array, w0: number, into?: MacroPrepared): MacroPrepared {
  const n = prep.outcome.length;
  const out: MacroPrepared = into ?? {
    id: prep.id,
    window: prep.window,
    outcome: new Float64Array(n),
    eligible: new Uint8Array(n),
    X: prep.X.map((x, j) => (j === 0 ? x : new Float64Array(n))),
    onsets: prep.onsets,
  };
  if (out === prep) throw new Error("macro: mapMacro cannot write into its source");
  out.outcome.set(prep.outcome);
  out.eligible.set(prep.eligible);
  for (let j = 0; j < prep.X.length; j++) if (out.X[j] !== prep.X[j]) out.X[j].set(prep.X[j]);
  const L = map.length;
  for (let k = 0; k < L; k++) {
    const t = w0 + k;
    const s = map[k];
    out.outcome[t] = prep.outcome[s];
    out.eligible[t] = prep.eligible[s];
    for (let j = 1; j < prep.X.length; j++) out.X[j][t] = prep.X[j][s];
  }
  return out;
}

// ---------------------------------------------------------------- analog probability

/**
 * P_analog(t) = λ_t·(Σ_{i∈P_t} w_i O_i / Σ_{i∈P_t} w_i) + (1 − λ_t)·base_t,
 * where P_t = pool months i ≤ t − embargo with weights (w_i > 0: full state),
 * O_i defined, eligible (REC: expansion months), and not in `leaveOut`;
 * base_t = the unweighted mean of O_i over the same P_t; λ_t =
 * weights.lambda[t] (the full pool's Kish N). NaN where t has no weight row or
 * P_t is empty.
 */
export function analogProbability(prep: MacroPrepared, weights: AnalogWeights, opts: { leaveOut?: Flags } = {}): { p: Vec; base: Vec } {
  const n = prep.outcome.length;
  const p = nanVec(n);
  const base = nanVec(n);
  const lo = opts.leaveOut;
  const O = prep.outcome;
  const el = prep.eligible;
  const p0 = weights.p0;
  const T = Math.min(n, weights.rows.length);
  for (let t = 0; t < T; t++) {
    const row = weights.rows[t];
    if (!row) continue;
    let sw = 0;
    let swo = 0;
    let so = 0;
    let c = 0;
    for (let j = 0; j < row.length; j++) {
      const w = row[j];
      if (!(w > 0)) continue;
      const i = p0 + j;
      if (!el[i] || (lo && lo[i])) continue;
      const o = O[i];
      if (o !== o) continue;
      sw += w;
      swo += w * o;
      so += o;
      c++;
    }
    if (!c) continue;
    const lam = weights.lambda[t];
    const b = so / c;
    base[t] = b;
    p[t] = lam * (swo / sw) + (1 - lam) * b;
  }
  return { p, base };
}

// ---------------------------------------------------------------- logit (local IRLS, linalg.logitFit's algorithm)

/** The defaults of linalg.logitFit (not model parameters). */
const MAX_ITER = 25;
const TOL = 1e-10;
const ETA_CLAMP = 30;
const W_FLOOR = 1e-12;
const MAX_HALVINGS = 30;

/** One fused pass over the first m sample rows at coefficients b: res[0] = the deviance, res[1] = 1 if the linear predictor hit ±ETA_CLAMP in any row (linalg's `clamped`); writes the gradient g and the lower triangle of the Hessian H (k × k, row-major). */
function evalAt(cols: readonly Float64Array[], y: Float64Array, m: number, k: number, b: Float64Array, g: Float64Array, H: Float64Array, res: Float64Array): void {
  let dev = 0;
  let clamped = 0;
  if (k === 3) {
    const c0 = cols[0];
    const c1 = cols[1];
    const c2 = cols[2];
    const b0 = b[0];
    const b1 = b[1];
    const b2 = b[2];
    let g0 = 0;
    let g1 = 0;
    let g2 = 0;
    let h00 = 0;
    let h10 = 0;
    let h11 = 0;
    let h20 = 0;
    let h21 = 0;
    let h22 = 0;
    for (let r = 0; r < m; r++) {
      const x0 = c0[r];
      const x1 = c1[r];
      const x2 = c2[r];
      const yr = y[r];
      let eta = x0 * b0 + x1 * b1 + x2 * b2;
      if (eta > ETA_CLAMP) {
        eta = ETA_CLAMP;
        clamped = 1;
      } else if (eta < -ETA_CLAMP) {
        eta = -ETA_CLAMP;
        clamped = 1;
      }
      const e = Math.exp(eta > 0 ? -eta : eta);
      const sp = eta > 0 ? eta + Math.log1p(e) : Math.log1p(e);
      dev += 2 * (sp - yr * eta);
      const p = eta >= 0 ? 1 / (1 + e) : e / (1 + e);
      let w = p * (1 - p);
      if (w < W_FLOOR) w = W_FLOOR;
      const res = yr - p;
      g0 += x0 * res;
      g1 += x1 * res;
      g2 += x2 * res;
      h00 += w * x0 * x0;
      h10 += w * x1 * x0;
      h11 += w * x1 * x1;
      h20 += w * x2 * x0;
      h21 += w * x2 * x1;
      h22 += w * x2 * x2;
    }
    g[0] = g0;
    g[1] = g1;
    g[2] = g2;
    H[0] = h00;
    H[3] = h10;
    H[4] = h11;
    H[6] = h20;
    H[7] = h21;
    H[8] = h22;
    res[0] = dev;
    res[1] = clamped;
    return;
  }
  g.fill(0);
  H.fill(0);
  for (let r = 0; r < m; r++) {
    let eta = 0;
    for (let i = 0; i < k; i++) eta += cols[i][r] * b[i];
    if (eta > ETA_CLAMP) {
      eta = ETA_CLAMP;
      clamped = 1;
    } else if (eta < -ETA_CLAMP) {
      eta = -ETA_CLAMP;
      clamped = 1;
    }
    const e = Math.exp(eta > 0 ? -eta : eta);
    const sp = eta > 0 ? eta + Math.log1p(e) : Math.log1p(e);
    dev += 2 * (sp - y[r] * eta);
    const p = eta >= 0 ? 1 / (1 + e) : e / (1 + e);
    let w = p * (1 - p);
    if (w < W_FLOOR) w = W_FLOOR;
    for (let i = 0; i < k; i++) {
      g[i] += cols[i][r] * (y[r] - p);
      for (let j = 0; j <= i; j++) H[i * k + j] += w * cols[i][r] * cols[j][r];
    }
  }
  res[0] = dev;
  res[1] = clamped;
}

/** Outcome of irlsLogit: "ok"; "clamped" (fitted, but the linear predictor hit ±30 somewhere: (quasi-)separated data, coefficients a bounded stand-in, linalg's clamped = true); "singular" (Newton system singular at the first step; linalg returns null). */
export type IrlsStatus = "ok" | "clamped" | "singular";

/**
 * Logit of y on the first m rows of the columns (cols[0] the constant) by
 * IRLS from `b`, with linalg.logitFit's algorithm: Newton steps (Xᵀ W X) δ =
 * Xᵀ(y − p), each halved up to 30 times until the deviance does not increase,
 * stopping when the deviance change is ≤ tol·(|dev| + tol) or no descent step
 * exists, at most 25 iterations. From b = 0 this is logitFit exactly (unit
 * test). On "ok" / "clamped" b holds the coefficients; on "singular" b is
 * unchanged. A warm start (b ≠ 0) reaches the same unique optimum when the
 * fit is "ok"; a "clamped" fit depends on its start, so walkForward refits it
 * from 0.
 */
export function irlsLogit(cols: readonly Float64Array[], y: Float64Array, m: number, b: Float64Array): IrlsStatus {
  const k = cols.length;
  const g = new Float64Array(k);
  const H = new Float64Array(k * k);
  const gC = new Float64Array(k);
  const HC = new Float64Array(k * k);
  const res = new Float64Array(2);
  let cur: Float64Array = Float64Array.from(b);
  evalAt(cols, y, m, k, cur, g, H, res);
  let dev = res[0];
  let clamped = res[1];
  const Hm: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let it = 0; it < MAX_ITER; it++) {
    for (let i = 0; i < k; i++) for (let j = 0; j <= i; j++) Hm[i][j] = Hm[j][i] = H[i * k + j];
    const L = cholesky(Hm);
    if (!L) {
      if (it === 0) return "singular";
      break;
    }
    const delta = choleskySolve(L, Array.from(g));
    let step = 1;
    let accepted: Float64Array | null = null;
    let nextDev = dev;
    let nextClamped = clamped;
    for (let h = 0; h < MAX_HALVINGS; h++) {
      const cand = new Float64Array(k);
      for (let i = 0; i < k; i++) cand[i] = cur[i] + step * delta[i];
      evalAt(cols, y, m, k, cand, gC, HC, res);
      if (res[0] <= dev + 1e-12) {
        accepted = cand;
        nextDev = res[0];
        nextClamped = res[1];
        break;
      }
      step /= 2;
    }
    if (!accepted) break;
    const change = Math.abs(dev - nextDev);
    cur = accepted;
    dev = nextDev;
    clamped = nextClamped;
    g.set(gC);
    H.set(HC);
    if (change <= TOL * (Math.abs(dev) + TOL)) break;
  }
  b.set(cur);
  return clamped ? "clamped" : "ok";
}

/**
 * Walk-forward predictions for t = 0..tEnd. rows = candidate sample months in
 * time order with their columns and y; the sample at t is the rows with month
 * ≤ t − embargo. When the sample has both classes it is fitted (refitted only
 * when it grew) and predict(t, coef, base) gets the coefficients; otherwise
 * predict(t, null, base) with base = the sample base rate (NaN without a
 * sample). Each fit equals linalg.logitFit on the same sample (cold start
 * from 0): it is warm-started from the previous coefficients only when the
 * previous fit was "ok", and a warm fit that ends "clamped" or "singular" is
 * redone from 0. (A warm start from a clamped, separated early fit would stay
 * stuck at the clamp: no descent step is accepted there.) A "singular" fit
 * predicts the base rate.
 */
function walkForward(rows: Int32Array, nRows: number, cols: readonly Float64Array[], y: Float64Array, embargo: number, tEnd: number, predict: (t: number, coef: Float64Array | null, base: number) => number, out: Vec): void {
  const k = cols.length;
  const coef = new Float64Array(k);
  let m = 0;
  let ones = 0;
  let fittedM = -1;
  let fitOk = false;
  let warm = false;
  for (let t = 0; t <= tEnd; t++) {
    while (m < nRows && rows[m] <= t - embargo) {
      ones += y[m];
      m++;
    }
    const base = m ? ones / m : NaN;
    if (m && ones > 0 && ones < m) {
      if (m !== fittedM) {
        if (!warm) coef.fill(0);
        let st = irlsLogit(cols, y, m, coef);
        if (warm && st !== "ok") {
          coef.fill(0);
          st = irlsLogit(cols, y, m, coef);
        }
        fitOk = st !== "singular";
        warm = st === "ok";
        fittedM = m;
      }
      out[t] = predict(t, fitOk ? coef : null, base);
    } else {
      out[t] = predict(t, null, base);
    }
  }
}

// ---------------------------------------------------------------- the walk-forward evaluation

/**
 * The walk-forward evaluation of one outcome (spec 3.6): for every decision
 * month t from the first month any fit is possible to D (detail) or to the end
 * of prep.window (draws), the benchmark logit and the combo logit fitted on
 * eligible i ≤ t − embargo (fit rule in the header), predictions at t; dBrier =
 * Brier(bench) − Brier(combo) over the eligible months of prep.window with O
 * defined, P_bench finite and not in leaveOut; n = their count (dBrier 0 when
 * n = 0). opts.leaveOut (LORO) removes months from the evaluation, from both
 * logit fits and from the analog sums. detail = true keeps the series
 * (observed run and history only; draws pass false). Draws pass the mapped
 * prep from mapMacro; λ and the weights are never mapped. Values at t ≤ T do
 * not depend on the data after T (truncation; the window end only stops the
 * loop).
 */
export function runMacro(prep: MacroPrepared, weights: AnalogWeights, opts: { leaveOut?: Flags; detail?: boolean } = {}): MacroRun {
  const n = prep.outcome.length;
  const E = CONFIG.macroOutcomes.embargo;
  const [clampLo, clampHi] = CONFIG.macroOutcomes.logitClamp;
  const [w0, w1] = prep.window;
  const detail = opts.detail === true;
  const lo = opts.leaveOut;
  const tEnd = detail ? n - 1 : Math.min(n - 1, w1);
  const O = prep.outcome;
  const el = prep.eligible;
  const X = prep.X;
  const k = X.length;
  const { p: pA, base } = analogProbability(prep, weights, { leaveOut: lo });

  // Benchmark: rows = eligible months with O and every regressor finite.
  const rows = new Int32Array(n);
  const cols = X.map(() => new Float64Array(n));
  const y = new Float64Array(n);
  let nRows = 0;
  for (let i = 0; i < n; i++) {
    if (!el[i] || (lo && lo[i]) || O[i] !== O[i]) continue;
    let ok = true;
    for (let j = 0; j < k; j++) if (!Number.isFinite(X[j][i])) ok = false;
    if (!ok) continue;
    rows[nRows] = i;
    for (let j = 0; j < k; j++) cols[j][nRows] = X[j][i];
    y[nRows] = O[i];
    nRows++;
  }
  const pB = nanVec(n);
  walkForward(
    rows,
    nRows,
    cols,
    y,
    E,
    tEnd,
    (t, coef, b) => {
      if (!coef) return b;
      let eta = 0;
      for (let j = 0; j < k; j++) {
        const x = X[j][t];
        if (!Number.isFinite(x)) return NaN;
        eta += x * coef[j];
      }
      return logistic(eta);
    },
    pB,
  );

  // Combo: [1, logit P_bench(i), logit P_analog(i)] on the same eligible months.
  const cRows = new Int32Array(n);
  const cCols = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  const cy = new Float64Array(n);
  let nc = 0;
  for (let i = 0; i <= tEnd; i++) {
    if (!el[i] || (lo && lo[i]) || O[i] !== O[i]) continue;
    if (!Number.isFinite(pB[i]) || !Number.isFinite(pA[i])) continue;
    cRows[nc] = i;
    cCols[0][nc] = 1;
    cCols[1][nc] = logit(pB[i], clampLo, clampHi);
    cCols[2][nc] = logit(pA[i], clampLo, clampHi);
    cy[nc] = O[i];
    nc++;
  }
  const pC = nanVec(n);
  walkForward(
    cRows,
    nc,
    cCols,
    cy,
    E,
    tEnd,
    (t, coef) => {
      const b = pB[t];
      if (!coef || !Number.isFinite(b) || !Number.isFinite(pA[t])) return b;
      return logistic(coef[0] + coef[1] * logit(b, clampLo, clampHi) + coef[2] * logit(pA[t], clampLo, clampHi));
    },
    pC,
  );

  let sb = 0;
  let sc = 0;
  let c = 0;
  for (let t = Math.max(0, w0); t <= Math.min(w1, tEnd); t++) {
    if (!el[t] || (lo && lo[t])) continue;
    const o = O[t];
    const b = pB[t];
    if (o !== o || !Number.isFinite(b)) continue;
    sb += (b - o) * (b - o);
    sc += (pC[t] - o) * (pC[t] - o);
    c++;
  }
  const brierBench = c ? sb / c : NaN;
  const brierCombo = c ? sc / c : NaN;
  return {
    dBrier: c ? brierBench - brierCombo : 0,
    brierBench,
    brierCombo,
    n: c,
    pAnalog: detail ? pA : null,
    pBench: detail ? pB : null,
    pCombo: detail ? pC : null,
    baseRate: detail ? base : null,
  };
}

/** LORO months for onset o: [o − horizon, o − 1], the months whose outcome window contains the onset. */
export function loroLeaveOut(prep: MacroPrepared, onset: number): Flags {
  const n = prep.outcome.length;
  const h = macroOutcome(prep.id).horizon;
  const lo = new Uint8Array(n);
  for (let i = Math.max(0, onset - h); i <= Math.min(n - 1, onset - 1); i++) lo[i] = 1;
  return lo;
}

/**
 * Leave-one-recession-out (REC only; spec 3.6): for each onset o inside or
 * overlapping the window, leaveOut = months [o − 12, o − 1] (those whose
 * outcome window contains the onset); left = the onset month "YYYY-MM";
 * dBrier from runMacro with that leaveOut. ok = every dBrier > 0 (vacuously
 * true without onsets). Observed run only (not re-run per placebo draw: it is
 * a robustness condition on the observed result). The bandwidth is not
 * re-solved.
 */
export function leaveOneRecessionOut(prep: MacroPrepared, weights: AnalogWeights, cal: Calendar): { loro: { left: Month; dBrier: number }[]; ok: boolean } {
  const loro = prep.onsets.map((o) => ({ left: cal.months[o], dBrier: runMacro(prep, weights, { leaveOut: loroLeaveOut(prep, o) }).dBrier }));
  return { loro, ok: loro.every((x) => x.dBrier > 0) };
}

/** Reliability table of forecasts p against outcomes o over `range` (eligible months with both finite), bins at macroOutcomes.reliabilityBins (lower edge inclusive, the last bin also includes its upper edge): bin label "0.0–0.1", p = mean forecast, freq = realised share, n; empty bins omitted. */
export function reliabilityTable(p: Vec, o: Vec, eligible: Flags, range: Range): RegimeRecord["macro"][number]["reliability"] {
  const edges = CONFIG.macroOutcomes.reliabilityBins;
  const nb = edges.length - 1;
  const sp = new Float64Array(nb);
  const so = new Float64Array(nb);
  const cnt = new Float64Array(nb);
  for (let t = Math.max(0, range[0]); t <= Math.min(range[1], p.length - 1); t++) {
    if (!eligible[t] || !Number.isFinite(p[t]) || !Number.isFinite(o[t])) continue;
    let b = 0;
    while (b < nb - 1 && p[t] >= edges[b + 1]) b++;
    sp[b] += p[t];
    so[b] += o[t];
    cnt[b]++;
  }
  const dp = Math.max(1, ...edges.map((e) => (String(e).split(".")[1] ?? "").length));
  const out: RegimeRecord["macro"][number]["reliability"] = [];
  for (let b = 0; b < nb; b++) {
    if (!cnt[b]) continue;
    out.push({ bin: `${edges[b].toFixed(dp)}\u2013${edges[b + 1].toFixed(dp)}`, p: sp[b] / cnt[b], freq: so[b] / cnt[b], n: cnt[b] });
  }
  return out;
}

/**
 * Observed macro results for both outcomes: prepared inputs, detailed runs
 * (series for history.rec / inf / recBenchmark / infBenchmark), LORO for the
 * outcome the config marks loro (REC), reliability tables of P_analog over the
 * macro window, NBER spells.
 */
export function runMacroAll(panel: StatePanel, book: SeriesBook, weights: AnalogWeights, cal: Calendar): MacroResult {
  const prepared = { rec: prepareMacro("rec", panel, book, cal), inf: prepareMacro("inf", panel, book, cal) };
  const runs = { rec: runMacro(prepared.rec, weights, { detail: true }), inf: runMacro(prepared.inf, weights, { detail: true }) };
  const loroIds = MACRO_OUTCOME_IDS.filter((id) => macroOutcome(id).loro);
  const loro = loroIds.length ? leaveOneRecessionOut(prepared[loroIds[0]], weights, cal).loro : [];
  const rel = (id: MacroOutcomeId) => reliabilityTable(runs[id].pAnalog as Vec, prepared[id].outcome, prepared[id].eligible, prepared[id].window);
  return { prepared, runs, loro, reliability: { rec: rel("rec"), inf: rel("inf") }, nber: nberSpells(book) };
}

/**
 * regime-now.macro.<id> at D (full precision except the sentence): p =
 * P_analog(D), benchmark = P_bench(D), baseRate = base_D, supported (from
 * evaluate), dBrier, pPen, loro (REC: ok; INF: null), sentence:
 * - supported: "<label>: 8% (benchmark 11%, base rate 15%)";
 * - otherwise: "Analog onset odds 8%; not shown as a takeaway: they do not beat
 *   the yield-curve + Sahm benchmark out of sample" (REC) / "Analog odds of
 *   higher core inflation 62%; not shown as a takeaway: they do not beat the
 *   inflation benchmark out of sample" (INF).
 * p, benchmark and baseRate are ProbSchema (non-null). Nothing is
 * substituted: if a benchmark input is missing at D (e.g. SAHMREALTIME for
 * D − 1 not yet published), P_bench(D) is NaN, validation fails and the build
 * keeps the previous files (fail closed, spec 6.6). The input then appears in
 * dataHealth.stale as a non-core input, so the cause is visible.
 */
export function macroOutcomeAt(id: MacroOutcomeId, result: MacroResult, t: number, test: { supported: boolean; pPen: number; loroOk: boolean | null }): MacroOutcome {
  const run = result.runs[id];
  const p = run.pAnalog ? run.pAnalog[t] : NaN;
  const benchmark = run.pBench ? run.pBench[t] : NaN;
  const baseRate = run.baseRate ? run.baseRate[t] : NaN;
  const pct = (x: number): string => `${fmtNum(100 * x, 0)}%`;
  const cfg = macroOutcome(id);
  let sentence: string;
  if (test.supported) sentence = `${cfg.label}: ${pct(p)} (benchmark ${pct(benchmark)}, base rate ${pct(baseRate)})`;
  else if (id === "rec") sentence = `Analog onset odds ${pct(p)}; not shown as a takeaway: they do not beat the yield-curve + Sahm benchmark out of sample`;
  else sentence = `Analog odds of higher core inflation ${pct(p)}; not shown as a takeaway: they do not beat the inflation benchmark out of sample`;
  return { p, benchmark, baseRate, supported: test.supported, dBrier: run.dBrier, pPen: test.pPen, loro: cfg.loro ? test.loroOk : null, sentence };
}
