// The 14-coordinate state vector (owner I1; spec 2.1–2.2, config
// "coordinates" and "robustZ"). Builds every member's raw value at every
// decision month from the series book (realtime.memberRawAt), robust-z-scores
// it on the coordinate's frame against its own history, and averages member z
// into coordinate z. Also: the revised axes the measurement model needs, the
// state rows of regime-now, and native-unit readings and moves.
//
// STATE ONLY: nothing here reads a target outcome. (RET_EQ, RET_CD and RET_CM
// enter m_growth and m_infl as trailing 6-month sums through D; in blind mode
// they are the blinded series, as everything else reads them.)
//
// Robust z (config robustZ): z_m(t) = clip((x(t) − median(H)) / (1.4826 ·
// MAD(H)), −3, 3), x = sign·raw, H = the member's own history of x as computed
// at each past decision month (real-time panel: each as known at its own
// lastDay; latest panel: each as known at lastDay(D)), INCLUDING t:
// - expanding frame: decision months from max(robustZ.expanding.start, the
//   member's first finite month) to t;
// - trailing120 frame: decision months t − window + 1 .. t;
// - at least coordinate.minCount finite values (120 for valuation), else NaN.
// Coordinate z = plain mean of member z (missing if any member is missing;
// never re-standardised). config firstStateMonth values are informational:
// the first finite month is whatever these rules give (realtime.dataHealth
// reports differences).
//
// Truncation: every value at t depends only on data as known at lastDay(t)
// (real-time panel) and on x at months ≤ t, so a run with D = T reproduces the
// values of a later run bit for bit for every T ≥ evaluatedFrom − 1 (1971-12).
// Decision months before an ALFRED series' first vintage are pseudo-real-time
// (timing.realtime.pseudoRealtime): they read the vintage in force on
// lastDay(min(D, evaluatedFrom − 1)) (realtime.pseudoVintageDate), so revisions
// published after 1971 never reach those warm-up values, nor through H the z
// of any evaluated month. Runs with D < 1971-12 read lastDay(D) and may differ
// from later runs in those warm-up months only. Nothing after D is ever read.

import { CONFIG, coordinate, seriesDef, type Frame } from "./config.ts";
import { calIndex, fmtNum, fmtSigned, MINUS, nanVec, type MemberPanel, type NativeMove, type NativeReading, type RegimeAxis, type SeriesBook, type StatePanel, type Vec } from "./engine-types.ts";
import { COORD_BLOCK, COORD_IDS, REGIME_AXES } from "./ids.ts";
import { lastDay, monthOf } from "./months.ts";
import { mainObsMonth, memberRawAt, type VintageCache } from "./realtime.ts";
import { nextRelease } from "./release-calendar.ts";
import type { StateRow } from "./schema.ts";
import type { CoordId, Month } from "./types.ts";

export type BuildPanelOptions = {
  /**
   * "realtime": month t as known at lastDay(t) (ALFRED vintage in force then;
   * pseudo-real-time before a series' first vintage); the official record.
   * "latest": every month as known at book.latestDate (lastDay(D)): the
   * latest-vintage panel for the hindsight ribbon and the real-time vs revised
   * re-run. Same lags in both.
   */
  vintage: "realtime" | "latest";
  /** Coordinates to also z-score on the expanding frame into panel.alt (config regimes.frameSensitivity.coords); realtime panel only. */
  altFrameCoords?: readonly CoordId[];
  cache?: VintageCache;
};

/** First calendar index the expanding frame may use for a signed raw vector: max(robustZ.expanding.start, first finite month). */
function expandingStart(cal: StatePanel["cal"], x: Vec): number {
  const s = CONFIG.robustZ.expanding.start;
  let from = s <= cal.start ? 0 : s > cal.end ? cal.n : calIndex(cal, s);
  while (from < x.length && !Number.isFinite(x[from])) from++;
  return from;
}

/**
 * The state panel over book.cal. Raw values are computed for every decision
 * month of the calendar for which data exist (members may start before 1950:
 * the trailing frame uses whatever history exists; the expanding frame starts
 * at robustZ.expanding.start). Budget: ≤ 2 s per panel for ~25 members × ~900
 * months (sort-based median/MAD is fine; an incremental sorted window is
 * faster).
 */
