// Cash, the par bond and the 10 primitive targets' monthly log excess returns
// with their splices (owner I2; spec 4.1, 6.4; config "cash", "parBond",
// "targets"). Also the target-specific predictors and scales derived from
// returns (own trend TR_a, normal m_a, volatility σ_a), the standardised
// outcomes y^h, and the blind-mode transform.
//
// Conventions: leg returns are SIMPLE monthly decimals (sources.ts units;
// Yahoo, BoE and DXY levels are differenced here, month-end to month-end);
// a target's monthly return is log(1 + r_long) − log(1 + r_short), with
// r_short = cash for "cash", the second leg for a spread, and nothing for
// short = null (SMB, AQR commodities are already excess). A basket is the
// equal-weight mean of its members' simple returns. Segments run in config
// order; "to": "sourceEnd" ends a segment at the last month BOTH its legs have
// a value; "from": "afterPrevious" starts the next segment the month after.
// Tails are used only after the academic leg ends (spec 6.4). Nothing after
// the calendar's end D is read: "sourceEnd" and every overlap end are clamped
// to D, so a run cut at T equals a longer run on every month ≤ T.
//
// Splice checks (data health, real legs in every mode): a check whose overlap
// has no common months (an early D in a truncation run) is not reported when
// its tail serves no month ≤ D; if the tail does serve months, the splice
// fails closed with no row (there is no statistic to publish).
//
// BLINDNESS: in blind mode every primitive target's spliced r series is
// replaced by blindTransform(r) BEFORE anything else reads it. Nothing else
// ever sees the real series: the outcome copy (book.r: m, σ, y, realised
// outcomes, the no-leak scan) is blindTransform(r), and the predictor copy
// (book.rPred: TR and the state's RET_* members) is blindPredictorCopy of that
// blinded series. One shared copy would leak: time reversal and a circular
// shift preserve autocovariances, so Cov(TR(t), y(t + h)) on the blinded series
// equals the real own-trend autocovariance and blind rung-1 / trend statistics
// would reproduce the real ones (ENGINE.md section 5). The book's cash and par
// bond legs are blinded too in blind mode (DUR is exactly par bond − cash, so
// real legs would carry a real target series). Splice overlap checks,
// availableAtD and stale always use the real legs (data health).

import { CONFIG, target as targetConfig, type LegRef, type TargetConfig, type TargetSegment } from "./config.ts";
import {
  MINUS,
  N_TARGETS,
  TARGET_INDEX,
  fmtNum,
  fmtSigned,
  nanVec,
  vecFromSeries,
  type Calendar,
  type NativeMove,
  type NativeReading,
  type ReturnsBook,
  type SpliceCheck,
  type TargetDerived,
  type Vec,
} from "./engine-types.ts";
import { PRIMITIVE_TARGET_IDS, TARGET_IDS } from "./ids.ts";
import { monthDiff } from "./months.ts";
import { BOE_CODE, monthEnd, type RegimeInputs } from "./sources.ts";
import type { DailySeries, Month, MonthlySeries, PrimitiveTargetId, TargetId } from "./types.ts";

/** Blind-mode circular shift (months), fixed by the blindness protocol (not a model parameter). */
export const BLIND_SHIFT = 331;

export type ReturnsOptions = {
  /** Replace each primitive target's r by blindTransform(r) before anything reads it. */
  blind: boolean;
  /** Months to move every target splice boundary earlier (0 base; CONFIG.targets.spliceShiftMonths for the sensitivity variant). */
  spliceShift: number;
};

/** Months per year: monthly accrual of an annual rate, annualisation of a monthly sd. */
const MONTHS_PER_YEAR = 12;

// ================================================================ small vector helpers

/** Offset of month m from the calendar start (may fall outside [0, n)). */
const offset = (cal: Calendar, m: Month): number => monthDiff(cal.start, m);

const isNum = (x: number): boolean => Number.isFinite(x);

/** Simple returns from a level series: L(t) / L(t − 1) − 1, NaN unless both levels are finite and positive. */
function levelReturns(cal: Calendar, s: MonthlySeries): Vec {
  const out = nanVec(cal.n);
  const off = offset(cal, s.start);
  for (let t = 0; t < cal.n; t++) {
    const i = t - off;
    if (i < 1 || i >= s.values.length) continue;
    const a = s.values[i - 1];
    const b = s.values[i];
    if (a > 0 && b > 0 && isNum(a) && isNum(b)) out[t] = b / a - 1;
  }
  return out;
}

/** Equal-weight mean of simple returns; NaN where any member is missing. */
function basketMean(members: readonly Vec[], n: number): Vec {
  const out = nanVec(n);
  for (let t = 0; t < n; t++) {
    let s = 0;
    let ok = true;
    for (const v of members) {
      const x = v[t];
      if (!isNum(x)) {
        ok = false;
        break;
      }
      s += x;
    }
    if (ok && members.length) out[t] = s / members.length;
  }
  return out;
}

/** log(1 + long) − log(1 + short) (short null: log(1 + long)); NaN unless every leg is finite and above −1. */
function logExcess(long: Vec, short: Vec | null, n: number): Vec {
  const out = nanVec(n);
  for (let t = 0; t < n; t++) {
    const a = long[t];
    if (!(a > -1) || !isNum(a)) continue;
    if (short) {
      const b = short[t];
      if (!(b > -1) || !isNum(b)) continue;
      out[t] = Math.log1p(a) - Math.log1p(b);
    } else out[t] = Math.log1p(a);
  }
  return out;
}

function difference(a: Vec, b: Vec): Vec {
  const out = nanVec(a.length);
  for (let t = 0; t < a.length; t++) out[t] = a[t] - b[t];
  return out;
}

/** First and last finite index, or null. */
function finiteSpan(v: Vec): [number, number] | null {
  let s0 = 0;
  while (s0 < v.length && !isNum(v[s0])) s0++;
  if (s0 === v.length) return null;
  let s1 = v.length - 1;
  while (!isNum(v[s1])) s1--;
  return [s0, s1];
}

