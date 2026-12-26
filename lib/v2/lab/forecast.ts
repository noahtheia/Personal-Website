// Events and the walk-forward linear-probability map of the Signals v2 lab
// (research/v2/PROTOCOL.md section 1, amendments A1 and A4). Pure; no I/O.
//
// Indexing. Calendar index t labels month t; excess[i][t] is member i's
// excess return earned over month t (lib/v2/types.ts). The forecast made at
// the end of month t uses scores known at t and targets months
// t + 1 + g .. t + h + g, where g = spec.gap is 0, or 1 on a panel built from
// period-average prices (Panel.averaged, P6; amendment A1: month t + 1's
// average change is partly known at the end of t, so the outcome starts one
// month after formation):
//   ret[i][t] = Π_{k=1..h} (1 + excess[i][t + g + k]) − 1   (NaN if any month is missing)
//   directional: y[i][t] = 1 if ret[i][t] > 0, else 0
//   relative:    y[i][t] = 1 if ret[i][t] > mean_j ret[j][t], else 0, the mean
//                taken over the members with a finite ret at t (the equal-weight,
//                buy-and-hold average of the members with data over the same
//                months, member i included); NaN when fewer than 2 members have one.
// The outcome of forecast month s is resolved at the end of month s + h + g.
//
// z. With spec.crossSectional true (the default; relative families), z[i][t]
// standardises the score across the members with a finite score at t
// (population sd; z = 0 for all when the scores do not differ; NaN when fewer
// than 2 members have one). With spec.crossSectional false (directional
// families: trend and slope in signals.ts), amendment A4: z[i][t] standardises
// member i's own score by its expanding mean and sample sd over its finite
// scores through t (known at t), from its 36th finite score on (NaN before; 0
// when the scores so far do not differ). spec.zGiven skips both: the scores
// already are z (the placebo paths standardise once and refit on z).
//
// The map. With the events resolved by t, i.e. forecast months s ≤ t − h − g:
//   clim(t) = pooled base rate of every resolved outcome (members with or
//             without a score: the panel's climatology, the same for every
//             signal on a panel and event);
//   b(t)    = Σ z·(y − clim(t)) / Σ z² over resolved pairs with a finite z
//             and y (least squares through the origin, pooled over members);
//   p(i, t) = clip(clim(t) + b(t)·z[i][t], 0.05, 0.95).
// Running sums (Σy, n, Σz, Σz², Σzy) make each month O(N). There is no
// forecast until at least 120 forecast months have resolved pairs.
//
// Placebo. placeboScorer keeps the scores (hence z) fixed, takes monthly
// excess series permuted by one draw map (lib/regime/placebo.ts drawMap with
// applyDraw on every member, one map for all members), rebuilds the events,
// refits the map and returns the BSS and log skill, reusing buffers
// allocated once.

import { applyDrawWindow } from "../../regime/placebo.ts";
import type { EventKind, Month, Panel } from "../types.ts";
import { logLoss, skill } from "./metrics.ts";

/** Resolved forecast months needed before the first forecast (protocol section 1). */
export const MIN_RESOLVED_MONTHS = 120;
/** Range of the forecast probability (protocol section 1). */
export const P_CLIP: readonly [number, number] = [0.05, 0.95];
/** Finite scores a member needs before its own expanding standardisation gives a z (amendment A4). */
export const EXPANDING_MIN = 36;

export type ForecastSpec = {
  event: EventKind;
  /** Horizon in months (integer ≥ 1). */
  h: number;
  /** Months between formation and the first outcome month (default 0; 1 on period-average panels, amendment A1): the event runs over t + 1 + gap .. t + h + gap. */
  gap?: number;
  /** Standardise the score across members each month (default true); false standardises each member's score by its own expanding mean and sd known at t (amendment A4). */
  crossSectional?: boolean;
  /** The scores already are z: use them as they are (the placebo paths, which standardise once). Overrides crossSectional. */
  zGiven?: boolean;
  /** Defaults to MIN_RESOLVED_MONTHS; tests may lower it. */
  minResolved?: number;
  /** Defaults to P_CLIP. */
  clip?: readonly [number, number];
};

