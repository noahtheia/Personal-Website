// The two diagnostics on exploration data of amendment A33 (e)
// (research/v2/PROTOCOL.md section 13), as pure functions: the P8 audit (each
// P8 book's largest month, the member behind it, and the book's net Sharpe
// without that month) and, for the five short-list entries, the books' monthly
// series, S and C, the correlations of their net returns and their largest
// months. scripts/v2/a33-diagnostics.ts re-scores the trials, rebuilds each
// book with keepWeights and calls these. No I/O.
//
// What tiltBook's arrays hold (lib/v2/lab/portfolio.ts, steps 1–8 of its
// header). Every array is on the panel calendar, index s = months[s]:
//   gross[s]       g(s) = k(s − 1)·u(s): the gross return earned over month s
//                  by the positions held after the trade at the end of s − 1;
//                  NaN unless the book was live at s − 1 (all h sleeves
//                  formed and a scale known).
//   net[s]         n(s) = g(s) − (costBp/10⁴)·τ(s − 1): month s pays for the
//                  trade that put those positions on; finite exactly when g(s) is.
//   turnover[t]    τ(t) = Σ_i |Ŵ_i(t) − Ŵ_i(t − 1)|, the one-way turnover of
//                  the trade at the end of t; NaN while the book is not live
//                  at t. The turnover that goes with month s's return is thus
//                  τ(s − 1), the alignment BookStats.meanTurnover uses.
//   weights[i][t]  Ŵ_i(t) = k(t)·W_i(t), member i's held weight after the
//                  trade at the end of t (0 while not live); keepWeights only.
//   scale[t]       k(t), the book scale known at that trade.
//   unscaled[s]    u(s) = Σ_i W_i(s − 1)·x_i(s), a held member's missing
//                  return counting 0.
// So g(s) = Σ_i Ŵ_i(s − 1)·x_i(s), a missing x_i(s) counting 0, up to
// rounding (portfolio.ts multiplies k into the sum, not into each weight).
// A book's statistics (BookStats) cover the months s of its range with g(s)
// finite.

import { BOOK, type BookResult, type Range } from "./portfolio.ts";
import type { Forecast } from "./forecast.ts";
import type { Month } from "../types.ts";

/** A tolerance check, such as scripts/v2/explore.ts sameNumber. */
export type Same = (a: number, b: number) => boolean;

type Series = ArrayLike<number>;

/** The return months [a, b] a book's statistics cover: the range clipped to the calendar, as tiltBook clips it (portfolio.ts bounds, private there). */
export function statsBounds(T: number, range: Range | undefined): [number, number] {
  return range ? [Math.max(0, range[0]), Math.min(T - 1, range[1])] : [0, T - 1];
}

// ---------------------------------------------------------------- Sharpe ratio without one month

/**
 * Count, mean and sample sd (n − 1) of the finite values at a..b in index
 * order, leaving index `skip` out of the sample: portfolio.ts meanSd (private
 * there), the same sums in the same order, plus the skip.
 */
export function meanSdFinite(xs: Series, a: number, b: number, skip = -1): { n: number; mean: number; sd: number } {
  let n = 0;
  let s = 0;
  for (let k = a; k <= b; k++) {
    if (k === skip) continue;
    const v = xs[k];
    if (Number.isFinite(v)) {
      n++;
      s += v;
    }
  }
  if (!n) return { n, mean: NaN, sd: NaN };
  const mean = s / n;
  if (n < 2) return { n, mean, sd: NaN };
  let ss = 0;
  for (let k = a; k <= b; k++) {
    if (k === skip) continue;
    const v = xs[k];
    if (Number.isFinite(v)) ss += (v - mean) * (v - mean);
  }
  return { n, mean, sd: Math.sqrt(ss / (n - 1)) };
}

/** mean/sd·√12, NaN unless sd > 0: portfolio.ts sharpeOf (private there), the formula of BookStats.sharpe and netSharpe. */
export function annualSharpe(m: { mean: number; sd: number }): number {
  return m.sd > 0 ? (m.mean / m.sd) * Math.sqrt(BOOK.periodsPerYear) : NaN;
}

