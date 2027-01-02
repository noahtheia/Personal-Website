import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compactBacktests } from "./backtest-store.ts";
import type { FarmlandDb } from "./types.ts";

describe("backtest snapshot", () => {
  it("keeps the latest run per model and drops point arrays", () => {
    const report = {
      method: "walk_forward" as const,
      modelVersionId: "m1",
      metrics: { n: 1, mdape: 0.1, mape: 0.1, bias: 0, within5: 1, within10: 1, within15: 1, intervalCoverage: 1, claimedCoverage: 0.68 },
      rentMetrics: null,
      segments: [],
      misses: [],
      points: [{ compId: "c1" }],
      trend: [],
    };
    const db = {
      backtests: [
        { id: "old", modelVersionId: "m1", ranAt: "2026-01-01", walkForward: report, leaveOneOut: { ...report, method: "leave_one_out" } },
        { id: "new", modelVersionId: "m1", ranAt: "2026-02-01", walkForward: report, leaveOneOut: { ...report, method: "leave_one_out" } },
      ],
    } as unknown as FarmlandDb;
    const compact = compactBacktests(db);
    assert.equal(compact.backtests.length, 1);
    assert.equal(compact.backtests[0].id, "new");
    assert.equal(compact.backtests[0].walkForward.points.length, 0);
    assert.equal(compact.backtests[0].walkForward.metrics.mdape, 0.1);
  });
});