/** Last index in [from, to] where v is finite, or from − 1. */
function lastFinite(v: Vec, from: number, to: number): number {
  for (let t = to; t >= from; t--) if (isNum(v[t])) return t;
  return from - 1;
}

// ================================================================ leg resolution

const FRENCH_LABEL: Readonly<Record<string, string>> = { mkt: "Mkt", rf: "RF", smb: "SMB", intlIndAll: "Ind_all", devExUsMkt: "Developed ex US", ind12: "12 industries" };

/** A monthly series of RegimeInputs by (record, key); throws naming the leg when absent. */
function monthlyOf(record: unknown, what: string, key: string | undefined): MonthlySeries {
  const s = key === undefined ? undefined : (record as Record<string, unknown>)[key];
  if (!s || typeof s !== "object" || !("start" in s) || !Array.isArray((s as MonthlySeries).values)) throw new Error(`returns: unknown monthly series ${what}/${key ?? "(no key)"}`);
  return s as MonthlySeries;
}

function dailyOf(record: unknown, what: string, key: string | undefined): DailySeries {
  const s = key === undefined ? undefined : (record as Record<string, unknown>)[key];
  if (!s || typeof s !== "object" || !Array.isArray((s as DailySeries).dates)) throw new Error(`returns: unknown daily series ${what}/${key ?? "(no key)"}`);
  return s as DailySeries;
}

type LegCtx = { inputs: RegimeInputs; cal: Calendar; cash: Vec; cashRaw: Vec; parBond: Vec; cache: Map<string, Vec> };

/** Simple monthly returns of one source item (a basket member when `member` is set). */
function leafReturns(ctx: LegCtx, leg: LegRef, member: string | undefined): Vec {
  const { inputs, cal } = ctx;
  const ind12 = leg.source === "french" && leg.key === "ind12";
  if (member !== undefined && !ind12 && leg.source !== "yahooMonthly") throw new Error(`returns: ${leg.source}/${leg.key ?? ""} cannot take basket members`);
  if (member === undefined && ind12) throw new Error("returns: french/ind12 needs basket members");
  switch (leg.source) {
    case "parBond":
      return ctx.parBond;
    case "french":
      return leg.key === "ind12" ? vecFromSeries(cal, monthlyOf(inputs.french.ind12, "french/ind12", member)) : vecFromSeries(cal, monthlyOf(inputs.french, "french", leg.key));
    case "goyal":
      return vecFromSeries(cal, monthlyOf(inputs.goyal, "goyal", leg.key));
    case "aqr":
      return vecFromSeries(cal, monthlyOf(inputs.aqr, "aqr", leg.key));
    case "boe":
      return levelReturns(cal, monthlyOf(inputs.boe, "boe", leg.key));
    case "yahooMonthly":
      return levelReturns(cal, monthlyOf(inputs.yahoo.monthly, "yahoo", member ?? leg.key));
    case "yahooDaily":
      if (leg.reduce !== "monthEndReturn" && leg.reduce !== "monthEndLogChange") throw new Error(`returns: unsupported daily reduction ${leg.reduce} for ${leg.key}`);
      // Month-end level of complete months (sources.monthEnd), then the month-end to month-end change.
      return levelReturns(cal, monthEnd(dailyOf(inputs.yahoo.daily, "yahoo", leg.key)));
    default:
      throw new Error(`returns: unsupported leg source ${leg.source}`);
  }
}

/** Simple monthly returns of a leg (cash, the par bond, a source series or an equal-weight basket). raw: cash before its splice check. */
function legReturns(ctx: LegCtx, leg: LegRef | "cash", raw = false): Vec {
  if (leg === "cash") return raw ? ctx.cashRaw : ctx.cash;
  const id = JSON.stringify(leg);
  const hit = ctx.cache.get(id);
  if (hit) return hit;
  const out = leg.basket
    ? basketMean(
        leg.basket.map((m) => leafReturns(ctx, leg, m)),
        ctx.cal.n,
      )
    : leafReturns(ctx, leg, undefined);
  ctx.cache.set(id, out);
  return out;
}

function legLabel(leg: LegRef | "cash"): string {
  if (leg === "cash") return "cash";
  const basket = leg.basket ? `mean(${leg.basket.join(", ")})` : null;
  switch (leg.source) {
    case "french":
      return basket ? `French ${basket}` : `French ${FRENCH_LABEL[leg.key ?? ""] ?? leg.key}`;
    case "goyal":
      return `Goyal ${leg.key}`;
    case "aqr":
      return `AQR Century ${leg.key} (excess)`;
    case "boe":
      return `BoE ${BOE_CODE}`;
    case "parBond":
      return `${CONFIG.parBond.maturityYears}y par bond`;
    case "yahooDaily":
      return leg.key === "DX-Y.NYB" ? "DXY" : (leg.key ?? "");
    default:
      return basket ?? leg.key ?? leg.source;
  }
}

const segmentLabel = (s: TargetSegment): string => (s.short === null ? legLabel(s.long) : `${legLabel(s.long)} ${MINUS} ${legLabel(s.short)}`);

// ================================================================ cash

type CashBuild = { raw: Vec; cash: Vec; check: SpliceCheck | null; failed: boolean };

