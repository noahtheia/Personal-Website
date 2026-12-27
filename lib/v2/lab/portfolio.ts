// The tilt portfolio of the Signals v2 lab (research/v2/PROTOCOL.md section 1,
// "Edge, primary", with amendments A1 and A5): the book a candidate's
// probabilities imply, its gross and net returns, and the statistics the
// ledger records (Sharpe ratio, Newey–West t, turnover, maximum drawdown,
// deflated Sharpe ratio). Pure: no I/O, no randomness, fixed iteration order.
//
// Calendar (lib/v2/types.ts): every array is on the panel calendar, index k =
// months[k]; excess[i][s] is member i's excess return earned over month s.
// Positions are formed at the end of month t from data dated ≤ t and earn
// month t + 1 + g, where g = opts.gap is 0, or 1 on a panel built from
// period-average prices (amendment A1: the formation's h-month sleeve earns
// t + 2 .. t + h + 1, never month t + 1, whose average change is partly known
// at t). The gap delays the trade: formation t is put on at the end of t + g.
//
// Each month t, with f = t − g the formation that enters the book:
//   1. tilt      d_i(f) = p_i(f) − c(f) for the members with a forecast and an
//                asset volatility at f, c the forecast's climatology clim(f)
//                (the expanding, panel-pooled base rate known at f: the
//                climatology forecast of every pair, for relative and, by
//                amendment A5, directional families alike; A5 replaces the
//                protocol's 0.5, which held a near-constant long position).
//                Relative events: minus the cross-sectional mean of d over
//                those members (so the centre cancels).
//   2. asset     w_i(f) = d_i(f) / σ_i(f), σ_i(f) the sample sd (n − 1) of
//                excess_i over months f − 35 .. f, at least 24 finite (known
//                at the end of f). The demeaning comes before the volatility
//                scaling, as the protocol orders them, so a relative book is
//                neutral in tilt, not exactly in dollars.
//   3. overlap   W_i(t) = (1/h) Σ_{j=0}^{h−1} w_i(f − j): Jegadeesh and Titman
//                (1993) overlapping portfolios, one sleeve per formation, each
//                held h months at its formation weights (rebalanced monthly
//                to them; no drift). A month with no formation leaves its
//                sleeve in cash. W is defined from the first formation + h − 1
//                on (all h sleeves formed).
//   4. unscaled  u(t + 1) = Σ_i W_i(t)·x_i(t + 1); a missing return of a held
//                member counts 0 (and is counted in missingReturns).
//   5. scale     k(t) = (10%/√12) / sd(u(t − 59 .. t)), at least 36 finite:
//                the sample sd (n − 1) of the book's own unscaled returns
//                earned by the end of t; with opts.scaleLag L (amendment A27:
//                a panel's publication gap), u(t − L − 59 .. t − L).
//   6. held      Ŵ_i(t) = k(t)·W_i(t) (0 while k is undefined: cash);
//                gross g(t + 1) = k(t)·u(t + 1).
//   7. turnover  τ(t) = Σ_i |Ŵ_i(t) − Ŵ_i(t − 1)|, the traded notional of the
//                trade at the end of t (each unit bought or sold counts once;
//                no drift adjustment); the first live month buys the whole
//                book from cash.
//   8. net       n(t + 1) = g(t + 1) − (costBp/10⁴)·τ(t): costBp per unit of
//                one-way turnover (PROTOCOL_COST_BP: 10 bp equities and bonds,
//                5 bp G10 FX, 20 bp commodities; the caller passes the panel's).
//
// The windows, minimum counts and 10% target are the protocol's and are fixed
// here (BOOK), not options, so a trial cannot tune them.

import { normCdf, normInv } from "../../regime/linalg.ts";
import type { EventKind, Month, PanelId } from "../types.ts";

export const BOOK = Object.freeze({
  /** Annualised volatility the book is scaled to. */
  targetVol: 0.1,
  /** Asset volatility: trailing months (t − 35 .. t) and the minimum finite count. */
  assetVolWindow: 36,
  assetVolMin: 24,
  /** Book volatility: trailing months of the unscaled book (t − 59 .. t) and the minimum finite count. */
  bookVolWindow: 60,
  bookVolMin: 36,
  periodsPerYear: 12,
  /** Newey–West lag = h − 1 + nwExtraLag. */
  nwExtraLag: 3,
});

