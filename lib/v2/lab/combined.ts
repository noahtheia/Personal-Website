// The combined book of the Signals v2 short list (family H; amendments A33 (f)
// and A34 (c) of research/v2/PROTOCOL.md), as pure functions: the entries'
// books held together, one sleeve per panel, each at an equal fixed share.
// Reported only. No I/O, no randomness, fixed iteration order.
//
// Indices are tiltBook's (lib/v2/lab/portfolio.ts): on a panel's calendar,
// weights[i][t] is Ŵ_i(t), member i's held weight after the trade at the end of
// t, and gross[s], net[s] are earned over month s by the weights held after the
// trade at the end of s − 1, whose turnover is turnover[s − 1].
//
// A sleeve (sleeveBook):
//   1. base      w_i(t) = the mean over the sleeve's entries of Ŵ_i(t), a member
//                absent from an entry's set, or an entry not yet live, counting
//                0. Trades in one member therefore net across entries.
//   2. cap       (the variant) |w_i(t)| is cut to 3·a(t), sign kept, a(t) the
//                mean of |w_i(t)| over the members with a nonzero weight, taken
//                before any cut and not recomputed.
//   3. scale     a sleeve of one entry is held at w. A sleeve of several is
//                rescaled by section 1's rule on its own returns: u(t + 1) =
//                Σ_i w_i(t)·x_i(t + 1) from the first month t in which an entry
//                holds weights; k(t) = (10%/√12) / sd(u over the last 60 months,
//                at least 36 finite, lagged by scaleLag); held k(t)·w_i(t), cash
//                while k is undefined.
//   4. returns   gross g(t + 1) = Σ_i held_i(t)·x_i(t + 1), a missing x counting
//                0; τ(t) = Σ_i |held_i(t) − held_i(t − 1)|; net g(t + 1) −
//                (costBp/10⁴)·τ(t).
// The book (combineSleeves): each sleeve at a share of 1/n, never reallocated;
// its months run from the first to the last month in which any sleeve has a
// return; a sleeve without one that month is in cash (return 0, turnover 0),
// and closing a sleeve where its panel's data end costs nothing.

import { addMonths, monthDiff, monthRange } from "../../regime/months.ts";
import type { Month, PanelId } from "../types.ts";
import { driftTurnover, largestAbs, pearsonByMonth, sharpeOver, topContributor, type Contribution } from "./diagnostics.ts";
import { CAP_MULTIPLE } from "./ledger.ts";
import { BOOK, deflatedSharpe, returnStats, trailingSd, trialSharpeVariance, type BookResult, type ReturnStats } from "./portfolio.ts";

type Series = ArrayLike<number>;

/** The Newey–West lag of the combined book (A33 (f)): h − 1 + 3 at the longest horizon held, 3 months. */
export const COMBINED_NW_LAG = 5;

/** One entry's book as a sleeve holds it: its set's members in order, their held weights (tiltBook with keepWeights) and the excess returns the book earned, on the panel's calendar. */
export type EntryHoldings = { members: readonly string[]; excess: readonly Series[]; book: Pick<BookResult, "weights" | "turnover"> };

export type SleeveInput = {
  panel: PanelId;
  months: readonly Month[];
  /** The panel's cost (PROTOCOL_COST_BP). */
  costBp: number;
  /** The panel's publication gap, by which a rescaled sleeve's scale lags (A27; 0 on P9). */
  scaleLag?: number;
  entries: readonly EntryHoldings[];
  /** The variant's cap, CAP_MULTIPLE; null for the book. */
  capMultiple: typeof CAP_MULTIPLE | null;
};

