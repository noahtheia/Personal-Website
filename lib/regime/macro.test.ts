// Unit tests for lib/regime/macro.ts on a synthetic series book and state
// (no cache): outcome timing, eligibility, real-time regressors, the local
// IRLS, the walk-forward evaluation, LORO, reliability and sentences.

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAnalogWeights } from "./analog.ts";
import { CONFIG, macroOutcome } from "./config.ts";
import { type AnalogWeights, type Calendar, type MacroResult, type ResolvedSeries, type SeriesBook, type StatePanel, type Vec, calIndex, makeCalendar } from "./engine-types.ts";
import { COORD_IDS } from "./ids.ts";
import { logitFit } from "./linalg.ts";
import {
  analogProbability,
  irlsLogit,
  leaveOneRecessionOut,
  loroLeaveOut,
  macroOutcomeAt,
  mapMacro,
  nberSpells,
  prepareMacro,
  recessionOnsets,
  reliabilityTable,
  runMacro,
  runMacroAll,
} from "./macro.ts";
import { addMonths, lastDay } from "./months.ts";
import type { CoordId, Month } from "./types.ts";

// ---------------------------------------------------------------- synthetic fixtures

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

function gauss(r: () => number): number {
  const u = Math.max(r(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

const START = "1950-01";
const FULL_FROM = "1964-01";
const CAL = makeCalendar(START, "2000-12");
const N = CAL.n;
const ONSETS: Month[] = ["1953-08", "1957-09", "1960-05", "1970-01", "1973-12", "1980-02", "1981-08", "1985-03", "1990-08", "1995-04"];
const ONSET_IDX = ONSETS.map((m) => calIndex(CAL, m));
const SPELL = 9;
/** SAHMREALTIME observation published but gap-filled (usable only once the next month is out). */
const FILLED_OBS = calIndex(CAL, "1988-03");

const USREC = new Array<number>(N).fill(0);
const PRE = new Array<number>(N).fill(0);
for (const o of ONSET_IDX) {
  for (let k = 0; k < SPELL; k++) if (o + k < N) USREC[o + k] = 1;
  for (let k = 1; k <= 12; k++) if (o - k >= 0) PRE[o - k] = 1;
}

function makeData() {
  const r = rng(99);
  const gs10: number[] = [];
  const tb3: number[] = [];
  const sahm: number[] = [];
  const cpi: number[] = [];
  let level = 100;
  for (let t = 0; t < N; t++) {
    const g = 6 + 0.5 * gauss(r);
    const spread = 1.5 - 2 * PRE[t] - USREC[t] + 0.8 * gauss(r);
    gs10.push(g);
    tb3.push(g - spread);
    sahm.push(Math.max(0, 0.1 + 0.4 * USREC[t] + 0.15 * PRE[t] + 0.15 * gauss(r)));
    level *= 1 + (0.3 + 0.2 * Math.sin((2 * Math.PI * t) / 97) + 0.05 * gauss(r)) / 100;
    cpi.push(level);
  }
  const z = {} as Record<CoordId, number[]>;
  const f = calIndex(CAL, FULL_FROM);
  COORD_IDS.forEach((c, j) => {
    const rr = rng(1000 + j);
    const v = new Array<number>(N).fill(NaN);
    let x = gauss(rr);
    for (let t = f; t < N; t++) {
      x = 0.9 * x + Math.sqrt(1 - 0.81) * gauss(rr);
      let y = x;
      if (c === "g_lvl" || c === "g_mom") y += -1.2 * PRE[t] - 1.5 * USREC[t];
      if (c === "i_mom") y = Math.cos((2 * Math.PI * t) / 97) + 0.5 * x;
      if (c === "i_lvl") y = Math.sin((2 * Math.PI * t) / 97) + 0.5 * x;
      v[t] = Math.max(-3, Math.min(3, y));
    }
    z[c] = v;
  });
  return { gs10, tb3, sahm, cpi, z };
}

const DATA = makeData();

function monthly(id: string, lag: number | null, values: number[], filled?: Uint8Array, start: Month = START): ResolvedSeries {
  return {
    id,
    kind: "monthly",
    lag,
    release: "none",
    vintage: "market",
    data: { start, values, filled: filled ?? new Uint8Array(values.length), last: values.length ? addMonths(start, values.length - 1) : null },
  };
}

/** Book, panel and weights for a run whose decision month is the last month of `cal` (a prefix of CAL). */
function fixture(cal: Calendar = CAL): { cal: Calendar; book: SeriesBook; panel: StatePanel; weights: AnalogWeights } {
  const n = cal.n;
  const sahmFilled = new Uint8Array(n - 1);
  if (FILLED_OBS < n - 1) sahmFilled[FILLED_OBS] = 1;
  const book: SeriesBook = {
    cal,
    D: cal.months[n - 1],
    latestDate: lastDay(cal.months[n - 1]),
    series: {
      USREC: monthly("USREC", null, USREC.slice(0, n)),
      GS10: monthly("GS10", 0, DATA.gs10.slice(0, n)),
      TB3MS: monthly("TB3MS", 0, DATA.tb3.slice(0, n)),
      SAHMREALTIME: monthly("SAHMREALTIME", 1, DATA.sahm.slice(0, n - 1), sahmFilled),
      CPILFENS: monthly("CPILFENS", 1, DATA.cpi.slice(0, n - 1)),
    },
  };
  const z = {} as Record<CoordId, Vec>;
  for (const c of COORD_IDS) z[c] = Float64Array.from(DATA.z[c].slice(0, n));
  const full = new Uint8Array(n);
  let firstFull = -1;
  for (let t = 0; t < n; t++)
    if (COORD_IDS.every((c) => Number.isFinite(z[c][t]))) {
      full[t] = 1;
      if (firstFull < 0) firstFull = t;
    }
  const members = Object.fromEntries(COORD_IDS.map((c) => [c, []])) as unknown as StatePanel["members"];
  const panel: StatePanel = { cal, vintage: "realtime", z, members, full, firstFull, pseudo: new Uint8Array(n), alt: {} };
  return { cal, book, panel, weights: buildAnalogWeights(panel) };
}

const FX = fixture();
const REC = prepareMacro("rec", FX.panel, FX.book, CAL);
const INF = prepareMacro("inf", FX.panel, FX.book, CAL);
const D = N - 1;

function sameBits(a: ArrayLike<number>, b: ArrayLike<number>, what: string): void {
  assert.equal(a.length, b.length, `${what}: length`);
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) assert.fail(`${what}: index ${i}: ${a[i]} vs ${b[i]}`);
}

// ---------------------------------------------------------------- outcomes and preparation

test("recession onsets and NBER spells (clipped at regimes.historyFrom, open at the end)", () => {
  assert.deepEqual(recessionOnsets(Float64Array.from([0, 0, 1, 1, 0, 1, NaN, 1, 0, 0, 1])), [2, 5, 10]);
  const hf = calIndex(CAL, CONFIG.regimes.historyFrom);
  const want = ONSET_IDX.filter((o) => o >= hf).map((o) => [CAL.months[o], CAL.months[o + SPELL - 1]]);
  assert.deepEqual(nberSpells(FX.book), want);
  const cal = makeCalendar("1963-01", "1965-12");
  const u = new Array<number>(cal.n).fill(0);
  for (const m of ["1963-11", "1963-12", "1964-01", "1964-02", "1964-03", "1965-11", "1965-12"]) u[calIndex(cal, m)] = 1;
  const book: SeriesBook = { cal, D: "1965-12", latestDate: "1965-12-31", series: { USREC: monthly("USREC", null, u, undefined, "1963-01") } };
  assert.deepEqual(nberSpells(book), [
    ["1964-01", "1964-03"],
    ["1965-11", "1965-12"],
  ]);
});

test("REC: outcome = onset in (i, i + 12], evaluated on expansion months, window and onsets per config", () => {
  const h = macroOutcome("rec").horizon;
  const { start, endLag } = CONFIG.macroOutcomes.window;
  assert.deepEqual(REC.window, [calIndex(CAL, start), N - 1 - endLag]);
  for (let i = 0; i < N; i++) {
    if (i + h >= N) assert.ok(Number.isNaN(REC.outcome[i]), CAL.months[i]);
    else assert.equal(REC.outcome[i], ONSET_IDX.some((o) => o > i && o <= i + h) ? 1 : 0, CAL.months[i]);
    assert.equal(REC.eligible[i], USREC[i] === 0 ? 1 : 0);
  }
  assert.deepEqual(
    REC.onsets.map((o) => CAL.months[o]),
    ["1980-02", "1981-08", "1985-03", "1990-08", "1995-04"],
  );
  assert.equal(REC.outcome[calIndex(CAL, "1979-02")], 1);
  assert.equal(REC.outcome[calIndex(CAL, "1979-01")], 0);
});

test("REC benchmark regressors are real-time: spread at obs t, Sahm at obs t − 1, a gap-filled month only once its neighbour is out", () => {
  assert.equal(REC.X.length, 3);
  assert.ok(REC.X[0].every((x) => x === 1));
  for (let t = 0; t < N; t++) {
    assert.equal(REC.X[1][t], DATA.gs10[t] - DATA.tb3[t]);
    if (t === 0) assert.ok(Number.isNaN(REC.X[2][t]));
    else if (t - 1 === FILLED_OBS) assert.ok(Number.isNaN(REC.X[2][t]), "filled month not usable before its neighbour");
    else assert.equal(REC.X[2][t], DATA.sahm[t - 1], CAL.months[t]);
  }
  // At D the Sahm reading for D − 1 is published (lag 1); a series ending earlier gives NaN (fail closed).
  assert.ok(Number.isFinite(REC.X[2][D]));
  const short = { ...FX.book, series: { ...FX.book.series, SAHMREALTIME: monthly("SAHMREALTIME", 1, DATA.sahm.slice(0, N - 2)) } };
  assert.ok(Number.isNaN(prepareMacro("rec", FX.panel, short, CAL).X[2][D]));
});

test("INF: core CPI y/y at obs i + 11 vs obs i − 1, read with what is published by D; every defined month eligible", () => {
  const yoy = (o: number): number => 100 * (DATA.cpi[o] / DATA.cpi[o - 12] - 1);
  let defined = 0;
  for (let i = 0; i < N; i++) {
    const ok = i - 1 - 12 >= 0 && i + 11 <= N - 2;
    if (!ok) {
      assert.ok(Number.isNaN(INF.outcome[i]), CAL.months[i]);
      assert.equal(INF.eligible[i], 0);
      continue;
    }
    defined++;
    assert.equal(INF.outcome[i], yoy(i + 11) > yoy(i - 1) ? 1 : 0, CAL.months[i]);
    assert.equal(INF.eligible[i], 1);
  }
  assert.ok(defined > 500);
  assert.deepEqual(INF.onsets, []);
  sameBits(INF.X[1], FX.panel.z.i_lvl, "i_lvl");
  sameBits(INF.X[2], FX.panel.z.i_mom, "i_mom");
});

test("mapMacro shifts the outcome block and the benchmark inputs together inside the window only, and reuses its target", () => {
  const [w0, w1] = REC.window;
  const L = w1 - w0 + 1;
  const ident = Int32Array.from({ length: L }, (_, k) => w0 + k);
  const same = mapMacro(REC, ident, w0);
  sameBits(same.outcome, REC.outcome, "identity O");
  assert.equal(runMacro(same, FX.weights).dBrier, runMacro(REC, FX.weights).dBrier);
  const rev = Int32Array.from({ length: L }, (_, k) => w1 - k);
  const m = mapMacro(REC, rev, w0, same);
  assert.equal(m, same, "writes into the given object");
  assert.equal(m.X[0], REC.X[0], "the constant column is shared");
  for (let t = 0; t < N; t++) {
    const s = t >= w0 && t <= w1 ? rev[t - w0] : t;
    assert.ok(Object.is(m.outcome[t], REC.outcome[s]));
    assert.equal(m.eligible[t], REC.eligible[s]);
    assert.ok(Object.is(m.X[1][t], REC.X[1][s]));
    assert.ok(Object.is(m.X[2][t], REC.X[2][s]));
  }
  assert.throws(() => mapMacro(REC, rev, w0, REC));
  const r = runMacro(m, FX.weights);
  assert.ok(Number.isFinite(r.dBrier) && r.n > 0);
});

// ---------------------------------------------------------------- analog probability and logits

test("P_analog = λ·weighted mean + (1 − λ)·base over eligible pool months (REC: expansion only), with leaveOut", () => {
  const lo = new Uint8Array(N);
  for (let i = calIndex(CAL, "1969-01"); i <= calIndex(CAL, "1969-12"); i++) lo[i] = 1;
  for (const [prep, opts] of [
    [REC, {}],
    [REC, { leaveOut: lo }],
    [INF, {}],
  ] as const) {
    const { p, base } = analogProbability(prep, FX.weights, opts);
    let checked = 0;
    for (let t = 0; t < N; t++) {
      const row = FX.weights.rows[t];
      if (!row) {
        assert.ok(Number.isNaN(p[t]));
        continue;
      }
      let sw = 0;
      let swo = 0;
      let so = 0;
      let c = 0;
      row.forEach((w, j) => {
        const i = FX.weights.p0 + j;
        if (!(w > 0) || !prep.eligible[i] || ("leaveOut" in opts && opts.leaveOut[i]) || Number.isNaN(prep.outcome[i])) return;
        sw += w;
        swo += w * prep.outcome[i];
        so += prep.outcome[i];
        c++;
      });
      const lam = FX.weights.lambda[t];
      const want = lam * (swo / sw) + (1 - lam) * (so / c);
      assert.ok(Math.abs(p[t] - want) < 1e-12, `${prep.id} ${CAL.months[t]}`);
      assert.ok(Math.abs(base[t] - so / c) < 1e-15);
      checked++;
    }
    assert.ok(checked > 250);
  }
});

test("irlsLogit equals linalg.logitFit (cold start), converges to it from a warm start, and fails like it on a singular design", () => {
  const r = rng(5);
  for (const k of [1, 2, 3]) {
    const m = 400;
    const cols = Array.from({ length: k }, () => new Float64Array(m));
    const y = new Float64Array(m);
    const rows: number[][] = [];
    for (let i = 0; i < m; i++) {
      const row = [1];
      for (let j = 1; j < k; j++) row.push(gauss(r));
      const eta = -0.4 + row.slice(1).reduce((s, x, j) => s + (j % 2 ? -0.7 : 0.9) * x, 0);
      y[i] = r() < 1 / (1 + Math.exp(-eta)) ? 1 : 0;
      row.forEach((x, j) => (cols[j][i] = x));
      rows.push(row);
    }
    const ref = logitFit(rows, Array.from(y));
    assert.ok(ref);
    const b = new Float64Array(k);
    assert.equal(irlsLogit(cols, y, m, b), "ok");
    assert.equal(ref.clamped, false);
    for (let j = 0; j < k; j++) assert.ok(Math.abs(b[j] - ref.coef[j]) < 1e-9, `k ${k} coef ${j}: ${b[j]} vs ${ref.coef[j]}`);
    const warm = Float64Array.from(ref.coef, (x) => x + 0.3);
    assert.equal(irlsLogit(cols, y, m, warm), "ok");
    for (let j = 0; j < k; j++) assert.ok(Math.abs(warm[j] - ref.coef[j]) < 1e-6);
    // Only the first m rows enter.
    const half = new Float64Array(k);
    irlsLogit(cols, y, 200, half);
    const refHalf = logitFit(rows.slice(0, 200), Array.from(y.subarray(0, 200)));
    for (let j = 0; j < k; j++) assert.ok(Math.abs(half[j] - (refHalf as { coef: number[] }).coef[j]) < 1e-9);
  }
  // Separated data: both stop at the clamp along the same path.
  const xs = Float64Array.from({ length: 60 }, (_, i) => (i - 29.5) / 10);
  const ys = Float64Array.from(xs, (x) => (x > 0 ? 1 : 0));
  const one = new Float64Array(60).fill(1);
  const sep = logitFit(
    Array.from(xs, (x) => [1, x]),
    Array.from(ys),
  );
  assert.ok(sep && sep.clamped);
  const bs = new Float64Array(2);
  assert.equal(irlsLogit([one, xs], ys, 60, bs), "clamped");
  for (let j = 0; j < 2; j++) assert.ok(Math.abs(bs[j] - sep.coef[j]) <= 1e-9 * Math.max(1, Math.abs(sep.coef[j])), `separated coef ${j}: ${bs[j]} vs ${sep.coef[j]}`);
  const ones = new Float64Array(50).fill(1);
  const yy = Float64Array.from({ length: 50 }, (_, i) => i % 2);
  const b = Float64Array.from([0.5, 0.5]);
  assert.equal(irlsLogit([ones, ones], yy, 50, b), "singular");
  assert.deepEqual(Array.from(b), [0.5, 0.5]);
  assert.equal(
    logitFit(
      Array.from({ length: 50 }, () => [1, 1]),
      Array.from(yy),
    ),
    null,
  );
});

// ---------------------------------------------------------------- the walk-forward evaluation

test("every walk-forward benchmark prediction equals a cold linalg.logitFit on its sample, also after an early separated stretch", () => {
  const r = rng(77);
  const outcome = new Float64Array(N).fill(NaN);
  const x1 = new Float64Array(N).fill(NaN);
  const x2 = new Float64Array(N).fill(NaN);
  const sepEnd = calIndex(CAL, "1972-01");
  for (let i = calIndex(CAL, "1964-01"); i < N - 12; i++) {
    x1[i] = gauss(r);
    x2[i] = gauss(r);
    outcome[i] = i < sepEnd ? (x1[i] > 0 ? 1 : 0) : r() < 1 / (1 + Math.exp(-(0.2 + 0.8 * x1[i] - 0.5 * x2[i]))) ? 1 : 0;
  }
  for (let i = N - 12; i < N; i++) {
    x1[i] = gauss(r);
    x2[i] = gauss(r);
  }
  const eligible = Uint8Array.from(outcome, (o) => (Number.isNaN(o) ? 0 : 1));
  const prep = { id: "inf" as const, window: INF.window, outcome, eligible, X: [new Float64Array(N).fill(1), x1, x2], onsets: [] };
  const run = runMacro(prep, FX.weights, { detail: true });
  const pB = run.pBench as Vec;
  const E = CONFIG.macroOutcomes.embargo;
  let fits = 0;
  let clampedFits = 0;
  for (let t = 0; t < N; t += 3) {
    const rows: number[][] = [];
    const ys: number[] = [];
    for (let i = 0; i <= t - E; i++) {
      if (!eligible[i]) continue;
      rows.push([1, x1[i], x2[i]]);
      ys.push(outcome[i]);
    }
    const ones = ys.reduce((a, b) => a + b, 0);
    if (!rows.length) {
      assert.ok(Number.isNaN(pB[t]), CAL.months[t]);
      continue;
    }
    if (ones === 0 || ones === rows.length) {
      assert.equal(pB[t], ones / rows.length, CAL.months[t]);
      continue;
    }
    const fit = logitFit(rows, ys);
    assert.ok(fit);
    fits++;
    if (fit.clamped) clampedFits++;
    const eta = Math.max(-30, Math.min(30, fit.coef[0] + fit.coef[1] * x1[t] + fit.coef[2] * x2[t]));
    const want = 1 / (1 + Math.exp(-eta));
    assert.ok(Math.abs(pB[t] - want) < 1e-7, `${CAL.months[t]}: walk-forward ${pB[t]} vs cold ${want} (clamped ${fit.clamped})`);
  }
  assert.ok(fits > 100 && clampedFits > 5, `fits ${fits}, clamped ${clampedFits}`);
});

test("ΔBrier is Brier(bench) − Brier(combo) over eligible window months; detail and draw runs agree", () => {
  for (const prep of [REC, INF]) {
    const run = runMacro(prep, FX.weights, { detail: true });
    const pB = run.pBench as Vec;
    const pC = run.pCombo as Vec;
    const [w0, w1] = prep.window;
    let sb = 0;
    let sc = 0;
    let c = 0;
    for (let t = w0; t <= w1; t++) {
      if (!prep.eligible[t] || Number.isNaN(prep.outcome[t]) || !Number.isFinite(pB[t])) continue;
      sb += (pB[t] - prep.outcome[t]) ** 2;
      sc += (pC[t] - prep.outcome[t]) ** 2;
      c++;
    }
    assert.equal(run.n, c);
    assert.ok(Math.abs(run.dBrier - (sb / c - sc / c)) < 1e-14, prep.id);
    assert.ok(Number.isFinite(run.dBrier) && c > 150);
    const draw = runMacro(prep, FX.weights);
    assert.equal(draw.dBrier, run.dBrier);
    assert.equal(draw.n, run.n);
    assert.equal(draw.pBench, null);
    // P(D) exists for both the analog and the benchmark at the decision month.
    assert.ok(Number.isFinite((run.pAnalog as Vec)[D]) && Number.isFinite(pB[D]) && Number.isFinite(pC[D]), prep.id);
  }
});

test("one-class and empty samples: the benchmark falls back to the sample base rate, NaN without a sample", () => {
  const run = runMacro(REC, FX.weights, { detail: true });
  const pB = run.pBench as Vec;
  // First fit row is 1950-02 (Sahm obs 1950-01); first O = 1 row is 1952-08 (12 months before the 1953-08 onset).
  assert.ok(Number.isNaN(pB[calIndex(CAL, "1953-01")]));
  assert.equal(pB[calIndex(CAL, "1953-02")], 0);
  assert.equal(pB[calIndex(CAL, "1955-07")], 0);
  assert.ok(pB[calIndex(CAL, "1955-08")] > 0);
});

test("without analog weights the combo falls back to the benchmark everywhere, so ΔBrier = 0 exactly", () => {
  const none: AnalogWeights = { ...FX.weights, rows: FX.weights.rows.map(() => null) };
  for (const prep of [REC, INF]) {
    const run = runMacro(prep, none, { detail: true });
    sameBits(run.pCombo as Vec, run.pBench as Vec, prep.id);
    assert.equal(run.dBrier, 0);
    assert.equal(run.brierBench, run.brierCombo);
  }
});

test("truncation: P_analog, P_bench and P_combo up to T are bit-identical when the run ends at T", () => {
  const T = calIndex(CAL, "1992-06");
  const fxT = fixture(makeCalendar(START, CAL.months[T]));
  for (const id of ["rec", "inf"] as const) {
    const full = runMacro(id === "rec" ? REC : INF, FX.weights, { detail: true });
    const cut = runMacro(prepareMacro(id, fxT.panel, fxT.book, fxT.cal), fxT.weights, { detail: true });
    sameBits((full.pAnalog as Vec).subarray(0, T + 1), cut.pAnalog as Vec, `${id} analog`);
    sameBits((full.pBench as Vec).subarray(0, T + 1), cut.pBench as Vec, `${id} bench`);
    sameBits((full.pCombo as Vec).subarray(0, T + 1), cut.pCombo as Vec, `${id} combo`);
  }
});

test("leave-one-recession-out drops the 12 months before each onset from fits, sums and scoring", () => {
  const h = macroOutcome("rec").horizon;
  const base = runMacro(REC, FX.weights, { detail: true });
  const { loro, ok } = leaveOneRecessionOut(REC, FX.weights, CAL);
  assert.deepEqual(
    loro.map((x) => x.left),
    REC.onsets.map((o) => CAL.months[o]),
  );
  assert.equal(ok, loro.every((x) => x.dBrier > 0));
  for (const o of REC.onsets) {
    const lo = loroLeaveOut(REC, o);
    const idx = [...lo.keys()].filter((i) => lo[i]);
    assert.deepEqual(idx, Array.from({ length: h }, (_, k) => o - h + k));
    const run = runMacro(REC, FX.weights, { leaveOut: lo, detail: true });
    const [w0, w1] = REC.window;
    const dropped = idx.filter((i) => i >= w0 && i <= w1 && REC.eligible[i] && !Number.isNaN(REC.outcome[i]) && Number.isFinite((base.pBench as Vec)[i])).length;
    assert.equal(run.n, base.n - dropped);
    assert.equal(loro.find((x) => x.left === CAL.months[o])?.dBrier, run.dBrier);
    if (CAL.months[o] === "1990-08") assert.equal(dropped, h, "an onset after a long expansion drops all 12 months");
  }
});

// ---------------------------------------------------------------- tables, sentences, the full run

test("reliability bins: lower edge inclusive, the last bin includes 1, empty bins omitted", () => {
  const p = Float64Array.from([0, 0.05, 0.1, 0.15, 0.95, 1, NaN, 0.5, 0.3]);
  const o = Float64Array.from([0, 0, 1, 0, 1, 1, 1, NaN, 1]);
  const el = Uint8Array.from([1, 1, 1, 1, 1, 1, 1, 1, 0]);
  const rows = reliabilityTable(p, o, el, [0, 8]);
  assert.deepEqual(rows, [
    { bin: "0.0\u20130.1", p: 0.025, freq: 0, n: 2 },
    { bin: "0.1\u20130.2", p: 0.125, freq: 0.5, n: 2 },
    { bin: "0.9\u20131.0", p: 0.975, freq: 1, n: 2 },
  ]);
  assert.deepEqual(reliabilityTable(p, o, el, [2, 3]).map((r) => r.n), [2]);
});

function fakeResult(p: number, b: number, base: number): MacroResult {
  const one = (x: number) => Float64Array.from([x]);
  const run = { dBrier: 0.002, brierBench: 0.1, brierCombo: 0.098, n: 1, pAnalog: one(p), pBench: one(b), pCombo: one(b), baseRate: one(base) };
  return { prepared: { rec: REC, inf: INF }, runs: { rec: run, inf: run }, loro: [], reliability: { rec: [], inf: [] }, nber: [] };
}

test("regime-now macro sentences and fields", () => {
  const res = fakeResult(0.08, 0.11, 0.15);
  const sup = macroOutcomeAt("rec", res, 0, { supported: true, pPen: 0.01, loroOk: true });
  assert.equal(sup.sentence, "Recession starting within 12 months: 8% (benchmark 11%, base rate 15%)");
  assert.deepEqual({ ...sup, sentence: "" }, { p: 0.08, benchmark: 0.11, baseRate: 0.15, supported: true, dBrier: 0.002, pPen: 0.01, loro: true, sentence: "" });
  assert.equal(macroOutcomeAt("rec", res, 0, { supported: false, pPen: 0.4, loroOk: false }).sentence, "Analog onset odds 8%; not shown as a takeaway: they do not beat the yield-curve + Sahm benchmark out of sample");
  const inf = macroOutcomeAt("inf", fakeResult(0.62, 0.5, 0.5), 0, { supported: false, pPen: 0.4, loroOk: true });
  assert.equal(inf.sentence, "Analog odds of higher core inflation 62%; not shown as a takeaway: they do not beat the inflation benchmark out of sample");
  assert.equal(inf.loro, null);
  assert.equal(macroOutcomeAt("inf", fakeResult(0.62, 0.5, 0.5), 0, { supported: true, pPen: 0.01, loroOk: null }).sentence, "Core inflation higher in 12 months: 62% (benchmark 50%, base rate 50%)");
});

test("runMacroAll: both outcomes, LORO for REC, reliability of P_analog over the window, NBER spells", () => {
  const t0 = performance.now();
  const res = runMacroAll(FX.panel, FX.book, FX.weights, CAL);
  const ms = performance.now() - t0;
  assert.ok(ms < 1500, `runMacroAll took ${ms} ms`);
  assert.deepEqual(
    res.loro.map((x) => x.left),
    ["1980-02", "1981-08", "1985-03", "1990-08", "1995-04"],
  );
  assert.deepEqual(res.reliability.rec, reliabilityTable(res.runs.rec.pAnalog as Vec, REC.outcome, REC.eligible, REC.window));
  const nRel = res.reliability.inf.reduce((s, r) => s + r.n, 0);
  let nWant = 0;
  const pA = res.runs.inf.pAnalog as Vec;
  for (let t = INF.window[0]; t <= INF.window[1]; t++) if (INF.eligible[t] && Number.isFinite(pA[t])) nWant++;
  assert.equal(nRel, nWant);
  assert.deepEqual(res.nber, nberSpells(FX.book));
  assert.equal(res.runs.rec.dBrier, runMacro(REC, FX.weights).dBrier);
});