/** Protocol section 1: cost in bp per unit of one-way turnover, by panel (equities and bonds 10, G10 FX 5, commodities 20; amendment A17: P8 20, P9 10, P10 20, P11 10; A27: P12 20, P13 20). */
export const PROTOCOL_COST_BP: Readonly<Record<PanelId, number>> = Object.freeze({
  P1: 10, // developed country equities
  P2: 10, // US industries
  P3: 5, // G10 currencies
  P4: 10, // 10-year government bonds
  P5: 10, // US Treasury curve
  P6: 20, // commodity groups
  P7: 10, // US equity factors
  P8: 20, // single commodities (amendment A17)
  P9: 10, // US anomaly long-short portfolios (A17)
  P10: 20, // emerging and pre-euro currencies (A17)
  P11: 10, // country value factors (A17)
  P12: 20, // international equity factors by country (A27)
  P13: 20, // government bonds by country, with carry (A27)
});

/** Euler–Mascheroni constant γ (deflated Sharpe ratio). */
export const EULER_GAMMA = 0.5772156649015329;

type Series = ArrayLike<number>;

/** Calendar indices [from, to] (inclusive) of the return months a statistic covers. */
export type Range = readonly [from: number, to: number];

// ---------------------------------------------------------------- inputs and outputs

export type TiltInput = {
  /** p[i][t]: member i's probability formed at the end of t, in [0, 1] (NaN where none). */
  p: readonly Series[];
  /** The centre c(t): the forecast's climatology clim(t) for relative and directional families alike (amendment A5); a number or one value per month (NaN → no formation that month). */
  centre: number | Series;
  /**
   * Returns credited to positions held over each month: outcomes[i][s] for
   * positions formed at s − 1. Defaults to the prep's excess returns. A
   * placebo draw passes permuted outcomes (drawOutcomes, or the draw's
   * permuted excess series); the asset volatilities stay those of the prep's
   * excess returns, which are known at t.
   */
  outcomes?: readonly Series[];
};

export type BookOptions = {
  event: EventKind;
  /** Holding period in months (h ≥ 1): the h most recent formations are held, 1/h each. */
  h: number;
  /** Months between formation and the first month a formation earns (default 0; 1 on period-average panels, amendment A1). */
  gap?: number;
  /**
   * Amendment A27: months by which the book's volatility scale lags the
   * trade (the panel's publication gap; default 0). At the trade at the end
   * of t the scale uses the book's unscaled returns through t − scaleLag
   * only, all published by then. 0 leaves every earlier book unchanged.
   */
  scaleLag?: number;
  /** Cost in basis points per unit of one-way turnover (PROTOCOL_COST_BP[panel]). */
  costBp: number;
  /**
   * Return months the statistics cover (calendar indices, inclusive); default
   * every month with a book return. The book always runs over the whole
   * calendar, so its volatility history is the same whatever the range.
   */
  range?: Range;
};

export type Deflation = {
  /** Number of trials in the family (including this one). */
  trials: number;
  /** Variance across the family's trials of their annualised gross Sharpe ratios (trialSharpeVariance). */
  sharpeVariance: number;
  /** The same for the net Sharpe ratios; netDsr is NaN without it. */
  netSharpeVariance?: number;
};

export type BookReportOptions = BookOptions & {
  /** The panel calendar, to label the first and last book months. */
  months?: readonly Month[];
  deflate?: Deflation;
  /** Keep the held weights Ŵ_i(t) (memory M × T). */
  keepWeights?: boolean;
};