export type SleeveBook = {
  panel: PanelId;
  months: readonly Month[];
  costBp: number;
  /** The union of the entries' members, the first entry's first. */
  members: string[];
  excess: Float64Array[];
  /** Held weights after the trade at the end of t (0 while the sleeve is in cash). */
  weights: Float64Array[];
  /** k(t) of a sleeve of several entries; null for a sleeve of one. */
  scale: Float64Array | null;
  /** NaN while the sleeve is in cash, as in BookResult. */
  turnover: Float64Array;
  gross: Float64Array;
  net: Float64Array;
  /** Member-months held for a return month, and how many of them the cap cut (0 without a cap). */
  held: number;
  cut: number;
};

/** The members' excess returns over a sleeve's entries: where two entries' sets both have a month, they must agree (they are the same panel's). */
function mergeExcess(input: SleeveInput): { members: string[]; excess: Float64Array[]; rows: number[][] } {
  const T = input.months.length;
  const members: string[] = [];
  const at = new Map<string, number>();
  const excess: Float64Array[] = [];
  const rows = input.entries.map((e, j) => {
    const weights = e.book.weights;
    if (!weights) throw new Error(`combined: entry ${j + 1} of ${input.panel}'s sleeve has no held weights (keepWeights)`);
    if (weights.length !== e.members.length || e.excess.length !== e.members.length) throw new Error(`combined: entry ${j + 1} of ${input.panel}'s sleeve: ${e.members.length} members, ${weights.length} weight rows, ${e.excess.length} return rows`);
    if (new Set(e.members).size !== e.members.length) throw new Error(`combined: entry ${j + 1} of ${input.panel}'s sleeve names a member twice`);
    if ([...weights, ...e.excess, e.book.turnover].some((r) => r.length !== T)) throw new Error(`combined: entry ${j + 1} of ${input.panel}'s sleeve is not on the panel's calendar`);
    return e.members.map((id, i) => {
      let k = at.get(id);
      if (k === undefined) {
        k = members.length;
        at.set(id, k);
        members.push(id);
        excess.push(Float64Array.from(e.excess[i]));
        return k;
      }
      const row = excess[k];
      for (let s = 0; s < T; s++) {
        const v = e.excess[i][s];
        if (!Number.isFinite(v)) continue;
        if (Number.isFinite(row[s]) && row[s] !== v) throw new Error(`combined: ${input.panel}'s ${id} has two returns for ${input.months[s]}`);
        row[s] = v;
      }
      return k;
    });
  });
  return { members, excess, rows };
}