export function buildPanel(book: SeriesBook, opts: BuildPanelOptions): StatePanel {
  const cal = book.cal;
  const n = cal.n;
  const cache: VintageCache = opts.cache ?? new Map();
  const knownAt = opts.vintage === "realtime" ? cal.months.map((m) => lastDay(m)) : new Array<string>(n).fill(book.latestDate);
  const z = {} as Record<CoordId, Vec>;
  const members = {} as Record<CoordId, MemberPanel[]>;
  const alt: Partial<Record<CoordId, Vec>> = {};
  const altSet = new Set(opts.vintage === "realtime" ? (opts.altFrameCoords ?? []) : []);
  const pseudoAny = new Uint8Array(n);

  for (const c of COORD_IDS) {
    const cfg = coordinate(c);
    const list: MemberPanel[] = [];
    const altZ: Vec[] = [];
    for (const m of cfg.members) {
      const raw = nanVec(n);
      const pseudo = new Uint8Array(n);
      for (let t = 0; t < n; t++) {
        const r = memberRawAt(book, m, cal.months[t], knownAt[t], cache);
        raw[t] = r.value;
        if (r.pseudo) {
          pseudo[t] = 1;
          pseudoAny[t] = 1;
        }
      }
      const x = new Float64Array(n);
      for (let t = 0; t < n; t++) x[t] = m.sign * raw[t];
      const start = expandingStart(cal, x);
      const rz = robustZSeries(x, cfg.frame, start, cfg.minCount);
      list.push({ coord: c, id: m.id, label: m.label, sign: m.sign, unit: m.unit, raw, med: rz.med, scale: rz.scale, z: rz.z, pseudo, releases: m.inputs.map((i) => seriesDef(i.series).release) });
      if (altSet.has(c)) altZ.push(robustZSeries(x, "expanding", start, cfg.minCount).z);
    }
    members[c] = list;
    z[c] = meanOfMembers(list.map((p) => p.z), n);
    if (altSet.has(c)) alt[c] = meanOfMembers(altZ, n);
  }

  const full = new Uint8Array(n);
  let firstFull = -1;
  for (let t = 0; t < n; t++) {
    let ok = true;
    for (const c of COORD_IDS) {
      if (!Number.isFinite(z[c][t])) {
        ok = false;
        break;
      }
    }
    if (ok) {
      full[t] = 1;
      if (firstFull < 0) firstFull = t;
    }
  }
  return { cal, vintage: opts.vintage, z, members, full, firstFull, pseudo: pseudoAny, alt };
}

/** Plain mean of member z; NaN at t if any member is NaN (fixed composition). */
function meanOfMembers(zs: readonly Vec[], n: number): Vec {
  const out = nanVec(n);
  for (let t = 0; t < n; t++) {
    let s = 0;
    let ok = true;
    for (const v of zs) {
      const x = v[t];
      if (!Number.isFinite(x)) {
        ok = false;
        break;
      }
      s += x;
    }
    if (ok && zs.length) out[t] = s / zs.length;
  }
  return out;
}

