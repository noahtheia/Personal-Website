// Tests of the v2 events and walk-forward map (lib/v2/lab/forecast.ts). Synthetic data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDraw, drawMap, enumerateDraws } from "../../regime/placebo.ts";
import type { EventKind, Panel } from "../types.ts";
import { buildEvents, EXPANDING_MIN, expandingStandardise, forecast, forecastPanel, horizonReturns, MIN_RESOLVED_MONTHS, P_CLIP, placeboScorer, standardise, zScores } from "./forecast.ts";
import { evaluateForecast } from "./metrics.ts";

// ---------------------------------------------------------------- synthetic helpers

/** Deterministic standard normals (mulberry32 + Box-Muller). */
function normals(seed: number): () => number {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(u() || 1e-12)) * Math.cos(2 * Math.PI * u());
}

const iid = (N: number, T: number, g: () => number, scale = 0.01) => Array.from({ length: N }, () => Float64Array.from({ length: T }, () => scale * g()));

/** A ragged panel: member i starts at month 7i (NaN before), some members end early, scattered NaN holes in returns and scores. Scores are a noisy look at the next month's return so the map has something to fit. */
function raggedPanel(seed: number, N = 8, T = 300): { excess: Float64Array[]; scores: Float64Array[] } {
  const g = normals(seed);
  const excess: Float64Array[] = [];
  const scores: Float64Array[] = [];
  for (let i = 0; i < N; i++) {
    const start = 7 * i;
    const end = i % 3 === 2 ? T - 25 * i : T;
    const x = Float64Array.from({ length: T }, (_, t) => (t < start || t >= end ? NaN : 0.002 + 0.03 * g()));
    for (let t = 0; t < T; t++) if (Math.abs(g()) > 2.3) x[t] = NaN; // about 2% holes
    excess.push(x);
  }
  for (let i = 0; i < N; i++) {
    const x = excess[i];
    const s = Float64Array.from({ length: T }, (_, t) => (t + 1 < T && Number.isFinite(x[t]) ? x[t + 1] + 0.05 * g() : NaN));
    for (let t = 0; t < T; t++) if (Math.abs(g()) > 2) s[t] = NaN; // about 5% missing scores
    scores.push(s);
  }
  return { excess, scores };
}

/** Each member's own expanding standardisation from the definition (A4): O(T²) per member. */
function expandingRef(s: Float64Array, min: number): Float64Array {
  return Float64Array.from(s, (v, t) => {
    if (!Number.isFinite(v)) return NaN;
    const seen = Array.from(s.subarray(0, t + 1)).filter((u) => Number.isFinite(u));
    if (seen.length < min) return NaN;
    const mean = seen.reduce((a, b) => a + b, 0) / seen.length;
    const sd = Math.sqrt(seen.reduce((a, u) => a + (u - mean) ** 2, 0) / (seen.length - 1));
    return sd > 1e-12 * Math.max(1, Math.abs(mean)) ? (v - mean) / sd : 0;
  });
}

/**
 * Brute-force reference of the protocol's map, written from the definitions
 * with no running sums: O(N·T²). Returns p (NaN where no forecast). With gap g
 * the event runs over t + 1 + g .. t + h + g and resolves at t + h + g (A1);
 * crossSectional false standardises each member by its own expanding mean and
 * sd (A4).
 */
