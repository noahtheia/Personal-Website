// White's (2000) reality check for one family of the Signals v2 lab
// (research/v2/PROTOCOL.md section 4, amendment A3). Pure; no I/O.
//
// The null breaks the forecast-to-outcome alignment with forward circular
// shifts: for a window [w0, w1] of length L, draw k maps σ(t) = w0 + ((t − w0
// + k) mod L) (lib/regime/placebo.ts drawMap, direction "forward"). Amendment
// A3 replaces v1's offsets k ∈ [60, L − 60], which reject too often when scores
// are persistent, with every offset
//
//   k ∈ [1, L − G − 1],   G = max over the family's trials of reach,
//   reach = lookback + h + gap
//
// where lookback is how many months before t the trial's score reads
// (signals.ts signalLookback: mom_s_k s + k − 1, rev_a_b b − 1, trend_k k − 1,
// carry and slope 0, combo its components' maximum), h its horizon and gap 1
// on a period-average panel (amendment A1: its outcome runs to t + h + 1),
// else 0. A wrapped draw pairs the score at t with outcome months up to
// t + h + gap − (L − k), and the score reads back to t − lookback, so they
// share a month only when L − k ≤ reach; k ≤ L − G − 1 excludes every such
// offset for every trial of the family. For grid-1 (protocol A3's "62 for
// family A", rev_12_60 at h = 3) G is 62, 63 for family A once P6's gap is
// counted; family B (trend_12, h ≤ 3) 14; family D (slope, h ≤ 3) 3. (A
// directional score's own expanding standardisation, amendment A4, also
// depends on every earlier score, but only through its running mean and sd, in
// which one month weighs 1/n; the reach counts the score's own window.)
//
// On each draw the SAME map is applied to every member's monthly excess
// series, so the cross-sectional dependence of the outcomes is kept; whatever
// is known at t (scores, trailing volatilities) stays as observed, and
// everything fitted on outcomes (the probability map's slope, climatology, the
// book's realised volatility) is refitted by the trial's rescore function.
//
// Every trial of the family is re-scored on every draw and the draw's maximum
// BSS (and maximum net Sharpe) over trials is kept. The p value is
//   p = (1 + #{draws with max ≥ observed best}) / (1 + draws),
// with a draw whose maximum is not finite left out of both counts
// (placebo.observedP).
//
// Trials on different panels each shift their own calendar. They share draw
// index k: with D_g draws for panel g and D = max_g D_g, draw k uses panel g's
// draw ⌊k·D_g / D⌋ (the pairing of lib/regime/evaluate.ts pairedDraw), so every
// draw of every panel is used at least once. Trials with the same outcomes
// array (by reference) and window share one shifted copy per draw.

import type { Draw } from "../../regime/engine-types.ts";
import { applyDraw, drawMap, observedP } from "../../regime/placebo.ts";

/** What a trial is judged by: its Brier skill score and its net Sharpe ratio (NaN when undefined). */
export type TrialScore = { bss: number; netSharpe: number };

export type RealityTrial = {
  /** Label for the report (the spec hash, say). */
  id: string;
  /**
   * Months the trial's score and outcome span around formation month t:
   * lookback + h + gap (see the header). The family's G is the maximum over
   * its trials; integer ≥ 1.
   */
  reach: number;
  /**
   * The members' monthly excess series on the trial's panel calendar (one
   * array per member, all the same length): the outcomes the draws shift.
   * Pass the same array object for trials on the same panel so they share the
   * shifted copy.
   */
  outcomes: readonly Float64Array[];
  /** Placebo window [w0, w1] (calendar indices, inclusive); default: readableSpan(outcomes). */
  window?: readonly [number, number];
  /** The observed score; default: rescore on the unshifted outcomes. */
  observed?: TrialScore;
  /**
   * Re-score the trial with the members' outcomes replaced by `outcomes` (a
   * shifted copy, member order as given; do not modify it). Scores and other
   * inputs known at t must come from the observed data, not from `outcomes`.
   * `shift` is the draw's map over [w0, w1] (map[t − w0] = σ(t); the identity
   * for the observed score), for scorers that permute from the map themselves
   * (forecast.ts placeboScorer.scoreMap, portfolio.ts drawOutcomes).
   */
  rescore: (outcomes: readonly Float64Array[], draw: Draw, shift: DrawShift) => TrialScore;
};

/** The map of one draw over the window [w0, w1]: map[t − w0] = σ(t). */
export type DrawShift = { map: Int32Array; w0: number; w1: number };

