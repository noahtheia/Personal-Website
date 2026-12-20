import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addMonths,
  annualized,
  bridgeGaps,
  chainSplice,
  extendByChange,
  diff,
  drawdown,
  pctChange,
  periodLabel,
  quarterEndMonth,
  quarterlyFor,
  ratio,
  robustZ,
  rollingMean,
  spread,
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

  it("extends a series back with an older one, rescaled to meet it", () => {
    const recent = monthly([["2006-03", 200], ["2006-04", 202]]);
    const older = monthly([["2006-01", 90], ["2006-02", 95], ["2006-03", 100], ["2006-04", 999]]);
    assert.deepEqual([...chainSplice(recent, older)], [["2006-01", 180], ["2006-02", 190], ["2006-03", 200], ["2006-04", 202]]);
    assert.deepEqual([...chainSplice(recent, monthly([["2005-12", 1]]))], [...recent], "no overlap at the join: unchanged");
  });

  it("carries a level forward by percent changes past its last month", () => {
    const levels = monthly([["2026-09", 100], ["2026-10", 200]]);
    const changes = monthly([["2026-10", 50], ["2026-11", 1], ["2026-12", -2], ["2027-02", 5]]);
    const out = extendByChange(levels, changes);
    assert.deepEqual([...out.keys()], ["2026-09", "2026-10", "2026-11", "2026-12"], "stops at the first missing month");
    assert.equal(out.get("2026-10"), 200, "published months are left alone");
    assert.ok(Math.abs(out.get("2026-12")! - 200 * 1.01 * 0.98) < 1e-9);
  });

  it("takes trailing history strictly before the anchor", () => {
    const m = monthly([["2025-12", 1], ["2026-01", 2], ["2026-02", 3]]);
    assert.deepEqual(trailing(m, "2026-02", 2), [1, 2]);
    assert.deepEqual(trailing(m, "2026-02", 1), [2]);
  });
});

describe("macro series: spreads, drawdowns and quarterly alignment", () => {
  it("bridges a single missing month with the geometric mean, and only a single one", () => {
    const cpi = monthly([["2025-09", 100], ["2025-11", 121], ["2026-02", 130]]);
    const out = bridgeGaps(cpi);
    assert.equal(out.get("2025-10"), 110);
    assert.equal(out.has("2025-12"), false);
    assert.deepEqual([...out.keys()], ["2025-09", "2025-10", "2025-11", "2026-02"]);
  });

  it("subtracts on shared months only", () => {
    const a = monthly([["2026-01", 4.5], ["2026-02", 4.2], ["2026-03", 4]]);
    const b = monthly([["2026-02", 4.4], ["2026-03", 3.5]]);
    assert.deepEqual([...spread(a, b)].map(([d, v]) => [d, Number(v.toFixed(2))]), [["2026-02", -0.2], ["2026-03", 0.5]]);
  });

  it("measures the fall from the trailing high, zero at a new high", () => {
    const px = monthly([["2026-01", 100], ["2026-02", 110], ["2026-03", 99], ["2026-04", 120]]);
    const dd = drawdown(px, 12);
    assert.equal(dd.get("2026-02"), 0);
    assert.equal(Number(dd.get("2026-03")!.toFixed(1)), -10);
    assert.equal(dd.get("2026-04"), 0);
    // A high older than the window no longer counts.
    const short = drawdown(px, 2);
    assert.equal(Number(short.get("2026-03")!.toFixed(1)), -10);
    assert.equal(Number(drawdown(monthly([["2026-01", 200], ["2026-02", 100], ["2026-03", 90]]), 2).get("2026-03")!.toFixed(6)), -10);
  });

  it("reads a quarterly series for each month, carrying the last quarter for a limited time", () => {
    const gdp = monthly([["2026-06", 100], ["2026-09", 110]]);
    const months = ["2026-04", "2026-07", "2026-09", "2026-10", "2026-12", "2027-04"];
    assert.deepEqual([...quarterlyFor(gdp, months, 6)], [
      ["2026-04", 100],
      ["2026-07", 110],
      ["2026-09", 110],
      ["2026-10", 110],
      ["2026-12", 110],
    ]);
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