/** One sleeve (steps 1 to 4 of the header). */
export function sleeveBook(input: SleeveInput): SleeveBook {
  const T = input.months.length;
  const E = input.entries.length;
  if (!E) throw new Error(`combined: ${input.panel}'s sleeve has no entry`);
  const lag = input.scaleLag ?? 0;
  if (!Number.isInteger(lag) || lag < 0) throw new Error(`combined: bad scale lag ${lag}`);
  if (!(Number.isFinite(input.costBp) && input.costBp >= 0)) throw new Error(`combined: bad cost ${input.costBp} bp`);
  const { members, excess, rows } = mergeExcess(input);
  const M = members.length;
  const nan = () => new Float64Array(T).fill(NaN);
  const out: SleeveBook = { panel: input.panel, months: input.months, costBp: input.costBp, members, excess, weights: members.map(() => new Float64Array(T)), scale: E > 1 ? nan() : null, turnover: nan(), gross: nan(), net: nan(), held: 0, cut: 0 };
  const cost = input.costBp / 1e4;
  const target = BOOK.targetVol / Math.sqrt(BOOK.periodsPerYear);
  const unscaled = nan();
  const w = new Float64Array(M);
  const prev = new Float64Array(M);
  const wasCut = new Uint8Array(M);
  let formed = false;
  for (let t = 0; t < T; t++) {
    // 1. Base weights: the entries' mean.
    w.fill(0);
    let live = false;
    input.entries.forEach((e, j) => {
      if (!Number.isFinite(e.book.turnover[t])) return;
      live = true;
      for (let i = 0; i < e.members.length; i++) w[rows[j][i]] += e.book.weights![i][t] / E;
    });
    formed ||= live;
    // 2. The cap, on the base weights.
    wasCut.fill(0);
    if (input.capMultiple !== null) {
      let n = 0;
      let sum = 0;
      for (let i = 0; i < M; i++) {
        if (w[i] === 0) continue;
        n++;
        sum += Math.abs(w[i]);
      }
      const max = n ? (input.capMultiple * sum) / n : 0;
      for (let i = 0; i < M; i++) {
        if (!(Math.abs(w[i]) > max)) continue;
        w[i] = Math.sign(w[i]) * max;
        wasCut[i] = 1;
      }
    }
    // 3. The scale.
    let k = live ? 1 : NaN;
    if (out.scale) {
      const sd = trailingSd(unscaled, t - lag - BOOK.bookVolWindow + 1, t - lag, BOOK.bookVolMin);
      k = formed && sd > 0 ? target / sd : NaN;
      out.scale[t] = k;
      if (formed && t + 1 < T) {
        let u = 0;
        for (let i = 0; i < M; i++) if (w[i] !== 0 && Number.isFinite(excess[i][t + 1])) u += w[i] * excess[i][t + 1];
        unscaled[t + 1] = u;
      }
    }
    // 4. Held weights, turnover and next month's returns.
    const on = Number.isFinite(k);
    let tau = 0;
    let g = 0;
    for (let i = 0; i < M; i++) {
      const h = on ? k * w[i] : 0;
      tau += Math.abs(h - prev[i]);
      prev[i] = h;
      out.weights[i][t] = h;
      if (h === 0 || t + 1 >= T) continue;
      out.held++;
      out.cut += wasCut[i];
      if (Number.isFinite(excess[i][t + 1])) g += h * excess[i][t + 1];
    }
    if (!on) continue;
    out.turnover[t] = tau;
    if (t + 1 < T) {
      out.gross[t + 1] = g;
      out.net[t + 1] = g - cost * tau;
    }
  }
  return out;
}

export type CombinedBook = {
  sleeves: SleeveBook[];
  /** Each sleeve's share, 1/n. */
  share: number;
  /** The book's months: the first to the last in which any sleeve has a return. */
  months: Month[];
  gross: Float64Array;
  net: Float64Array;
  /** turnover[k]: Σ share·τ of the trades whose cost month k's net return pays (BookStats.meanTurnover's alignment). */
  turnover: Float64Array;
  /** How many sleeves have a return in month k. */
  liveSleeves: Uint8Array;
};

/** Index of a book month on a sleeve's calendar; -1 when outside it. */
function indexOn(b: SleeveBook, m: Month): number {
  const k = monthDiff(b.months[0], m);
  return k >= 0 && k < b.months.length ? k : -1;
}

/** The sleeves at equal fixed shares (the header's last paragraph). */
export function combineSleeves(sleeves: readonly SleeveBook[]): CombinedBook {
  if (!sleeves.length) throw new Error("combined: no sleeve");
  if (new Set(sleeves.map((b) => b.panel)).size !== sleeves.length) throw new Error("combined: a panel has two sleeves");
  let first: Month | null = null;
  let last: Month | null = null;
  for (const b of sleeves) {
    if (b.months.some((m, k) => m !== addMonths(b.months[0], k))) throw new Error(`combined: ${b.panel}'s calendar has a gap`);
    b.gross.forEach((v, s) => {
      if (!Number.isFinite(v)) return;
      const m = b.months[s];
      if (first === null || m < first) first = m;
      if (last === null || m > last) last = m;
    });
  }
  const months = first === null || last === null ? [] : monthRange(first, last);
  const share = 1 / sleeves.length;
  const out: CombinedBook = { sleeves: [...sleeves], share, months, gross: new Float64Array(months.length), net: new Float64Array(months.length), turnover: new Float64Array(months.length), liveSleeves: new Uint8Array(months.length) };
  months.forEach((m, k) => {
    for (const b of sleeves) {
      const s = indexOn(b, m);
      if (s < 1 || !Number.isFinite(b.gross[s])) continue;
      out.gross[k] += share * b.gross[s];
      out.net[k] += share * b.net[s];
      out.turnover[k] += share * b.turnover[s - 1];
      out.liveSleeves[k]++;
    }
  });
  return out;
}