/** Cash with its splice check; raw = before the check (fail-closed cash in `cash`). */
function buildCash(inputs: RegimeInputs, cal: Calendar): CashBuild {
  const n = cal.n;
  const segs = CONFIG.cash.segments;
  if (segs.length !== 2) throw new Error("returns: cash expects two segments (academic, tail)");
  const [acad, tail] = segs;
  if (acad.source !== "french") throw new Error(`returns: unsupported cash source ${acad.source}`);
  const a = vecFromSeries(cal, monthlyOf(inputs.french, "french", acad.key));
  if (tail.source !== "fredDaily" || tail.rule !== "monthEndOfPriorMonthDiv12") throw new Error("returns: unsupported cash tail");
  const me = vecFromSeries(cal, monthlyOf(inputs.fred.monthEnd, "fred/monthEnd", tail.key));
  // cash(t) = yield (percent, annual) at the month-end of t − 1 / 100 / 12.
  const b = nanVec(n);
  for (let t = 1; t < n; t++) if (isNum(me[t - 1])) b[t] = me[t - 1] / 100 / MONTHS_PER_YEAR;

  const aFrom = acad.from && acad.from !== "afterPrevious" && acad.from !== "sourceEnd" ? Math.max(0, offset(cal, acad.from)) : 0;
  const aTo = acad.to === "sourceEnd" || acad.to === undefined ? lastFinite(a, aFrom, n - 1) : Math.min(n - 1, offset(cal, acad.to));
  const bFrom = tail.from === "afterPrevious" || tail.from === undefined ? aTo + 1 : Math.max(0, offset(cal, tail.from));
  const raw = nanVec(n);
  for (let t = aFrom; t <= aTo; t++) raw[t] = a[t];
  for (let t = bFrom; t < n; t++) raw[t] = b[t];

  const ov = CONFIG.cash.splice.overlap;
  const lo = Math.max(0, offset(cal, ov[0]));
  const hi = Math.min(n - 1, ov[1] === "sourceEnd" ? aTo : offset(cal, ov[1] as Month));
  const row = { id: "cash", target: null, academic: `French ${FRENCH_LABEL[acad.key] ?? acad.key}`, tail: `${tail.key} at the prior month-end / ${MONTHS_PER_YEAR}`, minCorr: CONFIG.cash.splice.minCorr };
  let check: SpliceCheck | null = null;
  try {
    check = spliceCheck(row, a, b, lo, hi, cal);
  } catch {
    check = null;
  }
  const tailServes = bFrom <= n - 1;
  const failed = tailServes && (check === null || !check.pass);
  const cash = Float64Array.from(raw);
  if (failed) for (let t = Math.max(0, bFrom); t < n; t++) cash[t] = NaN;
  return { raw, cash, check, failed };
}

/**
 * Cash (config cash): French RF (decimal) through French's last month, then
 * DGS1MO at the month-end of the PRIOR month / 100 / 12 (simple monthly).
 * The splice check compares the two over [overlap start, French end]
 * (correlation of monthly values; teAnnPct = sd of the difference ·√12 ·100).
 * A failed cash splice fails closed: cash after French's end is NaN.
 * Throws when the overlap holds no common months (a calendar ending before
 * the overlap); buildReturns tolerates that case (see the header).
 */
export function cashReturns(inputs: RegimeInputs, cal: Calendar): { cash: Vec; check: SpliceCheck } {
  const c = buildCash(inputs, cal);
  if (!c.check) throw new Error(`cash splice: no overlap on the calendar ending ${cal.end}`);
  return { cash: c.cash, check: c.check };
}

// ================================================================ par bond

/**
 * Clean price per unit face of a bond with yield y and coupon c (decimals,
 * annual rates), maturity T years (fractional allowed), couponsPerYear k:
 * P = (c/y)(1 − (1 + y/k)^(−kT)) + (1 + y/k)^(−kT); at y = 0, P = 1 + cT.
 */
export function parBondPrice(y: number, coupon: number, maturityYears: number, couponsPerYear: number): number {
  if (y === 0) return 1 + coupon * maturityYears;
  // log of the discount factor (1 + y/k)^(−kT); expm1 keeps small yields accurate.
  const lv = -couponsPerYear * maturityYears * Math.log1p(y / couponsPerYear);
  return (coupon / y) * -Math.expm1(lv) + Math.exp(lv);
}

/** y_t = Σ weight · (month-end yield)/100 over config parBond.yieldWeights, on the calendar. */
function parBondYield(inputs: RegimeInputs, cal: Calendar): Vec {
  const y = new Float64Array(cal.n);
  for (const [key, w] of Object.entries(CONFIG.parBond.yieldWeights)) {
    const v = vecFromSeries(cal, monthlyOf(inputs.fred.monthEnd, "fred/monthEnd", key));
    for (let t = 0; t < cal.n; t++) y[t] += (w * v[t]) / 100;
  }
  return y;
}

/**
 * The 8.5-year par bond (config parBond): y_t = 0.6·DGS10 + 0.4·DGS5 at
 * month-end (fred.monthEnd, decimals); return_t = y_{t−1}/12 +
 * parBondPrice(y_t, y_{t−1}, 8.5 − 1/12, 2) − 1, simple monthly. NaN before
 * parBond.firstReturnMonth (1962-02) or where a yield is missing.
 */
export function parBondReturns(inputs: RegimeInputs, cal: Calendar): Vec {
  const { maturityYears, couponsPerYear, firstReturnMonth } = CONFIG.parBond;
  const y = parBondYield(inputs, cal);
  const out = nanVec(cal.n);
  const T = maturityYears - 1 / MONTHS_PER_YEAR;
  for (let t = Math.max(1, offset(cal, firstReturnMonth)); t < cal.n; t++) {
    const y0 = y[t - 1];
    const y1 = y[t];
    if (!isNum(y0) || !isNum(y1)) continue;
    out[t] = y0 / MONTHS_PER_YEAR + parBondPrice(y1, y0, T, couponsPerYear) - 1;
  }
  return out;
}

// ================================================================ splice checks

/**
 * Correlation and annualised tracking error (sd of the difference ·√12 ·100,
 * in %) of two monthly log-return vectors over [from, to] (months where both
 * are finite). pass = corr ≥ minCorr. Throws on an empty overlap (fewer than
 * 2 common months) or a degenerate one (zero variance: no correlation).
 * overlap = the first and last months in [from, to] (clipped to the calendar)
 * where both vectors are finite, i.e. the months the statistic actually used
 * (reviewer fix CONF-2: the configured window overstated it, e.g. INTL_EFA's
 * "2001-01" when EFA's first return is 2001-09).
 */
