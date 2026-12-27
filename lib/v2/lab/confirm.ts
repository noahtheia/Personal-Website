// The confirmatory run's arithmetic (Stage 3; research/v2/PROTOCOL.md sections
// 6, 13 and 16), as pure functions: Holm over the short list, the same-sign
// rule, and the reported lines of amendment A33 (d). No I/O, no randomness.
//
// Scored pairs are the pairs evaluateForecast (metrics.ts) scores: member i at
// forecast month t with p and y finite. c is the climatology clipped as the
// forecast is, d = p − c.

import { normCdf, normInv } from "../../regime/linalg.ts";
import type { Month } from "../types.ts";
import { driftTurnover, largestAbs, sharpeOver, statsBounds, topContributor, type Contribution } from "./diagnostics.ts";
import type { Forecast } from "./forecast.ts";
import type { BookResult, Range } from "./portfolio.ts";

type Series = ArrayLike<number>;

// ---------------------------------------------------------------- Holm

/** Section 6 and A33 (h): Holm at 0.05 over the entries of config-v2.json. */
export const HOLM_ALPHA = 0.05;

export type HolmInput = {
  entry: number;
  /** The one-sided placebo p on the entry's deciding set; null when it has none (A33 (h)). */
  p: number | null;
  /** 2 for an entry that enters with p′ = min(1, 2p) (A23, A28), 1 for one that enters with its raw p. */
  multiplier: 1 | 2;
};

export type HolmRow = HolmInput & {
  /** The p Holm orders: min(1, multiplier·p), or 1 without a finite p. */
  pPrime: number;
  /** Place in Holm's order, from 1 (ties in the order given). */
  rank: number;
  /** 0.05/(m − rank + 1). */
  bar: number;
  /** Holm's adjusted p: the running maximum of min(1, (m − rank + 1)·p′). */
  adjusted: number;
  rejected: boolean;
};

/** Holm's step-down: from the smallest p′, reject while p′ ≤ 0.05/(m − rank + 1); the first that fails stops it. Rows come back in the order given. */
export function holmRows(entries: readonly HolmInput[], alpha = HOLM_ALPHA): HolmRow[] {
  const m = entries.length;
  if (new Set(entries.map((e) => e.entry)).size !== m) throw new Error("holm: an entry appears twice");
  for (const e of entries) {
    if (e.multiplier !== 1 && e.multiplier !== 2) throw new Error(`holm: entry ${e.entry} has multiplier ${e.multiplier as number}`);
    if (e.p !== null && Number.isFinite(e.p) && !(e.p > 0 && e.p <= 1)) throw new Error(`holm: entry ${e.entry} has p ${e.p}`);
  }
  const prime = entries.map((e) => (e.p !== null && Number.isFinite(e.p) ? Math.min(1, e.multiplier * e.p) : 1));
  const order = entries.map((_, i) => i).sort((a, b) => prime[a] - prime[b] || a - b);
  const rows = new Array<HolmRow>(m);
  let open = true;
  let run = 0;
  order.forEach((i, k) => {
    const left = m - k;
    const bar = alpha / left;
    // A p′ equal to its bar passes; the tolerance is for the rounding of 0.05/3 only.
    open &&= prime[i] <= bar * (1 + 1e-12);
    run = Math.max(run, Math.min(1, left * prime[i]));
    rows[i] = { ...entries[i], pPrime: prime[i], rank: k + 1, bar, adjusted: run, rejected: open };
  });
  return rows;
}

/** A33 (c) and (h): whether the held-out slope has the exploration slope's sign; a slope that is 0 or not finite has neither. */
export function sameSign(exploration: number | null, heldOut: number | null): boolean {
  if (exploration === null || heldOut === null || !Number.isFinite(exploration) || !Number.isFinite(heldOut)) return false;
  return exploration * heldOut !== 0 && Math.sign(exploration) === Math.sign(heldOut);
}

// ---------------------------------------------------------------- the forecasts (A33 (d) 1 to 3)

export type ScoredPair = { t: number; id: string; p: number; y: number; c: number };

