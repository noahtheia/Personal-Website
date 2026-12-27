// Tests of A33 (e)'s pure diagnostics (lib/v2/lab/diagnostics.ts): the net
// Sharpe with a month left out, the largest month and its member (ties), the
// identity Σ Ŵ·x = g on a real tilt book, the books' series, S and C against
// the Brier scores, the correlations over common months, and the field
// comparison. Synthetic arrays only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { monthRange } from "../../regime/months.ts";
import {
  annualSharpe,
  bookSeries,
  contributions,
  fieldMismatches,
  forecastSC,
  grossFromWeights,
  grossIdentity,
  largestAbs,
  meanSdFinite,
  pearsonByMonth,
  sharpeOver,
  statsBounds,
  topContributor,
} from "./diagnostics.ts";
import { forecast } from "./forecast.ts";
import { evaluateForecast } from "./metrics.ts";
import { prepareBook, returnStats, tiltBook } from "./portfolio.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// explore.ts's tolerance (sameNumber), written out so this pure module's tests need no script.
const same = (a: number, b: number) => (Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) <= 1e-10 * Math.max(1, Math.abs(a));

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

function normals(seed: number, n: number, sd: number): Float64Array {
  const u = rng(seed);
  return Float64Array.from({ length: n }, () => sd * Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()));
}

test("statsBounds clips the range to the calendar as tiltBook does", () => {
  assert.deepEqual(statsBounds(10, [3, 20]), [3, 9]);
  assert.deepEqual(statsBounds(10, [-2, 4]), [0, 4]);
  assert.deepEqual(statsBounds(10, undefined), [0, 9]);
});

test("the local mean, sd and Sharpe are portfolio.ts's (bit for bit), and leaving a month out is not setting it to 0", () => {
  const xs = normals(7, 240, 0.03);
  for (const k of [5, 17, 100]) xs[k] = NaN;
  const r = returnStats(xs, 3, [10, 230]);
  const m = meanSdFinite(xs, 10, 230);
  assert.equal(m.n, r.n);
  assert.equal(m.mean, r.mean);
  assert.equal(m.sd, r.sd);
  assert.equal(annualSharpe(m), r.sharpe);
  assert.equal(sharpeOver(xs, 10, 230).sharpe, r.sharpe);
  // Left out of the sample: the same as the series without that element (same sums in the same order).
  const skip = 120;
  const without = Float64Array.from([...xs.slice(0, skip), ...xs.slice(skip + 1)]);
  const r2 = returnStats(without, 3, [10, 229]);
  const s = sharpeOver(xs, 10, 230, skip);
  assert.equal(s.n, r.n - 1);
  assert.equal(s.sharpe, r2.sharpe);
  // Not the same as setting it to 0 (that keeps it in the count).
  const zeroed = Float64Array.from(xs);
  zeroed[skip] = 0.5;
  const big = sharpeOver(zeroed, 10, 230, skip);
  assert.equal(big.sharpe, s.sharpe, "the skipped month's value does not matter");
  zeroed[skip] = 0;
  assert.notEqual(sharpeOver(zeroed, 10, 230).sharpe, s.sharpe);
  // A skipped NaN month changes nothing; fewer than 2 values or no spread give NaN.
  assert.equal(sharpeOver(xs, 10, 230, 17).sharpe, r.sharpe);
  assert.ok(Number.isNaN(sharpeOver(Float64Array.of(0.01, 0.02), 0, 1, 0).sharpe));
  assert.ok(Number.isNaN(sharpeOver(Float64Array.of(0.01, 0.01, 0.01), 0, 2).sharpe));
});

test("the largest month: the largest absolute finite value in range, the earliest on a tie", () => {
  const g = Float64Array.of(NaN, 0.02, -0.07, 0.05, 0.07, NaN, -0.03);
  assert.equal(largestAbs(g, 0, 6), 2, "−0.07 and 0.07 tie: the earlier month");
  assert.equal(largestAbs(g, 3, 6), 4);
  assert.equal(largestAbs(g, 5, 6), 6);
  assert.equal(largestAbs(g, 5, 5), -1, "no finite value");
  assert.equal(largestAbs(g, -3, 99), 2, "bounds are clipped");
  assert.equal(largestAbs(Float64Array.of(0, 0, 0), 0, 2), 0);
});

test("the member behind a month: |Ŵ_i(t − 1)·x_i(t)| over held members, a missing return counting 0, the earliest member on a tie", () => {
  // weights[i][t]: held after the trade at the end of t; x[i][s]: return over s.
  const W = [Float64Array.of(0.5, 0), Float64Array.of(-0.25, 0), Float64Array.of(0, 0), Float64Array.of(2, 0)];
  const x = [Float64Array.of(0, 0.1), Float64Array.of(0, -0.2), Float64Array.of(0, 9), Float64Array.of(0, NaN)];
  const c = contributions(W, x, 1);
  assert.deepEqual(
    c.map((v) => v.member),
    [0, 1, 3],
    "member 2 holds nothing (its return does not count)",
  );
  assert.deepEqual(
    c.map((v) => v.contribution),
    [0.05, 0.05, 0],
  );
  assert.ok(Number.isNaN(c[2].x), "the missing return is reported as missing, its contribution 0");
  const top = topContributor(W, x, 1)!;
  assert.equal(top.member, 0, "0.05 and 0.05 tie: the earlier member");
  assert.equal(top.weight, 0.5);
  assert.equal(grossFromWeights(W, x, 1), 0.1);
  assert.equal(topContributor([Float64Array.of(0, 0.7)], [Float64Array.of(0, 1)], 1), null, "a weight held after month 1's trade does not earn month 1");
  assert.throws(() => contributions(W, x, 0), /bad return month/);
  assert.throws(() => contributions(W, x.slice(1), 1), /weight rows/);
});

