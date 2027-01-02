import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nearbyCountyRent, parseDealForm } from "./return-inputs.ts";
import type { CountyRef } from "./types.ts";
import { computeReturns, sensitivity, type ReturnInputs } from "./returns.ts";
import { DEFAULT_UNDERWRITING, mergeUnderwriting, parseUnderwritingForm, UNDERWRITING_GROUPS, type UnderwritingAssumptions } from "./underwriting.ts";

/** The playbook's worked example: $11,000 an acre. Simplified to fully tillable with no tax bill. */
const farm: ReturnInputs = {
  fairValuePerAcre: 11000, croplandValuePerAcre: 11000, totalAcres: 80, tillableAcres: 80, tillableEstimated: false, pi: 120,
  marketRentPerAcre: 265, currentRentPerAcre: null, leaseOpen: false, propertyTaxTotal: 0, drainage: null, wetAcres: null,
  splitClue: null, splitAcres: null, splitProceeds: null, energyDeveloperSigned: false,
};
const a = DEFAULT_UNDERWRITING;
const near = (actual: number | null, expected: number, tolerance: number) => {
  assert.ok(actual != null && Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
};

describe("return calculator", () => {
  it("defaults to an 8% target and its bid earns exactly that", () => {
    assert.equal(a.targetReturn, 0.08);
    const bid = computeReturns(farm, a).farmOnlyBidPerAcre!;
    assert.ok(bid > 0 && bid < 11000);
    near(computeReturns(farm, a, { testPricePerAcre: bid }).farmOnly, 0.08, 1e-6);
  });

  it("matches a hand-built cash flow", () => {
    const simple: UnderwritingAssumptions = { ...a, holdYears: 1, landGrowth: 0.1, buyCostPct: 0, saleCostPct: 0, managementPct: 0, insurancePerAcre: 0 };
    // Pay 11,000, collect 265, sell for 12,100.
    near(computeReturns(farm, simple).atFairValue, (265 + 12100) / 11000 - 1, 1e-6);
  });

  it("never bids above as-is value, even with a low target", () => {
    const low = computeReturns(farm, { ...a, targetReturn: 0.01 });
    near(low.farmOnlyBidPerAcre, 11000, 1e-6);
    near(low.walkAwayPerAcre, 11000, 1e-6);
  });

  it("does not count an improvement until its numbers are entered", () => {
    const clue = computeReturns({ ...farm, drainage: "needs work", splitClue: "The listing mentions a house." }, a);
    assert.deepEqual(clue.levers.filter((l) => l.key !== "discount").map((l) => l.status), ["needs input", "needs input", "needs input"]);
    assert.equal(clue.walkAwayPerAcre, clue.farmOnlyBidPerAcre);
  });

  it("marks wet ground down until it is tiled, and raises only the walk-away price", () => {
    const wet = computeReturns({ ...farm, wetAcres: 20 }, a);
    near(wet.asIsValuePerAcre, 11000 - (20 * 40 * 40) / 80, 1e-6);
    assert.ok(wet.farmOnlyBidPerAcre! < computeReturns(farm, a).farmOnlyBidPerAcre!);
    assert.ok(wet.walkAwayPerAcre! > wet.farmOnlyBidPerAcre!);
  });

  it("uses a low current rent for the farm-only bid and the reset only for the walk-away price", () => {
    const low = computeReturns({ ...farm, currentRentPerAcre: 200 }, a);
    assert.ok(low.farmOnlyBidPerAcre! < computeReturns(farm, a).farmOnlyBidPerAcre!);
    assert.ok(low.walkAwayPerAcre! > low.farmOnlyBidPerAcre!);
    const high = computeReturns({ ...farm, currentRentPerAcre: 320 }, a);
    assert.equal(high.levers.find((l) => l.key === "lease")?.status, "not available");
  });

  it("keeps energy out of both bids", () => {
    const plain = computeReturns(farm, a);
    const signed = computeReturns({ ...farm, energyDeveloperSigned: true }, { ...a, solarRentPerAcre: 9000 });
    assert.equal(signed.farmOnlyBidPerAcre, plain.farmOnlyBidPerAcre);
    assert.equal(signed.walkAwayPerAcre, plain.walkAwayPerAcre);
    const solar = signed.energy.find((e) => e.key === "solar")!;
    assert.equal(solar.odds, a.energyOddsFiled);
    assert.ok(solar.weighted! > plain.atFairValue! && solar.weighted! < solar.ifBuilt!);
  });

  it("labels a farm by its asking price", () => {
    const bid = computeReturns(farm, a).farmOnlyBidPerAcre!;
    assert.equal(computeReturns(farm, a).status, "no price");
    assert.equal(computeReturns(farm, a, { askingPricePerAcre: bid - 1 }).status, "meets");
    assert.equal(computeReturns(farm, a, { askingPricePerAcre: bid + 1 }).status, "short");
    const low = { ...farm, currentRentPerAcre: 200 };
    const r = computeReturns(low, a);
    assert.equal(computeReturns(low, a, { askingPricePerAcre: (r.farmOnlyBidPerAcre! + r.walkAwayPerAcre!) / 2 }).status, "meets with work");
  });

  it("does not call a farm a match on unknown soil or estimated acres", () => {
    assert.equal(computeReturns({ ...farm, pi: null }, a, { askingPricePerAcre: 5000 }).status, "check facts");
    assert.equal(computeReturns({ ...farm, tillableEstimated: true }, a, { askingPricePerAcre: 5000 }).status, "check facts");
    assert.equal(computeReturns({ ...farm, pi: null }, a, { askingPricePerAcre: 12000 }).status, "short");
  });

  it("fills a missing county rent from the four nearest counties", () => {
    const rents: [string, number][] = [["McLean", 326], ["Ford", 294], ["La Salle", 277], ["Grundy", 291], ["Alexander", 90]];
    const counties = rents.map(([county, usdaCashRent2026]) => ({ county, usdaCashRent2026 }) as unknown as CountyRef);
    near(nearbyCountyRent("Livingston", counties), 292.5, 1e-9);
    assert.equal(nearbyCountyRent("Livingston", counties.slice(0, 3)), null);
  });

  it("names what is missing instead of guessing", () => {
    const r = computeReturns({ ...farm, tillableAcres: null, marketRentPerAcre: null }, a);
    assert.equal(r.status, "incomplete");
    assert.equal(r.problems.length, 2);
    assert.equal(r.farmOnlyBidPerAcre, null);
  });

  it("earns more with a bigger discount and faster growth", () => {
    const rows = sensitivity(farm, a);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i].cells[1].value! > rows[i - 1].cells[1].value!);
    assert.ok(rows[0].cells[2].value! > rows[0].cells[0].value!);
  });
});