/** Every scored pair at months from..T − 1, by month, then by member id in code-point order (A33 (d)2's tie order). */
export function scoredPairs(fc: Pick<Forecast, "p" | "y" | "clim" | "clip">, ids: readonly string[], from: number): ScoredPair[] {
  if (ids.length !== fc.p.length) throw new Error(`confirm: ${ids.length} ids for ${fc.p.length} members`);
  if (new Set(ids).size !== ids.length) throw new Error("confirm: a member id appears twice");
  const order = ids.map((_, i) => i).sort((a, b) => codePointOrder(ids[a], ids[b]));
  const [lo, hi] = fc.clip;
  const out: ScoredPair[] = [];
  for (let t = Math.max(0, from); t < fc.clim.length; t++) {
    const c = Math.min(hi, Math.max(lo, fc.clim[t]));
    for (const i of order) {
      const p = fc.p[i][t];
      const y = fc.y[i][t];
      if (Number.isFinite(p) && Number.isFinite(y)) out.push({ t, id: ids[i], p, y, c });
    }
  }
  return out;
}

/** Strings in code-point order (JavaScript's own order is by UTF-16 unit). */
export function codePointOrder(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  for (let k = 0; k < Math.min(x.length, y.length); k++) {
    const d = x[k].codePointAt(0)! - y[k].codePointAt(0)!;
    if (d) return d;
  }
  return x.length - y.length;
}

export type Slope = { n: number; S: number; C: number; CoverS: number };

/** S = mean(d²), C = mean(d·(y − c)) and C/S over the pairs; NaN without pairs, and C/S NaN unless S > 0. */
export function slopeOf(pairs: readonly ScoredPair[]): Slope {
  let ss = 0;
  let sc = 0;
  for (const q of pairs) {
    const d = q.p - q.c;
    ss += d * d;
    sc += d * (q.y - q.c);
  }
  const n = pairs.length;
  const S = n ? ss / n : NaN;
  const C = n ? sc / n : NaN;
  return { n, S, C, CoverS: S > 0 ? C / S : NaN };
}

export type CalibrationLine = Slope & {
  /** Months with a scored pair. */
  months: number;
  /** ΔB = Brier(climatology) − Brier over the pairs, and V, the population variance of p. */
  deltaBrier: number;
  varianceP: number;
  /** k_wf = (ΔB + V)/(2V); NaN unless V > 0. */
  kWf: number;
  /** [theory] C/S's standard error, 0.5/√(N·S), if the N forecasts were independent; 0.5/√(M·S) if each of the M months counted once. */
  seIndependent: number;
  seMonths: number;
};

/** A33 (d)1. */
export function calibrationLine(pairs: readonly ScoredPair[]): CalibrationLine {
  const s = slopeOf(pairs);
  const n = s.n;
  const months = new Set(pairs.map((q) => q.t)).size;
  let sum = 0;
  let dB = 0;
  for (const q of pairs) {
    sum += q.p;
    dB += (q.c - q.y) ** 2 - (q.p - q.y) ** 2;
  }
  const mean = n ? sum / n : NaN;
  let v = 0;
  for (const q of pairs) v += (q.p - mean) ** 2;
  const varianceP = n ? v / n : NaN;
  const deltaBrier = n ? dB / n : NaN;
  const se = (count: number) => (s.S > 0 && count > 0 ? 0.5 / Math.sqrt(count * s.S) : NaN);
  return { ...s, months, deltaBrier, varianceP, kWf: varianceP > 0 ? (deltaBrier + varianceP) / (2 * varianceP) : NaN, seIndependent: se(n), seMonths: se(months) };
}

export type EqualCountBin = { n: number; meanP: number; meanY: number };

/** A33 (d)2: the pairs sorted by p (ties by month, then id); bin j of 10 holds ranks ⌊(j − 1)N/10⌋ + 1 to ⌊jN/10⌋. */
export function equalCountBins(pairs: readonly ScoredPair[], bins = 10): EqualCountBin[] {
  const s = sorted(pairs, (q) => q.p);
  return Array.from({ length: bins }, (_, j) => {
    const part = s.slice(Math.floor((j * s.length) / bins), Math.floor(((j + 1) * s.length) / bins));
    const mean = (f: (q: ScoredPair) => number) => (part.length ? part.reduce((x, q) => x + f(q), 0) / part.length : NaN);
    return { n: part.length, meanP: mean((q) => q.p), meanY: mean((q) => q.y) };
  });
}

/** Ascending by the key, ties by month and then member id. */
function sorted(pairs: readonly ScoredPair[], key: (q: ScoredPair) => number): ScoredPair[] {
  return pairs.map((q) => ({ q, k: key(q) })).sort((a, b) => a.k - b.k || a.q.t - b.q.t || codePointOrder(a.q.id, b.q.id)).map((x) => x.q);
}

