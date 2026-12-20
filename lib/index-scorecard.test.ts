import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildScorecard, correlation, fitStats, quarterlyMean } from "./index-scorecard.ts";
import type { Snapshots } from "./macro-pillars.ts";
import { addMonths, type Monthly } from "./macro-series.ts";

/** Quarter-end months from `start`, one value per quarter. */
function quarterly(start: string, values: number[]): Monthly {
  return new Map(values.map((v, i) => [addMonths(start, i * 3), v]));
}

describe("index scorecard: quarterly means", () => {
  it("averages each quarter's three months on its last month, skipping a quarter with a gap", () => {
    const m: Monthly = new Map([
      ["2024-01", 1],
      ["2024-02", 2],
      ["2024-03", 6],
      ["2024-05", 1],
      ["2024-06", 1],
      ["2024-07", 0],
    ]);
    assert.deepEqual([...quarterlyMean(m)], [["2024-03", 3]]);
  });
});

describe("index scorecard: fit", () => {
  it("is the squared correlation, and null when a side does not vary", () => {
    assert.equal(correlation([1, 2, 3], [2, 4, 6]), 1);
    assert.equal(correlation([1, 2, 3], [3, 2, 1]), -1);
    assert.equal(correlation([1, 1, 1], [1, 2, 3]), null);
  });

  it("compares shared quarters from the start month and leaves out the pandemic", () => {
    const values = Array.from({ length: 40 }, (_, i) => Math.sin(i));
    const index = quarterly("2015-03", values);
    // The target matches the index except in the excluded quarters, where it is wild.
    const target = new Map([...index].map(([m, v]) => [m, m >= "2020-03" && m <= "2021-03" ? 100 * (m.charCodeAt(6) % 2 ? 1 : -1) : 2 * v + 1]));
    const fit = fitStats(index, target, { from: "2016-01" })!;
    assert.ok(Math.abs(fit.r2 - 1) < 1e-12);
    assert.equal(fit.first, "2016-03");
    assert.equal(fit.n, 40 - 4 - 5, "four quarters before 2016, five pandemic quarters");
    assert.ok(fitStats(index, target, { from: "2016-01", exclude: null })!.r2 < 0.5);
  });

  it("needs a dozen quarters in common", () => {
    const index = quarterly("2010-03", Array.from({ length: 11 }, (_, i) => i));
    assert.equal(fitStats(index, index, { from: "2000-01" }), null);
  });
});

describe("index scorecard: rows", () => {
  it("scores growth, consumer and housing against their outside measures", () => {
    // Real GDP grows a little faster in odd quarters; the stub index tracks that.
    const gdp: [string, number][] = [];
    let level = 100;
    for (let q = 0; q < 60; q++) {
      level *= q % 2 ? 1.01 : 1.002;
      gdp.push([`${2005 + Math.floor(q / 4)}-Q${(q % 4) + 1}`, level]);
    }
    const s = {
      activity: {
        series: {
          gdp_real: { freq: "Q", points: gdp },
          gdpplus: { freq: "Q", points: gdp.map(([d], i) => [d, i % 2 ? 4 : 1]) },
          pce_real: { freq: "M", points: [] },
          resinv_real: { freq: "Q", points: [] },
        },
      },
    } as unknown as Snapshots;
    const index = { points: [] as { date: string; value: number }[] };
    for (let i = 0; i < 180; i++) {
      const month = addMonths("2005-01", i);
      const q = Math.floor(i / 3);
      index.points.push({ date: month, value: q % 2 ? 1 : -1 });
    }
    const rows = buildScorecard(s, { periods: ["2006-01"], indexOf: () => index });
    assert.deepEqual(rows.map((r) => `${r.pillar}:${r.target}`), ["growth:gdp", "growth:gdpplus", "consumer:pce", "housing:resinv"]);
    assert.ok(Math.abs(rows[0].periods[0].fit!.r2 - 1) < 1e-9);
    assert.ok(Math.abs(rows[1].periods[0].fit!.r2 - 1) < 1e-9);
    assert.equal(rows[2].periods[0].fit, null, "no spending data");
  });
});