export type BookStats = {
  /** Number of months with a book return (within the range). */
  n: number;
  /** Calendar indices (and labels when months were given) of the first and last book returns; -1 / null when none. */
  first: number;
  last: number;
  firstMonth: Month | null;
  lastMonth: Month | null;
  /** Gross monthly book return: mean, sd (n − 1). */
  mean: number;
  sd: number;
  /** Realised annualised volatility, sd·√12 (near the 10% target by construction). */
  annVol: number;
  /** Annualised Sharpe ratio, mean/sd·√12. */
  sharpe: number;
  /** Newey–West t of the mean return, Bartlett weights, lag nwLag = h − 1 + 3. */
  nwT: number;
  nwLag: number;
  /** Skewness and (non-excess) kurtosis from population moments: m3/m2^1.5 and m4/m2². */
  skew: number;
  kurtosis: number;
  /** Largest peak-to-trough fall of the compounded gross book, as a fraction (0.2 = 20%). */
  maxDrawdown: number;
  /** Mean one-way turnover per month, over the formations whose returns are in the sample. */
  meanTurnover: number;
  netMean: number;
  netSharpe: number;
  netNwT: number;
  netMaxDrawdown: number;
  /** Probabilistic Sharpe ratio of the gross book against 0 (the deflated Sharpe ratio of a single trial). */
  psr: number;
  /** Deflated Sharpe ratios of the gross and net books; NaN without `deflate`. */
  dsr: number;
  netDsr: number;
  /** Held positions whose return was missing in the month they earned (counted as 0), over the whole book. */
  missingReturns: number;
};

export type BookResult = {
  event: EventKind;
  h: number;
  costBp: number;
  /** u[s]: unscaled book return earned over month s (NaN before the book has all h sleeves). */
  unscaled: Float64Array;
  /** k[t]: book scale known at the end of t (NaN before 36 unscaled returns). */
  scale: Float64Array;
  /** τ[t]: one-way turnover of the trade at the end of t (NaN while not live). */
  turnover: Float64Array;
  /** g[s], n[s]: gross and net book returns earned over month s (NaN while not live). */
  gross: Float64Array;
  net: Float64Array;
  /** Ŵ[i][t]: held weights after the trade at the end of t (0 while not live); only with keepWeights. */
  weights: Float64Array[] | null;
  stats: BookStats;
};

/**
 * Everything about a panel that does not depend on the forecasts: the asset
 * volatilities (from the real excess returns) and buffers reused by the fast
 * path. Build once per panel; share across trials and placebo draws (not
 * across concurrent callers).
 */
export type BookPrep = {
  readonly T: number;
  readonly M: number;
  readonly excess: readonly Series[];
  /** invVol[i][t] = 1/σ_i(t), NaN where σ is undefined or 0. */
  readonly invVol: readonly Float64Array[];
  readonly scratch: Map<number, Scratch>;
  drawBuf: Float64Array[] | null;
};

type CoreOut = { unscaled: Float64Array; scale: Float64Array; turnover: Float64Array; gross: Float64Array; net: Float64Array };

type Scratch = {
  /** h × M formation weights; sleeve slot = t mod h. */
  ring: Float64Array;
  W: Float64Array;
  prev: Float64Array;
  tilt: Float64Array;
  out: CoreOut;
};

// ---------------------------------------------------------------- volatility

/**
 * Sample sd (n − 1) of the finite values of xs at indices from..to (inclusive,
 * clipped to the array); NaN with fewer than max(min, 2) finite values;
 * exactly 0 when they are all equal (a stale series, or a book in cash), so
 * that rounding in the mean cannot turn no volatility into a huge 1/σ.
 */
export function trailingSd(xs: Series, from: number, to: number, min: number): number {
  const a = Math.max(0, from);
  const b = Math.min(to, xs.length - 1);
  let n = 0;
  let s = 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = a; k <= b; k++) {
    const v = xs[k];
    if (Number.isFinite(v)) {
      n++;
      s += v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (n < Math.max(min, 2)) return NaN;
  if (lo === hi) return 0;
  const m = s / n;
  let ss = 0;
  for (let k = a; k <= b; k++) {
    const v = xs[k];
    if (Number.isFinite(v)) ss += (v - m) * (v - m);
  }
  return Math.sqrt(ss / (n - 1));
}

/** 1/σ(t) for one member: σ(t) the sd of excess over months t − 35 .. t with at least 24 finite (known at the end of t); NaN otherwise. */
export function assetInverseVol(excess: Series): Float64Array {
  const T = excess.length;
  const out = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const sd = trailingSd(excess, t - BOOK.assetVolWindow + 1, t, BOOK.assetVolMin);
    out[t] = sd > 0 ? 1 / sd : NaN;
  }
  return out;
}

/** Prepare a panel's excess returns (one array per member, all on the panel calendar, e.g. panel.members.map((m) => m.excess)). */
export function prepareBook(excess: readonly Series[]): BookPrep {
  const M = excess.length;
  if (!M) throw new Error("prepareBook: no members");
  const T = excess[0].length;
  for (const x of excess) if (x.length !== T) throw new Error("prepareBook: members have different lengths");
  return { T, M, excess, invVol: excess.map(assetInverseVol), scratch: new Map(), drawBuf: null };
}