/** The annualised Sharpe ratio of the finite values at a..b, with index `skip` left out of the sample (not set to 0; A33 (e)); -1 skips nothing. */
export function sharpeOver(xs: Series, a: number, b: number, skip = -1): { n: number; sharpe: number } {
  const m = meanSdFinite(xs, a, b, skip);
  return { n: m.n, sharpe: annualSharpe(m) };
}

// ---------------------------------------------------------------- the largest month

/** The index of the largest absolute finite value at a..b (A33 (d)7: the book's largest absolute gross return); the earliest on a tie; -1 when there is none. */
export function largestAbs(xs: Series, a: number, b: number): number {
  let best = -1;
  let size = -1;
  for (let k = Math.max(0, a); k <= Math.min(b, xs.length - 1); k++) {
    const v = xs[k];
    if (!Number.isFinite(v)) continue;
    // Strictly larger, so a tie keeps the earlier month.
    if (Math.abs(v) > size) {
      size = Math.abs(v);
      best = k;
    }
  }
  return best;
}

export type Contribution = {
  /** Member index (panel order). */
  member: number;
  /** Ŵ_i(s − 1): the held weight after the trade at the end of s − 1. */
  weight: number;
  /** x_i(s), NaN when missing. */
  x: number;
  /** Ŵ_i(s − 1)·x_i(s); 0 when x_i(s) is missing, as tiltBook counts it. */
  contribution: number;
};

/** Each held member's Ŵ_i(s − 1)·x_i(s) for return month s (s ≥ 1); members with Ŵ_i(s − 1) = 0 hold nothing and are left out. */
export function contributions(weights: readonly Series[], x: readonly Series[], s: number): Contribution[] {
  if (weights.length !== x.length) throw new Error(`diagnostics: ${weights.length} weight rows for ${x.length} members`);
  if (!(Number.isInteger(s) && s >= 1)) throw new Error(`diagnostics: bad return month ${s}`);
  const out: Contribution[] = [];
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i][s - 1];
    if (!(w !== 0 && Number.isFinite(w))) continue;
    const xi = x[i][s];
    out.push({ member: i, weight: w, x: Number.isFinite(xi) ? xi : NaN, contribution: Number.isFinite(xi) ? w * xi : 0 });
  }
  return out;
}

/** The held member with the largest |Ŵ_i(s − 1)·x_i(s)| (A33 (d)7), the earliest in member order on a tie; null when the book held nothing. */
export function topContributor(weights: readonly Series[], x: readonly Series[], s: number): Contribution | null {
  let best: Contribution | null = null;
  for (const c of contributions(weights, x, s)) if (!best || Math.abs(c.contribution) > Math.abs(best.contribution)) best = c;
  return best;
}

/** Σ_i Ŵ_i(s − 1)·x_i(s) over the members held at s − 1, a missing x_i(s) counting 0 (tiltBook's rule). */
export function grossFromWeights(weights: readonly Series[], x: readonly Series[], s: number): number {
  let sum = 0;
  for (const c of contributions(weights, x, s)) sum += c.contribution;
  return sum;
}

export type GrossIdentity = {
  /** Return months checked: every s in a..b with g(s) finite. */
  months: number;
  reproduces: boolean;
  maxAbsDiff: number;
  /** The months where Σ Ŵ·x and g differ beyond `same`, with both values. */
  differing: { s: number; gross: number; sum: number }[];
};

/** Whether Σ_i Ŵ_i(s − 1)·x_i(s) reproduces the book's gross return g(s) at every return month in a..b. */
export function grossIdentity(book: Pick<BookResult, "gross" | "weights">, x: readonly Series[], a: number, b: number, same: Same): GrossIdentity {
  if (!book.weights) throw new Error("diagnostics: the book was built without keepWeights");
  let months = 0;
  let maxAbsDiff = 0;
  const differing: GrossIdentity["differing"] = [];
  for (let s = Math.max(1, a); s <= b; s++) {
    const g = book.gross[s];
    if (!Number.isFinite(g)) continue;
    months++;
    const sum = grossFromWeights(book.weights, x, s);
    maxAbsDiff = Math.max(maxAbsDiff, Math.abs(sum - g));
    if (!same(g, sum)) differing.push({ s, gross: g, sum });
  }
  return { months, reproduces: differing.length === 0, maxAbsDiff, differing };
}

