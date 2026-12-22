// Unit tests for lib/regime/score.ts on synthetic data only (no cache read,
// no real return series). Run: node --experimental-strip-types --test lib/regime/score.test.ts

import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFIG, target as targetConfig } from "./config.ts";
import { calIndex, engineCalendar, nanVec, N_PRIMITIVE, TARGET_INDEX, type Calendar, type EpisodeSpell, type ScoreBook, type StatePanel, type TargetDerived, type Vec } from "./engine-types.ts";
import { COORD_IDS, COORD_TYPES, PRIMITIVE_TARGET_IDS, TARGET_IDS } from "./ids.ts";
import { quantile } from "./linalg.ts";
import { TriggerSchema, WhyLineSchema } from "./schema.ts";
import type { CoordId, Month, PrimitiveTargetId } from "./types.ts";
import {
  activeWeightPct,
  buildScoreBook,
  callRecord,
  callStrength,
  closedFormDz,
  contributionParts,
  contributions,
  episodeSpells,
  expandingRms,
  hysteresisPath,
  linearScore,
  linearSensitivities,
  maskTypes,
  normalPp,
  operativeMask,
  pooledSlope,
  range80,
  residualise,
  scoreInputs,
  sizeUnits,
  spellAggregates,
  spreadContributions,
  spreadTriggerMoves,
  spreadTriggers,
  tiltPp,
  trendChip,
  triggerMoves,
  triggers,
  typeCoord,
  WALK_FORWARD_FROM,
  type TriggerArgs,
} from "./score.ts";
import { buildAnalogWeights, contextTilts, stateMatrix } from "./analog.ts";