function book(seed: number, missing: boolean) {
  const T = 300;
  const M = 6;
  const excess = Array.from({ length: M }, (_, i) => normals(seed + i, T, 0.05));
  if (missing) {
    excess[2][150] = NaN;
    excess[4][200] = NaN;
    excess[4][201] = NaN;
  }
  const u = rng(seed + 99);
  const p = Array.from({ length: M }, () => Float64Array.from({ length: T }, (_, t) => (t < 40 ? NaN : 0.3 + 0.4 * u())));
  const prep = prepareBook(excess);
  const opts = { event: "relative" as const, h: 3, gap: 1, costBp: 20, range: [60, T - 1] as const };
  const b = tiltBook(prep, { p, centre: 0.5 }, { ...opts, keepWeights: true });
  return { excess, prep, p, opts, b, T };
}

test("Σ_i Ŵ_i(t − 1)·x_i(t) reproduces the tilt book's gross return at every return month (missing returns counting 0); a changed return is detected", () => {
  for (const missing of [false, true]) {
    const { excess, b, opts, T } = book(11, missing);
    const [a, z] = statsBounds(T, opts.range);
    const id = grossIdentity(b, excess, a, z, same);
    assert.equal(id.months, b.stats.n);
    assert.ok(id.reproduces, JSON.stringify(id.differing.slice(0, 3)));
    assert.ok(id.maxAbsDiff < 1e-15, String(id.maxAbsDiff));
    if (missing) assert.ok(b.stats.missingReturns > 0, "the book held a member whose return was missing");
    const s = largestAbs(b.gross, a, z);
    const altered = { gross: Float64Array.from(b.gross), weights: b.weights };
    altered.gross[s] += 1e-6;
    const bad = grossIdentity(altered, excess, a, z, same);
    assert.equal(bad.reproduces, false);
    assert.deepEqual(
      bad.differing.map((d) => d.s),
      [s],
    );
  }
  const { excess, prep, p, opts } = book(3, false);
  assert.throws(() => grossIdentity(tiltBook(prep, { p, centre: 0.5 }, opts), excess, 60, 299, same), /keepWeights/);
});

test("the series: one row per book month with g(s), n(s) and τ(s − 1), reproducing the book's statistics", () => {
  const { b, opts, T } = book(5, true);
  const [a, z] = statsBounds(T, opts.range);
  const rows = bookSeries(b, a, z);
  assert.equal(rows.length, b.stats.n);
  assert.equal(rows[0].s, b.stats.first);
  assert.equal(rows[rows.length - 1].s, b.stats.last);
  for (const r of rows) {
    assert.equal(r.gross, b.gross[r.s]);
    assert.equal(r.net, b.net[r.s]);
    assert.equal(r.turnover, b.turnover[r.s - 1], "the trade at the end of s − 1, whose cost month s pays");
    assert.ok(same(r.net, r.gross - (opts.costBp / 1e4) * r.turnover));
  }
  const mean = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
  assert.ok(same(mean(rows.map((r) => r.turnover)), b.stats.meanTurnover));
  assert.ok(same(mean(rows.map((r) => r.gross)), b.stats.mean));
  assert.equal(sharpeOver(b.net, a, z).sharpe, b.stats.netSharpe, "the net Sharpe over the range is BookStats.netSharpe");
});