const mean = (xs: ArrayLike<number>): number => {
  let s = 0;
  for (let k = 0; k < xs.length; k++) s += xs[k];
  return xs.length ? s / xs.length : NaN;
};

export type SideStats = Pick<ReturnStats, "sharpe" | "nwT" | "maxDrawdown">;
const side = (r: ReturnStats): SideStats => ({ sharpe: r.sharpe, nwT: r.nwT, maxDrawdown: r.maxDrawdown });

export type CombinedStats = {
  n: number;
  first: Month | null;
  last: Month | null;
  gross: SideStats;
  net: SideStats;
  /** Realised annualised volatility of the gross book (it is not rescaled, A33 (f)). */
  annVol: number;
  skew: number;
  kurtosis: number;
  meanTurnover: number;
  /** A33 (d)6: net Sharpe with every sleeve's cost doubled, and with turnover measured from drifted weights; driftNote says why the latter is not defined. */
  netSharpeTwiceCost: number;
  netSharpeWithDrift: number;
  driftNote: string | null;
  /** A34 (c): the same Sharpe ratios over the months in which every sleeve has a return. */
  allSleeves: { n: number; first: Month | null; last: Month | null; sharpe: number; netSharpe: number };
};

/** The book's net returns with each sleeve's turnover replaced by tau(sleeve, s) (the turnover paid in return month s) and its rate multiplied by times. */
function netWith(book: CombinedBook, tau: (b: SleeveBook, s: number) => number, times: number): Float64Array {
  return Float64Array.from(book.months, (m, k) => {
    let v = book.gross[k];
    for (const b of book.sleeves) {
      const s = indexOn(b, m);
      if (s >= 1 && Number.isFinite(b.gross[s])) v -= book.share * ((times * b.costBp) / 1e4) * tau(b, s);
    }
    return v;
  });
}

export function combinedStats(book: CombinedBook): CombinedStats {
  const n = book.months.length;
  const g = returnStats(book.gross, COMBINED_NW_LAG);
  const nt = returnStats(book.net, COMBINED_NW_LAG);
  const drifts = new Map(book.sleeves.map((b) => [b, driftTurnover(b.weights, b.excess, b.gross, b.turnover)]));
  const undefinedAt = book.sleeves.flatMap((b) => {
    const d = drifts.get(b)!;
    return d.undefinedAt < 0 ? [] : [`${b.panel}'s sleeve lost its whole value in ${b.months[d.undefinedAt]} (1 + g(t) <= 0)`];
  });
  const all = Float64Array.from(book.gross, (v, k) => (book.liveSleeves[k] === book.sleeves.length ? v : NaN));
  const allNet = Float64Array.from(book.net, (v, k) => (book.liveSleeves[k] === book.sleeves.length ? v : NaN));
  const live = book.months.filter((_, k) => Number.isFinite(all[k]));
  return {
    n,
    first: book.months[0] ?? null,
    last: book.months[n - 1] ?? null,
    gross: side(g),
    net: side(nt),
    annVol: g.annVol,
    skew: g.skew,
    kurtosis: g.kurtosis,
    meanTurnover: mean(book.turnover),
    netSharpeTwiceCost: sharpeOver(netWith(book, (b, s) => b.turnover[s - 1], 2), 0, n - 1).sharpe,
    netSharpeWithDrift: undefinedAt.length ? NaN : sharpeOver(netWith(book, (b, s) => drifts.get(b)!.tau[s - 1], 1), 0, n - 1).sharpe,
    driftNote: undefinedAt.length ? undefinedAt.join("; ") : null,
    allSleeves: { n: live.length, first: live[0] ?? null, last: live[live.length - 1] ?? null, sharpe: sharpeOver(all, 0, n - 1).sharpe, netSharpe: sharpeOver(allNet, 0, n - 1).sharpe },
  };
}

