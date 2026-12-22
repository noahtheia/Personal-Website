// Unit tests for lib/regime/analog.ts on synthetic states only (no cache, no
// returns of any real asset).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analogRowAt,
  buildAnalogWeights,
  contextTilts,
  distance2,
  distanceWeights,
  forwardMix,
  nearestSpells,
  novelty,
  piDecomposition,
  runAnalog,
  shapleyBlocks,
  solveBandwidth,
  stateMatrix,
  stateVectorAt,
} from "./analog.ts";
import { CONFIG } from "./config.ts";
import { type Calendar, type Memberships, type ReturnsBook, type StatePanel, type Vec, calIndex, makeCalendar, nanVec, N_TARGETS, TARGET_INDEX } from "./engine-types.ts";
import { BLOCK_IDS, COORD_IDS, NAME_IDS, PRIMITIVE_TARGET_IDS } from "./ids.ts";
import { addMonths } from "./months.ts";
import type { CoordId } from "./types.ts";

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

const START = "1926-01";
const FULL_FROM = "1964-01";
const LONG_END = "2003-12";

/** AR(1) z paths (φ 0.95, clipped ±3) for every coordinate over [START, LONG_END], NaN before FULL_FROM. Deterministic. */
function zPaths(seed = 7): Record<CoordId, number[]> {
  const cal = makeCalendar(START, LONG_END);
  const f = calIndex(cal, FULL_FROM);
  const out = {} as Record<CoordId, number[]>;
  COORD_IDS.forEach((c, j) => {
    const r = rng(seed * 100 + j);
    const v = new Array<number>(cal.n).fill(NaN);
    let x = gauss(r);
    for (let t = f; t < cal.n; t++) {
      x = 0.95 * x + Math.sqrt(1 - 0.95 * 0.95) * gauss(r);
      v[t] = Math.max(-3, Math.min(3, x));
    }
    out[c] = v;
  });
  return out;
}

const PATHS = zPaths();

function panelFrom(cal: Calendar, paths: Record<CoordId, number[]> = PATHS): StatePanel {
  const z = {} as Record<CoordId, Vec>;
  for (const c of COORD_IDS) z[c] = Float64Array.from(paths[c].slice(0, cal.n));
  const full = new Uint8Array(cal.n);
  let firstFull = -1;
  for (let t = 0; t < cal.n; t++) {
    if (COORD_IDS.every((c) => Number.isFinite(z[c][t]))) {
      full[t] = 1;
      if (firstFull < 0) firstFull = t;
    }
  }
  const members = Object.fromEntries(COORD_IDS.map((c) => [c, []])) as unknown as StatePanel["members"];
  return { cal, vintage: "realtime", z, members, full, firstFull, pseudo: new Uint8Array(cal.n), alt: {} };
}

function copyPaths(): Record<CoordId, number[]> {
  return Object.fromEntries(COORD_IDS.map((c) => [c, PATHS[c].slice()])) as Record<CoordId, number[]>;
}

const CAL = makeCalendar(START, "2000-12");
const PANEL = panelFrom(CAL);
const MATRIX = stateMatrix(PANEL);
const WEIGHTS = buildAnalogWeights(PANEL, { matrix: MATRIX });
const D = CAL.n - 1;

function randomVec(n: number, seed: number, nanEvery = 0): Vec {
  const r = rng(seed);
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) v[i] = nanEvery && i % nanEvery === 0 ? NaN : gauss(r);
  return v;
}

function memberships(n: number, seed: number): Memberships {
  const r = rng(seed);
  const names = NAME_IDS.map(() => new Float64Array(n));
  for (let t = 0; t < n; t++) {
    let s = 0;
    const raw = NAME_IDS.map(() => r() ** 3);
    for (const x of raw) s += x;
    raw.forEach((x, q) => (names[q][t] = x / s));
  }
  return { names, axisP: [0, 1, 2, 3].map(() => new Float64Array(n).fill(0.5)), flagged: new Uint8Array(n) };
}

function sameBits(a: ArrayLike<number>, b: ArrayLike<number>, what: string): void {
  assert.equal(a.length, b.length, `${what}: length`);
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) assert.fail(`${what}: index ${i}: ${a[i]} vs ${b[i]}`);
}