// ---------------------------------------------------------------- the book

function newOut(T: number): CoreOut {
  return { unscaled: new Float64Array(T), scale: new Float64Array(T), turnover: new Float64Array(T), gross: new Float64Array(T), net: new Float64Array(T) };
}

function scratchFor(prep: BookPrep, h: number): Scratch {
  let s = prep.scratch.get(h);
  if (!s) {
    s = { ring: new Float64Array(h * prep.M), W: new Float64Array(prep.M), prev: new Float64Array(prep.M), tilt: new Float64Array(prep.M), out: newOut(prep.T) };
    prep.scratch.set(h, s);
  }
  return s;
}

function validate(prep: BookPrep, input: TiltInput, opts: BookOptions): void {
  const { T, M } = prep;
  if (!Number.isInteger(opts.h) || opts.h < 1) throw new Error(`tilt book: bad holding period h = ${opts.h}`);
  if (opts.gap !== undefined && !(Number.isInteger(opts.gap) && opts.gap >= 0)) throw new Error(`tilt book: bad gap ${opts.gap}`);
  if (opts.scaleLag !== undefined && !(Number.isInteger(opts.scaleLag) && opts.scaleLag >= 0)) throw new Error(`tilt book: bad scale lag ${opts.scaleLag}`);
  if (!(Number.isFinite(opts.costBp) && opts.costBp >= 0)) throw new Error(`tilt book: bad cost ${opts.costBp} bp`);
  if (opts.event !== "relative" && opts.event !== "directional") throw new Error(`tilt book: bad event ${String(opts.event)}`);
  if (input.p.length !== M) throw new Error(`tilt book: ${input.p.length} forecast rows for ${M} members`);
  for (const r of input.p) if (r.length !== T) throw new Error("tilt book: a forecast row is not on the panel calendar");
  if (typeof input.centre !== "number" && input.centre.length !== T) throw new Error("tilt book: the centre is not on the panel calendar");
  if (input.outcomes) {
    if (input.outcomes.length !== M) throw new Error(`tilt book: ${input.outcomes.length} outcome rows for ${M} members`);
    for (const r of input.outcomes) if (r.length !== T) throw new Error("tilt book: an outcome row is not on the panel calendar");
  }
  const r = opts.range;
  if (r && !(Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] <= r[1])) throw new Error(`tilt book: bad range [${r[0]}, ${r[1]}]`);
}

