// What markets price: three walk-forward readouts (growth, inflation, policy),
// gaps, flags, the IC_u test statistic and convergence share (owner I6; spec
// 4.9; config "pricing", chips pricedPath / pricingGap).
//
// MACRO DATA ONLY: outcomes are macro series, never asset returns, so real
// data may be used in any mode (BLINDNESS RULE 3). The gaps never enter the
// return forecasts.
//
// Timing (per row, config pricing.rows):
// - level(t): the underlying reading at decision month t as known at
//   lastDay(t), at its observation month obs(t) = t − levelLag (payrolls y/y
//   and core y/y: the realtime panel's member raw, macro lag 1; fed funds: the
//   FEDFUNDS monthly value at its group lag 0).
// - outcome(t) = (level at obs(t) + months − level(t)) × outcome.scale (pp;
//   policy × 100 → bp). The later value is taken as first released: the
//   realtime panel's raw at decision month t + months (the vintage in force on
//   lastDay(t + months), which holds the first print of obs(t) + months), or,
//   when that vintage does not hold it yet (a delayed release, e.g. the 2025
//   shutdown; or a gap-filled CPI month whose right neighbour came a month
//   later), the first later reading realtime.memberRawAt finds by
//   lastDay(t + knownLag). CPILFENS is not revised; fed funds is market data
//   (read as known by t + knownLag). outcome(t) is NaN while t + knownLag > D
//   (not yet published) or an input is missing.
// - Regressors at t (config terms): const; coord (realtime panel z at t);
//   native (a member's raw at t); series / spread (book series at obsLag).
// - Walk-forward OLS by running X'X / X'y sums (the same normal equations and
//   Cholesky pivot rule as linalg.ols, O(p²) per month): the fit at t uses the
//   months s with s + knownLag ≤ t whose outcome and regressors are finite,
//   and needs at least MIN_FIT of them, else NaN. Choices (ENGINE.md section 8,
//   choice 6):
//   * the data-only and augmented models are nested and are fitted on ONE
//     common sample (rows where the outcome, every data-only and every market
//     regressor are finite), so the gap reflects the market regressor, not a
//     different sample; the policy row's pure market-implied model [1, 1y − FF]
//     uses its own rows;
//   * forecasts are made at every month a fit exists (not only from the
//     window start), so the data-only out-of-sample RMSE is warmed up when the
//     test window starts; the IC, convergence share and the published history
//     use the window [pricing.start, D − knownLag] (history: forecasts from
//     pricing.start to D).
// - Data-only out-of-sample RMSE at t: RMSE of the errors outcome(s) −
//   dataOnly(s) over months s with s + knownLag ≤ t, NaN until MIN_FIT
//   errors. flagged(t) = gap(t) ≠ 0 and |gap(t)| ≥ flagRmse·oosRmse(t).
// - Test statistic: IC_u(augmented − dataOnly, outcome − dataOnly) over the
//   window months where all three are finite (0 when either sum of squares is
//   0, the engine's zero rule). The placebo (mapPricing) moves the data and
//   outcome block to σ(t) inside the window and keeps the market regressors
//   fixed; pricingIcU re-fits both models per draw.

import { CONFIG, coordinate, pricingRow, type MemberConfig, type RegressorTerm } from "./config.ts";
import { fmtNum, fmtSigned, monthAbbr, monthLabel, nanVec } from "./engine-types.ts";
import type { Calendar, FilledSeries, Flags, PricingPrepared, PricingResult, PricingRun, SeriesBook, StatePanel, Vec } from "./engine-types.ts";
import { PRICING_IDS } from "./ids.ts";
import { CHOLESKY_REL_TOL } from "./linalg.ts";
import { addMonths, lastDay, monthDiff } from "./months.ts";
import { memberRawAt } from "./realtime.ts";
import type { PricingRow, RegimeHistory } from "./schema.ts";
import type { CoordId, Month, PricingId } from "./types.ts";

