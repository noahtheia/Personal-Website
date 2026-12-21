import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ahead,
  buildRegimeRecord,
  changeAhead,
  convergence,
  flagConflicts,
  leadFit,
  regimeFamilies,
  regimeFlags,
  stateStat,
  valueAt,
  type RegimeAsset,
  type RegimeInputs,
} from "./regime-signals.ts";
import { addMonths, type Monthly } from "./macro-series.ts";

const START = "1990-01";
const N = 360;
const months = Array.from({ length: N }, (_, i) => addMonths(START, i));

/** A series that sits at +level for `block` months, then −level, and so on, with a small wobble. */
function blocks(block: number, level = 1, phase = 0): Monthly {
  return new Map(months.map((m, i) => [m, (Math.floor((i + phase) / block) % 2 ? -level : level) + 0.05 * Math.sin(i)]));
}

const inputs = (over: Partial<RegimeInputs> = {}): RegimeInputs => ({
  growth: blocks(24),
  inflation: blocks(36),
  marketGrowth: blocks(24, 1, 6),
  marketInflation: blocks(36, 1, 6),
  policyGap: blocks(30, 0.8),
  ...over,
});

describe("regime families", () => {
  const families = regimeFamilies(inputs());
  const [economy, policy, markets, growth, inflation] = families;

  it("places a month in its quadrant and measures how far it sits from the lines", () => {
    assert.deepEqual(
      families.map((f) => f.id),
      ["economy", "policy", "markets", "growth", "inflation"],
    );
    const first = economy.at(START)!;
    assert.equal(first.key, "overheating", "growth and inflation both start above trend");
    assert.ok(Math.abs(first.margin - 1) < 0.06);
    assert.equal(first.readings.length, 2);
    assert.equal(economy.at(addMonths(START, 24))!.key, "stagflation", "growth turns below trend after 24 months, inflation is still above");
    assert.equal(economy.at("1989-12"), null, "no reading, no state");
  });

  it("splits the quadrant by the rate path and the data by what markets price", () => {
    assert.equal(policy.at(START)!.key, "overheating:above");
    assert.equal(policy.at(addMonths(START, 30))!.key, "stagflation:below");
    assert.equal(policy.states.length, 8);
    assert.equal(markets.at(START)!.key, "overheating");
    assert.equal(growth.at(addMonths(START, 18))!.key, "up:down", "markets turn six months before the data");
    assert.equal(inflation.at(addMonths(START, 30))!.key, "up:down");
  });
});

/** A 3-month forward return that is 2 points higher after months in `key` of `family`. */
function forwardFor(at: (m: string) => { key: string } | null, key: string, extra = 2): Monthly {
  return new Map(months.map((m, i) => [m, 1 + (at(m)?.key === key ? extra : 0) + 0.8 * Math.sin(i * 1.7)]));
}

describe("stateStat", () => {
  const [economy] = regimeFamilies(inputs());

  it("finds the edge after months in a state and checks it in both halves", () => {
    const s = stateStat(economy.at, "overheating", forwardFor(economy.at, "overheating"), 3)!;
    assert.ok(s.inState > 60 && s.inState < N);
    assert.equal(s.months, N);
    assert.ok(s.edge > 0, "better after overheating months");
    assert.ok(Math.abs(s.after - s.average - s.edge) < 1e-9);
    assert.ok(s.halves.every((h) => h != null && h > 0));
    assert.ok(s.t > 2.5);
    assert.equal(s.passes, true);
  });

  it("does not pass on noise, and skips states with too few months", () => {
    const flat = new Map(months.map((m, i) => [m, Math.sin(i * 1.7)]));
    const s = stateStat(economy.at, "overheating", flat, 3)!;
    assert.equal(s.passes, false);
    const rare = regimeFamilies(inputs({ growth: new Map(months.map((m, i) => [m, i < 12 ? 1 : -1])) }))[0];
    assert.equal(stateStat(rare.at, "overheating", flat, 3), null, "12 months is under the minimum");
  });
});

