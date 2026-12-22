// Unit tests for lib/regime/regimes.ts (synthetic data only).
// Run: node --experimental-strip-types --test lib/regime/regimes.test.ts

import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG } from "./config.ts";
import { type Calendar, makeCalendar, type MeasurementModel, type Memberships, nanVec, type RegimeAxis, type StatePanel, type Vec } from "./engine-types.ts";
import { COORD_IDS, NAME_IDS, REGIME_AXES } from "./ids.ts";
import { cholesky, normCdf } from "./linalg.ts";
import { addMonths, monthDiff } from "./months.ts";
import {
  calibrate,
  cellProbabilities,
  directionWord,
  displayMode,
  flaggedMonths,
  flipScan,
  frameSensitivity,
  gapWord,
  haltonNormals,
  headline,
  measurementModel,
  memberships,
  namesFromCells,
  noveltyWord,
  panelAxes,
  pricedPathWord,
  probabilityWord,
  publishedNames,
  stressWord,
  whyChip,
  zThresholdWord,
} from "./regimes.ts";
import type { RegimeLog } from "./schema.ts";
import type { CoordId, NameId } from "./types.ts";

// ---------------------------------------------------------------- helpers

/** Deterministic PRNG (mulberry32) with a Box-Muller normal. */
function rng(seed: number) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => {
    const u = Math.max(uniform(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * uniform());
  };
  return { uniform, normal };
}

function synthPanel(cal: Calendar, axes: Partial<Record<CoordId, Vec>>, alt: Partial<Record<CoordId, Vec>> = {}): StatePanel {
  const z = {} as Record<CoordId, Vec>;
  for (const c of COORD_IDS) z[c] = axes[c] ?? nanVec(cal.n);
  return {
    cal,
    vintage: "realtime",
    z,
    members: {} as StatePanel["members"],
    full: new Uint8Array(cal.n),
    firstFull: -1,
    pseudo: new Uint8Array(cal.n),
    alt,
  };
}

/** A model with the same Σ in every month (for memberships / frame tests). */
function constantModel(n: number, S: number[][]): MeasurementModel {
  const L = cholesky(S);
  assert.ok(L);
  return { errors: REGIME_AXES.map(() => nanVec(n)), sigma: new Array(n).fill(S), chol: new Array(n).fill(L), firstEstimate: 0 };
}

const diag = (v: number[]): number[][] => v.map((x, i) => v.map((_, j) => (i === j ? x : 0)));
const NAME_INDEX = (id: NameId) => (NAME_IDS as readonly string[]).indexOf(id);
const AX = (a: RegimeAxis) => (REGIME_AXES as readonly string[]).indexOf(a);

// ---------------------------------------------------------------- Halton integration

test("haltonNormals: 4096 × 4 finite standard normals, computed once", () => {
  const z = haltonNormals();
  const P = CONFIG.regimes.measurement.halton.points;
  assert.equal(z.length, P * 4);
  assert.equal(haltonNormals(), z);
  for (let j = 0; j < 4; j++) {
    let m = 0;
    let v = 0;
    for (let p = 0; p < P; p++) m += z[p * 4 + j];
    m /= P;
    for (let p = 0; p < P; p++) v += (z[p * 4 + j] - m) ** 2;
    v /= P;
    assert.ok(Math.abs(m) < 0.01, `column ${j} mean ${m}`);
    assert.ok(Math.abs(v - 1) < 0.02, `column ${j} variance ${v}`);
  }
  assert.ok(z.every(Number.isFinite));
});