/** Steps 1–8 of the header; fills `out` (and `weights` when given). Returns the count of missing returns of held members. */
function runBook(prep: BookPrep, input: TiltInput, opts: BookOptions, s: Scratch, out: CoreOut, weights: Float64Array[] | null): number {
  const { T, M, invVol } = prep;
  const h = opts.h;
  const gap = opts.gap ?? 0;
  const scaleLag = opts.scaleLag ?? 0;
  const relative = opts.event === "relative";
  const cost = opts.costBp / 1e4;
  const target = BOOK.targetVol / Math.sqrt(BOOK.periodsPerYear);
  const p = input.p;
  const x = input.outcomes ?? prep.excess;
  const centre = input.centre;
  const { ring, W, prev, tilt } = s;
  out.unscaled.fill(NaN);
  out.scale.fill(NaN);
  out.turnover.fill(NaN);
  out.gross.fill(NaN);
  out.net.fill(NaN);
  ring.fill(0);
  prev.fill(0);
  let first = -1;
  let missing = 0;
  for (let t = 0; t < T; t++) {
    // 1–2. Formation f = t − gap into sleeve slot t mod h (none while f < 0).
    const f = t - gap;
    const c = f < 0 ? NaN : typeof centre === "number" ? centre : centre[f];
    let cnt = 0;
    let sum = 0;
    for (let i = 0; i < M; i++) {
      const pi = f < 0 ? NaN : p[i][f];
      if (pi < 0 || pi > 1) throw new Error(`tilt book: probability ${pi} outside [0, 1] (member ${i}, month ${f})`);
      const d = pi - c;
      if (Number.isFinite(d) && Number.isFinite(invVol[i][f])) {
        tilt[i] = d;
        cnt++;
        sum += d;
      } else tilt[i] = NaN;
    }
    const mu = relative && cnt > 0 ? sum / cnt : 0;
    const base = (t % h) * M;
    for (let i = 0; i < M; i++) {
      const d = tilt[i];
      ring[base + i] = Number.isNaN(d) ? 0 : (d - mu) * invVol[i][f];
    }
    if (cnt > 0 && first < 0) first = t;

    // 5. Book scale from the unscaled returns earned by the end of t − scaleLag (A27; 0: by the end of t).
    const sd = trailingSd(out.unscaled, t - scaleLag - BOOK.bookVolWindow + 1, t - scaleLag, BOOK.bookVolMin);
    const k = sd > 0 ? target / sd : NaN;
    out.scale[t] = k;

    // 3. Overlapping sleeves.
    const ready = first >= 0 && t >= first + h - 1;
    const live = ready && Number.isFinite(k);
    if (ready) {
      for (let i = 0; i < M; i++) {
        let w = 0;
        for (let j = 0; j < h; j++) w += ring[j * M + i];
        W[i] = w / h;
      }
    } else W.fill(0);

    // 6–7. Held weights and turnover.
    let tau = 0;
    for (let i = 0; i < M; i++) {
      const held = live ? k * W[i] : 0;
      tau += Math.abs(held - prev[i]);
      prev[i] = held;
      if (weights) weights[i][t] = held;
    }
    if (live) out.turnover[t] = tau;

    // 4, 6, 8. Returns earned over t + 1.
    if (ready && t + 1 < T) {
      let u = 0;
      for (let i = 0; i < M; i++) {
        const wi = W[i];
        if (wi === 0) continue;
        const r = x[i][t + 1];
        if (Number.isFinite(r)) u += wi * r;
        else if (live) missing++;
      }
      out.unscaled[t + 1] = u;
      if (live) {
        const g = k * u;
        out.gross[t + 1] = g;
        out.net[t + 1] = g - cost * tau;
      }
    }
  }
  return missing;
}

/** [a, b]: the range clipped to the calendar (the whole calendar without one). */
function bounds(T: number, range: Range | undefined): [number, number] {
  return range ? [Math.max(0, range[0]), Math.min(T - 1, range[1])] : [0, T - 1];
}

/** The tilt book with every reported statistic (protocol section 1, "Edge, primary"). */
export function tiltBook(prep: BookPrep, input: TiltInput, opts: BookReportOptions): BookResult {
  validate(prep, input, opts);
  const { T, M } = prep;
  const out = newOut(T);
  const weights = opts.keepWeights ? Array.from({ length: M }, () => new Float64Array(T)) : null;
  const missing = runBook(prep, input, opts, scratchFor(prep, opts.h), out, weights);

  const nwLag = opts.h - 1 + BOOK.nwExtraLag;
  const g = returnStats(out.gross, nwLag, opts.range);
  const nt = returnStats(out.net, nwLag, opts.range);
  const [a, b] = bounds(T, opts.range);
  let first = -1;
  let last = -1;
  let tauSum = 0;
  let tauN = 0;
  for (let s = a; s <= b; s++) {
    if (!Number.isFinite(out.gross[s])) continue;
    if (first < 0) first = s;
    last = s;
    tauSum += out.turnover[s - 1];
    tauN++;
  }
  const ppy = BOOK.periodsPerYear;
  const srM = g.sharpe / Math.sqrt(ppy);
  const d = opts.deflate;
  const dsr = d ? deflatedSharpe({ sharpe: srM, n: g.n, skew: g.skew, kurtosis: g.kurtosis, trials: d.trials, sharpeVariance: d.sharpeVariance / ppy }) : NaN;
  const netDsr =
    d && d.netSharpeVariance !== undefined
      ? deflatedSharpe({ sharpe: nt.sharpe / Math.sqrt(ppy), n: nt.n, skew: nt.skew, kurtosis: nt.kurtosis, trials: d.trials, sharpeVariance: d.netSharpeVariance / ppy })
      : NaN;
  const months = opts.months;
  return {
    event: opts.event,
    h: opts.h,
    costBp: opts.costBp,
    ...out,
    weights,
    stats: {
      n: g.n,
      first,
      last,
      firstMonth: months && first >= 0 ? (months[first] ?? null) : null,
      lastMonth: months && last >= 0 ? (months[last] ?? null) : null,
      mean: g.mean,
      sd: g.sd,
      annVol: g.annVol,
      sharpe: g.sharpe,
      nwT: g.nwT,
      nwLag,
      skew: g.skew,
      kurtosis: g.kurtosis,
      maxDrawdown: g.maxDrawdown,
      meanTurnover: tauN ? tauSum / tauN : NaN,
      netMean: nt.mean,
      netSharpe: nt.sharpe,
      netNwT: nt.nwT,
      netMaxDrawdown: nt.maxDrawdown,
      psr: probabilisticSharpe(srM, 0, g.n, g.skew, g.kurtosis),
      dsr,
      netDsr,
      missingReturns: missing,
    },
  };
}

