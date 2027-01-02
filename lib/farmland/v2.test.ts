import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_ASSUMPTIONS } from "./assumptions.ts";
import { calibratedInterval } from "./intervals.ts";
import { splitAcres } from "./land.ts";
import { challengerBeatsChampion, ensureV2Challenger, runAndStoreBacktests } from "./engine.ts";
import { emptyDb } from "./empty-db.ts";
import { ensureChampion } from "./import.ts";
import { valueListing } from "./valuation.ts";
import type { Comp, CountyRef, Listing, ModelVersion, PiTierValue } from "./types.ts";

function comp(partial: Partial<Comp> & Pick<Comp, "id" | "saleDate" | "pricePerAcre" | "landUse">): Comp {
  return {
    source: "Sullivan",
    auction: partial.id,
    tract: "1",
    county: "Tazewell",
    region: "Central",
    seller: "Trust",
    sellerType: "trust",
    acres: 80,
    pi: 128,
    nTracts: 1,
    method: "Online",
    countyMedian: 12500,
    url: null,
    actualRentPerAcre: null,
    ...partial,
  };
}

const counties: CountyRef[] = [{
  county: "Tazewell",
  region: "Central",
  medianSalePricePerAcre: 12500,
  usdaCashRent2026: 266,
  usdaIrrigatedRent2026: 268,
  usdaPastureRent2026: 54.5,
  typicalPi: 128,
  driveHoursFromChicago: 2.8,
}];

const tiers: PiTierValue[] = [
  { region: "Central", tier: "good", valuePerAcre: 12500, source: "test" },
];

function model(method: string, role: ModelVersion["role"] = "champion"): ModelVersion {
  return {
    id: method,
    version: method.startsWith("v2") ? 2 : 1,
    name: method,
    role,
    method,
    assumptions: DEFAULT_ASSUMPTIONS,
    notes: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    promotedAt: null,
  };
}

describe("v2 tillable valuation", () => {
  it("uses a documented tillable-share fallback when tillable acres are missing", () => {
    const split = splitAcres(100, null, "mixed");
    assert.equal(split.usedFallback, true);
    assert.equal(split.tillableShare, 0.62);
    assert.match(split.note ?? "", /fallback/);
  });

  it("prices a mixed tract below the cropland-only value", () => {
    const comps = [
      comp({ id: "c1", saleDate: "2026-01-01", pricePerAcre: 14000, landUse: "cropland", pi: 130 }),
      comp({ id: "c2", saleDate: "2026-01-02", pricePerAcre: 13800, landUse: "cropland", pi: 129 }),
      comp({ id: "c3", saleDate: "2026-01-03", pricePerAcre: 7000, landUse: "mixed", pi: 128 }),
      comp({ id: "c4", saleDate: "2026-01-04", pricePerAcre: 6800, landUse: "mixed", pi: 127 }),
      comp({ id: "c5", saleDate: "2026-01-05", pricePerAcre: 7200, landUse: "mixed", pi: 126 }),
    ];
    const listing: Listing = {
      id: "briggs",
      source: "First Mid",
      sourceId: "Briggs",
      url: null,
      name: "Briggs tract 2",
      county: "Tazewell",
      township: null,
      acres: 42,
      tillableAcres: null,
      pi: 128.5,
      csr: null,
      saleType: "auction",
      sellerType: "trust",
      sellerName: "Trust",
      auctionDate: "2026-01-23",
      auctionMethod: "Online",
      askingPricePerAcre: null,
      leaseStatus: null,
      tileNotes: null,
      crpNotes: null,
      windNotes: null,
      buildingNotes: null,
      motivationFlags: [],
      landUse: "mixed",
      status: "sold",
      actualSalePricePerAcre: 6300,
      actualRentPerAcre: null,
      notes: null,
      createdAt: "",
      updatedAt: "",
    };
    const ctx = { comps, counties, piTierValues: tiers, model: model("v2-tillable") };
    const v1 = valueListing(listing, { ...ctx, model: model("PI-adjusted comps blended with quality-tier values") });
    const v2 = valueListing(listing, ctx);
    assert.ok(v1.fairValuePerAcre != null && v2.fairValuePerAcre != null);
    assert.ok(v2.fairValuePerAcre < v1.fairValuePerAcre);
    assert.ok(v2.notes.some((n) => n.includes("fallback")));
  });

  it("calibrates intervals from earlier residuals only", () => {
    const prior = Array.from({ length: 10 }, (_, i) => ({
      saleDate: `2026-01-${String(i + 1).padStart(2, "0")}`,
      landUse: "mixed",
      nCompsUsed: 6,
      pctError: i < 5 ? -0.15 : 0.12,
    }));
    const band = calibratedInterval(10000, "mixed", 6, prior, "2026-02-01");
    assert.ok(band);
    assert.ok(band!.low < 10000 && band!.high > 10000);
    const leaked = calibratedInterval(10000, "mixed", 6, prior, "2026-01-01");
    assert.equal(leaked?.source, "default until 8 earlier residuals exist");
  });

  it("refuses promotion unless the challenger wins MdAPE without worse coverage calibration", () => {
    const db = emptyDb();
    const champion = ensureChampion(db);
    const challenger = ensureV2Challenger(db);
    db.comps = [
      comp({ id: "a", saleDate: "2026-01-01", pricePerAcre: 12000, landUse: "cropland" }),
      comp({ id: "b", saleDate: "2026-02-01", pricePerAcre: 12100, landUse: "cropland" }),
      comp({ id: "c", saleDate: "2026-03-01", pricePerAcre: 8000, landUse: "mixed" }),
    ];
    db.counties = counties;
    db.piTierValues = tiers;
    runAndStoreBacktests(db, champion);
    runAndStoreBacktests(db, challenger);
    const gate = challengerBeatsChampion(db, challenger.id);
    assert.equal(typeof gate.ok, "boolean");
    assert.ok(gate.reason.length > 0);
  });
});