test("cellProbabilities sum to exactly 1 and match the product of Φ when Σ is diagonal (spec test)", () => {
  const normals = haltonNormals();
  const cases: { x: number[]; s: number[] }[] = [
    { x: [0, 0, 0, 0], s: [1, 1, 1, 1] },
    { x: [0.3, -0.2, 0.5, -0.4], s: [0.4, 0.5, 0.3, 0.6] },
    { x: [1.2, 0.1, -0.7, 0.05], s: [0.6, 0.3, 0.5, 0.2] },
    { x: [-0.15, 0.25, 0.1, -0.3], s: [0.2, 0.35, 0.15, 0.4] },
  ];
  let maxErr = 0;
  for (const { x, s } of cases) {
    const L = cholesky(diag(s.map((v) => v * v)));
    assert.ok(L);
    const cells = cellProbabilities(x, L, normals);
    let total = 0;
    for (let c = 0; c < 16; c++) total += cells[c];
    assert.equal(total, 1, "counts / points sum to exactly 1");
    for (let c = 0; c < 16; c++) {
      let want = 1;
      for (let j = 0; j < 4; j++) {
        const p = normCdf(x[j] / s[j]);
        want *= (c >> j) & 1 ? p : 1 - p;
      }
      maxErr = Math.max(maxErr, Math.abs(cells[c] - want));
    }
  }
  assert.ok(maxErr < 0.01, `max cell error ${maxErr}`);
});

test("cellProbabilities keep correlated errors: marginals are Φ(x/σ) and the joint is not the independence product", () => {
  const S = [
    [0.25, 0.2, 0, 0],
    [0.2, 0.25, 0, 0],
    [0, 0, 0.16, 0.08],
    [0, 0, 0.08, 0.16],
  ];
  const L = cholesky(S)!;
  const x = [0.1, -0.1, 0.2, 0];
  const cells = cellProbabilities(x, L, haltonNormals());
  const { axisP } = namesFromCells(cells);
  for (let j = 0; j < 4; j++) assert.ok(Math.abs(axisP[j] - normCdf(x[j] / Math.sqrt(S[j][j]))) < 0.006, `axis ${j}`);
  // P(g_lvl ≥ 0, g_mom ≥ 0) under ρ = 0.8 is well above the independence product.
  let both = 0;
  for (let c = 0; c < 16; c++) if (c & 1 && c & 2) both += cells[c];
  assert.ok(both > axisP[0] * axisP[1] + 0.1, `joint ${both} vs product ${axisP[0] * axisP[1]}`);
});

test("namesFromCells: names follow the phase table and the inflation level; i_mom never enters a name", () => {
  for (let c = 0; c < 16; c++) {
    const cells = new Float64Array(16);
    cells[c] = 1;
    const { names, axisP } = namesFromCells(cells);
    const k = names.indexOf(1);
    assert.ok(k >= 0);
    assert.equal(names.reduce((a, b) => a + b, 0), 1);
    const name = CONFIG.regimes.names[k];
    assert.equal(name.id, NAME_IDS[k]);
    const phase = CONFIG.regimes.phases.find((p) => p.id === name.phase)!;
    assert.equal((c >> AX("g_lvl")) & 1 ? 1 : -1, phase.level, `cell ${c} level`);
    assert.equal((c >> AX("g_mom")) & 1 ? 1 : -1, phase.momentum, `cell ${c} momentum`);
    assert.equal((c >> AX("i_lvl")) & 1 ? "hot" : "cool", name.inflation, `cell ${c} inflation`);
    for (let j = 0; j < 4; j++) assert.equal(axisP[j], (c >> j) & 1);
    // Flipping the i_mom bit leaves the name unchanged.
    const other = new Float64Array(16);
    other[c ^ (1 << AX("i_mom"))] = 1;
    assert.equal(namesFromCells(other).names.indexOf(1), k);
  }
  // Spec 3.2 table, spot checks.
  const named = (lvl: number, mom: number, hot: number) => {
    const cells = new Float64Array(16);
    cells[(lvl << AX("g_lvl")) | (mom << AX("g_mom")) | (hot << AX("i_lvl"))] = 1;
    return NAME_IDS[namesFromCells(cells).names.indexOf(1)];
  };
  assert.equal(named(1, 1, 1), "overheating");
  assert.equal(named(1, 1, 0), "goldilocks");
  assert.equal(named(1, 0, 1), "late_cycle");
  assert.equal(named(1, 0, 0), "disinflationary_slowdown");
  assert.equal(named(0, 0, 1), "stagflation");
  assert.equal(named(0, 0, 0), "downturn");
  assert.equal(named(0, 1, 1), "reflation");
  assert.equal(named(0, 1, 0), "early_recovery");
});

// ---------------------------------------------------------------- measurement model