const close = (a: number, b: number, tol: number, msg?: string) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b} (tol ${tol})`);
const sameBits = (a: number, b: number) => Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));

// ---------------------------------------------------------------- synthetic world

/** mulberry32: a small deterministic PRNG (tests only). */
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

function gauss(u: () => number): number {
  return Math.sqrt(-2 * Math.log(u() + 1e-300)) * Math.cos(2 * Math.PI * u());
}

/** AR(1) z series clipped at ±3, NaN before `from`. */
function ar1(n: number, from: number, phi: number, seed: number): Vec {
  const u = rng(seed);
  const out = nanVec(n);
  let x = 0;
  for (let t = 0; t < n; t++) {
    x = phi * x + Math.sqrt(1 - phi * phi) * gauss(u);
    if (t >= from) out[t] = Math.max(-3, Math.min(3, x));
  }
  return out;
}

function noise(n: number, from: number, to: number, seed: number, scale = 1): Vec {
  const u = rng(seed);
  const out = nanVec(n);
  for (let t = 0; t < n; t++) {
    const v = scale * gauss(u);
    if (t >= from && t <= to) out[t] = v;
  }
  return out;
}

type World = { cal: Calendar; panel: StatePanel; derived: TargetDerived };

const D_FULL: Month = "2026-11";

/** A synthetic world on the engine calendar to D_FULL: AR(1) coordinates from 1955 (valuation from 1960), TR from 6 years after each target's first return month, constant m and σ, iid outcomes. */
function makeWorld(seed = 7): World {
  const cal = engineCalendar(D_FULL);
  const n = cal.n;
  const z = {} as Record<CoordId, Vec>;
  COORD_IDS.forEach((id, k) => {
    const from = calIndex(cal, id.startsWith("v_") ? "1960-01" : "1955-01");
    z[id] = ar1(n, from, 0.95, seed * 100 + k);
  });
  const full = new Uint8Array(n);
  let firstFull = -1;
  for (let t = 0; t < n; t++) {
    full[t] = COORD_IDS.every((id) => Number.isFinite(z[id][t])) ? 1 : 0;
    if (full[t] && firstFull < 0) firstFull = t;
  }
  const members = Object.fromEntries(COORD_IDS.map((id) => [id, []])) as unknown as StatePanel["members"];
  const panel: StatePanel = { cal, vintage: "realtime", z, members, full, firstFull, pseudo: new Uint8Array(n), alt: {} };
  const trRaw: Vec[] = [];
  const tr: Vec[] = [];
  const trMed: Vec[] = [];
  const trScale: Vec[] = [];
  const m: Vec[] = [];
  const sigma: Vec[] = [];
  const y1: Vec[] = [];
  const y12: Vec[] = [];
  TARGET_IDS.forEach((id, a) => {
    const first = calIndex(cal, targetConfig(id).firstReturnMonth);
    const primitive = id !== "EQ_DUR";
    const trz = primitive ? ar1(n, first + 72, 0.9, seed * 1000 + a) : nanVec(n);
    tr.push(trz);
    trRaw.push(trz.map((v) => 0.05 * v + 0.01));
    trMed.push(new Float64Array(n).fill(0.01));
    trScale.push(new Float64Array(n).fill(0.05));
    const mv = nanVec(n);
    const sv = nanVec(n);
    for (let t = first + 120; t < n; t++) {
      mv[t] = 0.004;
      sv[t] = 0.03 + 0.002 * a;
    }
    m.push(mv);
    sigma.push(sv);
    y1.push(noise(n, first, n - 2, seed * 10000 + a));
    y12.push(noise(n, first, n - 13, seed * 20000 + a));
  });
  return { cal, panel, derived: { trRaw, tr, trMed, trScale, m, sigma, outcomes: { y1, y12 } } };
}

/** The world cut at month T (every vector truncated; calendar engineCalendar(T)). */
function truncate(w: World, T: Month): World {
  const cal = engineCalendar(T);
  const n = cal.n;
  const cut = (v: Vec) => v.slice(0, n);
  const cutF = (v: Uint8Array) => v.slice(0, n);
  const z = Object.fromEntries(COORD_IDS.map((id) => [id, cut(w.panel.z[id])])) as Record<CoordId, Vec>;
  const panel: StatePanel = { ...w.panel, cal, z, full: cutF(w.panel.full), pseudo: cutF(w.panel.pseudo) };
  const d = w.derived;
  const derived: TargetDerived = {
    trRaw: d.trRaw.map(cut),
    tr: d.tr.map(cut),
    trMed: d.trMed.map(cut),
    trScale: d.trScale.map(cut),
    m: d.m.map(cut),
    sigma: d.sigma.map(cut),
    outcomes: { y1: d.outcomes.y1.map(cut), y12: d.outcomes.y12.map(cut) },
  };
  return { cal, panel, derived };
}

const WORLD = makeWorld();
const BOOK = buildScoreBook(WORLD.panel, WORLD.derived);
const N = WORLD.cal.n;
const T_TEST = calIndex(WORLD.cal, "2015-06");

// ---------------------------------------------------------------- masks, inputs, linear scores

test("operative masks and their coordinate types", () => {
  assert.equal(operativeMask([]), 0);
  assert.equal(operativeMask([1]), 1);
  assert.equal(operativeMask([2]), 2);
  assert.equal(operativeMask([1, 3, 4]), 5);
  assert.equal(operativeMask([4]), 0);
  assert.equal(operativeMask([1, 2, 3, 4]), 7);
  assert.deepEqual(maskTypes(0), []);
  assert.deepEqual(maskTypes(1), ["TR"]);
  assert.deepEqual(maskTypes(2), ["G", "I", "P"]);
  assert.deepEqual(maskTypes(4), ["V"]);
  assert.deepEqual(maskTypes(5), ["TR", "V"]);
  assert.deepEqual(maskTypes(7), [...COORD_TYPES]);
});

test("score inputs: sign vector, vSign on V, NaN for unused types", () => {
  const au = scoreInputs(WORLD.panel, WORLD.derived, "AU");
  assert.equal(au.length, 5);
  assert.ok(au[0].every((v) => Number.isNaN(v)), "AU has no growth sign");
  const t = T_TEST;
  assert.equal(au[4][t], -WORLD.panel.z.v_bond[t], "AU V = −v_bond");
  assert.equal(au[3][t], WORLD.derived.tr[TARGET_INDEX.AU][t]);
  const cd = scoreInputs(WORLD.panel, WORLD.derived, "CD");
  assert.ok(cd[4].every((v) => Number.isNaN(v)), "CD has no valuation");
  assert.ok(cd[1].every((v) => Number.isNaN(v)), "CD has no inflation sign");
  assert.equal(cd[0][t], WORLD.panel.z.g_mom[t]);
});

test("linear score: Σ s·input / n, NaN when a used input is missing", () => {
  const n = 4;
  const inputs = [Float64Array.of(1, 1, NaN, 2), Float64Array.of(2, 0, 1, 1), Float64Array.of(-1, 1, 1, 1), Float64Array.of(0.5, NaN, 1, 1), Float64Array.of(3, 3, 3, 3)];
  const signs = [1, -1, 0, 1, 1];
  const r = linearScore(inputs, signs, ["G", "I", "P", "TR"]);
  assert.equal(r.n, 3);
  close(r.c[0], (1 - 2 + 0.5) / 3, 1e-15);
  assert.ok(Number.isNaN(r.c[1]), "TR missing");
  assert.ok(Number.isNaN(r.c[2]), "G missing");
  close(r.c[3], (2 - 1 + 1) / 3, 1e-15);
  const p = linearScore(inputs, signs, ["P"]);
  assert.equal(p.n, 0);
  // ZERO RULE: c = 0 where the target's own (nonzero-sign) inputs exist.
  assert.deepEqual([...p.c].map((v) => (Number.isNaN(v) ? "NaN" : v)), [0, "NaN", "NaN", 0]);
  assert.equal(n, inputs[0].length);
});

test("expanding RMS: uncentred, finite values only, NaN until the minimum", () => {
  const x = Float64Array.of(NaN, 3, NaN, -4, 0);
  const r = expandingRms(x, 2);
  assert.ok(Number.isNaN(r[0]) && Number.isNaN(r[1]) && Number.isNaN(r[2]));
  close(r[3], Math.sqrt(12.5), 1e-15);
  close(r[4], Math.sqrt(25 / 3), 1e-15);
});

test("score book: ĉ = c / RMS, masks share the rungs' scores, RMS minimum", () => {
  const minRms = CONFIG.forecast.score.rmsMinCount;
  for (let a = 0; a < N_PRIMITIVE; a++) {
    assert.equal(BOOK.cOp[1][a], BOOK.cHat[0][a], "mask 1 = rung 1");
    assert.equal(BOOK.cOp[3][a], BOOK.cHat[1][a], "mask 3 = rung 2");
    assert.equal(BOOK.cOp[7][a], BOOK.cHat[2][a], "mask 7 = rung 3");
    const c = BOOK.c[2][a];
    let k = 0;
    for (let t = 0; t < N; t++) {
      if (Number.isFinite(c[t])) k++;
      if (k > 0 && k < minRms) assert.ok(Number.isNaN(BOOK.cHat[2][a][t]), "no ĉ before the RMS minimum");
      if (k >= minRms && Number.isFinite(c[t])) close(BOOK.cHat[2][a][t], c[t] / BOOK.rmsC[2][a][t], 1e-15);
    }
  }
  assert.deepEqual(BOOK.n[0], PRIMITIVE_TARGET_IDS.map(() => 1));
  assert.equal(BOOK.n[2][TARGET_INDEX.EQ], 5);
  assert.equal(BOOK.n[2][TARGET_INDEX.USD], 2);
  assert.equal(BOOK.nOp[4][TARGET_INDEX.CD], 0);
});

test("ZERO RULE: no linear part gives ĉ^op ≡ 0 and s ≡ 0, never NaN where inputs exist", () => {
  for (const a of ["CD", "SL", "CM", "USD", "INTL"] as const) {
    const ai = TARGET_INDEX[a];
    const c = BOOK.cOp[4][ai];
    const full = BOOK.cHat[2][ai];
    let defined = 0;
    for (let t = 0; t < N; t++) {
      if (Number.isFinite(BOOK.c[2][ai][t])) {
        assert.equal(c[t], 0, `${a} mask 4 at ${t}`);
        defined++;
      }
    }
    assert.ok(defined > 400, `${a}: ${defined} defined months`);
    assert.ok(full.some((v) => v !== 0 && Number.isFinite(v)));
  }
  for (let a = 0; a < N_PRIMITIVE; a++) for (let t = 0; t < N; t++) assert.ok(BOOK.cOp[0][a][t] === 0 || Number.isNaN(BOOK.cOp[0][a][t]));
  // callStrength of an all-zero forecast is 0 (with a NaN prefix kept NaN).
  const f = new Float64Array(100);
  f.fill(NaN, 0, 10);
  const s = callStrength(f);
  for (let t = 0; t < 10; t++) assert.ok(Number.isNaN(s[t]));
  for (let t = 10; t < 100; t++) assert.equal(s[t], 0);
  // A zero-score pooled slope is 0, not NaN.
  const zeros = PRIMITIVE_TARGET_IDS.map(() => new Float64Array(N));
  const b = pooledSlope(zeros, WORLD.derived.outcomes.y1, 1, [T_TEST, T_TEST]);
  assert.equal(b[T_TEST], 0);
});

test("residualise: γ is one-sided (s ≤ t − 1), NaN until the minimum count", () => {
  const n = 200;
  const base = noise(n, 0, n - 1, 3);
  const x = noise(n, 0, n - 1, 4);
  for (let t = 0; t < n; t++) x[t] = 0.6 * base[t] + 0.3 * x[t];
  const min = 60;
  const r = residualise(x, base, min);
  for (let t = 0; t < min; t++) assert.ok(Number.isNaN(r.gamma[t]));
  let sxb = 0;
  let sbb = 0;
  for (let s = 0; s < 120; s++) {
    sxb += x[s] * base[s];
    sbb += base[s] * base[s];
  }
  close(r.gamma[120], sxb / sbb, 1e-12);
  close(r.perp[120], x[120] - r.gamma[120] * base[120], 1e-15);
  // Perturbing month t moves γ(t + 1) but not γ(t).
  const x2 = x.slice();
  x2[150] += 5;
  const r2 = residualise(x2, base, min);
  for (let t = 0; t <= 150; t++) assert.ok(sameBits(r.gamma[t], r2.gamma[t]), `γ(${t})`);
  assert.notEqual(r.gamma[151], r2.gamma[151]);
});

// ---------------------------------------------------------------- contributions

test("contributions sum to ĉ^op for every target and mask", () => {
  for (let ai = 0; ai < N_PRIMITIVE; ai++) {
    const a = PRIMITIVE_TARGET_IDS[ai];
    for (let mask = 0; mask < 8; mask++) {
      for (let t = calIndex(WORLD.cal, "1972-01"); t < N; t += 37) {
        const cop = BOOK.cOp[mask][ai][t];
        const parts = contributionParts(BOOK, a, t, mask);
        if (!Number.isFinite(cop) || BOOK.nOp[mask][ai] === 0) {
          assert.equal(parts.length, 0);
          continue;
        }
        const sum = parts.reduce((s, p) => s + p.value, 0);
        close(sum, cop, 1e-12 * Math.max(1, Math.abs(cop)), `${a} mask ${mask} t ${t}`);
        assert.equal(parts.length, BOOK.nOp[mask][ai]);
        // In pp the lines sum to the linear tilt.
        const b12 = 0.07;
        const sig = WORLD.derived.sigma[ai][t];
        if (!Number.isFinite(sig)) continue;
        close(parts.reduce((s, p) => s + p.value * tiltPp(b12, sig, 12), 0), tiltPp(b12 * cop, sig, 12), 1e-10);
      }
    }
  }
});

test("spread contributions: EQ's lines then DUR's negated, chips prefixed, sum = spread tilt", () => {
  const eq = [
    { block: "trend" as const, chip: "Trend · rising", coord: "TR" as const, native: "x", obsMonth: "2026-11", pp: 0.9 },
    { block: "valuation" as const, chip: "Valuation · rich", coord: "V" as const, native: "y", obsMonth: "2026-11", pp: -0.4 },
  ];
  const dur = [{ block: "policy" as const, chip: "Policy · tightening", coord: "p_mom" as const, native: "z", obsMonth: "2026-11", pp: -0.5 }];
  const out = spreadContributions(eq, dur);
  assert.equal(out.length, 3);
  assert.equal(out[0].chip, `${targetConfig("EQ").label} · Trend · rising`);
  assert.equal(out[2].chip, `${targetConfig("DUR").label} · Policy · tightening`);
  assert.equal(out[2].pp, 0.5);
  close(
    out.reduce((s, l) => s + l.pp, 0),
    0.9 - 0.4 - -0.5,
    1e-15,
  );
});

// ---------------------------------------------------------------- pooled slope

/** Brute-force pooled shrunk slope at t (the spec 4.3 formula, recomputed from scratch). */
function bruteSlope(cHat: readonly Vec[], y: readonly Vec[], h: number, t: number): number {
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  let n = 0;
  for (let s = WALK_FORWARD_FROM; s + h <= t; s++) {
    for (let a = 0; a < N_PRIMITIVE; a++) {
      const x = cHat[a][s];
      const v = y[a][s];
      if (Number.isFinite(x) && Number.isFinite(v)) {
        sxy += x * v;
        sxx += x * x;
        syy += v * v;
        n++;
      }
    }
  }
  if (n < CONFIG.forecast.slope.minPooledTargetMonths) return NaN;
  const b = sxy / sxx;
  const sd = Math.sqrt((syy - (sxy * sxy) / sxx) / (n - 1));
  const tb = (b * Math.sqrt(sxx)) / sd / Math.sqrt(h);
  return Math.max(0, b * Math.max(0, 1 - 1 / (tb * tb)));
}

/** Outcomes with a planted slope on ĉ (plus noise). */
function plantedY(cHat: readonly Vec[], beta: number, seed: number): Vec[] {
  return PRIMITIVE_TARGET_IDS.map((_, a) => {
    const e = noise(N, 0, N - 1, seed + a);
    const y = nanVec(N);
    for (let t = 0; t < N; t++) if (Number.isFinite(cHat[a][t])) y[t] = beta * cHat[a][t] + e[t];
    return y;
  });
}

test("pooled slope equals the brute-force formula (h = 1 and 12), with running sums over any range", () => {
  const cHat = BOOK.cOp[7];
  const y = plantedY(cHat, 0.08, 500);
  for (const h of [1, 12]) {
    const from = calIndex(WORLD.cal, "1966-01");
    const to = N - 1;
    const b = pooledSlope(cHat, y, h, [from, to]);
    for (let t = from; t <= to; t += 11) {
      const want = bruteSlope(cHat, y, h, t);
      if (Number.isNaN(want)) assert.ok(Number.isNaN(b[t]), `h ${h} t ${t}`);
      else close(b[t], want, 1e-12 * Math.max(1, Math.abs(want)), `h ${h} t ${t}`);
    }
    // A later start gives the same bits (sums always accumulate from walkForwardFrom in calendar order).
    const mid = calIndex(WORLD.cal, "1999-03");
    const b2 = pooledSlope(cHat, y, h, [mid, to], new Float64Array(N).fill(123));
    for (let t = mid; t <= to; t++) assert.ok(sameBits(b[t], b2[t]));
    assert.equal(b2[mid - 1], 123, "out is written only inside the range");
  }
});

test("pooled slope purge: outcomes of months s > t − h never enter b(t); the 120-month minimum", () => {
  const cHat = BOOK.cOp[7];
  const y = plantedY(cHat, 0.1, 900);
  const t = T_TEST;
  for (const h of [1, 12]) {
    const base = pooledSlope(cHat, y, h, [t, t])[t];
    assert.ok(Number.isFinite(base) && base > 0);
    const late = y.map((v) => v.slice());
    for (const v of late) for (let s = t - h + 1; s < N; s++) v[s] = 50;
    assert.ok(sameBits(pooledSlope(cHat, late, h, [t, t])[t], base), `h ${h}: months after t − h ignored`);
    const edge = y.map((v) => v.slice());
    edge[0][t - h] = 50;
    assert.notEqual(pooledSlope(cHat, edge, h, [t, t])[t], base, `h ${h}: month t − h enters`);
    const early = y.map((v) => v.slice());
    for (const v of early) for (let s = 0; s < WALK_FORWARD_FROM; s++) v[s] = 50;
    assert.ok(sameBits(pooledSlope(cHat, early, h, [t, t])[t], base), "months before walkForwardFrom are ignored");
  }
  // Minimum pooled target-months: one target with data from walkForwardFrom.
  const one = PRIMITIVE_TARGET_IDS.map((_, a) => (a === 0 ? new Float64Array(N).fill(1) : nanVec(N)));
  const yOne = PRIMITIVE_TARGET_IDS.map((_, a) => (a === 0 ? noise(N, 0, N - 1, 77) : nanVec(N)));
  const min = CONFIG.forecast.slope.minPooledTargetMonths;
  const firstOk = WALK_FORWARD_FROM + min - 1 + 1; // s = WF .. WF + min − 1 need t ≥ WF + min − 1 + h (h = 1)
  const b = pooledSlope(one, yOne, 1, [firstOk - 3, firstOk + 3]);
  assert.ok(Number.isNaN(b[firstOk - 1]));
  assert.ok(Number.isFinite(b[firstOk]));
});

test("slope shrinkage (James-Stein on t) and the non-negative floor", () => {
  const cHat = BOOK.cOp[7];
  const t = N - 1;
  // Strong positive: shrunk by (1 − 1/t²), positive.
  const strong = plantedY(cHat, 0.3, 1200);
  const bs = pooledSlope(strong, strong, 1, [t, t]); // y on itself is a degenerate check of sd > 0 only
  assert.ok(Number.isFinite(bs[t]));
  const ys = plantedY(cHat, 0.3, 1300);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  let n = 0;
  for (let s = WALK_FORWARD_FROM; s + 1 <= t; s++)
    for (let a = 0; a < N_PRIMITIVE; a++) {
      const x = cHat[a][s];
      const v = ys[a][s];
      if (Number.isFinite(x) && Number.isFinite(v)) {
        sxy += x * v;
        sxx += x * x;
        syy += v * v;
        n++;
      }
    }
  const ols = sxy / sxx;
  const tb = (ols * Math.sqrt(sxx)) / Math.sqrt((syy - (sxy * sxy) / sxx) / (n - 1));
  const b = pooledSlope(cHat, ys, 1, [t, t])[t];
  close(b, ols * (1 - 1 / (tb * tb)), 1e-12);
  assert.ok(b < ols && b > 0, "shrunk toward zero, sign kept");
  // Negative relation: floored at 0 (the pre-registered signs cannot reverse).
  const neg = plantedY(cHat, -0.3, 1400);
  assert.equal(pooledSlope(cHat, neg, 1, [t, t])[t], 0);
  // Pure noise with |t_b| < 1 is shrunk to exactly 0.
  const yn = PRIMITIVE_TARGET_IDS.map((_, a) => {
    const v = nanVec(N);
    for (let s = 0; s < N; s++) if (Number.isFinite(cHat[a][s])) v[s] = (s + a) % 2 ? 1 : -1;
    return v;
  });
  const bn = pooledSlope(cHat, yn, 12, [t, t])[t];
  assert.ok(bn >= 0);
  let sxyN = 0;
  let sxxN = 0;
  let syyN = 0;
  let nN = 0;
  for (let s = WALK_FORWARD_FROM; s + 12 <= t; s++)
    for (let a = 0; a < N_PRIMITIVE; a++) {
      const x = cHat[a][s];
      const v = yn[a][s];
      if (Number.isFinite(x) && Number.isFinite(v)) {
        sxyN += x * v;
        sxxN += x * x;
        syyN += v * v;
        nN++;
      }
    }
  const tN = ((sxyN / sxxN) * Math.sqrt(sxxN)) / Math.sqrt((syyN - (sxyN * sxyN) / sxxN) / (nN - 1)) / Math.sqrt(12);
  if (Math.abs(tN) <= 1) assert.equal(bn, 0, "|t_b| ≤ 1 → 0");
});

// ---------------------------------------------------------------- call strength

test("call strength: f / expanding RMS, NaN until the minimum, out buffer", () => {
  const min = CONFIG.forecast.callStrength.rmsMinCount;
  const f = noise(300, 20, 299, 31);
  const s = callStrength(f);
  for (let t = 0; t < 20 + min - 1; t++) assert.ok(Number.isNaN(s[t]));
  let ss = 0;
  for (let t = 20; t <= 200; t++) ss += f[t] * f[t];
  close(s[200], f[200] / Math.sqrt(ss / 181), 1e-15);
  const out = new Float64Array(300);
  assert.equal(callStrength(f, out), out);
  assert.ok(sameBits(out[250], s[250]));
});

// ---------------------------------------------------------------- triggers

function trigArgs(a: PrimitiveTargetId, t: number, mask: number, b12: number, sTarget: number, effects: TriggerArgs["effects"]): TriggerArgs {
  const ai = TARGET_INDEX[a];
  const f12 = b12 * BOOK.cOp[mask][ai][t];
  return {
    a,
    t,
    effects,
    mask,
    rung4: false,
    scores: BOOK,
    b12,
    f12,
    rmsF: Math.abs(f12) / sTarget,
    sigma: WORLD.derived.sigma[ai][t],
    e12: null,
    weights: null,
    matrix: null,
    panel: WORLD.panel,
    derived: WORLD.derived,
    runDate: "2026-12-21",
  };
}

/** f12 at t after moving one lever by dz, recomputed from rebuilt score inputs with RMS_op and b12 held. */
function movedF12(args: TriggerArgs, coord: CoordId | "TR", dz: number): number {
  const { a, t, mask, b12 } = args;
  const ai = TARGET_INDEX[a];
  const z = { ...WORLD.panel.z };
  const tr = [...WORLD.derived.tr];
  if (coord === "TR") {
    tr[ai] = tr[ai].slice();
    tr[ai][t] += dz;
  } else {
    z[coord] = z[coord].slice();
    z[coord][t] += dz;
  }
  const inputs = scoreInputs({ ...WORLD.panel, z }, { ...WORLD.derived, tr }, a);
  const { c } = linearScore(inputs, targetConfig(a).signs as number[], maskTypes(mask));
  return (b12 * c[t]) / BOOK.rmsOp[mask][ai][t];
}

test("closed-form triggers: flip brings f12 to zero, drop brings |s| to the drop level, qualify to the entry level", () => {
  const drop = CONFIG.forecast.triggers.dropLevel;
  const enter = CONFIG.calls.enter;
  let checked = 0;
  for (const a of ["EQ", "DUR", "AU", "CM", "USD"] as const) {
    for (const mask of [1, 3, 5, 7]) {
      const t = T_TEST;
      const strong = trigArgs(a, t, mask, 0.09, 1.3, ["flip", "drop"]);
      if (!Number.isFinite(strong.f12) || strong.f12 === 0) continue;
      const levers = linearSensitivities(BOOK, a, t, mask, strong.b12);
      assert.ok(levers.length > 0);
      for (const { coord, beta } of levers) {
        // β is ∂f12/∂z of the moved coordinate (V carries vSign).
        close(movedF12(strong, coord, 1e-3) - movedF12(strong, coord, 0), beta * 1e-3, 1e-9);
        const flip = closedFormDz("flip", strong.f12, strong.rmsF, beta);
        close(movedF12(strong, coord, flip), 0, 1e-12, `${a} ${coord} flip`);
        const dz = closedFormDz("drop", strong.f12, strong.rmsF, beta);
        close(movedF12(strong, coord, dz) / strong.rmsF, drop * Math.sign(strong.f12), 1e-9, `${a} ${coord} drop`);
        const weak = trigArgs(a, t, mask, 0.09, 0.3, ["qualify"]);
        const q = closedFormDz("qualify", weak.f12, weak.rmsF, beta);
        close(movedF12(weak, coord, q) / weak.rmsF, enter * Math.sign(weak.f12), 1e-9, `${a} ${coord} qualify`);
        // Effects that do not apply.
        assert.ok(Number.isNaN(closedFormDz("drop", weak.f12, weak.rmsF, beta)), "no drop below the drop level");
        assert.ok(Number.isNaN(closedFormDz("qualify", strong.f12, strong.rmsF, beta)), "no qualify above the entry level");
        checked++;
      }
    }
  }
  assert.ok(checked > 20);
  assert.ok(Number.isNaN(closedFormDz("flip", 0, 1, 0.5)));
  assert.ok(Number.isNaN(closedFormDz("flip", 0.3, 1, 0)));
});

test("trigger selection: at most max moves within maxAbsDz, smallest first, one per coordinate, nearest beyond", () => {
  const { max, maxAbsDz } = CONFIG.forecast.triggers;
  const args = trigArgs("EQ", T_TEST, 7, 0.09, 1.3, ["flip", "drop"]);
  const r = triggerMoves(args);
  assert.equal(r.scanned, false);
  assert.ok(r.chosen.length <= max);
  const within = r.moves.filter((m) => Math.abs(m.dz) <= maxAbsDz).sort((x, y) => Math.abs(x.dz) - Math.abs(y.dz));
  assert.ok(within.length > 0);
  assert.equal(Math.abs(r.chosen[0].dz), Math.abs(within[0].dz), "the smallest move comes first");
  for (const m of r.chosen) assert.ok(r.moves.includes(m) && Math.abs(m.dz) <= maxAbsDz);
  // Ties (equal |dz|, e.g. TR and g_mom with equal signs) are broken by lever order: TR before the state coordinates.
  const tied = within.filter((m) => Math.abs(m.dz) === Math.abs(within[0].dz));
  if (tied.some((m) => m.coord === "TR")) assert.equal(r.chosen[0].coord, "TR");
  assert.equal(new Set(r.chosen.map((m) => m.coord)).size, r.chosen.length, "distinct coordinates");
  for (let k = 1; k < r.chosen.length; k++) assert.ok(Math.abs(r.chosen[k].dz) >= Math.abs(r.chosen[k - 1].dz));
  const beyond = r.moves.filter((m) => Math.abs(m.dz) > maxAbsDz).sort((x, y) => Math.abs(x.dz) - Math.abs(y.dz));
  assert.deepEqual(r.nearest, beyond[0] ?? null);
  // A month whose score is far from zero on every lever: nothing chosen, the nearest move reported.
  // (Δz for a flip is −Σ s_k·x_k / s_j, so it does not depend on b12 or the RMS.)
  let far = -1;
  for (let t = calIndex(WORLD.cal, "1985-01"); t < N && far < 0; t++) {
    const rf = triggerMoves(trigArgs("EQ", t, 7, 0.09, 1.3, ["flip"]));
    if (rf.moves.length && rf.chosen.length === 0) {
      far = t;
      assert.ok(rf.nearest && Math.abs(rf.nearest.dz) > maxAbsDz);
      assert.equal(Math.abs(rf.nearest.dz), Math.min(...rf.moves.map((m) => Math.abs(m.dz))));
    }
  }
  assert.ok(far > 0, "the synthetic world has a month with no trigger within reach");
  // No forecast, no triggers.
  assert.deepEqual(triggerMoves({ ...args, f12: NaN }).moves, []);
});

test("rung-4 scan without an analog effect reproduces the closed form on the grid", () => {
  const step = CONFIG.forecast.triggers.scanStep;
  const matrix = stateMatrix(WORLD.panel);
  const t = calIndex(WORLD.cal, "1992-01");
  const base = trigArgs("DUR", t, 7, 0.09, 1.3, ["flip", "drop"]);
  const closed = triggerMoves(base);
  // e12 ≡ 0: every analog tilt is 0, so only the linear levers move f12.
  const scan = triggerMoves({ ...base, rung4: true, matrix, e12: new Float64Array(N) });
  assert.equal(scan.scanned, true);
  const [lo, hi] = CONFIG.forecast.triggers.scanRange;
  for (const m of closed.moves) {
    const want = Math.sign(m.dz) * Math.ceil(Math.abs(m.dz) / step - 1e-9) * step;
    const got = scan.moves.find((x) => x.coord === m.coord && x.effect === m.effect);
    if (want < lo - 1e-9 || want > hi + 1e-9) {
      assert.equal(got, undefined, `${m.coord} ${m.effect} outside the scan range`);
      continue;
    }
    assert.ok(got, `${m.coord} ${m.effect} found by the scan`);
    close(got.dz, want, 1e-9, `${m.coord} ${m.effect}`);
  }
  for (const m of scan.moves) assert.ok(closed.moves.some((x) => x.coord === m.coord), "no move from a coordinate without a lever");
  assert.ok(scan.moves.length >= 4, "the comparison is not vacuous");
});

test("rung-4 scan with an analog effect: each chosen move achieves its effect on a rebuilt analog row, one grid step less does not", () => {
  const { scanStep, dropLevel } = CONFIG.forecast.triggers;
  // An earlier month keeps the analog rebuilds cheap: the rebuilt world ends at t.
  const T_SCAN: Month = "1992-01";
  const t = calIndex(WORLD.cal, T_SCAN);
  const cut = truncate(WORLD, T_SCAN);
  const u = rng(4242);
  const e12 = nanVec(N);
  for (let i = 0; i < N; i++) if (Number.isFinite(WORLD.panel.z.g_mom[i])) e12[i] = 0.4 * WORLD.panel.z.g_mom[i] - 0.3 * WORLD.panel.z.p_mom[i] + 0.2 * gauss(u);
  // A(t) on a panel, from analog.buildAnalogWeights + contextTilts (the engine's own path, rebuilt from scratch).
  const tiltOn = (panel: StatePanel) => {
    const out = [nanVec(cut.cal.n)];
    contextTilts(buildAnalogWeights(panel), [e12.subarray(0, cut.cal.n)], out, [t, t]);
    return out[0][t];
  };
  const A0 = tiltOn(cut.panel);
  assert.ok(Number.isFinite(A0) && A0 !== 0);
  const lin = trigArgs("DUR", t, 7, 0.09, 1.3, ["flip", "drop"]);
  const f12 = lin.f12 + A0;
  const args: TriggerArgs = { ...lin, f12, rmsF: Math.abs(f12) / 1.3, rung4: true, matrix: stateMatrix(WORLD.panel), e12 };
  const dir = f12 < 0 ? -1 : 1;
  const fAt = (coord: CoordId | "TR", dz: number) => {
    const linear = movedF12(args, coord, dz);
    if (coord === "TR") return linear + A0;
    const v = cut.panel.z[coord].slice();
    v[t] += dz;
    return linear + tiltOn({ ...cut.panel, z: { ...cut.panel.z, [coord]: v } });
  };
  const achieved = (effect: "flip" | "drop" | "qualify", f: number) => (effect === "flip" ? f === 0 || Math.sign(f) !== dir : effect === "drop" ? (dir * f) / args.rmsF < dropLevel : (dir * f) / args.rmsF >= CONFIG.calls.enter);
  const r = triggerMoves(args);
  assert.equal(r.scanned, true);
  const checks = [...r.chosen];
  const state = r.moves.find((m) => m.coord !== "TR");
  if (state && !checks.some((m) => m.coord !== "TR")) checks.push(state);
  assert.ok(checks.some((m) => m.coord !== "TR"), "a state-coordinate move is checked");
  for (const m of checks) {
    const k = Math.round(m.dz / scanStep);
    close(m.dz, k * scanStep, 1e-12, "on the grid");
    assert.ok(achieved(m.effect, fAt(m.coord, k * scanStep)), `${m.coord} ${m.effect} at ${m.dz}`);
    if (Math.abs(k) > 1) {
      const kk = k - Math.sign(k);
      assert.ok(!achieved(m.effect, fAt(m.coord, kk * scanStep)), `${m.coord} ${m.effect}: not already at ${kk * scanStep}`);
    }
  }
});

test("spread triggers (closed form): the spread's forecast reaches zero / the drop level", () => {
  const t = T_TEST;
  const eq = trigArgs("EQ", t, 7, 0.09, 1.3, ["flip", "drop"]);
  const dur = trigArgs("DUR", t, 7, 0.09, 1.3, ["flip", "drop"]);
  const sigmaED = 0.05;
  const fED = (eq.sigma * eq.f12 - dur.sigma * dur.f12) / sigmaED;
  const rmsF = Math.abs(fED) / 1.2;
  const r = spreadTriggerMoves({ t, eqDur: { f12: fED, rmsF, sigma: sigmaED }, legs: [eq, dur] });
  assert.equal(r.scanned, false);
  assert.ok(r.moves.length > 0);
  for (const m of r.moves) {
    assert.notEqual(m.coord, "TR");
    const coord = m.coord as CoordId;
    const moved = (eq.sigma * movedF12(eq, coord, m.dz) - dur.sigma * movedF12(dur, coord, m.dz)) / sigmaED;
    if (m.effect === "flip") close(moved, 0, 1e-12, `${coord} flip`);
    else close(moved / rmsF, CONFIG.forecast.triggers.dropLevel * Math.sign(fED), 1e-9, `${coord} drop`);
  }
});

// ---------------------------------------------------------------- text paths (state.ts members)

/** The world's panel with synthetic members for every coordinate (config member ids, raw = z, scale 1, market releases so no calendar file is read). */
function withMembers(panel: StatePanel): StatePanel {
  const members = {} as Record<CoordId, StatePanel["members"][CoordId]>;
  for (const c of CONFIG.coordinates.list) {
    const id = c.id as CoordId;
    members[id] = c.members.map((m, k) => ({
      coord: id,
      id: m.id,
      label: m.label,
      sign: m.sign as 1 | -1,
      unit: m.unit,
      raw: panel.z[id].map((v) => (m.unit === "log" ? Math.log(0.15) + 0.2 * v : v + 0.1 * k)),
      med: new Float64Array(panel.cal.n),
      scale: new Float64Array(panel.cal.n).fill(0.5),
      z: panel.z[id],
      pseudo: new Uint8Array(panel.cal.n),
      releases: ["monthEnd"],
    }));
  }
  return { ...panel, members };
}

test("contributions: schema-valid why lines whose pp sum to the linear tilt, largest first", () => {
  const panel = withMembers(WORLD.panel);
  const t = T_TEST;
  const b12 = 0.08;
  let n = 0;
  for (const a of PRIMITIVE_TARGET_IDS) {
    const ai = TARGET_INDEX[a];
    const sigma = WORLD.derived.sigma[ai][t];
    for (const mask of [1, 3, 5, 7]) {
      const lines = contributions({ a, t, mask, scores: BOOK, b12, sigma, panel, derived: WORLD.derived });
      const cop = BOOK.cOp[mask][ai][t];
      if (BOOK.nOp[mask][ai] === 0) {
        assert.ok(lines.every((l) => l.pp === 0));
        continue;
      }
      assert.equal(lines.length, BOOK.nOp[mask][ai]);
      for (const l of lines) assert.ok(WhyLineSchema.safeParse(l).success, `${a} ${JSON.stringify(l)}`);
      close(
        lines.reduce((s, l) => s + l.pp, 0),
        tiltPp(b12 * cop, sigma, 12),
        1e-10,
        `${a} mask ${mask}`,
      );
      for (let k = 1; k < lines.length; k++) assert.ok(Math.abs(lines[k].pp) <= Math.abs(lines[k - 1].pp));
      const tr = lines.find((l) => l.coord === "TR");
      if (mask & 1) assert.equal(tr?.chip, trendChip(WORLD.derived.trRaw[ai][t]));
      n++;
    }
  }
  assert.ok(n > 20);
  const eq = contributions({ a: "EQ", t, mask: 7, scores: BOOK, b12, sigma: WORLD.derived.sigma[0][t], panel, derived: WORLD.derived });
  const dur = contributions({ a: "DUR", t, mask: 7, scores: BOOK, b12, sigma: WORLD.derived.sigma[1][t], panel, derived: WORLD.derived });
  for (const l of spreadContributions(eq, dur)) assert.ok(WhyLineSchema.safeParse(l).success);
});

test("triggers: schema-valid, at most max, the drop threshold ends the call; spread triggers too", () => {
  const panel = withMembers(WORLD.panel);
  const t = T_TEST;
  let n = 0;
  for (const a of ["EQ", "DUR", "AU", "USD"] as const) {
    const args = { ...trigArgs(a, t, 7, 0.09, 1.3, ["flip", "drop"]), panel };
    const r = triggers(args);
    const moves = triggerMoves(args);
    assert.equal(r.triggers.length, moves.chosen.length);
    assert.ok(r.triggers.length <= CONFIG.forecast.triggers.max);
    r.triggers.forEach((tr, k) => {
      assert.ok(TriggerSchema.safeParse(tr).success, JSON.stringify(tr));
      assert.equal(tr.coord, moves.chosen[k].coord);
      assert.equal(tr.effect, moves.chosen[k].effect);
      if (tr.effect === "drop") assert.ok(tr.threshold.endsWith("(→ neutral)"), tr.threshold);
      n++;
    });
    if (r.nearest) assert.equal(r.nearest.coord, moves.nearest?.coord);
  }
  assert.ok(n > 0);
  const eq = { ...trigArgs("EQ", t, 7, 0.09, 1.3, ["flip", "drop"]), panel };
  const dur = { ...trigArgs("DUR", t, 7, 0.09, 1.3, ["flip", "drop"]), panel };
  const fED = (eq.sigma * eq.f12 - dur.sigma * dur.f12) / 0.05;
  const sp = spreadTriggers({ t, eqDur: { f12: fED, rmsF: Math.abs(fED) / 1.2, sigma: 0.05 }, legs: [eq, dur] });
  assert.ok(sp.length <= CONFIG.forecast.triggers.max);
  for (const tr of sp) {
    assert.ok(TriggerSchema.safeParse(tr).success, JSON.stringify(tr));
    assert.notEqual(tr.coord, "TR");
  }
});

// ---------------------------------------------------------------- hysteresis and coherence

const ones = (n: number) => new Uint8Array(n).fill(1);

test("hysteresis: enter at 0.75, stay while ≥ 0.5 in the same direction, re-enter at 0.75", () => {
  const s = Float64Array.of(0.8, 0.6, 0.55, 0.45, 0.6, 0.76, -0.6, -0.8, -0.6);
  const f = s.slice();
  const n = s.length;
  const p = hysteresisPath(s, f, f, new Uint8Array(n), ones(n), [0, n - 1], false);
  assert.deepEqual([...p], [1, 1, 1, 0, 0, 1, 0, 1, 1]);
  // Seed: last official month was a call → 0.6 keeps it; without the seed it does not.
  const s2 = Float64Array.of(0.9, 0.6, 0.6);
  assert.deepEqual([...hysteresisPath(s2, s2, s2, new Uint8Array(3), ones(3), [1, 2], true)].slice(1), [1, 1]);
  assert.deepEqual([...hysteresisPath(s2, s2, s2, new Uint8Array(3), ones(3), [1, 2], false)].slice(1), [0, 0]);
  // A seeded call in the other direction does not carry the lower bar.
  const s3 = Float64Array.of(0.9, -0.6);
  assert.deepEqual([...hysteresisPath(s3, s3, s3, new Uint8Array(2), ones(2), [1, 1], true)].slice(1), [0]);
  // Novelty and data health bar a call and reset the hysteresis.
  const unusual = Uint8Array.of(0, 1, 0);
  const s4 = Float64Array.of(0.9, 0.9, 0.6);
  assert.deepEqual([...hysteresisPath(s4, s4, s4, unusual, ones(3), [0, 2], false)], [1, 0, 0]);
  const ok = Uint8Array.of(1, 0, 1);
  assert.deepEqual([...hysteresisPath(s4, s4, s4, new Uint8Array(3), ok, [0, 2], false)], [1, 0, 0]);
  // out is written only inside the range.
  const out = new Uint8Array(3).fill(9);
  hysteresisPath(s4, s4, s4, new Uint8Array(3), ones(3), [1, 1], false, out);
  assert.deepEqual([...out], [9, 1, 9]);
});

test("horizon coherence: sign(f1) must equal sign(f12)", () => {
  const s = Float64Array.of(1, 1, 1, 1);
  const f12 = Float64Array.of(0.5, 0.5, 0.5, 0.5);
  const f1 = Float64Array.of(0.1, -0.1, 0, NaN);
  assert.deepEqual([...hysteresisPath(s, f1, f12, new Uint8Array(4), ones(4), [0, 3], false)], [1, 0, 0, 0]);
});

// ---------------------------------------------------------------- spells, ranges, records, sizes

test("episode spells: |s| ≥ 1, gaps ≤ 3 merged, other sign splits, at least 3 strong months", () => {
  const s = Float64Array.from([1.2, 1.1, 1.0, 0.2, NaN, 0.9, 1.5, 0, 0, 0, 0, 1.3, 1.2, 1.4, -1.1, 1.2, 1.3, 1.1, -1, -1, 0.5, -1.4]);
  const sp = episodeSpells(s, [0, s.length - 1]);
  assert.deepEqual(sp, [
    { from: 0, to: 6, sign: 1, months: 4 },
    { from: 11, to: 13, sign: 1, months: 3 },
    { from: 15, to: 17, sign: 1, months: 3 },
    { from: 18, to: 21, sign: -1, months: 3 },
  ]);
  assert.deepEqual(episodeSpells(s, [11, 12]), [], "too short inside the range");
});

test("80% range: band, purge u + 12 ≤ t, type-7 quantiles, at least 6 strong-score spells", () => {
  const n = N;
  const s = nanVec(n);
  const realised = nanVec(n);
  const t = n - 1;
  const start = WALK_FORWARD_FROM;
  // 7 strong spells of 4 months, 20 months apart, all with s = 1.2 (in band of s(t) = 1.0).
  const spellsAt: number[] = [];
  for (let k = 0; k < 7; k++) {
    const u0 = start + 30 + 20 * k;
    spellsAt.push(u0);
    for (let j = 0; j < 4; j++) {
      s[u0 + j] = 1.2;
      realised[u0 + j] = k * 10 + j;
    }
  }
  // Out-of-band and pre-walk-forward months are ignored.
  s[start + 5] = 3;
  realised[start + 5] = 999;
  s[start - 5] = 1;
  realised[start - 5] = -999;
  // A band month whose window is not yet closed by t (u + 12 > t).
  s[t - 5] = 1;
  realised[t - 5] = 555;
  s[t] = 1.0;
  const spells = episodeSpells(s, [start, t]);
  assert.equal(spells.length, 7);
  const r = range80(s, realised, t, spells);
  assert.equal(r.spells, 7);
  const vals: number[] = [];
  for (let k = 0; k < 7; k++) for (let j = 0; j < 4; j++) vals.push(k * 10 + j);
  assert.ok(r.range);
  close(r.range[0], quantile(vals, 0.1), 1e-12);
  close(r.range[1], quantile(vals, 0.9), 1e-12);
  // Too few comparable episodes: only 5 spells contain a band month.
  const r5 = range80(s, realised, t, spells.slice(0, 5));
  assert.equal(r5.spells, 5);
  assert.equal(r5.range, null);
  // s(t) far from the spells' readings: no band month in any spell.
  s[t] = -1.5;
  assert.deepEqual(range80(s, realised, t, spells), { range: null, spells: 0 });
});

test("sizes: Strong 1, Moderate ½, Watch 0 units; active weight = units·1%/σ_annual", () => {
  assert.equal(sizeUnits("call", "strong"), 1);
  assert.equal(sizeUnits("call", "moderate"), 0.5);
  assert.equal(sizeUnits("watch", "moderate"), 0);
  assert.equal(sizeUnits("watch", "strong"), 0);
  const sigM = 0.07 / Math.sqrt(12);
  close(activeWeightPct(1, sigM), 100 / 7, 1e-12, "1 unit of DUR at 7% volatility ≈ 14% active weight");
  close(activeWeightPct(0.5, sigM), 50 / 7, 1e-12);
  assert.equal(activeWeightPct(0, sigM), 0);
  assert.equal(activeWeightPct(1, NaN), 0);
});

test("spell aggregates and the walk-forward call record", () => {
  const n = 60;
  const r = new Float64Array(n).fill(0.01);
  const m = new Float64Array(n).fill(0.004);
  const y1 = new Float64Array(n).fill(-0.5);
  const agg = spellAggregates({ from: 2, to: 5, sign: 1, months: 4 }, y1, r, m);
  assert.equal(agg.meanYSign, -1);
  close(agg.meanVsNormalPp, 100 * (0.12 - 0.048), 1e-12);
  assert.deepEqual(spellAggregates({ from: 55, to: 58, sign: 1, months: 4 }, new Float64Array(n), r, m), { meanYSign: 1, meanVsNormalPp: 0 });

  // Two underweight call spells (merged across a 2-month gap) that were right, one overweight spell that was wrong.
  const s = new Float64Array(n).fill(0.1);
  const called = new Uint8Array(n);
  for (const u of [1, 2, 5, 6]) {
    called[u] = 1;
    s[u] = -0.9;
  }
  for (const u of [20, 21]) {
    called[u] = 1;
    s[u] = 0.9;
  }
  for (const u of [40]) {
    called[u] = 1;
    s[u] = -0.9;
  }
  s[45] = -0.8;
  const rr = new Float64Array(n).fill(0.0);
  const rec = callRecord(called, s, rr, m, [0, 45]);
  // Every window: Σr − 12m = −0.048 → vs = −4.8 pp: underweights hit, the overweight misses.
  assert.equal(rec.spells, 3);
  close(rec.hit, 2 / 3, 1e-12);
  // dirNow = −1 (s at the range end): mean of dir·vs = (4.8 + 4.8 − 4.8)/3 = 1.6 → −1.6 in the current direction.
  close(rec.meanVsNormalPp, -1.6, 1e-12);
  assert.deepEqual(callRecord(new Uint8Array(n), s, rr, m, [0, 45]), { spells: 0, hit: 0, meanVsNormalPp: 0 });
});

test("small helpers: tilt and normal in pp, trend chip, type coordinates", () => {
  close(tiltPp(0.2, 0.03, 12), 100 * 0.2 * 0.03 * Math.sqrt(12), 1e-15);
  close(normalPp(0.004, 12), 4.8, 1e-12);
  assert.equal(trendChip(0.02), "Trend · rising");
  assert.equal(trendChip(0), "Trend · rising");
  assert.equal(trendChip(-0.01), "Trend · falling");
  assert.equal(typeCoord("EQ", "V"), "v_eq");
  assert.equal(typeCoord("AU", "V"), "v_bond");
  assert.equal(typeCoord("CD", "V"), null);
  assert.equal(typeCoord("DUR", "TR"), null);
  assert.equal(typeCoord("USD", "P"), "p_mom");
});

// ---------------------------------------------------------------- truncation

test("truncation: score book, slopes, call strength and hysteresis are bit-identical for every earlier month", () => {
  const T: Month = "2001-06";
  const cut = truncate(WORLD, T);
  const book = buildScoreBook(cut.panel, cut.derived);
  const n = cut.cal.n;
  const same = (a: Vec, b: Vec, what: string) => {
    for (let t = 0; t < n; t++) assert.ok(sameBits(a[t], b[t]), `${what} at ${t}`);
  };
  const keys: (keyof ScoreBook)[] = ["c", "rmsC", "cHat", "xPerp", "gamma", "cOp", "rmsOp"];
  for (const k of keys) {
    const full = BOOK[k] as readonly (readonly Vec[])[];
    const part = book[k] as readonly (readonly Vec[])[];
    full.forEach((rows, i) => rows.forEach((v, a) => same(v, part[i][a], `${k}[${i}][${a}]`)));
  }
  const y = WORLD.derived.outcomes;
  const yCut = cut.derived.outcomes;
  const mask = 7;
  const range = [calIndex(WORLD.cal, "1964-01"), n - 1] as const;
  // Outcomes in the truncated world end at T (nothing after D exists): mask the full world's windows that close after T.
  const yFull12 = y.y12.map((v) => v.map((x, t) => (t + 12 <= n - 1 ? x : NaN)));
  const yFull1 = y.y1.map((v) => v.map((x, t) => (t + 1 <= n - 1 ? x : NaN)));
  const yCut12 = yCut.y12.map((v) => v.map((x, t) => (t + 12 <= n - 1 ? x : NaN)));
  const yCut1 = yCut.y1.map((v) => v.map((x, t) => (t + 1 <= n - 1 ? x : NaN)));
  for (const [h, yf, yc] of [
    [1, yFull1, yCut1],
    [12, yFull12, yCut12],
  ] as const) {
    const bF = pooledSlope(BOOK.cOp[mask], yf, h, [range[0], N - 1]);
    const bC = pooledSlope(book.cOp[mask], yc, h, range);
    same(bF, bC, `b${h}`);
    if (h === 12) {
      const fF = BOOK.cOp[mask][0].map((c, t) => bF[t] * c);
      const fC = book.cOp[mask][0].map((c, t) => bC[t] * c);
      const sF = callStrength(fF);
      const sC = callStrength(fC);
      same(sF, sC, "s");
      const pF = hysteresisPath(sF, fF, fF, new Uint8Array(N), ones(N), [range[0], N - 1], false);
      const pC = hysteresisPath(sC, fC, fC, new Uint8Array(n), ones(n), range, false);
      for (let t = 0; t < n; t++) assert.equal(pF[t], pC[t], `called at ${t}`);
    }
  }
});

test("episode spells inside the 80% range use only months before t", () => {
  const s = nanVec(N);
  for (let t = 0; t < N; t++) s[t] = Math.sin(t / 9) * 1.6;
  const t = N - 1;
  const spells: EpisodeSpell[] = episodeSpells(s, [WALK_FORWARD_FROM, t]);
  const realised = nanVec(N);
  for (let u = 0; u + 12 <= t; u++) realised[u] = u % 13;
  const r = range80(s, realised, t, spells);
  assert.ok(r.spells >= CONFIG.forecast.range80.minSpells);
  assert.ok(r.range && r.range[0] <= r.range[1]);
});