export function spliceCheck(row: { id: string; target: TargetId | null; academic: string; tail: string; minCorr: number }, a: Vec, b: Vec, from: number, to: number, cal: Calendar): SpliceCheck {
  const lo = Math.max(0, from);
  const hi = Math.min(cal.n - 1, to);
  let n = 0;
  let sa = 0;
  let sb = 0;
  let sd = 0;
  let first = -1;
  let last = -1;
  for (let t = lo; t <= hi; t++) {
    if (!isNum(a[t]) || !isNum(b[t])) continue;
    if (first < 0) first = t;
    last = t;
    n++;
    sa += a[t];
    sb += b[t];
    sd += a[t] - b[t];
  }
  if (n < 2) throw new Error(`splice ${row.id}: empty overlap ${lo <= hi ? `${cal.months[lo]}..${cal.months[hi]}` : "(outside the calendar)"}`);
  const ma = sa / n;
  const mb = sb / n;
  const md = sd / n;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  let dd = 0;
  for (let t = lo; t <= hi; t++) {
    if (!isNum(a[t]) || !isNum(b[t])) continue;
    const x = a[t] - ma;
    const y = b[t] - mb;
    const d = a[t] - b[t] - md;
    xx += x * x;
    yy += y * y;
    xy += x * y;
    dd += d * d;
  }
  const corr = xy / Math.sqrt(xx * yy);
  if (!isNum(corr)) throw new Error(`splice ${row.id}: degenerate overlap (zero variance)`);
  const teAnnPct = Math.sqrt(dd / (n - 1)) * Math.sqrt(MONTHS_PER_YEAR) * 100;
  return {
    id: row.id,
    target: row.target,
    academic: row.academic,
    tail: row.tail,
    overlap: [cal.months[first], cal.months[last]],
    corr,
    minCorr: row.minCorr,
    teAnnPct,
    pass: corr >= row.minCorr,
    n,
  };
}

// ================================================================ targets

type SegPlan = { cfg: TargetSegment; from: number; to: number; long: Vec; short: Vec | null; ret: Vec };

/**
 * Splices validated on their LONG legs rather than on the segment returns
 * (spec 6.4 table, INTL row: "Ind_all vs Dev ex US 1990-07..2025-12; Dev ex
 * US vs EFA 2001..French end"; reviewer fix CONF-1). INTL's segments are
 * spreads against US equities whose short leg changes source (French Mkt →
 * SPY); the spec checks the international leg itself. The short-leg change
 * French Mkt → SPY is EQ_SPY's own check. Every other splice compares the
 * segment returns, as the table's "Academic leg" and "Tail" columns are
 * written (e.g. "Goyal corpr − ltr" vs "LQD − 8.5y par bond").
 */
export const LEG_LEVEL_SPLICES: ReadonlySet<string> = new Set(["INTL_DEVEXUS", "INTL_EFA"]);

/** Monthly log return log(1 + r) of a simple-return leg (NaN where r ≤ −1 or missing). */
function logLeg(v: Vec): Vec {
  return logExcess(v, null, v.length);
}

type TargetBuild = { r: Vec; rState: Vec; segment: Int8Array; tailFrom: number; stale: string | null; availableAtD: boolean; checks: SpliceCheck[] };

function buildTarget(ctx: LegCtx, cfg: TargetConfig, shift: number, cashFailed: boolean): TargetBuild {
  const { cal } = ctx;
  const n = cal.n;
  const plans: SegPlan[] = [];
  for (let i = 0; i < cfg.segments.length; i++) {
    const s = cfg.segments[i];
    const long = legReturns(ctx, s.long);
    const short = s.short === null ? null : legReturns(ctx, s.short);
    const ret = logExcess(long, short, n);
    let from: number;
    if (s.from === "afterPrevious") {
      if (!i) throw new Error(`${cfg.id}: the first segment cannot start afterPrevious`);
      from = plans[i - 1].to + 1;
    } else if (s.from === "sourceEnd") throw new Error(`${cfg.id}: a segment cannot start at sourceEnd`);
    else from = Math.max(0, offset(cal, s.from));
    let to: number;
    if (s.to === undefined) to = n - 1;
    else if (s.to === "sourceEnd") to = lastFinite(ret, Math.min(from, n), n - 1);
    else if (s.to === "afterPrevious") throw new Error(`${cfg.id}: a segment cannot end afterPrevious`);
    else to = Math.min(n - 1, offset(cal, s.to));
    plans.push({ cfg: s, from, to, long, short, ret });
  }
  // The academic segments' own ends, before any boundary moves ("sourceEnd" overlaps refer to these).
  const ends0 = plans.map((p) => p.to);

  // Splice sensitivity: each boundary moves `shift` months earlier, never before its overlap start.
  if (shift > 0) {
    for (const sp of cfg.splices) {
      const [i, j] = sp.between;
      const b = plans[j].from;
      const moved = Math.max(b - shift, offset(cal, sp.overlap[0]));
      if (moved < b) {
        plans[j].from = moved;
        plans[i].to = moved - 1;
      }
    }
  }

  // Overlap checks on the real segments; a failure fails closed from the tail's first month on.
  const checks: SpliceCheck[] = [];
  let failedFrom = Infinity;
  let failReason: string | null = null;
  for (const sp of cfg.splices) {
    const [i, j] = sp.between;
    const lo = Math.max(0, offset(cal, sp.overlap[0]));
    const hi = Math.min(n - 1, sp.overlap[1] === "sourceEnd" ? ends0[i] : offset(cal, sp.overlap[1] as Month));
    const legs = LEG_LEVEL_SPLICES.has(sp.id);
    const row = legs
      ? { id: sp.id, target: cfg.id, academic: legLabel(plans[i].cfg.long), tail: legLabel(plans[j].cfg.long), minCorr: sp.minCorr }
      : { id: sp.id, target: cfg.id, academic: segmentLabel(plans[i].cfg), tail: segmentLabel(plans[j].cfg), minCorr: sp.minCorr };
    let check: SpliceCheck | null = null;
    try {
      check = legs ? spliceCheck(row, logLeg(plans[i].long), logLeg(plans[j].long), lo, hi, cal) : spliceCheck(row, plans[i].ret, plans[j].ret, lo, hi, cal);
    } catch {
      check = null;
    }
    const tailServes = plans[j].from <= n - 1;
    if (check) checks.push(check);
    if (tailServes && (!check || !check.pass)) {
      if (plans[j].from < failedFrom) failedFrom = plans[j].from;
      failReason ??= check ? `splice ${sp.id} failed (corr ${fmtNum(check.corr, 3)} < ${sp.minCorr})` : `splice ${sp.id}: no overlap to check`;
    }
  }

  const r = nanVec(n);
  const segment = new Int8Array(n).fill(-1);
  for (let i = 0; i < plans.length; i++) {
    const p = plans[i];
    for (let t = Math.max(0, p.from); t <= Math.min(n - 1, p.to); t++) {
      segment[t] = i;
      r[t] = t >= failedFrom ? NaN : p.ret[t];
    }
  }
  const last = plans[plans.length - 1];
  const tailFrom = last && last.from <= Math.min(n - 1, last.to) ? Math.max(0, last.from) : -1;

  // Legs of the segment serving D, before any splice check (raw cash).
  const D = n - 1;
  const serving = segment[D] >= 0 ? plans[segment[D]] : null;
  let availableAtD = false;
  if (serving) {
    const s = serving.cfg;
    availableAtD = isNum(serving.long[D]) && (s.short === null || isNum(legReturns(ctx, s.short, true)[D]));
  }
  let stale = failReason;
  if (!stale && serving && cashFailed && serving.cfg.short === "cash" && !isNum(r[D])) stale = "cash splice failed";
  if (!stale && !isNum(r[D])) stale = `no return at ${cal.end}`;

  // The state copy (RET_* members; reviewer fix R1): the same segments with no
  // fail-close and raw cash, so a failed target or cash splice makes the
  // target stale without taking its state member, and with it the official
  // month, down too (ENGINE.md choice 27). === r when nothing failed.
  let rState = r;
  const cashGated = cashFailed && plans.some((p) => p.cfg.short === "cash");
  if (failedFrom !== Infinity || cashGated) {
    rState = nanVec(n);
    const cashRaw = legReturns(ctx, "cash", true);
    for (const p of plans) {
      const ret = p.cfg.short === "cash" && cashFailed ? logExcess(p.long, cashRaw, n) : p.ret;
      for (let t = Math.max(0, p.from); t <= Math.min(n - 1, p.to); t++) rState[t] = ret[t];
    }
  }
  return { r, rState, segment, tailFrom, stale, availableAtD, checks };
}

