import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildGaps, marketComposite } from "./market-gaps.ts";
import type { Snapshots } from "./macro-pillars.ts";
import { addMonths, type Monthly, type SeriesPoint } from "./macro-series.ts";

const fmt = (v: number) => v.toFixed(1);

/** Monthly points that wobble around `level`, then end at `last`. */
function wobble(start: string, months: number, level: number, last?: number): SeriesPoint[] {
  const out: SeriesPoint[] = [];
  for (let i = 0; i < months; i++) out.push([addMonths(start, i), level + ((i % 4) - 1.5) * 0.1]);
  if (last != null) out.push([addMonths(start, months), last]);
  return out;
}

const asMap = (points: SeriesPoint[]): Monthly => new Map(points);
const stored = (points: SeriesPoint[], freq: "M" | "Q" = "M") => ({ name: "", source: "", sourceUrl: "", detail: "", unit: "", freq, points });
const snapshot = (series: Record<string, SeriesPoint[]>) => ({
  generatedAt: "",
  series: Object.fromEntries(Object.entries(series).map(([k, v]) => [k, stored(v)])),
});

describe("market gaps: the market side", () => {
  it("averages each component's score against its own prior 10 years", () => {
    const up = marketComposite(
      [
        { id: "a", label: "A", series: asMap(wobble("2000-01", 120, 5, 50)), sign: 1, format: fmt },
        { id: "b", label: "B", series: asMap(wobble("2000-01", 120, 5, -50)), sign: 1, format: fmt },
        { id: "c", label: "C", series: asMap(wobble("2000-01", 120, 5, 50)), sign: 1, format: fmt },
      ],
      "2009-01",
    );
    assert.equal(up.series.get("2010-01"), 1, "(3 − 3 + 3) / 3, each clipped at ±3");
    assert.deepEqual(up.components.map((c) => [c.id, c.score]), [["a", 3], ["c", 3], ["b", -3]]);
    assert.deepEqual(up.components.map((c) => [c.id, c.percentile, c.since]), [["a", 100, "2000-01"], ["c", 100, "2000-01"], ["b", 0, "2000-01"]], "each reading against every earlier one");
  });
});

describe("market gaps: all three", () => {
  it("sets the market sides against the indexes and the priced path against the rule", () => {
    // Policy: fed funds 4%, 2-year 3.5%, core PCE inflation 3%, r* 1%, output gap 0:
    // Taylor rule = 1 + 3 + 0.5 × 1 = 4.5, so markets price −0.5 pp and the rule +0.5 pp.
    const months = 30;
    const flat = (v: number): SeriesPoint[] => Array.from({ length: months }, (_, i) => [addMonths("2019-01", i), v]);
    const pce = Array.from({ length: months }, (_, i) => ({ date: addMonths("2019-01", i), value: 100 * 1.03 ** (i / 12) }));
    const quarters: SeriesPoint[] = Array.from({ length: 10 }, (_, i) => [`${2019 + Math.floor(i / 4)}-Q${(i % 4) + 1}`, 0]);
    const s = {
      us: snapshot({}),
      global: snapshot({}),
      activity: snapshot({}),
      nowcast: { ...snapshot({}), quarters: [] },
      assets: snapshot({}),
      markets: snapshot({ fed_funds: flat(4), t2y: flat(3.5) }),
      signals: {
        generatedAt: "",
        series: {
          rstar_lw: stored(quarters.map(([q]) => [q, 1]), "Q"),
          output_gap_lw: stored(quarters, "Q"),
        },
      },
      inflation: { cpiContributions: { indexes: { corePce: pce, headlinePce: pce } } },
    } as unknown as Snapshots;
    const gaps = buildGaps(s, { growth: new Map(), inflation: new Map() });
    assert.deepEqual(gaps.map((g) => g.id), ["growth", "inflation", "policy"]);
    assert.equal(gaps[0].latest, null, "no market data, no growth gap");
    const policy = gaps[2].latest!;
    assert.ok(Math.abs(policy.market - -0.5) < 1e-9);
    assert.ok(Math.abs(policy.macro - 0.5) < 1e-6, String(policy.macro));
    assert.ok(Math.abs(policy.gap - -1) < 1e-6);
    assert.equal(gaps[2].reading, "Markets price a lower path for rates than the rule calls for.");
  });
});