/** Reference tilt by the formula of spec 4.4, written independently of the module. */
function naiveTilt(row: Float64Array, p0: number, lam: number, e: Vec): number {
  const pool: { w: number; e: number }[] = [];
  row.forEach((w, j) => {
    if (w > 0 && Number.isFinite(e[p0 + j])) pool.push({ w, e: e[p0 + j] });
  });
  if (!pool.length) return NaN;
  const sw = pool.reduce((s, x) => s + x.w, 0);
  const wm = pool.reduce((s, x) => s + x.w * x.e, 0) / sw;
  const m = pool.reduce((s, x) => s + x.e, 0) / pool.length;
  return lam * (wm - m);
}

// ---------------------------------------------------------------- distance and bandwidth

test("distance weights are (1/6)(1/|B|) per coordinate, match the config, and restrict to blocks", () => {
  const w = distanceWeights();
  let s = 0;
  for (const x of w) s += x;
  assert.ok(Math.abs(s - 1) < 1e-15);
  for (const c of CONFIG.coordinates.list) assert.ok(Math.abs(w[COORD_IDS.indexOf(c.id)] - c.analogWeight) < 1e-15, c.id);
  const g = distanceWeights(["growth"]);
  assert.deepEqual(
    COORD_IDS.filter((_, j) => g[j] > 0),
    ["g_lvl", "g_mom"],
  );
  assert.equal(g[0], 1 / 12);
  assert.throws(() => distanceWeights(["nope" as never]));
  const x = stateVectorAt(MATRIX, D);
  assert.equal(distance2(x, MATRIX, D, w), 0);
});

test("Kish bisection lands within 0.5% of 20% of the pool on every row (spec)", () => {
  const { fraction, tolerance } = CONFIG.analog.kish;
  let rows = 0;
  for (let t = 0; t < CAL.n; t++) {
    const row = WEIGHTS.rows[t];
    if (!row) continue;
    rows++;
    const target = fraction * WEIGHTS.poolSize[t];
    assert.ok(Math.abs(WEIGHTS.kish[t] - target) <= tolerance * target, `row ${CAL.months[t]}: kish ${WEIGHTS.kish[t]} target ${target}`);
    let s = 0;
    let s2 = 0;
    let max = 0;
    let pos = 0;
    for (const w of row) {
      s += w;
      s2 += w * w;
      if (w > max) max = w;
      if (w > 0) pos++;
    }
    assert.ok(Math.abs((s * s) / s2 - WEIGHTS.kish[t]) < 1e-9 * WEIGHTS.kish[t]);
    assert.ok(Math.abs(s - WEIGHTS.sumW[t]) < 1e-9 * s);
    assert.equal(max, 1);
    assert.equal(pos, WEIGHTS.poolSize[t], "w > 0 exactly on full-state pool months");
    assert.ok(Math.abs(WEIGHTS.lambda[t] - WEIGHTS.kish[t] / (WEIGHTS.kish[t] + CONFIG.forecast.regimeContext.kappa)) < 1e-15);
  }
  assert.ok(rows > 250);
});

test("solveBandwidth: direct call within tolerance; an all-equal pool keeps every weight at 1", () => {
  const n = 500;
  const r = rng(3);
  const d2 = new Float64Array(n);
  for (let j = 0; j < n; j++) d2[j] = j % 50 === 0 ? NaN : 2 * r() ** 2;
  const w = new Float64Array(n);
  const res = solveBandwidth(d2, 490, w);
  assert.ok(Math.abs(res.kish - 98) <= 0.005 * 98);
  assert.equal(w[0], 0);
  const flat = new Float64Array(200).fill(0.7);
  const w2 = new Float64Array(200);
  const res2 = solveBandwidth(flat, 200, w2);
  assert.equal(res2.kish, 200);
  assert.ok(w2.every((x) => x === 1));
  const none = solveBandwidth(new Float64Array(3).fill(NaN), 0, new Float64Array(3));
  assert.ok(Number.isNaN(none.beta));
});

