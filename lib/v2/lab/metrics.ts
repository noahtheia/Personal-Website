// Accuracy metrics of the Signals v2 lab (research/v2/PROTOCOL.md section 1,
// "Accuracy, primary"): Brier score and its skill against climatology, the
// Murphy decomposition with a 10-bin reliability table, the log score and its
// skill, and the rank IC. Pure; no I/O.
//
// Conventions.
// - Scored pairs: (member i, forecast month t) with a forecast p(i, t) and a
//   resolved outcome y(i, t) ∈ {0, 1}, t inside the evaluation window.
// - The climatology forecast of a pair is the walk-forward base rate clim(t)
//   (forecast.ts), clipped to the same range as p; base rates are well inside
//   it in practice, so the clip only guards degenerate synthetic panels.
// - Log score: mean negative log-likelihood in nats (lower is better), so
//   log skill = 1 − logScore / climLogScore, like the BSS.
// - Murphy (1973) with binned forecasts (Stephenson, Coelho and Jolliffe
//   2008): Brier = reliability − resolution + uncertainty + withinBinVariance
//   − 2·withinBinCovariance. The two within-bin terms vanish when every
//   forecast in a bin is the same; they are reported so the identity is exact.

import type { EventKind, Month } from "../types.ts";
import type { Forecast } from "./forecast.ts";

/** Reliability bins: equal width on [0, 1]. */
export const BINS = 10;

/** Probabilities are floored at this before a log (p is clipped to [0.05, 0.95] by the map, so this only guards direct calls). */
const LOG_EPS = 1e-12;

/** Negative log-likelihood of one binary outcome under probability p (nats). */
export function logLoss(p: number, y: number): number {
  const q = y > 0.5 ? p : 1 - p;
  return -Math.log(q > LOG_EPS ? q : LOG_EPS);
}

/** Skill of a score against a reference score (lower is better for both): 1 − score / ref; NaN when ref is not positive. */
export function skill(score: number, ref: number): number {
  return ref > 0 ? 1 - score / ref : NaN;
}

/** Bin of a probability among `bins` equal-width bins on [0, 1] (p = 1 falls in the last bin). */
export function binOf(p: number, bins = BINS): number {
  const b = Math.floor(p * bins);
  return b < 0 ? 0 : b >= bins ? bins - 1 : b;
}

export type ReliabilityBin = {
  /** Bin edges [lo, hi). */
  lo: number;
  hi: number;
  /** Forecasts in the bin. */
  n: number;
  /** Mean forecast probability in the bin (NaN when empty). */
  meanP: number;
  /** Observed event frequency in the bin (NaN when empty). */
  freq: number;
};

export type Murphy = {
  n: number;
  brier: number;
  /** Observed base rate over the scored pairs. */
  baseRate: number;
  reliability: number;
  resolution: number;
  uncertainty: number;
  withinBinVariance: number;
  withinBinCovariance: number;
  table: ReliabilityBin[];
};

/**
 * Brier score and its Murphy decomposition over the pairs with a finite p and
 * a finite y (both ArrayLike of equal length). All terms are NaN when no pair
 * is finite (n = 0, empty bins).
 */
