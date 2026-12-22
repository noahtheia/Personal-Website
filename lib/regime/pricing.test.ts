// Synthetic tests of the "what markets price" readouts (spec 4.9; ENGINE.md
// section 11, pricing.test.ts): native-unit outcomes and the publication
// rule, the walk-forward purge (outcome published by t) and its equality with
// linalg.ols refits, the OOS RMSE and flag rule, the IC_u statistic, the
// placebo map, convergence share, sentences, history alignment and the
// truncation property. No real data.

import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFIG } from "./config.ts";
import { MINUS, makeCalendar, nanVec } from "./engine-types.ts";
import type { Calendar, MemberPanel, PricingPrepared, PricingResult, PricingRun, SeriesBook, StatePanel, Vec } from "./engine-types.ts";
import { COORD_IDS, PRICING_IDS } from "./ids.ts";
import { ols } from "./linalg.ts";
import { addMonths, lastDay, monthDiff } from "./months.ts";
import { MIN_FIT, convergenceShare, convergenceStats, gapPctileAt, gapPercentile, levelObsMonth, mapPricing, preparePricing, pricedPath, pricingHistory, pricingIcU, pricingRowAt, readoutAvailable, runPricing, runPricingAll } from "./pricing.ts";
import { PricingRowSchema } from "./schema.ts";
import type { AlfredRow } from "./sources.ts";
import type { CoordId, PricingId } from "./types.ts";

// ---------------------------------------------------------------- synthetic panel and book

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normals(n: number, seed: number): number[] {
  const u = rng(seed);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()));
  return out;
}

function ar1(n: number, seed: number, phi: number, mean: number, sd: number): number[] {
  const e = normals(n, seed);
  const out: number[] = [];
  let x = mean;
  for (let i = 0; i < n; i++) {
    x = mean + phi * (x - mean) + sd * e[i];
    out.push(x);
  }
  return out;
}

function member(coord: CoordId, id: string, raw: ArrayLike<number>): MemberPanel {
  const n = raw.length;
  return { coord, id, label: id, sign: 1, unit: "pct", raw: Float64Array.from(raw), med: nanVec(n), scale: nanVec(n), z: nanVec(n), pseudo: new Uint8Array(n), releases: [] };
}

type Synth = {
  payrolls: number[];
  core: number[];
  ff: number[];
  gMom: number[];
  gLvl: number[];
  iMom: number[];
  mGrowth: number[];
  mInfl: number[];
  oneYearMinusFf: number[];
  t10yie: number[];
};

/** Synthetic inputs over cal. The market coordinates carry planted information about the future changes (6 months for growth and inflation, 12 for fed funds). */
function synth(cal: Calendar, seed = 7): Synth {
  const n = cal.n;
  const payrolls = ar1(n, seed, 0.97, 2, 0.25);
  const core = ar1(n, seed + 1, 0.98, 3, 0.15);
  const ff = ar1(n, seed + 2, 0.985, 5, 0.3);
  const noise = (k: number) => normals(n, seed + k);
  const [e1, e2, e3, e4, e5, e6] = [noise(10), noise(11), noise(12), noise(13), noise(14), noise(15)];
  const fut = (x: number[], t: number, h: number) => (t + h < n ? x[t + h] - x[t] : 0);
  return {
    payrolls,
    core,
    ff,
    gMom: e1,
    gLvl: e2,
    iMom: e3,
    mGrowth: payrolls.map((_, t) => 2 * fut(payrolls, t + 1, 6) + e4[t]),
    mInfl: core.map((_, t) => 3 * fut(core, t + 1, 6) + e5[t]),
    oneYearMinusFf: ff.map((_, t) => 0.5 * fut(ff, t, 12) + 0.3 * e6[t]),
    t10yie: core.map((c) => c - 0.5),
  };
}

function makePanel(cal: Calendar, s: Synth, vintage: "realtime" | "latest" = "realtime"): StatePanel {
  const n = cal.n;
  const z = {} as Record<CoordId, Vec>;
  const members = {} as Record<CoordId, MemberPanel[]>;
  for (const c of COORD_IDS) {
    z[c] = nanVec(n);
    members[c] = [];
  }
  z.g_mom = Float64Array.from(s.gMom);
  z.g_lvl = Float64Array.from(s.gLvl);
  z.i_mom = Float64Array.from(s.iMom);
  z.m_growth = Float64Array.from(s.mGrowth);
  z.m_infl = Float64Array.from(s.mInfl);
  members.g_lvl = [member("g_lvl", "payrolls_yoy", s.payrolls)];
  members.i_lvl = [member("i_lvl", "core_yoy", s.core)];
  members.p_stance = [member("p_stance", "real_fed_funds", s.ff.map((f, t) => f - s.core[t]))];
  members.p_path = [member("p_path", "one_year_minus_ff", s.oneYearMinusFf)];
  return { cal, vintage, z, members, full: new Uint8Array(n), firstFull: -1, pseudo: new Uint8Array(n), alt: {} };
}