export type Events = {
  /** ret[i][t]: member i's compounded excess return over months t + 1 + gap .. t + h + gap. */
  ret: Float64Array[];
  /** y[i][t] ∈ {0, 1}: the event of forecast month t; NaN when unresolved or undefined. */
  y: Float64Array[];
};

export type Forecast = {
  event: EventKind;
  h: number;
  /** Months between formation and the first outcome month (spec.gap, default 0). */
  gap: number;
  /** Whether z standardised the score across members (spec.crossSectional, default true); false: each member's own expanding standardisation (A4). */
  crossSectional: boolean;
  clip: readonly [number, number];
  minResolved: number;
  /** The calendar, when built from a panel. */
  months?: Month[];
  /** Standardised scores (N × T). */
  z: Float64Array[];
  ret: Float64Array[];
  y: Float64Array[];
  /** Forecast probabilities (N × T); NaN where no forecast was made. */
  p: Float64Array[];
  /** clim(t) and b(t) of the map (unclipped); NaN before the first month the map exists. */
  clim: Float64Array;
  b: Float64Array;
  /** First month with a forecast (calendar index), -1 when none. */
  firstForecast: number;
};

/** Accuracy of one walk (or one placebo draw) over the scoring window. */
export type DrawScore = {
  n: number;
  brier: number;
  climBrier: number;
  bss: number;
  logScore: number;
  climLogScore: number;
  logSkill: number;
};

// ---------------------------------------------------------------- events

function checkH(h: number): void {
  if (!Number.isInteger(h) || h < 1) throw new Error(`forecast: bad horizon h = ${h}`);
}

function checkGap(gap: number): void {
  if (!Number.isInteger(gap) || gap < 0) throw new Error(`forecast: bad gap ${gap}`);
}

/** ret[t] = Π_{k=1..h} (1 + x[t + gap + k]) − 1; NaN when any of those months is missing or past the end. Writes into out when given. */
export function horizonReturns(x: ArrayLike<number>, h: number, out?: Float64Array, gap = 0): Float64Array {
  checkH(h);
  checkGap(gap);
  const T = x.length;
  const o = out ?? new Float64Array(T);
  if (o.length !== T) throw new Error("horizonReturns: out has the wrong length");
  for (let t = 0; t < T; t++) {
    if (t + gap + h >= T) {
      o[t] = NaN;
      continue;
    }
    let g = 1;
    for (let k = 1; k <= h; k++) g *= 1 + x[t + gap + k];
    o[t] = g - 1; // NaN propagates
  }
  return o;
}

/** Allocate N × T event buffers. */
export function eventBuffers(N: number, T: number): Events {
  const ret: Float64Array[] = [];
  const y: Float64Array[] = [];
  for (let i = 0; i < N; i++) {
    ret.push(new Float64Array(T));
    y.push(new Float64Array(T));
  }
  return { ret, y };
}

/** The h-month returns and events of every member, starting `gap` months after formation (see the header). Writes into `into` when given (no allocation). */
export function buildEvents(excess: readonly ArrayLike<number>[], event: EventKind, h: number, into?: Events, gap = 0): Events {
  checkH(h);
  checkGap(gap);
  const N = excess.length;
  const T = N ? excess[0].length : 0;
  for (const x of excess) if (x.length !== T) throw new Error("buildEvents: members differ in length");
  const o = into ?? eventBuffers(N, T);
  if (o.ret.length !== N || o.y.length !== N) throw new Error("buildEvents: buffers have the wrong member count");
  for (let i = 0; i < N; i++) horizonReturns(excess[i], h, o.ret[i], gap);
  for (let t = 0; t < T; t++) {
    if (event === "directional") {
      for (let i = 0; i < N; i++) {
        const r = o.ret[i][t];
        o.y[i][t] = r === r ? (r > 0 ? 1 : 0) : NaN;
      }
      continue;
    }
    let n = 0;
    let s = 0;
    for (let i = 0; i < N; i++) {
      const r = o.ret[i][t];
      if (r === r) {
        n++;
        s += r;
      }
    }
    const avg = s / n;
    for (let i = 0; i < N; i++) {
      const r = o.ret[i][t];
      o.y[i][t] = n >= 2 && r === r ? (r > avg ? 1 : 0) : NaN;
    }
  }
  return o;
}