// ---------------------------------------------------------------- fast path (placebo draws)

/**
 * Gross and net annualised Sharpe ratios of the tilt book only, for placebo
 * draws: the same arithmetic as tiltBook (bit-identical Sharpe ratios), with
 * the prep's buffers reused and nothing else computed. The caller refits the
 * forecasts per draw and passes them with the draw's outcomes.
 */
export function tiltBookSharpe(prep: BookPrep, input: TiltInput, opts: BookOptions): { n: number; sharpe: number; netSharpe: number } {
  validate(prep, input, opts);
  const s = scratchFor(prep, opts.h);
  runBook(prep, input, opts, s, s.out, null);
  const [a, b] = bounds(prep.T, opts.range);
  const g = meanSd(s.out.gross, a, b);
  const nt = meanSd(s.out.net, a, b);
  return { n: g.n, sharpe: sharpeOf(g), netSharpe: sharpeOf(nt) };
}

/**
 * Outcomes for one placebo draw (a map from lib/regime/placebo.ts drawMap over
 * a formation window [w0, w0 + map.length − 1]): positions formed at t in the
 * window earn month σ(t) + 1 + gap, σ(t) = map[t − w0], instead of month
 * t + 1 + gap, i.e. outcomes[i][t + 1 + gap] = excess[i][σ(t) + 1 + gap];
 * every other month keeps its own return. With h > 1 every sleeve held over
 * that month earns the same permuted month, so the alignment of each
 * formation with its next h months shifts with it (except across the window's
 * wrap point). Pass the book's gap (default 0). Written into a buffer of the
 * prep that is reused by the next call.
 */
export function drawOutcomes(prep: BookPrep, map: Int32Array, w0: number, gap = 0): Float64Array[] {
  const { T, M } = prep;
  if (!Number.isInteger(gap) || gap < 0) throw new Error(`drawOutcomes: bad gap ${gap}`);
  if (!prep.drawBuf) prep.drawBuf = Array.from({ length: M }, () => new Float64Array(T));
  const bufs = prep.drawBuf;
  for (let i = 0; i < M; i++) {
    const x = prep.excess[i];
    const o = bufs[i];
    for (let s = 0; s < T; s++) o[s] = x[s];
    for (let j = 0; j < map.length; j++) {
      const s = w0 + j + 1 + gap;
      if (s < 0 || s >= T) continue;
      const src = map[j] + 1 + gap;
      o[s] = src >= 0 && src < T ? x[src] : NaN;
    }
  }
  return bufs;
}

/**
 * The buy-and-hold book that matches a directional tilt book (amendment A5:
 * every directional result also reports it): long every member that has a
 * forecast at t (p finite), each weighted by its inverse volatility, through
 * the same machinery (sleeves, book volatility scaling, costs, gap and range).
 * A directional book centred on 0.5 approaches this one as its tilt becomes
 * constant, so its net Sharpe is the bar a directional trial's net Sharpe is
 * read against.
 */
export function buyAndHoldInput(p: readonly Series[]): TiltInput {
  return { p: p.map((row) => Float64Array.from(row, (v) => (Number.isFinite(v) ? 1 : NaN))), centre: 0 };
}

// ---------------------------------------------------------------- return statistics

export type ReturnStats = {
  n: number;
  mean: number;
  sd: number;
  annVol: number;
  sharpe: number;
  nwT: number;
  skew: number;
  kurtosis: number;
  maxDrawdown: number;
};