function bruteForce(scores: Float64Array[], excess: Float64Array[], event: EventKind, h: number, minResolved: number, crossSectional = true, gap = 0): Float64Array[] {
  const N = excess.length;
  const T = excess[0].length;
  const ret = excess.map((x) =>
    Float64Array.from({ length: T }, (_, t) => {
      if (t + gap + h > T - 1) return NaN;
      let g = 1;
      for (let k = 1; k <= h; k++) g *= 1 + x[t + gap + k];
      return g - 1;
    }),
  );
  const y = ret.map(() => new Float64Array(T).fill(NaN));
  for (let t = 0; t < T; t++) {
    const have = ret.map((r) => r[t]).filter((v) => Number.isFinite(v));
    const avg = have.reduce((a, b) => a + b, 0) / have.length;
    for (let i = 0; i < N; i++) {
      const r = ret[i][t];
      if (!Number.isFinite(r)) continue;
      if (event === "directional") y[i][t] = r > 0 ? 1 : 0;
      else if (have.length >= 2) y[i][t] = r > avg ? 1 : 0;
    }
  }
  const z = crossSectional ? scores.map(() => new Float64Array(T).fill(NaN)) : scores.map((s) => expandingRef(s, EXPANDING_MIN));
  for (let t = 0; t < T && crossSectional; t++) {
    const idx = scores.map((s, i) => (Number.isFinite(s[t]) ? i : -1)).filter((i) => i >= 0);
    if (idx.length < 2) continue;
    const vals = idx.map((i) => scores[i][t]);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length);
    for (const i of idx) z[i][t] = sd > 1e-12 * Math.max(1, Math.abs(mean)) ? (scores[i][t] - mean) / sd : 0;
  }
  const p = scores.map(() => new Float64Array(T).fill(NaN));
  for (let t = 0; t < T; t++) {
    const ys: number[] = [];
    const pairs: [number, number][] = [];
    const months = new Set<number>();
    for (let s = 0; s <= t - h - gap; s++) {
      for (let i = 0; i < N; i++) {
        if (!Number.isFinite(y[i][s])) continue;
        ys.push(y[i][s]);
        if (Number.isFinite(z[i][s])) {
          pairs.push([z[i][s], y[i][s]]);
          months.add(s);
        }
      }
    }
    if (months.size < minResolved || !ys.length) continue;
    const clim = ys.reduce((a, b) => a + b, 0) / ys.length;
    const szz = pairs.reduce((a, [zz]) => a + zz * zz, 0);
    const b = szz > 0 ? pairs.reduce((a, [zz, yy]) => a + zz * (yy - clim), 0) / szz : 0;
    for (let i = 0; i < N; i++) if (Number.isFinite(z[i][t])) p[i][t] = Math.min(P_CLIP[1], Math.max(P_CLIP[0], clim + b * z[i][t]));
  }
  return p;
}

function assertClose(a: Float64Array, b: Float64Array, tol: number, what: string): void {
  assert.equal(a.length, b.length);
  for (let t = 0; t < a.length; t++) {
    if (Number.isNaN(a[t]) || Number.isNaN(b[t])) {
      assert.ok(Number.isNaN(a[t]) && Number.isNaN(b[t]), `${what}: NaN mismatch at ${t} (${a[t]} vs ${b[t]})`);
      continue;
    }
    assert.ok(Math.abs(a[t] - b[t]) <= tol, `${what}: ${a[t]} vs ${b[t]} at ${t}`);
  }
}

// ---------------------------------------------------------------- events

test("h-month returns compound months t+1..t+h and are NaN past the end or across a hole (h = 3, overlapping)", () => {
  const x = Float64Array.from([0.1, 0.2, -0.1, 0.05, NaN, 0.3, 0.0, 0.1]);
  const r = horizonReturns(x, 3);
  const c = (a: number, b: number, d: number) => (1 + a) * (1 + b) * (1 + d) - 1;
  assert.ok(Math.abs(r[0] - c(0.2, -0.1, 0.05)) < 1e-15);
  assert.ok(Math.abs(r[4] - c(0.3, 0.0, 0.1)) < 1e-15);
  // Months 1, 2 and 3 need month 4, which is missing; months 5, 6 and 7 run past the end.
  for (const t of [1, 2, 3, 5, 6, 7]) assert.ok(Number.isNaN(r[t]), `t = ${t}`);
  // The window of t = 0 and of t = 1 overlap in two months.
  const r1 = horizonReturns(x, 1);
  assert.ok(Math.abs(r1[0] - 0.2) < 1e-15);
  assert.ok(Number.isNaN(r1[7]));
});