/** A synthetic real-time panel (axes from 1964-01) and revised axes x_rev(s + 3) = x_rt(s) + e(s). */
function synthMeasurement(seed: number, end = "1995-12") {
  const cal = makeCalendar("1960-01", end);
  const n = cal.n;
  const r = rng(seed);
  const s0 = monthDiff(cal.start, "1964-01");
  const sd = [0.5, 0.4, 0.2, 0.3];
  const xrt = REGIME_AXES.map(() => nanVec(n));
  const xrev = REGIME_AXES.map(() => nanVec(n));
  for (let j = 0; j < 4; j++) {
    let v = 0;
    for (let t = s0; t < n; t++) {
      v = 0.95 * v + 0.3 * r.normal();
      xrt[j][t] = Math.max(-3, Math.min(3, v));
    }
  }
  for (let s = s0; s + 3 < n; s++) {
    const common = r.normal();
    for (let j = 0; j < 4; j++) xrev[j][s + 3] = xrt[j][s] + sd[j] * (0.6 * common + 0.8 * r.normal());
  }
  const D = n - 1;
  const settled = new Uint8Array(n);
  for (let u = 0; u < n; u++) settled[u] = u + CONFIG.regimes.measurement.revisionVintageLag <= D ? 1 : 0;
  const rec = (vs: Vec[]) => Object.fromEntries(REGIME_AXES.map((a, j) => [a, vs[j]])) as Record<RegimeAxis, Vec>;
  return { cal, panel: synthPanel(cal, rec(xrt)), revised: { x: rec(xrev), settled }, xrt, xrev };
}

/** Plain two-pass sample covariance of the error vectors of months s ≤ upTo with all four finite. */
function directCov(errors: readonly Vec[], upTo: number): { S: number[][]; n: number } {
  const rows: number[][] = [];
  for (let s = 0; s <= upTo; s++) {
    const e = errors.map((v) => v[s]);
    if (e.every(Number.isFinite)) rows.push(e);
  }
  const m = [0, 1, 2, 3].map((j) => rows.reduce((a, r) => a + r[j], 0) / rows.length);
  const S = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => rows.reduce((a, r) => a + (r[i] - m[i]) * (r[j] - m[j]), 0) / (rows.length - 1)));
  return { S, n: rows.length };
}

test("measurementModel: errors are x_rev(s + 3) − x_rt(s), only where settled", () => {
  const { cal, panel, revised, xrt, xrev } = synthMeasurement(1);
  const model = measurementModel(panel, revised);
  const D = cal.n - 1;
  for (let j = 0; j < 4; j++) {
    for (let s = 0; s < cal.n; s++) {
      const settled = s + 3 <= D && s + 27 <= D;
      const want = settled && Number.isFinite(xrev[j][s + 3]) && Number.isFinite(xrt[j][s]) ? xrev[j][s + 3] - xrt[j][s] : NaN;
      if (Number.isNaN(want)) assert.ok(Number.isNaN(model.errors[j][s]), `axis ${j} month ${s}`);
      else assert.equal(model.errors[j][s], want);
    }
  }
});

test("measurementModel: Σ_t uses only errors of months s with s + 27 ≤ t (spec test), first estimate 1977-01, stand-in before", () => {
  const { cal, panel, revised } = synthMeasurement(2);
  const model = measurementModel(panel, revised);
  const first = monthDiff(cal.start, CONFIG.regimes.measurement.firstEstimate);
  assert.equal(model.firstEstimate, first);
  // Σ_t equals the plain sample covariance of errors s ≤ t − 27.
  for (const t of [first, first + 7, first + 100, cal.n - 1]) {
    const { S, n } = directCov(model.errors, t - CONFIG.regimes.measurement.settledLag);
    assert.ok(n >= CONFIG.regimes.measurement.minMonths);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) assert.ok(Math.abs(model.sigma[t]![i][j] - S[i][j]) < 1e-12, `Σ[${i}][${j}] at ${cal.months[t]}`);
    assert.ok(model.chol[t]);
  }
  // Months before the first estimate use it (the same object).
  for (let t = 0; t < first; t++) assert.equal(model.sigma[t], model.sigma[first]);
  // One-sided: perturbing x_rev at months ≥ t − 27 + 3 + 1 (errors s > t − 27) leaves Σ_t unchanged; at s = t − 27 it changes it.
  const t = first + 50;
  const before = model.sigma[t]!.map((r) => r.slice());
  const pert = { x: { ...revised.x }, settled: revised.settled };
  for (const a of REGIME_AXES) {
    const v = Float64Array.from(revised.x[a]);
    for (let u = t - 27 + 3 + 1; u < v.length; u++) v[u] += 5;
    pert.x[a] = v;
  }
  const after = measurementModel(panel, pert);
  assert.deepEqual(after.sigma[t], before);
  const pert2 = { x: { ...revised.x }, settled: revised.settled };
  const v = Float64Array.from(revised.x.g_lvl);
  v[t - 27 + 3] += 5;
  pert2.x.g_lvl = v;
  assert.notDeepEqual(measurementModel(panel, pert2).sigma[t], before);
});

