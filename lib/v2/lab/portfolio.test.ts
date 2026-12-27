// Unit tests for portfolio.ts (synthetic data only; no real returns).
import assert from "node:assert/strict";
import { test } from "node:test";
import { drawMap } from "../../regime/placebo.ts";
import {
  BOOK,
  PROTOCOL_COST_BP,
  assetInverseVol,
  buyAndHoldInput,
  deflatedSharpe,
  drawOutcomes,
  expectedMaxNormal,
  maxDrawdown,
  moments,
  neweyWestT,
  prepareBook,
  probabilisticSharpe,
  returnStats,
  sharpeHurdle,
  tiltBook,
  tiltBookSharpe,
  trialSharpeVariance,
  type BookResult,
} from "./portfolio.ts";

// ---------------------------------------------------------------- synthetic data

/** mulberry32: a small deterministic PRNG in [0, 1). */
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

/** Standard normals by Box–Muller. */
function normal(r: () => number): () => number {
  return () => {
    let u = 0;
    while (u === 0) u = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
  };
}

/** Balanced ±1 signals: each month exactly half the members get +1. */
function balancedSigns(M: number, T: number, r: () => number): Float64Array[] {
  const s = Array.from({ length: M }, () => new Float64Array(T));
  const v: number[] = Array.from({ length: M }, (_, i) => (i < M / 2 ? 1 : -1));
  for (let t = 0; t < T; t++) {
    for (let i = M - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [v[i], v[j]] = [v[j], v[i]];
    }
    for (let i = 0; i < M; i++) s[i][t] = v[i];
  }
  return s;
}

/** Random panel: returns N(0, σ_i²), forecasts uniform in [0.3, 0.7], NaN before `pFrom`. */
function randomPanel(M: number, T: number, seed: number, pFrom = 0): { x: Float64Array[]; p: Float64Array[] } {
  const r = rng(seed);
  const z = normal(r);
  const x = Array.from({ length: M }, (_, i) => Float64Array.from({ length: T }, () => (0.02 + 0.01 * i) * z()));
  const p = Array.from({ length: M }, () => Float64Array.from({ length: T }, (_, t) => (t < pFrom ? NaN : 0.3 + 0.4 * r())));
  return { x, p };
}