describe("the record and its flags", () => {
  const families = regimeFamilies(inputs());
  const [economy, , , growth] = families;
  // Assets: one that does better after overheating, one that does worse after it, one that does better after
  // growth data above trend with markets pricing weaker.
  const assets: RegimeAsset[] = [
    { id: "a", label: "Asset A", short: "A", forward: { 3: forwardFor(economy.at, "overheating"), 12: forwardFor(economy.at, "overheating") } },
    { id: "b", label: "Asset B", short: "B", forward: { 3: forwardFor(economy.at, "overheating", -2), 12: forwardFor(economy.at, "overheating", -2) } },
    { id: "c", label: "Asset C", short: "C", forward: { 3: forwardFor(growth.at, "up:down", -3), 12: new Map() } },
  ];
  const latest = months[months.length - 1];
  const record = buildRegimeRecord(families, assets, latest);

  it("tests every state, asset and horizon with enough months, and finds each family's latest state", () => {
    assert.deepEqual(record.horizons, [3, 12]);
    assert.ok(record.tested > 0 && record.passed > 0);
    const econ = record.families[0];
    assert.equal(econ.from, START);
    assert.equal(econ.current!.date, latest);
    assert.equal(econ.current!.key, economy.at(latest)!.key);
    const over = econ.rows.find((r) => r.key === "overheating")!;
    assert.equal(over.cells[3][0]!.passes, true);
    assert.ok(over.cells[3][1]!.edge < 0);
    assert.equal(record.families[3].rows[0].cells[12][2], null, "no 12-month history for asset C");
  });

  it("flags the current state's passing assets, firm states first", () => {
    // Pin the latest month in overheating, and growth data above trend with markets pricing weaker.
    const now = "2019-12";
    const pinned = regimeFamilies(
      inputs({
        growth: new Map([...blocks(24)].map(([m, v]) => [m, m === now ? 0.1 : v])),
        inflation: new Map([...blocks(36)].map(([m, v]) => [m, m === now ? 1 : v])),
        marketGrowth: new Map([...blocks(24, 1, 6)].map(([m, v]) => [m, m === now ? -1 : v])),
      }),
    );
    const flags = regimeFlags(buildRegimeRecord(pinned, assets, now));
    const econ = flags.find((f) => f.family === "economy")!;
    assert.equal(econ.state.key, "overheating");
    assert.deepEqual(
      econ.hits.map((h) => h.asset).sort(),
      ["a", "b"],
    );
    assert.deepEqual(
      econ.borderline.map((r) => r.label),
      ["Growth index"],
      "growth at +0.1 sits within 0.25 of the line",
    );
    assert.ok(flags.indexOf(econ) === flags.length - 1 || flags.slice(flags.indexOf(econ)).every((f) => f.borderline.length > 0), "borderline flags come after firm ones");
  });

  it("lists an asset that one flag says did better and another worse", () => {
    const conflicts = flagConflicts([
      {
        family: "economy",
        familyTitle: "One",
        state: { key: "x", label: "X" },
        current: { key: "x", margin: 1, readings: [], date: latest },
        hits: [{ asset: "a", label: "Asset A", short: "A", stats: { 3: { inState: 30, months: 300, after: 5, average: 1, edge: 4, t: 3, halves: [1, 1], passes: true } } }],
        strength: 3,
        borderline: [],
        thinnest: 30,
      },
      {
        family: "growth",
        familyTitle: "Two",
        state: { key: "y", label: "Y" },
        current: { key: "y", margin: 1, readings: [], date: latest },
        hits: [{ asset: "a", label: "Asset A", short: "A", stats: { 12: { inState: 30, months: 300, after: -3, average: 1, edge: -4, t: -3, halves: [-1, -1], passes: true } } }],
        strength: 3,
        borderline: [],
        thinnest: 30,
      },
    ]);
    assert.deepEqual(conflicts, [{ asset: "a", label: "Asset A", better: ["One"], worse: ["Two"] }]);
  });
});

describe("what markets price for the data", () => {
  const market: Monthly = new Map(months.map((m, i) => [m, Math.sin(i / 5)]));
  const base: Monthly = new Map(months.map((m, i) => [m, Math.cos(i / 7)]));

  it("measures what a market reading adds and what its latest value implies", () => {
    const outcome: Monthly = new Map(months.map((m) => [m, 0.5 * base.get(m)! + 2 * market.get(m)!]));
    const fit = leadFit(outcome, [base], market)!;
    assert.ok(fit.r2With > 0.999);
    assert.ok(fit.r2Base < fit.r2With);
    assert.ok(Math.abs(fit.beta - 2) < 1e-6);
    const last = months[months.length - 1];
    assert.equal(fit.date, last);
    assert.ok(Math.abs(fit.implied - (0.5 * base.get(last)! + 2 * market.get(last)!)) < 1e-6);
  });

  it("falls back to the latest base reading within three months", () => {
    const short: Monthly = new Map([...base].slice(0, -2));
    assert.equal(valueAt(short, months[months.length - 1]), base.get(months[months.length - 3]));
    assert.equal(valueAt(new Map([...base].slice(0, -5)), months[months.length - 1]), null);
  });

  it("shifts a series back by the horizon, and measures the change ahead", () => {
    const x: Monthly = new Map([
      ["2020-01", 1],
      ["2020-02", 2],
      ["2020-04", 5],
    ]);
    assert.deepEqual([...ahead(x, 2)], [["2020-02", 5]]);
    assert.deepEqual([...changeAhead(x, 1)], [["2020-01", 1]]);
  });

  it("counts how often the data moved toward the market side", () => {
    // Markets sit 1 above the data every month; the data rise over the next 6 months two months in three.
    const data: Monthly = new Map(months.map((m, i) => [m, Math.floor(i / 6) % 3 === 2 ? -i : i]));
    const mkt: Monthly = new Map([...data].map(([m, v]) => [m, v + 1]));
    const c = convergence(data, mkt, 6)!;
    assert.equal(c.months, N - 6);
    assert.ok(c.toward > 0.5 && c.toward < 0.8);
    assert.equal(convergence(data, data, 6), null, "never apart");
  });
});