test("directional and relative events: relative beats the equal-weight mean of members with data, NaN with fewer than two", () => {
  const T = 6;
  const a = Float64Array.from([0, 0.02, -0.01, 0.03, 0.01, 0]);
  const b = Float64Array.from([0, -0.02, 0.01, NaN, 0.02, 0]);
  const c = Float64Array.from([0, NaN, NaN, NaN, 0.05, 0]);
  const dir = buildEvents([a, b, c], "directional", 1);
  assert.deepEqual([...dir.y[0]], [1, 0, 1, 1, 0, NaN]);
  assert.deepEqual([...dir.y[1]], [0, 1, NaN, 1, 0, NaN]);
  assert.deepEqual([...dir.y[2]], [NaN, NaN, NaN, 1, 0, NaN]);
  const rel = buildEvents([a, b, c], "relative", 1);
  // t = 0: a 0.02 vs b −0.02 (c missing) → a wins. t = 2: only a has month 3 → NaN for all.
  assert.deepEqual([...rel.y[0]], [1, 0, NaN, 0, 0, NaN]);
  assert.deepEqual([...rel.y[1]], [0, 1, NaN, 0, 0, NaN]);
  assert.deepEqual([...rel.y[2]], [NaN, NaN, NaN, 1, 0, NaN]);
  // t = 4: all three earn 0 in month 5: nobody beats the mean.
  assert.equal(rel.y[0][4] + rel.y[1][4] + rel.y[2][4], 0);
  assert.equal(rel.ret[0].length, T);
  // h = 3 relative at t = 0 uses months 1..3: a (1.02·0.99·1.03), b has a hole at 3, c too → fewer than 2 → NaN.
  const rel3 = buildEvents([a, b, c], "relative", 3);
  assert.ok(Number.isNaN(rel3.y[0][0]) && Number.isNaN(rel3.y[1][0]));
  // t = 1 (months 2..4): a and b have month 2 but b misses 3 → NaN. t = 2 (months 3..5): b misses 3 → NaN.
  assert.ok(Number.isNaN(rel3.y[0][1]) && Number.isNaN(rel3.y[0][2]));
});

test("standardise: cross-sectional z with population sd; equal scores give 0; a lone score gives NaN", () => {
  const z = standardise([Float64Array.from([1, 5, 2, NaN]), Float64Array.from([3, 5, NaN, 7]), Float64Array.from([5, 5, NaN, NaN])]);
  // t = 0: 1, 3, 5 → mean 3, sd sqrt(8/3).
  const sd = Math.sqrt(8 / 3);
  assert.ok(Math.abs(z[0][0] + 2 / sd) < 1e-15 && z[1][0] === 0 && Math.abs(z[2][0] - 2 / sd) < 1e-15);
  assert.deepEqual([z[0][1], z[1][1], z[2][1]], [0, 0, 0]);
  assert.ok(Number.isNaN(z[0][2]) && Number.isNaN(z[1][2]) && Number.isNaN(z[2][2]));
  assert.ok(Number.isNaN(z[1][3]));
});

// ---------------------------------------------------------------- the map

test("the running-sum map equals a brute-force refit from the definitions (ragged starts, early ends, NaN holes; both events; h = 1 and 3)", () => {
  for (const [seed, event, h] of [
    [1, "relative", 1],
    [2, "relative", 3],
    [3, "directional", 1],
    [4, "directional", 3],
  ] as const) {
    const { excess, scores } = raggedPanel(seed);
    const fc = forecast(scores, excess, { event, h, minResolved: 24 });
    const ref = bruteForce(scores, excess, event, h, 24);
    for (let i = 0; i < excess.length; i++) assertClose(fc.p[i], ref[i], 1e-12, `${event} h=${h} member ${i}`);
    assert.ok(fc.firstForecast > 0);
    // NaN scores give no forecast; forecasts exist late in the sample.
    for (let i = 0; i < excess.length; i++) for (let t = 0; t < excess[0].length; t++) if (!Number.isFinite(scores[i][t])) assert.ok(Number.isNaN(fc.p[i][t]));
    const m = evaluateForecast(fc);
    assert.ok(m.n > 1000 && Number.isFinite(m.bss) && Number.isFinite(m.logSkill) && Number.isFinite(m.rankIc));
  }
});