/**
 * Every primitive target's monthly log excess return (config targets),
 * EQ_DUR = EQ − DUR, cash and the par bond, on the calendar (nothing after
 * D). For each config splice: build both segments over the overlap
 * ("sourceEnd" = the academic segment's last month) and check it; a failed
 * splice FAILS CLOSED: every month served by the tail segment (and later
 * segments) is NaN and stale[a] names the splice. stale[a] is also set when
 * r[a](D) is NaN (tail not through D). With spliceShift > 0, every target
 * splice boundary moves that many months earlier, clamped to the overlap
 * start (so INTL_DEVEXUS, whose overlap starts at its boundary, cannot move);
 * cash and state splices never move. With blind, each primitive r is replaced
 * by blindTransform after splicing and before EQ_DUR is formed, and rPred[a] =
 * blindPredictorCopy(r[a]) (blinded); otherwise rPred is r (the same arrays).
 * EQ_DUR is formed in each copy from that copy's legs. In blind mode the
 * book's cash and parBond are blindTransform'd too (DUR = par bond − cash).
 * availableAtD[a]: every raw leg input of the segment serving D (and cash for
 * an excess target) has a value at D, before any splice check (EQ_DUR: both
 * legs); a failed splice sets stale[a] but leaves availableAtD[a] true.
 * rState[a] (the RET_* state members' copy): rPred[a] (the same array) unless
 * a splice of a, or the cash splice under an excess segment, failed; then the
 * segments without the fail-close (raw cash), blinded in blind mode as
 * blindPredictorCopy(blindTransform(·)).
 */
export function buildReturns(inputs: RegimeInputs, cal: Calendar, opts: ReturnsOptions): ReturnsBook {
  const shift = opts.spliceShift;
  if (!Number.isInteger(shift) || shift < 0) throw new Error(`returns: spliceShift must be a non-negative integer (got ${shift})`);
  const n = cal.n;
  const cash = buildCash(inputs, cal);
  const parBond = parBondReturns(inputs, cal);
  const ctx: LegCtx = { inputs, cal, cash: cash.cash, cashRaw: cash.raw, parBond, cache: new Map() };

  const real: Vec[] = new Array(N_TARGETS);
  const stateReal: Vec[] = new Array(N_TARGETS);
  const segment: Int8Array[] = new Array(N_TARGETS);
  const tailFrom: number[] = new Array(N_TARGETS).fill(-1);
  const stale: (string | null)[] = new Array(N_TARGETS).fill(null);
  const availableAtD: boolean[] = new Array(N_TARGETS).fill(false);
  const splices: SpliceCheck[] = [];
  for (const id of PRIMITIVE_TARGET_IDS) {
    const cfg = targetConfig(id);
    if (!cfg.primitive) throw new Error(`returns: ${id} is not a primitive target in the config`);
    const a = TARGET_INDEX[id];
    const b = buildTarget(ctx, cfg, shift, cash.failed);
    real[a] = b.r;
    stateReal[a] = b.rState;
    segment[a] = b.segment;
    tailFrom[a] = b.tailFrom;
    stale[a] = b.stale;
    availableAtD[a] = b.availableAtD;
    splices.push(...b.checks);
  }
  if (cash.check) splices.push(cash.check);

  const spread = spreadLegs();
  const iL = TARGET_INDEX[spread.long];
  const iS = TARGET_INDEX[spread.short];
  const iX = TARGET_INDEX[spread.id];
  segment[iX] = new Int8Array(n).fill(-1);
  availableAtD[iX] = availableAtD[iL] && availableAtD[iS];

  let r: Vec[];
  let rPred: Vec[];
  let rState: Vec[];
  let bookCash = cash.cash;
  let bookParBond = parBond;
  if (opts.blind) {
    r = new Array(N_TARGETS);
    rPred = new Array(N_TARGETS);
    rState = new Array(N_TARGETS);
    for (const id of PRIMITIVE_TARGET_IDS) {
      const a = TARGET_INDEX[id];
      r[a] = blindTransform(real[a]);
      rPred[a] = blindPredictorCopy(r[a]);
      // A failed splice's state copy is blinded the same way as rPred (never the real series).
      rState[a] = stateReal[a] === real[a] ? rPred[a] : blindPredictorCopy(blindTransform(stateReal[a]));
    }
    r[iX] = difference(r[iL], r[iS]);
    rPred[iX] = difference(rPred[iL], rPred[iS]);
    rState[iX] = rState[iL] === rPred[iL] && rState[iS] === rPred[iS] ? rPred[iX] : difference(rState[iL], rState[iS]);
    bookCash = blindTransform(cash.cash);
    bookParBond = blindTransform(parBond);
  } else {
    real[iX] = difference(real[iL], real[iS]);
    stateReal[iX] = stateReal[iL] === real[iL] && stateReal[iS] === real[iS] ? real[iX] : difference(stateReal[iL], stateReal[iS]);
    r = real;
    rPred = r;
    rState = stateReal;
  }
  // Data health of the spread from its (real) legs.
  stale[iX] = stale[iL] ? `${spread.long}: ${stale[iL]}` : stale[iS] ? `${spread.short}: ${stale[iS]}` : null;

  return { cal, blind: opts.blind, spliceShift: shift, cash: bookCash, parBond: bookParBond, r, rPred, rState, availableAtD, segment, tailFrom, stale, splices };
}