test("embargo: no pool month after t − 36, and states inside the embargo never move a row (spec)", () => {
  const E = CONFIG.analog.embargo;
  for (let t = 0; t < CAL.n; t++) {
    const row = WEIGHTS.rows[t];
    if (row) assert.equal(WEIGHTS.p0 + row.length - 1, t - E, CAL.months[t]);
  }
  const t = calIndex(CAL, "1990-06");
  const paths = copyPaths();
  for (let u = t - E + 1; u < t; u++) for (const c of COORD_IDS) paths[c][u] = -paths[c][u] + 0.5;
  const moved = buildAnalogWeights(panelFrom(CAL, paths));
  sameBits(moved.rows[t] as Float64Array, WEIGHTS.rows[t] as Float64Array, "row with the embargo months changed");
});

test("the first weight row is at analog.firstPoolMonth (1976-12, pool 120) for a panel full from 1964-01; windows start the month after", () => {
  const { firstPoolMonth, firstWindowMonth, poolMin } = CONFIG.analog;
  const i = calIndex(CAL, firstPoolMonth);
  assert.equal(WEIGHTS.rows.findIndex((r) => r !== null), i);
  assert.equal(WEIGHTS.poolSize[i], poolMin);
  assert.equal(WEIGHTS.rows[i - 1], null);
  assert.equal(addMonths(firstPoolMonth, 1), firstWindowMonth);
  assert.equal(WEIGHTS.p0, calIndex(CAL, FULL_FROM));
});

test("analogRowAt with the month's own state reproduces the weight row bit for bit", () => {
  for (const m of ["1976-12", "1985-03", "2000-12"]) {
    const t = calIndex(CAL, m);
    const r = analogRowAt(stateVectorAt(MATRIX, t), MATRIX, t);
    assert.ok(r);
    sameBits(r.w, WEIGHTS.rows[t] as Float64Array, m);
    assert.equal(r.p0, WEIGHTS.p0);
    assert.equal(r.kish, WEIGHTS.kish[t]);
    assert.equal(r.lambda, WEIGHTS.lambda[t]);
    const all = analogRowAt(stateVectorAt(MATRIX, t), MATRIX, t, [...BLOCK_IDS]);
    sameBits((all as { w: Float64Array }).w, r.w, `${m} explicit blocks`);
  }
  assert.equal(analogRowAt(stateVectorAt(MATRIX, D), MATRIX, calIndex(CAL, "1976-11")), null);
  const x = stateVectorAt(MATRIX, D);
  x[0] = NaN;
  assert.equal(analogRowAt(x, MATRIX, D), null);
  assert.ok(analogRowAt(x, MATRIX, D, ["stress"]));
});

// ---------------------------------------------------------------- tilts

test("contextTilts equals the spec 4.4 formula, restricts the pool to finite e, and writes only its range", () => {
  const e = [randomVec(CAL.n, 11), randomVec(CAL.n, 12, 7)];
  const out = [nanVec(CAL.n).fill(99), nanVec(CAL.n).fill(99)];
  const from = calIndex(CAL, "1976-06");
  const to = calIndex(CAL, "1999-12");
  contextTilts(WEIGHTS, e, out, [from, to]);
  for (let t = 0; t < CAL.n; t++) {
    for (let k = 0; k < 2; k++) {
      if (t < from || t > to) assert.equal(out[k][t], 99);
      else if (!WEIGHTS.rows[t]) assert.ok(Number.isNaN(out[k][t]));
      else assert.ok(Math.abs(out[k][t] - naiveTilt(WEIGHTS.rows[t] as Float64Array, WEIGHTS.p0, WEIGHTS.lambda[t], e[k])) < 1e-12);
    }
  }
  const allNan = [nanVec(CAL.n)];
  const o2 = [nanVec(CAL.n)];
  contextTilts(WEIGHTS, allNan, o2, [D, D]);
  assert.ok(Number.isNaN(o2[0][D]));
});

