import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { accuracy, buildNowcastView, errors, finalNowcast, nowcastGdpYoy, trackedPath, type NowcastQuarter, type NowcastSnapshot } from "./nowcast.ts";

function quarter(q: string, parts: Partial<NowcastQuarter> = {}): NowcastQuarter {
  return { quarter: q, advance: null, advanceDate: null, gdpnow: [], gdpnowReleases: [], nyfed: [], ...parts };
}

const Q2 = quarter("2026-Q2", {
  advance: 1.5,
  advanceDate: "2026-07-30",
  gdpnow: [["2026-05-01", 2.0], ["2026-07-29", 2.4]],
  gdpnowReleases: ["Initial nowcast", "Final"],
  nyfed: [["2026-07-24", 2.82], ["2026-07-31", 2.85]],
});
const Q3 = quarter("2026-Q3", {
  advance: 3.37,
  advanceDate: "2026-10-29",
  gdpnow: [["2026-07-31", 2.1], ["2026-10-28", 3.27]],
  gdpnowReleases: ["Initial nowcast", "Final"],
  nyfed: [["2026-07-31", 2.0], ["2026-10-23", 2.6], ["2026-10-30", 2.67]],
});
const Q4 = quarter("2026-Q4", {
  gdpnow: [["2026-10-30", 2.2], ["2026-12-16", 1.66], ["2026-12-17", 1.4654]],
  gdpnowReleases: ["Initial nowcast", "Industrial production", "Housing starts, Imp. and exp. prices"],
  nyfed: [["2026-09-04", 2.5], ["2026-10-30", 2.9], ["2026-12-04", 2.95], ["2026-12-11", 3.0], ["2026-12-18", 3.0]],
});
const Q1_27 = quarter("2027-Q1", { nyfed: [["2026-12-04", 2.2], ["2026-12-11", 2.3], ["2026-12-18", 2.4]] });

describe("trackedPath", () => {
  it("follows the earliest quarter whose advance estimate is not out yet, skipping the New York Fed's next quarter", () => {
    const path = trackedPath([Q1_27, Q3, Q2, Q4], "nyfed");
    assert.deepEqual(path, [
      ["2026-07-24", 2.82],
      // Q2's last update came the day after its advance estimate: Q3 is tracked from then.
      ["2026-07-31", 2.0],
      ["2026-09-04", 2.5],
      ["2026-10-23", 2.6],
      ["2026-10-30", 2.9],
      ["2026-12-04", 2.95],
      ["2026-12-11", 3.0],
      ["2026-12-18", 3.0],
    ]);
  });

  it("gives GDPNow's own sequence of quarters", () => {
    assert.deepEqual(trackedPath([Q2, Q3, Q4], "gdpnow").map(([d]) => d), ["2026-05-01", "2026-07-29", "2026-07-31", "2026-10-28", "2026-10-30", "2026-12-16", "2026-12-17"]);
  });
});

describe("finalNowcast and accuracy", () => {
  it("takes each source's last update for the quarter", () => {
    assert.deepEqual(finalNowcast(Q3, "gdpnow"), ["2026-10-28", 3.27]);
    assert.deepEqual(finalNowcast(Q3, "nyfed"), ["2026-10-30", 2.67]);
    assert.equal(finalNowcast(Q1_27, "gdpnow"), null);
  });

  it("scores finals against the advance estimate, for released quarters only", () => {
    const qs = [Q2, Q3, Q4];
    const g = errors(qs, "gdpnow");
    assert.deepEqual(g.map(([q]) => q), ["2026-Q2", "2026-Q3"]);
    assert.ok(Math.abs(g[0][1] - 0.9) < 1e-9);
    assert.ok(Math.abs(g[1][1] - -0.1) < 1e-9);

    const a = accuracy(qs, "gdpnow");
    assert.equal(a.quarters, 2);
    assert.equal(a.from, "2026-Q2");
    assert.ok(Math.abs(a.mae! - 0.5) < 1e-9);
    assert.ok(Math.abs(a.rmse! - Math.sqrt((0.81 + 0.01) / 2)) < 1e-9);
    assert.equal(a.within1, 1);

    const late = accuracy(qs, "nyfed", "2026-Q3");
    assert.equal(late.quarters, 1);
    assert.equal(late.from, "2026-Q3");
    assert.ok(Math.abs(late.mae! - 0.7) < 1e-9);
    assert.equal(late.within1, 1);

    assert.deepEqual(accuracy([Q4], "nyfed"), { source: "nyfed", quarters: 0, from: null, mae: null, rmse: null, within1: null });
  });
});

