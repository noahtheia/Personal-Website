import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { niceStep, stepAxis } from "./chart-helpers.ts";

describe("chart helpers: round-step axes", () => {
  it("picks 1, 2, 2.5 or 5 times a power of ten", () => {
    assert.equal(niceStep(10, 5), 2);
    assert.equal(niceStep(12, 5), 2.5);
    assert.equal(niceStep(0.9, 5), 0.2);
    assert.equal(niceStep(4200, 5), 1000);
  });

  it("puts zero on a tick and widens to whole steps", () => {
    const axis = stepAxis(-0.13, 1.73);
    assert.deepEqual(axis.ticks, [-0.5, 0, 0.5, 1, 1.5, 2]);
    assert.equal(axis.lo, -0.5);
    assert.equal(axis.hi, 2);
    assert.equal(axis.digits, 1);
  });

  it("keeps fractional steps exact and avoids negative zero", () => {
    const axis = stepAxis(-0.6, 0.6);
    assert.equal(axis.step, 0.25);
    assert.equal(axis.digits, 2);
    assert.deepEqual(axis.ticks, [-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75]);
    assert.ok(axis.ticks.every((t) => !Object.is(t, -0)));
  });

  it("does not add an empty step when a bound is already round", () => {
    assert.deepEqual(stepAxis(0, 10).ticks, [0, 2, 4, 6, 8, 10]);
  });
});