test("spread equals its legs: one weight vector, so A(EQ) − A(DUR) = A(e_EQ − e_DUR) (spec)", () => {
  const eq = randomVec(CAL.n, 21, 9);
  const dur = randomVec(CAL.n, 22, 9);
  const spread = new Float64Array(CAL.n);
  for (let i = 0; i < CAL.n; i++) spread[i] = eq[i] - dur[i];
  const out = [nanVec(CAL.n), nanVec(CAL.n), nanVec(CAL.n)];
  contextTilts(WEIGHTS, [eq, dur, spread], out, [0, D]);
  let checked = 0;
  for (let t = 0; t < CAL.n; t++) {
    if (!WEIGHTS.rows[t]) continue;
    assert.ok(Math.abs(out[0][t] - out[1][t] - out[2][t]) < 1e-12, CAL.months[t]);
    checked++;
  }
  assert.ok(checked > 250);
});

test("π decomposition: Σ π = 1 and Σ π·A_name = A exactly (spec 3.7)", () => {
  const mem = memberships(CAL.n, 5);
  const e = randomVec(CAL.n, 31, 13);
  const out = [nanVec(CAL.n)];
  contextTilts(WEIGHTS, [e], out, [0, D]);
  for (const m of ["1977-01", "1988-08", "2000-12"]) {
    const t = calIndex(CAL, m);
    const parts = piDecomposition(WEIGHTS, mem, e, t);
    assert.deepEqual(
      parts.map((p) => p.name),
      [...NAME_IDS],
    );
    let sp = 0;
    let sa = 0;
    for (const p of parts) {
      sp += p.pi;
      sa += p.pi * p.A;
    }
    assert.ok(Math.abs(sp - 1) < 1e-12, m);
    assert.ok(Math.abs(sa - out[0][t]) < 1e-12, `${m}: ${sa} vs ${out[0][t]}`);
  }
  assert.deepEqual(piDecomposition(WEIGHTS, mem, e, calIndex(CAL, "1970-01")), []);
});

test("block-Shapley: efficiency (sums to A), several series = one call per series, a null block gets 0 (spec)", () => {
  const es = [randomVec(CAL.n, 41), randomVec(CAL.n, 42, 11), randomVec(CAL.n, 43)];
  const out = es.map(() => nanVec(CAL.n));
  contextTilts(WEIGHTS, es, out, [D, D]);
  const t0 = performance.now();
  const all = shapleyBlocks(MATRIX, WEIGHTS, es, D);
  const ms = performance.now() - t0;
  assert.ok(ms < 1000, `shapley took ${ms} ms`);
  es.forEach((_, k) => {
    const phi = all[k];
    assert.deepEqual(Object.keys(phi), [...BLOCK_IDS]);
    const s = BLOCK_IDS.reduce((a, b) => a + phi[b], 0);
    assert.ok(Math.abs(s - out[k][D]) < 1e-12, `series ${k}: Σφ ${s} vs A ${out[k][D]}`);
    const one = shapleyBlocks(MATRIX, WEIGHTS, [es[k]], D)[0];
    for (const b of BLOCK_IDS) assert.ok(Object.is(one[b], phi[b]), `series ${k} block ${b}`);
  });
  // Null player: a block whose coordinates never vary adds nothing to any distance.
  const paths = copyPaths();
  for (const c of ["s_vol", "s_credit"] as const) paths[c] = paths[c].map((v) => (Number.isFinite(v) ? 0.3 : v));
  const p2 = panelFrom(CAL, paths);
  const m2 = stateMatrix(p2);
  const w2 = buildAnalogWeights(p2, { matrix: m2 });
  const phi2 = shapleyBlocks(m2, w2, [es[0]], D)[0];
  assert.equal(phi2.stress, 0);
  const a2 = [nanVec(CAL.n)];
  contextTilts(w2, [es[0]], a2, [D, D]);
  assert.ok(Math.abs(BLOCK_IDS.reduce((a, b) => a + phi2[b], 0) - a2[0][D]) < 1e-12);
  // No weight row: NaN.
  const early = shapleyBlocks(MATRIX, WEIGHTS, [es[0]], calIndex(CAL, "1970-01"))[0];
  assert.ok(BLOCK_IDS.every((b) => Number.isNaN(early[b])));
});

// ---------------------------------------------------------------- spells, forward mix, novelty