function monthlySeries(cal: Calendar, id: string, values: number[], lag: number): SeriesBook["series"][string] {
  return { id, kind: "monthly", lag, release: "monthEnd", vintage: "market", data: { start: cal.start, values: values.slice(), filled: new Uint8Array(values.length), last: cal.end } };
}

function makeBook(cal: Calendar, s: Synth): SeriesBook {
  return {
    cal,
    D: cal.end,
    latestDate: lastDay(cal.end),
    series: {
      FEDFUNDS: monthlySeries(cal, "FEDFUNDS", s.ff, 0),
      T10YIE: monthlySeries(cal, "T10YIE", s.t10yie, 0),
      DGS2: monthlySeries(cal, "DGS2", s.ff.map((f) => f + 0.2), 0),
    },
  };
}

/** Truncate a synthetic input set to its first n months. */
function cut(s: Synth, n: number): Synth {
  const out = {} as Synth;
  for (const k of Object.keys(s) as (keyof Synth)[]) out[k] = s[k].slice(0, n);
  return out;
}

const CAL = makeCalendar("1960-01", "2000-12");
const S = synth(CAL);
const PANEL = makePanel(CAL, S);
const BOOK = makeBook(CAL, S);
const ALL = runPricingAll(PANEL, BOOK, CAL);
const D = CAL.n - 1;

// ---------------------------------------------------------------- tests

test("outcomes are native-unit changes, published only when t + knownLag ≤ D", () => {
  const g = ALL.prepared.growth;
  const p = ALL.prepared.policy;
  assert.equal(g.unit, "pp");
  assert.equal(p.unit, "bp");
  assert.equal(g.levelLag, 1);
  assert.equal(ALL.prepared.inflation.levelLag, 1);
  assert.equal(p.levelLag, 0);
  assert.equal(g.knownLag, 7);
  assert.equal(p.knownLag, 12);
  assert.deepEqual(g.window, [monthDiff(CAL.start, CONFIG.pricing.start), D - 7]);
  assert.deepEqual(p.window, [monthDiff(CAL.start, CONFIG.pricing.start), D - 12]);
  for (let t = 0; t < CAL.n; t++) {
    const want = t + 7 <= D ? S.payrolls[t + 6] - S.payrolls[t] : NaN;
    assert.ok(Object.is(g.outcome[t], want) || Math.abs(g.outcome[t] - want) < 1e-12, `growth outcome at ${t}`);
    const wantP = t + 12 <= D ? 100 * (S.ff[t + 12] - S.ff[t]) : NaN;
    assert.ok(Object.is(p.outcome[t], wantP) || Math.abs(p.outcome[t] - wantP) < 1e-9, `policy outcome at ${t}`);
    assert.equal(g.level[t], S.payrolls[t]);
    assert.equal(p.level[t], S.ff[t]);
  }
  assert.equal(levelObsMonth(g, CAL, D), "2000-11");
  assert.equal(levelObsMonth(p, CAL, D), "2000-12");
  // Context: T10YIE only from its config from-month (2003-01 is after this calendar, so none here); policy 2y − FF.
  assert.ok(ALL.prepared.inflation.context && ALL.prepared.inflation.context.every((x) => Number.isNaN(x)));
  assert.ok(Math.abs((ALL.prepared.policy.context as Vec)[D] - 0.2) < 1e-12);
  assert.equal(ALL.prepared.growth.context, null);
  assert.throws(() => preparePricing("growth", makePanel(CAL, S, "latest"), BOOK, CAL), /real-time panel/);
});

