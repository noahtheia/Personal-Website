import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCompositeIndex, componentScores, describeIndex, medianZAcross, moveDrivers, type ComponentReading, type IndexComponentInput } from "./macro-index.ts";
import { addMonths, type Monthly } from "./macro-series.ts";

/** A series that wobbles around `level` for `months`, then prints `last` values. */
function series(start: string, months: number, level: number, last: number[] = []): Monthly {
  const out: Monthly = new Map();
  for (let i = 0; i < months; i++) out.set(addMonths(start, i), level + ((i % 4) - 1.5) * 0.1);
  last.forEach((v, i) => out.set(addMonths(start, months + i), v));
  return out;
}

const fmt = (v: number) => v.toFixed(1);

function component(id: string, s: Monthly, sign: 1 | -1 = 1, extra: Partial<IndexComponentInput> = {}): IndexComponentInput {
  return { id, label: id, series: s, sign, format: fmt, ...extra };
}

describe("macro index: component scores", () => {
  it("needs five years of history, then signs and clips the z-score", () => {
    const s = series("2010-01", 72, 5, [50]);
    const up = componentScores(component("a", s));
    const down = componentScores(component("a", s, -1));
    assert.equal(up.has("2014-12"), false, "no score before 60 prior months");
    assert.equal(up.get("2016-01"), 3);
    assert.equal(down.get("2016-01"), -3);
  });

  it("uses a standardized series as is", () => {
    const s = new Map([["2020-01", 1.25]]);
    assert.equal(componentScores(component("z", s, -1, { standardized: true })).get("2020-01"), -1.25);
  });
});

describe("macro index: composite", () => {
  it("averages signed scores, reports breadth and the latest components", () => {
    const hot = series("2010-01", 120, 2, [4]);
    const loose = series("2010-01", 120, 4, [6]);
    const index = buildCompositeIndex([component("prices", hot), component("unemployment", loose, -1)], { start: "2016-01" });
    const last = index.latest!;
    assert.equal(last.date, "2020-01");
    assert.equal(last.n, 2);
    assert.equal(last.value, 0, "a +3 and a −3 cancel");
    assert.equal(last.breadth, 50);
    assert.deepEqual(index.components.map((c) => [c.id, c.score]), [["prices", 3], ["unemployment", -3]]);
  });

  it("weights components and reports each one's share of the weight", () => {
    const hot = series("2010-01", 120, 2, [4]);
    const loose = series("2010-01", 120, 4, [6]);
    const index = buildCompositeIndex([component("prices", hot, 1, { weight: 3 }), component("unemployment", loose, -1)], { start: "2016-01" });
    assert.equal(index.latest!.value, 1.5, "(3 × 3 + 1 × −3) / 4");
    assert.deepEqual(index.components.map((c) => [c.id, c.share]), [["prices", 0.75], ["unemployment", 0.25]]);
  });

  it("flags a reading past the last published month as an estimate", () => {
    const a = series("2010-01", 121, 2);
    const index = buildCompositeIndex(
      [component("pub", a), component("est", series("2010-01", 121, 2), 1, { estimatedAfter: "2019-12" }), component("old", a, 1, { estimatedAfter: "2020-01" })],
      { start: "2016-01" },
    );
    assert.deepEqual(index.components.map((c) => [c.id, c.estimated]), [["pub", false], ["est", true], ["old", false]]);
  });

  it("does not let estimates carry the index into a month too few components have published", () => {
    const pub = series("2010-01", 121, 2);
    const ahead = series("2010-01", 122, 2);
    const index = buildCompositeIndex([component("pub", pub), component("est", ahead, 1, { estimatedAfter: "2020-01" })], { start: "2016-01" });
    assert.equal(index.latest!.date, "2020-01");
  });

  it("carries a late component forward for a few months, then lets it drop", () => {
    const monthlyA = series("2010-01", 130, 1);
    const quarterly: Monthly = new Map();
    for (const [m, v] of series("2010-01", 125, 1)) if (Number(m.slice(5)) % 3 === 0 && m <= "2020-03") quarterly.set(m, v);
    const index = buildCompositeIndex(
      [component("a", monthlyA), component("q", quarterly, 1, { maxCarry: 5, minObs: 20 })],
      { start: "2019-01" },
    );
    const byDate = new Map(index.points.map((p) => [p.date, p]));
    assert.equal(byDate.get("2020-05")!.n, 2, "March print stands in for May");
    assert.equal(byDate.get("2020-09")!.n, 1, "and is dropped six months on");
    assert.equal(index.components.find((c) => c.id === "q"), undefined);
  });

  it("ends at the latest month at least half the components printed, within the cap", () => {
    const a = series("2010-01", 130, 1);
    const b = series("2010-01", 128, 1);
    const c = series("2010-01", 120, 1);
    const index = buildCompositeIndex([component("a", a), component("b", b), component("c", c)], { start: "2018-01" });
    assert.equal(index.latest!.date, addMonths("2010-01", 127));
    const capped = buildCompositeIndex([component("a", a), component("b", b)], { start: "2018-01", cap: "2019-06" });
    assert.equal(capped.latest!.date, "2019-06");
  });

  it("lists components that never score", () => {
    const index = buildCompositeIndex([component("long", series("2005-01", 120, 1)), component("short", series("2014-01", 10, 1))]);
    assert.deepEqual(index.missing, ["short"]);
  });
});