export function murphy(p: ArrayLike<number>, y: ArrayLike<number>, bins = BINS): Murphy {
  if (p.length !== y.length) throw new Error("murphy: p and y differ in length");
  const cnt = new Float64Array(bins);
  const sp = new Float64Array(bins);
  const sy = new Float64Array(bins);
  let n = 0;
  let sse = 0;
  let sumY = 0;
  for (let k = 0; k < p.length; k++) {
    const pk = p[k];
    const yk = y[k];
    if (!Number.isFinite(pk) || !Number.isFinite(yk)) continue;
    const b = binOf(pk, bins);
    cnt[b]++;
    sp[b] += pk;
    sy[b] += yk;
    n++;
    sumY += yk;
    sse += (pk - yk) * (pk - yk);
  }
  const table: ReliabilityBin[] = [];
  for (let b = 0; b < bins; b++) table.push({ lo: b / bins, hi: (b + 1) / bins, n: cnt[b], meanP: cnt[b] ? sp[b] / cnt[b] : NaN, freq: cnt[b] ? sy[b] / cnt[b] : NaN });
  if (!n) return { n, brier: NaN, baseRate: NaN, reliability: NaN, resolution: NaN, uncertainty: NaN, withinBinVariance: NaN, withinBinCovariance: NaN, table };
  const base = sumY / n;
  let rel = 0;
  let res = 0;
  for (let b = 0; b < bins; b++) {
    if (!cnt[b]) continue;
    const mp = sp[b] / cnt[b];
    const fo = sy[b] / cnt[b];
    rel += cnt[b] * (mp - fo) * (mp - fo);
    res += cnt[b] * (fo - base) * (fo - base);
  }
  // Second pass: within-bin variance of p and covariance of p with y.
  let wbv = 0;
  let wbc = 0;
  for (let k = 0; k < p.length; k++) {
    const pk = p[k];
    const yk = y[k];
    if (!Number.isFinite(pk) || !Number.isFinite(yk)) continue;
    const b = binOf(pk, bins);
    const dp = pk - sp[b] / cnt[b];
    wbv += dp * dp;
    wbc += dp * (yk - sy[b] / cnt[b]);
  }
  return {
    n,
    brier: sse / n,
    baseRate: base,
    reliability: rel / n,
    resolution: res / n,
    uncertainty: base * (1 - base),
    withinBinVariance: wbv / n,
    withinBinCovariance: wbc / n,
    table,
  };
}

/**
 * A Spearman correlation workspace for up to maxN pairs (no allocation per
 * call). corr(x, y, n) ranks the first n entries of x and y (all must be
 * finite; ties get average ranks) and returns Pearson's correlation of the
 * ranks; NaN when n < 3 or either side has no spread.
 */
export function spearmanWorkspace(maxN: number): { corr: (x: Float64Array, y: Float64Array, n: number) => number } {
  const idx = new Int32Array(maxN);
  const rx = new Float64Array(maxN);
  const ry = new Float64Array(maxN);
  const rank = (v: Float64Array, n: number, out: Float64Array) => {
    for (let k = 0; k < n; k++) idx[k] = k;
    idx.subarray(0, n).sort((a, b) => v[a] - v[b]);
    let k = 0;
    while (k < n) {
      let j = k;
      while (j + 1 < n && v[idx[j + 1]] === v[idx[k]]) j++;
      const r = (k + j) / 2 + 1;
      for (let m = k; m <= j; m++) out[idx[m]] = r;
      k = j + 1;
    }
  };
  return {
    corr(x, y, n) {
      if (n > maxN) throw new Error(`spearman: ${n} pairs exceed the workspace (${maxN})`);
      if (n < 3) return NaN;
      rank(x, n, rx);
      rank(y, n, ry);
      const mean = (n + 1) / 2;
      let sxy = 0;
      let sxx = 0;
      let syy = 0;
      for (let k = 0; k < n; k++) {
        const a = rx[k] - mean;
        const b = ry[k] - mean;
        sxy += a * b;
        sxx += a * a;
        syy += b * b;
      }
      return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
    },
  };
}

/** Spearman's rank correlation of the pairs where both x and y are finite (average ranks for ties); NaN with fewer than 3 such pairs or no spread. */
export function spearman(x: ArrayLike<number>, y: ArrayLike<number>): number {
  if (x.length !== y.length) throw new Error("spearman: x and y differ in length");
  const a = new Float64Array(x.length);
  const b = new Float64Array(x.length);
  let n = 0;
  for (let k = 0; k < x.length; k++) {
    if (Number.isFinite(x[k]) && Number.isFinite(y[k])) {
      a[n] = x[k];
      b[n] = y[k];
      n++;
    }
  }
  return spearmanWorkspace(Math.max(n, 1)).corr(a, b, n);
}