/** Minimum months behind any pricing fit and behind the OOS RMSE (architect choice; flagged in ENGINE.md "Choices"). */
export const MIN_FIT = 60;

// ---------------------------------------------------------------- inputs

/** The panel member (coord, member id); throws when the panel lacks it. */
function panelMember(panel: StatePanel, coord: CoordId, member: string) {
  const m = panel.members[coord]?.find((x) => x.id === member);
  if (!m) throw new Error(`pricing: the panel has no member ${coord}/${member}`);
  return m;
}

/** The config of a coordinate member. */
function memberConfig(coord: CoordId, member: string): MemberConfig {
  const m = coordinate(coord).members.find((x) => x.id === member);
  if (!m) throw new Error(`pricing: unknown member ${coord}/${member}`);
  return m;
}

/** A monthly (level) series of the book and its offset: value index of calendar index t = t + off. */
function bookMonthly(book: SeriesBook, id: string): { fs: FilledSeries; off: number; lag: number } | null {
  const s = book.series[id];
  if (!s) return null;
  if (s.kind !== "monthly") throw new Error(`pricing: series ${id} is ${s.kind}, expected monthly`);
  return { fs: s.data, off: monthDiff(s.data.start, book.cal.start), lag: s.lag ?? 0 };
}

/**
 * Value of observation index obs (calendar index) when the newest published
 * observation index is lastKnown: the rule of realtime.knownValue on calendar
 * indices (NaN after lastKnown; a gap-filled month only once its right-hand
 * neighbour is known).
 */
function knownAtIdx(fs: FilledSeries, off: number, obs: number, lastKnown: number): number {
  if (obs > lastKnown) return NaN;
  const i = obs + off;
  if (i < 0 || i >= fs.values.length) return NaN;
  if (fs.filled[i] && obs + 1 > lastKnown) return NaN;
  const v = fs.values[i];
  return Number.isFinite(v) ? v : NaN;
}

/** A book series as known at each decision month t, at observation t − obsLag (NaN before `from`). */
function seriesVec(book: SeriesBook, cal: Calendar, id: string, obsLag: number, from?: Month): Vec | null {
  const s = bookMonthly(book, id);
  if (!s) return null;
  const out = nanVec(cal.n);
  const first = from ? Math.max(0, monthDiff(cal.start, from)) : 0;
  for (let t = first; t < cal.n; t++) out[t] = knownAtIdx(s.fs, s.off, t - obsLag, t - s.lag);
  return out;
}

function ones(n: number): Vec {
  return new Float64Array(n).fill(1);
}

/** One regressor term over the calendar. Panel vectors are referenced, not copied (prepared vectors are read-only). */
function termVec(term: RegressorTerm, panel: StatePanel, book: SeriesBook, cal: Calendar): Vec {
  switch (term.term) {
    case "const":
      return ones(cal.n);
    case "coord": {
      const z = panel.z[term.coord];
      if (!z) throw new Error(`pricing: the panel has no coordinate ${term.coord}`);
      return z;
    }
    case "native":
      return panelMember(panel, term.coord, term.member).raw;
    case "series": {
      const v = seriesVec(book, cal, term.series, term.obsLag);
      if (!v) throw new Error(`pricing: the book has no series ${term.series}`);
      return v;
    }
    case "spread": {
      const a = seriesVec(book, cal, term.a, term.obsLag);
      const b = seriesVec(book, cal, term.b, term.obsLag);
      if (!a || !b) throw new Error(`pricing: the book lacks ${term.a} or ${term.b}`);
      const out = nanVec(cal.n);
      for (let t = 0; t < cal.n; t++) out[t] = a[t] - b[t];
      return out;
    }
    default:
      throw new Error(`pricing: regressor term ${term.term} is not a pricing term`);
  }
}

