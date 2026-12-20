import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fallingCount, recessionRuns, richness, stanceWord, statusOf, taylorRule, valuationWord } from "./macro-signals.ts";
import type { Monthly } from "./macro-series.ts";

const m = (entries: [string, number][]): Monthly => new Map(entries);

describe("signal status", () => {
  const above = { watch: 15, warning: 25, direction: "above" as const };
  const below = { watch: -0.35, warning: -0.7, direction: "below" as const };

  it("lights up as a reading rises past the levels when higher is worse", () => {
    assert.equal(statusOf(10, above), "clear");
    assert.equal(statusOf(15, above), "watch");
    assert.equal(statusOf(24.9, above), "watch");
    assert.equal(statusOf(25, above), "warning");
  });

  it("lights up as a reading falls past the levels when lower is worse", () => {
    assert.equal(statusOf(0.1, below), "clear");
    assert.equal(statusOf(-0.35, below), "watch");
    assert.equal(statusOf(-0.9, below), "warning");
  });
});

describe("recession runs", () => {
  const nber = m([
    ["2019-12", 0],
    ["2020-01", 0],
    ["2020-02", 1],
    ["2020-03", 1],
    ["2020-04", 1],
    ["2020-05", 0],
    ["2021-01", 0],
    ["2021-02", 1],
  ]);

  it("groups consecutive flagged months, including one still open at the end", () => {
    assert.deepEqual(recessionRuns(nber), [
      { from: "2020-02", to: "2020-04" },
      { from: "2021-02", to: "2021-02" },
    ]);
  });

  it("drops runs that ended before the start date but keeps one that overlaps it", () => {
    assert.deepEqual(recessionRuns(nber, "2020-03"), [
      { from: "2020-02", to: "2020-04" },
      { from: "2021-02", to: "2021-02" },
    ]);
    assert.deepEqual(recessionRuns(nber, "2020-05"), [{ from: "2021-02", to: "2021-02" }]);
  });
});

describe("coincident indicators falling", () => {
  const rising = m([["2024-01", 100], ["2024-07", 101]]);
  const falling = m([["2024-01", 100], ["2024-07", 99]]);
  const flat = m([["2024-01", 100], ["2024-07", 100]]);
  const late = m([["2024-01", 100]]);

  it("counts series lower than six months earlier; unchanged is not falling", () => {
    assert.equal(fallingCount([rising, falling, falling, flat]).get("2024-07"), 2);
  });

  it("needs at least three series with both readings", () => {
    assert.equal(fallingCount([falling, falling, late, late]).get("2024-07"), undefined);
    assert.equal(fallingCount([falling, falling, falling, late]).get("2024-07"), 3);
  });
});

describe("Taylor rule", () => {
  it("adds half the inflation gap and half the output gap to neutral plus inflation", () => {
    const rule = taylorRule(m([["2024-01", 3]]), m([["2024-01", 1]]), m([["2024-01", -1]]));
    // 1 + 3 + 0.5 × (3 − 2) + 0.5 × (−1) = 4
    assert.equal(rule.get("2024-01"), 4);
  });

  it("only sets months where inflation, r* and the gap all have a value", () => {
    const rule = taylorRule(m([["2024-01", 2], ["2024-02", 2]]), m([["2024-01", 0.5]]), m([["2024-01", 0], ["2024-02", 0]]));
    assert.deepEqual([...rule.keys()], ["2024-01"]);
  });
});

describe("policy stance words", () => {
  it("bands the real rate less neutral at a quarter and three quarters of a point", () => {
    assert.equal(stanceWord(1), "Restrictive");
    assert.equal(stanceWord(0.5), "Mildly restrictive");
    assert.equal(stanceWord(0.1), "Near neutral");
    assert.equal(stanceWord(-0.24), "Near neutral");
    assert.equal(stanceWord(-0.7), "Mildly accommodative");
    assert.equal(stanceWord(-1.2), "Accommodative");
  });
});

describe("valuation percentile", () => {
  const history = [1, 2, 3, 4];

  it("is the share of past readings the latest is at least as dear as", () => {
    assert.equal(richness(3, history, 1), 75);
    assert.equal(richness(0, history, 1), 0);
    assert.equal(richness(5, history, 1), 100);
  });

  it("flips for measures where a higher reading is cheaper, such as yields", () => {
    assert.equal(richness(3, history, -1), 50);
    assert.equal(richness(5, history, -1), 0);
  });

  it("has no reading without history", () => {
    assert.equal(richness(1, [], 1), null);
  });

  it("names the percentile bands", () => {
    assert.equal(valuationWord(85), "Expensive");
    assert.equal(valuationWord(74), "Rich");
    assert.equal(valuationWord(50), "Middle of the range");
    assert.equal(valuationWord(30), "Cheap side");
    assert.equal(valuationWord(10), "Cheap");
  });
});