export type RealityCheckResult = {
  /** Reality-check p on the maximum BSS, and on the maximum net Sharpe. */
  p: number;
  pNetSharpe: number;
  /** Draws (D) and how many had a finite maximum, per statistic. */
  draws: number;
  finiteDraws: { bss: number; netSharpe: number };
  familyTrials: number;
  /** The family's G (largest reach): each calendar's offsets are 1 .. L − G − 1. */
  G: number;
  /** The observed best and the trial that holds it (null when no trial has a finite score). */
  observed: { bss: number; bssTrial: string | null; netSharpe: number; netSharpeTrial: string | null };
  /** Per-draw maxima over the family's trials. */
  drawMax: { bss: Float64Array; netSharpe: Float64Array };
  /** One entry per shifted calendar: its window, length and own draw count. */
  calendars: { trials: string[]; window: [number, number]; L: number; draws: number }[];
  /**
   * With opts.keepTrialDraws: each trial's observed score and its score on
   * every draw (NaN where not finite), in the order the trials were given.
   * drawMax is the maximum over trials of these, draw by draw. Used by the
   * studentised step-down of amendment A21 (lab/stepdown.ts).
   */
  trialDraws?: { id: string; observed: TrialScore; bss: Float64Array; netSharpe: Float64Array }[];
};

/** The draw with offset 0 (the observed alignment). */
export const IDENTITY_DRAW: Draw = { direction: "forward", offset: 0 };

/**
 * The family's G: the largest reach of its trials (see the header). Throws
 * unless every reach is an integer ≥ 1.
 */
export function familyReach(trials: readonly Pick<RealityTrial, "id" | "reach">[]): number {
  let G = 0;
  for (const t of trials) {
    if (!Number.isInteger(t.reach) || t.reach < 1) throw new Error(`reality check: trial ${t.id} has a bad reach ${t.reach}`);
    if (t.reach > G) G = t.reach;
  }
  return G;
}

/**
 * The forward draws of a window of length L for a family with reach G
 * (amendment A3): offsets 1, 1 + stride, ... up to L − G − 1. Throws when the
 * window leaves no offset (L < G + 2).
 */
export function forwardDraws(L: number, G: number, stride = 1): Draw[] {
  if (!Number.isInteger(G) || G < 1) throw new Error(`reality check: bad reach G = ${G}`);
  if (!Number.isInteger(stride) || stride < 1) throw new Error(`reality check: bad stride ${stride}`);
  if (!Number.isInteger(L) || L - G - 1 < 1) throw new Error(`placebo window too short: L = ${L} leaves no offset in [1, L − G − 1] (G = ${G})`);
  const out: Draw[] = [];
  for (let k = 1; k <= L - G - 1; k += stride) out.push({ direction: "forward", offset: k });
  return out;
}

/** Draw of a calendar with dG draws paired with family draw k of D: ⌊k·dG/D⌋ in [0, dG − 1] (lib/regime/evaluate.ts pairedDraw). */
export function pairedDraw(k: number, D: number, dG: number): number {
  if (!(D > 0) || !(dG > 0)) return 0;
  return Math.min(dG - 1, Math.floor((k * dG) / D));
}

/** [first, last] calendar index at which any member has a finite outcome; throws when there is none. */
export function readableSpan(outcomes: readonly Float64Array[]): [number, number] {
  let a = Infinity;
  let b = -Infinity;
  for (const v of outcomes) {
    for (let t = 0; t < v.length; t++) {
      if (Number.isFinite(v[t])) {
        if (t < a) a = t;
        if (t > b) b = t;
      }
    }
  }
  if (!(a <= b)) throw new Error("reality check: no finite outcome");
  return [a, b];
}

/** The outcomes under one draw over [w0, w1]: out[i][t] = outcomes[i][σ(t)] inside the window, unchanged outside it; one map for every member. */
export function shiftOutcomes(outcomes: readonly Float64Array[], draw: Draw, window: readonly [number, number], into?: Float64Array[]): Float64Array[] {
  const [w0, w1] = window;
  const map = drawMap(draw, w0, w1);
  return outcomes.map((v, i) => applyDraw(v, map, w0, into?.[i]));
}

type Calendar = {
  outcomes: readonly Float64Array[];
  window: [number, number];
  draws: Draw[];
  buffers: Float64Array[];
  trials: RealityTrial[];
  current: number;
  shift: DrawShift;
};

function calendarsOf(trials: readonly RealityTrial[], G: number, stride: number): Calendar[] {
  const out: Calendar[] = [];
  for (const tr of trials) {
    const o = tr.outcomes;
    if (!o.length) throw new Error(`reality check: trial ${tr.id} has no members`);
    const T = o[0].length;
    if (o.some((v) => v.length !== T)) throw new Error(`reality check: trial ${tr.id} has members of different lengths`);
    const w = tr.window ? ([tr.window[0], tr.window[1]] as [number, number]) : readableSpan(o);
    if (!Number.isInteger(w[0]) || !Number.isInteger(w[1]) || w[0] < 0 || w[1] >= T || w[0] > w[1]) throw new Error(`reality check: trial ${tr.id} window [${w[0]}, ${w[1]}] is outside its calendar (0..${T - 1})`);
    let cal = out.find((c) => c.outcomes === o && c.window[0] === w[0] && c.window[1] === w[1]);
    if (!cal) {
      const L = w[1] - w[0] + 1;
      let draws: Draw[];
      try {
        draws = forwardDraws(L, G, stride);
      } catch (e) {
        throw new Error(`reality check: trial ${tr.id}: ${(e as Error).message}`);
      }
      cal = { outcomes: o, window: w, draws, buffers: o.map((v) => new Float64Array(v.length)), trials: [], current: -1, shift: { map: drawMap(IDENTITY_DRAW, w[0], w[1]), w0: w[0], w1: w[1] } };
      out.push(cal);
    }
    cal.trials.push(tr);
  }
  return out;
}