/** The row's context reading (inflation: T10YIE from its from-month; policy: DGS2 − FEDFUNDS), null when absent. */
function contextVec(id: PricingId, book: SeriesBook, cal: Calendar): Vec | null {
  const c = pricingRow(id).context[0];
  if (!c) return null;
  if ("series" in c) {
    const lag = book.series[c.series]?.lag ?? 0;
    return seriesVec(book, cal, c.series, lag, c.from);
  }
  const [a, b] = c.spread;
  const va = seriesVec(book, cal, a, book.series[a]?.lag ?? 0);
  const vb = seriesVec(book, cal, b, book.series[b]?.lag ?? 0);
  if (!va || !vb) return null;
  const out = nanVec(cal.n);
  for (let t = 0; t < cal.n; t++) out[t] = va[t] - vb[t];
  return out;
}

/** Outcome, level, data-only / market / implied regressors of one readout over the calendar; window = [pricing.start, D − knownLag]. */
export function preparePricing(id: PricingId, panel: StatePanel, book: SeriesBook, cal: Calendar): PricingPrepared {
  if (panel.vintage !== "realtime") throw new Error("pricing: readouts are built on the real-time panel (first-release outcomes)");
  if (panel.cal.n !== cal.n || book.cal.n !== cal.n) throw new Error("pricing: panel, book and calendar differ");
  const row = pricingRow(id);
  const n = cal.n;
  const { months, knownLag } = row.outcome;
  if (months > knownLag) throw new Error(`pricing ${id}: outcome.months ${months} exceeds knownLag ${knownLag}`);
  const scale = row.outcome.scale ?? 1;
  const lastOutcome = n - 1 - knownLag; // outcome(t) is published only when t + knownLag ≤ D
  const level = nanVec(n);
  const outcome = nanVec(n);
  let levelLag: number;
  const of = row.outcome.of;
  if ("coord" in of) {
    const cfg = memberConfig(of.coord, of.member);
    levelLag = cfg.inputs[0].obsLag;
    const raw = panelMember(panel, of.coord, of.member).raw;
    level.set(raw);
    // The fallback reads the book; a synthetic book without the member's inputs has no later readings.
    const canReread = cfg.inputs.every((inp) => book.series[inp.series] !== undefined);
    for (let t = 0; t <= lastOutcome; t++) {
      const lv = raw[t];
      if (!Number.isFinite(lv)) continue;
      const u = t + months;
      let later = raw[u];
      // First release delayed past month u: the first reading of obs(u) by lastDay(t + knownLag).
      for (let v = u + 1; canReread && !Number.isFinite(later) && v <= t + knownLag; v++) later = memberRawAt(book, cfg, cal.months[u], lastDay(cal.months[v])).value;
      if (Number.isFinite(later)) outcome[t] = (later - lv) * scale;
    }
  } else {
    const s = bookMonthly(book, of.series);
    if (!s) throw new Error(`pricing ${id}: the book has no series ${of.series}`);
    levelLag = s.lag;
    for (let t = 0; t < n; t++) level[t] = knownAtIdx(s.fs, s.off, t - levelLag, t - levelLag);
    for (let t = 0; t <= lastOutcome; t++) {
      if (!Number.isFinite(level[t])) continue;
      const later = knownAtIdx(s.fs, s.off, t - levelLag + months, t + knownLag - levelLag);
      if (Number.isFinite(later)) outcome[t] = (later - level[t]) * scale;
    }
  }
  const from = Math.max(0, monthDiff(cal.start, CONFIG.pricing.start));
  return {
    id,
    unit: row.unit,
    window: [from, lastOutcome],
    knownLag,
    outcome,
    level,
    levelLag,
    dataX: row.dataOnly.map((term) => termVec(term, panel, book, cal)),
    mktX: row.augmented.map((term) => termVec(term, panel, book, cal)),
    impliedX: row.marketImplied ? row.marketImplied.map((term) => termVec(term, panel, book, cal)) : null,
    context: contextVec(id, book, cal),
  };
}