test("crossSectional false standardises each member by its own expanding mean and sd (A4; trend and slope in signals.ts): equals the brute-force map; a common score gives one p per month", () => {
  for (const [seed, event, h] of [
    [12, "directional", 1],
    [13, "directional", 3],
  ] as const) {
    const { excess, scores } = raggedPanel(seed);
    const fc = forecast(scores, excess, { event, h, minResolved: 24, crossSectional: false });
    assert.equal(fc.crossSectional, false);
    const ref = bruteForce(scores, excess, event, h, 24, false);
    for (let i = 0; i < excess.length; i++) assertClose(fc.p[i], ref[i], 1e-10, `own-expanding ${event} h=${h} member ${i}`);
    // The cross-sectional map gives different forecasts on the same panel.
    const cs = forecast(scores, excess, { event, h, minResolved: 24 });
    assert.ok(cs.p.some((p, i) => p.some((v, t) => Number.isFinite(v) && Math.abs(v - fc.p[i][t]) > 1e-6)));
  }
  // A panel-wide score (a curve slope): the same p for every member each month; standardised across members it would carry no information.
  const g = normals(14);
  const T = 240;
  const excess = iid(4, T, g);
  const common = Float64Array.from({ length: T }, () => g());
  const scores = excess.map(() => Float64Array.from(common));
  const raw = forecast(scores, excess, { event: "directional", h: 1, crossSectional: false, minResolved: 24 });
  for (let t = raw.firstForecast; t < T; t++) for (let i = 1; i < 4; i++) assert.equal(raw.p[i][t], raw.p[0][t]);
  assert.ok(new Set(Array.from(raw.p[0].subarray(raw.firstForecast))).size > 10);
  const flat = forecast(scores, excess, { event: "directional", h: 1, minResolved: 24 });
  for (let t = flat.firstForecast; t < T; t++) assert.equal(flat.p[0][t], Math.min(0.95, Math.max(0.05, flat.clim[t])));
  // The rank IC of a panel-wide score is undefined (no cross-sectional spread).
  assert.equal(evaluateForecast(raw).icMonths, 0);
  // The fast path follows the spec's choice, and zGiven takes z as it is.
  assert.equal(placeboScorer(scores, excess, { event: "directional", h: 1, crossSectional: false, minResolved: 24 }).observed().bss, evaluateForecast(raw).bss);
  assert.equal(placeboScorer(raw.z, excess, { event: "directional", h: 1, zGiven: true, minResolved: 24 }).observed().bss, evaluateForecast(raw).bss);
});

test("A4 expanding standardisation: own mean and sample sd through t, from the 36th finite score; NaN before and at gaps; no look-ahead", () => {
  const g = normals(61);
  const s = Float64Array.from({ length: 120 }, (_, t) => (t < 5 || t % 17 === 0 ? NaN : 3 + 2 * g()));
  const [z] = expandingStandardise([s]);
  const ref = expandingRef(s, EXPANDING_MIN);
  assertClose(z, ref, 1e-12, "expanding");
  // The 36th finite score is the first with a z.
  let n = 0;
  let first = -1;
  for (let t = 0; t < s.length; t++) if (Number.isFinite(s[t]) && ++n === EXPANDING_MIN && first < 0) first = t;
  assert.ok(Number.isFinite(z[first]) && z.subarray(0, first).every((v) => Number.isNaN(v)));
  // Known at t: changing later scores leaves z up to t unchanged.
  const s2 = Float64Array.from(s, (v, t) => (t > 70 ? v + 50 : v));
  const [z2] = expandingStandardise([s2]);
  for (let t = 0; t <= 70; t++) assert.ok(Object.is(z2[t], z[t]));
  // A constant score gives z = 0, and a hand case: scores 1..36 → z at the 36th = (36 − 18.5)/sd(1..36).
  assert.ok(expandingStandardise([new Float64Array(50).fill(2)])[0].subarray(35).every((v) => v === 0));
  const ramp = Float64Array.from({ length: 36 }, (_, k) => k + 1);
  assert.ok(Math.abs(expandingStandardise([ramp])[0][35] - 17.5 / Math.sqrt((36 * 37) / 12)) < 1e-12);
  assert.throws(() => expandingStandardise([s], 1), /bad minimum/);
  // zScores dispatch: cross-sectional by default, own-expanding when crossSectional is false, as given with zGiven.
  assert.deepEqual(zScores([s], { crossSectional: false })[0], z);
  assert.deepEqual(zScores([s], { zGiven: true, crossSectional: false })[0], Float64Array.from(s));
});