test("measurementModel: a calendar too short for 120 settled errors has no Σ; first estimate waits for minMonths when 1977-01 is too early", () => {
  const short = synthMeasurement(3, "1975-06");
  const m1 = measurementModel(short.panel, short.revised);
  assert.equal(m1.firstEstimate, -1);
  assert.ok(m1.sigma.every((s) => s === null));
  // Axes only from 1972-01: 120 errors need t ≥ 1972-01 + 27 + 119 months.
  const { cal, panel, revised } = synthMeasurement(4, "1999-12");
  const cut = monthDiff(cal.start, "1972-01");
  const z = { ...panel.z };
  for (const a of REGIME_AXES) {
    const v = Float64Array.from(z[a]);
    v.fill(NaN, 0, cut);
    z[a] = v;
  }
  const m2 = measurementModel({ ...panel, z }, revised);
  assert.equal(m2.firstEstimate, cut + 27 + 119);
});

test("memberships: sum to 1 where defined, NaN where an axis is missing, stand-in months flagged", () => {
  const { cal, panel, revised } = synthMeasurement(5);
  const model = measurementModel(panel, revised);
  const m = memberships(panelAxes(panel), model);
  const s0 = monthDiff(cal.start, "1964-01");
  for (let t = 0; t < cal.n; t++) {
    const ps = m.names.map((v) => v[t]);
    if (t < s0) {
      assert.ok(ps.every(Number.isNaN));
      assert.equal(m.flagged[t], 0);
      continue;
    }
    assert.ok(Math.abs(ps.reduce((a, b) => a + b, 0) - 1) < 1e-12, `sum at ${cal.months[t]}`);
    assert.equal(flaggedMonths(m)[t], t < model.firstEstimate ? 1 : 0);
    for (let j = 0; j < 4; j++) assert.ok(m.axisP[j][t] >= 0 && m.axisP[j][t] <= 1);
  }
});

// ---------------------------------------------------------------- calibration

test("calibrate: slope ≈ 1 on a synthetic well-calibrated case; an overconfident axis has a slope well below 1", () => {
  const cal = makeCalendar("1977-01", "2226-12");
  const n = cal.n;
  const r = rng(11);
  const axisP = REGIME_AXES.map(() => nanVec(n));
  const x = REGIME_AXES.map(() => nanVec(n));
  for (let t = 0; t < n; t++) {
    const lin = 1.5 * r.normal();
    const truth = normCdf(lin);
    for (let j = 0; j < 4; j++) {
      // Axes 0..2 report the true probability; axis 3 an overconfident one (logit about 3× too steep).
      axisP[j][t] = j === 3 ? normCdf(3 * lin) : truth;
      if (t + 3 < n) x[j][t + 3] = r.uniform() < truth ? 0.5 : -0.5;
    }
  }
  const realtime: Memberships = { names: [], axisP, flagged: new Uint8Array(n) };
  const revised = { x: Object.fromEntries(REGIME_AXES.map((a, j) => [a, x[j]])) as Record<RegimeAxis, Vec> };
  const rows = calibrate(realtime, revised, cal, n - 1);
  assert.equal(rows.length, 4);
  for (let j = 0; j < 3; j++) assert.ok(Math.abs(rows[j].slope - 1) < 0.15, `${rows[j].axis} slope ${rows[j].slope}`);
  assert.ok(rows[3].slope < 0.6, `overconfident slope ${rows[3].slope}`);
  // Reliability bins: counts add up to the sample, each bin's mean forecast lies in it, frequencies track forecasts.
  const nUsed = n - 3;
  for (const row of rows) assert.equal(row.bins.reduce((a, b) => a + b.n, 0), nUsed);
  for (const b of rows[0].bins) if (b.n > 200) assert.ok(Math.abs(b.freq - b.p) < 0.08, `bin p ${b.p} freq ${b.freq}`);
  assert.equal(displayMode(rows), "numeric", "i_mom is not used by the names");
});