/** Count, mean and sample sd (n − 1) of the finite values of xs at indices a..b, in index order. */
function meanSd(xs: Series, a: number, b: number): { n: number; mean: number; sd: number } {
  let n = 0;
  let s = 0;
  for (let k = a; k <= b; k++) {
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
    const v = xs[k];
    if (Number.isFinite(v)) ss += (v - mean) * (v - mean);
  }
  return { n, mean, sd: Math.sqrt(ss / (n - 1)) };
}

function sharpeOf(m: { mean: number; sd: number }): number {
  return m.sd > 0 ? (m.mean / m.sd) * Math.sqrt(BOOK.periodsPerYear) : NaN;
}

function finiteValues(xs: Series, a = 0, b = xs.length - 1): number[] {
  const out: number[] = [];
  for (let k = Math.max(0, a); k <= Math.min(b, xs.length - 1); k++) if (Number.isFinite(xs[k])) out.push(xs[k]);
  return out;
}

/** Statistics of a monthly return series over the range (whole series by default; NaN entries skipped, order kept). */
export function returnStats(xs: Series, nwLag: number, range?: Range): ReturnStats {
  const [a, b] = bounds(xs.length, range);
  const m = meanSd(xs, a, b);
  const v = finiteValues(xs, a, b);
  const { skew, kurtosis } = moments(v);
  return {
    n: m.n,
    mean: m.mean,
    sd: m.sd,
    annVol: m.sd * Math.sqrt(BOOK.periodsPerYear),
    sharpe: sharpeOf(m),
    nwT: neweyWestT(v, nwLag),
    skew,
    kurtosis,
    maxDrawdown: maxDrawdown(v),
  };
}

/** Skewness m3/m2^1.5 and non-excess kurtosis m4/m2² from population (1/n) central moments of the finite values; NaN with fewer than 3 or no dispersion. */
export function moments(xs: Series): { skew: number; kurtosis: number } {
  const v = finiteValues(xs);
  const n = v.length;
  if (n < 3) return { skew: NaN, kurtosis: NaN };
  let s = 0;
  for (const x of v) s += x;
  const m = s / n;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const x of v) {
    const d = x - m;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
  }
  m2 /= n;
  m3 /= n;
  m4 /= n;
  if (!(m2 > 0)) return { skew: NaN, kurtosis: NaN };
  return { skew: m3 / Math.pow(m2, 1.5), kurtosis: m4 / (m2 * m2) };
}

/**
 * Newey–West (1987) t statistic of the mean of the finite values of xs:
 * mean / √(S/n), S = γ0 + 2 Σ_{l=1}^{L} (1 − l/(L + 1)) γ_l, γ_l = (1/n)
 * Σ_{t=l}^{n−1} (x_t − x̄)(x_{t−l} − x̄) (Bartlett weights). NaN when n ≤ L,
 * n < 2 or S ≤ 0.
 */
export function neweyWestT(xs: Series, lag: number): number {
  if (!Number.isInteger(lag) || lag < 0) throw new Error(`neweyWestT: bad lag ${lag}`);
  const v = finiteValues(xs);
  const n = v.length;
  if (n < 2 || n <= lag) return NaN;
  let s0 = 0;
  for (const x of v) s0 += x;
  const mean = s0 / n;
  const d = v.map((x) => x - mean);
  let S = 0;
  for (let t = 0; t < n; t++) S += d[t] * d[t];
  S /= n;
  for (let l = 1; l <= lag; l++) {
    let g = 0;
    for (let t = l; t < n; t++) g += d[t] * d[t - l];
    S += 2 * (1 - l / (lag + 1)) * (g / n);
  }
  return S > 0 ? mean / Math.sqrt(S / n) : NaN;
}

/** Largest peak-to-trough fall of wealth compounded from 1 at the finite returns of xs, as a fraction; 0 with no fall, NaN with no returns. */
export function maxDrawdown(xs: Series): number {
  let w = 1;
  let peak = 1;
  let dd = 0;
  let n = 0;
  for (let k = 0; k < xs.length; k++) {
    const r = xs[k];
    if (!Number.isFinite(r)) continue;
    n++;
    w *= 1 + r;
    if (w > peak) peak = w;
    const f = 1 - w / peak;
    if (f > dd) dd = f;
  }
  return n ? dd : NaN;
}