test("A4: an uncentred directional score loses Brier skill through the map's origin; own-expanding standardisation recovers it", () => {
  // A persistent common score with mean 1.5 sd that predicts the next month's direction; slope-like (the same for every member).
  let raw = 0;
  let own = 0;
  const reps = 6;
  for (let r = 0; r < reps; r++) {
    const g = normals(700 + r);
    const T = 600;
    const N = 4;
    const sc = new Float64Array(T);
    let a = 0;
    for (let t = 0; t < T; t++) {
      a = 0.9 * a + Math.sqrt(1 - 0.81) * g();
      sc[t] = 1.5 + a;
    }
    const excess = Array.from({ length: N }, () => new Float64Array(T));
    for (let t = 1; t < T; t++) for (let i = 0; i < N; i++) excess[i][t] = 0.002 + 0.01 * (sc[t - 1] - 1.5) + 0.02 * g();
    const scores = excess.map(() => Float64Array.from(sc));
    raw += evaluateForecast(forecast(scores, excess, { event: "directional", h: 1, zGiven: true }), { from: 200 }).bss / reps;
    own += evaluateForecast(forecast(scores, excess, { event: "directional", h: 1, crossSectional: false }), { from: 200 }).bss / reps;
  }
  assert.ok(own > 0 && own > 1.5 * raw, `own-expanding BSS ${own} vs raw ${raw}`);
});

test("A1 gap: events run over t + 2 .. t + h + 1 and resolve one month later; the map equals the brute force; the fast path follows", () => {
  const x = Float64Array.from([0.1, 0.2, -0.1, 0.05, NaN, 0.3, 0.0, 0.1]);
  const r = horizonReturns(x, 2, undefined, 1);
  assert.ok(Math.abs(r[0] - ((1 - 0.1) * (1 + 0.05) - 1)) < 1e-15, "t = 0 compounds months 2 and 3");
  assert.ok(Number.isNaN(r[1]) && Number.isNaN(r[2]), "month 4 is missing");
  assert.ok(Math.abs(r[3] - ((1 + 0.3) * (1 + 0.0) - 1)) < 1e-15, "t = 3 compounds months 5 and 6");
  assert.ok(Math.abs(r[4] - ((1 + 0.0) * (1 + 0.1) - 1)) < 1e-15);
  assert.ok(Number.isNaN(r[5]), "runs past the end");
  assert.throws(() => horizonReturns(x, 1, undefined, -1), /bad gap/);
  // Month t + 1 never enters the event of t: changing month 4 leaves y(3) alone and moves y(2).
  const a = Float64Array.from({ length: 10 }, (_, t) => 0.01 * (t % 3) - 0.015);
  const b = Float64Array.from(a, (v, t) => (t === 4 ? 9 : v));
  const ya = buildEvents([a], "directional", 1, undefined, 1).y[0];
  const yb = buildEvents([b], "directional", 1, undefined, 1).y[0];
  assert.equal(ya[3], yb[3]);
  assert.notEqual(ya[2], yb[2]);
  for (const [seed, event, h, cs] of [
    [41, "relative", 1, true],
    [42, "relative", 3, true],
    [43, "directional", 3, false],
  ] as const) {
    const { excess, scores } = raggedPanel(seed);
    const spec = { event, h, gap: 1, minResolved: 24, crossSectional: cs };
    const fc = forecast(scores, excess, spec);
    assert.equal(fc.gap, 1);
    const ref = bruteForce(scores, excess, event, h, 24, cs, 1);
    for (let i = 0; i < excess.length; i++) assertClose(fc.p[i], ref[i], 1e-10, `gap ${event} h=${h} member ${i}`);
    const scorer = placeboScorer(scores, excess, spec);
    assert.equal(scorer.observed().bss, evaluateForecast(fc).bss);
    const map = drawMap({ direction: "forward", offset: 40 }, 10, excess[0].length - 1);
    assert.equal(scorer.scoreMap(map, 10).bss, evaluateForecast(forecast(scores, excess.map((v) => applyDraw(v, map, 10)), spec)).bss);
  }
  // The first forecast waits one month longer: 120 resolved months first at t = 119 + h + 1.
  const g = normals(44);
  const excess = iid(5, 300, g);
  const scores = iid(5, 300, g, 1);
  assert.equal(forecast(scores, excess, { event: "relative", h: 3, gap: 1 }).firstForecast, MIN_RESOLVED_MONTHS - 1 + 3 + 1);
});