export type ForecastMetrics = {
  event: EventKind;
  h: number;
  /** Evaluation window (calendar indices, inclusive) and, when the forecast carries its calendar, its months. */
  window: [number, number];
  /** Scored pairs (forecast and resolved outcome) and the months that have at least one. */
  n: number;
  months: number;
  /** First and last scored month (indices; -1 when none) and their labels when known. */
  first: number;
  last: number;
  firstMonth: Month | null;
  lastMonth: Month | null;
  /** Forecasts in the window whose outcome is not resolved (no data yet, or the member has no h-month return). */
  unresolved: number;
  /** Mean scored pairs per scored month. */
  breadth: number;
  brier: number;
  climBrier: number;
  bss: number;
  /** Mean negative log-likelihood (nats) of the forecasts and of climatology, and the skill 1 − logScore / climLogScore. */
  logScore: number;
  climLogScore: number;
  logSkill: number;
  /** Murphy decomposition and the reliability table (BINS bins). */
  murphy: Murphy;
  /** Mean over scored months of the cross-sectional Spearman correlation between the score and the realised h-month excess return (months with at least 3 scored pairs and some spread). */
  rankIc: number;
  icMonths: number;
};

/**
 * Score a walk-forward forecast (forecast.ts) over the months [from, to]
 * (default: the whole calendar). Sums run in the same order as the placebo
 * fast path, so brier, climBrier, bss, logScore and logSkill match it.
 */
export function evaluateForecast(fc: Forecast, opts?: { from?: number; to?: number }): ForecastMetrics {
  const N = fc.p.length;
  const T = fc.clim.length;
  const from = Math.max(0, opts?.from ?? 0);
  const to = Math.min(T - 1, opts?.to ?? T - 1);
  const [lo, hi] = fc.clip;
  let n = 0;
  for (let t = from; t <= to; t++) for (let i = 0; i < N; i++) if (Number.isFinite(fc.p[i][t]) && Number.isFinite(fc.y[i][t])) n++;
  const P = new Float64Array(n);
  const Y = new Float64Array(n);
  const xs = new Float64Array(Math.max(N, 1));
  const ys = new Float64Array(Math.max(N, 1));
  const sp = spearmanWorkspace(Math.max(N, 1));
  let k = 0;
  let sse = 0;
  let sseC = 0;
  let ll = 0;
  let llC = 0;
  let months = 0;
  let first = -1;
  let last = -1;
  let unresolved = 0;
  let icSum = 0;
  let icMonths = 0;
  for (let t = from; t <= to; t++) {
    const c0 = fc.clim[t];
    const c = c0 < lo ? lo : c0 > hi ? hi : c0;
    let m = 0;
    for (let i = 0; i < N; i++) {
      const p = fc.p[i][t];
      if (!Number.isFinite(p)) continue;
      const y = fc.y[i][t];
      if (!Number.isFinite(y)) {
        unresolved++;
        continue;
      }
      P[k] = p;
      Y[k] = y;
      k++;
      sse += (p - y) * (p - y);
      sseC += (c - y) * (c - y);
      ll += logLoss(p, y);
      llC += logLoss(c, y);
      xs[m] = fc.z[i][t];
      ys[m] = fc.ret[i][t];
      m++;
    }
    if (!m) continue;
    months++;
    if (first < 0) first = t;
    last = t;
    const ic = sp.corr(xs, ys, m);
    if (Number.isFinite(ic)) {
      icSum += ic;
      icMonths++;
    }
  }
  const brier = n ? sse / n : NaN;
  const climBrier = n ? sseC / n : NaN;
  const logScore = n ? ll / n : NaN;
  const climLogScore = n ? llC / n : NaN;
  const label = (j: number) => (j >= 0 && fc.months ? fc.months[j] : null);
  return {
    event: fc.event,
    h: fc.h,
    window: [from, to],
    n,
    months,
    first,
    last,
    firstMonth: label(first),
    lastMonth: label(last),
    unresolved,
    breadth: months ? n / months : NaN,
    brier,
    climBrier,
    bss: skill(brier, climBrier),
    logScore,
    climLogScore,
    logSkill: skill(logScore, climLogScore),
    murphy: murphy(P, Y),
    rankIc: icMonths ? icSum / icMonths : NaN,
    icMonths,
  };
}
