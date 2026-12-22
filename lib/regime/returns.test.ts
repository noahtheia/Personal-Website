// Tests for lib/regime/returns.ts on synthetic data only (no cache read):
// par bond prices against independent cash-flow values, cash and target
// splices (fail-closed on a mismatched tail, the splice-shift variant), the
// blind transform and the decoupled predictor copy, the derived predictors
// and scales, standardised outcomes and the TR native strings.

import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFIG } from "./config.ts";
import { EQ_DUR_INDEX, MINUS, N_PRIMITIVE, N_TARGETS, TARGET_INDEX, calIndex, engineCalendar, makeCalendar, nanVec, type Calendar, type ReturnsBook, type Vec } from "./engine-types.ts";
import { PRIMITIVE_TARGET_IDS } from "./ids.ts";
import { robustZ, sd } from "./linalg.ts";
import { addMonths, monthDiff, monthRange } from "./months.ts";
import {
  BLIND_SHIFT,
  blindPredictorCopy,
  blindTransform,
  buildReturns,
  cashReturns,
  deriveTargets,
  parBondPrice,
  parBondReturns,
  realised12Pp,
  spliceCheck,
  standardisedOutcome,
  trNative,
  trNativeMove,
} from "./returns.ts";
import { lastWeekday, type RegimeInputs } from "./sources.ts";
import type { DailySeries, Month, MonthlySeries } from "./types.ts";

// ---------------------------------------------------------------- synthetic inputs

/** Deterministic uniform(0, 1) generator (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normals(seed: number): () => number {
  const u = rng(seed);
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}

const D: Month = "2026-11";
const FRENCH_END: Month = "2026-10";

/** A monthly series over [from, to] from f(month). */
function ms(from: Month, to: Month, f: (m: Month) => number): MonthlySeries {
  return { start: from, values: monthRange(from, to).map(f) };
}

/** Month-end levels from simple returns: L(from) = 100, L(t) = L(t − 1)·(1 + ret(t)). */
function levels(from: Month, to: Month, ret: (m: Month) => number): MonthlySeries {
  let L = 100;
  return ms(from, to, (m) => (m === from ? L : (L *= 1 + ret(m))));
}

/** One daily observation per month on its last weekday. */
function dailyMonthEnd(s: MonthlySeries): DailySeries {
  const months = monthRange(s.start, addMonths(s.start, s.values.length - 1));
  return { dates: months.map(lastWeekday), values: s.values.slice() };
}

type Mismatch = "SPY" | "DGS1MO" | null;

