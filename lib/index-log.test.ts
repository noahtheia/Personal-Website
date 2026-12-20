import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { appendReadings, emptyIndexLog, firstReadings, logStart, revisionStats, type IndexLogEntry } from "./index-log.ts";

describe("index log: appending", () => {
  it("adds a pillar's reading only when its month or value changes", () => {
    let { log, added } = appendReadings(emptyIndexLog(), "2026-12-20", { growth: { date: "2026-11", value: 0.04 }, labor: null });
    assert.equal(added, 1);
    ({ log, added } = appendReadings(log, "2026-12-21", { growth: { date: "2026-11", value: 0.04 } }));
    assert.equal(added, 0, "unchanged");
    ({ log, added } = appendReadings(log, "2026-12-22", { growth: { date: "2026-11", value: 0.1 }, labor: { date: "2026-11", value: -0.2 } }));
    assert.equal(added, 2);
    assert.deepEqual(log.readings.growth, [
      { logged: "2026-12-20", month: "2026-11", value: 0.04 },
      { logged: "2026-12-22", month: "2026-11", value: 0.1 },
    ]);
    assert.equal(logStart(log), "2026-12-20");
  });

  it("leaves the log it was given unchanged", () => {
    const before = appendReadings(emptyIndexLog(), "2026-12-20", { growth: { date: "2026-11", value: 0.04 } }).log;
    appendReadings(before, "2026-12-21", { growth: { date: "2026-12", value: 0.3 } });
    assert.equal(before.readings.growth.length, 1);
  });
});

describe("index log: revisions", () => {
  const entries: IndexLogEntry[] = [
    { logged: "2026-09-15", month: "2026-08", value: 0.5 },
    { logged: "2026-09-28", month: "2026-08", value: 0.6 },
    { logged: "2026-10-15", month: "2026-09", value: 0.2 },
    { logged: "2026-11-15", month: "2026-10", value: -0.1 },
    { logged: "2026-12-15", month: "2026-11", value: 0.3 },
  ];

  it("keeps each month's first reading", () => {
    assert.deepEqual(firstReadings(entries).get("2026-08"), { logged: "2026-09-15", value: 0.5 });
  });

  it("compares first readings with today's index, leaving out the latest month", () => {
    const current = new Map([["2026-08", 0.7], ["2026-09", 0.1], ["2026-10", -0.1], ["2026-11", 0.9]]);
    const stats = revisionStats(entries, current)!;
    assert.equal(stats.months, 3);
    assert.ok(Math.abs(stats.mean - (0.2 - 0.1 + 0) / 3) < 1e-9);
    assert.ok(Math.abs(stats.rms - Math.sqrt((0.04 + 0.01) / 3)) < 1e-9);
    assert.deepEqual(stats.largest, { month: "2026-08", first: 0.5, now: 0.7 });
  });

  it("needs a few settled months", () => {
    assert.equal(revisionStats(entries, new Map([["2026-10", 0], ["2026-11", 0]])), null);
  });
});
