import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  parseFieldLevelIndex,
  parseGenericDetail,
  parseHeartlandIndex,
  parseHertzIndex,
  parseHighPointIndex,
} from "./adapters.ts";
import { alertRecipient } from "./alerts.ts";
import { acresClose, dedupeKey, findDuplicate } from "./dedupe.ts";
import { statedLease, statedPi, statedTillable } from "./fields.ts";
import { parseEnergyLeases } from "./energy.ts";
import { parseUpgradeInputs } from "./upgrade.ts";
import { powerForCounty } from "../power.ts";
import { sourceDue } from "./run.ts";
import { scoreOpportunity } from "./score.ts";
import type { Opportunity, ParsedOpportunity } from "./types.ts";
import type { FarmlandDb, ModelVersion } from "../types.ts";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixture = (name: string) => readFileSync(path.join(dir, name), "utf8");

function parsed(partial: Partial<ParsedOpportunity>): ParsedOpportunity {
  return {
    sourceId: "a",
    sourceName: "A",
    sourceUrl: "https://example.com",
    originalListingUrl: "https://example.com/a",
    name: "Klinedinst farm",
    saleType: "auction_live",
    listingStatus: "upcoming",
    state: "IL",
    county: "Schuyler",
    townshipSectionRange: null,
    pins: [],
    totalAcres: 110,
    tillableAcres: null,
    tracts: null,
    productivityIndex: null,
    askingPriceTotal: null,
    pricePerAcre: null,
    auctionDatetimeCt: null,
    auctionDate: "2027-01-06",
    bidDeadlineCt: null,
    buyerPremiumPct: null,
    farmLeaseStatus: null,
    sellerType: "estate",
    agentName: null,
    agentPhone: null,
    soldPricePerAcre: null,
    notes: null,
    ...partial,
  };
}

describe("sourcing parsers", () => {
  it("reads Hertz Illinois auctions from the live calendar fixture and drops Iowa", () => {
    const rows = parseHertzIndex(fixture("hertz-auctions.html"), "https://www.hertz.ag/real-estate/auctions");
    assert.equal(rows.length, 3);
    assert.equal(rows[0].county, "Iroquois");
    assert.equal(rows[0].totalAcres, 270.19);
    assert.equal(rows[0].auctionDate, "2027-01-07");
    assert.equal(rows[0].productivityIndex, null);
    assert.equal(rows[0].tillableAcres, null);
  });

  it("reads the High Point Calhoun auction card", () => {
    const rows = parseHighPointIndex(fixture("highpoint-auctions.html"), "https://www.highpointlandcompany.com/land/auctions/");
    assert.equal(rows[0]?.county, "Calhoun");
    assert.equal(rows[0]?.totalAcres, 209.7);
  });

  it("reads the Heartland Stark County trust auction", () => {
    const rows = parseHeartlandIndex(fixture("heartland-farms.html"), "https://www.hbtbank.com/farms-for-sale");
    assert.equal(rows[0]?.county, "Stark");
    assert.equal(rows[0]?.totalAcres, 401.99);
    assert.equal(rows[0]?.sellerType, "trust");
  });

  it("reads Field Level acres, auction date, and leaves unstated PI blank", () => {
    const rows = parseFieldLevelIndex(fixture("fieldlevel-forsale.html"), "https://fieldlevelag.com/forsale");
    const bode = rows.find((row) => /Steiner/i.test(row.name));
    assert.equal(bode?.county, "Madison");
    assert.equal(bode?.totalAcres, 40);
    assert.equal(bode?.auctionDate, "2027-01-26");
    assert.equal(bode?.productivityIndex, null);
  });

  it("reads stated tillable acres, PI, and open lease on the Mitchell fixture", () => {
    const text = fixture("fieldlevel-mitchell.html");
    assert.equal(statedTillable(text), 68.16);
    assert.equal(statedPi(text), 131);
    assert.equal(statedLease(text), "open");
  });

  it("reads the Farmers National Ford County listing", () => {
    const row = parseGenericDetail("farmersnational", "Farmers National Company", "https://www.farmersnational.com/real-estate/properties", fixture("fnc-ford.html"), "https://www.farmersnational.com/real-estate/properties/l-2700093");
    assert.equal(row?.county, "Ford");
    assert.equal(row?.totalAcres, 421.9);
    assert.equal(row?.auctionDate, "2027-02-17");
    assert.equal(row?.farmLeaseStatus, "open");
    assert.equal(row?.productivityIndex, null);
  });

  it("reads the Ranch and Farm McDonough sale and its sold status", () => {
    const row = parseGenericDetail("ranchandfarm", "Ranch & Farm Auctions", "https://ranchandfarmauctions.com/auctions?state=IL", fixture("ranch-mcdonough.html"), "https://ranchandfarmauctions.com/auction-event/mcdonough-co-il-12011-acres-in-1-tract");
    assert.equal(row?.county, "McDonough");
    assert.equal(row?.totalAcres, 120.11);
    assert.equal(row?.listingStatus, "sold");
    assert.equal(row?.auctionDate, "2026-11-16");
  });
});

