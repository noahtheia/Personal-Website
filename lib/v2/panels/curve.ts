// Panel P5, the US Treasury curve (research/v2/PROTOCOL.md section 2), and the
// US month-end 3-month yield that fills the OECD US short rate's gaps, from the
// Gürkaynak-Sack-Wright (2007) nominal curve (scripts/v2/sources/fed.ts reads
// feds200628.csv). P4's US 10-year yield is GSW's par yield SVENPY10, read by
// scripts/v2/sources/rates.ts (amendment A7), not a yield from this module.
//
// GSW publishes, for each day, the parameters of a Svensson (1994) curve of
// continuously compounded zero-coupon yields, in percent:
//
//   y(n) = β0 + β1·L(n/τ1) + β2·(L(n/τ1) − e^(−n/τ1)) + β3·(L(n/τ2) − e^(−n/τ2)),
//   L(x) = (1 − e^(−x)) / x,
//
// with β3 = 0 (Nelson-Siegel) before 1980. Members are 2-, 5-, 10- and 30-year
// zeros. Month t's excess return of the n-year member is the simple return of a
// zero bought at month-end t − 1 at yield y_{t−1}(n) and valued at month-end t
// at the yield of its remaining maturity, y_t(n − 1/12), minus the US one-month
// T-bill's return over month t (Ken French's RF of month t, the cash of P1, P2
// and P6; amendment A7: the Svensson curve's 1-month point lies outside the
// maturities GSW fits):
//
//   log return  r = n·y_{t−1}(n) − (n − 1/12)·y_t(n − 1/12)
//                 = y_{t−1}(n)/12 + (n − 1/12)·(y_{t−1}(n) − y_t(n − 1/12))
//   excess        = (e^r − 1) − RF_t
//
// yields and RF in decimal. Every month is 1/12 of a year, whatever the dates of the
// two month-end days. A member's month needs GSW to cover maturity n at t − 1
// and n − 1/12 at t (GSW publishes SVENYnn only where its fit covers the
// maturity: 2y and 5y from 1961-06, 10y from 1971-08, 30y from 1985-11).
//
// Node only (it reads the cache through scripts/v2/sources/fed.ts); imported by
// scripts and the lab, never by a page.

import { GSW_SOURCE, loadGswMonthEnd, type GswMonthEnd } from "../../../scripts/v2/sources/fed.ts";
import type { Member, Month, Panel } from "../types.ts";

export type SvenssonParams = {
  beta0: number;
  beta1: number;
  beta2: number;
  /** 0 on Nelson-Siegel days. */
  beta3: number;
  /** Years, > 0. */
  tau1: number;
  /** Years, > 0; NaN (unused) when beta3 = 0. */
  tau2: number;
};

/** (1 − e^(−x)) / x, with its limit 1 at x = 0. */
function loading(x: number): number {
  return x === 0 ? 1 : -Math.expm1(-x) / x;
}

/**
 * Svensson zero-coupon yield at maturity n years (n ≥ 0; at n = 0 the
 * limit β0 + β1), in the units of the betas (GSW: percent, continuously
 * compounded). The β3 term is left out when β3 = 0.
 */
export function svenssonYield(p: SvenssonParams, n: number): number {
  if (!(n >= 0)) return NaN;
  const x1 = n / p.tau1;
  const l1 = loading(x1);
  let y = p.beta0 + p.beta1 * l1 + p.beta2 * (l1 - Math.exp(-x1));
  if (p.beta3 !== 0) {
    const x2 = n / p.tau2;
    y += p.beta3 * (loading(x2) - Math.exp(-x2));
  }
  return y;
}

/** One month, in years. */
export const MONTH_YEARS = 1 / 12;

/**
 * Log return over one month of an n-year zero bought at the continuously
 * compounded yield yBuy and valued a month later at yield ySell for its
 * remaining maturity n − 1/12 (decimal yields). On a flat, unchanged curve it
 * is exactly yBuy / 12.
 */
export function zeroLogReturn(yBuy: number, ySell: number, n: number): number {
  return yBuy / 12 + (n - MONTH_YEARS) * (yBuy - ySell);
}

/** Simple monthly return of the n-year zero minus the month's cash return (decimal; P5 uses the French RF of the month). */
export function zeroExcessReturn(yBuy: number, ySell: number, cashReturn: number, n: number): number {
  return Math.expm1(zeroLogReturn(yBuy, ySell, n)) - cashReturn;
}

export const CURVE_MEMBERS: readonly { id: string; years: number; label: string }[] = [
  { id: "2y", years: 2, label: "US Treasury 2-year zero" },
  { id: "5y", years: 5, label: "US Treasury 5-year zero" },
  { id: "10y", years: 10, label: "US Treasury 10-year zero" },
  { id: "30y", years: 30, label: "US Treasury 30-year zero" },
];

/** Largest gap allowed between a day's published SVENYnn and the Svensson yield from its parameters (percent; publication rounds to 4 decimals). */
export const GSW_FIT_TOLERANCE = 0.001;

