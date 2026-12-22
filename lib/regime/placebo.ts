// Placebo draws and rank-based p values (owner I7; spec 5.4, 5.3; config
// "evaluation.placebo", "evaluation.power", "evaluation.calibration").
//
// Deterministic: no RNG, no seed. For a family window [W0, W1] (calendar
// indices) of length L = W1 − W0 + 1 the draws are every offset k in
// [minOffset, L − minOffset], in each of the family's directions (forward
// first):
//   forward  σ(t) = W0 + ((t − W0 + k) mod L)
//   reversed σ(t) = W1 − ((t − W0 + k) mod L)
// The directions are config.familyDirections(id) (amendment A8, v1.1.0): the
// main family (ladder, per-target h = 1 and h = 12) is forward only, D_draws
// = L − 119, because a reversed map is an involution and, for the own-trend
// predictor built from the target's past returns, a reversed draw shares terms
// with the outcome; the macro and pricing families keep both directions,
// D_draws = 2·(L − 119) (config.placeboDrawCount). Each draw replaces every
// standardised outcome y^h_a(t), t ∈ [W0, W1], by y^h_a(σ(t)) jointly for all
// targets with one common map; a target with no outcome at σ(t) drops that
// month (NaN). Outcomes before W0 keep their observed values in every draw
// (they feed the slope and the analog pool warm-up; the spec's draws permute
// the family window only). Outcomes after W1 are left as observed (they are
// NaN for y^1 at D and for the last 11 months of y^12 at most).
//
// NaN conventions of the p values and percentiles (the record's fields are
// finite, so every function here returns a finite number for a finite
// observed statistic): a NaN draw is "not ≥" and "not <" anything and is
// excluded from the draw count D; with no finite draw, observedP is 1 and
// percentile 0.

import { CONFIG, familyDirections } from "./config.ts";
import type { Draw, DrawDirection, DrawFamily, OutcomeSet, Range, Vec } from "./engine-types.ts";

const PLACEBO = CONFIG.evaluation.placebo;

/**
 * The draws of a window of length L: offsets minOffset..L − minOffset, each
 * direction in `directions` (default config placebo.directions, forward
 * first; drawFamily passes the family's own directions). stride (power:
 * offsetStride, calibration: drawStride) keeps every stride-th offset
 * starting at minOffset; maxDraws truncates the combined list (forward
 * first). Throws if L < 2·minOffset + 1.
 */
export function enumerateDraws(L: number, opts?: { stride?: number; maxDraws?: number; directions?: readonly DrawDirection[] }): Draw[] {
  const min = PLACEBO.minOffset;
  if (!Number.isInteger(L) || L < 2 * min + 1) throw new Error(`placebo window too short: L = ${L} < ${2 * min + 1}`);
  const stride = opts?.stride ?? 1;
  if (!Number.isInteger(stride) || stride < 1) throw new Error(`bad placebo stride: ${stride}`);
  const directions = opts?.directions ?? PLACEBO.directions;
  const out: Draw[] = [];
  for (const direction of directions) {
    for (let k = min; k <= L - min; k += stride) out.push({ direction, offset: k });
  }
  const max = opts?.maxDraws;
  return max !== undefined && max >= 0 && out.length > max ? out.slice(0, max) : out;
}

/**
 * The power draws of a window of length L (amendments A5 and A8; config
 * evaluation.power): every offsetStride-th admissible offset in the power
 * directions (forward only, matching the main family's null), the first
 * maxDraws: at L = 658, offsets 60, 62, …, 458 (200 draws). Empty when the
 * window is too short for any draw.
 */
export function powerDraws(L: number): Draw[] {
  if (!Number.isInteger(L) || L < 2 * PLACEBO.minOffset + 1) return [];
  const P = CONFIG.evaluation.power;
  return enumerateDraws(L, { stride: P.offsetStride, maxDraws: P.maxDraws, directions: P.directions });
}

/** σ for one draw over [w0, w1]: map[t − w0] = σ(t). */
export function drawMap(draw: Draw, w0: number, w1: number): Int32Array {
  const L = w1 - w0 + 1;
  if (L <= 0) throw new Error(`empty placebo window [${w0}, ${w1}]`);
  const map = new Int32Array(L);
  const k = ((draw.offset % L) + L) % L;
  if (draw.direction === "forward") {
    for (let j = 0; j < L; j++) map[j] = w0 + ((j + k) % L);
  } else {
    for (let j = 0; j < L; j++) map[j] = w1 - ((j + k) % L);
  }
  return map;
}