test("the walk-forward fit is purged (outcome published by t) and equals linalg.ols refits", () => {
  for (const id of PRICING_IDS) {
    const prep = ALL.prepared[id];
    const run = ALL.runs[id];
    const cols = [...prep.dataX, ...prep.mktX];
    const pD = prep.dataX.length;
    for (const t of [prep.window[0], prep.window[0] + 37, 300, D]) {
      const X: number[][] = [];
      const y: number[] = [];
      for (let s = 0; s + prep.knownLag <= t; s++) {
        const row = cols.map((c) => c[s]);
        if (Number.isFinite(prep.outcome[s]) && row.every(Number.isFinite)) {
          X.push(row);
          y.push(prep.outcome[s]);
        }
      }
      assert.ok(X.length >= MIN_FIT);
      const fitD = ols(X.map((r) => r.slice(0, pD)), y);
      const fitA = ols(X, y);
      assert.ok(fitD && fitA);
      const xt = cols.map((c) => c[t]);
      const wantD = xt.slice(0, pD).reduce((a, v, j) => a + v * fitD.coef[j], 0);
      const wantA = xt.reduce((a, v, j) => a + v * fitA.coef[j], 0);
      assert.ok(Math.abs(run.dataOnly[t] - wantD) < 1e-9 * (1 + Math.abs(wantD)), `${id} data-only at ${t}`);
      assert.ok(Math.abs(run.augmented[t] - wantA) < 1e-9 * (1 + Math.abs(wantA)), `${id} augmented at ${t}`);
    }
    // Perturbing outcomes not yet published at t (s > t − knownLag) leaves every forecast up to t unchanged.
    const t0 = 400;
    const outcome = Float64Array.from(prep.outcome);
    for (let s = t0 - prep.knownLag + 1; s < outcome.length; s++) if (Number.isFinite(outcome[s])) outcome[s] += 100;
    const late = runPricing({ ...prep, outcome });
    for (let t = 0; t <= t0; t++) {
      assert.ok(Object.is(late.dataOnly[t], run.dataOnly[t]), `${id} data-only moved at ${t}`);
      assert.ok(Object.is(late.augmented[t], run.augmented[t]), `${id} augmented moved at ${t}`);
      assert.ok(Object.is(late.marketImplied[t], run.marketImplied[t]), `${id} market-implied moved at ${t}`);
    }
    // The month just published at t0 does enter the fit at t0.
    const edge = Float64Array.from(prep.outcome);
    edge[t0 - prep.knownLag] += 100;
    const moved = runPricing({ ...prep, outcome: edge });
    assert.ok(Object.is(moved.dataOnly[t0 - 1], run.dataOnly[t0 - 1]));
    assert.notEqual(moved.dataOnly[t0], run.dataOnly[t0]);
  }
  // Too few published months: no forecast.
  const g = ALL.prepared.growth;
  const first = ALL.runs.growth.dataOnly.findIndex(Number.isFinite);
  let rows = 0;
  for (let s = 0; s + g.knownLag <= first; s++) if ([g.outcome[s], ...g.dataX.map((c) => c[s]), ...g.mktX.map((c) => c[s])].every(Number.isFinite)) rows++;
  assert.equal(rows, MIN_FIT);
});

test("policy: the pure market-implied model is a walk-forward OLS on [1, 1y − FF]; growth and inflation copy augmented", () => {
  const prep = ALL.prepared.policy;
  const t = D;
  const X: number[][] = [];
  const y: number[] = [];
  for (let s = 0; s + prep.knownLag <= t; s++) {
    const row = (prep.impliedX as Vec[]).map((c) => c[s]);
    if (Number.isFinite(prep.outcome[s]) && row.every(Number.isFinite)) {
      X.push(row);
      y.push(prep.outcome[s]);
    }
  }
  const fit = ols(X, y);
  assert.ok(fit);
  const want = fit.coef[0] + fit.coef[1] * S.oneYearMinusFf[t];
  assert.ok(Math.abs(ALL.runs.policy.marketImplied[t] - want) < 1e-9 * (1 + Math.abs(want)));
  assert.equal(pricedPath(ALL, t), ALL.runs.policy.marketImplied[t]);
  assert.ok(Number.isNaN(pricedPath(ALL, -1)) && Number.isNaN(pricedPath(ALL, CAL.n)));
  assert.ok(ALL.prepared.growth.impliedX === null);
  assert.deepEqual([...ALL.runs.growth.marketImplied], [...ALL.runs.growth.augmented]);
});