describe("macro index: cross-market median", () => {
  it("takes the median of each market's own z-score", () => {
    const markets = [0, 1, 2].map((k) => series("2010-01", 72, 10 * (k + 1), [10 * (k + 1) + k]));
    const z = medianZAcross(markets, { minMarkets: 3 });
    const last = z.get(addMonths("2010-01", 72))!;
    const single = medianZAcross([markets[1]], { minMarkets: 1 }).get(addMonths("2010-01", 72))!;
    assert.equal(last, single);
    assert.equal(medianZAcross(markets.slice(0, 2), { minMarkets: 3 }).size, 0);
  });
});

describe("macro index: bands", () => {
  it("describes the reading in words", () => {
    assert.equal(describeIndex(1.2).word, "Well above trend");
    assert.equal(describeIndex(0.3).word, "Above trend");
    assert.equal(describeIndex(0).word, "Near trend");
    assert.equal(describeIndex(-0.5).word, "Below trend");
    assert.equal(describeIndex(-1).word, "Well below trend");
  });
});

describe("macro index: what moved", () => {
  const reading = (id: string, scoreChange: number | null): ComponentReading => ({
    id,
    label: id,
    measure: "",
    date: "2024-01",
    value: 0,
    display: "0",
    score: 0,
    carried: false,
    scoreChange,
    share: 0.2,
    estimated: false,
  });
  const components = [reading("a", 0.4), reading("b", -0.2), reading("c", 0.8), reading("d", 0.02), reading("e", null)];

  it("ranks components by what they added to the move, divided across the components", () => {
    const up = moveDrivers({ components, change: { m1: 0.2, m3: null, m12: null } });
    assert.equal(up.direction, 1);
    assert.deepEqual(
      up.with.map((d) => [d.id, d.contribution]),
      [
        ["c", 0.16],
        ["a", 0.08],
      ],
    );
    assert.deepEqual([up.against?.id, up.against?.contribution], ["b", -0.04]);
  });

  it("reads a fall the other way and drops contributions under a hundredth", () => {
    const down = moveDrivers({ components, change: { m1: -0.1, m3: null, m12: null } });
    assert.deepEqual(
      down.with.map((d) => d.id),
      ["b"],
    );
    assert.equal(down.against?.id, "c");
  });

  it("has nothing to say without a change", () => {
    assert.deepEqual(moveDrivers({ components, change: { m1: null, m3: null, m12: null } }), { direction: 0, with: [], against: null });
    assert.equal(moveDrivers({ components, change: { m1: 0, m3: null, m12: null } }).with.length, 0);
  });
});
