// Unit tests for placebo.ts (synthetic data only; no real returns).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG, placeboDrawCount } from "./config.ts";
import type { OutcomeSet } from "./engine-types.ts";
import {
  applyDraw,
  applyDrawSet,
  applyDrawWindow,
  band,
  drawFamily,
  drawMap,
  enumerateDraws,
  histogram,
  nullMean,
  observedP,
  observedPSorted,
  outcomeBuffers,
  percentile,
  percentileSorted,
  powerDraws,
  quantileSorted,
  rankPValues,
  rankPercentiles,
  sortedFinite,
} from "./placebo.ts";

const MIN = CONFIG.evaluation.placebo.minOffset;

test("both directions: draw count is 2(L − 119) with no duplicates, forward first", () => {
  for (const L of [121, 200, 419, 658]) {
    const draws = enumerateDraws(L);
    assert.equal(draws.length, 2 * (L - 119));
    assert.equal(draws.length, placeboDrawCount(L, "macro"));
    const keys = new Set(draws.map((d) => `${d.direction}:${d.offset}`));
    assert.equal(keys.size, draws.length);
    assert.equal(draws[0].direction, "forward");
    assert.equal(draws[0].offset, MIN);
    assert.equal(draws[draws.length - 1].direction, "reversed");
    assert.equal(draws[draws.length - 1].offset, L - MIN);
    // distinct maps too
    const maps = new Set(draws.map((d) => Array.from(drawMap(d, 10, 10 + L - 1)).join(",")));
    assert.equal(maps.size, draws.length);
  }
  // a two-direction window of L = 658 gives 1,078 draws
  assert.equal(enumerateDraws(658).length, 1078);
});

test("drawFamily (amendment A8): main is forward only, L − 119 draws; macro and pricing keep both directions", () => {
  // the main window at D = 2026-11: 1972-01 .. 2026-10 (L = 658) gives 539 forward draws
  const main = drawFamily("main", [100, 100 + 658 - 1]);
  assert.equal(main.draws.length, 658 - 119);
  assert.equal(main.draws.length, placeboDrawCount(658, "main"));
  assert.ok(main.draws.every((d) => d.direction === "forward"));
  assert.deepEqual(
    main.draws.map((d) => d.offset),
    Array.from({ length: 658 - 119 }, (_, i) => MIN + i),
  );
  assert.equal(main.maps.length, main.draws.length);
  assert.equal(new Set(main.maps.map((m) => Array.from(m).join(","))).size, main.draws.length, "distinct maps");
  for (const id of ["macro", "pricing:growth", "pricing:inflation", "pricing:policy"]) {
    const L = id === "macro" ? 610 : 400;
    const fam = drawFamily(id, [50, 50 + L - 1]);
    assert.equal(fam.draws.length, 2 * (L - 119), id);
    assert.equal(fam.draws.length, placeboDrawCount(L, id), id);
    assert.equal(fam.draws.filter((d) => d.direction === "forward").length, L - 119, id);
    assert.equal(fam.draws.filter((d) => d.direction === "reversed").length, L - 119, id);
    assert.equal(fam.draws[0].direction, "forward");
    assert.equal(fam.draws[fam.draws.length - 1].direction, "reversed");
  }
  // an explicit directions option still wins (scratch runs)
  assert.equal(drawFamily("main", [0, 199], { directions: ["forward", "reversed"] }).draws.length, 2 * (200 - 119));
  // the calibration draws: config drawStride and directions, the main family's forward-only set at stride 1
  const c = CONFIG.evaluation.calibration;
  const cal = drawFamily("main", [0, 657], { stride: c.drawStride, directions: c.directions });
  assert.deepEqual(
    cal.draws.map((d) => `${d.direction}:${d.offset}`),
    main.draws.map((d) => `${d.direction}:${d.offset}`),
  );
});

