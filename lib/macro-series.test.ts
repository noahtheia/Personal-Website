import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addMonths,
  annualized,
  diff,
  pctChange,
  periodLabel,
  quarterEndMonth,
  ratio,
  robustZ,
  rollingMean,
  toMonthly,
  trailing,
} from "./macro-series.ts";

const monthly = (entries: [string, number][]) => new Map(entries);

describe("macro series: dates", () => {
  it("adds months across year ends", () => {
    assert.equal(addMonths("2026-11", 2), "2027-01");
    assert.equal(addMonths("2026-01", -1), "2025-12");
    assert.equal(addMonths("2026-06", -120), "2016-06");
  });

  it("places a quarter on its last month and labels periods", () => {
    assert.equal(quarterEndMonth("2026-Q2"), "2026-06");
    assert.equal(periodLabel("2026-Q2"), "Q2 2026");
    assert.equal(periodLabel("2026-11"), "Nov 2026");
    assert.equal(periodLabel("2026-12-17"), "17 Dec 2026");
  });
});

describe("macro series: frequency conversion", () => {
  it("averages weekly prints within a month, or takes the last for a stock", () => {
    const weekly = { freq: "W" as const, points: [["2026-01-07", 1], ["2026-01-28", 3], ["2026-02-04", 10]] as [string, number][] };
    assert.deepEqual([...toMonthly(weekly)], [["2026-01", 2], ["2026-02", 10]]);
    assert.deepEqual([...toMonthly(weekly, "last")], [["2026-01", 3], ["2026-02", 10]]);
  });

  it("moves quarterly prints to quarter-end months", () => {
    const q = { freq: "Q" as const, points: [["2025-Q4", 5], ["2026-Q1", 6]] as [string, number][] };
    assert.deepEqual([...toMonthly(q)], [["2025-12", 5], ["2026-03", 6]]);
  });
});

describe("macro series: transforms", () => {
  it("computes year-over-year change, skipping months without a base", () => {
    const m = monthly([["2025-01", 100], ["2025-02", 200], ["2026-01", 103]]);
    assert.deepEqual([...pctChange(m)].map(([d, v]) => [d, Number(v.toFixed(6))]), [["2026-01", 3]]);
  });

  it("annualizes a three-month change with compounding", () => {
    const m = monthly([["2026-01", 100], ["2026-04", 101]]);
    const [[date, v]] = [...annualized(m, 3)];
    assert.equal(date, "2026-04");
    assert.ok(Math.abs(v - (Math.pow(1.01, 4) - 1) * 100) < 1e-9);
  });

  it("takes differences, rolling means with gaps, and ratios on shared months", () => {
    const m = monthly([["2026-01", 10], ["2026-02", 13], ["2026-03", 19], ["2026-05", 20]]);
    assert.deepEqual([...diff(m)], [["2026-02", 3], ["2026-03", 6]]);
    assert.deepEqual([...rollingMean(m, 3)], [["2026-03", 14]]);
    assert.deepEqual([...ratio(m, monthly([["2026-02", 2], ["2026-04", 4]]))], [["2026-02", 6.5]]);
  });

  it("takes trailing history strictly before the anchor", () => {
    const m = monthly([["2025-12", 1], ["2026-01", 2], ["2026-02", 3]]);
    assert.deepEqual(trailing(m, "2026-02", 2), [1, 2]);
    assert.deepEqual(trailing(m, "2026-02", 1), [2]);
  });
});

describe("macro series: robust z-score", () => {
  it("scales by the median absolute deviation", () => {
    // median 3, absolute deviations [2,1,0,1,2] → MAD 1, scaled 1.4826
    const z = robustZ(6, [1, 2, 3, 4, 5])!;
    assert.ok(Math.abs(z - 3 / 1.4826) < 1e-9);
  });

  it("shrugs off a single outlier that would swamp a standard deviation", () => {
    const calm = Array.from({ length: 59 }, (_, i) => 4 + (i % 3) * 0.1);
    const history = [...calm, 14.7];
    const z = robustZ(4.5, history)!;
    const mean = history.reduce((a, b) => a + b, 0) / history.length;
    const sd = Math.sqrt(history.reduce((a, b) => a + (b - mean) ** 2, 0) / (history.length - 1));
    assert.ok(z > 2.5, `expected a large robust z, got ${z}`);
    assert.ok((4.5 - mean) / sd < 0.5, "a plain z-score barely registers the same reading");
  });

  it("falls back to the standard deviation when most history is identical", () => {
    const z = robustZ(2, [1, 1, 1, 1, 1, 1, 2])!;
    assert.ok(Number.isFinite(z) && z > 0);
    assert.equal(robustZ(1, [1, 1, 1]), null);
  });
});