/**
 * A family: its id, window, draws and precomputed maps (memory: about 539 ×
 * 658 × 4 bytes ≈ 1.4 MB for the main window). The directions default to the
 * family's (config.familyDirections(id): "main" forward only, amendment A8;
 * "macro" and "pricing:<row>" both); opts.directions overrides them.
 */
export function drawFamily(id: string, window: Range, opts?: { stride?: number; maxDraws?: number; directions?: readonly DrawDirection[] }): DrawFamily {
  const [w0, w1] = window;
  const L = w1 - w0 + 1;
  const draws = enumerateDraws(L, { ...opts, directions: opts?.directions ?? familyDirections(id) });
  const maps: Int32Array[] = [];
  for (const d of draws) maps.push(drawMap(d, w0, w1));
  return { id, window: [w0, w1], L, draws, maps };
}

/**
 * Apply a map to one outcome vector: out[t] = y[σ(t)] for t in [w0, w0 +
 * map.length − 1], out[t] = y[t] elsewhere. Writes into out (allocated when
 * absent); out must not alias y.
 */
export function applyDraw(y: Vec, map: Int32Array, w0: number, out?: Vec): Vec {
  const o = out ?? new Float64Array(y.length);
  if (o === y) throw new Error("applyDraw: out must not alias y");
  if (o.length !== y.length) throw new Error("applyDraw: out has the wrong length");
  o.set(y);
  const L = map.length;
  for (let j = 0; j < L; j++) {
    const t = w0 + j;
    if (t >= 0 && t < o.length) o[t] = y[map[j]];
  }
  return o;
}

/**
 * The window part of applyDraw only: out[t] = y[σ(t)] for t in [w0, w0 +
 * map.length − 1]; out is left untouched elsewhere. For a buffer reused across
 * draws that already holds y outside the window (filled once with
 * out.set(y)): the result then equals applyDraw(y, map, w0) without copying
 * the whole vector per draw. out must not alias y.
 */
export function applyDrawWindow(y: Vec, map: Int32Array, w0: number, out: Vec): Vec {
  if (out === y) throw new Error("applyDrawWindow: out must not alias y");
  const j0 = Math.max(0, -w0);
  const j1 = Math.min(map.length, out.length - w0);
  for (let j = j0; j < j1; j++) out[w0 + j] = y[map[j]];
  return out;
}

/** Apply a map to a whole outcome set (all targets, both horizons) into preallocated buffers (`into`), reused across draws. */
export function applyDrawSet(y: OutcomeSet, map: Int32Array, w0: number, into?: OutcomeSet): OutcomeSet {
  const o = into ?? outcomeBuffers(y);
  for (let a = 0; a < y.y1.length; a++) applyDraw(y.y1[a], map, w0, o.y1[a]);
  for (let a = 0; a < y.y12.length; a++) applyDraw(y.y12[a], map, w0, o.y12[a]);
  return o;
}

/** Preallocated buffers shaped like an outcome set. */
export function outcomeBuffers(y: OutcomeSet): OutcomeSet {
  const y1: Vec[] = [];
  const y12: Vec[] = [];
  for (const v of y.y1) y1.push(new Float64Array(v.length));
  for (const v of y.y12) y12.push(new Float64Array(v.length));
  return { y1, y12 };
}

// ---------------------------------------------------------------- sorted helpers

/** The finite values of xs, sorted ascending. */
export function sortedFinite(xs: ArrayLike<number>): Float64Array {
  let n = 0;
  for (let i = 0; i < xs.length; i++) if (Number.isFinite(xs[i])) n++;
  const out = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < xs.length; i++) if (Number.isFinite(xs[i])) out[j++] = xs[i];
  return out.sort();
}