function syntheticReturns(cal: Calendar): ReturnsBook {
  const r = Array.from({ length: N_TARGETS }, (_, a) => {
    const v = randomVec(cal.n, 500 + a);
    for (let i = 0; i < v.length; i++) v[i] *= 0.04;
    return v;
  });
  r[TARGET_INDEX.HY].fill(NaN, 0, calIndex(cal, "1985-01"));
  return {
    cal,
    blind: false,
    spliceShift: 0,
    cash: nanVec(cal.n),
    parBond: nanVec(cal.n),
    r,
    rPred: r,
    availableAtD: r.map(() => true),
    segment: r.map(() => new Int8Array(cal.n)),
    tailFrom: r.map(() => -1),
    stale: r.map(() => null),
    splices: [],
  };
}

test("nearest spells cover ≥ 50% of the weight, merge by the gap rule, and carry no outcomes without returns", () => {
  const mem = memberships(CAL.n, 6);
  const { mergeGap, listCover } = CONFIG.analog.spells;
  const res = nearestSpells(WEIGHTS, D, mem, null, CAL);
  assert.ok(res.spells.length >= 1);
  assert.ok(res.spells80 >= res.spells.length);
  const shares = res.spells.map((s) => s.share);
  const total = shares.reduce((a, b) => a + b, 0);
  assert.ok(total >= listCover, `listed share ${total}`);
  assert.ok(total - shares[shares.length - 1] < listCover, "stops at the first spell that reaches 50%");
  for (let i = 1; i < shares.length; i++) assert.ok(shares[i] <= shares[i - 1]);
  for (const s of res.spells) {
    assert.deepEqual(s.outcomes, []);
    assert.ok(s.start <= s.end);
    assert.ok(s.end <= CAL.months[D - CONFIG.analog.embargo]);
    assert.ok(NAME_IDS.includes(s.regime));
  }
  const idx = res.spells.map((s) => [calIndex(CAL, s.start), calIndex(CAL, s.end)]);
  for (let a = 0; a < idx.length; a++)
    for (let b = a + 1; b < idx.length; b++) {
      const [lo, hi] = idx[a][0] < idx[b][0] ? [idx[a], idx[b]] : [idx[b], idx[a]];
      assert.ok(hi[0] - lo[1] - 1 > mergeGap, "listed spells are distinct episodes");
    }
  assert.deepEqual(nearestSpells(WEIGHTS, calIndex(CAL, "1970-01"), mem, null, CAL), { spells80: 0, spells: [] });
});

test("nearest-spell outcomes are means of realised 12-month returns over the spell's analog months", () => {
  const mem = memberships(CAL.n, 6);
  const book = syntheticReturns(CAL);
  const res = nearestSpells(WEIGHTS, D, mem, book, CAL);
  const top = res.spells[0];
  assert.deepEqual(
    top.outcomes.map((o) => o.target),
    PRIMITIVE_TARGET_IDS.filter((a) => a !== "HY" || calIndex(CAL, top.end) >= calIndex(CAL, "1984-12")),
  );
  // Recompute the top spell's analog months and EQ outcome independently.
  const row = WEIGHTS.rows[D] as Float64Array;
  const order = [...row.keys()].filter((j) => row[j] > 0).sort((a, b) => row[b] - row[a] || a - b);
  const chosen: number[] = [];
  let cum = 0;
  for (const j of order) {
    chosen.push(WEIGHTS.p0 + j);
    cum += row[j];
    if (cum >= CONFIG.analog.spells.countCover * WEIGHTS.sumW[D]) break;
  }
  const inTop = chosen.filter((i) => i >= calIndex(CAL, top.start) && i <= calIndex(CAL, top.end));
  const eq = book.r[TARGET_INDEX.EQ];
  const vals = inTop.map((i) => {
    let s = 0;
    for (let k = 1; k <= 12; k++) s += eq[i + k];
    return 100 * s;
  });
  const want = vals.reduce((a, b) => a + b, 0) / vals.length;
  const got = top.outcomes.find((o) => o.target === "EQ")?.pp12 as number;
  assert.ok(Math.abs(got - want) < 1e-9);
  const w = inTop.reduce((s, i) => s + row[i - WEIGHTS.p0], 0);
  assert.ok(Math.abs(top.share - w / WEIGHTS.sumW[D]) < 1e-12);
});