test("power draws (amendment A8): forward only, every 2nd offset, capped at 200", () => {
  const p = CONFIG.evaluation.power;
  const L = 658;
  assert.equal(p.offsetStride, 2);
  assert.equal(p.maxDraws, 200);
  assert.deepEqual([...p.directions], ["forward"]);
  // powerDraws is what evaluate.powerAnalysis uses
  const pw = powerDraws(L);
  assert.deepEqual(pw, enumerateDraws(L, { stride: p.offsetStride, maxDraws: p.maxDraws, directions: p.directions }));
  assert.equal(pw.length, 200, "about 270 forward offsets at stride 2, the first 200");
  assert.ok(pw.every((d) => d.direction === "forward"));
  assert.deepEqual(
    pw.map((d) => d.offset),
    Array.from({ length: 200 }, (_, i) => MIN + 2 * i),
  );
  // a short window keeps every 2nd offset without reaching the cap
  const short = powerDraws(300);
  assert.equal(short.length, Math.floor((300 - 2 * MIN) / 2) + 1);
  assert.ok(short.every((d) => d.direction === "forward"));
  // too short for any draw: none, rather than a throw (power is then reported as 0 draws)
  assert.deepEqual(powerDraws(2 * MIN), []);
  assert.deepEqual(powerDraws(Number.NaN), []);
  assert.equal(powerDraws(2 * MIN + 1).length, 1);
});

test("enumerateDraws: short windows throw; stride and maxDraws", () => {
  assert.throws(() => enumerateDraws(2 * MIN));
  assert.equal(enumerateDraws(2 * MIN + 1).length, 2 * (2 * MIN + 1 - 119));
  const L = 658;
  const s5 = enumerateDraws(L, { stride: 5 });
  const perDir = Math.floor((L - 2 * MIN) / 5) + 1;
  assert.equal(s5.length, 2 * perDir);
  assert.ok(s5.every((d) => (d.offset - MIN) % 5 === 0));
  const both = enumerateDraws(L, { stride: 5, maxDraws: 200, directions: ["forward", "reversed"] });
  assert.equal(both.length, Math.min(200, 2 * perDir));
  assert.equal(both.filter((d) => d.direction === "forward").length, perDir, "forward first, then reversed up to the cap");
  assert.deepEqual(
    enumerateDraws(200, { directions: ["reversed"] }).map((d) => d.direction),
    new Array(200 - 2 * MIN + 1).fill("reversed"),
  );
});

test("forward and reversed maps are permutations of the window", () => {
  const w0 = 7;
  const w1 = 7 + 150 - 1;
  for (const d of enumerateDraws(150)) {
    const m = drawMap(d, w0, w1);
    assert.equal(m.length, 150);
    const sorted = Array.from(m).sort((a, b) => a - b);
    assert.deepEqual(
      sorted,
      Array.from({ length: 150 }, (_, i) => w0 + i),
    );
  }
  const f = drawMap({ direction: "forward", offset: 60 }, 0, 149);
  assert.equal(f[0], 60);
  assert.equal(f[89], 149);
  assert.equal(f[90], 0);
  const r = drawMap({ direction: "reversed", offset: 60 }, 0, 149);
  assert.equal(r[0], 149 - 60);
  assert.equal(r[1], 149 - 61);
  // reversed runs backwards in time: consecutive months map to consecutive months, descending
  for (let j = 1; j < 150; j++) if (r[j - 1] !== 0) assert.equal(r[j], r[j - 1] - 1);
});

test("applyDraw maps the window only and keeps values outside it", () => {
  const n = 300;
  const y = Float64Array.from({ length: n }, (_, i) => i);
  y[250] = NaN;
  const fam = drawFamily("t", [100, 279]);
  const map = fam.maps[3];
  const out = applyDraw(y, map, 100);
  for (let t = 0; t < 100; t++) assert.equal(out[t], t);
  for (let t = 280; t < n; t++) assert.equal(out[t], t);
  for (let t = 100; t <= 279; t++) {
    const src = map[t - 100];
    if (src === 250) assert.ok(Number.isNaN(out[t]));
    else assert.equal(out[t], src);
  }
  assert.throws(() => applyDraw(y, map, 100, y));
  assert.throws(() => applyDraw(y, map, 100, new Float64Array(n - 1)));
  // window-only version on a buffer that already holds y
  const pre = y.slice();
  assert.deepEqual(applyDrawWindow(y, map, 100, pre), out);
  assert.throws(() => applyDrawWindow(y, map, 100, y));
  // set version, into reused buffers
  const set: OutcomeSet = { y1: [y, y.map((v) => -v)], y12: [y.map((v) => 2 * v)] };
  const buf = outcomeBuffers(set);
  const o = applyDrawSet(set, map, 100, buf);
  assert.equal(o, buf);
  assert.equal(o.y1[1][100], -map[0]);
  assert.equal(o.y12[0][100], 2 * map[0]);
  assert.equal(o.y12[0][50], 100);
});