test("S and C cover exactly the pairs evaluateForecast scores, and climBrier − brier = 2C − S", () => {
  const T = 360;
  const M = 8;
  const excess = Array.from({ length: M }, (_, i) => normals(40 + i, T, 0.04));
  excess[3][200] = NaN;
  const scores = excess.map((x) => Float64Array.from(x, (_, t) => (t < 12 ? NaN : x[t - 1] + x[t - 2] + 0.01 * Math.sin(t))));
  const months = monthRange("1964-01", "2200-01").slice(0, T);
  for (const spec of [
    { event: "relative" as const, h: 3, gap: 1, crossSectional: true },
    { event: "directional" as const, h: 1, gap: 0, crossSectional: false },
  ]) {
    const fc = forecast(scores, excess, spec, months);
    for (const from of [0, 150, 300]) {
      const fm = evaluateForecast(fc, { from });
      const sc = forecastSC(fc, from);
      assert.equal(sc.n, fm.n);
      assert.ok(fm.n > 0);
      assert.ok(same(fm.climBrier - fm.brier, 2 * sc.C - sc.S), `${fm.climBrier - fm.brier} vs ${2 * sc.C - sc.S}`);
      // A direct computation of the same means.
      let n = 0;
      let S = 0;
      let C = 0;
      for (let t = from; t < T; t++) {
        const c = Math.min(fc.clip[1], Math.max(fc.clip[0], fc.clim[t]));
        for (let i = 0; i < M; i++) {
          if (!Number.isFinite(fc.p[i][t]) || !Number.isFinite(fc.y[i][t])) continue;
          n++;
          S += (fc.p[i][t] - c) ** 2;
          C += (fc.p[i][t] - c) * (fc.y[i][t] - c);
        }
      }
      assert.equal(sc.n, n);
      assert.ok(same(sc.S, S / n) && same(sc.C, C / n));
      assert.ok(same(sc.ratio, sc.C / sc.S));
    }
  }
  const none = forecastSC({ p: [Float64Array.of(NaN)], y: [Float64Array.of(1)], clim: Float64Array.of(0.5), clip: [0.05, 0.95] }, 0);
  assert.equal(none.n, 0);
  assert.ok(Number.isNaN(none.S) && Number.isNaN(none.C) && Number.isNaN(none.ratio));
});

test("correlations over common months, matched by label: only months where both are finite count", () => {
  const a = [
    { month: "2000-01", value: 1 },
    { month: "2000-02", value: 2 },
    { month: "2000-03", value: 3 },
    { month: "2000-04", value: 4 },
    { month: "2000-05", value: NaN },
  ];
  const b = [
    { month: "2000-02", value: 4 },
    { month: "2000-03", value: 6 },
    { month: "2000-04", value: 8 },
    { month: "2000-05", value: 1 },
    { month: "2000-06", value: 3 },
  ];
  const r = pearsonByMonth(a, b);
  assert.equal(r.n, 3);
  assert.equal(r.first, "2000-02");
  assert.equal(r.last, "2000-04");
  assert.ok(same(r.r, 1));
  const neg = pearsonByMonth(a, b.map((x) => ({ ...x, value: -x.value })));
  assert.ok(same(neg.r, -1));
  // A known value: x = 1..5, y = (2, 1, 4, 3, 5) gives r = 0.8.
  const x5 = [1, 2, 3, 4, 5].map((v, k) => ({ month: `2001-0${k + 1}`, value: v }));
  const y5 = [2, 1, 4, 3, 5].map((v, k) => ({ month: `2001-0${k + 1}`, value: v }));
  assert.ok(same(pearsonByMonth(x5, y5).r, 0.8));
  assert.ok(same(pearsonByMonth(y5, x5).r, 0.8), "symmetric");
  assert.ok(Number.isNaN(pearsonByMonth(a.slice(0, 1), b).r), "fewer than 2 common months");
  assert.equal(pearsonByMonth(a.slice(0, 1), b).n, 0);
  const flat = b.map((x) => ({ ...x, value: 1 }));
  assert.ok(Number.isNaN(pearsonByMonth(a, flat).r), "no spread");
  assert.throws(() => pearsonByMonth([...a, a[0]], b), /twice/);
});

test("the field comparison: numbers within the tolerance (NaN equals NaN), everything else exactly, every key of either side", () => {
  const a = { n: 3, x: 0.1, y: NaN, m: "1990-01", z: null, arr: [1, 2], t: Float64Array.of(1, 2), o: { p: 1 } };
  assert.deepEqual(fieldMismatches(a, { ...a, x: 0.1 + 1e-12, t: Float64Array.of(1, 2) }, same), []);
  assert.deepEqual(fieldMismatches(a, { ...a, x: 0.1 + 1e-6 }, same), ["x"]);
  assert.deepEqual(fieldMismatches(a, { ...a, y: 0 }, same), ["y"]);
  assert.deepEqual(fieldMismatches(a, { ...a, m: "1990-02" }, same), ["m"]);
  assert.deepEqual(fieldMismatches(a, { ...a, z: 0 }, same), ["z"]);
  assert.deepEqual(fieldMismatches(a, { ...a, arr: [1, 3] }, same), ["arr[1]"]);
  assert.deepEqual(fieldMismatches(a, { ...a, arr: [1] }, same), ["arr.length"]);
  assert.deepEqual(fieldMismatches(a, { ...a, t: Float64Array.of(1, 3) }, same), ["t[1]"]);
  assert.deepEqual(fieldMismatches(a, { ...a, o: { p: 1, q: 2 } }, same), ["o.q"]);
  const { n: _n, ...short } = a;
  assert.deepEqual(fieldMismatches(a, short, same), ["n"]);
});

test("static guard: the diagnostics module is pure (no I/O, no panels, no quarantine)", () => {
  const src = readFileSync(path.join(HERE, "diagnostics.ts"), "utf8");
  const imports = src.split("\n").filter((l) => l.startsWith("import "));
  for (const l of imports) assert.match(l, /from "\.\/(portfolio|forecast)\.ts";$|from "\.\.\/types\.ts";$/, l);
  assert.doesNotMatch(src, /node:|readFileSync|writeFileSync/);
});