/**
 * The largest gap, over every month-end day and published maturity, between
 * GSW's SVENYnn and svenssonYield of that day's parameters (percent). A large
 * gap means the parameters were misread.
 */
export function gswFitGap(me: GswMonthEnd): { maxGap: number; at: string } {
  let maxGap = 0;
  let at = "";
  for (const d of me.days) {
    if (!d) continue;
    d.sveny.forEach((y, k) => {
      const gap = Math.abs(svenssonYield(d.params, k + 1) - y);
      if (!(gap <= maxGap)) {
        maxGap = gap;
        at = `${d.date} SVENY${String(k + 1).padStart(2, "0")}`;
      }
    });
  }
  return { maxGap, at };
}

/** Month-end zero yield at maturity n (decimal) at calendar index k, NaN when the month has no curve or GSW does not cover n. */
function yieldAt(me: GswMonthEnd, k: number, n: number): number {
  const d = k >= 0 ? me.days[k] : null;
  if (!d || d.maxMaturity < n) return NaN;
  return svenssonYield(d.params, n) / 100;
}

export const CURVE_BASIS =
  "Simple monthly return of an n-year GSW zero-coupon Treasury bought at month-end t−1 and valued at month-end t at maturity n−1/12 (continuously compounded Svensson yields), minus the US one-month T-bill return of month t (Ken French RF, the cash of P1, P2 and P6; amendment A7); inputs.slope_10y_2y = y_t(10) − y_t(2), inputs.yield = y_t(n); monthly, decimal.";

/**
 * Panel P5 from GSW month-end parameter sets and the French RF by month
 * (decimal; a month without RF has no excess return). Inputs (decimal, known
 * at the end of t): "slope_10y_2y" = y(10) − y(2), "yield" = the member's own
 * n-year zero yield.
 */
export function buildCurvePanelFrom(me: GswMonthEnd, rf: ReadonlyMap<Month, number>): Panel {
  const T = me.months.length;
  const slope = new Float64Array(T);
  for (let k = 0; k < T; k++) slope[k] = yieldAt(me, k, 10) - yieldAt(me, k, 2);
  const members: Member[] = CURVE_MEMBERS.map(({ id, years: n, label }) => {
    const excess = new Float64Array(T).fill(NaN);
    const own = new Float64Array(T);
    for (let k = 0; k < T; k++) {
      own[k] = yieldAt(me, k, n);
      if (k === 0) continue;
      const buy = yieldAt(me, k - 1, n);
      const sell = yieldAt(me, k, n - MONTH_YEARS);
      const cash = rf.get(me.months[k]) ?? NaN;
      if (Number.isFinite(buy) && Number.isFinite(sell) && Number.isFinite(cash)) excess[k] = zeroExcessReturn(buy, sell, cash, n);
    }
    return { id, label, excess, inputs: { slope_10y_2y: Float64Array.from(slope), yield: own } };
  });
  return {
    id: "P5",
    label: "US Treasury curve (GSW zero-coupon)",
    months: [...me.months],
    members,
    basis: CURVE_BASIS,
    sources: [GSW_SOURCE],
  };
}

/** Panel P5 from the cached feds200628.csv (no fetching) and the French RF. Throws if the parameters do not reproduce GSW's published yields. */
export function buildCurvePanel(opts: { cacheDir?: string; rf: ReadonlyMap<Month, number> }): Panel {
  const me = loadGswMonthEnd(opts);
  checkFit(me);
  return buildCurvePanelFrom(me, opts.rf);
}

function checkFit(me: GswMonthEnd): void {
  const fit = gswFitGap(me);
  if (!(fit.maxGap <= GSW_FIT_TOLERANCE)) throw new Error(`GSW parameters do not reproduce the published yields: gap ${fit.maxGap} at ${fit.at}`);
}

export type UsYieldsMonthEnd = {
  months: Month[];
  /** 3-month zero yield from the Svensson curve at 0.25 years, continuously compounded, decimal (GSW fits notes and bonds only, so this end of the curve is extrapolated). */
  y3m: Float64Array;
  source: typeof GSW_SOURCE;
};

/**
 * The US month-end 3-month yield that fills the months the OECD US 3-month rate
 * lacks (P3's US rate, P4's US cash), from GSW month-end parameter sets. The US
 * 10-year yield of P4 is not here: it is GSW's par yield SVENPY10
 * (scripts/v2/sources/rates.ts, amendment A7).
 */
export function usYieldsFrom(me: GswMonthEnd): UsYieldsMonthEnd {
  const T = me.months.length;
  const y3m = new Float64Array(T);
  for (let k = 0; k < T; k++) {
    const d = me.days[k];
    y3m[k] = d ? svenssonYield(d.params, 0.25) / 100 : NaN;
  }
  return { months: [...me.months], y3m, source: GSW_SOURCE };
}

/** The US month-end 3-month yield from the cached feds200628.csv (no fetching). */
export function usYieldsMonthEnd(opts: { cacheDir?: string } = {}): UsYieldsMonthEnd {
  const me = loadGswMonthEnd(opts);
  checkFit(me);
  return usYieldsFrom(me);
}
