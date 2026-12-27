// Stage 3's arithmetic (lib/v2/lab/confirm.ts; amendments A33 (b) to (d), A36):
// each function against hand figures or an independent computation. Synthetic only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { holm } from "../../regime/evaluate.ts";
import { monthRange } from "../../regime/months.ts";
import { bookLines, calibrationLine, centreAndTail, codePointOrder, equalCountBins, holmRows, nullPassRates, sameSign, scoredPairs, slopeOf, type ScoredPair } from "./confirm.ts";
import { forecastSC } from "./diagnostics.ts";
import { forecast, standardise } from "./forecast.ts";
import { evaluateForecast } from "./metrics.ts";
import { prepareBook, tiltBook } from "./portfolio.ts";

const near = (a: number, b: number, tol = 1e-12) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} is not ${b}`);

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

/** A synthetic relative forecast on N members and T months with some missing returns. */
function sample(seed: number, N = 8, T = 260) {
  const u = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  const months = monthRange("1970-01", monthRange("1970-01", "2100-01")[T - 1]);
  const excess = Array.from({ length: N }, (_, i) => Float64Array.from({ length: T }, (_, t) => (t < 7 * i || u() < 0.03 ? NaN : 0.01 * (i - N / 2) * 0.2 + 0.04 * normal())));
  const scores = excess.map((x) => Float64Array.from({ length: T }, (_, t) => (t < 12 ? NaN : x.slice(t - 11, t + 1).reduce((a, b) => a + b, 0))));
  const spec = { event: "relative" as const, h: 1 };
  const fc = forecast(scores, excess, spec, months);
  const ids = Array.from({ length: N }, (_, i) => `m${N - i}`);
  return { months, excess, fc, ids, T, z: standardise(scores) };
}

test("Holm: the bars 0.0125, 0.0167, 0.025 and 0.05, p' = 2p or p, no p counts as 1, the first failure stops it", () => {
  const rows = holmRows([
    { entry: 1, p: 0.005, multiplier: 2 },
    { entry: 2, p: null, multiplier: 2 },
    { entry: 3, p: 0.02, multiplier: 2 },
    { entry: 5, p: 0.012, multiplier: 1 },
  ]);
  assert.deepEqual(rows.map((r) => r.pPrime), [0.01, 1, 0.04, 0.012]);
  assert.deepEqual(rows.map((r) => r.rank), [1, 4, 3, 2]);
  assert.deepEqual(rows.map((r) => r.bar), [0.0125, 0.05, 0.025, 0.05 / 3]);
  assert.deepEqual(rows.map((r) => r.rejected), [true, false, false, true]);
  // A later entry under its own bar is not rejected once an earlier one failed.
  const stop = holmRows([
    { entry: 1, p: 0.02, multiplier: 1 },
    { entry: 2, p: 0.021, multiplier: 1 },
    { entry: 3, p: 0.022, multiplier: 1 },
    { entry: 5, p: 0.04, multiplier: 1 },
  ]);
  assert.deepEqual(stop.map((r) => r.rejected), [false, false, false, false]);
  assert.ok(stop[2].pPrime <= stop[2].bar && stop[3].pPrime <= stop[3].bar);
  // At its bar an entry passes; just above, it does not.
  const at = (p: number) => holmRows([{ entry: 1, p, multiplier: 1 }, { entry: 2, p: 1, multiplier: 1 }, { entry: 3, p: 1, multiplier: 1 }, { entry: 5, p: 1, multiplier: 1 }])[0].rejected;
  assert.equal(at(0.0125), true);
  assert.equal(at(0.0125001), false);
  // Capped at 1, and ties keep the entries' order.
  assert.deepEqual(holmRows([{ entry: 1, p: 0.7, multiplier: 2 }, { entry: 2, p: 1, multiplier: 1 }]).map((r) => [r.pPrime, r.rank]), [[1, 1], [1, 2]]);
  for (const bad of [0, -0.1, 1.2]) assert.throws(() => holmRows([{ entry: 1, p: bad, multiplier: 1 }]), /has p/);
  assert.throws(() => holmRows([{ entry: 1, p: 0.1, multiplier: 1 }, { entry: 1, p: 0.1, multiplier: 1 }]), /appears twice/);
});

test("Holm agrees with v1's adjusted p values on random lists: the same adjusted p, and rejected exactly when it is at most 0.05", () => {
  const u = rng(5);
  let rejected = 0;
  for (let k = 0; k < 3000; k++) {
    const m = 1 + Math.floor(5 * u());
    const p = Array.from({ length: m }, () => (u() < 0.1 ? null : Math.max(1e-6, u() ** 4)));
    const rows = holmRows(p.map((x, i) => ({ entry: i, p: x, multiplier: 1 as const })));
    const adjusted = holm(p.map((x) => x ?? NaN));
    rows.forEach((r, i) => {
      near(r.adjusted, adjusted[i]);
      assert.equal(r.rejected, adjusted[i] <= 0.05);
      rejected += Number(r.rejected);
    });
  }
  assert.ok(rejected > 500);
});

test("the same-sign rule: a slope that is 0, missing or not finite has no sign", () => {
  assert.equal(sameSign(0.05, 0.001), true);
  assert.equal(sameSign(-0.05, -0.001), true);
  assert.equal(sameSign(0.05, 1e-320), true);
  for (const [a, b] of [[0.05, -0.001], [0.05, 0], [0, 0.05], [0.05, null], [null, 0.05], [0.05, NaN], [0.05, Infinity]] as const) assert.equal(sameSign(a, b), false, `${a} ${b}`);
});

test("scored pairs are the ones evaluateForecast scores, by month then member id in code-point order; the calibration line is forecastSC's", () => {
  const { fc, ids, T, months } = sample(11);
  const from = 20;
  const pairs = scoredPairs(fc, ids, from);
  const m = evaluateForecast(fc, { from });
  assert.equal(pairs.length, m.n);
  for (let k = 1; k < pairs.length; k++) assert.ok(pairs[k].t > pairs[k - 1].t || (pairs[k].t === pairs[k - 1].t && codePointOrder(pairs[k].id, pairs[k - 1].id) > 0));
  const line = calibrationLine(pairs);
  assert.equal(line.months, m.months);
  near(line.deltaBrier, m.climBrier - m.brier);
  // Brier(c) - Brier(p) = 2C - S, whatever the forecasts.
  near(line.deltaBrier, 2 * line.C - line.S);
  const sc = forecastSC(fc, from);
  assert.equal(line.n, sc.n);
  near(line.S, sc.S);
  near(line.C, sc.C);
  const mean = pairs.reduce((a, q) => a + q.p, 0) / pairs.length;
  const V = pairs.reduce((a, q) => a + (q.p - mean) ** 2, 0) / pairs.length;
  near(line.varianceP, V);
  near(line.kWf, (line.deltaBrier + V) / (2 * V));
  near(line.seIndependent, 0.5 / Math.sqrt(line.n * line.S));
  near(line.seMonths, 0.5 / Math.sqrt(line.months * line.S));
  assert.equal(months.length, T);
  // Astral characters sort by code point, after every BMP character.
  assert.ok(codePointOrder("\u{1F600}", "\uFFFD") > 0);
  assert.ok("\u{1F600}" < "\uFFFD");
  const none = calibrationLine([]);
  assert.ok(Number.isNaN(none.CoverS) && Number.isNaN(none.kWf) && none.n === 0);
});

test("equal-count bins hold ranks floor((j-1)N/10)+1 to floor(jN/10), ties by month and then id; centre and tail split at ceil(0.9N)", () => {
  const q = (t: number, id: string, p: number, y = 0, c = 0.5): ScoredPair => ({ t, id, p, y, c });
  // 13 pairs: bins of 1, 1, 1, 2, 1, 1, 2, 1, 1, 2.
  const thirteen = Array.from({ length: 13 }, (_, k) => q(k, "a", (13 - k) / 100, k % 2));
  const bins = equalCountBins(thirteen);
  assert.deepEqual(bins.map((b) => b.n), [1, 1, 1, 2, 1, 1, 2, 1, 1, 2]);
  near(bins[0].meanP, 0.01);
  near(bins[9].meanP, (0.12 + 0.13) / 2);
  assert.equal(bins[0].meanY, 0);
  // Every p tied: the order is month, then id, whatever order they come in.
  const tied = [q(2, "a", 0.5, 1), q(1, "b", 0.5, 0), q(1, "a", 0.5, 1), q(3, "a", 0.5, 0)];
  assert.deepEqual(equalCountBins(tied, 4).map((b) => b.meanY), [1, 0, 1, 0]);
  assert.deepEqual(equalCountBins([...tied].reverse(), 4).map((b) => b.meanY), [1, 0, 1, 0]);
  // 11 pairs: the centre holds ceil(9.9) = 10, the tail the furthest from c.
  const eleven = Array.from({ length: 11 }, (_, k) => q(k, "a", 0.5 + (k + 1) / 100, 1));
  const { centre, tail } = centreAndTail(eleven);
  assert.deepEqual([centre.n, tail.n], [10, 1]);
  near(tail.S, 0.11 ** 2);
  near(centre.CoverS, slopeOf(eleven.slice(0, 10)).CoverS);
  // 10 pairs: ceil(9) = 9 exactly, not 10 from rounding.
  assert.deepEqual([centreAndTail(eleven.slice(0, 10)).centre.n, centreAndTail(eleven.slice(0, 10)).tail.n], [9, 1]);
});

test("the book's lines: twice the cost, drift trades and the largest month, each against a direct computation", () => {
  const { fc, excess, ids, months, T } = sample(23);
  const range: [number, number] = [30, T - 1];
  const book = tiltBook(prepareBook(excess), { p: fc.p, centre: fc.clim }, { event: "relative", h: 1, costBp: 20, range, months, keepWeights: true });
  const lines = bookLines({ book, excess, ids, months, range });
  const live = months.flatMap((_, s) => (s >= range[0] && Number.isFinite(book.gross[s]) ? [s] : []));
  const sharpe = (xs: number[]) => {
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    return (m / Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1))) * Math.sqrt(12);
  };
  near(lines.netSharpeTwiceCost, sharpe(live.map((s) => book.gross[s] - 2 * 0.002 * book.turnover[s - 1])), 1e-9);
  const W = book.weights!;
  const x = (i: number, s: number) => (Number.isFinite(excess[i][s]) ? excess[i][s] : 0);
  const drift = (t: number) => W.reduce((a, w, i) => a + Math.abs(w[t] - (t && W.some((v) => v[t - 1] !== 0) ? (w[t - 1] * (1 + x(i, t))) / (1 + (Number.isFinite(book.gross[t]) ? book.gross[t] : 0)) : 0)), 0);
  near(lines.netSharpeWithDrift, sharpe(live.map((s) => book.gross[s] - 0.002 * drift(s - 1))), 1e-9);
  assert.equal(lines.driftNote, null);
  const s = live.reduce((a, b) => (Math.abs(book.gross[b]) > Math.abs(book.gross[a]) ? b : a));
  const part = W.map((w, i) => Math.abs(w[s - 1] * x(i, s)));
  const top = lines.largestMonth!;
  assert.equal(top.month, months[s]);
  assert.equal(top.member, ids[part.indexOf(Math.max(...part))]);
  near(top.netSharpeWithoutMonth, sharpe(live.filter((k) => k !== s).map((k) => book.net[k])), 1e-9);
  assert.throws(() => bookLines({ book: { ...book, weights: null }, excess, ids, months, range }), /without keepWeights/);
});

test("the null pass rates are A33 (b)'s: 2%, 4%, 8% and 10% at p' = 2p and 4%, 8%, 14% and 17% raw at 0.01; nominal without correlation; a simulation agrees", () => {
  const rho = [0.3, 0.5, 0.7, 0.8];
  const at = nullPassRates(31 / 740, rho, [0.05, 0.01]);
  assert.deepEqual(rho.map((r) => Math.round(100 * at.find((x) => x.rho === r && x.level === 0.01)!.doubled)), [2, 4, 8, 10]);
  assert.deepEqual(rho.map((r) => Math.round(100 * at.find((x) => x.rho === r && x.level === 0.01)!.raw)), [4, 8, 14, 17]);
  const zero = nullPassRates(31 / 740, [0], [0.05, 0.01]);
  near(zero[0].raw, 0.05, 1e-7);
  near(zero[0].doubled, 0.025, 1e-7);
  const u = rng(3);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  let kept = 0;
  let pass = 0;
  for (let k = 0; k < 1_500_000; k++) {
    const a = normal();
    if (a < 1.7294) continue;
    kept++;
    if (0.5 * a + Math.sqrt(0.75) * normal() >= 1.6449) pass++;
  }
  const want = at.find((x) => x.rho === 0.5 && x.level === 0.05)!.raw;
  assert.ok(Math.abs(pass / kept - want) < 0.01, `${pass / kept} against ${want}`);
});
