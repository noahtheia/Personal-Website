import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildRecord, forwardExcess, rankCorrelation, scoreCell, terciles } from "./signal-record.ts";
import { addMonths, type Monthly } from "./macro-series.ts";

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

describe("signal record: forward returns", () => {
  it("measures from the end of the month after the signal, less cash over the same months", () => {
    const level = new Map([["2020-01", 100], ["2020-02", 110], ["2020-03", 121], ["2020-04", 133.1], ["2020-05", 146.41]]);
    const cash = new Map([["2020-02", 12], ["2020-03", 12], ["2020-04", 24]]);
    const out = forwardExcess(level, cash, { lag: 1, horizon: 2 });
    // Signal month 2020-01: from end of February (110) to end of April (133.1), cash 1% + 1%.
    close(out.get("2020-01")!, 21 - 2);
    // 2020-02: March (121) to May (146.41), cash March 1% + April 2%.
    close(out.get("2020-02")!, 21 - 3);
    assert.equal(out.has("2020-03"), false, "no level two months on");
  });

  it("skips a window with a month of cash missing", () => {
    const level = new Map([["2020-01", 1], ["2020-02", 1], ["2020-03", 1]]);
    assert.equal(forwardExcess(level, new Map([["2020-02", 1]]), { lag: 1, horizon: 1 }).size, 1);
    assert.equal(forwardExcess(level, new Map(), { lag: 1, horizon: 1 }).size, 0);
  });
});

describe("signal record: rank correlation", () => {
  it("is 1 for any increasing relationship and −1 for a decreasing one", () => {
    close(rankCorrelation([1, 2, 3, 4], [1, 8, 27, 64]), 1);
    close(rankCorrelation([1, 2, 3, 4], [4, 3, 2, 1]), -1);
  });

  it("gives tied values their average rank", () => {
    close(rankCorrelation([1, 1, 2], [1, 2, 3]), 0.8660254037844386);
  });

  it("cuts a sample into thirds", () => {
    assert.deepEqual(terciles([5, 1, 3, 2, 4, 6]), [3, 5]);
  });
});

/** A signal that cycles through 12 values, and forward returns that follow it with some noise. */
function synthetic(months: number, follow: number) {
  const signal: Monthly = new Map();
  const forward: Monthly = new Map();
  for (let i = 0; i < months; i++) {
    const m = addMonths("1990-01", i);
    const x = Math.sin(i * 0.7) + ((i * 7919) % 13) / 13;
    signal.set(m, x);
    forward.set(m, follow * x + (((i * 104729) % 17) / 17 - 0.5) * 2);
  }
  return { signal, forward };
}

describe("signal record: one signal against one asset", () => {
  it("finds a relationship that holds in both halves", () => {
    const { signal, forward } = synthetic(240, 2);
    const cell = scoreCell(signal, forward, { horizon: 3 })!;
    assert.equal(cell.n, 240);
    assert.ok(cell.ic > 0.5 && cell.t > 2.5, `ic ${cell.ic} t ${cell.t}`);
    assert.ok(cell.halves[0] > 0 && cell.halves[1] > 0);
    assert.ok(cell.spread > 0);
    assert.equal(cell.reliable, true);
  });

  it("does not call noise reliable, and needs five years of months", () => {
    const { signal, forward } = synthetic(240, 0);
    assert.equal(scoreCell(signal, forward)!.reliable, false);
    assert.equal(scoreCell(signal, forward, { from: "2014-01" }), null);
  });

  it("deflates the t-statistic for overlapping windows", () => {
    const { signal, forward } = synthetic(240, 2);
    const one = scoreCell(signal, forward, { horizon: 1 })!;
    const twelve = scoreCell(signal, forward, { horizon: 12 })!;
    close(one.ic, twelve.ic);
    assert.ok(twelve.t < one.t / 3);
  });
});

describe("signal record: the full table", () => {
  it("scores every pair and says where each reliable signal stands now", () => {
    const { signal, forward } = synthetic(240, 2);
    const view = buildRecord(
      [{ id: "s", label: "Signal", group: "g", series: signal, format: (v) => v.toFixed(1) }],
      [
        { id: "a", label: "Asset A", forward },
        { id: "b", label: "Asset B", forward: synthetic(240, 0).forward },
      ],
    );
    assert.equal(view.tested, 2);
    assert.deepEqual(view.now.map((n) => n.asset), ["a"]);
    const now = view.now[0];
    const last = [...signal.values()].pop()!;
    assert.equal(now.display, last.toFixed(1));
    const [lo, hi] = terciles([...signal.values()]);
    assert.equal(now.tercile, last >= hi ? "top" : last <= lo ? "bottom" : "middle");
    assert.ok(Number.isFinite(now.after) && Number.isFinite(now.overall));
  });
});