// ---------------------------------------------------------------- standardisation

/** Cross-sectional z of the scores, month by month (see the header). Writes into `into` when given. */
export function standardise(scores: readonly ArrayLike<number>[], into?: Float64Array[]): Float64Array[] {
  const N = scores.length;
  const T = N ? scores[0].length : 0;
  for (const s of scores) if (s.length !== T) throw new Error("standardise: members differ in length");
  const z = into ?? scores.map(() => new Float64Array(T));
  for (let t = 0; t < T; t++) {
    let n = 0;
    let sum = 0;
    for (let i = 0; i < N; i++) {
      const v = scores[i][t];
      if (Number.isFinite(v)) {
        n++;
        sum += v;
      }
    }
    const mean = n ? sum / n : NaN;
    let ss = 0;
    for (let i = 0; i < N; i++) {
      const v = scores[i][t];
      if (Number.isFinite(v)) ss += (v - mean) * (v - mean);
    }
    const sd = n ? Math.sqrt(ss / n) : NaN;
    // A spread at rounding level is no spread.
    const flat = !(sd > 1e-12 * Math.max(1, Math.abs(mean)));
    for (let i = 0; i < N; i++) {
      const v = scores[i][t];
      z[i][t] = n >= 2 && Number.isFinite(v) ? (flat ? 0 : (v - mean) / sd) : NaN;
    }
  }
  return z;
}

/**
 * Each member's own expanding standardisation (amendment A4): z[i][t] =
 * (s[i][t] − mean) / sd over member i's finite scores at months ≤ t (sample
 * sd, n − 1), all known at the end of t; NaN while the member has fewer than
 * `min` finite scores and where its score is NaN; 0 when its scores so far do
 * not differ (a spread at rounding level is no spread). Welford's update, so
 * each member is one pass.
 */
export function expandingStandardise(scores: readonly ArrayLike<number>[], min = EXPANDING_MIN): Float64Array[] {
  if (!Number.isInteger(min) || min < 2) throw new Error(`expandingStandardise: bad minimum ${min}`);
  return scores.map((s) => {
    const T = s.length;
    const z = new Float64Array(T);
    let n = 0;
    let mean = 0;
    let m2 = 0;
    for (let t = 0; t < T; t++) {
      const v = s[t];
      if (!Number.isFinite(v)) {
        z[t] = NaN;
        continue;
      }
      n++;
      const d = v - mean;
      mean += d / n;
      m2 += d * (v - mean);
      if (n < min) {
        z[t] = NaN;
        continue;
      }
      const sd = Math.sqrt(m2 / (n - 1));
      z[t] = sd > 1e-12 * Math.max(1, Math.abs(mean)) ? (v - mean) / sd : 0;
    }
    return z;
  });
}

/**
 * z of a spec (see the header): the scores as they are with spec.zGiven;
 * otherwise cross-sectional (standardise) unless spec.crossSectional is false,
 * then each member's own expanding standardisation (expandingStandardise).
 */
export function zScores(scores: readonly ArrayLike<number>[], spec: Pick<ForecastSpec, "crossSectional" | "zGiven">): Float64Array[] {
  if (spec.zGiven) return scores.map((s) => Float64Array.from(s, (v) => (Number.isFinite(v) ? v : NaN)));
  if (spec.crossSectional ?? true) return standardise(scores);
  return expandingStandardise(scores);
}

// ---------------------------------------------------------------- the walk

type WalkOut = { p: Float64Array[]; clim: Float64Array; b: Float64Array };

/**
 * The walk-forward map over the whole calendar. Scores the pairs of months
 * [from, to] into acc = [n, Σ(p − y)², Σ(c − y)², Σ logLoss(p), Σ logLoss(c)]
 * (c = clipped clim) and, when `out` is given, records p, clim and b. `lag`
 * = h + gap: the outcome of forecast month s resolves at the end of s + lag.
 * Returns the first month with a forecast (-1 when none). No allocation.
 */