// ---------------------------------------------------------------- placebo map

/**
 * A draw-mapped view (spec 5.4 pricing family): the data and outcome block
 * (outcome, level, dataX except the constant) taken at σ(t) for t in the map's
 * window and unchanged outside it; mktX and impliedX stay fixed. Writes into
 * `into` when given.
 */
export function mapPricing(prep: PricingPrepared, map: Int32Array, w0: number, into?: PricingPrepared): PricingPrepared {
  const terms = pricingRow(prep.id).dataOnly;
  const isConst = (j: number) => terms[j]?.term === "const";
  const out: PricingPrepared = into ?? {
    ...prep,
    outcome: new Float64Array(prep.outcome.length),
    level: new Float64Array(prep.level.length),
    dataX: prep.dataX.map((x, j) => (isConst(j) ? x : new Float64Array(x.length))),
  };
  const copyMapped = (src: Vec, dst: Vec) => {
    if (dst === src) throw new Error("mapPricing: `into` aliases the prepared readout");
    dst.set(src);
    for (let i = 0; i < map.length; i++) dst[w0 + i] = src[map[i]];
  };
  copyMapped(prep.outcome, out.outcome);
  copyMapped(prep.level, out.level);
  for (let j = 0; j < prep.dataX.length; j++) if (!isConst(j)) copyMapped(prep.dataX[j], out.dataX[j]);
  if (into) {
    into.mktX = prep.mktX;
    into.impliedX = prep.impliedX;
  }
  return out;
}

// ---------------------------------------------------------------- walk-forward OLS

/**
 * Solve the top-left k×k block of the symmetric matrix a (row-major, row
 * stride `stride`, lower triangle read) against b into x, by Cholesky with
 * linalg.cholesky's pivot rule. False when not numerically positive definite.
 */
function cholSolve(a: Float64Array, b: Float64Array, k: number, stride: number, L: Float64Array, y: Float64Array, x: Float64Array): boolean {
  for (let i = 0; i < k; i++) {
    for (let j = 0; j <= i; j++) {
      let s = a[i * stride + j];
      for (let m = 0; m < j; m++) s -= L[i * k + m] * L[j * k + m];
      if (i === j) {
        if (!(s > 0 && s > CHOLESKY_REL_TOL * a[i * stride + i] && Number.isFinite(s))) return false;
        L[i * k + i] = Math.sqrt(s);
      } else {
        L[i * k + j] = s / L[j * k + j];
      }
    }
  }
  for (let i = 0; i < k; i++) {
    let s = b[i];
    for (let m = 0; m < i; m++) s -= L[i * k + m] * y[m];
    y[i] = s / L[i * k + i];
  }
  for (let i = k - 1; i >= 0; i--) {
    let s = y[i];
    for (let m = i + 1; m < k; m++) s -= L[m * k + i] * x[m];
    x[i] = s / L[i * k + i];
  }
  return true;
}

/**
 * Walk-forward OLS of y on the columns `cols`, nested: the first pD columns
 * form the small model, all K columns the large one, both fitted on one
 * common sample (rows s with y[s] and every column finite) of the months s
 * with s + knownLag ≤ t, at least MIN_FIT rows. Predictions at t in [from, to]
 * into outSmall (when the first pD columns are finite at t) and outLarge
 * (when all K are; skipped when outLarge is null). Entries not predicted are
 * left as they are (callers pass NaN-filled vectors).
 */