test("calibrate end to end: memberships from the measurement model are calibrated against the revised sign (slope ≈ 1)", () => {
  const { cal, panel, revised } = synthMeasurement(21, "2214-12");
  const model = measurementModel(panel, revised);
  const m = memberships(panelAxes(panel), model);
  const rows = calibrate(m, revised, cal, cal.n - 1);
  assert.equal(rows.length, 4);
  for (const row of rows) assert.ok(Math.abs(row.slope - 1) < 0.25, `${row.axis} slope ${row.slope}`);
});

test("calibrate: window from calibration.start to D − endLag; a one-class axis is omitted", () => {
  const cal = makeCalendar("1970-01", "1990-12");
  const n = cal.n;
  const r = rng(3);
  const axisP = REGIME_AXES.map(() => nanVec(n));
  const x = REGIME_AXES.map((_, j) => new Float64Array(n).fill(j === 0 ? 1 : NaN));
  for (let t = 0; t < n; t++) {
    for (let j = 0; j < 4; j++) axisP[j][t] = 0.2 + 0.6 * r.uniform();
    for (let j = 1; j < 4; j++) if (t >= 3) x[j][t] = r.uniform() < axisP[j][t - 3] ? 1 : -1;
  }
  const rows = calibrate({ names: [], axisP, flagged: new Uint8Array(n) }, { x: Object.fromEntries(REGIME_AXES.map((a, j) => [a, x[j]])) as Record<RegimeAxis, Vec> }, cal, n - 1);
  assert.deepEqual(
    rows.map((r) => r.axis),
    ["g_mom", "i_lvl", "i_mom"],
  );
  const start = monthDiff(cal.start, CONFIG.regimes.measurement.calibration.start);
  const want = n - 1 - CONFIG.regimes.measurement.calibration.endLag - start + 1;
  for (const row of rows) assert.equal(row.bins.reduce((a, b) => a + b.n, 0), want);
  assert.equal(displayMode(rows), "words", "g_lvl has no calibration");
});

test("displayMode: numeric only when g_lvl, g_mom and i_lvl slopes lie inside the band (inclusive)", () => {
  const [lo, hi] = CONFIG.regimes.measurement.calibration.slopeBand;
  const rows = (s: number[]) => REGIME_AXES.map((axis, j) => ({ axis, slope: s[j], bins: [] }));
  assert.equal(displayMode(rows([lo, hi, 1, 5])), "numeric");
  assert.equal(displayMode(rows([lo - 0.01, 1, 1, 1])), "words");
  assert.equal(displayMode(rows([1, hi + 0.01, 1, 1])), "words");
  assert.equal(displayMode(rows([1, 1, 0.2, 1])), "words");
  assert.equal(displayMode([]), "words");
});

test("probabilityWord: config word bins, lo inclusive, the last bin includes 1", () => {
  assert.equal(probabilityWord(0), "unlikely");
  assert.equal(probabilityWord(0.19), "unlikely");
  assert.equal(probabilityWord(0.2), "less likely");
  assert.equal(probabilityWord(0.5), "toss-up");
  assert.equal(probabilityWord(0.6), "likely");
  assert.equal(probabilityWord(0.8), "very likely");
  assert.equal(probabilityWord(1), "very likely");
});

// ---------------------------------------------------------------- headline