// ---------------------------------------------------------------- turnover with drift trades

/**
 * A33 (d)6's drift turnover: τ_d(t) = Σ_i |Ŵ_i(t) − Ŵ_i(t − 1)·(1 + x_i(t))/(1 + g(t))|
 * at every t with a turnover (the book live), NaN elsewhere. g(t) is the book's
 * gross return, 0 where it is undefined; a missing x_i(t) counts 0; where the
 * book held nothing at t − 1 the drift term is 0. Where 1 + g(t) ≤ 0 the formula
 * has no meaning: τ_d(t) is NaN and undefinedAt is the first such month (-1 when
 * there is none; A34 (c): the line is then reported as not defined).
 */
export function driftTurnover(weights: readonly Series[], x: readonly Series[], gross: Series, turnover: Series): { tau: Float64Array; undefinedAt: number } {
  if (weights.length !== x.length) throw new Error(`diagnostics: ${weights.length} weight rows for ${x.length} members`);
  const T = turnover.length;
  const tau = new Float64Array(T).fill(NaN);
  let undefinedAt = -1;
  for (let t = 0; t < T; t++) {
    if (!Number.isFinite(turnover[t])) continue;
    const growth = 1 + (Number.isFinite(gross[t]) ? gross[t] : 0);
    let sum = 0;
    for (let i = 0; i < weights.length; i++) {
      const before = t > 0 ? weights[i][t - 1] : 0;
      const drifted = before === 0 ? 0 : (before * (1 + (Number.isFinite(x[i][t]) ? x[i][t] : 0))) / growth;
      sum += Math.abs(weights[i][t] - drifted);
    }
    if (growth > 0) tau[t] = sum;
    else if (undefinedAt < 0) undefinedAt = t;
  }
  return { tau, undefinedAt };
}

// ---------------------------------------------------------------- the book's monthly series

export type SeriesRow = { s: number; gross: number; net: number; turnover: number };

/**
 * The book's monthly series over its statistics range (A33 (d)4 and (e)):
 * one row per return month s in a..b with g(s) finite, holding g(s), n(s) and
 * τ(s − 1), the turnover of the trade whose cost n(s) pays. The rows are the
 * months BookStats counts, so their count is stats.n.
 */
export function bookSeries(book: Pick<BookResult, "gross" | "net" | "turnover">, a: number, b: number): SeriesRow[] {
  const rows: SeriesRow[] = [];
  for (let s = Math.max(1, a); s <= b; s++) {
    const g = book.gross[s];
    if (!Number.isFinite(g)) continue;
    const net = book.net[s];
    const tau = book.turnover[s - 1];
    if (!Number.isFinite(net) || !Number.isFinite(tau)) throw new Error(`diagnostics: month ${s} has a gross return but no net return or turnover`);
    rows.push({ s, gross: g, net, turnover: tau });
  }
  return rows;
}

// ---------------------------------------------------------------- S and C

export type ForecastSC = {
  /** Scored pairs: every (t, i) with t in the window and p and y finite, as evaluateForecast scores them. */
  n: number;
  /** S = mean((p − c)²) and C = mean((p − c)(y − c)), c the clipped climatology (A33 (d)1); NaN when n is 0. */
  S: number;
  C: number;
  /** C/S; NaN unless S > 0. */
  ratio: number;
};

/**
 * S, C and C/S over exactly the pairs metrics.ts evaluateForecast scores over
 * [from, to] (default to the calendar's end): p and y finite, c = clim(t)
 * clipped to the forecast's clip, as its Brier score of climatology uses.
 * With d = p − c and e = y − c, (c − y)² − (p − y)² = 2de − d², so
 * climBrier − brier = 2C − S over the same pairs.
 */