function maxOf(a: number, b: number): number {
  return Number.isFinite(b) && !(b <= a) ? b : a;
}

/**
 * Run the reality check over one family's trials. opts.stride keeps every
 * stride-th draw offset of each calendar from offset 1 (default 1: every
 * draw); opts.onDraw reports progress.
 */
export function realityCheck(trials: readonly RealityTrial[], opts?: { stride?: number; onDraw?: (k: number, D: number) => void; keepTrialDraws?: boolean }): RealityCheckResult {
  if (!trials.length) throw new Error("reality check: no trials");
  const ids = new Set(trials.map((t) => t.id));
  if (ids.size !== trials.length) throw new Error("reality check: trial ids must be distinct");
  const G = familyReach(trials);
  const cals = calendarsOf(trials, G, opts?.stride ?? 1);

  // Observed scores, on an unshifted copy so a rescore cannot touch the caller's arrays.
  let bestBss = -Infinity;
  let bestSharpe = -Infinity;
  let bssTrial: string | null = null;
  let sharpeTrial: string | null = null;
  const index = new Map(trials.map((t, i) => [t.id, i]));
  const observed: TrialScore[] = new Array(trials.length);
  for (const c of cals) {
    c.buffers.forEach((b, i) => b.set(c.outcomes[i]));
    for (const tr of c.trials) {
      const s = tr.observed ?? tr.rescore(c.buffers, IDENTITY_DRAW, c.shift);
      observed[index.get(tr.id)!] = { bss: s.bss, netSharpe: s.netSharpe };
      if (Number.isFinite(s.bss) && s.bss > bestBss) {
        bestBss = s.bss;
        bssTrial = tr.id;
      }
      if (Number.isFinite(s.netSharpe) && s.netSharpe > bestSharpe) {
        bestSharpe = s.netSharpe;
        sharpeTrial = tr.id;
      }
    }
  }

  const D = Math.max(...cals.map((c) => c.draws.length));
  const maxBss = new Float64Array(D);
  const maxSharpe = new Float64Array(D);
  const keep = opts?.keepTrialDraws ? trials.map(() => ({ bss: new Float64Array(D), netSharpe: new Float64Array(D) })) : null;
  const finiteOrNaN = (x: number) => (Number.isFinite(x) ? x : NaN);
  for (let k = 0; k < D; k++) {
    let mb = -Infinity;
    let ms = -Infinity;
    for (const c of cals) {
      const j = pairedDraw(k, D, c.draws.length);
      const draw = c.draws[j];
      if (c.current !== j) {
        const map = drawMap(draw, c.window[0], c.window[1]);
        c.outcomes.forEach((v, i) => applyDraw(v, map, c.window[0], c.buffers[i]));
        c.shift = { map, w0: c.window[0], w1: c.window[1] };
        c.current = j;
      }
      for (const tr of c.trials) {
        const s = tr.rescore(c.buffers, draw, c.shift);
        if (keep) {
          const kd = keep[index.get(tr.id)!];
          kd.bss[k] = finiteOrNaN(s.bss);
          kd.netSharpe[k] = finiteOrNaN(s.netSharpe);
        }
        mb = maxOf(mb, s.bss);
        ms = maxOf(ms, s.netSharpe);
      }
    }
    maxBss[k] = Number.isFinite(mb) ? mb : NaN;
    maxSharpe[k] = Number.isFinite(ms) ? ms : NaN;
    opts?.onDraw?.(k, D);
  }
  const finite = (v: Float64Array) => v.reduce((n, x) => n + (Number.isFinite(x) ? 1 : 0), 0);
  const obsB = Number.isFinite(bestBss) ? bestBss : NaN;
  const obsS = Number.isFinite(bestSharpe) ? bestSharpe : NaN;
  return {
    p: observedP(obsB, maxBss),
    pNetSharpe: observedP(obsS, maxSharpe),
    draws: D,
    finiteDraws: { bss: finite(maxBss), netSharpe: finite(maxSharpe) },
    familyTrials: trials.length,
    G,
    observed: { bss: obsB, bssTrial, netSharpe: obsS, netSharpeTrial: sharpeTrial },
    drawMax: { bss: maxBss, netSharpe: maxSharpe },
    calendars: cals.map((c) => ({ trials: c.trials.map((t) => t.id), window: c.window, L: c.window[1] - c.window[0] + 1, draws: c.draws.length })),
    ...(keep ? { trialDraws: trials.map((t, i) => ({ id: t.id, observed: observed[i], ...keep[i] })) } : {}),
  };
}