/** A ribbon from per-month (modal name, its p) pairs; the rest spread evenly. */
function ribbon(spec: ([NameId, number] | null)[]): { names: Vec[]; cal: Calendar } {
  const cal = makeCalendar(CONFIG.regimes.historyFrom, addMonths(CONFIG.regimes.historyFrom, spec.length - 1));
  const names = NAME_IDS.map(() => nanVec(cal.n));
  spec.forEach((s, t) => {
    if (!s) return;
    const [id, p] = s;
    for (let k = 0; k < 8; k++) names[k][t] = k === NAME_INDEX(id) ? p : (1 - p) / 7;
  });
  return { names, cal };
}
const flatAxisP = (n: number, p: number) => REGIME_AXES.map(() => new Float64Array(n).fill(p));

test("headline: modal, mixed, since = last upward crossing of 0.5 inside the current modal run", () => {
  const { names, cal } = ribbon([
    ["goldilocks", 0.6],
    ["goldilocks", 0.4],
    ["overheating", 0.3],
    ["overheating", 0.55],
    ["overheating", 0.45],
    ["overheating", 0.52],
    ["overheating", 0.7],
  ]);
  const t = cal.n - 1;
  const h = headline(names, flatAxisP(cal.n, 0.65), cal, t);
  assert.equal(h.modal, "overheating");
  assert.equal(h.mixed, false);
  assert.equal(h.since, cal.months[5]);
  assert.deepEqual(h.inflationDir, { p: 0.65, word: "rising" });
  // Below 0.5 now, crossing inside the run → that crossing; mixed.
  const h4 = headline(names, flatAxisP(cal.n, 0.5), cal, 4);
  assert.equal(h4.modal, "overheating");
  assert.equal(h4.mixed, true);
  assert.equal(h4.since, cal.months[3]);
  assert.equal(h4.inflationDir.word, "flat");
  // Never at 0.5 in the current run → the first month of the run.
  const h2 = headline(names, flatAxisP(cal.n, 0.3), cal, 2);
  assert.equal(h2.since, cal.months[2]);
  assert.equal(h2.inflationDir.word, "falling");
  // The first ribbon month counts as a crossing.
  const h0 = headline(names, flatAxisP(cal.n, 0.5), cal, 0);
  assert.equal(h0.since, cal.months[0]);
});

test("headline: an old stint above 0.5 does not set since for a mixed modal name", () => {
  const { names, cal } = ribbon([
    ["late_cycle", 0.7],
    ["late_cycle", 0.6],
    ["goldilocks", 0.4],
    ["goldilocks", 0.45],
    ["late_cycle", 0.35],
    ["late_cycle", 0.4],
  ]);
  const h = headline(names, flatAxisP(cal.n, 0.5), cal, cal.n - 1);
  assert.equal(h.modal, "late_cycle");
  assert.equal(h.since, cal.months[4]);
});

test("headline: regime-change alert after exactly 2 months at or above 0.5, with the previous name", () => {
  const { names, cal } = ribbon([
    ["goldilocks", 0.6],
    ["goldilocks", 0.55],
    ["overheating", 0.5],
    ["overheating", 0.62],
    ["overheating", 0.66],
  ]);
  assert.equal(headline(names, flatAxisP(cal.n, 0.5), cal, 2).alert, null, "one month is not enough");
  assert.equal(headline(names, flatAxisP(cal.n, 0.5), cal, 3).alert, "Regime change: Overheating has led above 50% for 2 months (was Goldilocks)");
  assert.equal(headline(names, flatAxisP(cal.n, 0.5), cal, 4).alert, null, "only on the second month");
  // No alert when the name before the run was the same.
  const same = ribbon([
    ["goldilocks", 0.45],
    ["goldilocks", 0.6],
    ["goldilocks", 0.6],
  ]);
  assert.equal(headline(same.names, flatAxisP(same.cal.n, 0.5), same.cal, 2).alert, null);
});

