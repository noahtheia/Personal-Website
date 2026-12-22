import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { QUADRANTS, quadrantOf, sideOf } from "./macro-regime.ts";

describe("growth-inflation quadrants", () => {
  it("places each combination of growth and inflation in its quadrant, in neutral words", () => {
    assert.equal(quadrantOf(0.8, 0.6).key, "up-up");
    assert.equal(quadrantOf(0.8, -0.6).key, "up-down");
    assert.equal(quadrantOf(-0.8, 0.6).key, "down-up");
    assert.equal(quadrantOf(-0.8, -0.6).key, "down-down");
    assert.equal(quadrantOf(0.8, -0.6).label, "growth above trend, inflation below trend");
    assert.equal(quadrantOf(-0.8, 0.6).label, "growth below trend, inflation above trend");
  });

  it("counts a reading exactly on an axis as above trend", () => {
    assert.equal(sideOf(0), "above");
    assert.equal(quadrantOf(0, 0).key, "up-up");
    assert.equal(quadrantOf(0, -0.1).key, "up-down");
    assert.equal(quadrantOf(-0.1, 0).key, "down-up");
  });

  it("uses no regime names, so the site keeps one set (the Signals engine's)", () => {
    const names = /overheat|goldilocks|stagflation|slowdown|reflation|recovery|downturn|late cycle/i;
    for (const [g, i] of QUADRANTS) assert.doesNotMatch(quadrantOf(g === "above" ? 1 : -1, i === "above" ? 1 : -1).label, names);
  });

  it("lists all four quadrants once", () => {
    const keys = QUADRANTS.map(([g, i]) => quadrantOf(g === "above" ? 1 : -1, i === "above" ? 1 : -1).key);
    assert.deepEqual([...new Set(keys)].sort(), ["down-down", "down-up", "up-down", "up-up"]);
  });
});