test("data-only OOS RMSE uses published forecast errors only, and the flag rule is |gap| ≥ flagRmse × RMSE", () => {
  for (const id of PRICING_IDS) {
    const prep = ALL.prepared[id];
    const run = ALL.runs[id];
    let flags = 0;
    let unflagged = 0;
    for (let t = 0; t < CAL.n; t++) {
      let sse = 0;
      let ne = 0;
      for (let s = 0; s + prep.knownLag <= t; s++) {
        const e = prep.outcome[s] - run.dataOnly[s];
        if (Number.isFinite(e)) {
          sse += e * e;
          ne++;
        }
      }
      const want = ne >= MIN_FIT ? Math.sqrt(sse / ne) : NaN;
      assert.ok(Object.is(run.oosRmse[t], want) || Math.abs(run.oosRmse[t] - want) < 1e-9 * want, `${id} rmse at ${t}`);
      const g = run.gap[t];
      assert.ok(Object.is(g, run.augmented[t] - run.dataOnly[t]));
      const wantFlag = Number.isFinite(g) && Number.isFinite(want) && g !== 0 && Math.abs(g) >= CONFIG.pricing.flagRmse * want;
      assert.equal(run.flagged[t] === 1, wantFlag, `${id} flag at ${t}`);
      if (wantFlag) flags++;
      else if (Number.isFinite(g) && Number.isFinite(want)) unflagged++;
    }
    assert.ok(flags > 0 && unflagged > 0, `${id}: both flagged and unflagged months`);
  }
});

test("IC_u statistic: hand formula over the window, equal in runPricing and pricingIcU, 0 for a collinear market regressor", () => {
  for (const id of PRICING_IDS) {
    const prep = ALL.prepared[id];
    const run = ALL.runs[id];
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    let n = 0;
    for (let t = prep.window[0]; t <= prep.window[1]; t++) {
      const x = run.augmented[t] - run.dataOnly[t];
      const y = prep.outcome[t] - run.dataOnly[t];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      sxy += x * y;
      sxx += x * x;
      syy += y * y;
      n++;
    }
    assert.ok(n > 300);
    const want = sxy / Math.sqrt(sxx * syy);
    assert.ok(Math.abs(run.icU - want) < 1e-12, `${id} icU`);
    assert.equal(pricingIcU(prep), run.icU);
    assert.ok(run.icU > 0.2, `${id}: planted market information gives a clearly positive IC (${run.icU})`);
  }
  // A market regressor equal to the constant is collinear: no augmented forecast, IC 0 (zero rule), never NaN.
  const g = ALL.prepared.growth;
  const flat: PricingPrepared = { ...g, mktX: [new Float64Array(CAL.n).fill(1)] };
  assert.equal(pricingIcU(flat), 0);
  assert.equal(runPricing(flat).icU, 0);
  assert.equal(runPricing(flat).convergenceShare, 0);
  assert.equal(runPricing(flat).convergenceN, 0);
});

test("mapPricing moves the data and outcome block to σ(t) and leaves the market regressors fixed", () => {
  const prep = ALL.prepared.policy;
  const [w0, w1] = prep.window;
  const L = w1 - w0 + 1;
  const k = 97;
  const map = new Int32Array(L);
  for (let i = 0; i < L; i++) map[i] = w0 + ((i + k) % L);
  const m = mapPricing(prep, map, w0);
  for (let t = 0; t < CAL.n; t++) {
    const src = t >= w0 && t <= w1 ? map[t - w0] : t;
    assert.ok(Object.is(m.outcome[t], prep.outcome[src]));
    assert.ok(Object.is(m.level[t], prep.level[src]));
    for (let j = 1; j < prep.dataX.length; j++) assert.ok(Object.is(m.dataX[j][t], prep.dataX[j][src]));
    assert.equal(m.dataX[0][t], 1);
  }
  assert.equal(m.mktX, prep.mktX);
  assert.equal(m.impliedX, prep.impliedX);
  assert.notEqual(m.outcome, prep.outcome);
  // Reusing buffers gives the same view; the prepared readout is untouched.
  const before = Float64Array.from(prep.outcome);
  const other = new Int32Array(L);
  for (let i = 0; i < L; i++) other[i] = w1 - ((i + 60) % L);
  const into = mapPricing(prep, other, w0);
  const again = mapPricing(prep, map, w0, into);
  assert.equal(again, into);
  assert.deepEqual([...again.outcome], [...m.outcome]);
  assert.deepEqual([...again.dataX[2]], [...m.dataX[2]]);
  assert.deepEqual([...prep.outcome], [...before]);
  assert.equal(pricingIcU(again), pricingIcU(m));
  // Breaking the timing between markets and data destroys the planted information.
  assert.ok(Math.abs(pricingIcU(m)) < ALL.runs.policy.icU / 2);
  assert.throws(() => mapPricing(prep, map, w0, prep), /aliases/);
});