test("headline: undefined months are skipped (a shutdown month does not break a run or fake a crossing)", () => {
  const { names, cal } = ribbon([["goldilocks", 0.4], ["overheating", 0.6], null, ["overheating", 0.6], ["overheating", 0.7]]);
  const h = headline(names, flatAxisP(cal.n, 0.5), cal, cal.n - 1);
  assert.equal(h.since, cal.months[1]);
  assert.equal(h.alert, null, "three defined months at ≥ 0.5");
  const h3 = headline(names, flatAxisP(cal.n, 0.5), cal, 3);
  assert.equal(h3.alert, "Regime change: Overheating has led above 50% for 2 months (was Goldilocks)");
  assert.throws(() => headline(names, flatAxisP(cal.n, 0.5), cal, 2), /undefined/);
});

test("directionWord thresholds", () => {
  const d = CONFIG.regimes.direction;
  assert.equal(directionWord(d.risingAt), "rising");
  assert.equal(directionWord(d.fallingAt), "falling");
  assert.equal(directionWord((d.risingAt + d.fallingAt) / 2), "flat");
});

test("publishedNames: logged months replace the recomputed memberships, others are copied", () => {
  const { names, cal } = ribbon([
    ["goldilocks", 0.6],
    ["goldilocks", 0.6],
    ["goldilocks", 0.6],
  ]);
  const logged = Object.fromEntries(NAME_IDS.map((id) => [id, id === "reflation" ? 0.65 : 0.05])) as Record<NameId, number>;
  const log: RegimeLog = {
    about: "test",
    entries: [
      {
        decisionMonth: cal.months[1],
        loggedAt: "2027-01-02T00:00:00.000Z",
        configSha256: "0".repeat(64),
        operativeRungs: [],
        names: logged,
        calls: [],
        watch: [],
        s: {} as RegimeLog["entries"][number]["s"],
        rec: 0.1,
        inf: 0.5,
      },
    ],
  };
  const m: Memberships = { names, axisP: [], flagged: new Uint8Array(cal.n) };
  const pub = publishedNames(m, log, cal);
  assert.equal(pub[NAME_INDEX("reflation")][1], 0.65);
  assert.equal(pub[NAME_INDEX("goldilocks")][1], 0.05);
  assert.equal(pub[NAME_INDEX("goldilocks")][0], 0.6);
  assert.equal(names[NAME_INDEX("goldilocks")][1], 0.6, "input untouched");
  assert.deepEqual(publishedNames(m, null, cal), names);
});

// ---------------------------------------------------------------- frame sensitivity and flips

test("frameSensitivity: g_lvl and i_lvl come from panel.alt, the momentum axes from panel.z", () => {
  const cal = makeCalendar("2026-01", "2026-03");
  const v = (x: number) => new Float64Array(cal.n).fill(x);
  const panel = synthPanel(cal, { g_lvl: v(1.5), g_mom: v(1.5), i_lvl: v(1.5), i_mom: v(0) }, { g_lvl: v(-1.5), i_lvl: v(-1.5) });
  const model = constantModel(cal.n, diag([0.1, 0.1, 0.1, 0.1]));
  const main = memberships(panelAxes(panel), model);
  assert.equal(NAME_IDS[main.names.findIndex((x) => x[2] > 0.9)], "overheating");
  const alt = frameSensitivity(panel, model, 2);
  assert.equal(alt.modal, "early_recovery");
  assert.ok(alt.p > 0.9);
  assert.throws(() => frameSensitivity(synthPanel(cal, panel.z), model, 2), /panel.alt/);
});

test("flipScan: the reported move is the smallest grid move that changes the modal name; i_mom never flips a name", () => {
  const normals = haltonNormals();
  const L = cholesky(diag([0.04, 0.04, 0.04, 0.04]))!;
  const x = [0.33, 1.2, 0.71, 0.1];
  const moves = flipScan(x, L, normals);
  const modal = (y: number[]) => {
    const { names } = namesFromCells(cellProbabilities(y, L, normals));
    return names.indexOf(Math.max(...names));
  };
  const base = modal(x);
  assert.equal(NAME_IDS[base], "overheating");
  assert.ok(moves.length >= 2);
  assert.ok(!moves.some((m) => m.axis === "i_mom"));
  const { step, range } = CONFIG.regimes.flips;
  for (const m of moves) {
    const j = AX(m.axis);
    // Brute force: no smaller grid move (either sign) flips it; this one does, to the reported name.
    for (let k = 1; k * step < Math.abs(m.dz) - 1e-9; k++) {
      for (const sgn of [-1, 1]) {
        const y = x.slice();
        y[j] += sgn * k * step;
        assert.equal(modal(y), base, `${m.axis} ${sgn * k * step}`);
      }
    }
    const y = x.slice();
    y[j] += m.dz;
    assert.equal(NAME_IDS[modal(y)], m.to);
    assert.ok(Math.abs(m.dz) <= Math.max(-range[0], range[1]) + 1e-9);
  }
  // Closest first; g_lvl (0.33 from zero) before i_lvl (0.71).
  assert.deepEqual(
    moves.map((m) => m.axis),
    ["g_lvl", "i_lvl", "g_mom"],
  );
  assert.ok(moves[0].dz < 0 && moves[0].to === "reflation");
});