describe("underwriting settings", () => {
  it("fills missing saved values from the defaults", () => {
    assert.deepEqual(mergeUnderwriting(undefined), a);
    assert.equal(mergeUnderwriting({ targetReturn: 0.07 }).targetReturn, 0.07);
    assert.equal(mergeUnderwriting({ targetReturn: 0.07 }).holdYears, a.holdYears);
  });

  it("round-trips the whole settings form", () => {
    const form = new FormData();
    for (const field of UNDERWRITING_GROUPS.flatMap((g) => g.fields)) {
      form.set(field.key, String(field.unit === "percent" ? Number((a[field.key] * 100).toFixed(4)) : a[field.key]));
    }
    const back = parseUnderwritingForm(form, a);
    for (const key of Object.keys(a) as (keyof typeof a)[]) near(back[key], a[key], 1e-9);
    form.set("targetReturn", "7.5");
    near(parseUnderwritingForm(form, a).targetReturn, 0.075, 1e-9);
    form.set("targetReturn", "abc");
    assert.throws(() => parseUnderwritingForm(form, a));
  });

  it("needs both halves of a split and rejects negative facts", () => {
    const form = new FormData();
    form.set("wetAcres", "12");
    form.set("splitProceeds", "$250,000");
    assert.throws(() => parseDealForm(form), /both/);
    form.set("splitAcres", "20");
    assert.deepEqual(parseDealForm(form), { wetAcres: 12, splitAcres: 20, splitProceeds: 250000, propertyTaxTotal: null });
    form.set("wetAcres", "-1");
    assert.throws(() => parseDealForm(form), /Wet acres/);
  });
});