test("convergence share: flagged months with a published outcome where the data moved toward markets", () => {
  const gap = Float64Array.from([0.5, -0.4, 0.3, 0.6, -0.2, 0.9, NaN, 0.4]);
  const dataOnly = Float64Array.from([0, 0, 0, 0, 0, 0, 0, 0]);
  const outcome = Float64Array.from([0.2, 0.1, -0.3, 0.1, -0.5, NaN, 1, 0.2]);
  const flagged = Uint8Array.from([1, 1, 1, 0, 1, 1, 1, 1]);
  // Window [0, 6]: flagged with finite outcome and gap: 0 (hit), 1 (miss), 2 (miss), 4 (hit); 5 has no outcome, 6 no gap, 3 not flagged, 7 outside.
  assert.equal(convergenceShare(gap, dataOnly, outcome, flagged, 0, 6), 0.5);
  assert.equal(convergenceShare(gap, dataOnly, outcome, flagged, 0, 7), 0.6);
  assert.equal(convergenceShare(gap, dataOnly, outcome, new Uint8Array(8), 0, 7), 0);
  // CONF-3: the count behind the share is published, so 0 over no months is distinguishable from a 0% record.
  // A8: the number of hits is published beside N, so the page never rounds share × N back into a count.
  assert.deepEqual(convergenceStats(gap, dataOnly, outcome, flagged, 0, 6), { convergenceShare: 0.5, convergenceN: 4, convergenceHits: 2 });
  assert.deepEqual(convergenceStats(gap, dataOnly, outcome, flagged, 0, 7), { convergenceShare: 0.6, convergenceN: 5, convergenceHits: 3 });
  assert.deepEqual(convergenceStats(gap, dataOnly, outcome, new Uint8Array(8), 0, 7), { convergenceShare: 0, convergenceN: 0, convergenceHits: 0 });
  assert.deepEqual(convergenceStats(Float64Array.from([-0.5]), Float64Array.from([0]), Float64Array.from([0.2]), Uint8Array.from([1]), 0, 0), { convergenceShare: 0, convergenceN: 1, convergenceHits: 0 });
  // Relative to the data-only forecast, not to zero.
  assert.equal(convergenceShare(gap, Float64Array.from([0.5, 0, 0, 0, 0, 0, 0, 0]), outcome, flagged, 0, 0), 0);
  for (const id of PRICING_IDS) {
    const r = ALL.runs[id];
    const p = ALL.prepared[id];
    assert.equal(r.convergenceShare, convergenceShare(r.gap, r.dataOnly, p.outcome, r.flagged, p.window[0], p.window[1]));
    const st = convergenceStats(r.gap, r.dataOnly, p.outcome, r.flagged, p.window[0], p.window[1]);
    assert.equal(r.convergenceN, st.convergenceN);
    assert.equal(r.convergenceHits, st.convergenceHits);
    assert.ok(st.convergenceHits <= st.convergenceN);
    assert.ok(r.convergenceShare > 0.5, `${id}: planted information converges (${r.convergenceShare})`);
  }
});

/** A hand-made one-row result at D for the sentence tests. */
function handResult(cal: Calendar, rows: Partial<Record<PricingId, { level: number; aug: number; dOnly: number; implied?: number; context?: number; flagged?: boolean }>>): PricingResult {
  const n = cal.n;
  const prepared = {} as Record<PricingId, PricingPrepared>;
  const runs = {} as Record<PricingId, PricingRun>;
  for (const id of PRICING_IDS) {
    const r = rows[id] ?? { level: NaN, aug: NaN, dOnly: NaN };
    const at = (x: number) => {
      const v = nanVec(n);
      v[n - 1] = x;
      return v;
    };
    const flagged = new Uint8Array(n);
    flagged[n - 1] = r.flagged ? 1 : 0;
    prepared[id] = {
      id,
      unit: id === "policy" ? "bp" : "pp",
      window: [0, n - 1 - (id === "policy" ? 12 : 7)],
      knownLag: id === "policy" ? 12 : 7,
      outcome: nanVec(n),
      level: at(r.level),
      levelLag: id === "policy" ? 0 : 1,
      dataX: [],
      mktX: [],
      impliedX: null,
      context: r.context === undefined ? null : at(r.context),
    };
    runs[id] = { dataOnly: at(r.dOnly), augmented: at(r.aug), marketImplied: at(r.implied ?? r.aug), gap: at(r.aug - r.dOnly), oosRmse: nanVec(n), flagged, icU: 0, convergenceShare: 0.58, convergenceN: 12 };
  }
  return { prepared, runs };
}