test("flipScan: nothing within ±2 gives no moves ('not close'); a negative axis flips upwards", () => {
  const L = cholesky(diag([0.01, 0.01, 0.01, 0.01]))!;
  assert.deepEqual(flipScan([2.5, 2.4, 2.3, -2], L), []);
  assert.deepEqual(flipScan([-2.5, -2.4, -2.3, 2], L), []);
  const moves = flipScan([-0.2, 2.5, 2.5, 0], L);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].axis, "g_lvl");
  assert.ok(moves[0].dz > 0.2 - 1e-9 && moves[0].dz <= 0.25 + 1e-9);
  assert.equal(moves[0].to, "overheating");
});

// ---------------------------------------------------------------- chips and why lines

test("chip words at their thresholds", () => {
  const policy = CONFIG.chips.list.find((c) => c.id === "policy")!;
  assert.ok(policy.kind === "zThreshold");
  assert.equal(zThresholdWord(policy, 0.5), "restrictive");
  assert.equal(zThresholdWord(policy, 0.49), "neutral");
  assert.equal(zThresholdWord(policy, -0.5), "easy");
  const val = CONFIG.chips.list.find((c) => c.id === "valuationCredit")!;
  assert.ok(val.kind === "zThreshold");
  assert.equal(zThresholdWord(val, 0.5), "cheap");
  assert.equal(zThresholdWord(val, 0), "fair");
  assert.equal(zThresholdWord(val, -0.51), "rich");
  assert.equal(stressWord(0.49), "calm");
  assert.equal(stressWord(0.5), "elevated");
  assert.equal(stressWord(1.49), "elevated");
  assert.equal(stressWord(1.5), "stressed");
  assert.equal(stressWord(-2), "calm");
  assert.equal(pricedPathWord(25), "pricing hikes");
  assert.equal(pricedPathWord(24.9), "on hold");
  assert.equal(pricedPathWord(-25), "pricing cuts");
  assert.equal(gapWord(true, -0.3), "markets price weaker");
  assert.equal(gapWord(true, 0.3), "markets price stronger");
  assert.equal(gapWord(false, 0.3), "in line");
  assert.equal(noveltyWord(99), "unusual");
  assert.equal(noveltyWord(98.9), "typical");
});

test("whyChip: block label and word by z (±0.5), valuation and stress reuse their chip words", () => {
  assert.equal(whyChip("growth", 0.5), "Growth · improving");
  assert.equal(whyChip("growth", 0.2), "Growth · flat");
  assert.equal(whyChip("inflation", -0.5), "Inflation · cooling");
  assert.equal(whyChip("inflation", 1.1), "Inflation · heating");
  assert.equal(whyChip("policy", -0.7), "Policy · easing");
  assert.equal(whyChip("policy", 0.7), "Policy · tightening");
  assert.equal(whyChip("pricing", 0.6), "Market pricing · firming");
  assert.equal(whyChip("pricing", -0.6), "Market pricing · softening");
  assert.equal(whyChip("valuation", 0.8), "Valuation · cheap");
  assert.equal(whyChip("valuation", -0.8), "Valuation · rich");
  assert.equal(whyChip("valuation", -0.8, "equities rich"), "Valuation · equities rich");
  assert.equal(whyChip("stress", 1.6), "Stress · stressed");
  assert.equal(whyChip("stress", 0.1), "Stress · calm");
});