test("the default map waits for 120 resolved forecast months; p stays in [0.05, 0.95]", () => {
  const g = normals(7);
  const T = 300;
  const excess = iid(10, T, g, 0.05);
  // A strongly informative score so the clip binds.
  const scores = excess.map((x) => Float64Array.from({ length: T }, (_, t) => (t + 1 < T ? x[t + 1] : NaN)));
  for (const h of [1, 3]) {
    const fc = forecast(scores, excess, { event: "directional", h });
    // Resolved months by t are s = 0..t − h: 120 of them first at t = 119 + h.
    assert.equal(fc.firstForecast, MIN_RESOLVED_MONTHS - 1 + h);
    for (let t = 0; t < fc.firstForecast; t++) for (const p of fc.p) assert.ok(Number.isNaN(p[t]));
    let clipped = 0;
    for (const p of fc.p)
      for (let t = fc.firstForecast; t < T - 1; t++) {
        assert.ok(p[t] >= P_CLIP[0] && p[t] <= P_CLIP[1]);
        if (p[t] === P_CLIP[0] || p[t] === P_CLIP[1]) clipped++;
      }
    assert.ok(clipped > 0);
  }
  // A ragged start delays the first forecast by the members' start.
  const late = excess.map((x) => Float64Array.from(x, (v, t) => (t < 40 ? NaN : v)));
  const lateScores = scores.map((s) => Float64Array.from(s, (v, t) => (t < 40 ? NaN : v)));
  assert.equal(forecast(lateScores, late, { event: "relative", h: 1 }).firstForecast, 40 + MIN_RESOLVED_MONTHS);
});

test("no look-ahead: changing returns or scores after month t leaves every forecast up to t unchanged", () => {
  for (const [event, h] of [
    ["relative", 1],
    ["relative", 3],
    ["directional", 3],
  ] as const) {
    const { excess, scores } = raggedPanel(11);
    const T = excess[0].length;
    const base = forecast(scores, excess, { event, h, minResolved: 24 });
    for (const t of [60, 150, 240]) {
      const g = normals(100 + t);
      const ex2 = excess.map((x) => Float64Array.from(x, (v, k) => (k > t ? 0.2 * g() : v)));
      const sc2 = scores.map((s) => Float64Array.from(s, (v, k) => (k > t ? 5 * g() : v)));
      const alt = forecast(sc2, ex2, { event, h, minResolved: 24 });
      for (let k = 0; k <= t; k++) {
        assert.ok(Object.is(alt.clim[k], base.clim[k]) && Object.is(alt.b[k], base.b[k]), `${event} h=${h}: map at ${k} moved after a change past ${t}`);
        for (let i = 0; i < excess.length; i++) assert.ok(Object.is(alt.p[i][k], base.p[i][k]), `${event} h=${h}: p[${i}][${k}] moved after a change past ${t}`);
      }
      // The change does reach later forecasts (the test has teeth).
      let moved = 0;
      for (let k = t + h + 1; k < T; k++) for (let i = 0; i < excess.length; i++) if (!Object.is(alt.p[i][k], base.p[i][k])) moved++;
      assert.ok(moved > 0);
    }
  }
});