test("forward mix sums to 1 and is empty without weights", () => {
  const mem = memberships(CAL.n, 8);
  const f = forwardMix(WEIGHTS, mem, D);
  assert.equal(f.length, NAME_IDS.length);
  assert.ok(Math.abs(f.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.ok(f.every((x) => x >= 0));
  assert.deepEqual(forwardMix(WEIGHTS, mem, calIndex(CAL, "1970-01")), []);
});

test("novelty uses only months i ≤ t − 12, matches brute force, and flags a planted outlier", () => {
  const nov = novelty(PANEL, MATRIX);
  const { k, lag, minHistory } = CONFIG.analog.novelty;
  const t = calIndex(CAL, "1995-05");
  const w = distanceWeights();
  const x = stateVectorAt(MATRIX, t);
  const ds: number[] = [];
  for (let i = 0; i <= t - lag; i++) if (MATRIX.full[i]) ds.push(Math.sqrt(distance2(x, MATRIX, i, w)));
  ds.sort((a, b) => a - b);
  const want = ds.slice(0, k).reduce((a, b) => a + b, 0) / k;
  assert.ok(Math.abs(nov.stat[t] - want) < 1e-12);
  const wf = calIndex(CAL, CONFIG.evaluation.windows.walkForwardFrom);
  const earlier: number[] = [];
  for (let u = wf; u < t; u++) if (Number.isFinite(nov.stat[u])) earlier.push(nov.stat[u]);
  assert.ok(Math.abs(nov.pct[t] - (100 * earlier.filter((s) => s < nov.stat[t]).length) / earlier.length) < 1e-12);
  // The first stat needs k months at least `lag` back; the first pct needs minHistory earlier stats.
  const f = calIndex(CAL, FULL_FROM);
  assert.ok(Number.isNaN(nov.stat[f + lag + k - 2]));
  assert.ok(Number.isFinite(nov.stat[f + lag + k - 1]));
  const firstPct = nov.pct.findIndex((p) => Number.isFinite(p));
  assert.equal(firstPct, f + lag + k - 1 + minHistory);
  // Months strictly between t − 12 and t do not enter.
  const paths = copyPaths();
  for (let u = t - lag + 1; u < t; u++) for (const c of COORD_IDS) paths[c][u] = 2.9;
  const moved = novelty(panelFrom(CAL, paths));
  assert.equal(moved.stat[t], nov.stat[t]);
  // A state far from everything is unusual.
  const p2 = copyPaths();
  for (const c of COORD_IDS) p2[c][D] = c.startsWith("g") || c.startsWith("i") ? 3 : -3;
  const out = novelty(panelFrom(CAL, p2));
  assert.equal(out.pct[D], 100);
  assert.equal(out.unusual[D], 1);
});

test("truncation: weights and novelty up to T are bit-identical when the run ends at T", () => {
  const T = calIndex(CAL, "1993-07");
  const calT = makeCalendar(START, CAL.months[T]);
  const pT = panelFrom(calT);
  const wT = buildAnalogWeights(pT);
  const nT = novelty(pT);
  for (let t = 0; t <= T; t++) {
    const a = WEIGHTS.rows[t];
    const b = wT.rows[t];
    assert.equal(a === null, b === null, CAL.months[t]);
    if (a && b) sameBits(a, b, CAL.months[t]);
  }
  const full = novelty(PANEL, MATRIX);
  sameBits(full.stat.subarray(0, T + 1), nT.stat, "novelty stat");
  sameBits(full.pct.subarray(0, T + 1), nT.pct, "novelty pct");
  sameBits(WEIGHTS.lambda.subarray(0, T + 1), wT.lambda, "lambda");
});

test("runAnalog at D: Kish N, spells (no outcomes when returns are null), forward mix", () => {
  const mem = memberships(CAL.n, 9);
  const res = runAnalog(PANEL, mem, null, CAL);
  assert.equal(res.kish, res.weights.kish[D]);
  assert.ok(res.kish > 0.2 * res.weights.poolSize[D] * 0.99);
  assert.ok(res.spells.every((s) => s.outcomes.length === 0));
  assert.ok(Math.abs(res.forward12.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  assert.equal(res.matrix.n, CAL.n);
  assert.equal(res.novelty.stat.length, CAL.n);
});
