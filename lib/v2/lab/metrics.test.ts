// Tests of the v2 accuracy metrics (lib/v2/lab/metrics.ts). Synthetic data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { forecast } from "./forecast.ts";
import type { Forecast } from "./forecast.ts";
import { BINS, binOf, evaluateForecast, logLoss, murphy, skill, spearman, spearmanWorkspace } from "./metrics.ts";

function uniforms(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const close = (a: number, b: number, tol = 1e-12) => Math.abs(a - b) <= tol;

test("bins: ten equal-width bins on [0, 1]; 1 falls in the last", () => {
  assert.equal(BINS, 10);
  assert.deepEqual([0, 0.05, 0.1, 0.3, 0.7, 0.95, 0.9999, 1].map((p) => binOf(p)), [0, 0, 1, 3, 7, 9, 9, 9]);
});

test("log loss and skill", () => {
  assert.ok(close(logLoss(0.8, 1), -Math.log(0.8)));
  assert.ok(close(logLoss(0.8, 0), -Math.log(0.2)));
  assert.ok(Number.isFinite(logLoss(0, 1)));
  assert.ok(close(skill(0.2, 0.25), 0.2));
  assert.ok(Number.isNaN(skill(0.1, 0)));
});

test("Murphy identity: Brier = reliability − resolution + uncertainty (+ the within-bin terms, which vanish for one forecast value per bin)", () => {
  const u = uniforms(3);
  // Discrete forecasts at the bin centres: the classic identity holds exactly.
  const n = 5000;
  const pd = new Float64Array(n);
  const yd = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    pd[k] = (Math.floor(u() * 10) + 0.5) / 10;
    yd[k] = u() < pd[k] * 0.8 + 0.1 ? 1 : 0;
  }
  const d = murphy(pd, yd);
  assert.ok(close(d.withinBinVariance, 0) && close(d.withinBinCovariance, 0));
  assert.ok(close(d.brier, d.reliability - d.resolution + d.uncertainty), `${d.brier} vs ${d.reliability - d.resolution + d.uncertainty}`);
  assert.ok(d.reliability > 0 && d.resolution > 0);
  // Continuous forecasts: exact with the within-bin terms (Stephenson et al. 2008).
  const pc = new Float64Array(n);
  const yc = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    pc[k] = 0.05 + 0.9 * u();
    yc[k] = u() < pc[k] ? 1 : 0;
  }
  pc[7] = NaN; // ignored pair
  const c = murphy(pc, yc);
  assert.equal(c.n, n - 1);
  assert.ok(close(c.brier, c.reliability - c.resolution + c.uncertainty + c.withinBinVariance - 2 * c.withinBinCovariance));
  // Calibrated by construction: reliability is small, the table tracks the diagonal.
  assert.ok(c.reliability < 0.002);
  for (const bin of c.table) if (bin.n > 300) assert.ok(Math.abs(bin.meanP - bin.freq) < 0.08);
  // Uncertainty is the base rate's variance.
  assert.ok(close(c.uncertainty, c.baseRate * (1 - c.baseRate)));
});

test("reliability table: edges, counts, mean forecast and observed frequency per bin; empty bins are NaN", () => {
  const p = [0.12, 0.18, 0.15, 0.62, 0.66, 0.95];
  const y = [0, 1, 0, 1, 1, 1];
  const m = murphy(p, y);
  assert.equal(m.table.length, 10);
  assert.deepEqual([m.table[1].lo, m.table[1].hi], [0.1, 0.2]);
  assert.equal(m.table[1].n, 3);
  assert.ok(close(m.table[1].meanP, 0.15) && close(m.table[1].freq, 1 / 3));
  assert.equal(m.table[6].n, 2);
  assert.ok(close(m.table[6].meanP, 0.64) && m.table[6].freq === 1);
  assert.equal(m.table[9].n, 1);
  assert.equal(m.table[0].n, 0);
  assert.ok(Number.isNaN(m.table[0].meanP) && Number.isNaN(m.table[0].freq));
  assert.ok(close(m.brier, (0.12 ** 2 + 0.82 ** 2 + 0.15 ** 2 + 0.38 ** 2 + 0.34 ** 2 + 0.05 ** 2) / 6));
  const empty = murphy([NaN], [1]);
  assert.equal(empty.n, 0);
  assert.ok(Number.isNaN(empty.brier));
});

test("Spearman: monotone ±1, average ranks for ties, NaN below three pairs or without spread", () => {
  assert.ok(close(spearman([1, 2, 3, 4], [10, 20, 35, 100]), 1));
  assert.ok(close(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1));
  // x ranks 1, 2.5, 2.5, 4; y ranks 1, 2, 3, 4: r = Σ(dx·dy)/sqrt(Σdx²·Σdy²) = 4.5 / sqrt(4.5·5).
  assert.ok(close(spearman([1, 2, 2, 3], [1, 2, 3, 4]), 4.5 / Math.sqrt(4.5 * 5)));
  assert.ok(close(spearman([1, NaN, 3, 4, 5], [2, 9, 1, 3, 4]), spearman([1, 3, 4, 5], [2, 1, 3, 4])));
  assert.ok(Number.isNaN(spearman([1, 2], [2, 1])));
  assert.ok(Number.isNaN(spearman([1, 1, 1], [1, 2, 3])));
  const ws = spearmanWorkspace(4);
  assert.throws(() => ws.corr(new Float64Array(5), new Float64Array(5), 5));
});