test("observedP and percentile: ties, NaN draws, NaN observed", () => {
  const d = Float64Array.from([0.1, 0.2, 0.2, 0.3, NaN]);
  // finite D = 4; #{≥ 0.2} = 3
  assert.equal(observedP(0.2, d), (1 + 3) / (1 + 4));
  assert.equal(observedP(0.31, d), 1 / 5);
  assert.equal(observedP(-1, d), 1);
  assert.ok(Number.isNaN(observedP(NaN, d)));
  assert.equal(percentile(0.2, d), 25);
  assert.equal(percentile(0.31, d), 100);
  assert.equal(percentile(NaN, d), 0);
  assert.equal(percentile(1, new Float64Array([NaN])), 0);
  assert.equal(observedP(1, new Float64Array(0)), 1);
  const s = sortedFinite(d);
  for (const x of [-1, 0.1, 0.2, 0.25, 0.3, 1]) {
    assert.equal(observedPSorted(x, s), observedP(x, d));
    assert.equal(percentileSorted(x, s), percentile(x, d));
  }
});

test("rankPValues and rankPercentiles: ranks against the other draws, ties and NaN", () => {
  const d = Float64Array.from([3, 1, 2, 2, NaN]);
  const p = rankPValues(d);
  // D = 4 finite; p_k = (1 + #{j ≠ k : s_j ≥ s_k}) / D
  assert.deepEqual(Array.from(p), [1 / 4, 4 / 4, 3 / 4, 3 / 4, 1]);
  const pct = rankPercentiles(d);
  // 100·#{j ≠ k : s_j < s_k} / (D − 1)
  assert.deepEqual(Array.from(pct), [(100 * 3) / 3, 0, (100 * 1) / 3, (100 * 1) / 3, 0]);
  assert.deepEqual(Array.from(rankPercentiles(Float64Array.from([5]))), [0]);
  assert.deepEqual(Array.from(rankPValues(Float64Array.from([NaN, NaN]))), [1, 1]);
  // a draw's rank p is distributed like an observed p under the null: uniform on {1/D, …, 1}
  const u = Float64Array.from({ length: 100 }, (_, i) => Math.sin(i * 12.9898) * 43758.5453 - Math.floor(Math.sin(i * 12.9898) * 43758.5453));
  const pu = Array.from(rankPValues(u)).sort((a, b) => a - b);
  assert.deepEqual(
    pu,
    Array.from({ length: 100 }, (_, i) => (i + 1) / 100),
  );
});

test("nullMean, quantiles, band and histogram edge cases", () => {
  assert.ok(Number.isNaN(nullMean(new Float64Array(0))));
  assert.equal(nullMean(Float64Array.from([1, NaN, 3])), 2);
  const s = Float64Array.from([1, 2, 3, 4, 5]);
  assert.equal(quantileSorted(s, 0.5), 3);
  assert.equal(quantileSorted(s, 0.05), 1.2);
  assert.equal(quantileSorted(s, 0.95), 4.8);
  assert.ok(Number.isNaN(quantileSorted(new Float64Array(0), 0.5)));
  assert.deepEqual(band([]), [0, 0, 0]);
  const b = band([1, 2, 3, 4, 5]);
  assert.equal(b[0], 3);
  assert.ok(Math.abs(b[1] - 1.2) < 1e-12 && Math.abs(b[2] - 4.8) < 1e-12);

  const bins = CONFIG.output.placeboHistBins;
  const h = histogram(Float64Array.from([0, 0.5, 1, NaN]), bins);
  assert.equal(h.counts.length, bins);
  assert.equal(
    h.counts.reduce((a, c) => a + c, 0),
    3,
  );
  assert.equal(h.counts[0], 1);
  assert.equal(h.counts[bins - 1], 1);
  assert.deepEqual(h.range, [0, 1]);
  const flat = histogram(Float64Array.from([0.2, 0.2]), bins);
  assert.ok(flat.range[0] < flat.range[1]);
  assert.equal(
    flat.counts.reduce((a, c) => a + c, 0),
    2,
  );
  const empty = histogram(new Float64Array(0), bins);
  assert.ok(empty.range[0] < empty.range[1]);
  assert.ok(empty.counts.every((c) => c === 0));
});