function walkForward(cols: readonly Vec[], pD: number, y: Vec, knownLag: number, from: number, to: number, outSmall: Vec, outLarge: Vec | null): void {
  const K = cols.length;
  const xtx = new Float64Array(K * K);
  const xty = new Float64Array(K);
  const L = new Float64Array(K * K);
  const tmp = new Float64Array(K);
  const coefS = new Float64Array(K);
  const coefL = new Float64Array(K);
  const row = new Float64Array(K);
  let count = 0;
  let dirty = false;
  let okS = false;
  let okL = false;
  for (let t = 0; t <= to; t++) {
    const s = t - knownLag;
    if (s >= 0) {
      const ys = y[s];
      let ok = Number.isFinite(ys);
      for (let j = 0; ok && j < K; j++) {
        row[j] = cols[j][s];
        ok = Number.isFinite(row[j]);
      }
      if (ok) {
        for (let i = 0; i < K; i++) {
          xty[i] += row[i] * ys;
          for (let j = 0; j <= i; j++) xtx[i * K + j] += row[i] * row[j];
        }
        count++;
        dirty = true;
      }
    }
    if (t < from || count < MIN_FIT) continue;
    if (dirty) {
      okS = cholSolve(xtx, xty, pD, K, L, tmp, coefS);
      okL = outLarge !== null && K > pD && cholSolve(xtx, xty, K, K, L, tmp, coefL);
      dirty = false;
    }
    let fS = 0;
    let finS = true;
    for (let j = 0; j < pD; j++) {
      const v = cols[j][t];
      if (!Number.isFinite(v)) {
        finS = false;
        break;
      }
      fS += coefS[j] * v;
    }
    if (okS && finS) outSmall[t] = fS;
    if (outLarge && okL && finS) {
      let fL = 0;
      let finL = true;
      for (let j = 0; j < K; j++) {
        const v = cols[j][t];
        if (!Number.isFinite(v)) {
          finL = false;
          break;
        }
        fL += coefL[j] * v;
      }
      if (finL) outLarge[t] = fL;
    }
  }
}

/** IC_u(augmented − dataOnly, outcome − dataOnly) over [from, to], months with all three finite; 0 when a sum of squares is 0. */
function incrementIcU(dataOnly: Vec, augmented: Vec, outcome: Vec, from: number, to: number): number {
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let t = Math.max(0, from); t <= to; t++) {
    const x = augmented[t] - dataOnly[t];
    const y = outcome[t] - dataOnly[t];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    sxy += x * y;
    sxx += x * x;
    syy += y * y;
  }
  const den = Math.sqrt(sxx * syy);
  return den > 0 ? sxy / den : 0;
}

/** Data-only and augmented walk-forward forecasts over [from, to] (NaN elsewhere). */
function nestedForecasts(prep: PricingPrepared, from: number, to: number): { dataOnly: Vec; augmented: Vec } {
  const n = prep.outcome.length;
  const dataOnly = nanVec(n);
  const augmented = nanVec(n);
  walkForward([...prep.dataX, ...prep.mktX], prep.dataX.length, prep.outcome, prep.knownLag, from, to, dataOnly, augmented);
  return { dataOnly, augmented };
}

/**
 * The walk-forward run of one readout: data-only, augmented (data-only
 * regressors plus mktX) and, for policy, the pure market-implied model
 * (impliedX; equal to augmented for growth and inflation); gap = augmented −
 * dataOnly; oosRmse and flagged; icU = IC_u(augmented − dataOnly, outcome −
 * dataOnly) over the months of prep.window with all three finite;
 * convergenceShare = among flagged months s in the window with a published
 * outcome, the share with sign(outcome − dataOnly) = sign(gap) (0 when there
 * are none); convergenceN = how many such months (CONF-3: published so a 0
 * share over no months is not read as a 0% record); convergenceHits = how
 * many of them moved toward markets (the share's numerator).
 */