function walk(z: readonly Float64Array[], y: readonly Float64Array[], lag: number, minResolved: number, lo: number, hi: number, from: number, to: number, acc: Float64Array, out: WalkOut | null): number {
  const N = z.length;
  const T = N ? z[0].length : 0;
  let nY = 0;
  let sY = 0;
  let sz = 0;
  let szz = 0;
  let szy = 0;
  let resolved = 0;
  let first = -1;
  acc.fill(0);
  if (out) {
    out.clim.fill(NaN);
    out.b.fill(NaN);
    for (const v of out.p) v.fill(NaN);
  }
  for (let t = 0; t < T; t++) {
    // Forecast month s = t − h − gap resolves at the end of t.
    const s = t - lag;
    if (s >= 0) {
      let used = false;
      for (let i = 0; i < N; i++) {
        const yi = y[i][s];
        if (yi !== yi) continue;
        nY++;
        sY += yi;
        const zi = z[i][s];
        if (zi !== zi) continue;
        sz += zi;
        szz += zi * zi;
        szy += zi * yi;
        used = true;
      }
      if (used) resolved++;
    }
    if (resolved < minResolved || nY === 0) continue;
    const c = sY / nY;
    const b = szz > 0 ? (szy - c * sz) / szz : 0;
    if (out) {
      out.clim[t] = c;
      out.b[t] = b;
    }
    const cc = c < lo ? lo : c > hi ? hi : c;
    const scoring = t >= from && t <= to;
    for (let i = 0; i < N; i++) {
      const zi = z[i][t];
      if (zi !== zi) continue;
      const raw = c + b * zi;
      const p = raw < lo ? lo : raw > hi ? hi : raw;
      if (first < 0) first = t;
      if (out) out.p[i][t] = p;
      if (!scoring) continue;
      const yi = y[i][t];
      if (yi !== yi) continue;
      acc[0]++;
      acc[1] += (p - yi) * (p - yi);
      acc[2] += (cc - yi) * (cc - yi);
      acc[3] += logLoss(p, yi);
      acc[4] += logLoss(cc, yi);
    }
  }
  return first;
}

function drawScore(acc: Float64Array): DrawScore {
  const n = acc[0];
  const brier = n ? acc[1] / n : NaN;
  const climBrier = n ? acc[2] / n : NaN;
  const logScore = n ? acc[3] / n : NaN;
  const climLogScore = n ? acc[4] / n : NaN;
  return { n, brier, climBrier, bss: skill(brier, climBrier), logScore, climLogScore, logSkill: skill(logScore, climLogScore) };
}

function settings(spec: ForecastSpec): { h: number; gap: number; minResolved: number; lo: number; hi: number } {
  checkH(spec.h);
  const gap = spec.gap ?? 0;
  checkGap(gap);
  const minResolved = spec.minResolved ?? MIN_RESOLVED_MONTHS;
  if (!Number.isInteger(minResolved) || minResolved < 1) throw new Error(`forecast: bad minResolved = ${minResolved}`);
  const [lo, hi] = spec.clip ?? P_CLIP;
  if (!(lo >= 0 && hi <= 1 && lo < hi)) throw new Error(`forecast: bad clip [${lo}, ${hi}]`);
  return { h: spec.h, gap, minResolved, lo, hi };
}

function checkShape(scores: readonly ArrayLike<number>[], excess: readonly ArrayLike<number>[]): number {
  if (scores.length !== excess.length) throw new Error(`forecast: ${scores.length} score series for ${excess.length} members`);
  const T = excess.length ? excess[0].length : 0;
  for (const v of [...scores, ...excess]) if (v.length !== T) throw new Error("forecast: series differ in length");
  return T;
}

// ---------------------------------------------------------------- full path

/**
 * The walk-forward forecast of one signal on one panel: scores[i][t] is
 * member i's score known at the end of month t (NaN when none), excess[i][t]
 * its monthly excess return. Score it with metrics.ts evaluateForecast.
 */