/** Synthetic RegimeInputs with the real sources' spans; every tail tracks its academic leg over the overlap unless `mismatch` names it. */
function synthInputs(mismatch: Mismatch = null, seed = 7): RegimeInputs {
  const z = normals(seed);
  const memo = <T>(f: (m: Month) => T) => {
    const c = new Map<Month, T>();
    return (m: Month) => {
      if (!c.has(m)) c.set(m, f(m));
      return c.get(m)!;
    };
  };
  const mkt = memo(() => 0.007 + 0.045 * z());
  const smb = memo(() => 0.002 + 0.03 * z());
  const ind = Array.from({ length: 12 }, () => memo((m: Month) => mkt(m) + 0.02 * z()));
  // 1-month bill yield (percent) and RF = yield at the prior month-end / 1200 plus tiny noise.
  const bill = memo((m: Month): number => (m <= "2001-06" ? 3 : Math.max(0.05, bill(addMonths(m, -1)) + 0.15 * z())));
  const rf = memo((m: Month) => (m >= "2001-08" ? bill(addMonths(m, -1)) / 1200 + 0.00002 * z() : 0.003 + 0.0005 * z()));
  const y10 = memo((m: Month): number => (m <= "1962-01" ? 4 : Math.max(0.5, y10(addMonths(m, -1)) + 0.2 * z())));
  const y5 = memo((m: Month) => Math.max(0.3, y10(m) - 0.5 + 0.1 * z()));
  const ltr = memo(() => 0.004 + 0.025 * z());
  const corpr = memo((m: Month) => ltr(m) + 0.001 + 0.01 * z());
  const aqr = memo(() => 0.003 + 0.05 * z());
  const gold = memo(() => 0.004 + 0.05 * z());
  const intl = memo((m: Month) => mkt(m) + 0.03 * z());
  const devEx = memo((m: Month) => intl(m) + 0.003 * z());
  const noise = (s: number) => memo(() => s * z());
  const n1 = noise(0.002);
  const n2 = noise(0.002);
  const n3 = noise(0.002);
  const n4 = noise(0.002);
  const n5 = noise(0.003);

  const frenchSpan = (f: (m: Month) => number) => ms("1926-07", FRENCH_END, f);
  const ind12Names = ["NoDur", "Durbl", "Manuf", "Enrgy", "Chems", "BusEq", "Telcm", "Utils", "Shops", "Hlth", "Money", "Other"] as const;
  const ind12 = Object.fromEntries(ind12Names.map((k, i) => [k, frenchSpan(ind[i])])) as RegimeInputs["french"]["ind12"];
  const indOf = (k: (typeof ind12Names)[number]) => ind[ind12Names.indexOf(k)];
  const cyc = (m: Month) => (indOf("Durbl")(m) + indOf("Manuf")(m) + indOf("BusEq")(m) + indOf("Shops")(m)) / 4;
  const def = (m: Month) => (indOf("NoDur")(m) + indOf("Utils")(m) + indOf("Telcm")(m) + indOf("Hlth")(m)) / 4;
  const inFrench = (m: Month) => m <= FRENCH_END;
  const cashAt = (m: Month) => (inFrench(m) ? rf(m) : bill(addMonths(m, -1)) / 1200);

  const spyRet = memo((m: Month) => (mismatch === "SPY" || !inFrench(m) ? 0.007 + 0.045 * z() : mkt(m) + n1(m)));
  // The 8.5-year par bond the engine builds from these yields, so the LQD tail can track corpr − ltr.
  const pbYield = (m: Month) => (0.6 * y10(m) + 0.4 * y5(m)) / 100;
  const parBond = (m: Month) => pbYield(addMonths(m, -1)) / 12 + parBondPrice(pbYield(m), pbYield(addMonths(m, -1)), 8.5 - 1 / 12, 2) - 1;
  const empty: MonthlySeries = { start: "1900-01", values: [] };
  const emptyD: DailySeries = { dates: [], values: [] };
  const billSeries = ms("2001-07", D, (m) => (mismatch === "DGS1MO" ? 0.05 + 5 * rng(monthDiff("2001-07", m) + 99)() : bill(m)));

  return {
    french: {
      mkt: frenchSpan(mkt),
      mktRf: frenchSpan((m) => mkt(m) - rf(m)),
      rf: frenchSpan(rf),
      smb: frenchSpan(smb),
      ind12,
      intlIndAll: ms("1975-01", "2025-12", intl),
      devExUsMkt: ms("1990-07", FRENCH_END, devEx),
      dailyMkt: emptyD,
    },
    goyal: { ltr: ms("1926-01", "2025-12", ltr), corpr: ms("1926-01", "2025-12", corpr) },
    aqr: { commodities: ms("1926-07", "2026-02", aqr) },
    shiller: { p: empty, e: empty, cpi: empty, notes: [], excluded: { p: [], cpi: [] } },
    boe: { goldUsdMonthEnd: levels("1979-01", "2017-04", gold) },
    yahoo: {
      monthly: {
        SPY: levels("1993-01", D, spyRet),
        IVV: levels("2000-05", D, (m) => mkt(inFrench(m) ? m : "2000-01") + n2(m)),
        IWM: levels("2000-05", D, (m) => (inFrench(m) ? mkt(m) + smb(m) : 0.01) + n3(m)),
        LQD: levels("2002-07", D, (m) => parBond(m) + corpr(m <= "2025-12" ? m : "2025-12") - ltr(m <= "2025-12" ? m : "2025-12") + n4(m)),
        DBC: levels("2006-02", D, (m) => aqr(m <= "2026-02" ? m : "2026-02") + cashAt(m) + n5(m)),
        GLD: levels("2004-11", D, (m) => (m <= "2017-04" ? gold(m) : 0.004) + n1(m)),
        EFA: levels("2001-08", D, (m) => (inFrench(m) ? devEx(m) + n1(m) : mkt("2000-01") + n2(m))),
        XLY: levels("1998-12", D, (m) => (inFrench(m) ? cyc(m) : 0.01) + n1(m)),
        XLI: levels("1998-12", D, (m) => (inFrench(m) ? cyc(m) : 0.01) + n2(m)),
        XLK: levels("1998-12", D, (m) => (inFrench(m) ? cyc(m) : 0.01) + n3(m)),
        XLP: levels("1998-12", D, (m) => (inFrench(m) ? def(m) : 0.005) + n4(m)),
        XLU: levels("1998-12", D, (m) => (inFrench(m) ? def(m) : 0.005) + n5(m)),
        XLV: levels("1998-12", D, (m) => (inFrench(m) ? def(m) : 0.005) + n2(m)),
      },
      daily: {
        "^GSPC": emptyD,
        "DX-Y.NYB": dailyMonthEnd(levels("1971-01", D, noise(0.02))),
        VWEHX: dailyMonthEnd(levels("1984-12", D, (m) => 0.006 + 0.02 * rng(monthDiff("1984-12", m) + 5)())),
      },
    },
    fred: {
      monthly: {} as RegimeInputs["fred"]["monthly"],
      monthEnd: {
        DGS1: empty,
        DGS2: empty,
        DGS5: ms("1962-01", D, y5),
        DGS10: ms("1962-01", D, y10),
        DGS1MO: billSeries,
        T10YIE: empty,
      },
      daily: {} as RegimeInputs["fred"]["daily"],
    },
    alfred: { INDPRO: [], PAYEMS: [], UNRATE: [] },
    manifest: {},
    missing: [],
  };
}

const CAL = engineCalendar(D);
const at = (cal: Calendar, m: Month) => {
  const i = calIndex(cal, m);
  assert.ok(i >= 0, `month ${m} on the calendar`);
  return i;
};
const close = (a: number, b: number, tol: number, msg?: string) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);
const BASE_INPUTS = synthInputs();
const BASE = buildReturns(BASE_INPUTS, CAL, { blind: false, spliceShift: 0 });

