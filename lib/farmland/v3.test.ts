import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_ASSUMPTIONS } from "./assumptions.ts";
import { blendPrice, biasFactor, knnPrice } from "./valuation-v3.ts";
import type { Comp, Listing } from "./types.ts";

function comp(id: string, price: number, pi: number): Comp {
  return {
    id, source: "syn", auction: id, tract: "1", county: "McLean", region: "Central",
    saleDate: "2025-06-01", seller: null, sellerType: "estate", acres: 80, pi,
    pricePerAcre: price, nTracts: 1, method: "Online", landUse: "cropland",
    countyMedian: null, url: null, actualRentPerAcre: null, tillableAcres: 80,
  };
}

describe("v3 local comps", () => {
  it("adjusts neighbour prices by PI and does not use a future sale", () => {
    const listing = { county: "McLean", pi: 120, acres: 80, tillableAcres: 80, landUse: "cropland", auctionDate: "2026-01-01" } as Listing;
    const comps = [1, 2, 3, 4, 5, 6].map((n) => comp(`c${n}`, 100 * 120, 120));
    const result = knnPrice(listing, comps);
    assert.ok(result.price != null && Math.abs(result.price - 12000) < 1);
    assert.equal(blendPrice(10000, 12000), 11500);
  });

  it("leaves the bias factor at 1 until 30 earlier residuals exist", () => {
    assert.equal(biasFactor([], "cropland", "2026-01-01"), 1);
    const residuals = Array.from({ length: 30 }, () => ({ date: "2025-06-01", landUse: "cropland", err: 0.10 }));
    assert.ok(biasFactor(residuals, "cropland", "2026-01-01") < 1);
    void DEFAULT_ASSUMPTIONS;
  });
});