test("a perfectly informative score reaches the theoretical BSS of the clipped linear map", () => {
  // Relative event, h = 1, score = next month's return: y = 1{z > 0} with z ~ N(0, 1) for a large panel.
  // The least-squares slope is E[z·1{z > 0}] = φ(0); p = clip(0.5 + φ(0)·z); climatology Brier 0.25.
  const phi = (z: number) => Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);
  const b = phi(0);
  let brier = 0;
  const dz = 1e-4;
  for (let z = dz / 2; z < 12; z += dz) {
    const e = Math.max(0.05, 0.5 - b * z);
    brier += e * e * phi(z) * dz;
  }
  const theory = 1 - (2 * brier) / 0.25; // ≈ 0.688
  const g = normals(42);
  const N = 100;
  const T = 600;
  const excess = iid(N, T, g);
  const scores = excess.map((x) => Float64Array.from({ length: T }, (_, t) => (t + 1 < T ? x[t + 1] : NaN)));
  const fc = forecast(scores, excess, { event: "relative", h: 1 });
  const m = evaluateForecast(fc);
  assert.ok(Math.abs(m.bss - theory) < 0.01, `BSS ${m.bss} vs theory ${theory}`);
  assert.ok(Math.abs(fc.b[T - 2] - b) < 0.01, `slope ${fc.b[T - 2]} vs φ(0)`);
  assert.ok(Math.abs(m.rankIc - 1) < 1e-12);
  assert.ok(m.logSkill > 0.4);
});

test("a score independent of outcomes gives BSS near 0, slightly negative on average, and a calibrated reliability", () => {
  const bss: number[] = [];
  for (let seed = 1; seed <= 10; seed++) {
    const g = normals(1000 + seed);
    const N = 20;
    const T = 600;
    const excess = iid(N, T, g);
    const scores = iid(N, T, g, 1);
    for (const event of ["relative", "directional"] as const) {
      const m = evaluateForecast(forecast(scores, excess, { event, h: 1 }));
      assert.ok(m.bss > -0.005 && m.bss < 0.002, `${event} seed ${seed}: BSS ${m.bss}`);
      assert.ok(m.logSkill > -0.005 && m.logSkill < 0.002);
      assert.ok(m.murphy.reliability < 0.001, `reliability ${m.murphy.reliability}`);
      for (const bin of m.murphy.table) if (bin.n >= 1000) assert.ok(Math.abs(bin.meanP - bin.freq) < 0.03, `${event} bin ${bin.lo}: ${bin.meanP} vs ${bin.freq}`);
      if (event === "relative") bss.push(m.bss);
    }
  }
  const mean = bss.reduce((a, b) => a + b, 0) / bss.length;
  assert.ok(mean < 0 && mean > -0.002, `mean null BSS ${mean}`);
});

test("forecastPanel reads the members' excess in order and carries the calendar", () => {
  const { excess, scores } = raggedPanel(5, 4, 200);
  const months = Array.from({ length: 200 }, (_, k) => `${1970 + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`);
  const panel: Panel = { id: "P7", label: "t", months, basis: "t", sources: [], members: excess.map((x, i) => ({ id: `m${i}`, label: `m${i}`, excess: x, inputs: {} })) };
  const a = forecastPanel(panel, scores, { event: "relative", h: 1, minResolved: 24 });
  const b = forecast(scores, excess, { event: "relative", h: 1, minResolved: 24 });
  for (let i = 0; i < 4; i++) assertClose(a.p[i], b.p[i], 0, "panel");
  const m = evaluateForecast(a);
  assert.equal(m.firstMonth, months[m.first]);
  assert.equal(m.lastMonth, months[m.last]);
  assert.throws(() => forecast(scores.slice(1), excess, { event: "relative", h: 1 }));
  assert.throws(() => forecast(scores, excess, { event: "relative", h: 0 }));
});