function corr(x: readonly number[], y: readonly number[]): number {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

// ---------------------------------------------------------------- par bond

test("parBondPrice matches independent cash-flow prices", () => {
  // Reference values: explicit coupon sums (integer periods) and 40-digit decimal arithmetic (fractional maturity).
  close(parBondPrice(0.05, 0.06, 10, 2), 1.0779458114282340473, 1e-14, "10y 6% at 5%");
  close(parBondPrice(0.06, 0.04, 10, 2), 0.85122525139544493174, 1e-14, "10y 4% at 6%");
  close(parBondPrice(0.035, 0.03, 8.5, 2), 0.96351229295519596095, 1e-14, "8.5y 3% at 3.5%");
  close(parBondPrice(0.05, 0.04, 8.5 - 1 / 12, 2), 0.93198105478681414433, 1e-14, "8.5y − 1m 4% at 5%");
  close(parBondPrice(0.0425, 0.025, 8.5 - 1 / 12, 2), 0.87725399730066168523, 1e-14, "8.5y − 1m 2.5% at 4.25%");
  // A loop over the cash flows agrees for integer periods.
  const flows = (y: number, c: number, n: number, k: number) => {
    let p = 0;
    for (let i = 1; i <= n; i++) p += c / k / (1 + y / k) ** i;
    return p + 1 / (1 + y / k) ** n;
  };
  close(parBondPrice(0.07, 0.05, 5, 2), flows(0.07, 0.05, 10, 2), 1e-14, "5y loop");
  // y = 0 gives 1 + cT; tiny yields are continuous with it; at y = c the bond prices at par for any maturity.
  assert.equal(parBondPrice(0, 0.05, 2, 2), 1.1);
  // Near y = 0 the price falls by about the cash-flow-weighted maturity (2.125 years here) per unit of yield.
  close(parBondPrice(1e-12, 0.05, 2, 2), 1.1 - 2.125e-12, 1e-14, "continuity at 0");
  for (const T of [1, 8.5 - 1 / 12, 30]) close(parBondPrice(0.043, 0.043, T, 2), 1, 1e-14, `par at T = ${T}`);
});

test("parBondReturns: 0.6·DGS10 + 0.4·DGS5 at month-end, coupon y(t−1), from 1962-02", () => {
  const inputs = synthInputs();
  const pb = parBondReturns(inputs, CAL);
  const first = at(CAL, CONFIG.parBond.firstReturnMonth);
  assert.ok(Number.isNaN(pb[first - 1]) && Number.isFinite(pb[first]));
  for (const m of ["1962-02", "1987-10", "2026-11"]) {
    const t = at(CAL, m);
    const y = (u: Month) => (0.6 * inputs.fred.monthEnd.DGS10.values[monthDiff("1962-01", u)] + 0.4 * inputs.fred.monthEnd.DGS5.values[monthDiff("1962-01", u)]) / 100;
    const y0 = y(addMonths(m, -1));
    const y1 = y(m);
    close(pb[t], y0 / 12 + parBondPrice(y1, y0, 8.5 - 1 / 12, 2) - 1, 1e-15, m);
  }
  // Unchanged yields: the return is the coupon accrual plus the roll-down to the par price, y/12 exactly.
  const flat = synthInputs();
  flat.fred.monthEnd.DGS10 = ms("1962-01", D, () => 4);
  flat.fred.monthEnd.DGS5 = ms("1962-01", D, () => 4);
  const pf = parBondReturns(flat, CAL);
  close(pf[at(CAL, "2000-01")], 0.04 / 12, 1e-15, "flat yields");
  // A yield rise of 1 pp loses about duration × 1 pp (modified duration of an 8.5y par bond ≈ 6.7).
  flat.fred.monthEnd.DGS10.values[monthDiff("1962-01", "2000-02")] = 5;
  flat.fred.monthEnd.DGS5.values[monthDiff("1962-01", "2000-02")] = 5;
  const jump = parBondReturns(flat, CAL)[at(CAL, "2000-02")];
  assert.ok(jump < -0.06 && jump > -0.07, `yield jump return ${jump}`);
});

// ---------------------------------------------------------------- cash and splice checks

test("spliceCheck: correlation and annualised tracking error over common months; throws on an empty overlap", () => {
  const cal = makeCalendar("2000-01", "2000-06");
  const a = Float64Array.from([1, 2, 3, NaN, 5, 6]);
  const b = Float64Array.from([2, 4, 7, 1, NaN, 12]);
  const c = spliceCheck({ id: "X", target: "EQ", academic: "a", tail: "b", minCorr: 0.99 }, a, b, 0, 5, cal);
  const xs = [1, 2, 3, 6];
  const ys = [2, 4, 7, 12];
  close(c.corr, corr(xs, ys), 1e-15);
  close(c.teAnnPct, sd(xs.map((x, i) => x - ys[i])) * Math.sqrt(12) * 100, 1e-12);
  assert.equal(c.n, 4);
  assert.deepEqual(c.overlap, ["2000-01", "2000-06"]);
  assert.equal(c.pass, c.corr >= 0.99);
  assert.throws(() => spliceCheck({ id: "Y", target: null, academic: "a", tail: "b", minCorr: 0.5 }, a, b, 3, 4, cal), /empty overlap/);
});

test("cash: French RF through French's end, then DGS1MO at the prior month-end / 1200; a failed check fails closed", () => {
  const { cash, check } = cashReturns(BASE_INPUTS, CAL);
  const end = at(CAL, FRENCH_END);
  assert.equal(cash[end], BASE_INPUTS.french.rf.values[monthDiff("1926-07", FRENCH_END)]);
  assert.equal(cash[end + 1], BASE_INPUTS.fred.monthEnd.DGS1MO.values[monthDiff("2001-07", FRENCH_END)] / 100 / 12);
  assert.ok(Number.isNaN(cash[at(CAL, "1926-06")]) && Number.isFinite(cash[at(CAL, "1926-07")]));
  assert.equal(check.id, "cash");
  assert.equal(check.target, null);
  assert.deepEqual(check.overlap, ["2001-08", FRENCH_END]);
  assert.ok(check.pass && check.corr > 0.99, `cash corr ${check.corr}`);
  // The book carries the same cash and the cash row comes after the target splices.
  assert.deepEqual([...BASE.cash], [...cash]);
  assert.equal(BASE.splices[BASE.splices.length - 1].id, "cash");

  const bad = synthInputs("DGS1MO");
  const r = cashReturns(bad, CAL);
  assert.equal(r.check.pass, false);
  assert.ok(Number.isNaN(r.cash[end + 1]) && Number.isFinite(r.cash[end]));
  // Excess targets lose their tail (stale, cash named) but the legs are still available at D.
  const book = buildReturns(bad, CAL, { blind: false, spliceShift: 0 });
  const dur = TARGET_INDEX.DUR;
  assert.ok(Number.isNaN(book.r[dur][CAL.n - 1]));
  assert.match(book.stale[dur] ?? "", /cash/);
  assert.equal(book.availableAtD[dur], true);
});

// ---------------------------------------------------------------- targets

test("buildReturns: log excess returns per segment, baskets, EQ_DUR, data health at D", () => {
  const n = CAL.n;
  const eq = TARGET_INDEX.EQ;
  const t0 = at(CAL, "1950-03");
  const mk = BASE_INPUTS.french.mkt.values[monthDiff("1926-07", "1950-03")];
  const rf = BASE_INPUTS.french.rf.values[monthDiff("1926-07", "1950-03")];
  assert.equal(BASE.r[eq][t0], Math.log1p(mk) - Math.log1p(rf));
  // Tail month D: SPY level change − cash.
  const spy = BASE_INPUTS.yahoo.monthly.SPY.values;
  const iD = monthDiff("1993-01", D);
  assert.equal(BASE.r[eq][n - 1], Math.log1p(spy[iD] / spy[iD - 1] - 1) - Math.log1p(BASE.cash[n - 1]));
  // CD academic leg: equal-weight baskets of the French industries.
  const ind = BASE_INPUTS.french.ind12;
  const k = monthDiff("1926-07", "1960-05");
  const cyc = (ind.Durbl.values[k] + ind.Manuf.values[k] + ind.BusEq.values[k] + ind.Shops.values[k]) / 4;
  const def = (ind.NoDur.values[k] + ind.Utils.values[k] + ind.Telcm.values[k] + ind.Hlth.values[k]) / 4;
  assert.equal(BASE.r[TARGET_INDEX.CD][at(CAL, "1960-05")], Math.log1p(cyc) - Math.log1p(def));
  // SL academic leg: SMB alone; CM academic leg: AQR alone (already excess).
  assert.equal(BASE.r[TARGET_INDEX.SL][at(CAL, "1960-05")], Math.log1p(BASE_INPUTS.french.smb.values[k]));
  assert.equal(BASE.r[TARGET_INDEX.CM][at(CAL, "1960-05")], Math.log1p(BASE_INPUTS.aqr.commodities.values[k]));
  // First return months follow the data: DUR 1962-02, HY 1985-01, USD 1971-02, AU 1979-02 (BoE levels start 1979-01).
  const first = (a: number) => BASE.r[a].findIndex((x) => Number.isFinite(x));
  assert.equal(CAL.months[first(TARGET_INDEX.DUR)], "1962-02");
  assert.equal(CAL.months[first(TARGET_INDEX.HY)], "1985-01");
  assert.equal(CAL.months[first(TARGET_INDEX.USD)], "1971-02");
  assert.equal(CAL.months[first(TARGET_INDEX.AU)], "1979-02");
  assert.equal(CAL.months[first(TARGET_INDEX.IG)], "1926-01");
  // EQ_DUR = EQ − DUR; real mode shares one array set.
  for (let t = 0; t < n; t++) {
    const x = BASE.r[EQ_DUR_INDEX][t];
    const y = BASE.r[eq][t] - BASE.r[TARGET_INDEX.DUR][t];
    assert.ok(Object.is(x, y) || (Number.isNaN(x) && Number.isNaN(y)));
  }
  assert.equal(BASE.rPred, BASE.r);
  // Segments and tails: EQ tail from the month after French's end; AU's explicit boundary; INTL's three segments.
  assert.equal(CAL.months[BASE.tailFrom[eq]], "2026-11");
  assert.equal(BASE.segment[eq][n - 2], 0);
  assert.equal(BASE.segment[eq][n - 1], 1);
  assert.equal(CAL.months[BASE.tailFrom[TARGET_INDEX.AU]], "2017-05");
  assert.equal(CAL.months[BASE.tailFrom[TARGET_INDEX.CM]], "2026-03");
  assert.equal(CAL.months[BASE.tailFrom[TARGET_INDEX.IG]], "2026-01");
  const intl = BASE.segment[TARGET_INDEX.INTL];
  assert.deepEqual([intl[at(CAL, "1990-06")], intl[at(CAL, "1990-07")], intl[at(CAL, FRENCH_END)], intl[n - 1]], [0, 1, 1, 2]);
  assert.ok(BASE.segment[EQ_DUR_INDEX].every((s) => s === -1) && BASE.tailFrom[EQ_DUR_INDEX] === -1);
  // Every leg is through D, every splice passes, nothing is stale.
  assert.ok(BASE.availableAtD.every(Boolean));
  assert.ok(BASE.stale.every((s) => s === null), JSON.stringify(BASE.stale));
  assert.deepEqual(
    BASE.splices.map((s) => s.id),
    [...CONFIG.targets.list.flatMap((t) => t.splices.map((s) => s.id)), "cash"],
  );
  for (const s of BASE.splices) assert.ok(s.pass && s.corr >= s.minCorr && s.teAnnPct >= 0 && s.n > 100, `${s.id} ${s.corr}`);
  const eqSpy = BASE.splices.find((s) => s.id === "EQ_SPY")!;
  assert.deepEqual(eqSpy.overlap, ["1993-02", FRENCH_END]);
  assert.equal(eqSpy.target, "EQ");
  assert.equal(eqSpy.tail, `SPY ${MINUS} cash`);
  // Nothing after D is read: a shorter calendar gives identical returns on its months.
  const T = "2005-06";
  const cut = buildReturns(BASE_INPUTS, engineCalendar(T), { blind: false, spliceShift: 0 });
  const same = (x: number, y: number) => Object.is(x, y) || (Number.isNaN(x) && Number.isNaN(y));
  const dCut = deriveTargets(cut);
  const dAll = deriveTargets(BASE);
  for (let a = 0; a < N_TARGETS; a++) {
    for (let t = 0; t < cut.cal.n; t++) {
      assert.ok(same(cut.r[a][t], BASE.r[a][t]), `r ${a} ${t}`);
      for (const k of ["tr", "trMed", "trScale", "m", "sigma"] as const) assert.ok(same(dCut[k][a][t], dAll[k][a][t]), `${k} ${a} ${t}`);
      if (t + 12 < cut.cal.n) assert.ok(same(dCut.outcomes.y12[a][t], dAll.outcomes.y12[a][t]), `y12 ${a} ${t}`);
    }
  }
});

test("a leg without a value at D: availableAtD false (the month is held upstream) and stale", () => {
  const inputs = synthInputs();
  inputs.yahoo.monthly.DBC = { start: inputs.yahoo.monthly.DBC.start, values: inputs.yahoo.monthly.DBC.values.slice(0, -1) };
  const book = buildReturns(inputs, CAL, { blind: false, spliceShift: 0 });
  const cm = TARGET_INDEX.CM;
  assert.equal(book.availableAtD[cm], false);
  assert.equal(book.stale[cm], `no return at ${D}`);
  assert.ok(Number.isFinite(book.r[cm][CAL.n - 2]));
  assert.equal(book.availableAtD[TARGET_INDEX.EQ], true);
});

test("a splice below its minimum correlation fails closed: tail months NaN, stale names it, legs still available at D", () => {
  const book = buildReturns(synthInputs("SPY"), CAL, { blind: false, spliceShift: 0 });
  const eq = TARGET_INDEX.EQ;
  const n = CAL.n;
  const check = book.splices.find((s) => s.id === "EQ_SPY")!;
  assert.equal(check.pass, false);
  assert.ok(check.corr < check.minCorr);
  assert.ok(Number.isNaN(book.r[eq][n - 1]), "tail month NaN");
  assert.ok(Number.isFinite(book.r[eq][n - 2]), "academic months untouched");
  assert.equal(book.r[eq][n - 2], BASE.r[eq][n - 2]);
  assert.match(book.stale[eq] ?? "", /EQ_SPY/);
  assert.equal(book.availableAtD[eq], true);
  assert.match(book.stale[EQ_DUR_INDEX] ?? "", /^EQ: /);
  assert.equal(book.availableAtD[EQ_DUR_INDEX], true);
  assert.ok(Number.isNaN(book.r[EQ_DUR_INDEX][n - 1]));
  // Other targets are unaffected. INTL's EFA splice compares the long legs (Dev ex US vs EFA, spec 6.4), so it still passes; the SPY leg is EQ_SPY's check.
  assert.equal(book.stale[TARGET_INDEX.CD], null);
  assert.equal(book.stale[TARGET_INDEX.INTL], null);
  assert.equal(book.splices.find((s) => s.id === "INTL_EFA")!.pass, true);
  // R1: the state copy (RET_EQ) keeps the ungated tail, so the failure cannot hold the month through m_growth / m_infl.
  assert.notEqual(book.rState![eq], book.r[eq]);
  assert.ok(Number.isFinite(book.rState![eq][n - 1]), "state copy finite at D");
  const spyV = synthInputs("SPY").yahoo.monthly.SPY.values;
  const iD = monthDiff("1993-01", D);
  assert.equal(book.rState![eq][n - 1], Math.log1p(spyV[iD] / spyV[iD - 1] - 1) - Math.log1p(book.cash[n - 1]));
  for (let t = 0; t < n - 1; t++) assert.ok(Object.is(book.rState![eq][t], book.r[eq][t]), `academic months identical ${t}`);
  assert.equal(book.rState![TARGET_INDEX.CD], book.rPred[TARGET_INDEX.CD], "no failure: the same array");
  assert.equal(BASE.rState![eq], BASE.r[eq]);
  // Blind mode: the failed target's state copy is blinded like rPred (never the real series), finite at D.
  const blind = buildReturns(synthInputs("SPY"), CAL, { blind: true, spliceShift: 0 });
  assert.deepEqual([...blind.rState![eq]], [...blindPredictorCopy(blindTransform(book.rState![eq]))]);
  assert.ok(Number.isFinite(blind.rState![eq][n - 1]));
  assert.equal(blind.rState![TARGET_INDEX.CD], blind.rPred[TARGET_INDEX.CD]);
  // The splice-shift variant fails closed from the moved boundary.
  const shifted = buildReturns(synthInputs("SPY"), CAL, { blind: false, spliceShift: 24 });
  const moved = at(CAL, addMonths("2026-11", -24));
  assert.ok(Number.isNaN(shifted.r[eq][moved]) && Number.isFinite(shifted.r[eq][moved - 1]));
});

test("INTL splices compare the long legs (spec 6.4), not the spreads; the overlap is the months both legs have", () => {
  // EFA tracks Dev ex US with noise 0.012: the legs correlate above 0.95, the spreads (vs French Mkt and SPY) below it.
  const inputs = synthInputs();
  const dev = inputs.french.devExUsMkt;
  const z = normals(404);
  const devAt = (m: Month) => dev.values[monthDiff(dev.start, m)];
  inputs.yahoo.monthly.EFA = levels("2001-08", D, (m) => (m <= FRENCH_END ? devAt(m) + 0.012 * z() : 0.005 + 0.04 * z()));
  const book = buildReturns(inputs, CAL, { blind: false, spliceShift: 0 });
  const efa = book.splices.find((s) => s.id === "INTL_EFA")!;
  const lo = at(CAL, "2001-09");
  const hi = at(CAL, FRENCH_END);
  const efaV = inputs.yahoo.monthly.EFA.values;
  const legA: number[] = [];
  const legB: number[] = [];
  const sprA: number[] = [];
  const sprB: number[] = [];
  const spy = inputs.yahoo.monthly.SPY.values;
  for (let t = lo; t <= hi; t++) {
    const m = CAL.months[t];
    const e = efaV[monthDiff("2001-08", m)] / efaV[monthDiff("2001-08", m) - 1] - 1;
    const s = spy[monthDiff("1993-01", m)] / spy[monthDiff("1993-01", m) - 1] - 1;
    const mk = inputs.french.mkt.values[monthDiff("1926-07", m)];
    legA.push(Math.log1p(devAt(m)));
    legB.push(Math.log1p(e));
    sprA.push(Math.log1p(devAt(m)) - Math.log1p(mk));
    sprB.push(Math.log1p(e) - Math.log1p(s));
  }
  close(efa.corr, corr(legA, legB), 1e-12, "leg correlation");
  assert.ok(efa.corr >= 0.95 && efa.pass, `legs ${efa.corr}`);
  assert.ok(corr(sprA, sprB) < 0.95, `the spread correlation ${corr(sprA, sprB)} would have failed it`);
  assert.equal(efa.academic, "French Developed ex US");
  assert.equal(efa.tail, "EFA");
  // CONF-2: EFA's first return is 2001-09, so the published overlap starts there (the configured window starts 2001-01).
  assert.deepEqual(efa.overlap, ["2001-09", FRENCH_END]);
  assert.equal(efa.n, hi - lo + 1);
  assert.equal(book.stale[TARGET_INDEX.INTL], null);
  const dvx = book.splices.find((s) => s.id === "INTL_DEVEXUS")!;
  assert.deepEqual(dvx.overlap, ["1990-07", "2025-12"]);
  assert.ok(dvx.pass);
  // An EFA leg that does not track Dev ex US fails closed.
  const bad = synthInputs();
  bad.yahoo.monthly.EFA = levels("2001-08", D, () => 0.005 + 0.04 * z());
  const failed = buildReturns(bad, CAL, { blind: false, spliceShift: 0 });
  assert.equal(failed.splices.find((s) => s.id === "INTL_EFA")!.pass, false);
  assert.match(failed.stale[TARGET_INDEX.INTL] ?? "", /^splice INTL_EFA failed/);
  assert.ok(Number.isNaN(failed.r[TARGET_INDEX.INTL][CAL.n - 1]));
});

test("spliceShift moves every target boundary 24 months earlier, clamped to the overlap start; checks and cash unchanged", () => {
  const shift = CONFIG.targets.spliceShiftMonths;
  const book = buildReturns(BASE_INPUTS, CAL, { blind: false, spliceShift: shift });
  const eq = TARGET_INDEX.EQ;
  assert.equal(CAL.months[book.tailFrom[eq]], addMonths("2026-11", -shift));
  assert.equal(CAL.months[book.tailFrom[TARGET_INDEX.AU]], addMonths("2017-05", -shift));
  // In the moved months EQ is served by SPY − cash.
  const t = at(CAL, "2025-03");
  const spy = BASE_INPUTS.yahoo.monthly.SPY.values;
  const i = monthDiff("1993-01", "2025-03");
  assert.equal(book.r[eq][t], Math.log1p(spy[i] / spy[i - 1] - 1) - Math.log1p(book.cash[t]));
  assert.notEqual(book.r[eq][t], BASE.r[eq][t]);
  // INTL_DEVEXUS starts its overlap at its boundary: it cannot move; INTL_EFA moves.
  const intl = book.segment[TARGET_INDEX.INTL];
  assert.deepEqual([intl[at(CAL, "1990-06")], intl[at(CAL, "1990-07")]], [0, 1]);
  assert.equal(CAL.months[book.tailFrom[TARGET_INDEX.INTL]], addMonths("2026-11", -shift));
  // No-splice targets, cash and the checks are identical.
  for (const id of ["DUR", "HY", "USD"] as const) assert.deepEqual([...book.r[TARGET_INDEX[id]]], [...BASE.r[TARGET_INDEX[id]]]);
  assert.deepEqual([...book.cash], [...BASE.cash]);
  assert.deepEqual(book.splices, BASE.splices);
  assert.equal(book.spliceShift, shift);
  assert.throws(() => buildReturns(BASE_INPUTS, CAL, { blind: false, spliceShift: -1 }));
});

// ---------------------------------------------------------------- blind mode

test("blindTransform: circular shift then time reversal within the finite span", () => {
  const v = Float64Array.from([NaN, 1, 2, 3, 4, 5, NaN]);
  // Span [1, 5], L = 5, shift 2: v' = [4, 5, 1, 2, 3]; reversed: [3, 2, 1, 5, 4].
  assert.deepEqual([...blindTransform(v, 2)], [NaN, 3, 2, 1, 5, 4, NaN]);
  // Interior NaN move with their values; nothing outside the span is filled.
  assert.deepEqual([...blindTransform(Float64Array.from([1, NaN, 3, 4]), 1)], [3, NaN, 1, 4]);
  assert.ok(blindTransform(nanVec(4)).every((x) => Number.isNaN(x)));
  // The default shift is the protocol's 331 months (mod L).
  const long = Float64Array.from({ length: 500 }, (_, i) => i);
  assert.deepEqual([...blindTransform(long)], [...blindTransform(long, BLIND_SHIFT)]);
  assert.equal(blindTransform(long)[0], (500 - 1 - BLIND_SHIFT + 500) % 500);
});

test("blindTransform is a permutation that destroys a planted predictive alignment", () => {
  const z = normals(11);
  const L = 900;
  const x = Array.from({ length: L }, () => z());
  // r(t + 1) = 0.8·x(t) + noise: a strong one-month-ahead relation.
  const r = new Float64Array(L).fill(NaN);
  for (let t = 1; t < L; t++) r[t] = 0.8 * x[t - 1] + 0.6 * z();
  const b = blindTransform(r);
  assert.deepEqual([...b].filter(Number.isFinite).sort(), [...r].filter(Number.isFinite).sort(), "same values");
  assert.ok(Number.isNaN(b[0]));
  const before = corr(x.slice(0, L - 1), [...r.slice(1)]);
  const after = corr(x.slice(0, L - 1), [...b.slice(1)]);
  assert.ok(before > 0.75, `planted ${before}`);
  assert.ok(Math.abs(after) < 0.1, `blinded ${after}`);
  // A reflection: the transform applied twice returns the input (nobody does this in the engine).
  assert.deepEqual([...blindTransform(b)], [...r]);
});

test("blindPredictorCopy rotates the blinded series by half its span", () => {
  const b = Float64Array.from([NaN, 10, 11, 12, 13, 14, NaN]);
  // L = 5, ⌊L/2⌋ = 2: out(s0 + j) = b(s0 + (j + 2) mod 5).
  assert.deepEqual([...blindPredictorCopy(b)], [NaN, 12, 13, 14, 10, 11, NaN]);
  assert.ok(blindPredictorCopy(nanVec(3)).every((x) => Number.isNaN(x)));
});

test("blind buildReturns: outcome copy = blindTransform(real), predictor copy = rotation of it, EQ_DUR from each copy's legs", () => {
  const book = buildReturns(BASE_INPUTS, CAL, { blind: true, spliceShift: 0 });
  assert.equal(book.blind, true);
  assert.notEqual(book.rPred, book.r);
  for (const id of PRIMITIVE_TARGET_IDS) {
    const a = TARGET_INDEX[id];
    assert.deepEqual([...book.r[a]], [...blindTransform(BASE.r[a])], id);
    assert.deepEqual([...book.rPred[a]], [...blindPredictorCopy(book.r[a])], id);
    assert.notDeepEqual([...book.r[a]], [...BASE.r[a]], id);
  }
  const eq = TARGET_INDEX.EQ;
  const dur = TARGET_INDEX.DUR;
  for (let t = 0; t < CAL.n; t++) {
    for (const copy of [book.r, book.rPred]) {
      const x = copy[EQ_DUR_INDEX][t];
      const y = copy[eq][t] - copy[dur][t];
      assert.ok(Object.is(x, y) || (Number.isNaN(x) && Number.isNaN(y)));
    }
  }
  // Data health is mode-independent; the cash and par-bond legs are blinded too.
  assert.deepEqual(book.availableAtD, BASE.availableAtD);
  assert.deepEqual(book.stale, BASE.stale);
  assert.deepEqual(book.splices, BASE.splices);
  assert.deepEqual([...book.cash], [...blindTransform(BASE.cash)]);
  assert.deepEqual([...book.parBond], [...blindTransform(BASE.parBond)]);
});

test("blind mode decouples the own trend from the outcomes (synthetic AR(1), φ = 0.3)", () => {
  const z = normals(23);
  const cal = engineCalendar(D);
  const n = cal.n;
  const real: Vec[] = [];
  for (let a = 0; a < N_PRIMITIVE; a++) {
    const v = nanVec(n);
    let prev = 0;
    for (let t = 0; t < n; t++) v[t] = prev = 0.3 * prev + 0.04 * z();
    real.push(v);
  }
  const withSpread = (rs: Vec[]) => [...rs, Float64Array.from(rs[TARGET_INDEX.EQ], (x, t) => x - rs[TARGET_INDEX.DUR][t])];
  const book = (r: Vec[], rPred: Vec[]): ReturnsBook => ({
    cal,
    blind: true,
    spliceShift: 0,
    cash: nanVec(n),
    parBond: nanVec(n),
    r,
    rPred,
    availableAtD: new Array(N_TARGETS).fill(true),
    segment: Array.from({ length: N_TARGETS }, () => new Int8Array(n)),
    tailFrom: new Array(N_TARGETS).fill(0),
    stale: new Array(N_TARGETS).fill(null),
    splices: [],
  });
  const pooled = (d: ReturnType<typeof deriveTargets>) => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (let a = 0; a < N_PRIMITIVE; a++) {
      for (let t = 0; t < n; t++) {
        const x = d.trRaw[a][t];
        const y = d.outcomes.y1[a][t];
        if (Number.isFinite(x) && Number.isFinite(y)) {
          xs.push(x);
          ys.push(y);
        }
      }
    }
    return corr(xs, ys);
  };
  const realR = withSpread(real);
  const blindR = withSpread(real.map((v) => blindTransform(v)));
  const decoupled = withSpread(blindR.slice(0, N_PRIMITIVE).map((v) => blindPredictorCopy(v)));
  const realStat = pooled(deriveTargets(book(realR, realR)));
  const oneCopy = pooled(deriveTargets(book(blindR, blindR)));
  const twoCopies = pooled(deriveTargets(book(blindR, decoupled)));
  // The real own-trend relation is about 0.09; one blinded copy reproduces it (time reversal keeps autocovariances); the predictor copy removes it.
  assert.ok(realStat > 0.05, `real ${realStat}`);
  assert.ok(oneCopy > 0.05, `one copy ${oneCopy}`);
  assert.ok(Math.abs(twoCopies) < 0.03, `two copies ${twoCopies}`);
});

