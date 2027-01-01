import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { grossYield, holdIrr, maxPriceForIrr, priceForYield } from "./math.ts";

describe("farmland yield and IRR", () => {
  it("computes gross yield as rent over price", () => {
    assert.equal(grossYield(280, 7000), 0.04);
    assert.equal(priceForYield(280, 0.04), 7000);
  });

  it("solves a hold IRR and the matching max bid", () => {
    const irr = holdIrr({
      pricePerAcre: 7000,
      rentPerAcre: 280,
      holdYears: 7,
      appreciation: 0.03,
      closingCostPct: 0.02,
      saleCostPct: 0.05,
    });
    assert.ok(irr != null && irr > 0.05 && irr < 0.12);

    const maxBid = maxPriceForIrr(0.1, {
      rentPerAcre: 280,
      holdYears: 7,
      appreciation: 0.03,
      closingCostPct: 0.02,
      saleCostPct: 0.05,
    });
    assert.ok(maxBid != null && maxBid > 1000);
    const atMax = holdIrr({
      pricePerAcre: maxBid!,
      rentPerAcre: 280,
      holdYears: 7,
      appreciation: 0.03,
      closingCostPct: 0.02,
      saleCostPct: 0.05,
    });
    assert.ok(atMax != null && Math.abs(atMax - 0.1) < 0.002);
  });
});