/** A33 (d)3: C/S over the ⌈0.9N⌉ pairs with the smallest |p − c| (same tie order), and over the rest. */
export function centreAndTail(pairs: readonly ScoredPair[]): { centre: Slope; tail: Slope } {
  const s = sorted(pairs, (q) => Math.abs(q.p - q.c));
  const k = Math.ceil((9 * s.length) / 10);
  return { centre: slopeOf(s.slice(0, k)), tail: slopeOf(s.slice(k)) };
}

// ---------------------------------------------------------------- the book (A33 (d) 6 and 7)

export type BookLines = {
  netSharpeTwiceCost: number;
  /** NaN with driftNote when 1 + g(t) ≤ 0 in some month (A34 (c)). */
  netSharpeWithDrift: number;
  driftNote: string | null;
  largestMonth: { month: Month; gross: number; member: string | null; weight: number | null; contribution: number | null; memberReturn: number | null; netSharpeWithoutMonth: number } | null;
};

/** The cost and concentration lines over the book's statistics range; the book must have been built with keepWeights. */
export function bookLines(o: { book: Pick<BookResult, "gross" | "net" | "turnover" | "weights" | "costBp">; excess: readonly Series[]; ids: readonly string[]; months: readonly Month[]; range: Range }): BookLines {
  const { book, excess, months } = o;
  if (!book.weights) throw new Error("confirm: the book was built without keepWeights");
  const [a, b] = statsBounds(months.length, o.range);
  const cost = book.costBp / 1e4;
  const netWith = (tau: Series, times: number) => Float64Array.from(book.gross, (g, s) => (s >= 1 && Number.isFinite(g) ? g - times * cost * tau[s - 1] : NaN));
  const drift = driftTurnover(book.weights, excess, book.gross, book.turnover);
  const lost = drift.undefinedAt;
  const s = largestAbs(book.gross, a, b);
  const top: Contribution | null = s < 1 ? null : topContributor(book.weights, excess, s);
  return {
    netSharpeTwiceCost: sharpeOver(netWith(book.turnover, 2), a, b).sharpe,
    netSharpeWithDrift: lost < 0 ? sharpeOver(netWith(drift.tau, 1), a, b).sharpe : NaN,
    driftNote: lost < 0 ? null : `not defined: the book lost its whole value in ${months[lost]} (1 + g(t) <= 0)`,
    largestMonth:
      s < 0
        ? null
        : { month: months[s], gross: book.gross[s], member: top ? o.ids[top.member] : null, weight: top ? top.weight : null, contribution: top ? top.contribution : null, memberReturn: top ? top.x : null, netSharpeWithoutMonth: sharpeOver(book.net, a, b, s).sharpe },
  };
}

// ---------------------------------------------------------------- echoes (A33 (b))

export type NullPass = { rho: number; level: number; raw: number; doubled: number };

/**
 * [theory] A33 (b)'s pass rates for a null entry selected on exploration data.
 * (Z₁, Z₂) are standard normals with correlation ρ: exploration's statistic
 * and the set's. Among the null entries whose one-sided exploration p is at
 * most `selectionP`, the share whose set p is at most each level, raw and at
 * p′ = 2p:
 *   P(Z₂ ≥ c | Z₁ ≥ a) = ∫_a^∞ φ(x)·Φ((ρx − c)/√(1 − ρ²)) dx / (1 − Φ(a)),
 * with a and c the normal scores of 1 − selectionP and 1 − level (Simpson's
 * rule on [a, a + 10]).
 */
export function nullPassRates(selectionP: number, rhos: readonly number[], levels: readonly number[]): NullPass[] {
  if (!(selectionP > 0 && selectionP < 1)) throw new Error(`confirm: bad selection p ${selectionP}`);
  const a = normInv(1 - selectionP);
  const share = (rho: number, level: number) => {
    if (!(rho > -1 && rho < 1)) throw new Error(`confirm: bad correlation ${rho}`);
    const c = normInv(1 - level);
    const f = (x: number) => (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)) * normCdf((rho * x - c) / Math.sqrt(1 - rho * rho));
    const n = 4000;
    const w = 10 / n;
    let s = f(a) + f(a + 10);
    for (let k = 1; k < n; k++) s += (k % 2 ? 4 : 2) * f(a + k * w);
    return (s * w) / 3 / selectionP;
  };
  return rhos.flatMap((rho) => levels.map((level) => ({ rho, level, raw: share(rho, level), doubled: share(rho, level / 2) })));
}