export function runPricing(prep: PricingPrepared): PricingRun {
  const n = prep.outcome.length;
  const { dataOnly, augmented } = nestedForecasts(prep, 0, n - 1);
  let marketImplied: Vec;
  if (prep.impliedX) {
    marketImplied = nanVec(n);
    walkForward(prep.impliedX, prep.impliedX.length, prep.outcome, prep.knownLag, 0, n - 1, marketImplied, null);
  } else {
    marketImplied = Float64Array.from(augmented);
  }
  const gap = nanVec(n);
  const oosRmse = nanVec(n);
  const flagged: Flags = new Uint8Array(n);
  const k = CONFIG.pricing.flagRmse;
  let sse = 0;
  let ne = 0;
  for (let t = 0; t < n; t++) {
    const s = t - prep.knownLag;
    if (s >= 0) {
      const e = prep.outcome[s] - dataOnly[s];
      if (Number.isFinite(e)) {
        sse += e * e;
        ne++;
      }
    }
    if (ne >= MIN_FIT) oosRmse[t] = Math.sqrt(sse / ne);
    const g = augmented[t] - dataOnly[t];
    gap[t] = g;
    if (Number.isFinite(g) && Number.isFinite(oosRmse[t]) && g !== 0 && Math.abs(g) >= k * oosRmse[t]) flagged[t] = 1;
  }
  const [from, to] = prep.window;
  return {
    dataOnly,
    augmented,
    marketImplied,
    gap,
    oosRmse,
    flagged,
    icU: incrementIcU(dataOnly, augmented, prep.outcome, from, to),
    ...convergenceStats(gap, dataOnly, prep.outcome, flagged, from, to),
  };
}

/** The test statistic only (per placebo draw): IC_u as in runPricing without building the other series. */
export function pricingIcU(prep: PricingPrepared): number {
  const [from, to] = prep.window;
  if (to < from) return 0;
  const { dataOnly, augmented } = nestedForecasts(prep, from, to);
  return incrementIcU(dataOnly, augmented, prep.outcome, from, to);
}

/** All three readouts, observed. */
export function runPricingAll(panel: StatePanel, book: SeriesBook, cal: Calendar): PricingResult {
  const prepared = {} as Record<PricingId, PricingPrepared>;
  const runs = {} as Record<PricingId, PricingRun>;
  for (const id of PRICING_IDS) {
    prepared[id] = preparePricing(id, panel, book, cal);
    runs[id] = runPricing(prepared[id]);
  }
  return { prepared, runs, cal };
}

// ---------------------------------------------------------------- readouts

/**
 * regime-now.pricing row at D (full precision except the sentence): now =
 * level(D) (%), obsMonth = obs(D), marketImplied = augmented(D) (the
 * market-augmented forecast, as the schema defines it), dataOnly, gap,
 * flagged, badge and pPen from evaluate, convergenceShare, convergenceN and
 * convergenceHits (when the run carries it), gapPctile and gapPctileN
 * (gapPctileAt: null when the readout is not available at t). Sentences (native
 * units, U+2212 minus):
 * - growth: "Markets imply payroll growth y/y moves from 1.1% to 0.7% by Apr;
 *   the data alone imply 1.0%";
 * - inflation: "Markets imply core CPI y/y 2.6% by Apr; data alone 2.9%" (plus
 *   "; 10y breakeven 2.3%" from T10YIE when available, context only);
 * - policy: "Markets price +40 bp over 12 months; the reaction function implies
 *   +10 bp; data plus markets +25 bp" (first figure = the pure market-implied
 *   change).
 * "by <Mon>" = monthAbbr(obs(D) + outcome.months).
 * The schema needs finite numbers: when the level or a forecast is missing at
 * t, the missing numbers are 0, flagged is false and the sentence says the
 * readout is not available (an official month always has the inputs; a fit
 * can still be missing on short synthetic data).
 */