/** Index of the first element ≥ v in a sorted array. */
function lowerBound(a: readonly number[], v: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Median of a sorted array (the linalg.median rule: mean of the two middle values when even). */
function sortedMedian(s: readonly number[]): number {
  const n = s.length;
  const h = n >> 1;
  return n % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

/**
 * MAD of a sorted array about its median m: the median of |s − m|, taken by
 * merging the deviations outward from m (they are increasing on both sides),
 * so the k-th smallest deviation is exactly the value linalg.mad sorts to
 * position k (bit-identical).
 */
function sortedMad(s: readonly number[], m: number): number {
  const n = s.length;
  const h = n >> 1;
  const need = h; // the middle deviation (odd n) or the upper of the two middle ones (even n)
  let r = lowerBound(s, m);
  let l = r - 1;
  let prev = NaN;
  for (let k = 0; k <= need; k++) {
    const dl = l >= 0 ? Math.abs(s[l] - m) : Infinity;
    const dr = r < n ? Math.abs(s[r] - m) : Infinity;
    let d: number;
    if (dl <= dr) {
      d = dl;
      l--;
    } else {
      d = dr;
      r++;
    }
    if (k === need) return n % 2 ? d : (prev + d) / 2;
    prev = d;
  }
  return NaN;
}

/**
 * Robust z of a signed raw vector on a frame: returns z and the reference
 * statistics (med, scale = madScale·MAD) used at each t. startIdx = first
 * index the expanding history may use (ignored by trailing120). Pure; the
 * one-sided property (changing x after t leaves z, med and scale at t
 * unchanged) is a unit test.
 *
 * med and scale are defined at every t whose history holds at least minCount
 * finite values, even where x(t) itself is missing (revised axes use them);
 * z is NaN there, and where scale is 0.
 */
export function robustZSeries(x: Vec, frame: Frame, startIdx: number, minCount: number): { z: Vec; med: Vec; scale: Vec } {
  const n = x.length;
  const z = nanVec(n);
  const med = nanVec(n);
  const scale = nanVec(n);
  const { clip, madScale } = CONFIG.robustZ;
  const W = CONFIG.robustZ.trailing.window;
  const trailing = frame === "trailing120";
  const from = trailing ? 0 : Math.max(0, startIdx);
  const need = Math.max(1, minCount);
  const s: number[] = [];
  for (let t = from; t < n; t++) {
    const v = x[t];
    if (Number.isFinite(v)) s.splice(lowerBound(s, v), 0, v);
    if (trailing && t - W >= 0) {
      const old = x[t - W];
      if (Number.isFinite(old)) s.splice(lowerBound(s, old), 1);
    }
    if (s.length < need) continue;
    const m = sortedMedian(s);
    const d = madScale * sortedMad(s, m);
    med[t] = m;
    scale[t] = d;
    if (Number.isFinite(v) && d > 0) {
      const q = (v - m) / d;
      z[t] = q > clip ? clip : q < -clip ? -clip : q;
    }
  }
  return { z, med, scale };
}

/** z of a raw value against a member's reference statistics at t (clipped; NaN when undefined). */
function zAgainst(mp: MemberPanel, raw: number, t: number): number {
  const d = mp.scale[t];
  const q = (mp.sign * raw - mp.med[t]) / d;
  if (!Number.isFinite(q) || !(d > 0)) return NaN;
  const clip = CONFIG.robustZ.clip;
  return q > clip ? clip : q < -clip ? -clip : q;
}

/**
 * The four regime axes (g_lvl, g_mom, i_lvl, i_mom) at decision month t
 * computed from the data as known on `vintageDate` (≥ lastDay(t)): each
 * member's raw value is memberRawAt(book, member, t, vintageDate) (ALFRED
 * vintage in force then; CPI with any gap fill known by then), z-scored with
 * the REAL-TIME reference statistics at t (panel.members[..].med/scale at t,
 * panel = the realtime panel), clipped, then averaged per coordinate. So the
 * difference from the real-time axis at t is pure revision of the raw inputs;
 * for the CPI axes it is zero (unrevised series). NaN where a member is
 * missing.
 */
export function axesAtVintage(book: SeriesBook, panel: StatePanel, t: Month, vintageDate: string, cache?: VintageCache): Record<RegimeAxis, number> {
  const ti = calIndex(panel.cal, t);
  if (ti < 0) throw new Error(`axesAtVintage: ${t} is not on the panel calendar`);
  const out = {} as Record<RegimeAxis, number>;
  for (const a of REGIME_AXES) {
    const cfg = coordinate(a);
    const mps = panel.members[a];
    let s = 0;
    for (let i = 0; i < cfg.members.length; i++) {
      const raw = memberRawAt(book, cfg.members[i], t, vintageDate, cache).value;
      s += zAgainst(mps[i], raw, ti);
    }
    out[a] = Number.isFinite(s) ? s / cfg.members.length : NaN;
  }
  return out;
}

/**
 * x_rev for the measurement model (spec 3.1): x[a][u] = axesAtVintage(u,
 * lastDay(min(u + lagMonths, D))) for every month u of the calendar where the
 * real-time axes are defined; settled[u] = 1 when u + lagMonths ≤ D (the
 * vintage exactly lagMonths later was available). With lagMonths =
 * regimes.measurement.revisionVintageLag (24), the error of month s is
 * e(s) = x[s + 3] − x_rt(s), usable once settled[s + 3] (s + 27 ≤ D); the
 * calibration's realised revised sign uses x[s + 3] whether settled or not
 * (the latest vintage available at D).
 *
 * "Defined" is per axis: x[a][u] is computed where the real-time z of axis a
 * at u is finite, NaN elsewhere.
 */
export function revisedAxes(book: SeriesBook, panel: StatePanel, lagMonths: number, cache?: VintageCache): { x: Record<RegimeAxis, Vec>; settled: Uint8Array } {
  const cal = panel.cal;
  const n = cal.n;
  const c: VintageCache = cache ?? new Map();
  const x = {} as Record<RegimeAxis, Vec>;
  for (const a of REGIME_AXES) x[a] = nanVec(n);
  const settled = new Uint8Array(n);
  for (let u = 0; u < n; u++) {
    if (u + lagMonths <= n - 1) settled[u] = 1;
    if (!REGIME_AXES.some((a) => Number.isFinite(panel.z[a][u]))) continue;
    const date = lastDay(cal.months[Math.min(u + lagMonths, n - 1)]);
    const v = axesAtVintage(book, panel, cal.months[u], date, c);
    for (const a of REGIME_AXES) if (Number.isFinite(panel.z[a][u])) x[a][u] = v[a];
  }
  return { x, settled };
}

/**
 * Percentile rank (0–100) of the coordinate's z at t within its frame: the
 * share of the frame's history of coordinate z values (same months as the
 * frame's H: expanding from robustZ.expanding.start, or the trailing window)
 * that are ≤ z(t), times 100. NaN when z(t) is NaN.
 */
export function coordPercentile(panel: StatePanel, coord: CoordId, t: number): number {
  const z = panel.z[coord];
  const v = z[t];
  if (!Number.isFinite(v)) return NaN;
  const cal = panel.cal;
  let from: number;
  if (coordinate(coord).frame === "trailing120") from = Math.max(0, t - CONFIG.robustZ.trailing.window + 1);
  else {
    const s = CONFIG.robustZ.expanding.start;
    from = s <= cal.start ? 0 : calIndex(cal, s);
    if (from < 0) from = t;
  }
  let count = 0;
  let le = 0;
  for (let i = from; i <= t; i++) {
    const w = z[i];
    if (!Number.isFinite(w)) continue;
    count++;
    if (w <= v) le++;
  }
  return (100 * le) / count;
}

/**
 * regime-now.state rows at D in COORD_IDS order, full precision (output
 * rounds z to 2 dp): block, z, pct (coordPercentile), d1 = z(D) − z(D−1), d3 =
 * z(D) − z(D−3) (0 when the earlier z is NaN), native = nativeReading text,
 * obsMonth = realtime.mainObsMonth, frame. Throws if any coordinate is NaN at
 * D (the official month guarantees all 14).
 */
export function stateRows(panel: StatePanel, D: Month): StateRow[] {
  const t = calIndex(panel.cal, D);
  if (t < 0) throw new Error(`stateRows: ${D} is not on the panel calendar`);
  return COORD_IDS.map((c) => {
    const z = panel.z[c];
    const v = z[t];
    if (!Number.isFinite(v)) throw new Error(`stateRows: ${c} is missing at ${D}`);
    const back = (k: number) => (t - k >= 0 && Number.isFinite(z[t - k]) ? v - z[t - k] : 0);
    return {
      id: c,
      block: COORD_BLOCK[c],
      z: v,
      pct: coordPercentile(panel, c, t),
      d1: back(1),
      d3: back(3),
      native: nativeReading(panel, c, t).text,
      obsMonth: mainObsMonth(c, D),
      frame: coordinate(c).frame,
    };
  });
}

// ---------------------------------------------------------------- native readings

/** A member's clause in a native reading (v = raw value; NaN gives "<name> n/a"). */
type Clause = { name: string; fmt: (v: number) => string };

const pct1 = (name: string): Clause => ({ name, fmt: (v) => `${name} ${fmtNum(v, 1)}%` });
const pp1s = (name: string): Clause => ({ name, fmt: (v) => `${name} ${fmtSigned(v, 1)} pp` });
const ret0 = (name: string, suffix = ""): Clause => ({ name, fmt: (v) => `${name} ${fmtSigned(100 * v, 0)}%${suffix}` });

/** One clause per member id (formats of the page fixtures; U+2212 minus). */
const CLAUSES: Record<string, Clause> = {
  ip_yoy: pct1("IP y/y"),
  payrolls_yoy: pct1("payrolls y/y"),
  unrate_vs_prior_min: {
    name: "unemployment vs its 12-month low",
    fmt: (v) => {
      const s = fmtNum(Math.abs(v), 1);
      if (Number(s) === 0) return "unemployment at its 12-month low";
      return `unemployment ${s} pp ${v > 0 ? "above" : "below"} its 12-month low`;
    },
  },
  ip_yoy_chg12: pp1s("IP y/y"),
  payrolls_yoy_chg12: pp1s("payrolls y/y"),
  unrate_chg12: pp1s("unemployment"),
  cpi_yoy: pct1("CPI y/y"),
  core_yoy: pct1("core"),
  cpi_yoy_chg12: pp1s("CPI y/y"),
  core_yoy_chg12: pp1s("core"),
  one_year_minus_ff: pp1s(`1y yield ${MINUS} fed funds`),
  one_year_chg12: pp1s("1y yield"),
  eq_excess_6m: ret0("Equities", " over 6 months"),
  cyc_def_6m: ret0(`cyclicals ${MINUS} defensives`),
  baa10ym_chg6: pp1s(`Baa ${MINUS} 10y`),
  term_spread: pp1s(`10y ${MINUS} 3m`),
  commodities_6m: ret0("Commodities", " over 6 months"),
  gs10_chg6: pp1s("10y yield"),
  excess_cape_yield: pct1("Excess CAPE yield"),
  real_10y: pct1("Real 10y yield"),
  baa_aaa: { name: `Baa ${MINUS} Aaa`, fmt: (v) => `Baa ${MINUS} Aaa ${fmtNum(100 * v, 0)} bp` },
  realised_vol: { name: "Realised volatility", fmt: (v) => `Realised volatility ${fmtNum(100 * Math.exp(v), 0)}%/yr` },
  baa_aaa_chg3: { name: `Baa ${MINUS} Aaa`, fmt: (v) => `Baa ${MINUS} Aaa ${fmtSigned(100 * v, 0)} bp over 3 months` },
};

/** How a coordinate's clauses are joined, and a suffix after the last one. */
const JOIN: Partial<Record<CoordId, { sep: string; suffix: string }>> = {
  g_mom: { sep: ", ", suffix: " over 12 months" },
  i_mom: { sep: ", ", suffix: " over 12 months" },
  p_mom: { sep: ", ", suffix: " over 12 months" },
  m_growth: { sep: "; ", suffix: "" },
  m_infl: { sep: "; ", suffix: "" },
};

/** p_stance: "Real fed funds 1.3% (fed funds 4.1% − core 2.8%)": the parts at 1 dp, real = their difference, so the sentence adds up. core y/y is the i_lvl core member (same input, same observation month). */
function policyText(panel: StatePanel, t: number): string {
  const real = panel.members.p_stance[0].raw[t];
  if (!Number.isFinite(real)) return "Real fed funds n/a";
  const core = panel.members.i_lvl.find((m) => m.id === "core_yoy")?.raw[t] ?? NaN;
  if (!Number.isFinite(core)) return `Real fed funds ${fmtNum(real, 1)}%`;
  const ff1 = Math.round((real + core) * 10) / 10;
  const core1 = Math.round(core * 10) / 10;
  return `Real fed funds ${fmtNum(ff1 - core1, 1)}% (fed funds ${fmtNum(ff1, 1)}% ${MINUS} core ${fmtNum(core1, 1)}%)`;
}

/**
 * A coordinate's reading at t in native units, formatted (U+2212 minus):
 * one clause per member, e.g. g_mom "IP y/y +0.4 pp, payrolls y/y −0.1 pp,
 * unemployment +0.2 pp over 12 months"; p_stance "Real fed funds 1.3% (fed
 * funds 4.1% − core 2.8%)"; v_credit "Baa − Aaa 62 bp"; s_vol "Realised
 * volatility 13%/yr" (exp of the log member). value = the first member's raw
 * value, obsMonth = mainObsMonth. Shared by state rows, chips, why lines and
 * triggers so every page string has one source.
 *
 * unit = the first member's raw unit (config MemberUnit). Return members are
 * shown as 100 × the 6-month log excess return in %.
 */
export function nativeReading(panel: StatePanel, coord: CoordId, t: number): NativeReading {
  const mps = panel.members[coord];
  const D = panel.cal.months[t];
  if (D === undefined) throw new Error(`nativeReading: index ${t} is off the calendar`);
  let text: string;
  if (coord === "p_stance") text = policyText(panel, t);
  else {
    const j = JOIN[coord] ?? { sep: ", ", suffix: "" };
    text =
      mps
        .map((mp) => {
          const c = CLAUSES[mp.id];
          if (!c) throw new Error(`nativeReading: no format for member ${mp.id}`);
          const v = mp.raw[t];
          return Number.isFinite(v) ? c.fmt(v) : `${c.name} n/a`;
        })
        .join(j.sep) + j.suffix;
  }
  return { value: mps[0].raw[t], unit: mps[0].unit, text, obsMonth: mainObsMonth(coord, D) };
}

// ---------------------------------------------------------------- native moves

/**
 * How a member's move reads. level: the clause names the member's own value
 * and may "turn" (cross zero); change: the member is a k-month change (or a
 * level minus a fixed reference) whose move equals the move of the underlying
 * level, named instead (the 1y yield, unemployment, Baa − Aaa); vol: the log of
 * realised volatility, read as the level it moves to. factor/unit/dp: display
 * units.
 */
type MoveFmt = { mode: "level" | "change" | "vol"; label: string; factor: number; unit: "pp" | "bp" | "%" | "%/yr"; dp: number };

const lvlPct = (label: string): MoveFmt => ({ mode: "level", label, factor: 1, unit: "pp", dp: 1 });
const chgPp = (label: string): MoveFmt => ({ mode: "change", label, factor: 1, unit: "pp", dp: 1 });
const lvlRet = (label: string): MoveFmt => ({ mode: "level", label, factor: 100, unit: "%", dp: 1 });

const MOVES: Record<string, MoveFmt> = {
  ip_yoy: lvlPct("IP y/y"),
  payrolls_yoy: lvlPct("payrolls y/y"),
  unrate_vs_prior_min: chgPp("unemployment"),
  ip_yoy_chg12: lvlPct("IP y/y momentum"),
  payrolls_yoy_chg12: lvlPct("payrolls y/y momentum"),
  unrate_chg12: chgPp("unemployment"),
  cpi_yoy: lvlPct("CPI y/y"),
  core_yoy: lvlPct("core CPI y/y"),
  cpi_yoy_chg12: lvlPct("CPI y/y momentum"),
  core_yoy_chg12: lvlPct("core CPI y/y momentum"),
  real_fed_funds: lvlPct("real fed funds"),
  one_year_minus_ff: lvlPct(`1y yield ${MINUS} fed funds`),
  one_year_chg12: chgPp("1y yield"),
  eq_excess_6m: lvlRet("6-month equity excess return"),
  cyc_def_6m: lvlRet(`6-month cyclicals ${MINUS} defensives return`),
  baa10ym_chg6: chgPp(`Baa ${MINUS} 10y`),
  term_spread: lvlPct(`10y ${MINUS} 3m`),
  commodities_6m: lvlRet("6-month commodity excess return"),
  gs10_chg6: chgPp("10y yield"),
  excess_cape_yield: lvlPct("excess CAPE yield"),
  real_10y: lvlPct("real 10y yield"),
  baa_aaa: { mode: "change", label: `Baa ${MINUS} Aaa`, factor: 100, unit: "bp", dp: 0 },
  realised_vol: { mode: "vol", label: "realised volatility", factor: 100, unit: "%/yr", dp: 0 },
  baa_aaa_chg3: { mode: "change", label: `Baa ${MINUS} Aaa`, factor: 100, unit: "bp", dp: 0 },
};

/** Far-future sort key for a release whose date is not verified. */
const UNKNOWN_DATE = "9999-12-31";

/**
 * The next release of a member after runDate: the earliest over its inputs.
 * monthEnd inputs → lastDay(runDate's month), shown "month-end"; cpi /
 * employment / g17 / fomc → release-calendar.nextRelease, "next release" when
 * the date is not verified (sorted last); "none" (Shiller earnings) is ignored.
 */
function memberRelease(releases: MemberPanel["releases"], runDate: string): { key: string; shown: string; market: boolean } | null {
  let best: { key: string; shown: string; market: boolean } | null = null;
  const monthEnd = lastDay(monthOf(runDate));
  for (const r of releases) {
    let cand: { key: string; shown: string; market: boolean };
    if (r === "monthEnd") cand = { key: monthEnd, shown: CONFIG.releaseCalendar.unverified.market, market: true };
    else if (r === "cpi" || r === "employment" || r === "g17" || r === "fomc") {
      const d = nextRelease(r, runDate);
      cand = d ? { key: d, shown: d, market: false } : { key: UNKNOWN_DATE, shown: CONFIG.releaseCalendar.unverified.macro, market: false };
    } else continue;
    if (!best || cand.key < best.key) best = cand;
  }
  return best;
}

/**
 * Everything the outputs read from the run date (reviewer fix R6): the month
 * end memberRelease uses for market members (lastDay of the run date's month)
 * and the next cpi / employment / g17 / fomc release after the run date. The
 * run date reaches the outputs only through zMoveToNative (regime flips,
 * triggers and which member a move is written in), and zMoveToNative reads it
 * only through memberRelease, so two run dates with the same state give the
 * same outputs. The build's skip key includes this string, so a skipped run
 * never keeps release dates that have passed.
 */
export function releaseCalendarState(runDate: string): string {
  const next = (k: "cpi" | "employment" | "g17" | "fomc") => nextRelease(k, runDate);
  return JSON.stringify({ monthEnd: lastDay(monthOf(runDate)), cpi: next("cpi"), employment: next("employment"), g17: next("g17"), fomc: next("fomc") });
}

/** |x| at dp decimals, with up to two more decimals when it would print as zero. */
function magnitude(x: number, dp: number): string {
  let d = dp;
  while (d < dp + 2 && x !== 0 && Number(Math.abs(x).toFixed(d)) === 0) d++;
  return fmtNum(Math.abs(x), d);
}

function withUnit(s: string, unit: MoveFmt["unit"]): string {
  return unit === "%" || unit === "%/yr" ? `${s}${unit}` : `${s} ${unit}`;
}

/**
 * A z move of a coordinate converted to native units (spec 4.6): one member:
 * Δnative = sign·Δz·scale(t); m members: the member whose next release
 * (release-calendar.nextRelease for cpi/employment/g17/fomc after runDate;
 * "month-end" for market members, taken as lastDay(runDate's month); ties go
 * to the earlier member in config order) moves by sign·m·Δz·scale_member(t),
 * the others held. Unverified dates read "next release" (amendment A7). text
 * is a clause such as "core CPI y/y momentum turns −0.3 pp" or "1y yield falls
 * 0.6 pp by month-end".
 *
 * Text rules: a level member whose value would change sign "turns <new
 * level>"; otherwise "<label> rises|falls <|Δ|>"; realised volatility "rises|
 * falls to <level>%/yr"; market members add " by month-end". deltaNative and
 * unit are in display units (pp, bp, % for 6-month returns, %/yr for
 * volatility). A member's next release is the earliest over its inputs.
 */
export function zMoveToNative(panel: StatePanel, coord: CoordId, dz: number, t: number, runDate: string): NativeMove {
  const mps = panel.members[coord];
  const m = mps.length;
  let pick = 0;
  let rel = memberRelease(mps[0].releases, runDate);
  for (let i = 1; i < m; i++) {
    const r = memberRelease(mps[i].releases, runDate);
    if (r && (!rel || r.key < rel.key)) {
      pick = i;
      rel = r;
    }
  }
  const mp = mps[pick];
  const fmt = MOVES[mp.id];
  if (!fmt) throw new Error(`zMoveToNative: no format for member ${mp.id}`);
  const dRaw = mp.sign * m * dz * mp.scale[t];
  const now = mp.raw[t];
  const up = dRaw >= 0;
  let deltaNative: number;
  let text: string;
  if (fmt.mode === "vol") {
    const a = fmt.factor * Math.exp(now);
    const b = fmt.factor * Math.exp(now + dRaw);
    deltaNative = b - a;
    text = Number.isFinite(b) ? `${fmt.label} ${up ? "rises" : "falls"} to ${withUnit(fmtNum(b, fmt.dp), fmt.unit)}` : `${fmt.label} ${up ? "rises" : "falls"}`;
  } else {
    deltaNative = fmt.factor * dRaw;
    const a = fmt.factor * now;
    const b = a + deltaNative;
    const nz = (x: number) => Number.isFinite(x) && Number(Math.abs(x).toFixed(fmt.dp)) !== 0;
    if (fmt.mode === "level" && nz(a) && nz(b) && Math.sign(a) !== Math.sign(b)) text = `${fmt.label} turns ${withUnit(fmtSigned(b, fmt.dp), fmt.unit)}`;
    else text = `${fmt.label} ${up ? "rises" : "falls"} ${withUnit(magnitude(deltaNative, fmt.dp), fmt.unit)}`;
  }
  if (rel?.market) text += ` by ${rel.shown}`;
  const shown = rel ? rel.shown : CONFIG.releaseCalendar.unverified.macro;
  return { coord, member: mp.id, memberLabel: mp.label, dz, deltaNative, unit: fmt.unit, text, nextRelease: shown };
}