describe("dedupe, cadence, scoring", () => {
  it("treats acres within 1 percent as the same farm", () => {
    assert.equal(acresClose(270.19, 271), true);
    assert.equal(acresClose(270.19, 280), false);
    const existing = { ...parsed({}), id: "1", dedupeKey: dedupeKey(parsed({})), sourceUrls: [], triageStatus: "new", notesManual: null, overridePi: null, overrideTillableAcres: null, overrideRentPerAcre: null, score: null, dateFirstSeen: "", dateLastChecked: "", statusHistory: [] } as Opportunity;
    const match = findDuplicate([existing], parsed({ originalListingUrl: "https://other.example/x", name: "Klinedinst heirs", totalAcres: 110.4 }));
    assert.equal(match?.id, "1");
  });

  it("checks major firms twice a day in peak season", () => {
    const now = new Date("2027-01-15T12:00:00Z");
    assert.equal(sourceDue("major", "2027-01-15T01:00:00Z", now), false);
    assert.equal(sourceDue("major", "2027-01-14T20:00:00Z", now), true);
    assert.equal(sourceDue("local", "2027-01-10T12:00:00Z", now), false);
  });

  it("scores a motivated seller and leaves missing PI flagged", () => {
    const model: ModelVersion = {
      id: "mv2",
      version: 2,
      role: "champion",
      method: "v2-tillable",
      assumptions: {} as ModelVersion["assumptions"],
      createdAt: "",
      notes: "",
      promotedAt: null,
    };
    const db = {
      listings: [],
      comps: [],
      counties: [{ county: "Schuyler", region: "West", driveHoursFromChicago: 4, medianSalePricePerAcre: 9000, rentPerAcre: 280, notes: null }],
      piTierValues: [],
      modelVersions: [model],
      valuations: [],
      scrapePages: [],
      forwardPredictions: [],
      backtests: [],
      assumptionsHistory: [],
    } as unknown as FarmlandDb;
    const row = {
      ...parsed({}),
      id: "opp1",
      dedupeKey: "x",
      sourceUrls: [],
      triageStatus: "new",
      notesManual: null,
      overridePi: null,
      overrideTillableAcres: null,
      overrideRentPerAcre: null,
      score: null,
      dateFirstSeen: "",
      dateLastChecked: "",
      statusHistory: [],
    } as Opportunity;
    const score = scoreOpportunity(row, db, model, new Date("2027-01-02T12:00:00Z"));
    assert.ok(score.reasons.some((reason) => /Motivated seller/.test(reason)));
    assert.ok(score.completeness.includes("Missing PI"));
    assert.ok(score.completeness.includes("Missing tillable acres"));
    assert.equal(score.modelVersion, 2);
    assert.equal(score.modelVersionId, "mv2");
    const v3 = scoreOpportunity(row, db, { ...model, id: "mv3", version: 3, method: "v3-knn-calibrated" }, new Date("2027-01-02T12:00:00Z"));
    assert.equal(v3.modelVersionId, "mv3");
    assert.equal(v3.fairValuePerAcre, score.fairValuePerAcre);
  });

  it("reads county power proximity from the committed HIFLD lookup", () => {
    const power = powerForCounty("Champaign");
    assert.ok(power);
    assert.equal(power?.basis, "county centroid");
    assert.ok((power?.substationMiles ?? 99) < 5);
    assert.ok(power?.lineClass);
  });

  it("captures a stated wind lease payment and leaves a missing payment blank", () => {
    const paid = parseEnergyLeases("The farm has a wind lease paying $12,000 per turbine through 2034.");
    assert.equal(paid[0]?.type, "wind");
    assert.equal(paid[0]?.annualPayment, 12000);
    const unpaid = parseEnergyLeases("Subject to a solar lease on 40 acres.");
    assert.equal(unpaid[0]?.type, "solar");
    assert.equal(unpaid[0]?.annualPayment, null);
    assert.equal(unpaid[0]?.acresAffected, 40);
  });

  it("detects stated upgrade clues and leaves unstated drainage unknown", () => {
    const stated = parseUpgradeInputs("Pattern tiled. CRP expires 2028. Current cash rent $240 per acre.");
    assert.equal(stated.drainage, "pattern tiled");
    assert.equal(stated.crpExpiry, "2028");
    assert.equal(stated.currentRentPerAcre, 240);
    const missing = parseUpgradeInputs("Good black dirt farm.");
    assert.equal(missing.drainage, null);
    assert.equal(missing.currentRentPerAcre, null);
  });

  it("leaves email alerts off when the recipient is unset", () => {
    delete process.env.FARMLAND_ALERT_EMAIL;
    assert.equal(alertRecipient(), null);
  });
});