// ---------------------------------------------------------------- placebo fast path

test("the placebo fast path equals the full path on the permuted panel, draw after draw (buffers reused)", () => {
  for (const [event, h] of [
    ["relative", 1],
    ["relative", 3],
    ["directional", 1],
  ] as const) {
    const { excess, scores } = raggedPanel(21);
    const T = excess[0].length;
    const spec = { event, h, minResolved: 24 };
    const scorer = placeboScorer(scores, excess, spec);
    const full = evaluateForecast(forecast(scores, excess, spec));
    const obs = scorer.observed();
    assert.equal(obs.bss, full.bss);
    assert.equal(obs.logSkill, full.logSkill);
    assert.equal(obs.n, full.n);
    // Window [w0, w1] inside the calendar; outcomes outside it keep their observed values.
    const w0 = 20;
    const w1 = T - 1;
    const draws = enumerateDraws(w1 - w0 + 1, { directions: ["forward"] });
    for (const d of [draws[0], draws[37], draws[draws.length - 1], draws[37]]) {
      const map = drawMap(d, w0, w1);
      const permuted = excess.map((x) => applyDraw(x, map, w0));
      const want = evaluateForecast(forecast(scores, permuted, spec));
      const viaMap = scorer.scoreMap(map, w0);
      const viaSeries = scorer.score(permuted);
      assert.equal(viaMap.bss, want.bss, `${event} h=${h} offset ${d.offset}`);
      assert.equal(viaMap.logSkill, want.logSkill);
      assert.equal(viaSeries.bss, want.bss);
      assert.equal(viaMap.n, want.n);
    }
    // A different window resets the reused buffers.
    const map2 = drawMap({ direction: "forward", offset: 61 }, 0, T - 1);
    assert.equal(scorer.scoreMap(map2, 0).bss, evaluateForecast(forecast(scores, excess.map((x) => applyDraw(x, map2, 0)), spec)).bss);
    // The identity map gives back the observed score.
    const id = drawMap({ direction: "forward", offset: 0 }, w0, w1);
    assert.equal(scorer.scoreMap(id, w0).bss, obs.bss);
  }
});

test("the fast path's scoring window matches evaluateForecast over the same months", () => {
  const { excess, scores } = raggedPanel(31);
  const spec = { event: "relative" as const, h: 3, minResolved: 24 };
  const scorer = placeboScorer(scores, excess, spec, { from: 150, to: 260 });
  const m = evaluateForecast(forecast(scores, excess, spec), { from: 150, to: 260 });
  const o = scorer.observed();
  assert.deepEqual(scorer.window, [150, 260]);
  assert.equal(o.bss, m.bss);
  assert.equal(o.logSkill, m.logSkill);
  assert.equal(o.brier, m.brier);
  assert.equal(o.climBrier, m.climBrier);
  assert.ok(m.first >= 150 && m.last <= 260);
});

test("under the placebo null an informative score loses its skill", () => {
  const g = normals(77);
  const N = 30;
  const T = 480;
  const excess = iid(N, T, g);
  const scores = excess.map((x) => Float64Array.from({ length: T }, (_, t) => (t + 1 < T ? x[t + 1] + 0.01 * g() : NaN)));
  const spec = { event: "relative" as const, h: 1 };
  const scorer = placeboScorer(scores, excess, spec);
  assert.ok(scorer.observed().bss > 0.2);
  const draws = enumerateDraws(T, { directions: ["forward"], stride: 20 });
  for (const d of draws) assert.ok(scorer.scoreMap(drawMap(d, 0, T - 1), 0).bss < 0.01, `offset ${d.offset}`);
});