export function pricingRowAt(id: PricingId, result: PricingResult, t: number, cal: Calendar, test: { badge: boolean; pPen: number }): PricingRow {
  const prep = result.prepared[id];
  const run = result.runs[id];
  const row = pricingRow(id);
  const obsMonth = levelObsMonth(prep, cal, t);
  const now = prep.level[t];
  const aug = run.augmented[t];
  const dOnly = run.dataOnly[t];
  const implied = run.marketImplied[t];
  const gap = run.gap[t];
  const fin = (x: number) => (Number.isFinite(x) ? x : 0);
  const ok = readoutAvailable(id, prep, run, t);
  const gp = gapPctileAt(id, prep, run, t);
  let sentence: string;
  if (!ok) {
    sentence = `${row.label}: the market and data-only readouts are not available for ${monthLabel(cal.months[t])}`;
  } else if (id === "policy") {
    sentence = `Markets price ${fmtSigned(implied, 0)} bp over ${row.outcome.months} months; the reaction function implies ${fmtSigned(dOnly, 0)} bp; data plus markets ${fmtSigned(aug, 0)} bp`;
  } else {
    const by = monthAbbr(addMonths(obsMonth, row.outcome.months));
    if (id === "growth") {
      sentence = `Markets imply payroll growth y/y moves from ${fmtNum(now, 1)}% to ${fmtNum(now + aug, 1)}% by ${by}; the data alone imply ${fmtNum(now + dOnly, 1)}%`;
    } else {
      sentence = `Markets imply core CPI y/y ${fmtNum(now + aug, 1)}% by ${by}; data alone ${fmtNum(now + dOnly, 1)}%`;
      const be = prep.context?.[t];
      if (be !== undefined && Number.isFinite(be)) sentence += `; 10y breakeven ${fmtNum(be, 1)}%`;
    }
  }
  return {
    id,
    unit: prep.unit,
    now: fin(now),
    obsMonth,
    marketImplied: ok ? aug : 0,
    dataOnly: ok ? dOnly : 0,
    gap: ok ? fin(gap) : 0,
    flagged: ok && run.flagged[t] === 1,
    badge: test.badge,
    pPen: test.pPen,
    convergenceShare: run.convergenceShare,
    convergenceN: run.convergenceN,
    ...(run.convergenceHits === undefined ? {} : { convergenceHits: run.convergenceHits }),
    gapPctile: gp.gapPctile,
    gapPctileN: gp.gapPctileN,
    sentence,
  };
}

/**
 * history.pricing[id]: marketImplied = augmented, dataOnly, actual = outcome,
 * flagged; null where NaN and before the window start (pricing.start), flagged
 * false there; full precision (output rounds). Aligned with the history months
 * regimes.historyFrom..D: the arrays start at historyFrom's index on
 * result.cal (index 0 when result.cal is absent or starts later).
 */
export function pricingHistory(result: PricingResult, id: PricingId): RegimeHistory["pricing"][PricingId] {
  const prep = result.prepared[id];
  const run = result.runs[id];
  const n = prep.outcome.length;
  const from = result.cal ? Math.max(0, monthDiff(result.cal.start, CONFIG.regimes.historyFrom)) : 0;
  const w0 = prep.window[0];
  const val = (v: Vec, t: number) => (t >= w0 && Number.isFinite(v[t]) ? v[t] : null);
  const marketImplied: (number | null)[] = [];
  const dataOnly: (number | null)[] = [];
  const actual: (number | null)[] = [];
  const flagged: boolean[] = [];
  for (let t = from; t < n; t++) {
    marketImplied.push(val(run.augmented, t));
    dataOnly.push(val(run.dataOnly, t));
    actual.push(val(prep.outcome, t));
    flagged.push(t >= w0 && run.flagged[t] === 1);
  }
  return { marketImplied, dataOnly, actual, flagged };
}

/** The observation month of a readout's level at decision month t. */
export function levelObsMonth(prep: PricingPrepared, cal: Calendar, t: number): Month {
  return addMonths(cal.months[t], -prep.levelLag);
}

/** The policy row's pure market-implied 12-month change at t in bp (priced-path chip); NaN when unavailable. */
export function pricedPath(result: PricingResult, t: number): number {
  const v = result.runs.policy?.marketImplied;
  if (!v || t < 0 || t >= v.length) return NaN;
  return Number.isFinite(v[t]) ? v[t] : NaN;
}

