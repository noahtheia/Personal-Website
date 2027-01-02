import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_ASSUMPTIONS } from "./assumptions.ts";
import { runBacktests } from "./backtest.ts";
import type { Comp, CountyRef, ModelVersion, PiTierValue } from "./types.ts";

const model: ModelVersion = {
  id: "m1",
  version: 1,
  name: "test",
  role: "champion",
  method: "test",
  assumptions: DEFAULT_ASSUMPTIONS,
  notes: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  promotedAt: "2026-01-01T00:00:00.000Z",
};

function comp(id: string, date: string, price: number, pi = 120): Comp {
  return {
    id,
    source: "Sullivan",
    auction: id,
    tract: "1",
    county: "McLean",
    region: "Central",
    saleDate: date,
    seller: "Estate",
    sellerType: "estate",
    acres: 80,
    pi,
    pricePerAcre: price,
    nTracts: 1,
    method: "Online",
    landUse: "cropland",
    countyMedian: 12000,
    url: null,
    actualRentPerAcre: null,
  };
}

const counties: CountyRef[] = [{
  county: "McLean",
  region: "Central",
  medianSalePricePerAcre: 12000,
  usdaCashRent2026: 326,
  usdaIrrigatedRent2026: null,
  usdaPastureRent2026: 70.5,
  typicalPi: 120,
  driveHoursFromChicago: 2.3,
}];

const tiers: PiTierValue[] = [
  { region: "Central", tier: "good", valuePerAcre: 12500, source: "test" },
];

describe("walk-forward backtest", () => {
  it("does not use a sale or any later sale as its own comp", () => {
    const comps = [
      comp("a", "2026-01-01", 12000),
      comp("b", "2026-02-01", 12100),
      comp("c", "2026-03-01", 12200),
      comp("d", "2026-04-01", 12300),
    ];
    const { walkForward, leaveOneOut } = runBacktests(comps, counties, tiers, model);
    const first = walkForward.points.find((p) => p.compId === "a");
    assert.ok(first);
    assert.equal(first?.nCompsUsed, 0);
    const later = walkForward.points.find((p) => p.compId === "d");
    assert.ok((later?.nCompsUsed ?? 0) > 0);
    assert.equal(leaveOneOut.points.length, 4);
    assert.ok((leaveOneOut.metrics.n ?? 0) >= 3);
  });

  it("caps neighbour pools instead of scanning every comp", async () => {
    const { neighbourPool } = await import("./backtest.ts");
    const many = Array.from({ length: 250 }, (_, i) => comp(`n${i}`, `2026-01-${String((i % 27) + 1).padStart(2, "0")}`, 12000));
    const byCounty = new Map([["McLean", many]]);
    const byRegion = new Map([["Central", many]]);
    const pool = neighbourPool(many[0], byCounty, byRegion, many);
    assert.equal(pool.length, 200);
    assert.ok(pool.length < many.length);
  });
});
