// Real-time reconstruction of the engine's inputs (owner I1; spec 2.1, 6.3,
// 6.4; ENGINE.md "Timing"). Resolves every logical series of CONFIG.series
// from the raw cache, applies the isolated-gap rule, reads ALFRED vintages as
// of a date, answers "what was known at the end of decision month t", checks
// data health and decides the official month.
//
// Timing rule used everywhere: an input of timing group g enters decision
// month t at observation month t − lag(g) (macro 1, market 0, Shiller
// earnings 6; per-input obsLag in the coordinate config wins), and only as
// published by lastDay(t). For ALFRED series (INDPRO, PAYEMS, UNRATE) that
// means the vintage in force on lastDay(t), with observation t − 1 read
// EXPLICITLY (never "the last value the vintage holds": in 1961–63 a few
// vintages already hold observation t, and in shutdown months the vintage may
// end at t − 2, in which case the value is missing). For every other series
// the value known at t is the published value of an observation month ≤
// t − lag (market data and NSA CPI are not revised).
//
// Pure given its inputs (no I/O). Never reads a value after the calendar's
// end D. Two implementation choices the contract leaves open:
// - Daily data (French daily, ^GSPC) enter a month only once that month is
//   complete: for the ^GSPC tail, when the cache was fetched after the month's
//   last day (Yahoo drops bars dated on or after the fetch day, so every day of
//   an earlier month is in); without a manifest entry (synthetic inputs), when
//   the month holds its last weekday or a later date exists. A month in
//   progress therefore never passes for a complete one, and a month ending on
//   a market holiday is not held back.
// - USREC (timing group "reference", a 0/1 indicator) is not gap-filled.

import { CONFIG, coordinate, groupLag, seriesDef, seriesIds, type MemberConfig, type MemberInput, type SeriesDef, type SeriesSegment, type Transform } from "./config.ts";
import { calIndex, MINUS, N_PRIMITIVE, TARGET_INDEX, type Calendar, type DataDepthRow, type DataHealth, type FilledSeries, type OfficialMonth, type ResolvedSeries, type ReturnsBook, type SeriesBook, type SpliceCheck, type StaleInput, type StatePanel } from "./engine-types.ts";
import { sha256 } from "./hash.ts";
import { COORD_IDS } from "./ids.ts";
import { addMonths, lastDay, monthOf } from "./months.ts";
import { addDays, asOf, lastWeekday, zonedDate, type AlfredRow, type RegimeInputs } from "./sources.ts";
import type { CoordId, DailySeries, Month, MonthlySeries, TargetId } from "./types.ts";

// ---------------------------------------------------------------- numeric months (hot paths)

/** "YYYY-MM" → y·12 + (m − 1), unchecked (months.ts validates; this is the fast path). */
function mnum(m: string): number {
  return Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
}

/** Inverse of mnum. */
function mstr(n: number): Month {
  const y = Math.floor(n / 12);
  return `${String(y).padStart(4, "0")}-${String(n - y * 12 + 1).padStart(2, "0")}`;
}

function lagText(lag: number): string {
  return lag === 0 ? "D" : `D${MINUS}${lag}`;
}

// ---------------------------------------------------------------- observation months

/**
 * Observation month of an input at decision month D: D − obsLag. obsLag is the
 * input's config obsLag (coordinates) or, for a bare series id, the lag of its
 * timing group (config timing.groups). Throws for reference series (lag null).
 */
export function observationMonth(seriesId: string, D: Month, obsLag?: number): Month {
  const lag = obsLag ?? groupLag(seriesDef(seriesId).group);
  if (lag === null) throw new Error(`${seriesId} is a reference series: it has no observation lag`);
  return addMonths(D, -lag);
}

/**
 * meta.obsMonths: per coordinate, the distinct observation months of its
 * members' inputs at D, newest first (p_stance → [D, D−1]; v_eq → [D, D−1,
 * D−6]). The Shiller E10 window (D−125..D−6) is represented by D−6.
 */
export function obsMonthsAt(D: Month): Record<CoordId, Month[]> {
  const out = {} as Record<CoordId, Month[]>;
  for (const id of COORD_IDS) {
    const lags = new Set<number>();
    for (const m of coordinate(id).members) for (const inp of m.inputs) lags.add(inp.obsLag);
    out[id] = [...lags].sort((a, b) => a - b).map((lag) => addMonths(D, -lag));
  }
  return out;
}

/**
 * The single observation month printed next to a coordinate (state rows,
 * chips, why lines): D − obsLag of the coordinate's FIRST member's FIRST input
 * (g_lvl → D−1, p_stance → D, v_eq → D). Same rule as the page fixtures.
 */
export function mainObsMonth(coord: CoordId, D: Month): Month {
  return addMonths(D, -coordinate(coord).members[0].inputs[0].obsLag);
}

// ---------------------------------------------------------------- isolated gaps

/**
 * Spec 2.1 / config timing.isolatedGap: a run of at most maxMonths (1) missing
 * months strictly inside the series' finite span is filled by log-linear
 * interpolation of the level (geometric mean of the two neighbours); longer
 * gaps and gaps at either end stay NaN. Guard: if a neighbour is ≤ 0 the fill
 * is linear (no such case is expected in v1 level series; report it if seen).
 * Applies to LEVEL series only (FRED monthly and month-end, ALFRED vintages,
 * Shiller P and E, BoE and Yahoo levels before differencing are NOT filled:
 * returns are never interpolated). filled marks interpolated months.
 */