test("readout rows and sentences are in native units", () => {
  const cal = makeCalendar("2026-01", "2026-11");
  const t = cal.n - 1;
  const res = handResult(cal, {
    growth: { level: 1.1, aug: -0.4, dOnly: -0.1, flagged: true },
    inflation: { level: 2.8, aug: -0.2, dOnly: 0.1, context: 2.3 },
    policy: { level: 4.1, aug: 25, dOnly: 10, implied: 40 },
  });
  const test1 = { badge: false, pPen: 0.41 };
  const g = pricingRowAt("growth", res, t, cal, test1);
  assert.equal(g.sentence, "Markets imply payroll growth y/y moves from 1.1% to 0.7% by Apr; the data alone imply 1.0%");
  assert.equal(g.obsMonth, "2026-10");
  assert.equal(g.now, 1.1);
  assert.equal(g.marketImplied, -0.4);
  assert.equal(g.dataOnly, -0.1);
  assert.ok(Math.abs(g.gap + 0.3) < 1e-12);
  assert.equal(g.flagged, true);
  assert.equal(g.unit, "pp");
  assert.equal(g.convergenceShare, 0.58);
  const i = pricingRowAt("inflation", res, t, cal, { badge: true, pPen: 0.06 });
  assert.equal(i.sentence, "Markets imply core CPI y/y 2.6% by Apr; data alone 2.9%; 10y breakeven 2.3%");
  assert.equal(i.badge, true);
  const p = pricingRowAt("policy", res, t, cal, { badge: false, pPen: 0.72 });
  assert.equal(p.sentence, "Markets price +40 bp over 12 months; the reaction function implies +10 bp; data plus markets +25 bp");
  assert.equal(p.obsMonth, "2026-11");
  assert.equal(p.unit, "bp");
  assert.equal(p.marketImplied, 25);
  for (const row of [g, i, p]) PricingRowSchema.parse(row);

  // Negative values use U+2212; no breakeven clause without the context series.
  const neg = handResult(cal, { policy: { level: 4.1, aug: -12.4, dOnly: 3, implied: -35.2 }, inflation: { level: 0.4, aug: -0.9, dOnly: -0.5 } });
  assert.equal(pricingRowAt("policy", neg, t, cal, test1).sentence, `Markets price ${MINUS}35 bp over 12 months; the reaction function implies +3 bp; data plus markets ${MINUS}12 bp`);
  assert.equal(pricingRowAt("inflation", neg, t, cal, test1).sentence, `Markets imply core CPI y/y ${MINUS}0.5% by Apr; data alone ${MINUS}0.1%`);

  // A missing readout still validates: zeros, not flagged, and says so.
  const missing = pricingRowAt("growth", neg, t, cal, test1);
  PricingRowSchema.parse(missing);
  assert.equal(missing.flagged, false);
  assert.equal(missing.marketImplied, 0);
  assert.match(missing.sentence, /not available for Nov 2026/);
  assert.equal(missing.gapPctile, null, "no percentile for a readout that is not available");
  // gapPctile: the hand-built runs have no past gap, so there is nothing to rank against
  assert.deepEqual([g.gapPctile, g.gapPctileN], [null, 0]);

  // On the synthetic run every row at D validates.
  for (const id of PRICING_IDS) PricingRowSchema.parse(pricingRowAt(id, ALL, D, CAL, test1));
});