/** The derived spread of the config (EQ_DUR = EQ − DUR). */
function spreadLegs(): { id: TargetId; long: PrimitiveTargetId; short: PrimitiveTargetId } {
  const spreads = CONFIG.targets.list.filter((t) => !t.primitive);
  if (spreads.length !== 1 || !spreads[0].derived || spreads[0].id !== TARGET_IDS[TARGET_IDS.length - 1]) throw new Error("returns: expected one derived spread, last in TARGET_IDS");
  return { id: spreads[0].id, long: spreads[0].derived.long, short: spreads[0].derived.short };
}

// ================================================================ blind mode

/**
 * Blind mode (BLINDNESS RULE): within the series' own finite span [s0, s1]
 * (first to last finite month, L = s1 − s0 + 1), shift every value forward by
 * `shift` months circularly — v'(s0 + ((i + shift) mod L)) = v(s0 + i) — then
 * reverse time within the span: out(s0 + j) = v'(s1 − j). Interior NaN move
 * with their values. Deterministic, no RNG; outside the span stays NaN.
 * (The composite map j ↦ (L − 1 − shift − j) mod L is a reflection, so
 * applying the transform twice returns the input.)
 */
export function blindTransform(r: Vec, shift: number = BLIND_SHIFT): Vec {
  const out = nanVec(r.length);
  const span = finiteSpan(r);
  if (!span) return out;
  const [s0, s1] = span;
  const L = s1 - s0 + 1;
  const k = ((shift % L) + L) % L;
  const v = new Float64Array(L);
  for (let i = 0; i < L; i++) v[(i + k) % L] = r[s0 + i];
  for (let j = 0; j < L; j++) out[s0 + j] = v[L - 1 - j];
  return out;
}

/**
 * Blind mode only: the predictor copy of an already blinded series b (output
 * of blindTransform). Within b's finite span [s0, s1], L = s1 − s0 + 1:
 * out(s0 + j) = b(s0 + ((j + ⌊L/2⌋) mod L)). The predictor at t therefore
 * equals the outcome copy at t + ⌊L/2⌋ (circularly): TR(t) and y^h(t) come
 * from real months about L/2 apart (≥ 250 months for every v1 target), so the
 * own-trend autocovariance no longer links them. It is a further deterministic
 * circular shift of the blinded series, so the real series is still read
 * only by blindTransform. Residual, documented in ENGINE.md section 5: real
 * state inputs (valuations, credit, daily volatility) meet the blinded outcome
 * near the reversal's fixed points, where outcome month t + 1 is the real
 * month t − 1 (EQ: about 1962-12 and 2013-02).
 */
export function blindPredictorCopy(blinded: Vec): Vec {
  const out = nanVec(blinded.length);
  const span = finiteSpan(blinded);
  if (!span) return out;
  const [s0, s1] = span;
  const L = s1 - s0 + 1;
  const h = Math.floor(L / 2);
  for (let j = 0; j < L; j++) out[s0 + j] = blinded[s0 + ((j + h) % L)];
  return out;
}

// ================================================================ derived predictors and scales

/** Σ v(t − m + 1 .. t), NaN unless all m values are finite. */
function trailingSum(v: Vec, m: number): Vec {
  const out = nanVec(v.length);
  for (let t = m - 1; t < v.length; t++) {
    let s = 0;
    let ok = true;
    for (let k = t - m + 1; k <= t; k++) {
      if (!isNum(v[k])) {
        ok = false;
        break;
      }
      s += v[k];
    }
    if (ok) out[t] = s;
  }
  return out;
}

