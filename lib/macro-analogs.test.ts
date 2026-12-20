import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { distances, findAnalogs, outcomeAfter } from "./macro-analogs.ts";
import { addMonths, type Monthly } from "./macro-series.ts";

/** A monthly series from `start`, one value per month. */
function series(start: string, values: number[]): Monthly {
  return new Map(values.map((v, i) => [addMonths(start, i), v]));
}

describe("analog distance", () => {
  it("is the root-mean-square gap across the indexes", () => {
    const h = { a: series("2020-01", [1]), b: series("2020-01", [-1]) };
    const [d] = distances(h, { a: 0, b: 0 }, { from: "2020-01", to: "2020-01" });
    assert.equal(d.distance, 1);
    assert.deepEqual(d.values, { a: 1, b: -1 });
  });

  it("skips months where any index has no reading", () => {
    const h = { a: series("2020-01", [0, 0, 0]), b: series("2020-02", [0, 0]) };
    const months = distances(h, { a: 0, b: 0 }, { from: "2020-01", to: "2020-03" }).map((d) => d.month);
    assert.deepEqual(months, ["2020-02", "2020-03"]);
  });

  it("with minKeys, compares a month on the indexes it has", () => {
    const h = { a: series("2020-01", [3, 3]), b: series("2020-02", [1]), c: series("2020-02", [1]) };
    const out = distances(h, { a: 0, b: 0, c: 0 }, { from: "2020-01", to: "2020-02", minKeys: 1 });
    assert.deepEqual(out.map((d) => d.month), ["2020-01", "2020-02"]);
    assert.equal(out[0].distance, 3, "only a counts in January");
    assert.deepEqual(out[0].values, { a: 3 });
    assert.equal(out[1].distance, Math.sqrt(11 / 3));
    assert.deepEqual(distances(h, { a: 0, b: 0, c: 0 }, { from: "2020-01", to: "2020-02", minKeys: 2 }).map((d) => d.month), ["2020-02"]);
  });
});

describe("finding analogs", () => {
  // Distance from 0 dips at 2020-03 (0.1), again at 2020-05 (0.2), and at 2021-06 (0.3).
  const values = Array.from({ length: 24 }, () => 2);
  values[2] = 0.1;
  values[4] = 0.2;
  values[17] = 0.3;
  const h = { a: series("2020-01", values) };

  it("ranks by distance and keeps picks a year apart", () => {
    const picks = findAnalogs(h, { a: 0 }, { from: "2020-01", to: "2021-12", count: 2 });
    assert.deepEqual(
      picks.map((p) => p.month),
      ["2020-03", "2021-06"],
    );
  });

  it("allows close months when the gap is relaxed", () => {
    const picks = findAnalogs(h, { a: 0 }, { from: "2020-01", to: "2021-12", count: 2, minGap: 1 });
    assert.deepEqual(
      picks.map((p) => p.month),
      ["2020-03", "2020-05"],
    );
  });

  it("finds nothing without a target", () => {
    assert.deepEqual(findAnalogs(h, {}, { from: "2020-01", to: "2021-12" }), []);
  });
});

describe("outcomes after a month", () => {
  const prices = series("2020-01", [100, ...Array(11).fill(105), 110]);

  it("measures a percent change or a difference over the horizon", () => {
    assert.ok(Math.abs(outcomeAfter({ kind: "pct", series: prices }, "2020-01")! - 10) < 1e-9);
    assert.equal(outcomeAfter({ kind: "diff", series: prices }, "2020-01"), 10);
  });

  it("has no outcome when the horizon runs past the data", () => {
    assert.equal(outcomeAfter({ kind: "pct", series: prices }, "2020-02"), null);
  });

  it("flags whether any month in the horizon was a recession", () => {
    const nber = series("2020-01", [0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(outcomeAfter({ kind: "any", series: nber }, "2020-01"), 1);
    assert.equal(outcomeAfter({ kind: "any", series: nber }, "2020-01", 2), 0);
    assert.equal(outcomeAfter({ kind: "any", series: nber }, "2020-05", 12), null);
  });
});
