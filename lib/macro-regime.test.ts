import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { regimeOf } from "./macro-regime.ts";

describe("macro regime quadrants", () => {
  it("places each combination of growth and inflation in its quadrant", () => {
    assert.equal(regimeOf(0.8, 0.6).key, "overheating");
    assert.equal(regimeOf(0.8, -0.6).key, "goldilocks");
    assert.equal(regimeOf(-0.8, 0.6).key, "stagflation");
    assert.equal(regimeOf(-0.8, -0.6).key, "slowdown");
  });

  it("counts a reading exactly on an axis as above trend", () => {
    assert.equal(regimeOf(0, 0).key, "overheating");
    assert.equal(regimeOf(0, -0.1).key, "goldilocks");
    assert.equal(regimeOf(-0.1, 0).key, "stagflation");
  });
});