function sampleSd(xs: number[]): number {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

function firstFinite(xs: Float64Array): number {
  return xs.findIndex((v) => Number.isFinite(v));
}

const TARGET_M = BOOK.targetVol / Math.sqrt(12);

// ---------------------------------------------------------------- volatility and look-ahead

test("assetInverseVol: sd of months t − 35 .. t, at least 24 finite, known at t", () => {
  const z = normal(rng(1));
  const x = Float64Array.from({ length: 80 }, () => 0.04 * z());
  x[30] = NaN;
  const iv = assetInverseVol(x);
  for (let t = 0; t < 23; t++) assert.ok(Number.isNaN(iv[t]), `t = ${t}`);
  assert.ok(Math.abs(iv[23] - 1 / sampleSd(Array.from(x.slice(0, 24)))) < 1e-12);
  // t = 31: 32 months, one NaN → 31 finite
  assert.ok(Math.abs(iv[31] - 1 / sampleSd(Array.from(x.slice(0, 32)).filter(Number.isFinite))) < 1e-12);
  assert.ok(Math.abs(iv[70] - 1 / sampleSd(Array.from(x.slice(35, 71)))) < 1e-12);
  // a shock at month 50 moves the volatility from month 50 on, never before
  const y = Float64Array.from(x);
  y[50] = 5;
  const iy = assetInverseVol(y);
  for (let t = 0; t < 50; t++) assert.ok(Object.is(iv[t], iy[t]), `t = ${t}`);
  assert.ok(iy[50] < iv[50] / 10);
  // with fewer than 24 finite months in the window there is no volatility
  const sparse = Float64Array.from(x);
  for (let t = 40; t < 60; t++) sparse[t] = NaN;
  assert.ok(Number.isNaN(assetInverseVol(sparse)[70])); // months 35..70: 16 finite
  // a constant series has no volatility to scale by
  assert.ok(assetInverseVol(new Float64Array(40).fill(0.01)).every(Number.isNaN));
});

test("no look-ahead: changing returns and forecasts after t0 leaves every output up to t0 unchanged", () => {
  const M = 6;
  const T = 400;
  const t0 = 250;
  for (const event of ["relative", "directional"] as const) {
    for (const h of [1, 3]) {
      const a = randomPanel(M, T, 7, 40);
      const b = { x: a.x.map((v) => Float64Array.from(v)), p: a.p.map((v) => Float64Array.from(v)) };
      const r = rng(99);
      for (let i = 0; i < M; i++) {
        for (let t = t0 + 1; t < T; t++) {
          b.x[i][t] = 100 * (r() - 0.5);
          b.p[i][t] = r();
        }
      }
      const opts = { event, h, costBp: 10, keepWeights: true };
      const A = tiltBook(prepareBook(a.x), { p: a.p, centre: 0.5 }, opts);
      const B = tiltBook(prepareBook(b.x), { p: b.p, centre: 0.5 }, opts);
      for (let t = 0; t <= t0; t++) {
        assert.ok(Object.is(A.scale[t], B.scale[t]), `scale ${t}`);
        assert.ok(Object.is(A.turnover[t], B.turnover[t]), `turnover ${t}`);
        assert.ok(Object.is(A.unscaled[t], B.unscaled[t]), `unscaled ${t}`);
        assert.ok(Object.is(A.gross[t], B.gross[t]), `gross ${t}`);
        assert.ok(Object.is(A.net[t], B.net[t]), `net ${t}`);
        for (let i = 0; i < M; i++) assert.ok(Object.is(A.weights![i][t], B.weights![i][t]), `weight ${i} ${t}`);
      }
      // the return earned over t0 + 1 uses the scale and weights of t0 with the new returns
      let u = 0;
      for (let i = 0; i < M; i++) u += (A.weights![i][t0] / A.scale[t0]) * b.x[i][t0 + 1];
      assert.ok(Math.abs(B.gross[t0 + 1] - A.scale[t0] * u) < 1e-12 * Math.max(1, Math.abs(B.gross[t0 + 1])));
      // and the test has teeth: the scale after t0 does move
      assert.notEqual(A.scale[t0 + 1], B.scale[t0 + 1]);
    }
  }
});

test("book scale: k(t) = (10%/√12) / sd of the unscaled returns earned over t − 59 .. t; first live month", () => {
  const { x, p } = randomPanel(5, 300, 3);
  for (const [h, firstGross] of [
    [1, 60],
    [3, 62],
  ]) {
    const b = tiltBook(prepareBook(x), { p, centre: 0.5 }, { event: "relative", h, costBp: 0 });
    // asset vol first at t = 23 → first formation 23; sleeves full at 23 + h − 1; u from 24 + h − 1; 36 of them at 59 + h − 1
    assert.equal(firstFinite(b.unscaled), 23 + h);
    assert.equal(firstFinite(b.scale), 59 + h - 1);
    assert.equal(b.stats.first, firstGross);
    for (const t of [firstGross - 1, 150, 298]) {
      const window = Array.from(b.unscaled.slice(Math.max(0, t - 59), t + 1)).filter(Number.isFinite);
      assert.ok(Math.abs(b.scale[t] - TARGET_M / sampleSd(window)) < 1e-12 * b.scale[t], `t = ${t}`);
      assert.ok(Math.abs(b.gross[t + 1] - b.scale[t] * b.unscaled[t + 1]) < 1e-15);
    }
  }
  // forecasts from month 49: first formation 49, u from 50, first scale at 85, first gross 86
  const late = randomPanel(5, 300, 3, 49);
  const b = tiltBook(prepareBook(late.x), { p: late.p, centre: 0.5 }, { event: "relative", h: 1, costBp: 0 });
  assert.equal(firstFinite(b.unscaled), 50);
  assert.equal(b.stats.first, 86);
  assert.equal(b.stats.last, 299);
  assert.equal(b.stats.n, 214);
});

test("relative books: tilts are demeaned across the members held before the volatility scaling", () => {
  const M = 6;
  const T = 200;
  const { x, p } = randomPanel(M, T, 8, 30);
  for (let t = 100; t < 120; t++) p[1][t] = NaN; // a member drops out: the rest are demeaned among themselves
  const prep = prepareBook(x);
  const b = tiltBook(prep, { p, centre: 0.5 }, { event: "relative", h: 1, costBp: 0, keepWeights: true });
  const W = b.weights!;
  for (let t = b.stats.first - 1; t < T; t++) {
    // Ŵ_i·σ_i = k·(d_i − d̄): sums to 0 over the members held
    let s = 0;
    let gross = 0;
    for (let i = 0; i < M; i++) {
      if (W[i][t] === 0) continue;
      s += W[i][t] / prep.invVol[i][t];
      gross += Math.abs(W[i][t] / prep.invVol[i][t]);
    }
    assert.ok(Math.abs(s) < 1e-12 * gross, `t = ${t}`);
    if (t >= 100 && t < 120) assert.equal(W[1][t], 0);
  }
});

// ---------------------------------------------------------------- planted signals

test("planted directional signal: the book recovers the planted Sharpe and runs near 10% volatility", () => {
  // x(t+1) = σ(μ·s(t) + ε), p(t) = 0.5 + 0.1·s(t): monthly Sharpe μ, annualised μ√12.
  const T = 6000;
  const mu = 0.2;
  const r = rng(11);
  const z = normal(r);
  const s = Float64Array.from({ length: T }, () => (r() < 0.5 ? 1 : -1));
  const x = new Float64Array(T);
  for (let t = 0; t < T; t++) x[t] = 0.05 * ((t ? mu * s[t - 1] : 0) + z());
  const p = Float64Array.from(s, (v) => 0.5 + 0.1 * v);
  const b = tiltBook(prepareBook([x]), { p: [p], centre: 0.5 }, { event: "directional", h: 1, costBp: 10 });
  const planted = mu * Math.sqrt(12);
  assert.ok(Math.abs(b.stats.sharpe - planted) < 0.15, `sharpe ${b.stats.sharpe} vs ${planted}`);
  assert.ok(Math.abs(b.stats.annVol - 0.1) < 0.01, `vol ${b.stats.annVol}`);
  assert.ok(b.stats.nwT > 10);
  assert.ok(b.stats.netSharpe < b.stats.sharpe);
  assert.equal(b.stats.missingReturns, 0);

  // no signal: Sharpe near 0
  const flat = Float64Array.from({ length: T }, () => 0.05 * z());
  const b0 = tiltBook(prepareBook([flat]), { p: [p], centre: 0.5 }, { event: "directional", h: 1, costBp: 0 });
  assert.ok(Math.abs(b0.stats.sharpe) < 0.15, `null sharpe ${b0.stats.sharpe}`);
});

test("vol targeting: the book returns to 10% after the asset's volatility doubles", () => {
  const T = 3000;
  const r = rng(12);
  const z = normal(r);
  const s = Float64Array.from({ length: T }, () => (r() < 0.5 ? 1 : -1));
  const x = Float64Array.from({ length: T }, (_, t) => (t < 1500 ? 0.03 : 0.06) * z());
  const p = Float64Array.from(s, (v) => 0.5 + 0.1 * v);
  const b = tiltBook(prepareBook([x]), { p: [p], centre: 0.5 }, { event: "directional", h: 1, costBp: 0 });
  const before = returnStats(b.gross, 3, [200, 1499]).annVol;
  const after = returnStats(b.gross, 3, [1600, T - 1]).annVol;
  assert.ok(Math.abs(before - 0.1) < 0.012, `before ${before}`);
  assert.ok(Math.abs(after - 0.1) < 0.012, `after ${after}`);
});

test("planted relative signal, h = 1: a common factor is hedged and the planted Sharpe is recovered", () => {
  // x_i(t+1) = σ_i(μ·s_i(t) + ε_i + f), balanced s: monthly Sharpe ≈ μ√M.
  const M = 16;
  const T = 6000;
  const mu = 0.05;
  const r = rng(21);
  const z = normal(r);
  const s = balancedSigns(M, T, r);
  const x = Array.from({ length: M }, () => new Float64Array(T));
  for (let t = 0; t < T; t++) {
    const f = z();
    for (let i = 0; i < M; i++) x[i][t] = (0.03 + 0.005 * i) * ((t ? mu * s[i][t - 1] : 0) + z() + f);
  }
  const p = s.map((row) => Float64Array.from(row, (v) => 0.5 + 0.1 * v));
  const prep = prepareBook(x);
  const b = tiltBook(prep, { p, centre: 0.47 }, { event: "relative", h: 1, costBp: 10 });
  const planted = mu * Math.sqrt(M) * Math.sqrt(12);
  assert.ok(Math.abs(b.stats.sharpe - planted) < 0.15, `sharpe ${b.stats.sharpe} vs ${planted}`);
  // relative books ignore the centre (it is demeaned away)
  const b2 = tiltBook(prep, { p, centre: 0.5 }, { event: "relative", h: 1, costBp: 10 });
  assert.ok(Math.abs(b2.stats.sharpe - b.stats.sharpe) < 1e-9);
  // a directional book on the same forecasts is long-short only through the centre: it changes
  const d = tiltBook(prep, { p, centre: 0.47 }, { event: "directional", h: 1, costBp: 10 });
  assert.ok(Math.abs(d.stats.sharpe - b.stats.sharpe) > 0.05);
});

test("planted relative signal, h = 3: overlapping sleeves recover the planted Sharpe", () => {
  // x_i(t+1) = σ_i(μ·(s_i(t) + s_i(t−1) + s_i(t−2)) + ε_i); the book holds (1/3)Σ_j w(t − j).
  // With S = Σ_j s(t − j): mean ∝ μ·E[S²]·M = 3μM, variance ∝ M(μ²·Var S² + E S²) = M(12μ² + 3),
  // so the monthly Sharpe is 3μ√M / √(3 + 12μ²).
  const M = 16;
  const T = 6000;
  const mu = 0.04;
  const r = rng(31);
  const z = normal(r);
  const s = balancedSigns(M, T, r);
  const x = Array.from({ length: M }, () => new Float64Array(T));
  for (let t = 0; t < T; t++) {
    for (let i = 0; i < M; i++) {
      let S = 0;
      for (let j = 1; j <= 3; j++) if (t - j >= 0) S += s[i][t - j];
      x[i][t] = (0.03 + 0.005 * i) * (mu * S + z());
    }
  }
  const p = s.map((row) => Float64Array.from(row, (v) => 0.5 + 0.1 * v));
  const b = tiltBook(prepareBook(x), { p, centre: 0.5 }, { event: "relative", h: 3, costBp: 0 });
  const planted = ((3 * mu * Math.sqrt(M)) / Math.sqrt(3 + 12 * mu * mu)) * Math.sqrt(12);
  assert.ok(Math.abs(b.stats.sharpe - planted) < 0.15, `sharpe ${b.stats.sharpe} vs ${planted}`);
  assert.equal(b.stats.nwLag, 5);
  // holding the same forecasts one month only captures a third of the signal per sleeve
  const b1 = tiltBook(prepareBook(x), { p, centre: 0.5 }, { event: "relative", h: 1, costBp: 0 });
  assert.ok(b1.stats.sharpe < b.stats.sharpe);
});

// ---------------------------------------------------------------- turnover and costs

test("turnover arithmetic: overlapping sleeves on a hand-built single-asset book", () => {
  // One asset with returns ±a alternating: from t = 35 every 36-month window has 18 of each, so
  // σ = a·√(36/35). Forecast 0.6 until t1, then 0.4 (directional): w(t) = ±0.1/σ.
  const a = 0.04;
  const T = 300;
  const t1 = 200;
  const x = Float64Array.from({ length: T }, (_, t) => (t % 2 ? -a : a));
  const p = Float64Array.from({ length: T }, (_, t) => (t < t1 ? 0.6 : 0.4));
  const sigma = a * Math.sqrt(36 / 35);
  for (const h of [1, 3]) {
    const cost = 10;
    const b = tiltBook(prepareBook([x]), { p: [p], centre: 0.5 }, { event: "directional", h, costBp: cost, keepWeights: true });
    const w = (t: number) => (t < t1 ? 0.1 : -0.1) / sigma;
    const W = (t: number) => {
      let s = 0;
      for (let j = 0; j < h; j++) s += w(t - j);
      return s / h;
    };
    const k = b.scale;
    for (let t = 120; t < T; t++) {
      assert.ok(Math.abs(b.weights![0][t] - k[t] * W(t)) < 1e-9, `weight ${t}`);
      const tau = Math.abs(k[t] * W(t) - k[t - 1] * W(t - 1));
      assert.ok(Math.abs(b.turnover[t] - tau) < 1e-9, `turnover ${t}`);
      if (t + 1 < T) {
        assert.ok(Math.abs(b.gross[t + 1] - k[t] * W(t) * x[t + 1]) < 1e-12, `gross ${t + 1}`);
        assert.ok(Math.abs(b.net[t + 1] - (b.gross[t + 1] - (cost / 1e4) * tau)) < 1e-15, `net ${t + 1}`);
      }
    }
    // the sign flip: h = 1 trades 2|Ŵ| at t1; h = 3 spreads it over t1 .. t1 + 2 in thirds, as the
    // combined weight in units of 0.1/σ goes 1 → 1/3 → −1/3 → −1
    const u = 0.1 / sigma;
    if (h === 1) {
      assert.ok(Math.abs(b.turnover[t1] - u * (k[t1] + k[t1 - 1])) < 1e-9);
    } else {
      assert.ok(Math.abs(b.turnover[t1] - u * (k[t1 - 1] - k[t1] / 3)) < 1e-9);
      assert.ok(Math.abs(b.turnover[t1 + 1] - u * (k[t1 + 1] / 3 + k[t1] / 3)) < 1e-9);
      assert.ok(Math.abs(b.turnover[t1 + 2] - u * (k[t1 + 2] - k[t1 + 1] / 3)) < 1e-9);
      // in all about 2|Ŵ|, the same as h = 1, while the scale barely moves
      const total = b.turnover[t1] + b.turnover[t1 + 1] + b.turnover[t1 + 2];
      assert.ok(Math.abs(total / (2 * u * k[t1 - 1]) - 1) < 0.05);
    }
    // the first live month buys the whole book from cash
    const f = firstFinite(b.turnover);
    assert.equal(f, firstFinite(b.scale));
    assert.ok(Math.abs(b.turnover[f] - Math.abs(b.weights![0][f])) < 1e-15);
    for (let t = 0; t < f; t++) assert.equal(b.weights![0][t], 0);
  }
});

test("turnover and costs on a random panel: τ(t) = Σ|Ŵ(t) − Ŵ(t − 1)|, net = gross − cost·τ(t − 1)", () => {
  const M = 7;
  const T = 360;
  const { x, p } = randomPanel(M, T, 5, 30);
  // one member's forecasts drop out for a while and one return is missing
  for (let t = 150; t < 170; t++) p[2][t] = NaN;
  x[4][200] = NaN;
  const prep = prepareBook(x);
  for (const h of [1, 3]) {
    const b = tiltBook(prep, { p, centre: 0.5 }, { event: "relative", h, costBp: 20, keepWeights: true });
    const Wt = b.weights!;
    let tauSum = 0;
    for (let s = b.stats.first; s <= b.stats.last; s++) {
      const t = s - 1;
      let tau = 0;
      for (let i = 0; i < M; i++) tau += Math.abs(Wt[i][t] - (t > 0 ? Wt[i][t - 1] : 0));
      assert.ok(Math.abs(b.turnover[t] - tau) < 1e-12, `turnover ${t}`);
      let g = 0;
      for (let i = 0; i < M; i++) if (Number.isFinite(x[i][s])) g += Wt[i][t] * x[i][s];
      assert.ok(Math.abs(b.gross[s] - g) < 1e-12, `gross ${s}`);
      assert.ok(Math.abs(b.net[s] - (g - 0.002 * tau)) < 1e-12, `net ${s}`);
      tauSum += tau;
    }
    assert.ok(Math.abs(b.stats.meanTurnover - tauSum / b.stats.n) < 1e-12);
    // member 4 is held over month 200 and its return is missing: counted once (as 0 in the book)
    assert.equal(b.stats.missingReturns, 1);
    // members without a forecast carry no new formation weight
    if (h === 1) for (let t = 150; t < 170; t++) assert.equal(Wt[2][t], 0);
    // with no cost, net equals gross
    const free = tiltBook(prep, { p, centre: 0.5 }, { event: "relative", h, costBp: 0 });
    for (let s = 0; s < T; s++) assert.ok(Object.is(free.net[s], free.gross[s]));
    assert.ok(b.stats.netMean < b.stats.mean);
  }
});

test("protocol costs: 10 bp equities and bonds, 5 bp G10 FX, 20 bp commodities; A17: 20 bp single commodities and other FX, 10 bp anomaly and value portfolios; A27: 20 bp P12 and P13", () => {
  assert.deepEqual({ ...PROTOCOL_COST_BP }, { P1: 10, P2: 10, P3: 5, P4: 10, P5: 10, P6: 20, P7: 10, P8: 20, P9: 10, P10: 20, P11: 10, P12: 20, P13: 20 });
});

// ---------------------------------------------------------------- range and fast path

test("range: statistics over a sub-window equal those of the sliced returns; the book itself is unchanged", () => {
  const { x, p } = randomPanel(6, 420, 23, 20);
  const prep = prepareBook(x);
  const opts = { event: "relative" as const, h: 3, costBp: 10 };
  const all = tiltBook(prep, { p, centre: 0.5 }, opts);
  const range = [150, 330] as const;
  const sub = tiltBook(prep, { p, centre: 0.5 }, { ...opts, range });
  for (const k of ["gross", "net", "turnover", "scale", "unscaled"] as const) {
    for (let s = 0; s < 420; s++) assert.ok(Object.is(all[k][s], sub[k][s]), `${k} ${s}`);
  }
  const g = returnStats(all.gross.slice(150, 331), opts.h + 2);
  const n = returnStats(all.net.slice(150, 331), opts.h + 2);
  const st = sub.stats;
  assert.equal(st.n, 181);
  assert.equal(st.first, 150);
  assert.equal(st.last, 330);
  assert.ok(Object.is(st.sharpe, g.sharpe) && Object.is(st.nwT, g.nwT) && Object.is(st.maxDrawdown, g.maxDrawdown) && Object.is(st.skew, g.skew));
  assert.ok(Object.is(st.netSharpe, n.sharpe) && Object.is(st.netMaxDrawdown, n.maxDrawdown));
  let tau = 0;
  for (let s = 150; s <= 330; s++) tau += all.turnover[s - 1];
  assert.ok(Math.abs(st.meanTurnover - tau / 181) < 1e-15);
  const fast = tiltBookSharpe(prep, { p, centre: 0.5 }, { ...opts, range });
  assert.equal(fast.n, 181);
  assert.ok(Object.is(fast.sharpe, st.sharpe) && Object.is(fast.netSharpe, st.netSharpe));
  // a range wider than the calendar is clipped; one before the book has no returns
  assert.equal(tiltBook(prep, { p, centre: 0.5 }, { ...opts, range: [-50, 10_000] }).stats.n, all.stats.n);
  const none = tiltBook(prep, { p, centre: 0.5 }, { ...opts, range: [0, 10] }).stats;
  assert.equal(none.n, 0);
  assert.ok(Number.isNaN(none.sharpe) && none.first === -1);
});

test("fast path: tiltBookSharpe equals tiltBook bit for bit, with and without placebo outcomes", () => {
  const M = 8;
  const T = 500;
  const { x, p } = randomPanel(M, T, 17, 120);
  const prep = prepareBook(x);
  const w0 = 120;
  const w1 = T - 2;
  for (const event of ["relative", "directional"] as const) {
    for (const h of [1, 3]) {
      const opts = { event, h, costBp: 10 };
      const full = tiltBook(prep, { p, centre: 0.5 }, opts);
      const fast = tiltBookSharpe(prep, { p, centre: 0.5 }, opts);
      assert.equal(fast.n, full.stats.n);
      assert.ok(Object.is(fast.sharpe, full.stats.sharpe));
      assert.ok(Object.is(fast.netSharpe, full.stats.netSharpe));

      // the identity draw changes nothing
      const id = drawOutcomes(prep, drawMap({ direction: "forward", offset: 0 }, w0, w1), w0);
      for (let i = 0; i < M; i++) for (let s = 0; s < T; s++) assert.ok(Object.is(id[i][s], x[i][s]));
      assert.ok(Object.is(tiltBookSharpe(prep, { p, centre: 0.5, outcomes: id }, opts).sharpe, full.stats.sharpe));

      // a forward shift: outcomes[t + 1] = x[σ(t) + 1] inside the window, x elsewhere
      const map = drawMap({ direction: "forward", offset: 77 }, w0, w1);
      const o = drawOutcomes(prep, map, w0);
      for (let i = 0; i < M; i++) {
        assert.ok(Object.is(o[i][w0], x[i][w0]));
        assert.ok(Object.is(o[i][w0 + 1], x[i][w0 + 78]));
        assert.ok(Object.is(o[i][w1 + 1], x[i][w0 + 77]));
      }
      const copy = o.map((v) => Float64Array.from(v));
      const drawFull = tiltBook(prep, { p, centre: 0.5, outcomes: copy }, opts);
      const drawFast = tiltBookSharpe(prep, { p, centre: 0.5, outcomes: o }, opts);
      assert.ok(Object.is(drawFast.sharpe, drawFull.stats.sharpe));
      assert.ok(Object.is(drawFast.netSharpe, drawFull.stats.netSharpe));
      assert.notEqual(drawFast.sharpe, full.stats.sharpe);
      // the asset volatilities stay those of the real returns, known at t
      for (let i = 0; i < M; i++) assert.ok(Object.is(prep.invVol[i][300], assetInverseVol(x[i])[300]));
      // reused buffers leave no state behind
      assert.ok(Object.is(tiltBookSharpe(prep, { p, centre: 0.5 }, opts).sharpe, full.stats.sharpe));
    }
  }
});

test("validation: shapes, probabilities, holding period, costs and range", () => {
  const { x, p } = randomPanel(3, 100, 1);
  const prep = prepareBook(x);
  const opts = { event: "relative" as const, h: 1, costBp: 10 };
  assert.throws(() => tiltBook(prep, { p: p.slice(0, 2), centre: 0.5 }, opts));
  assert.throws(() => tiltBook(prep, { p: p.map((r) => r.slice(1)), centre: 0.5 }, opts));
  assert.throws(() => tiltBook(prep, { p, centre: new Float64Array(99) }, opts));
  assert.throws(() => tiltBook(prep, { p, centre: 0.5 }, { ...opts, h: 0 }));
  assert.throws(() => tiltBook(prep, { p, centre: 0.5 }, { ...opts, h: 1.5 }));
  assert.throws(() => tiltBook(prep, { p, centre: 0.5 }, { ...opts, costBp: -1 }));
  assert.throws(() => tiltBook(prep, { p, centre: 0.5 }, { ...opts, range: [50, 40] }));
  assert.throws(() => tiltBookSharpe(prep, { p, centre: 0.5, outcomes: x.slice(1) }, opts));
  assert.throws(() => prepareBook([new Float64Array(10), new Float64Array(11)]));
  assert.throws(() => prepareBook([]));
  // a score passed where a probability belongs is refused
  const bad = p.map((r) => Float64Array.from(r));
  bad[1][60] = 1.2;
  assert.throws(() => tiltBookSharpe(prep, { p: bad, centre: 0.5 }, opts), /outside \[0, 1\]/);
  bad[1][60] = -0.1;
  assert.throws(() => tiltBook(prep, { p: bad, centre: 0.5 }, opts), /outside \[0, 1\]/);
});

// ---------------------------------------------------------------- return statistics

test("Newey–West t: hand example", () => {
  // x = [1, −1, 2, 0, 3]: mean 1, deviations [0, −2, 1, −1, 2], γ0 = 10/5 = 2, γ1 = (0 − 2 − 1 − 2)/5 = −1.
  // Lag 0: t = 1/√(2/5). Lag 1: S = 2 + 2·(1/2)·(−1) = 1, t = 1/√(1/5) = √5.
  const xs = [1, -1, 2, 0, 3];
  assert.ok(Math.abs(neweyWestT(xs, 0) - 1 / Math.sqrt(0.4)) < 1e-12);
  assert.ok(Math.abs(neweyWestT(xs, 1) - Math.sqrt(5)) < 1e-12);
  assert.ok(Math.abs(neweyWestT([NaN, 1, -1, NaN, 2, 0, 3], 1) - Math.sqrt(5)) < 1e-12);
  assert.ok(Number.isNaN(neweyWestT(xs, 5)));
  assert.throws(() => neweyWestT(xs, -1));
});

test("max drawdown, moments and return statistics: hand examples", () => {
  // wealth 1.1, 0.88, 0.924, 0.8316, 1.08108: peak 1.1, trough 0.8316 → 1 − 0.8316/1.1 = 0.244
  assert.ok(Math.abs(maxDrawdown([0.1, -0.2, 0.05, -0.1, 0.3]) - 0.244) < 1e-12);
  assert.equal(maxDrawdown([0.01, 0.02]), 0);
  assert.ok(Number.isNaN(maxDrawdown([NaN])));
  // symmetric ±1: skew 0, kurtosis 1; [0, 0, 0, 3]: m2 = 27/16, m3 = 81/32, m4 = 1701/256 → skew 2/√3, kurtosis 7/3
  const m1 = moments([-1, 1, -1, 1]);
  assert.ok(Math.abs(m1.skew) < 1e-15 && Math.abs(m1.kurtosis - 1) < 1e-15);
  const m2 = moments([0, 0, 0, 3]);
  assert.ok(Math.abs(m2.skew - 2 / Math.sqrt(3)) < 1e-12);
  assert.ok(Math.abs(m2.kurtosis - 7 / 3) < 1e-12);
  const st = returnStats([0.01, NaN, 0.03, -0.01, 0.02], 0);
  assert.equal(st.n, 4);
  assert.ok(Math.abs(st.mean - 0.0125) < 1e-15);
  assert.ok(Math.abs(st.sd - sampleSd([0.01, 0.03, -0.01, 0.02])) < 1e-15);
  assert.ok(Math.abs(st.sharpe - (0.0125 / st.sd) * Math.sqrt(12)) < 1e-12);
});

// ---------------------------------------------------------------- deflated Sharpe ratio

test("PSR under normality is Φ(SR·√(n − 1)/√(1 + SR²/2))", () => {
  // SR = 0.1, n = 100: Φ(0.1·√99/√1.005) = Φ(0.992516…) = 0.839525…
  assert.ok(Math.abs(probabilisticSharpe(0.1, 0, 100, 0, 3) - 0.8395254) < 1e-6);
  assert.ok(Math.abs(probabilisticSharpe(0, 0, 100, 0, 3) - 0.5) < 1e-15);
  assert.ok(Number.isNaN(probabilisticSharpe(0.1, 0, 1, 0, 3)));
  // negative skew and fat tails lower the PSR of a positive Sharpe ratio
  assert.ok(probabilisticSharpe(0.1, 0, 100, -1, 6) < probabilisticSharpe(0.1, 0, 100, 0, 3));
});

test("DSR equals the PSR against 0 when N = 1 and falls as N grows", () => {
  const base = { sharpe: 0.15, n: 360, skew: -0.4, kurtosis: 4.5, sharpeVariance: 0.004 };
  const psr = probabilisticSharpe(0.15, 0, 360, -0.4, 4.5);
  assert.equal(expectedMaxNormal(1), 0);
  assert.equal(deflatedSharpe({ ...base, trials: 1 }), psr);
  let prev = psr;
  for (const N of [2, 3, 5, 10, 30, 100, 1000, 10000]) {
    const d = deflatedSharpe({ ...base, trials: N });
    assert.ok(d < prev, `N = ${N}: ${d} ≥ ${prev}`);
    prev = d;
  }
  // with no dispersion across trials there is nothing to deflate
  assert.equal(deflatedSharpe({ ...base, trials: 50, sharpeVariance: 0 }), psr);
  assert.ok(Number.isNaN(deflatedSharpe({ ...base, trials: 0 })));
  assert.ok(Number.isNaN(deflatedSharpe({ ...base, trials: 2.5 })));
  assert.ok(Number.isNaN(deflatedSharpe({ ...base, trials: 5, sharpeVariance: -1 })));
});

test("DSR: Bailey and López de Prado (2014) numerical example, by hand", () => {
  // N = 100 trials, V[SR] = 1/2 annualised over 250 days a year → 0.002 per day; the best trial's
  // annualised SR is 2.5 over T = 1250 days, skewness −3, kurtosis 10.
  //   E[max_100] = 0.42278·Φ⁻¹(0.99) + 0.57722·Φ⁻¹(1 − 1/(100e)) = 0.42278·2.32635 + 0.57722·2.68043 = 2.53060
  //   SR0 = √0.002 · 2.53060 = 0.044721 · 2.53060 = 0.113172 (paper: 0.1132)
  //   SR  = 2.5/√250 = 0.158114
  //   z   = (0.158114 − 0.113172)·√1249 / √(1 + 3·0.158114 + 9/4·0.025) = 0.044942·35.3412 / √1.530592 = 1.28382
  //   DSR = Φ(1.28382) = 0.90040 (paper: 0.9004)
  assert.ok(Math.abs(expectedMaxNormal(100) - 2.5306) < 1e-4);
  assert.ok(Math.abs(sharpeHurdle(100, 0.5 / 250) - 0.113172) < 1e-6);
  const dsr = deflatedSharpe({ sharpe: 2.5 / Math.sqrt(250), n: 1250, skew: -3, kurtosis: 10, trials: 100, sharpeVariance: 0.5 / 250 });
  assert.ok(Math.abs(dsr - 0.9004) < 5e-5, `dsr ${dsr}`);
});

test("expectedMaxNormal is close to the exact expected maximum for larger N", () => {
  // exact E[max_N] = ∫ x·N·φ(x)·Φ(x)^(N−1) dx by the trapezoid rule
  // (Φ accumulated on the same grid from −10)
  const phi = (v: number) => Math.exp((-v * v) / 2) / Math.sqrt(2 * Math.PI);
  const step = 1e-3;
  const grid: number[] = [];
  for (let v = -10; v <= 10 + 1e-12; v += step) grid.push(v);
  const cdf = new Float64Array(grid.length);
  for (let k = 1; k < grid.length; k++) cdf[k] = cdf[k - 1] + (step * (phi(grid[k - 1]) + phi(grid[k]))) / 2;
  for (const N of [10, 100, 1000]) {
    let e = 0;
    for (let k = 1; k < grid.length; k++) {
      const f = (j: number) => grid[j] * N * phi(grid[j]) * Math.pow(cdf[j], N - 1);
      e += (step * (f(k - 1) + f(k))) / 2;
    }
    const approx = expectedMaxNormal(N);
    assert.ok(Math.abs(approx / e - 1) < 0.03, `N = ${N}: ${approx} vs ${e}`);
  }
});

test("trialSharpeVariance: sample variance of the finite Sharpe ratios", () => {
  // [0.2, 0.4, NaN, 0.6]: mean 0.4, Σd² = 0.08, / 2 = 0.04
  assert.ok(Math.abs(trialSharpeVariance([0.2, 0.4, NaN, 0.6]) - 0.04) < 1e-15);
  assert.ok(Number.isNaN(trialSharpeVariance([0.3])));
  assert.equal(trialSharpeVariance([0.3, 0.3]), 0);
});

test("tiltBook reports DSR from annualised trial variance, and PSR for a single trial", () => {
  const { x, p } = randomPanel(6, 400, 41, 30);
  const prep = prepareBook(x);
  const months = Array.from({ length: 400 }, (_, k) => `${1970 + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`);
  const b: BookResult = tiltBook(prep, { p, centre: 0.5 }, { event: "relative", h: 1, costBp: 10, months, deflate: { trials: 20, sharpeVariance: 0.12, netSharpeVariance: 0.1 } });
  const s = b.stats;
  assert.equal(s.firstMonth, months[s.first]);
  assert.equal(s.lastMonth, months[399]);
  const sr = s.sharpe / Math.sqrt(12);
  assert.ok(Math.abs(s.dsr - deflatedSharpe({ sharpe: sr, n: s.n, skew: s.skew, kurtosis: s.kurtosis, trials: 20, sharpeVariance: 0.01 })) < 1e-15);
  assert.ok(Math.abs(s.psr - probabilisticSharpe(sr, 0, s.n, s.skew, s.kurtosis)) < 1e-15);
  const nsr = s.netSharpe / Math.sqrt(12);
  const net = returnStats(b.net, 3);
  assert.ok(Math.abs(s.netDsr - deflatedSharpe({ sharpe: nsr, n: net.n, skew: net.skew, kurtosis: net.kurtosis, trials: 20, sharpeVariance: 0.1 / 12 })) < 1e-15);
  // a single trial: the DSR is the PSR
  const one = tiltBook(prep, { p, centre: 0.5 }, { event: "relative", h: 1, costBp: 10, deflate: { trials: 1, sharpeVariance: 0.12 } });
  assert.equal(one.stats.dsr, one.stats.psr);
  assert.ok(Number.isNaN(one.stats.netDsr));
  const nd = tiltBook(prep, { p, centre: 0.5 }, { event: "relative", h: 1, costBp: 10 });
  assert.ok(Number.isNaN(nd.stats.dsr) && Number.isNaN(nd.stats.netDsr));
  assert.equal(nd.stats.firstMonth, null);
});

// ---------------------------------------------------------------- amendments A1 and A5

test("A1 gap: a formation at t earns t + 2 .. t + h + 1 (its trade is put on at the end of t + 1); gap 0 is the default", () => {
  const M = 5;
  const T = 400;
  const { x, p } = randomPanel(M, T, 31, 60);
  const prep = prepareBook(x);
  for (const event of ["relative", "directional"] as const) {
    for (const h of [1, 3]) {
      const base = tiltBook(prep, { p, centre: 0.5 }, { event, h, costBp: 10, keepWeights: true });
      assert.deepEqual([...tiltBook(prep, { p, centre: 0.5 }, { event, h, gap: 0, costBp: 10 }).net], [...base.net]);
      const g = tiltBook(prep, { p, centre: 0.5 }, { event, h, gap: 1, costBp: 10, keepWeights: true });
      // Unscaled return earned over s from the sleeves formed at s − 2 .. s − h − 1, each at (p − c − mean)·(1/σ) known at its formation.
      for (let s = 60 + h + 2; s < T; s++) {
        let u = 0;
        for (let j = 0; j < h; j++) {
          const f = s - 2 - j;
          let mean = 0;
          let n = 0;
          for (let i = 0; i < M; i++) {
            mean += p[i][f] - 0.5;
            n++;
          }
          mean = event === "relative" ? mean / n : 0;
          for (let i = 0; i < M; i++) u += ((p[i][f] - 0.5 - mean) * prep.invVol[i][f] * x[i][s]) / h;
        }
        assert.ok(Math.abs(g.unscaled[s] - u) < 1e-12, `${event} h=${h}: u(${s}) ${g.unscaled[s]} vs ${u}`);
      }
      // The first sleeve enters one month later, and the gap book never holds month t + 1's position of formation t.
      const firstLive = (b: BookResult) => b.turnover.findIndex((v) => Number.isFinite(v));
      assert.ok(firstLive(g) === firstLive(base) + 1 || firstLive(base) < 0, `${event} h=${h}: first live month ${firstLive(g)} vs ${firstLive(base)}`);
      assert.ok(Object.is(tiltBookSharpe(prep, { p, centre: 0.5 }, { event, h, gap: 1, costBp: 10 }).netSharpe, g.stats.netSharpe));
    }
  }
  assert.throws(() => tiltBook(prep, { p, centre: 0.5 }, { event: "relative", h: 1, gap: -1, costBp: 0 }), /bad gap/);
  // drawOutcomes with the gap shifts the month each formation earns: outcomes[t + 1 + g] = x[σ(t) + 1 + g].
  const map = drawMap({ direction: "forward", offset: 50 }, 100, 300);
  const o = drawOutcomes(prep, map, 100, 1).map((v) => Float64Array.from(v));
  for (let i = 0; i < M; i++) {
    assert.ok(Object.is(o[i][101], x[i][101]), "before the first permuted month");
    assert.ok(Object.is(o[i][102], x[i][152]));
  }
});

test("A5: a directional book centred on the climatology holds no constant long position; the matching buy-and-hold book does", () => {
  // iid returns with a positive drift (asset Sharpe about 0.6 a year) and a score with no information: p near clim > 0.5.
  const M = 6;
  const T = 480;
  const shares = { clim: 0, half: 0, bh: 0 };
  const reps = 40;
  for (let r = 0; r < reps; r++) {
    const g = normal(rng(500 + r));
    const x = Array.from({ length: M }, () => new Float64Array(T));
    for (let t = 0; t < T; t++) {
      const f = g();
      for (let i = 0; i < M; i++) x[i][t] = 0.005 + 0.03 * (0.55 * f + 0.835 * g());
    }
    const clim = Float64Array.from({ length: T }, (_, t) => (t < 120 ? NaN : 0.57));
    const p = Array.from({ length: M }, () => Float64Array.from({ length: T }, (_, t) => (t < 120 ? NaN : Math.min(0.95, Math.max(0.05, 0.57 + 0.03 * g())))));
    const prep = prepareBook(x);
    const opts = { event: "directional" as const, h: 1, costBp: 10 };
    const centred = tiltBook(prep, { p, centre: clim }, opts).stats;
    const half = tiltBook(prep, { p, centre: 0.5 }, opts).stats;
    const bh = tiltBook(prep, buyAndHoldInput(p), opts);
    if (centred.sharpe > 0) shares.clim++; // gross: random tilts trade every month, so its costs alone make the net negative
    if (half.netSharpe > 0) shares.half++;
    if (bh.stats.netSharpe > 0) shares.bh++;
    // The buy-and-hold book is long every member with a forecast, each at its inverse volatility.
    if (r === 0) {
      const b = tiltBook(prep, buyAndHoldInput(p), { ...opts, keepWeights: true });
      const t = 300;
      for (let i = 0; i < M; i++) assert.ok(Math.abs(b.weights![i][t] - b.scale[t] * prep.invVol[i][t]) < 1e-12);
      assert.ok(Number.isNaN(buyAndHoldInput(p).p[0][50]) && buyAndHoldInput(p).p[0][200] === 1);
    }
  }
  assert.ok(shares.half >= 0.85 * reps, `centred on 0.5, a null directional book has net Sharpe > 0 in ${shares.half}/${reps}`);
  assert.ok(shares.bh >= 0.85 * reps, `the buy-and-hold book: ${shares.bh}/${reps}`);
  assert.ok(shares.clim <= 0.7 * reps && shares.clim >= 0.3 * reps, `centred on clim, gross Sharpe > 0 in ${shares.clim}/${reps}`);
});

// ---------------------------------------------------------------- A27: the book's scale lag

test("A27 scaleLag: the book scale at t uses the unscaled returns through t − L only (k with lag L at t is k with lag 0 at t − L); 0 is the default and changes nothing", () => {
  const { x, p } = randomPanel(6, 300, 41, 20);
  const prep = prepareBook(x);
  const opts = { event: "relative" as const, h: 3, gap: 2, costBp: 20 };
  const base = tiltBook(prep, { p, centre: 0.5 }, opts);
  const zero = tiltBook(prep, { p, centre: 0.5 }, { ...opts, scaleLag: 0 });
  assert.deepEqual([...zero.scale], [...base.scale]);
  assert.deepEqual([...zero.net], [...base.net]);
  const L = 2;
  const lagged = tiltBook(prep, { p, centre: 0.5 }, { ...opts, scaleLag: L });
  assert.deepEqual([...lagged.unscaled], [...base.unscaled], "the unscaled book does not depend on the scale");
  for (let t = 0; t < 300; t++) {
    const want = t - L < 0 ? NaN : base.scale[t - L];
    assert.ok(Object.is(lagged.scale[t], want) || lagged.scale[t] === want, `t ${t}`);
  }
  // Perturbing the book's last two months of returns leaves the scale at the trade unchanged (planted look-ahead check).
  const t0 = 200;
  const y = x.map((r) => Float64Array.from(r));
  for (const r of y) for (const k of [t0 - 1, t0]) r[k] *= 5;
  const pert = tiltBook(prepareBook(x), { p, centre: 0.5, outcomes: y }, { ...opts, scaleLag: L });
  assert.equal(pert.scale[t0], lagged.scale[t0]);
  assert.notEqual(tiltBook(prepareBook(x), { p, centre: 0.5, outcomes: y }, opts).scale[t0], base.scale[t0], "without the lag the same change moves k(t)");
  assert.throws(() => tiltBook(prep, { p, centre: 0.5 }, { ...opts, scaleLag: -1 }), /bad scale lag/);
});