export function fillIsolatedGaps(s: MonthlySeries): FilledSeries {
  const n = s.values.length;
  const values = s.values.slice();
  const filled = new Uint8Array(n);
  const maxRun = CONFIG.timing.isolatedGap.maxMonths;
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(values[i])) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) return { start: s.start, values, filled, last: null };
  let i = first + 1;
  while (i < last) {
    if (Number.isFinite(values[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < last && !Number.isFinite(values[j])) j++;
    // values[i − 1] and values[j] are finite; months i .. j − 1 are missing.
    const run = j - i;
    if (run <= maxRun) {
      const a = values[i - 1];
      const b = values[j];
      for (let k = 1; k <= run; k++) {
        const w = k / (run + 1);
        values[i + k - 1] = a > 0 && b > 0 ? Math.exp(Math.log(a) + w * (Math.log(b) - Math.log(a))) : a + w * (b - a);
        filled[i + k - 1] = 1;
      }
    }
    i = j;
  }
  return { start: s.start, values, filled, last: mstr(mnum(s.start) + last) };
}

/** knownValue on numeric months; lastKnown = +Infinity reads a filled month unconditionally (inside one ALFRED vintage). */
function known(fs: FilledSeries, base: number, n: number, lastKnown: number): number {
  if (n > lastKnown) return NaN;
  const i = n - base;
  if (i < 0 || i >= fs.values.length) return NaN;
  if (fs.filled[i]) {
    let j = i + 1;
    while (j < fs.values.length && fs.filled[j]) j++;
    if (base + j > lastKnown) return NaN;
  }
  return fs.values[i];
}

/**
 * Value of a filled series at observation month obs as known when the newest
 * published observation month is lastKnownObs: NaN if obs > lastKnownObs; NaN
 * if obs is a filled month and obs + 1 > lastKnownObs (the right neighbour was
 * not yet known, so the gap could not have been filled at the time). This is
 * what makes the gap rule identical in the backtest and live: at decision
 * 2025-11 the Oct-2025 CPI is missing (no Nov print yet), at 2025-12 it is
 * interpolated.
 */
export function knownValue(fs: FilledSeries, obs: Month, lastKnownObs: Month): number {
  return known(fs, mnum(fs.start), mnum(obs), mnum(lastKnownObs));
}

// ---------------------------------------------------------------- ALFRED vintages

/** Memo of asOf() vectors by (series id, date) within one run. Create one per run and pass it down; never share across runs. */
export type VintageCache = Map<string, { series: FilledSeries; pseudo: boolean }>;

/** Earliest rtStart of a row set (the series' first vintage), memoised per array; null when there are no rows. */
const firstVintages = new WeakMap<AlfredRow[], string | null>();

function firstVintageOf(rows: AlfredRow[]): string | null {
  if (firstVintages.has(rows)) return firstVintages.get(rows)!;
  let first: string | null = null;
  for (const r of rows) if (first === null || r.rtStart < first) first = r.rtStart;
  firstVintages.set(rows, first);
  return first;
}

/**
 * The date whose vintage serves the pseudo-real-time months (decision months
 * before a series' first vintage) of a run whose latest date is latestDate
 * (lastDay(D)): "latest" in config timing.realtime.pseudoRealtime is read as
 * the latest vintage that does not reach into the evaluated span, i.e. the
 * vintage in force on lastDay(min(D, evaluatedFrom − 1)) (1971-12-31 for every
 * run with D ≥ 1971-12). The same config block says the pseudo months "only
 * warm up z-scores" and that "every evaluated month (1972 onward) is
 * real-time"; the pseudo values stay in the expanding-frame histories of the
 * evaluated months, so reading them from a vintage published after 1971 (the
 * 1950–55 PAYEMS observations were revised as late as 2019) would let later
 * revisions reach every evaluated month. When the first vintage itself is
 * later than that date, the first vintage serves (the earliest data there
 * are); null when the series has no vintage by latestDate.
 */
export function pseudoVintageDate(rows: AlfredRow[], latestDate: string): string | null {
  const first = firstVintageOf(rows);
  if (first === null || first > latestDate) return null;
  const cutoff = lastDay(addMonths(CONFIG.timing.realtime.evaluatedFrom, -1));
  const date = latestDate < cutoff ? latestDate : cutoff;
  return date >= first ? date : first;
}

/**
 * The vintage of an ALFRED series in force on `date` ("YYYY-MM-DD"), via
 * sources.asOf (indexed, no per-vintage loops), with the isolated-gap rule
 * applied INSIDE that vintage (UNRATE 2025-10 is permanently missing: every
 * vintage that holds 2025-11 interpolates it). Before the series' first
 * vintage the result is pseudo-real-time (config timing.realtime.pseudoRealtime):
 * the vintage in force on pseudoVintageDate(rows, latestDate) (lastDay(min(D,
 * evaluatedFrom − 1))), pseudo = true; the caller still reads observation
 * t − 1, so the lag is the same. Transforms (y/y, changes, prior minimum) must
 * be computed inside the returned vector only: INDPRO is rebased across
 * vintages.
 */
export function vintageAt(rows: AlfredRow[], date: string, latestDate: string, cache?: VintageCache, cacheKey?: string): { series: FilledSeries; pseudo: boolean } {
  const useCache = cache !== undefined && cacheKey !== undefined;
  const key = `${cacheKey}|${date}`;
  if (useCache) {
    const hit = cache.get(key);
    if (hit) return hit;
  }
  const v = asOf(rows, date);
  let out: { series: FilledSeries; pseudo: boolean };
  const pseudoDate = v.values.length > 0 ? null : pseudoVintageDate(rows, latestDate);
  if (pseudoDate === null || pseudoDate <= date) out = { series: fillIsolatedGaps(v), pseudo: false };
  else out = { series: vintageAt(rows, pseudoDate, latestDate, cache, cacheKey).series, pseudo: CONFIG.timing.realtime.pseudoRealtime.flag };
  if (useCache) cache.set(key, out);
  return out;
}

// ---------------------------------------------------------------- series book

const EMPTY_M: MonthlySeries = { start: "1900-01", values: [] };

/** The monthly series cut at month `end` (nothing after D is kept). */
function cutMonthly(s: MonthlySeries, end: Month): MonthlySeries {
  const keep = mnum(end) - mnum(s.start) + 1;
  if (keep >= s.values.length) return s;
  return { start: s.start, values: s.values.slice(0, Math.max(0, keep)) };
}

/** Index of the last finite value, or −1. */
function lastFiniteIndex(values: ArrayLike<number>): number {
  for (let i = values.length - 1; i >= 0; i--) if (Number.isFinite(values[i])) return i;
  return -1;
}

/**
 * When a month of daily data counts as complete (file header): "all" for a
 * source that publishes whole months only (French daily); a fetch time
 * (Yahoo: the month ended before the fetch day); or undefined (synthetic
 * inputs without a manifest: the month holds its last weekday, or a later date
 * exists).
 */
type CompleteRule = "all" | { fetchedAt: string | undefined };

/** Daily data restricted to complete months ≤ end. */
function completeDaily(d: DailySeries, end: Month, rule: CompleteRule): DailySeries {
  const limit = lastDay(end);
  const fetchedDay = rule !== "all" && rule.fetchedAt ? zonedDate(Date.parse(rule.fetchedAt)) : null;
  const lastDate = d.dates.length ? d.dates[d.dates.length - 1] : "";
  const complete = (m: Month): boolean => {
    if (rule === "all") return true;
    if (fetchedDay !== null) return fetchedDay > lastDay(m);
    return lastDate > lastDay(m) || lastDate >= lastWeekday(m);
  };
  const dates: string[] = [];
  const values: number[] = [];
  let month = "";
  let ok = false;
  for (let i = 0; i < d.dates.length; i++) {
    const x = d.dates[i];
    if (x > limit) break;
    const m = x.slice(0, 7);
    if (m !== month) {
      month = m;
      ok = complete(m);
    }
    if (ok && Number.isFinite(d.values[i])) {
      dates.push(x);
      values.push(d.values[i]);
    }
  }
  return { dates, values };
}

/** Close-to-close daily returns of a level series (the first date has none). */
function dailyReturns(levels: DailySeries): DailySeries {
  const dates: string[] = [];
  const values: number[] = [];
  for (let i = 1; i < levels.dates.length; i++) {
    const a = levels.values[i - 1];
    const b = levels.values[i];
    if (a > 0 && Number.isFinite(b)) {
      dates.push(levels.dates[i]);
      values.push(b / a - 1);
    }
  }
  return { dates, values };
}

/** Monthly averages of daily values (every month present in the data; completeness is the caller's job). */
function monthlyAverage(d: DailySeries): MonthlySeries {
  if (!d.dates.length) return EMPTY_M;
  const start = d.dates[0].slice(0, 7);
  const base = mnum(start);
  const sums: number[] = [];
  const counts: number[] = [];
  for (let i = 0; i < d.dates.length; i++) {
    const k = mnum(d.dates[i]) - base;
    while (sums.length <= k) {
      sums.push(0);
      counts.push(0);
    }
    sums[k] += d.values[i];
    counts[k]++;
  }
  return { start, values: sums.map((s, k) => (counts[k] ? s / counts[k] : NaN)) };
}

function fetchedAtOf(inputs: RegimeInputs, item: string): string | undefined {
  return inputs.manifest?.[item]?.fetchedAt;
}

/** A monthly segment source as a MonthlySeries (levels as published). */
function monthlySegment(inputs: RegimeInputs, seg: SeriesSegment, D: Month): MonthlySeries {
  switch (seg.source) {
    case "fred":
      return inputs.fred.monthly[seg.key as keyof RegimeInputs["fred"]["monthly"]] ?? EMPTY_M;
    case "fredDaily":
      return inputs.fred.monthEnd[seg.key as keyof RegimeInputs["fred"]["monthEnd"]] ?? EMPTY_M;
    case "shiller": {
      const s = (inputs.shiller as unknown as Record<string, MonthlySeries | undefined>)[seg.key];
      return s ?? EMPTY_M;
    }
    case "yahooDaily": {
      const d = inputs.yahoo.daily[seg.key as keyof RegimeInputs["yahoo"]["daily"]];
      if (!d) return EMPTY_M;
      if (seg.reduce !== "monthAverage") throw new Error(`unsupported monthly reduce ${seg.reduce} for ${seg.key}`);
      return monthlyAverage(completeDaily(d, D, { fetchedAt: fetchedAtOf(inputs, `yahoo/${seg.key}`) }));
    }
    default:
      throw new Error(`unsupported monthly segment source ${seg.source}`);
  }
}

/** Splice monthly segments in order (to: month or sourceEnd; from: month or afterPrevious), cut at D. */
function spliceMonthly(inputs: RegimeInputs, segs: readonly SeriesSegment[], D: Month): MonthlySeries {
  const dEnd = mnum(D);
  const map = new Map<number, number>();
  let prevEnd = -Infinity;
  for (const seg of segs) {
    const s = monthlySegment(inputs, seg, D);
    const base = mnum(s.start);
    const li = lastFiniteIndex(s.values);
    const from = seg.from === undefined ? -Infinity : seg.from === "afterPrevious" ? prevEnd + 1 : mnum(seg.from);
    const to = seg.to === undefined ? Infinity : seg.to === "sourceEnd" ? (li >= 0 ? base + li : -Infinity) : mnum(seg.to);
    for (let i = 0; i < s.values.length; i++) {
      const n = base + i;
      if (n < from || n > to || n > dEnd) continue;
      map.set(n, s.values[i]);
    }
    prevEnd = Number.isFinite(to) ? to : prevEnd;
  }
  if (!map.size) return EMPTY_M;
  const keys = [...map.keys()].sort((a, b) => a - b);
  const values = new Array<number>(keys[keys.length - 1] - keys[0] + 1).fill(NaN);
  for (const k of keys) values[k - keys[0]] = map.get(k)!;
  return { start: mstr(keys[0]), values };
}

/** DAILY_MKT: French daily total returns through their last day, then ^GSPC close-to-close returns; complete months ≤ D only. */
function spliceDaily(inputs: RegimeInputs, segs: readonly SeriesSegment[], D: Month): { data: DailySeries; tailFrom: string | null } {
  const dates: string[] = [];
  const values: number[] = [];
  let prevLast: string | null = null;
  let tailFrom: string | null = null;
  segs.forEach((seg, k) => {
    let d: DailySeries;
    if (seg.source === "french" && seg.key === "dailyMkt") d = completeDaily(inputs.french.dailyMkt, D, "all");
    else if (seg.source === "yahooDaily" && seg.reduce === "dailyReturn") {
      const lv = inputs.yahoo.daily[seg.key as keyof RegimeInputs["yahoo"]["daily"]];
      d = lv ? completeDaily(dailyReturns(lv), D, { fetchedAt: fetchedAtOf(inputs, `yahoo/${seg.key}`) }) : { dates: [], values: [] };
    } else throw new Error(`unsupported daily segment ${seg.source}/${seg.key}`);
    const after = seg.from === "afterPrevious" ? prevLast : seg.from === undefined ? null : addDays(`${seg.from}-01`, -1);
    for (let i = 0; i < d.dates.length; i++) {
      if (after !== null && d.dates[i] <= after) continue;
      if (seg.to !== undefined && seg.to !== "sourceEnd" && d.dates[i] > lastDay(seg.to)) break;
      if (k > 0 && tailFrom === null) tailFrom = d.dates[i];
      dates.push(d.dates[i]);
      values.push(d.values[i]);
    }
    if (dates.length) prevLast = dates[dates.length - 1];
  });
  return { data: { dates, values }, tailFrom };
}

function lagOf(def: SeriesDef): number | null {
  return groupLag(def.group);
}

/**
 * Resolves every logical series id of CONFIG.series into a ResolvedSeries on
 * the run's calendar (cal.end = D; nothing after D is kept):
 * - fred: inputs.fred.monthly[key], gap-filled.
 * - fredDaily: inputs.fred.monthEnd[key] (last valid observation of complete
 *   months), gap-filled.
 * - alfred: the rows (kind "alfred"), firstVintage = earliest rtStart.
 * - spliced ONE_YEAR: GS1 through segment.to (1961-12), DGS1 month-end from
 *   segment.from; SHILLER_P: Shiller p through its last month (sourceEnd;
 *   partial and estimated months are already excluded by sources.ts), then the
 *   ^GSPC monthly average of daily closes; DAILY_MKT (kind "daily"): French
 *   daily total returns through their last day, then ^GSPC close-to-close
 *   returns; tailFrom = first tail date.
 * - shiller E: inputs.shiller.e (group shillerEarnings, lag 6).
 * - target (RET_EQ, RET_CD, RET_CM): returns.rState of that target (=
 *   rPred, the PREDICTOR copy, blinded and decoupled from the outcome copy in
 *   blind mode; for a target whose splice failed, the ungated copy, blinded
 *   the same way, so the failure does not hold the month), not gap-filled.
 *   Never returns.r (ENGINE.md section 5).
 * The returns book must therefore be built before the series book.
 */
export function resolveSeries(inputs: RegimeInputs, returns: ReturnsBook, cal: Calendar): SeriesBook {
  const D = cal.end;
  const series: Record<string, ResolvedSeries> = {};
  for (const id of seriesIds()) {
    const def = seriesDef(id);
    const lag = lagOf(def);
    const fill = (s: MonthlySeries): FilledSeries => {
      const cut = cutMonthly(s, D);
      if (def.group === "reference") {
        const li = lastFiniteIndex(cut.values);
        return { start: cut.start, values: cut.values.slice(), filled: new Uint8Array(cut.values.length), last: li >= 0 ? mstr(mnum(cut.start) + li) : null };
      }
      return fillIsolatedGaps(cut);
    };
    const monthly = (data: FilledSeries): ResolvedSeries => ({ id, kind: "monthly", lag, release: def.release, vintage: def.vintage, data });
    switch (def.source) {
      case "fred":
      case "fredDaily":
      case "shiller":
        series[id] = monthly(fill(monthlySegment(inputs, { source: def.source, key: def.key!, reduce: def.reduce }, D)));
        break;
      case "alfred": {
        if (lag === null) throw new Error(`${id}: ALFRED series need a lag`);
        const rows = inputs.alfred[def.key as keyof RegimeInputs["alfred"]] ?? [];
        let first: string | null = null;
        for (const r of rows) if (first === null || r.rtStart < first) first = r.rtStart;
        series[id] = { id, kind: "alfred", lag, release: def.release, rows, firstVintage: first };
        break;
      }
      case "spliced": {
        const segs = def.segments ?? [];
        if (segs.some((s) => s.source === "french" || s.reduce === "dailyReturn")) {
          if (lag === null) throw new Error(`${id}: daily series need a lag`);
          const { data, tailFrom } = spliceDaily(inputs, segs, D);
          series[id] = { id, kind: "daily", lag, release: def.release, data, tailFrom };
        } else series[id] = monthly(fill(spliceMonthly(inputs, segs, D)));
        break;
      }
      case "target": {
        const a = TARGET_INDEX[def.key as TargetId];
        if (a === undefined) throw new Error(`${id}: unknown target ${def.key}`);
        const src = (returns.rState ?? returns.rPred)[a];
        const off = mnum(returns.cal.start) - mnum(cal.start);
        const values = new Array<number>(cal.n).fill(NaN);
        for (let i = 0; i < src.length; i++) {
          const t = off + i;
          if (t >= 0 && t < cal.n) values[t] = src[i];
        }
        const li = lastFiniteIndex(values);
        series[id] = monthly({ start: cal.start, values, filled: new Uint8Array(cal.n), last: li >= 0 ? cal.months[li] : null });
        break;
      }
      default:
        throw new Error(`${id}: unsupported series source ${def.source}`);
    }
  }
  return { cal, D, latestDate: lastDay(D), series: Object.freeze(series) };
}

// ---------------------------------------------------------------- member raw values

/** Per DailySeries: month number → [first index, end index) (built once). */
const dailyIndexes = new WeakMap<DailySeries, Map<number, [number, number]>>();

function dailyIndex(d: DailySeries): Map<number, [number, number]> {
  const hit = dailyIndexes.get(d);
  if (hit) return hit;
  const map = new Map<number, [number, number]>();
  let i = 0;
  while (i < d.dates.length) {
    const m = mnum(d.dates[i]);
    let j = i + 1;
    while (j < d.dates.length && mnum(d.dates[j]) === m) j++;
    map.set(m, [i, j]);
    i = j;
  }
  dailyIndexes.set(d, map);
  return map;
}

/** A point reader for one input's series as known at knownAt: get(obs month number). */
type Reader = { get: (n: number) => number; pseudo: boolean; daily: DailySeries | null; lastKnown: number };

function reader(book: SeriesBook, seriesId: string, knownAt: string, cache: VintageCache | undefined): Reader {
  const s = book.series[seriesId];
  if (!s) throw new Error(`series ${seriesId} is not in the book`);
  const date = knownAt > book.latestDate ? book.latestDate : knownAt;
  const lag = s.lag ?? 0;
  const lastKnown = mnum(date) - lag;
  if (s.kind === "alfred") {
    const v = vintageAt(s.rows, date, book.latestDate, cache, seriesId);
    const base = mnum(v.series.start);
    return { get: (n) => known(v.series, base, n, Infinity), pseudo: v.pseudo, daily: null, lastKnown };
  }
  if (s.kind === "daily") return { get: () => NaN, pseudo: false, daily: s.data, lastKnown };
  const fs = s.data;
  const base = mnum(fs.start);
  return { get: (n) => known(fs, base, n, lastKnown), pseudo: false, daily: null, lastKnown };
}

function yoyAt(get: (n: number) => number, n: number, months: number): number {
  return 100 * (get(n) / get(n - months) - 1);
}

/** An input's transform at observation month number n (NaN when any needed observation is missing). */
function transformAt(r: Reader, tr: Transform, n: number): number {
  const get = r.get;
  switch (tr.kind) {
    case "level":
      return get(n);
    case "yoy":
      return yoyAt(get, n, tr.months);
    case "chg":
      return get(n) - get(n - tr.months);
    case "chg_of_yoy":
      return yoyAt(get, n, tr.yoyMonths) - yoyAt(get, n - tr.months, tr.yoyMonths);
    case "level_minus_prior_min": {
      const x = get(n);
      let lo = Infinity;
      for (let k = 1; k <= tr.months; k++) {
        const v = get(n - k);
        if (!Number.isFinite(v)) return NaN;
        if (v < lo) lo = v;
      }
      return x - lo;
    }
    case "mean_of_yoy": {
      let s = 0;
      for (let k = 0; k < tr.months; k++) {
        const v = yoyAt(get, n - k, tr.yoyMonths);
        if (!Number.isFinite(v)) return NaN;
        s += v;
      }
      return s / tr.months;
    }
    case "sum": {
      let s = 0;
      for (let k = 0; k < tr.months; k++) {
        const v = get(n - k);
        if (!Number.isFinite(v)) return NaN;
        s += v;
      }
      return s;
    }
    case "log_realised_vol": {
      if (!r.daily || n > r.lastKnown) return NaN;
      const span = dailyIndex(r.daily).get(n);
      if (!span) return NaN;
      const [a, b] = span;
      let ss = 0;
      for (let i = a; i < b; i++) ss += r.daily.values[i] * r.daily.values[i];
      return Math.log(Math.sqrt((tr.annualisation / (b - a)) * ss));
    }
  }
}

function inputByRole(member: MemberConfig, role: MemberInput["role"]): MemberInput {
  const inp = member.inputs.find((x) => x.role === role);
  if (!inp) throw new Error(`${member.id}: no input with role ${role}`);
  return inp;
}

/**
 * A member's raw (native, unsigned) value at decision month t as known on
 * `knownAt` ("YYYY-MM-DD"; lastDay(t) for the real-time panel, book.latestDate
 * for the latest-vintage panel, a later date for revised axes). Applies each
 * input's transform (config transformKinds) at observation month t − obsLag,
 * then the member's combine (single, difference, excess_cape_yield with E10 =
 * mean over the earningsMonths observation months ending at t − 6 of E_m ·
 * CPI(t − 1)/CPI(m), in t − 1 dollars). For ALFRED inputs every observation
 * the transform touches comes from the one vintage in force on knownAt; for
 * other series an observation is usable only if knownValue() allows it with
 * lastKnownObs = monthOf(knownAt) − lag. log_realised_vol uses the daily
 * returns of observation month t (n = trading days, annualisation from the
 * transform). NaN when any needed observation is missing (fixed composition:
 * nothing is substituted). pseudo = an ALFRED input used a pseudo vintage.
 * knownAt is capped at book.latestDate (nothing after D is read).
 */
export function memberRawAt(book: SeriesBook, member: MemberConfig, t: Month, knownAt: string, cache?: VintageCache): { value: number; pseudo: boolean } {
  const tn = mnum(t);
  let pseudo = false;
  const read = (inp: MemberInput) => {
    const r = reader(book, inp.series, knownAt, cache);
    if (r.pseudo) pseudo = true;
    return r;
  };
  const c = member.combine;
  let value: number;
  if (c.kind === "single") {
    const inp = member.inputs[0];
    value = transformAt(read(inp), inp.transform, tn - inp.obsLag);
  } else if (c.kind === "difference") {
    const [a, b] = member.inputs;
    value = transformAt(read(a), a.transform, tn - a.obsLag) - transformAt(read(b), b.transform, tn - b.obsLag);
  } else {
    const price = inputByRole(member, "price");
    const earn = inputByRole(member, "earnings");
    const defl = inputByRole(member, "deflator");
    const yld = inputByRole(member, "yield");
    const infl = inputByRole(member, "inflation");
    const P = transformAt(read(price), price.transform, tn - price.obsLag);
    const eR = read(earn);
    const cR = read(defl);
    const cpiNow = transformAt(cR, defl.transform, tn - defl.obsLag);
    const end = tn - earn.obsLag;
    let s = 0;
    for (let k = 0; k < c.earningsMonths; k++) {
      const m = end - k;
      const v = (eR.get(m) * cpiNow) / cR.get(m);
      if (!Number.isFinite(v)) {
        s = NaN;
        break;
      }
      s += v;
    }
    const e10 = s / c.earningsMonths;
    const y = transformAt(read(yld), yld.transform, tn - yld.obsLag);
    const pi = transformAt(read(infl), infl.transform, tn - infl.obsLag);
    value = (c.scale * e10) / P - (y - pi);
  }
  return { value: Number.isFinite(value) ? value : NaN, pseudo };
}

// ---------------------------------------------------------------- splices of state inputs

function correlation(a: readonly number[], b: readonly number[]): { corr: number; sdDiff: number } {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  let md = 0;
  for (let i = 0; i < n; i++) md += a[i] - b[i];
  md /= n;
  let sdd = 0;
  for (let i = 0; i < n; i++) {
    saa += (a[i] - ma) * (a[i] - ma);
    sbb += (b[i] - mb) * (b[i] - mb);
    sab += (a[i] - ma) * (b[i] - mb);
    const d = a[i] - b[i] - md;
    sdd += d * d;
  }
  return { corr: sab / Math.sqrt(saa * sbb), sdDiff: n > 1 ? Math.sqrt(sdd / (n - 1)) : NaN };
}

/**
 * config stateSplices: s_vol_daily (French daily vs ^GSPC daily returns over
 * the overlap, correlation of daily returns) and v_eq_price (Shiller P vs the
 * ^GSPC monthly average of daily closes, correlation of monthly log changes).
 * overlap end "sourceEnd" = the academic leg's last month. teAnnPct = sd of the
 * difference annualised (√252 daily, √12 monthly) in %. pass = corr ≥ minCorr;
 * a failed check makes s_vol (or v_eq) stale at D (fail closed). Uses real
 * data in every mode (data health, not a return forecast). The overlap end is
 * capped at the calendar's end; a check whose overlap is empty there (the tail
 * cannot have served any month yet) is omitted.
 */
export function stateSpliceChecks(inputs: RegimeInputs, cal: Calendar): SpliceCheck[] {
  const out: SpliceCheck[] = [];
  const gspc = inputs.yahoo.daily["^GSPC"];
  const gspcFetched = fetchedAtOf(inputs, "yahoo/^GSPC");
  for (const sp of CONFIG.stateSplices.list) {
    const def = seriesDef(sp.series);
    const segs = def.segments ?? [];
    const tailSeg = segs[segs.length - 1];
    const from = sp.overlap[0];
    if (sp.series === "DAILY_MKT") {
      const fr = inputs.french.dailyMkt;
      const lastFr = fr.dates.length ? fr.dates[fr.dates.length - 1].slice(0, 7) : null;
      const endM = sp.overlap[1] === "sourceEnd" ? lastFr : sp.overlap[1];
      if (!endM || !gspc) continue;
      const to = endM > cal.end ? cal.end : endM;
      if (to < from) continue;
      const tail = completeDaily(dailyReturns(gspc), to, { fetchedAt: gspcFetched });
      const byDate = new Map<string, number>();
      for (let i = 0; i < tail.dates.length; i++) byDate.set(tail.dates[i], tail.values[i]);
      const a: number[] = [];
      const b: number[] = [];
      const lo = `${from}-01`;
      const hi = lastDay(to);
      for (let i = 0; i < fr.dates.length; i++) {
        const d = fr.dates[i];
        if (d < lo || d > hi) continue;
        const v = byDate.get(d);
        if (v !== undefined && Number.isFinite(fr.values[i]) && Number.isFinite(v)) {
          a.push(fr.values[i]);
          b.push(v);
        }
      }
      if (a.length < 3) continue;
      const { corr, sdDiff } = correlation(a, b);
      out.push({ id: sp.id, target: null, academic: "French daily Mkt (Mkt" + MINUS + "RF + RF)", tail: `${tailSeg?.key ?? "^GSPC"} daily close-to-close`, overlap: [from, to], corr, minCorr: sp.minCorr, teAnnPct: sdDiff * Math.sqrt(252) * 100, pass: corr >= sp.minCorr, n: a.length });
    } else if (sp.series === "SHILLER_P") {
      const p = inputs.shiller.p;
      const li = lastFiniteIndex(p.values);
      const endM = sp.overlap[1] === "sourceEnd" ? (li >= 0 ? mstr(mnum(p.start) + li) : null) : sp.overlap[1];
      if (!endM || !gspc) continue;
      const to = endM > cal.end ? cal.end : endM;
      if (to < from) continue;
      const avg = monthlyAverage(completeDaily(gspc, to, { fetchedAt: gspcFetched }));
      const pb = mnum(p.start);
      const ab = mnum(avg.start);
      const at = (s: MonthlySeries, base: number, n: number) => {
        const i = n - base;
        return i >= 0 && i < s.values.length ? s.values[i] : NaN;
      };
      const a: number[] = [];
      const b: number[] = [];
      for (let n = mnum(from); n <= mnum(to); n++) {
        const x = Math.log(at(p, pb, n) / at(p, pb, n - 1));
        const y = Math.log(at(avg, ab, n) / at(avg, ab, n - 1));
        if (Number.isFinite(x) && Number.isFinite(y)) {
          a.push(x);
          b.push(y);
        }
      }
      if (a.length < 3) continue;
      const { corr, sdDiff } = correlation(a, b);
      out.push({ id: sp.id, target: null, academic: "Shiller P (monthly average)", tail: `${tailSeg?.key ?? "^GSPC"} monthly average of daily closes`, overlap: [from, to], corr, minCorr: sp.minCorr, teAnnPct: sdDiff * Math.sqrt(12) * 100, pass: corr >= sp.minCorr, n: a.length });
    } else throw new Error(`unsupported state splice series ${sp.series}`);
  }
  return out;
}

// ---------------------------------------------------------------- data health and the official month

/** Value of a series at observation month obs as known on the book's latest date, and its last known observation month. */
function presence(book: SeriesBook, seriesId: string, obs: Month): { ok: boolean; last: Month | null } {
  const s = book.series[seriesId];
  if (!s) return { ok: false, last: null };
  if (s.kind === "daily") {
    const lastKnown = mnum(book.latestDate) - s.lag;
    const idx = dailyIndex(s.data);
    let last: Month | null = null;
    for (let i = s.data.dates.length - 1; i >= 0; i--) {
      if (mnum(s.data.dates[i]) <= lastKnown) {
        last = s.data.dates[i].slice(0, 7);
        break;
      }
    }
    return { ok: idx.has(mnum(obs)) && mnum(obs) <= lastKnown, last };
  }
  const r = reader(book, seriesId, book.latestDate, undefined);
  const ok = Number.isFinite(r.get(mnum(obs)));
  let last: Month | null = null;
  const lo = s.kind === "alfred" ? -Infinity : mnum(s.data.start);
  const hi = Math.min(r.lastKnown, s.kind === "alfred" ? r.lastKnown : mnum(s.data.start) + s.data.values.length - 1);
  if (s.kind === "alfred") {
    const v = vintageAt(s.rows, book.latestDate, book.latestDate);
    last = v.series.last;
  } else {
    for (let n = hi; n >= lo; n--) {
      if (Number.isFinite(r.get(n))) {
        last = mstr(n);
        break;
      }
    }
  }
  return { ok, last };
}

/** Coordinates whose members read a series. */
function coordsUsing(seriesId: string): CoordId[] {
  return COORD_IDS.filter((c) => coordinate(c).members.some((m) => m.inputs.some((i) => i.series === seriesId)));
}

/**
 * Data health at D (spec 2.1, 5.6, 6.4): a coordinate is ok when its z at D is
 * finite and none of its inputs' state splices failed; an input is stale when
 * its value at its expected observation month (D − obsLag) is missing; core =
 * it feeds a coordinate. A target is ok when its return at D is finite (tails
 * are mandatory for TR), none of its splices failed (returns.stale is null)
 * and every coordinate its sign vector uses is ok; EQ_DUR needs both legs.
 * official = all 14 coordinates ok and returns.availableAtD for every
 * primitive target (the legs have data through D). A FAILED target splice is
 * not a hold: the target is stale (targetsOk false, no tilt, no call) and the
 * month still advances (config targets._doc; a persistent overlap failure
 * would otherwise hold the page indefinitely). Also reports config
 * firstStateMonth against the emergent first finite month of each coordinate
 * (informational).
 *
 * Stale entries: core inputs of the coordinates (id = series id); a
 * coordinate that is missing at D although every input is present at its
 * observation month (an earlier observation a transform needs is missing;
 * id = coordinate id); a failed state splice (id = splice id); non-core
 * inputs of the macro-outcome benchmarks and pricing context series; a
 * failed target splice (id = splice id, last = the target's last month with a
 * return); and other targets whose own data fail (id = "<target> return").
 */
export function dataHealth(book: SeriesBook, panel: StatePanel, returns: ReturnsBook, stateSplices: SpliceCheck[]): DataHealth {
  const D = book.D;
  const tD = calIndex(panel.cal, D);
  if (tD < 0) throw new Error(`panel calendar does not reach ${D}`);
  const stale: StaleInput[] = [];
  const staleKey = new Map<string, StaleInput>();
  const addStale = (id: string, expected: Month, last: Month | null, core: boolean, affects: (CoordId | TargetId)[]) => {
    const key = `${id}|${expected}`;
    const hit = staleKey.get(key);
    if (hit) {
      for (const a of affects) if (!hit.affects.includes(a)) hit.affects.push(a);
      hit.core = hit.core || core;
      return;
    }
    const s: StaleInput = { id, expected, last, core, affects: [...affects] };
    staleKey.set(key, s);
    stale.push(s);
  };

  // State splices: series → failed checks.
  const failedSeries = new Set<string>();
  for (const sp of CONFIG.stateSplices.list) {
    const chk = stateSplices.find((c) => c.id === sp.id);
    if (chk && !chk.pass) {
      failedSeries.add(sp.series);
      addStale(sp.id, D, null, true, coordsUsing(sp.series));
    }
  }

  const coordsOk = {} as Record<CoordId, boolean>;
  for (const c of COORD_IDS) {
    let inputsPresent = true;
    let spliceFailed = false;
    for (const m of coordinate(c).members) {
      for (const inp of m.inputs) {
        if (failedSeries.has(inp.series)) spliceFailed = true;
        const expected = addMonths(D, -inp.obsLag);
        const p = presence(book, inp.series, expected);
        if (!p.ok) {
          inputsPresent = false;
          addStale(inp.series, expected, p.last, true, [c]);
        }
      }
    }
    const zOk = Number.isFinite(panel.z[c][tD]);
    coordsOk[c] = zOk && !spliceFailed;
    if (!zOk && inputsPresent) {
      const z = panel.z[c];
      const li = lastFiniteIndex(z);
      addStale(c, mainObsMonth(c, D), li >= 0 ? mainObsMonth(c, panel.cal.months[li]) : null, true, [c]);
    }
  }

  // Non-core inputs: macro-outcome benchmark series and pricing context series.
  const extra = new Map<string, number>();
  for (const o of CONFIG.macroOutcomes.outcomes) {
    for (const term of o.benchmark) {
      if (term.term === "series") extra.set(term.series, term.obsLag);
      if (term.term === "spread") {
        extra.set(term.a, term.obsLag);
        extra.set(term.b, term.obsLag);
      }
    }
  }
  for (const row of CONFIG.pricing.rows) {
    for (const ctx of row.context) {
      const ids = "spread" in ctx ? ctx.spread : [ctx.series];
      for (const sid of ids) {
        const lag = groupLag(seriesDef(sid).group);
        if (lag !== null && !extra.has(sid)) extra.set(sid, lag);
      }
    }
  }
  for (const [sid, lag] of extra) {
    if (coordsUsing(sid).length) continue;
    const expected = addMonths(D, -lag);
    const p = presence(book, sid, expected);
    if (!p.ok) addStale(sid, expected, p.last, false, []);
  }

  const targetsOk = {} as Record<TargetId, boolean>;
  for (const t of CONFIG.targets.list) {
    if (t.derived) continue;
    const a = TARGET_INDEX[t.id];
    const r = returns.r[a];
    const rOk = Number.isFinite(r[tD]) && returns.stale[a] === null;
    let used = true;
    if (t.signs) {
      const types = CONFIG.targets.signOrder;
      types.forEach((type, k) => {
        if (!t.signs![k]) return;
        const coord = type === "G" ? "g_mom" : type === "I" ? "i_mom" : type === "P" ? "p_mom" : type === "V" ? t.vCoord : null;
        if (coord && !coordsOk[coord]) used = false;
      });
    }
    targetsOk[t.id] = rOk && used;
    if (!rOk) {
      const li = lastFiniteIndex(r);
      const last = li >= 0 ? panel.cal.months[li] : null;
      // A failed splice is named by its id (reviewer fix CONF-1: "<target> return" with the last academic month read as a late source).
      const reason = returns.stale[a] ?? "";
      const failed = t.splices.filter((sp) => reason.startsWith(`splice ${sp.id} `) || reason.startsWith(`splice ${sp.id}:`));
      if (failed.length) for (const sp of failed) addStale(sp.id, D, last, false, [t.id]);
      else addStale(`${t.id} return`, D, last, false, [t.id]);
    }
  }
  for (const t of CONFIG.targets.list) {
    if (!t.derived) continue;
    targetsOk[t.id] = targetsOk[t.derived.long] && targetsOk[t.derived.short];
  }

  let official = COORD_IDS.every((c) => coordsOk[c]);
  for (let a = 0; a < N_PRIMITIVE; a++) if (!returns.availableAtD[a]) official = false;

  const firstStateMonths = COORD_IDS.map((c) => {
    const z = panel.z[c];
    let first = -1;
    for (let i = 0; i < z.length; i++)
      if (Number.isFinite(z[i])) {
        first = i;
        break;
      }
    return { coord: c, config: coordinate(c).firstStateMonth, actual: first >= 0 ? panel.cal.months[first] : null };
  });

  return { D, coordsOk, targetsOk, stale, stateSplices, firstStateMonths, official };
}

/** What determineOfficialMonth needs built at a candidate month (supplied by the build, so this module stays independent of state.ts and returns.ts). */
export type CandidateBuild = { book: SeriesBook; panel: StatePanel; returns: ReturnsBook; stateSplices: SpliceCheck[] };

/** How far a first run (no previous official month) may step back. Not a model parameter (ENGINE.md section 9). */
const FIRST_RUN_STEPS = 12;

/**
 * Spec 2.1 and config timing.official. candidate = the month before runDate's
 * month (run 2026-12-21 → 2026-11). Builds the candidate (build(candidate))
 * and checks dataHealth. official → decisionMonth = candidate, held = false.
 * Otherwise held = true and decisionMonth = previous (the committed
 * regime-now meta.decisionMonth), whose outputs the build keeps unchanged
 * apart from meta.officialHeld / staleInputs. With no previous official month
 * (first run) it steps back one month at a time, at most 12, to the latest
 * official month; if none, it throws (nothing is written). A first run that
 * steps back has no previous output to keep, so it returns held = false with
 * the stepped-back month's health (the build writes that month in full) and
 * candidateHealth = the candidate's failing health, so regime-now.json can
 * say the month is held and list what is missing (reviewer fix R8).
 */
export function determineOfficialMonth(args: { runDate: string; previous: Month | null; build: (D: Month) => CandidateBuild }): OfficialMonth {
  const candidate = addMonths(monthOf(args.runDate), -1);
  const health = (D: Month): DataHealth => {
    const b = args.build(D);
    return dataHealth(b.book, b.panel, b.returns, b.stateSplices);
  };
  const h = health(candidate);
  if (h.official) return { candidate, decisionMonth: candidate, held: false, health: h, previous: args.previous };
  if (args.previous !== null) return { candidate, decisionMonth: args.previous, held: true, health: h, previous: args.previous };
  for (let k = 1; k <= FIRST_RUN_STEPS; k++) {
    const D = addMonths(candidate, -k);
    const hk = health(D);
    if (hk.official) return { candidate, decisionMonth: D, held: false, health: hk, previous: null, candidateHealth: h };
  }
  const why = h.stale.map((s) => `${s.id} (expected ${s.expected}, last ${s.last ?? "never"})`).join("; ");
  throw new Error(`no official month within ${FIRST_RUN_STEPS} months before ${candidate}; missing at ${candidate}: ${why || "see data health"}`);
}

/** meta.marketsAsOf: the last trading day of D ("YYYY-MM-DD"): the last DAILY_MKT date in D (French daily or the ^GSPC tail). Falls back to the last date before D, then lastDay(D). */
export function marketsAsOf(book: SeriesBook): string {
  const s = Object.values(book.series).find((x) => x.kind === "daily");
  if (!s || s.kind !== "daily") return book.latestDate;
  const d = s.data.dates;
  for (let i = d.length - 1; i >= 0; i--) if (d[i] <= book.latestDate) return d[i];
  return book.latestDate;
}

/**
 * meta.nextOfficialUpdate ("YYYY-MM-DD"): the first day after lastDay(D + 1),
 * i.e. the earliest daily run at which month D + 1 can become official (its
 * month-end market data exist; macro observation D is released during D + 1).
 */
export function nextOfficialUpdate(D: Month): string {
  return addDays(lastDay(addMonths(D, 1)), 1);
}

/**
 * record.dataDepth: one row per input series a coordinate, target or outcome
 * uses: first month with a finite value, lag text ("D", "D−1", "D−6"; U+2212),
 * vintage ("alfred" for INDPRO/PAYEMS/UNRATE, "nsa-unrevised" for CPI,
 * "market" otherwise; "pseudo" rows for the ALFRED series' pseudo-real-time
 * span, first = first pseudo decision month).
 *
 * Every logical series of CONFIG.series is listed, in config order. For an
 * ALFRED series, the "alfred" row's first month is the first decision month
 * read from a real vintage (the month of the first vintage); its "pseudo" row
 * (only when such months exist) starts at the first decision month a member
 * read pseudo-real-time with a finite value. USREC (reference) has lag text
 * "reference".
 */
export function dataDepth(book: SeriesBook, panel: StatePanel): DataDepthRow[] {
  const rows: DataDepthRow[] = [];
  for (const id of seriesIds()) {
    const s = book.series[id];
    if (!s) continue;
    const lag = s.lag;
    const lagStr = lag === null ? "reference" : lagText(lag);
    if (s.kind === "alfred") {
      let firstPseudo = -1;
      for (const c of COORD_IDS) {
        for (const mp of panel.members[c]) {
          const cfg = coordinate(c).members.find((m) => m.id === mp.id);
          if (!cfg || !cfg.inputs.some((i) => i.series === id)) continue;
          for (let t = 0; t < mp.pseudo.length; t++) {
            if (mp.pseudo[t] && Number.isFinite(mp.raw[t])) {
              if (firstPseudo < 0 || t < firstPseudo) firstPseudo = t;
              break;
            }
          }
        }
      }
      if (firstPseudo >= 0) rows.push({ input: id, first: panel.cal.months[firstPseudo], lag: lagStr, vintage: "pseudo" });
      if (s.firstVintage) rows.push({ input: id, first: monthOf(s.firstVintage), lag: lagStr, vintage: "alfred" });
      continue;
    }
    let first: Month | null = null;
    if (s.kind === "daily") first = s.data.dates.length ? s.data.dates[0].slice(0, 7) : null;
    else {
      const v = s.data.values;
      for (let i = 0; i < v.length; i++)
        if (Number.isFinite(v[i])) {
          first = mstr(mnum(s.data.start) + i);
          break;
        }
    }
    if (!first) continue;
    const vintage = s.kind === "monthly" ? s.vintage : "market";
    rows.push({ input: id, first, lag: lagStr, vintage: vintage === "alfred" ? "alfred" : vintage });
  }
  return rows;
}

const MONTH_LIKE = /^\d{4}-\d{2}/;

/**
 * record.meta.inputsSha256 and the input part of the skip key: SHA-256
 * (hash.ts) of the inputs AS A RUN AT DECISION MONTH D CAN USE THEM (reviewer
 * fix R4), so a new daily bar, a refetch or a revision dated after lastDay(D)
 * leaves the hash, and the build's skip, unchanged. The digest walks the whole
 * RegimeInputs object (sorted keys, so a new field is covered by default):
 * - a monthly series {start, values}: the values through month D, plus a
 *   flag for any finite value after D (spliceMonthly's "sourceEnd" reads the
 *   last finite month);
 * - a daily series {dates, values}: the entries dated ≤ lastDay(D), plus a
 *   flag for any later date (sources.monthEnd and completeDaily treat a month
 *   as complete when a later date exists);
 * - ALFRED rows: those with rtStart ≤ lastDay(D) (the only vintages the run
 *   reads: knownAt is capped at book.latestDate), sorted by observation and
 *   rtStart (sources.asOf sorts them the same way), with an rtEnd after
 *   lastDay(D) written as open;
 * - manifest: per item only the fetch day, written as "after" when it is
 *   after lastDay(D) (completeDaily compares it with month ends ≤ D); the
 *   file sha256 values are left out (they cover data after D);
 * - arrays of month or date strings (Shiller's excluded months): entries ≤ D;
 *   Shiller's free-text notes are left out (nothing reads them); missing
 *   items, sorted.
 * Fetch times inside D, values, revisions and vintages up to lastDay(D) all
 * change the hash; nothing dated later does.
 */
export function inputsSha256(inputs: RegimeInputs, D: Month): string {
  const end = lastDay(D);
  const dEnd = mnum(D);
  const lines: string[] = [`D ${D}`];
  const num = (v: unknown): string => (typeof v === "number" && Number.isFinite(v) ? String(v) : "NaN");
  const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
  const walk = (v: unknown, p: string): void => {
    if (Array.isArray(v)) {
      if (v.length > 0 && isObj(v[0]) && typeof v[0].rtStart === "string") {
        const rows = (v as AlfredRow[]).filter((r) => r.rtStart <= end).map((r) => `${r.obs} ${r.rtStart} ${r.rtEnd > end ? "open" : r.rtEnd} ${num(r.value)}`);
        rows.sort();
        lines.push(`${p} alfred ${rows.length}`, ...rows);
        return;
      }
      const kept = v.filter((x) => !(typeof x === "string" && MONTH_LIKE.test(x) && x.slice(0, 7) > D));
      lines.push(`${p} [${kept.map((x) => (typeof x === "number" ? num(x) : JSON.stringify(x))).join(",")}]`);
      return;
    }
    if (!isObj(v)) {
      lines.push(`${p} ${typeof v === "number" ? num(v) : JSON.stringify(v ?? null)}`);
      return;
    }
    if (typeof v.start === "string" && Array.isArray(v.values)) {
      const values = v.values as number[];
      const keep = Math.max(0, Math.min(values.length, dEnd - mnum(v.start) + 1));
      let after = false;
      for (let i = keep; i < values.length && !after; i++) after = Number.isFinite(values[i]);
      lines.push(`${p} monthly ${keep > 0 ? v.start : "-"} after=${after ? 1 : 0} ${values.slice(0, keep).map(num).join(",")}`);
      return;
    }
    if (Array.isArray(v.dates) && Array.isArray(v.values)) {
      const dates = v.dates as string[];
      const values = v.values as number[];
      let k = 0;
      while (k < dates.length && dates[k] <= end) k++;
      const out: string[] = [];
      for (let i = 0; i < k; i++) out.push(`${dates[i]}=${num(values[i])}`);
      lines.push(`${p} daily after=${k < dates.length ? 1 : 0} ${out.join(",")}`);
      return;
    }
    for (const key of Object.keys(v).sort()) {
      const child = `${p}.${key}`;
      if (child === ".manifest") {
        const m = v[key] as RegimeInputs["manifest"];
        for (const item of Object.keys(m).sort()) {
          const at = m[item].fetchedAt;
          const day = typeof at === "string" && Number.isFinite(Date.parse(at)) ? zonedDate(Date.parse(at)) : "unknown";
          lines.push(`.manifest.${item} fetched ${day > end ? "after" : day}`);
        }
      } else if (child === ".missing") lines.push(`.missing [${[...(v[key] as string[])].sort().join(",")}]`);
      else if (child === ".shiller.notes") continue;
      else walk(v[key], child);
    }
  };
  walk(inputs, "");
  return sha256(lines.join("\n"));
}