/** A hand-built forecast: 3 members, 6 months, h = 1 (only the fields evaluateForecast reads matter). */
function tiny(): Forecast {
  const f = (rows: number[][]) => rows.map((r) => Float64Array.from(r));
  return {
    event: "relative",
    h: 1,
    gap: 0,
    crossSectional: true,
    clip: [0.05, 0.95],
    minResolved: 1,
    months: ["2000-01", "2000-02", "2000-03", "2000-04", "2000-05", "2000-06"],
    z: f([
      [0, 0, -1, 1, -1, 1],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 1, -1, 1, -1],
    ]),
    ret: f([
      [0, 0, 0.01, 0.02, 0.03, NaN],
      [0, 0, 0.02, 0.01, NaN, NaN],
      [0, 0, 0.03, 0.0, 0.01, NaN],
    ]),
    y: f([
      [0, 0, 0, 1, 1, NaN],
      [0, 0, 0, 0, NaN, NaN],
      [0, 0, 1, 0, 0, NaN],
    ]),
    p: f([
      [NaN, NaN, 0.3, 0.7, 0.3, 0.7],
      [NaN, NaN, 0.5, 0.5, 0.5, 0.5],
      [NaN, NaN, 0.7, 0.3, 0.7, 0.3],
    ]),
    clim: Float64Array.from([NaN, NaN, 0.5, 0.4, 0.98, 0.5]),
    b: Float64Array.from([NaN, NaN, 0.2, 0.2, 0.2, 0.2]),
    firstForecast: 2,
  };
}

test("evaluateForecast on a hand-built forecast: pairs, counts, Brier, clipped climatology, log score and rank IC", () => {
  const fc = tiny();
  const m = evaluateForecast(fc);
  // Scored pairs: t = 2 (3), t = 3 (3), t = 4 (2: member 1 unresolved); t = 5 has forecasts but no outcomes.
  assert.equal(m.n, 8);
  assert.equal(m.months, 3);
  assert.equal(m.unresolved, 1 + 3);
  assert.deepEqual([m.first, m.last, m.firstMonth, m.lastMonth], [2, 4, "2000-03", "2000-05"]);
  assert.ok(close(m.breadth, 8 / 3));
  const pairs: [number, number, number][] = [
    [0.3, 0, 0.5],
    [0.5, 0, 0.5],
    [0.7, 1, 0.5],
    [0.7, 1, 0.4],
    [0.5, 0, 0.4],
    [0.3, 0, 0.4],
    [0.3, 1, 0.95], // clim 0.98 is clipped to 0.95
    [0.7, 0, 0.95],
  ];
  const brier = pairs.reduce((a, [p, y]) => a + (p - y) ** 2, 0) / 8;
  const climBrier = pairs.reduce((a, [, y, c]) => a + (c - y) ** 2, 0) / 8;
  assert.ok(close(m.brier, brier) && close(m.climBrier, climBrier));
  assert.ok(close(m.bss, 1 - brier / climBrier));
  const ls = pairs.reduce((a, [p, y]) => a - Math.log(y ? p : 1 - p), 0) / 8;
  const lc = pairs.reduce((a, [, y, c]) => a - Math.log(y ? c : 1 - c), 0) / 8;
  assert.ok(close(m.logScore, ls) && close(m.climLogScore, lc) && close(m.logSkill, 1 - ls / lc));
  // IC: t = 2 z (−1, 0, 1) vs ret (.01, .02, .03) → 1; t = 3 (1, 0, −1) vs (.02, .01, 0) → 1; t = 4 has 2 pairs → skipped.
  assert.equal(m.icMonths, 2);
  assert.ok(close(m.rankIc, 1));
  assert.ok(close(m.murphy.brier, brier));
  // A window restricts everything.
  const w = evaluateForecast(fc, { from: 3, to: 3 });
  assert.deepEqual([w.n, w.months, w.first, w.last, w.unresolved], [3, 1, 3, 3, 0]);
  const none = evaluateForecast(fc, { from: 0, to: 1 });
  assert.equal(none.n, 0);
  assert.ok(Number.isNaN(none.bss) && Number.isNaN(none.rankIc) && none.firstMonth === null);
});

test("Murphy identity holds on a walk-forward forecast's scored pairs", () => {
  const u = uniforms(9);
  const N = 12;
  const T = 400;
  const excess = Array.from({ length: N }, () => Float64Array.from({ length: T }, () => u() - 0.5));
  const scores = excess.map((x) => Float64Array.from({ length: T }, (_, t) => (t + 3 < T ? x[t + 1] + x[t + 2] + x[t + 3] + 2 * (u() - 0.5) : NaN)));
  const m = evaluateForecast(forecast(scores, excess, { event: "relative", h: 3 }));
  const d = m.murphy;
  assert.ok(close(d.brier, m.brier));
  assert.ok(close(d.brier, d.reliability - d.resolution + d.uncertainty + d.withinBinVariance - 2 * d.withinBinCovariance));
  assert.ok(m.bss > 0 && d.resolution > d.reliability);
  assert.equal(
    d.table.reduce((a, b) => a + b.n, 0),
    m.n,
  );
});