/** The gross deflated Sharpe ratio of each of the family's books over all of them (A33 (f): "dsr (over family H's two trials)"), with explore.ts grossDsr's formula. */
export function combinedDsr(stats: readonly CombinedStats[]): number[] {
  const V = stats.length > 1 ? trialSharpeVariance(stats.map((s) => s.gross.sharpe)) : 0;
  const ppy = BOOK.periodsPerYear;
  return stats.map((s) => deflatedSharpe({ sharpe: s.gross.sharpe / Math.sqrt(ppy), n: s.n, skew: s.skew, kurtosis: s.kurtosis, trials: stats.length, sharpeVariance: V / ppy }));
}

export type SleeveStats = { panel: PanelId; n: number; first: Month | null; last: Month | null; gross: SideStats; net: SideStats; annVol: number; meanTurnover: number; held: number; cut: number };

/** One sleeve on its own, over the months in which it has a return, at its full size (not its share). */
export function sleeveStats(b: SleeveBook): SleeveStats {
  const g = returnStats(b.gross, COMBINED_NW_LAG);
  const live = b.months.flatMap((_, s) => (Number.isFinite(b.gross[s]) ? [s] : []));
  return { panel: b.panel, n: g.n, first: live.length ? b.months[live[0]] : null, last: live.length ? b.months[live[live.length - 1]] : null, gross: side(g), net: side(returnStats(b.net, COMBINED_NW_LAG)), annVol: g.annVol, meanTurnover: mean(live.map((s) => b.turnover[s - 1])), held: b.held, cut: b.cut };
}

export type SleeveCorrelation = { panels: [PanelId, PanelId]; n: number; r: number; first: Month | null; last: Month | null };

/** Pairwise correlations of the sleeves' net returns over the months in which both have one. */
export function sleeveCorrelations(sleeves: readonly SleeveBook[]): SleeveCorrelation[] {
  const rows = sleeves.map((b) => b.months.flatMap((month, s) => (Number.isFinite(b.net[s]) ? [{ month, value: b.net[s] }] : [])));
  return sleeves.flatMap((a, i) => sleeves.slice(i + 1).map((b, j): SleeveCorrelation => ({ panels: [a.panel, b.panel], ...pearsonByMonth(rows[i], rows[i + 1 + j]) })));
}

/** A33 (d)7 for the book: the month of its largest absolute gross return and the member with the largest |share·Ŵ_i(t − 1)·x_i(t)| over all sleeves (the earliest sleeve and member on a tie). */
export function combinedLargestMonth(book: CombinedBook): { index: number; month: Month; gross: number; top: (Contribution & { panel: PanelId; id: string }) | null; netSharpeWithoutMonth: number } | null {
  const k = largestAbs(book.gross, 0, book.months.length - 1);
  if (k < 0) return null;
  const month = book.months[k];
  let top: (Contribution & { panel: PanelId; id: string }) | null = null;
  for (const b of book.sleeves) {
    const s = indexOn(b, month);
    const c = s >= 1 ? topContributor(b.weights, b.excess, s) : null;
    if (!c) continue;
    const own = { ...c, weight: book.share * c.weight, contribution: book.share * c.contribution, panel: b.panel, id: b.members[c.member] };
    if (!top || Math.abs(own.contribution) > Math.abs(top.contribution)) top = own;
  }
  return { index: k, month, gross: book.gross[k], top, netSharpeWithoutMonth: sharpeOver(book.net, 0, book.months.length - 1, k).sharpe };
}