export function forecastSC(fc: Pick<Forecast, "p" | "y" | "clim" | "clip">, from: number, to?: number): ForecastSC {
  const N = fc.p.length;
  const T = fc.clim.length;
  const a = Math.max(0, from);
  const b = Math.min(T - 1, to ?? T - 1);
  const [lo, hi] = fc.clip;
  let n = 0;
  let ss = 0;
  let sc = 0;
  for (let t = a; t <= b; t++) {
    const c0 = fc.clim[t];
    const c = c0 < lo ? lo : c0 > hi ? hi : c0;
    for (let i = 0; i < N; i++) {
      const p = fc.p[i][t];
      if (!Number.isFinite(p)) continue;
      const y = fc.y[i][t];
      if (!Number.isFinite(y)) continue;
      const d = p - c;
      n++;
      ss += d * d;
      sc += d * (y - c);
    }
  }
  const S = n ? ss / n : NaN;
  const C = n ? sc / n : NaN;
  return { n, S, C, ratio: S > 0 ? C / S : NaN };
}

// ---------------------------------------------------------------- correlations

export type MonthValue = { month: Month; value: number };

/**
 * Pearson's correlation of two monthly series over their common months (both
 * values finite), matched by month label, since the books' panels have
 * different calendars; r is NaN with fewer than 2 common months or no spread.
 */
export function pearsonByMonth(a: readonly MonthValue[], b: readonly MonthValue[]): { n: number; r: number; first: Month | null; last: Month | null } {
  const other = new Map<Month, number>();
  for (const r of b) {
    if (other.has(r.month)) throw new Error(`diagnostics: month ${r.month} appears twice`);
    other.set(r.month, r.value);
  }
  const seen = new Set<Month>();
  const xs: number[] = [];
  const ys: number[] = [];
  const months: Month[] = [];
  for (const r of a) {
    if (seen.has(r.month)) throw new Error(`diagnostics: month ${r.month} appears twice`);
    seen.add(r.month);
    const y = other.get(r.month);
    if (y === undefined || !Number.isFinite(r.value) || !Number.isFinite(y)) continue;
    xs.push(r.value);
    ys.push(y);
    months.push(r.month);
  }
  const n = xs.length;
  const sorted = [...months].sort();
  const span = { first: sorted[0] ?? null, last: sorted[n - 1] ?? null };
  if (n < 2) return { n, r: NaN, ...span };
  let mx = 0;
  let my = 0;
  for (let k = 0; k < n; k++) {
    mx += xs[k];
    my += ys[k];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let k = 0; k < n; k++) {
    sxy += (xs[k] - mx) * (ys[k] - my);
    sxx += (xs[k] - mx) * (xs[k] - mx);
    syy += (ys[k] - my) * (ys[k] - my);
  }
  return { n, r: sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN, ...span };
}

// ---------------------------------------------------------------- field-by-field comparison

/**
 * The paths at which two values differ: numbers compared with `same` (NaN
 * equals NaN under explore.ts sameNumber), other primitives with ===, arrays,
 * typed arrays and plain objects field by field over the union of their keys.
 * Used to prove a rebuilt book or forecast is the one evaluateTrial scored.
 */
export function fieldMismatches(a: unknown, b: unknown, same: Same, at = ""): string[] {
  if (typeof a === "number" && typeof b === "number") return same(a, b) ? [] : [at || "(value)"];
  const listLike = (v: unknown): v is ArrayLike<unknown> => Array.isArray(v) || ArrayBuffer.isView(v);
  if (listLike(a) && listLike(b)) {
    if (a.length !== b.length) return [`${at}.length`];
    const out: string[] = [];
    for (let k = 0; k < a.length; k++) out.push(...fieldMismatches(a[k], b[k], same, `${at}[${k}]`));
    return out;
  }
  const plain = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !listLike(v);
  if (plain(a) && plain(b)) {
    const out: string[] = [];
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) out.push(...fieldMismatches(a[k], b[k], same, at ? `${at}.${k}` : k));
    return out;
  }
  return a === b ? [] : [at || "(value)"];
}