test("gapPercentile: today's |gap| against the row's own past |gaps| from the window start (computable months only)", () => {
  const n = 12;
  const prep = { window: [2, n - 1] } as unknown as PricingPrepared;
  // months 0-1 before the window, a NaN month (not computable as of its date), then |gaps| 0.1..0.8
  const gap = Float64Array.from([9, 9, 0.1, -0.2, NaN, 0.3, -0.4, 0.5, 0.6, -0.7, 0.8, -0.45]);
  const run = { gap } as unknown as PricingRun;
  const t = n - 1;
  const r = gapPercentile(prep, run, t);
  assert.equal(r.n, 8, "months 2..10 less the NaN month; the pre-window 9s are ignored");
  assert.equal(r.pctile, (100 * 4) / 8, "|−0.45| beats 0.1, 0.2, 0.3, 0.4");
  assert.equal(gapPercentile(prep, run, 2).pctile, null, "no past month at the window start");
  assert.equal(gapPercentile(prep, run, 2).n, 0);
  assert.equal(gapPercentile(prep, run, 4).pctile, null, "today's gap not computable");
  assert.equal(gapPercentile(prep, run, 4).n, 2);
  assert.equal(gapPercentile(prep, { gap: Float64Array.from([0, 0, 0.5, 0.5, 0.5]) } as unknown as PricingRun, 4).pctile, 0, "ties are not counted below (one-sided)");
  // on the synthetic run every readout at D has a percentile over the window months before D
  for (const id of PRICING_IDS) {
    const row = pricingRowAt(id, ALL, D, CAL, { badge: false, pPen: 1 });
    const gp = gapPercentile(ALL.prepared[id], ALL.runs[id], D);
    assert.deepEqual([row.gapPctile, row.gapPctileN], [gp.pctile, gp.n]);
    if (gp.pctile !== null) assert.ok(gp.pctile >= 0 && gp.pctile <= 100 && gp.n > 0);
    // A8: the row carries the exact count behind the convergence share
    assert.equal(row.convergenceHits, ALL.runs[id].convergenceHits);
    assert.ok(row.convergenceN !== undefined && (row.convergenceHits ?? 0) <= row.convergenceN);
  }
});

test("gapPctileAt: the published percentile is null when the readout is not available, with N still counted", () => {
  const n = 6;
  const vec = (xs: number[]) => Float64Array.from(xs);
  const prep = { window: [0, n - 1], level: vec([1, 1, 1, 1, 1, 1]) } as unknown as PricingPrepared;
  const run = {
    gap: vec([0.1, 0.2, 0.3, 0.4, 0.5, 0.35]),
    augmented: vec([1, 1, 1, 1, 1, 1]),
    dataOnly: vec([1, 1, 1, 1, 1, 1]),
    marketImplied: vec([1, 1, 1, 1, 1, NaN]),
  } as unknown as PricingRun;
  assert.equal(readoutAvailable("growth", prep, run, 5), true);
  assert.deepEqual(gapPctileAt("growth", prep, run, 5), { gapPctile: 60, gapPctileN: 5 });
  // policy needs the pure market-implied change as well
  assert.equal(readoutAvailable("policy", prep, run, 5), false);
  assert.deepEqual(gapPctileAt("policy", prep, run, 5), { gapPctile: null, gapPctileN: 5 });
  // a missing level or forecast makes the readout unavailable; out-of-range t too
  const noLevel = { ...prep, level: vec([1, 1, 1, 1, 1, NaN]) } as unknown as PricingPrepared;
  assert.equal(gapPctileAt("growth", noLevel, run, 5).gapPctile, null);
  assert.equal(readoutAvailable("inflation", prep, { ...run, dataOnly: vec([1, 1, 1, 1, 1, NaN]) } as unknown as PricingRun, 5), false);
  assert.equal(readoutAvailable("growth", prep, run, n), false);
});

test("history arrays align with regimes.historyFrom..D, null before the window and where missing", () => {
  const from = monthDiff(CAL.start, CONFIG.regimes.historyFrom);
  for (const id of PRICING_IDS) {
    const h = pricingHistory(ALL, id);
    const prep = ALL.prepared[id];
    const run = ALL.runs[id];
    assert.equal(h.marketImplied.length, CAL.n - from);
    for (const k of ["dataOnly", "actual", "flagged"] as const) assert.equal(h[k].length, CAL.n - from);
    for (let i = 0; i < h.actual.length; i++) {
      const t = from + i;
      const inWin = t >= prep.window[0];
      assert.equal(h.marketImplied[i], inWin && Number.isFinite(run.augmented[t]) ? run.augmented[t] : null);
      assert.equal(h.dataOnly[i], inWin && Number.isFinite(run.dataOnly[t]) ? run.dataOnly[t] : null);
      assert.equal(h.actual[i], inWin && Number.isFinite(prep.outcome[t]) ? prep.outcome[t] : null);
      assert.equal(h.flagged[i], inWin && run.flagged[t] === 1);
    }
    assert.equal(h.actual[h.actual.length - 1], null);
    assert.notEqual(h.marketImplied[h.marketImplied.length - 1], null);
  }
  // Without a calendar on the result the arrays span the whole calendar.
  const { prepared, runs } = ALL;
  assert.equal(pricingHistory({ prepared, runs }, "growth").actual.length, CAL.n);
});