/**
 * gapPctile (addition for the page, amendment A8 round): how unusual today's
 * gap is against the readout's own past. The one-sided percentile (0–100) of
 * |gap(t)| among |gap(s)| for the past months s from the window start
 * (pricing.start) to t − 1 whose gap was computable as of their own date
 * (the walk-forward gap is finite: both forecasts fitted on what was known at
 * s): 100 × #{|gap(s)| < |gap(t)|} / n. pctile is null when gap(t) is not
 * finite or n = 0; n is the number of past months (0 when t is at or before
 * the window start). Full precision (output rounds to 1 dp). Markets against
 * the data-only forecast only: no outcome and no return enters.
 */
export function gapPercentile(prep: PricingPrepared, run: PricingRun, t: number): { pctile: number | null; n: number } {
  const g = run.gap;
  let n = 0;
  let below = 0;
  const now = t >= 0 && t < g.length ? Math.abs(g[t]) : NaN;
  for (let s = Math.max(0, prep.window[0]); s < t && s < g.length; s++) {
    const v = g[s];
    if (!Number.isFinite(v)) continue;
    n++;
    if (Math.abs(v) < now) below++;
  }
  return { pctile: Number.isFinite(now) && n > 0 ? (100 * below) / n : null, n };
}

/**
 * Whether the readout at t is available: the level, the augmented and the
 * data-only forecasts are finite (and, for policy, the pure market-implied
 * change). pricingRowAt writes "not available" and zeros otherwise.
 */
export function readoutAvailable(id: PricingId, prep: PricingPrepared, run: PricingRun, t: number): boolean {
  const ok = (v: Vec) => t >= 0 && t < v.length && Number.isFinite(v[t]);
  return ok(prep.level) && ok(run.augmented) && ok(run.dataOnly) && (id !== "policy" || ok(run.marketImplied));
}

/**
 * gapPctile and gapPctileN of a readout at t, as both regime-now and the
 * record publish them (full precision; output rounds to 1 dp): gapPercentile,
 * with gapPctile null when the readout is not available at t
 * (readoutAvailable) or there is no past month.
 */
export function gapPctileAt(id: PricingId, prep: PricingPrepared, run: PricingRun, t: number): { gapPctile: number | null; gapPctileN: number } {
  const gp = gapPercentile(prep, run, t);
  return { gapPctile: readoutAvailable(id, prep, run, t) ? gp.pctile : null, gapPctileN: gp.n };
}

/**
 * Convergence share, the number of flagged months behind it (convergenceN;
 * the share is 0 when there are none) and how many of them the data then
 * moved toward markets (convergenceHits, so the page can show an exact "X of
 * N"; convergenceShare = convergenceHits / convergenceN).
 */
export function convergenceStats(
  gap: Vec,
  dataOnly: Vec,
  outcome: Vec,
  flagged: Uint8Array,
  from: number,
  to: number,
): { convergenceShare: number; convergenceN: number; convergenceHits: number } {
  let n = 0;
  let hits = 0;
  for (let t = Math.max(0, from); t <= to; t++) {
    if (!flagged[t]) continue;
    const g = gap[t];
    const moved = outcome[t] - dataOnly[t];
    if (!Number.isFinite(g) || !Number.isFinite(moved)) continue;
    n++;
    if (Math.sign(moved) === Math.sign(g) && g !== 0) hits++;
  }
  return { convergenceShare: n > 0 ? hits / n : 0, convergenceN: n, convergenceHits: hits };
}

/** Convergence share from series (exported for tests). */
export function convergenceShare(gap: Vec, dataOnly: Vec, outcome: Vec, flagged: Uint8Array, from: number, to: number): number {
  return convergenceStats(gap, dataOnly, outcome, flagged, from, to).convergenceShare;
}