/** First index i of an ascending array with s[i] ≥ x (s.length when none). */
export function lowerBound(s: Float64Array, x: number): number {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (s[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First index i of an ascending array with s[i] > x (s.length when none). */
export function upperBound(s: Float64Array, x: number): number {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (s[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** observedP against draws already reduced by sortedFinite (same result, O(log D)). */
export function observedPSorted(observed: number, sorted: Float64Array): number {
  if (Number.isNaN(observed)) return NaN;
  const ge = sorted.length - lowerBound(sorted, observed);
  return (1 + ge) / (1 + sorted.length);
}

/** percentile against draws already reduced by sortedFinite (same result, O(log D)). */
export function percentileSorted(observed: number, sorted: Float64Array): number {
  if (!sorted.length || Number.isNaN(observed)) return 0;
  return (100 * lowerBound(sorted, observed)) / sorted.length;
}

// ---------------------------------------------------------------- p values and percentiles

/**
 * Observed one-sided p (spec 5.3): (1 + #{draws with stat ≥ observed}) / (1 +
 * D). NaN draws (a statistic undefined in a draw) count as not ≥ and are
 * excluded from D; returns NaN when the observed statistic is NaN.
 */
export function observedP(observed: number, draws: Float64Array): number {
  if (Number.isNaN(observed)) return NaN;
  let d = 0;
  let ge = 0;
  for (let k = 0; k < draws.length; k++) {
    const v = draws[k];
    if (Number.isNaN(v)) continue;
    d++;
    if (v >= observed) ge++;
  }
  return (1 + ge) / (1 + d);
}

/** One-sided placebo percentile 0–100: 100·#{draws < observed} / D (finite draws only; 0 when there is none or the observed statistic is NaN). */
export function percentile(observed: number, draws: Float64Array): number {
  if (Number.isNaN(observed)) return 0;
  let d = 0;
  let lt = 0;
  for (let k = 0; k < draws.length; k++) {
    const v = draws[k];
    if (Number.isNaN(v)) continue;
    d++;
    if (v < observed) lt++;
  }
  return d ? (100 * lt) / d : 0;
}

/**
 * Per-draw p values from ranks against the other draws (Westfall-Young
 * rank-based min-p, Holm in draws, grade rules in draws): p_k = (1 + #{j ≠ k :
 * s_j ≥ s_k}) / D. O(D log D) by sorting. NaN statistics get p = 1 and are
 * not counted in D (consistent with observedP).
 */
export function rankPValues(draws: Float64Array): Float64Array {
  const s = sortedFinite(draws);
  const d = s.length;
  const out = new Float64Array(draws.length);
  for (let k = 0; k < draws.length; k++) {
    const v = draws[k];
    if (Number.isNaN(v)) {
      out[k] = 1;
      continue;
    }
    // #{j : s_j ≥ v} includes k itself; (1 + (that − 1)) / d.
    out[k] = (d - lowerBound(s, v)) / d;
  }
  return out;
}

/** Per-draw percentiles against the other draws (grade rules and raw-pass counts inside draws): 100·#{j ≠ k : s_j < s_k} / (D − 1); NaN statistics get 0 (D counts finite draws; 0 when D < 2). */
export function rankPercentiles(draws: Float64Array): Float64Array {
  const s = sortedFinite(draws);
  const d = s.length;
  const out = new Float64Array(draws.length);
  if (d < 2) return out;
  for (let k = 0; k < draws.length; k++) {
    const v = draws[k];
    out[k] = Number.isNaN(v) ? 0 : (100 * lowerBound(s, v)) / (d - 1);
  }
  return out;
}

/** Mean of the finite draws (null centring check, spec 5.6); NaN when there is none. */
export function nullMean(draws: Float64Array): number {
  let n = 0;
  let sum = 0;
  for (let k = 0; k < draws.length; k++) {
    const v = draws[k];
    if (Number.isFinite(v)) {
      n++;
      sum += v;
    }
  }
  return n ? sum / n : NaN;
}

/** Type-7 quantile of an ascending array (NaN when empty). */
export function quantileSorted(s: Float64Array, p: number): number {
  const n = s.length;
  if (!n) return NaN;
  const h = (n - 1) * Math.min(1, Math.max(0, p));
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, n - 1);
  return s[lo] + (h - lo) * (s[hi] - s[lo]);
}

/** [mean, 5th, 95th] percentiles (type 7) of per-draw counts (chance meter; the band percentiles are config evaluation.chance.band). [0, 0, 0] when empty. */
export function band(counts: ArrayLike<number>): [number, number, number] {
  const s = sortedFinite(counts);
  if (!s.length) return [0, 0, 0];
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum += s[i];
  const [lo, hi] = CONFIG.evaluation.chance.band;
  return [sum / s.length, quantileSorted(s, lo / 100), quantileSorted(s, hi / 100)];
}

/** 20 equal-width bins over [min, max] of the finite draws (record placeboHist, placeboRange); a degenerate range is widened by ±1e-6. */
export function histogram(draws: Float64Array, bins: number): { counts: number[]; range: [number, number] } {
  const counts = new Array<number>(bins).fill(0);
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < draws.length; k++) {
    const v = draws[k];
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (lo > hi) {
    lo = 0;
    hi = 0;
  }
  if (!(hi - lo > 0)) {
    lo -= 1e-6;
    hi += 1e-6;
  }
  const width = hi - lo;
  for (let k = 0; k < draws.length; k++) {
    const v = draws[k];
    if (!Number.isFinite(v)) continue;
    let b = Math.floor(((v - lo) / width) * bins);
    if (b < 0) b = 0;
    if (b >= bins) b = bins - 1;
    counts[b]++;
  }
  return { counts, range: [lo, hi] };
}