test("truncation: a run cut at T reproduces every forecast, RMSE and flag up to T", () => {
  const T = 361;
  const calT = makeCalendar(CAL.start, CAL.months[T]);
  const sT = cut(S, calT.n);
  // The market regressors of the full run were built from future data; cutting keeps their values up to T as they are.
  const cutRes = runPricingAll(makePanel(calT, sT), makeBook(calT, sT), calT);
  for (const id of PRICING_IDS) {
    const a = ALL.runs[id];
    const b = cutRes.runs[id];
    const pa = ALL.prepared[id];
    const pb = cutRes.prepared[id];
    for (let t = 0; t <= T; t++) {
      for (const k of ["dataOnly", "augmented", "marketImplied", "oosRmse"] as const) assert.ok(Object.is(a[k][t], b[k][t]), `${id} ${k} at ${t}`);
      assert.equal(a.flagged[t], b.flagged[t]);
      // Outcomes published by T agree; later ones are not yet known in the cut run.
      if (t + pa.knownLag <= T) assert.ok(Object.is(pa.outcome[t], pb.outcome[t]));
      else assert.ok(Number.isNaN(pb.outcome[t]));
    }
  }
});

test("growth outcome uses the first release: a print delayed one month (shutdown) is read from the next vintage, not later", () => {
  const u = 300; // decision month whose own vintage lacks obs u − 1 (delayed release)
  const t = u - 6;
  const rowsFor = (delayedStart: string): AlfredRow[] => {
    const rows: AlfredRow[] = [];
    for (let i = 0, m = "1950-01"; m <= CAL.months[D - 1]; i++, m = addMonths(m, 1)) {
      const normal = `${addMonths(m, 1)}-01`;
      const delayed = m === CAL.months[u - 1] || m === CAL.months[u];
      rows.push({ obs: m, value: 100 * 1.02 ** (i / 12), rtStart: delayed ? delayedStart : normal, rtEnd: "9999-12-31" });
    }
    return rows;
  };
  const sNaN = { ...S, payrolls: S.payrolls.map((x, k) => (k === u ? NaN : x)) };
  const panel = makePanel(CAL, sNaN);
  const withRows = (rows: AlfredRow[]): SeriesBook => {
    const b = makeBook(CAL, sNaN);
    return { ...b, series: { ...b.series, PAYEMS: { id: "PAYEMS", kind: "alfred", lag: 1, release: "employment", rows, firstVintage: "1950-02-01" } } };
  };
  // Released on the last day of month u + 1 (inside knownLag = 7): the outcome uses that first print, y/y = 2%.
  const late = preparePricing("growth", panel, withRows(rowsFor(lastDay(CAL.months[u + 1]))), CAL);
  assert.ok(Math.abs(late.outcome[t] - (2 - S.payrolls[t])) < 1e-9);
  // Released in month u + 2 (beyond knownLag): not known in time, the outcome is missing.
  const tooLate = preparePricing("growth", panel, withRows(rowsFor(`${CAL.months[u + 2]}-01`)), CAL);
  assert.ok(Number.isNaN(tooLate.outcome[t]));
  // Without the series in the book (synthetic callers) there is no re-read either.
  assert.ok(Number.isNaN(preparePricing("growth", panel, makeBook(CAL, sNaN), CAL).outcome[t]));
  // Every other month is unchanged.
  for (let k = 0; k < CAL.n; k++) if (k !== t && k !== u) assert.ok(Object.is(late.outcome[k], ALL.prepared.growth.outcome[k]));
});

test("pricingIcU is fast enough for about 1,066 draws per row", () => {
  const prep = ALL.prepared.growth;
  const [w0, w1] = prep.window;
  const L = w1 - w0 + 1;
  const map = new Int32Array(L);
  let into: PricingPrepared | undefined;
  const start = performance.now();
  for (let k = 60; k < 160; k++) {
    for (let i = 0; i < L; i++) map[i] = w0 + ((i + k) % L);
    into = mapPricing(prep, map, w0, into);
    pricingIcU(into);
  }
  const perDraw = (performance.now() - start) / 100;
  assert.ok(perDraw < 5, `${perDraw.toFixed(2)} ms per draw`);
});