// ---------------------------------------------------------------- derived predictors, scales and outcomes

test("standardisedOutcome: (Σ r(t+1..t+h) − h·m) / (σ·√h), NaN unless complete", () => {
  const r = Float64Array.from([0.01, 0.02, -0.01, 0.03, NaN, 0.01]);
  const m = Float64Array.from([0.005, 0.005, 0.005, 0.005, 0.005, 0.005]);
  const s = Float64Array.from([0.02, 0.02, NaN, 0.02, 0.02, 0]);
  const y1 = standardisedOutcome(r, m, s, 1);
  close(y1[0], (0.02 - 0.005) / 0.02, 1e-15);
  assert.ok(Number.isNaN(y1[2]), "σ missing");
  assert.ok(Number.isNaN(y1[3]), "r(t + 1) missing");
  assert.ok(Number.isNaN(y1[5]), "beyond the end");
  const y2 = standardisedOutcome(r, m, s, 2);
  close(y2[0], (0.02 - 0.01 - 2 * 0.005) / (0.02 * Math.SQRT2), 1e-15);
  assert.ok(Number.isNaN(y2[3]) && Number.isNaN(y2[4]));
  assert.throws(() => standardisedOutcome(r, m, s, 0));
});

test("deriveTargets: TR robust z (one-sided, ≥ 60 values, clipped), m (≥ 120 months), σ = max(sd36, sd6)", () => {
  const d = deriveTargets(BASE);
  const eq = TARGET_INDEX.EQ;
  const r = BASE.r[eq];
  const first = r.findIndex((x) => Number.isFinite(x)); // 1926-07
  // TR raw = Σ of the last 12 predictor-copy returns, all finite.
  assert.ok(Number.isNaN(d.trRaw[eq][first + 10]));
  let s = 0;
  for (let k = first; k <= first + 11; k++) s += r[k];
  assert.equal(d.trRaw[eq][first + 11], s);
  // z equals linalg.robustZ on the history including t, from the 60th value on, clipped at ±3.
  const t60 = first + 11 + 59;
  assert.ok(Number.isNaN(d.tr[eq][t60 - 1]) && Number.isFinite(d.tr[eq][t60]));
  for (const t of [t60, t60 + 1, 600, 900, CAL.n - 1]) {
    const hist = [...d.trRaw[eq].slice(0, t + 1)];
    assert.equal(d.tr[eq][t], robustZ(d.trRaw[eq][t], hist, { scale: CONFIG.robustZ.madScale, clip: CONFIG.robustZ.clip, minCount: CONFIG.forecast.trend.minCount }), `t ${t}`);
  }
  assert.ok(d.tr[eq].every((x) => Number.isNaN(x) || Math.abs(x) <= CONFIG.robustZ.clip));
  // m: expanding mean, NaN until 120 values.
  const m120 = first + 119;
  assert.ok(Number.isNaN(d.m[eq][m120 - 1]));
  let sum = 0;
  for (let k = first; k <= m120; k++) sum += r[k];
  assert.equal(d.m[eq][m120], sum / 120);
  // σ = max of the sample sds over the trailing 36 and 6 months.
  const t = at(CAL, "1990-06");
  const win = (w: number) => [...r.slice(t - w + 1, t + 1)];
  assert.equal(d.sigma[eq][t], Math.max(sd(win(36)), sd(win(6))));
  assert.ok(Number.isNaN(d.sigma[eq][first + 34]) && Number.isFinite(d.sigma[eq][first + 35]));
  // EQ_DUR: no TR; m = m_EQ − m_DUR; σ from the spread's own returns.
  const x = EQ_DUR_INDEX;
  assert.ok(d.tr[x].every(Number.isNaN) && d.trRaw[x].every(Number.isNaN));
  assert.equal(d.m[x][t], d.m[eq][t] - d.m[TARGET_INDEX.DUR][t]);
  const spread = [...BASE.r[x].slice(t - 35, t + 1)];
  assert.equal(d.sigma[x][t], Math.max(sd(spread), sd(spread.slice(30))));
  // Outcomes use the same m and σ.
  assert.equal(d.outcomes.y1[eq][t], (r[t + 1] - d.m[eq][t]) / d.sigma[eq][t]);
  assert.ok(Number.isNaN(d.outcomes.y1[eq][CAL.n - 1]) && Number.isNaN(d.outcomes.y12[eq][CAL.n - 12]));
  assert.ok(Number.isFinite(d.outcomes.y12[eq][CAL.n - 13]));
});

