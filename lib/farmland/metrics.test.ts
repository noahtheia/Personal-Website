import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { absPctError, pctError, summarizeErrors } from "./metrics.ts";

describe("accuracy metrics", () => {
  it("computes signed and absolute percent error", () => {
    assert.equal(pctError(110, 100), 0.1);
    assert.equal(absPctError(90, 100), 0.1);
  });

  it("reports MdAPE, bias, hit rates, and interval coverage", () => {
    const points = [
      { predicted: 100, actual: 100, pctError: 0, absPctError: 0, inInterval: true },
      { predicted: 110, actual: 100, pctError: 0.1, absPctError: 0.1, inInterval: true },
      { predicted: 80, actual: 100, pctError: -0.2, absPctError: 0.2, inInterval: false },
    ];
    const m = summarizeErrors(points, 0.68);
    assert.equal(m.n, 3);
    assert.equal(m.mdape, 0.1);
    assert.ok(m.bias != null && Math.abs(m.bias - (-0.03333333333333333)) < 1e-9);
    assert.equal(m.within5, 1 / 3);
    assert.equal(m.within10, 2 / 3);
    assert.equal(m.within15, 2 / 3);
    assert.equal(m.intervalCoverage, 2 / 3);
  });
});