describe("buildNowcastView", () => {
  const snapshot: NowcastSnapshot = { generatedAt: "2026-12-18T14:00:00Z", series: {}, quarters: [Q1_27, Q4, Q3, Q2] };

  it("describes the quarter in progress", () => {
    const v = buildNowcastView(snapshot)!;
    assert.equal(v.quarter, "2026-Q4");
    assert.equal(v.quarterLabel, "Q4 2026");
    assert.equal(v.latest.gdpnow!.day, "2026-12-17");
    assert.ok(Math.abs(v.latest.gdpnow!.change! - (1.4654 - 1.66)) < 1e-9);
    assert.deepEqual(v.latest.nyfed, { day: "2026-12-18", value: 3.0, change: 0, previousDay: "2026-12-11" });
    assert.deepEqual(v.currentChart.series.map((s) => [s.key, s.points.length]), [["gdpnow", 3], ["nyfed", 5]]);
  });

  it("lists every update day newest first, with GDPNow's releases", () => {
    const v = buildNowcastView(snapshot)!;
    assert.deepEqual(v.updates.map((u) => u.day), ["2026-12-18", "2026-12-17", "2026-12-16", "2026-12-11", "2026-12-04", "2026-10-30", "2026-09-04"]);
    const both = v.updates.find((u) => u.day === "2026-10-30")!;
    assert.equal(both.gdpnow, 2.2);
    assert.equal(both.gdpnowChange, null);
    assert.equal(both.releases, "Initial nowcast");
    assert.equal(both.nyfed, 2.9);
    assert.ok(Math.abs(both.nyfedChange! - 0.4) < 1e-9);
    assert.equal(v.updates[0].gdpnow, null);
    assert.equal(v.updates[0].releases, "");
  });

  it("reports the last released quarter and plots errors at quarter-end months", () => {
    const v = buildNowcastView(snapshot)!;
    assert.deepEqual(v.lastReleased, { quarter: "2026-Q3", quarterLabel: "Q3 2026", advance: 3.37, advanceDate: "2026-10-29", finals: { gdpnow: 3.27, nyfed: 2.67 } });
    assert.deepEqual(v.errorChart.series.map((s) => s.points.map(([d]) => d)), [["2026-06", "2026-09"], ["2026-06", "2026-09"]]);
    assert.equal(v.accuracy.all.gdpnow.quarters, 2);
    assert.equal(v.accuracy.common.gdpnow.from, "2026-Q2");
  });

  it("starts the common window at the New York Fed's first released quarter", () => {
    const older = quarter("2026-Q1", { advance: 2.0, advanceDate: "2026-04-30", gdpnow: [["2026-04-29", 2.5]] });
    const v = buildNowcastView({ ...snapshot, quarters: [older, ...snapshot.quarters] })!;
    assert.equal(v.accuracy.all.gdpnow.quarters, 3);
    assert.equal(v.accuracy.common.gdpnow.quarters, 2);
    assert.equal(v.accuracy.common.gdpnow.from, "2026-Q2");
  });

  it("returns null without a quarter in progress", () => {
    assert.equal(buildNowcastView(undefined), null);
    assert.equal(buildNowcastView({ ...snapshot, quarters: [Q2, Q3] }), null);
  });
});

describe("GDP growth with nowcasts for unpublished quarters", () => {
  const levels = new Map([
    ["2025-09", 100],
    ["2025-12", 101],
    ["2026-03", 102],
    ["2026-06", 103],
  ]);
  const q = (quarter: string, advance: number | null, gdpnow: [string, number][]): NowcastQuarter => ({ quarter, advance, advanceDate: advance == null ? null : "2026-10-30", gdpnow, gdpnowReleases: gdpnow.map(() => ""), nyfed: [] });

  it("chains unpublished quarters month by month from what was out by each month's end", () => {
    const out = nowcastGdpYoy(levels, [
      q("2026-Q3", 4, [["2026-08-10", 1], ["2026-10-29", 3]]),
      q("2026-Q4", null, [["2026-11-05", 1], ["2026-11-20", 2], ["2026-12-02", 5]]),
    ]);
    const yoy = (level: number, base: number) => (level / base - 1) * 100;
    const q3 = (g: number) => 103 * (1 + g / 100) ** 0.25;
    assert.deepEqual([...out.keys()], ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    assert.ok(Math.abs(out.get("2026-09")! - yoy(q3(1), 100)) < 1e-9, "August's update still stands in September");
    assert.ok(Math.abs(out.get("2026-10")! - yoy(q3(4), 100)) < 1e-9, "the advance estimate wins once out");
    assert.ok(Math.abs(out.get("2026-11")! - yoy(q3(4) * 1.02 ** 0.25, 101)) < 1e-9, "November's last update, not December's");
    assert.ok(Math.abs(out.get("2026-12")! - yoy(q3(4) * 1.05 ** 0.25, 101)) < 1e-9);
  });

  it("stops at the first quarter without an estimate, and adds nothing once BEA has published", () => {
    assert.equal(nowcastGdpYoy(levels, [q("2026-Q4", null, [["2026-11-05", 1]])]).size, 0);
    assert.equal(nowcastGdpYoy(levels, [q("2026-Q2", 2, [["2026-07-01", 2]])]).size, 0);
  });
});