test("predictors and scales at t ignore returns after t (one-sided)", () => {
  const d = deriveTargets(BASE);
  const t = at(CAL, "1980-01");
  const r2 = BASE.r.map((v) => Float64Array.from(v, (x, i) => (i > t ? x * 3 + 0.01 : x)));
  const perturbed = deriveTargets({ ...BASE, r: r2, rPred: r2 });
  for (let a = 0; a < N_TARGETS; a++) {
    for (const k of ["trRaw", "tr", "trMed", "trScale", "m", "sigma"] as const) {
      const p = perturbed[k][a][t];
      const q = d[k][a][t];
      assert.ok(Object.is(p, q) || (Number.isNaN(p) && Number.isNaN(q)), `${k}[${a}]`);
    }
    // Outcomes at t − 12 only read returns through t.
    const p = perturbed.outcomes.y12[a][t - 12];
    const q = d.outcomes.y12[a][t - 12];
    assert.ok(Object.is(p, q) || (Number.isNaN(p) && Number.isNaN(q)));
  }
});

test("realised12Pp reads the outcome copy; TR native strings and moves", () => {
  const d = deriveTargets(BASE);
  const eq = TARGET_INDEX.EQ;
  const t = at(CAL, "2000-01");
  let s = 0;
  for (let k = 1; k <= 12; k++) s += BASE.r[eq][t + k];
  assert.equal(realised12Pp(BASE, "EQ", t), 100 * s);
  assert.ok(Number.isNaN(realised12Pp(BASE, "EQ", CAL.n - 12)) && Number.isFinite(realised12Pp(BASE, "EQ", CAL.n - 13)));

  // Hand-made derived values so the strings are exact.
  const one = (v: number) => Float64Array.from({ length: CAL.n }, () => v);
  const fake = { ...d, trRaw: d.trRaw.map(() => one(-0.031)), tr: d.tr.map(() => one(-0.62)), trScale: d.trScale.map(() => one(0.1)) };
  const D0 = CAL.n - 1;
  assert.deepEqual(trNative(fake, "EQ", D0, CAL), { value: -3.1, unit: "%", text: `12-month excess return ${MINUS}3.1% (z ${MINUS}0.6)`, obsMonth: D });
  assert.equal(trNative(fake, "CD", D0, CAL).text, `12-month return ${MINUS}3.1% (z ${MINUS}0.6)`);
  assert.equal(trNative(fake, "USD", D0, CAL).text, `12-month change ${MINUS}3.1% (z ${MINUS}0.6)`);
  const up = trNativeMove(fake, "SL", 0.41, D0, "drop");
  close(up.deltaNative, 100 * 0.41 * 0.1, 1e-12);
  assert.equal(up.text, "12-month return rises above +1.0% by month-end");
  assert.equal(up.nextRelease, "month-end");
  assert.equal(up.coord, "TR");
  assert.equal(up.unit, "pp");
  assert.equal(trNativeMove(fake, "EQ", -0.2, D0, "qualify").text, `12-month excess return falls below ${MINUS}5.1% by month-end`);
  assert.equal(trNativeMove(fake, "EQ", 0.31, D0, "flip").text, "12-month excess return turns positive by month-end");
});