export function forecast(scores: readonly ArrayLike<number>[], excess: readonly ArrayLike<number>[], spec: ForecastSpec, months?: Month[]): Forecast {
  const T = checkShape(scores, excess);
  if (months && months.length !== T) throw new Error("forecast: calendar length differs from the series");
  const { h, gap, minResolved, lo, hi } = settings(spec);
  const z = zScores(scores, spec);
  const { ret, y } = buildEvents(excess, spec.event, h, undefined, gap);
  const out: WalkOut = { p: scores.map(() => new Float64Array(T)), clim: new Float64Array(T), b: new Float64Array(T) };
  const firstForecast = walk(z, y, h + gap, minResolved, lo, hi, 0, T - 1, new Float64Array(5), out);
  return { event: spec.event, h, gap, crossSectional: spec.crossSectional ?? true, clip: [lo, hi], minResolved, months, z, ret, y, p: out.p, clim: out.clim, b: out.b, firstForecast };
}

/** forecast() on a (quarantined) panel's members; scores are in member order. */
export function forecastPanel(panel: Panel, scores: readonly ArrayLike<number>[], spec: ForecastSpec): Forecast {
  return forecast(
    scores,
    panel.members.map((m) => m.excess),
    spec,
    panel.months,
  );
}

// ---------------------------------------------------------------- placebo fast path

export type PlaceboScorer = {
  /** Months scored (calendar indices, inclusive). */
  window: [number, number];
  /** The observed (unpermuted) score; equals evaluateForecast on forecast() over the same window. */
  observed(): DrawScore;
  /** Score monthly excess series already permuted by one draw (applyDraw with one map on every member). */
  score(permutedExcess: readonly ArrayLike<number>[]): DrawScore;
  /** Score events already built (N × T, {0, 1} or NaN). */
  scoreEvents(y: readonly Float64Array[]): DrawScore;
  /** Permute the observed excess series by a drawMap over [w0, w0 + map.length − 1] and score: equals score(members.map((x) => applyDraw(x, map, w0))). */
  scoreMap(map: Int32Array, w0: number): DrawScore;
};

/**
 * The placebo fast path for one signal on one panel. The scores (hence z) are
 * fixed; every call rebuilds the events from the permuted excess series,
 * refits the walk-forward map with its running sums and scores the pairs in
 * opts.from .. opts.to (default the whole calendar). Buffers are allocated
 * once; a call allocates only its small result object.
 */
export function placeboScorer(scores: readonly ArrayLike<number>[], excess: readonly ArrayLike<number>[], spec: ForecastSpec, opts?: { from?: number; to?: number }): PlaceboScorer {
  const T = checkShape(scores, excess);
  const N = excess.length;
  const { h, gap, minResolved, lo, hi } = settings(spec);
  const from = Math.max(0, opts?.from ?? 0);
  const to = Math.min(T - 1, opts?.to ?? T - 1);
  const z = zScores(scores, spec);
  const ev = eventBuffers(N, T);
  const orig: Float64Array[] = excess.map((x) => Float64Array.from(x));
  const perm: Float64Array[] = excess.map((x) => Float64Array.from(x));
  const observedY = buildEvents(excess, spec.event, h, undefined, gap).y;
  const acc = new Float64Array(5);
  let permW0 = NaN;
  let permL = -1;
  const scoreEvents = (y: readonly Float64Array[]): DrawScore => {
    if (y.length !== N) throw new Error("placeboScorer: events have the wrong member count");
    walk(z, y, h + gap, minResolved, lo, hi, from, to, acc, null);
    return drawScore(acc);
  };
  const score = (permutedExcess: readonly ArrayLike<number>[]): DrawScore => {
    buildEvents(permutedExcess, spec.event, h, ev, gap);
    return scoreEvents(ev.y);
  };
  return {
    window: [from, to],
    observed: () => scoreEvents(observedY),
    score,
    scoreEvents,
    scoreMap(map, w0) {
      // perm holds the observed series outside the window; reset it when the window changes.
      if (w0 !== permW0 || map.length !== permL) {
        for (let i = 0; i < N; i++) perm[i].set(orig[i]);
        permW0 = w0;
        permL = map.length;
      }
      for (let i = 0; i < N; i++) applyDrawWindow(orig[i], map, w0, perm[i]);
      return score(perm);
    },
  };
}