// ---------------------------------------------------------------- deflated Sharpe ratio
//
// Bailey, D. H. and M. López de Prado (2014), "The Deflated Sharpe Ratio:
// Correcting for Selection Bias, Backtest Overfitting, and Non-Normality",
// Journal of Portfolio Management 40(5): 94–107. With SR̂ the per-period
// (here monthly, not annualised) Sharpe ratio of the selected trial, T its
// number of returns, γ̂3 their skewness and γ̂4 their (non-excess) kurtosis:
//
//   DSR = PSR(SR̂0) = Φ[ (SR̂ − SR̂0)·√(T − 1) / √(1 − γ̂3·SR̂ + (γ̂4 − 1)/4·SR̂²) ]
//   SR̂0 = √V[{SR̂_n}] · ( (1 − γ)·Φ⁻¹[1 − 1/N] + γ·Φ⁻¹[1 − 1/(N·e)] )
//
// where N is the number of independent trials, V[{SR̂_n}] the variance of the
// trials' per-period Sharpe ratios, γ the Euler–Mascheroni constant and Φ the
// standard normal CDF. The bracket is the approximate expected maximum of N
// standard normals. PSR(SR*) is the probabilistic Sharpe ratio of Bailey and
// López de Prado (2012), "The Sharpe Ratio Efficient Frontier", Journal of
// Risk 15(2): 3–44. The paper's numerical example (N = 100, V = 1/2 per year,
// annualised SR̂ = 2.5 over T = 1250 daily returns, γ̂3 = −3, γ̂4 = 10) gives
// SR̂0 ≈ 0.1132 and DSR ≈ 0.9004; the tests check it by hand.

/**
 * Approximate expected maximum of N independent standard normals,
 * (1 − γ)Φ⁻¹(1 − 1/N) + γΦ⁻¹(1 − 1/(N e)), for N ≥ 2; exactly 0 for N = 1
 * (where the approximation is −∞), so that the DSR of a single trial is its
 * PSR against 0. NaN unless N is an integer ≥ 1.
 */
export function expectedMaxNormal(trials: number): number {
  if (!Number.isInteger(trials) || trials < 1) return NaN;
  if (trials === 1) return 0;
  return (1 - EULER_GAMMA) * normInv(1 - 1 / trials) + EULER_GAMMA * normInv(1 - 1 / (trials * Math.E));
}

/** The DSR's hurdle SR̂0 = √V·E[max of N standard normals], in the units of V's Sharpe ratios. */
export function sharpeHurdle(trials: number, sharpeVariance: number): number {
  if (!(Number.isFinite(sharpeVariance) && sharpeVariance >= 0)) return NaN;
  return Math.sqrt(sharpeVariance) * expectedMaxNormal(trials);
}

/** Probabilistic Sharpe ratio PSR(SR*) of a per-period Sharpe ratio estimated from n returns with the given skewness and (non-excess) kurtosis. NaN when an input is not finite, n < 2 or the variance term is not positive. */
export function probabilisticSharpe(sharpe: number, hurdle: number, n: number, skew: number, kurtosis: number): number {
  if (![sharpe, hurdle, n, skew, kurtosis].every(Number.isFinite) || n < 2) return NaN;
  const v = 1 - skew * sharpe + ((kurtosis - 1) / 4) * sharpe * sharpe;
  if (!(v > 0)) return NaN;
  return normCdf(((sharpe - hurdle) * Math.sqrt(n - 1)) / Math.sqrt(v));
}

/** Deflated Sharpe ratio (formula above). sharpe and sharpeVariance in the same per-period units (monthly: annualised Sharpe/√12 and annualised variance/12). */
export function deflatedSharpe(a: { sharpe: number; n: number; skew: number; kurtosis: number; trials: number; sharpeVariance: number }): number {
  return probabilisticSharpe(a.sharpe, sharpeHurdle(a.trials, a.sharpeVariance), a.n, a.skew, a.kurtosis);
}

/** Sample variance (n − 1) of the finite Sharpe ratios of a family's trials (Deflation.sharpeVariance; annualised in, annualised out); NaN with fewer than 2. */
export function trialSharpeVariance(sharpes: readonly number[]): number {
  const sd = trailingSd(sharpes, 0, sharpes.length - 1, 2);
  return sd * sd;
}