/** Index of the first element ≥ x (lower bound) in s[0..k). */
function lowerBound(s: Float64Array, k: number, x: number): number {
  let lo = 0;
  let hi = k;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Index of the first element > x (upper bound) in s[0..k). */
function upperBound(s: Float64Array, k: number, x: number): number {
  let lo = 0;
  let hi = k;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Median of the sorted s[0..k) (mean of the two middle values for even k), as linalg.median. */
function sortedMedian(s: Float64Array, k: number): number {
  const h = k >> 1;
  return k % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

/**
 * MAD of the sorted s[0..k) about its median m, as linalg.mad (the median of
 * |x − m|): the deviations below m grow leftwards and those above grow
 * rightwards, so the two middle order statistics come from a merge outwards
 * from m. med − x equals |x − med| exactly in IEEE arithmetic.
 */
function sortedMad(s: Float64Array, k: number, m: number): number {
  const h = k >> 1;
  let left = lowerBound(s, k, m) - 1;
  let right = left + 1;
  let prev = NaN;
  let cur = NaN;
  for (let j = 0; j <= h; j++) {
    const dl = left >= 0 ? m - s[left] : Infinity;
    const dr = right < k ? s[right] - m : Infinity;
    prev = cur;
    if (dl <= dr) {
      cur = dl;
      left--;
    } else {
      cur = dr;
      right++;
    }
  }
  return k % 2 ? cur : (prev + cur) / 2;
}

/**
 * Expanding one-sided robust z (linalg.robustZ conventions): the history at t
 * is every finite x(s), s ≤ t (s < t without includeCurrent); med and scale =
 * madScale·MAD of that history once it has ≥ minCount values; z = clip((x(t) −
 * med)/scale) where x(t) is finite and scale > 0.
 */
function expandingRobustZ(x: Vec, minCount: number, madScale: number, clip: number, includeCurrent: boolean): { z: Vec; med: Vec; scale: Vec } {
  const n = x.length;
  const z = nanVec(n);
  const med = nanVec(n);
  const scale = nanVec(n);
  const sorted = new Float64Array(n);
  let k = 0;
  const insert = (v: number) => {
    const at = upperBound(sorted, k, v);
    sorted.copyWithin(at + 1, at, k);
    sorted[at] = v;
    k++;
  };
  for (let t = 0; t < n; t++) {
    const v = x[t];
    if (includeCurrent && isNum(v)) insert(v);
    if (k >= minCount && k > 0) {
      const m = sortedMedian(sorted, k);
      const d = madScale * sortedMad(sorted, k, m);
      med[t] = m;
      scale[t] = d;
      if (isNum(v) && d > 0) {
        const q = (v - m) / d;
        z[t] = q > clip ? clip : q < -clip ? -clip : q;
      }
    }
    if (!includeCurrent && isNum(v)) insert(v);
  }
  return { z, med, scale };
}

/** Expanding mean of the finite values through t, NaN until minCount values. */
function expandingMean(r: Vec, minCount: number): Vec {
  const out = nanVec(r.length);
  let s = 0;
  let c = 0;
  for (let t = 0; t < r.length; t++) {
    if (isNum(r[t])) {
      s += r[t];
      c++;
    }
    if (c >= minCount && c > 0) out[t] = s / c;
  }
  return out;
}

/** Sample sd (n − 1, two-pass as linalg.sd) of r over [t − w + 1, t]; NaN unless the window is complete and finite. */
function windowSd(r: Vec, t: number, w: number): number {
  const a = t - w + 1;
  if (a < 0 || w < 2) return NaN;
  let s = 0;
  for (let k = a; k <= t; k++) {
    if (!isNum(r[k])) return NaN;
    s += r[k];
  }
  const m = s / w;
  let ss = 0;
  for (let k = a; k <= t; k++) ss += (r[k] - m) * (r[k] - m);
  return Math.sqrt(ss / (w - 1));
}

/** σ(t) = max over the windows of the trailing sample sd, each window fully finite, else NaN. */
function trailingVol(r: Vec, windows: readonly number[]): Vec {
  const out = nanVec(r.length);
  for (let t = 0; t < r.length; t++) {
    let best = -Infinity;
    for (const w of windows) {
      const v = windowSd(r, t, w);
      if (!isNum(v)) {
        best = NaN;
        break;
      }
      if (v > best) best = v;
    }
    if (isNum(best)) out[t] = best;
  }
  return out;
}

/**
 * Target-specific predictors and scales (spec 2.2, 4.1; config forecast),
 * STATE-ONLY with respect to placebo draws (they are predictors and scales,
 * never shifted):
 * - trRaw_a(t) = Σ rPred_a(t−11..t) (all 12 finite; the PREDICTOR copy,
 *   never returns.r); tr = robust z of trRaw
 *   against its history from the target's first finite trRaw to t (including
 *   t), ≥ forecast.trend.minCount values, clipped at robustZ.clip; trMed /
 *   trScale = the reference statistics.
 * - m_a(t) = mean of the finite r_a from the target's first month to t, NaN
 *   until forecast.normal.minMonths values; EQ_DUR: m_EQ − m_DUR.
 * - σ_a(t) = max of the sample sds (n − 1) of r_a over the trailing
 *   forecast.volatility.windows (36 and 6), each window fully finite, else NaN;
 *   EQ_DUR: from r_EQ − r_DUR.
 * - outcomes: y^h_a(t) = standardisedOutcome(r_a, m_a, σ_a, h) for h = 1, 12,
 *   every TargetId.
 * trMed and trScale are set wherever the history has enough values, even when
 * trRaw(t) itself is missing (tr is then NaN).
 */
export function deriveTargets(returns: ReturnsBook): TargetDerived {
  const n = returns.cal.n;
  const f = CONFIG.forecast;
  const rz = CONFIG.robustZ;
  if (f.volatility.rule !== "max") throw new Error(`returns: unsupported volatility rule ${f.volatility.rule}`);
  if (f.horizons.length !== 2) throw new Error("returns: OutcomeSet holds exactly two horizons (y1, y12)");
  const [hShort, hLong] = f.horizons;

  const trRaw: Vec[] = new Array(N_TARGETS);
  const tr: Vec[] = new Array(N_TARGETS);
  const trMed: Vec[] = new Array(N_TARGETS);
  const trScale: Vec[] = new Array(N_TARGETS);
  const m: Vec[] = new Array(N_TARGETS);
  const sigma: Vec[] = new Array(N_TARGETS);
  for (const id of PRIMITIVE_TARGET_IDS) {
    const a = TARGET_INDEX[id];
    trRaw[a] = trailingSum(returns.rPred[a], f.trend.months);
    const z = expandingRobustZ(trRaw[a], f.trend.minCount, rz.madScale, rz.clip, rz.includeCurrent);
    tr[a] = z.z;
    trMed[a] = z.med;
    trScale[a] = z.scale;
    m[a] = expandingMean(returns.r[a], f.normal.minMonths);
    sigma[a] = trailingVol(returns.r[a], f.volatility.windows);
  }
  const spread = spreadLegs();
  const iX = TARGET_INDEX[spread.id];
  trRaw[iX] = nanVec(n);
  tr[iX] = nanVec(n);
  trMed[iX] = nanVec(n);
  trScale[iX] = nanVec(n);
  m[iX] = difference(m[TARGET_INDEX[spread.long]], m[TARGET_INDEX[spread.short]]);
  sigma[iX] = trailingVol(returns.r[iX], f.volatility.windows);

  const y1: Vec[] = new Array(N_TARGETS);
  const y12: Vec[] = new Array(N_TARGETS);
  for (let a = 0; a < N_TARGETS; a++) {
    y1[a] = standardisedOutcome(returns.r[a], m[a], sigma[a], hShort);
    y12[a] = standardisedOutcome(returns.r[a], m[a], sigma[a], hLong);
  }
  return { trRaw, tr, trMed, trScale, m, sigma, outcomes: { y1, y12 } };
}

/** y^h(t) = (Σ_{k=1..h} r(t+k) − h·m(t)) / (σ(t)·√h); NaN unless all h returns, m(t) and σ(t) are finite (σ > 0). */
export function standardisedOutcome(r: Vec, m: Vec, sigma: Vec, h: number): Vec {
  if (!Number.isInteger(h) || h < 1) throw new Error(`standardisedOutcome: bad horizon ${h}`);
  const n = r.length;
  const out = nanVec(n);
  const root = Math.sqrt(h);
  for (let t = 0; t + h < n; t++) {
    const mt = m[t];
    const st = sigma[t];
    if (!isNum(mt) || !(st > 0) || !isNum(st)) continue;
    let s = 0;
    let ok = true;
    for (let k = 1; k <= h; k++) {
      const v = r[t + k];
      if (!isNum(v)) {
        ok = false;
        break;
      }
      s += v;
    }
    if (ok) out[t] = (s - h * mt) / (st * root);
  }
  return out;
}

/** 100·Σ_{k=1..12} r_a(t+k): realised 12-month log excess return in pp (80% ranges, spell outcomes, live call outcomes); NaN unless complete. Reads the OUTCOME copy (returns.r). */
export function realised12Pp(returns: ReturnsBook, a: TargetId, t: number): number {
  const h = CONFIG.forecast.displayHorizon;
  const r = returns.r[TARGET_INDEX[a]];
  if (!Number.isInteger(t) || t < 0 || t + h >= r.length) return NaN;
  let s = 0;
  for (let k = 1; k <= h; k++) {
    const v = r[t + k];
    if (!isNum(v)) return NaN;
    s += v;
  }
  return 100 * s;
}

// ================================================================ native readings of the own trend

/** Decimals of the TR native strings (pp and z), as the page fixtures print them. */
const TR_DP = 1;

/** "12-month excess return" (vs cash), "12-month change" (price-only log changes, USD) or "12-month return" (spreads). */
function trLabel(a: PrimitiveTargetId): string {
  const cfg = targetConfig(a);
  const priceChange = cfg.segments.length > 0 && cfg.segments.every((s) => s.short === null && s.long.reduce === "monthEndLogChange");
  const kind = cfg.vs === "cash" ? "excess return" : priceChange ? "change" : "return";
  return `${CONFIG.forecast.trend.months}-month ${kind}`;
}

/** The TR reading at t: "12-month excess return −3.1% (z −0.6)" (USD: "12-month change"; spreads: "12-month return"), obsMonth = the month of t. value in pp (100 × the log return sum), unit "%". */
export function trNative(derived: TargetDerived, a: PrimitiveTargetId, t: number, cal: Calendar): NativeReading {
  const i = TARGET_INDEX[a];
  const value = 100 * derived.trRaw[i][t];
  const z = derived.tr[i][t];
  const label = trLabel(a);
  const text = isNum(value) ? `${label} ${fmtSigned(value, TR_DP)}% (z ${fmtSigned(z, TR_DP)})` : `${label} n/a`;
  return { value, unit: "%", text, obsMonth: cal.months[t] };
}

/**
 * A TR z move in native units: Δ(12-month return, pp) = 100·Δz·trScale(t);
 * nextRelease "month-end"; text e.g. "12-month return falls below +1.0% by
 * month-end" (drop) or "12-month return turns negative by month-end" (flip).
 * The threshold level is 100·trRaw(t) + Δ; "turns negative/positive" is used
 * for a flip whose threshold rounds to 0.0% from the other side, otherwise
 * "falls below" (Δz < 0) or "rises above" (Δz ≥ 0) the threshold.
 */
export function trNativeMove(derived: TargetDerived, a: PrimitiveTargetId, dz: number, t: number, effect: "flip" | "drop" | "qualify"): NativeMove {
  const i = TARGET_INDEX[a];
  const now = 100 * derived.trRaw[i][t];
  const deltaNative = 100 * dz * derived.trScale[i][t];
  const level = now + deltaNative;
  const label = trLabel(a);
  const monthEndWord = CONFIG.releaseCalendar.unverified.market;
  const by = `by ${monthEndWord}`;
  const roundsToZero = (x: number) => Number(fmtNum(Math.abs(x), TR_DP)) === 0;
  let text: string;
  if (!isNum(level)) text = `${label} ${dz < 0 ? "falls" : "rises"} ${by}`;
  else if (effect === "flip" && roundsToZero(level) && !roundsToZero(now) && Math.sign(now) === -Math.sign(dz)) text = `${label} turns ${dz < 0 ? "negative" : "positive"} ${by}`;
  else text = `${label} ${dz < 0 ? "falls below" : "rises above"} ${fmtSigned(level, TR_DP)}% ${by}`;
  return { coord: "TR", member: a, memberLabel: label, dz, deltaNative, unit: "pp", text, nextRelease: monthEndWord };
}
