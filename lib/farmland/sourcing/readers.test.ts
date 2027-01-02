import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseClues } from "../clues.ts";
import { parseGenericDetail, recentFarmersNational, withDetail } from "./adapters.ts";
import { looksStale, statedAcres, statedAskPerAcre, statedDate, statedLease, statedPi, statedSeller, statedTillable } from "./fields.ts";
import { mergeParsed, remainingAfter, settleStatus } from "./run.ts";
import type { ParsedOpportunity } from "./types.ts";

const now = new Date("2027-01-02T12:00:00Z");
const row = (partial: Partial<ParsedOpportunity>): ParsedOpportunity => ({
  sourceId: "s", sourceName: "S", sourceUrl: "https://s.example", originalListingUrl: "https://s.example/1", name: "Farm", state: "IL", county: "Adams", pins: [],
  townshipSectionRange: null, totalAcres: 158, tillableAcres: null, tracts: null, pricePerAcre: null, totalPrice: null, auctionDate: null, saleType: null,
  listingStatus: "upcoming", productivityIndex: null, farmLeaseStatus: null, sellerType: null, soldPricePerAcre: null, notes: null, ...partial,
} as ParsedOpportunity);

describe("listing readers", () => {
  it("does not take the words Real Estate as an estate sale", () => {
    assert.equal(statedSeller("Smith Real Estate and Auction Company"), null);
    assert.equal(statedSeller("The Carnahan Estate Farm"), "estate");
  });

  it("reads an open lease as open", () => {
    assert.match(statedLease("The farm sells with an open farm lease for 2027.") ?? "", /open/i);
  });

  it("infers the year from the weekday and ignores the closing date", () => {
    assert.equal(statedDate("Closing on or before February 20, 2027. Auction Date: Thursday, January 14", now), "2027-01-14");
  });

  it("does not use a sold price as an asking price", () => {
    assert.equal(statedAskPerAcre("SOLD for $14,800 per acre"), null);
    assert.equal(statedAskPerAcre("Asking price: $13,100 per acre"), 13100);
  });

  it("keeps soil rating and tillable acres apart", () => {
    const text = "158 acres m/l. 107.19 acres tillable with a soil PI of 125.9.";
    assert.equal(statedPi(text), 125.9);
    assert.equal(statedTillable(text, 158), 107.19);
    assert.equal(statedAcres("158 acres m/l"), 158);
  });

  it("adds up tracts, and does not read a tract number as acres", () => {
    assert.equal(statedTillable("160 acres in 2 tracts. Tract 1 Surveyed Acres: 80.5+/- Tillable Acres: 75.5+/- Tract 2 Surveyed Acres: 79.5+/- Tillable Acres: 74+/-", 160), 149.5);
    assert.equal(statedTillable("30.50 acres, m/l. Tillable Acres See Parcel 1 Tillable Acres See Parcel 2", 30.5), null);
  });

  it("flags pages that only mention old years", () => {
    assert.equal(looksStale("Taxes paid in 2019. Listed 2020.", now), true);
    assert.equal(looksStale("2025 taxes payable 2026.", now), false);
  });
});

describe("listing clues", () => {
  it("reads recent tile and a shortfall in farmed acres", () => {
    assert.equal(parseClues("This farm has been recently tiled.").drainage, "tiled");
    assert.equal(parseClues("Approximately 73.6 acres currently being farmed").farmedAcres, 73.6);
  });

  it("does not treat an open house or no buildings as something to split off", () => {
    assert.equal(parseClues("Open house Saturday. No building improvements.").splitClue, null);
    assert.match(parseClues("Includes a farmhouse and timber.").splitClue ?? "", /house and timber/);
  });
});

describe("ingest run", () => {
  it("continues a list after the saved position and starts over at the end", () => {
    const id = (x: string) => x;
    assert.deepEqual(remainingAfter(["a", "b", "c"], null, id), ["a", "b", "c"]);
    assert.deepEqual(remainingAfter(["a", "b", "c"], "a", id), ["b", "c"]);
    assert.deepEqual(remainingAfter(["a", "b", "c"], "c", id), ["a", "b", "c"]);
    assert.deepEqual(remainingAfter(["a", "b", "c"], "gone", id), ["a", "b", "c"]);
  });

  it("expires an auction that has passed without a price", () => {
    assert.equal(settleStatus(row({ auctionDate: "2026-12-01" }), "2027-01-02").listingStatus, "expired");
    assert.equal(settleStatus(row({ auctionDate: "2027-01-14" }), "2027-01-02").listingStatus, "upcoming");
  });

  it("keeps facts from a farm's own page when only the calendar is read again", () => {
    const first = mergeParsed(undefined, row({ notes: "Recently tiled.", tillableAcres: 120, productivityIndex: 126, listingStatus: "pending" }), "2027-01-01");
    const again = mergeParsed(first, row({}), "2027-01-02");
    assert.equal(again.notes, "Recently tiled.");
    assert.equal(again.tillableAcres, 120);
    assert.equal(again.listingStatus, "pending");
    assert.equal(again.statusHistory.length, 0);
  });

  it("replaces a stored zero for tillable acres", () => {
    const stored = { ...mergeParsed(undefined, row({}), "2027-01-01"), tillableAcres: 0 };
    assert.equal(mergeParsed(stored, row({}), "2027-01-02").tillableAcres, null);
    assert.equal(mergeParsed(stored, row({ tillableAcres: 107.19 }), "2027-01-02").tillableAcres, 107.19);
  });

  it("takes only recent listing pages from the Farmers National sitemap", () => {
    const entry = (loc: string, mod: string) => `<url><loc>https://www.farmersnational.com${loc}</loc><lastmod>${mod}</lastmod></url>`;
    const xml = entry("/real-estate/properties/l-2", "2026-12-30T00:00:00Z") + entry("/real-estate/properties/l-1", "2026-12-20T00:00:00Z") + entry("/real-estate/properties/l-0", "2025-01-01T00:00:00Z") + entry("/assets/report.pdf", "2026-12-30T00:00:00Z");
    assert.deepEqual(recentFarmersNational(xml, now).map((r) => r.url.split("/").at(-1)), ["l-1", "l-2"]);
  });

  it("uses the calendar's total when a page leads with one tract", () => {
    const html = "<title>Alva Trust, Adams County, Illinois</title><body>Adams County, Illinois. 80 acres. Tract 1 Surveyed Acres: 80 Tillable Acres: 75 Tract 2 Surveyed Acres: 78 Tillable Acres: 74</body>";
    assert.equal(withDetail(row({}), html).tillableAcres, 149);
  });

  it("fills a calendar row from its page but not from another county's page", () => {
    const page = (county: string) => `<title>158 Acres ${county} County, Illinois</title><body>158 acres in ${county} County, Illinois. 107.19 acres tillable. Soil PI of 125.9.</body>`;
    assert.ok(parseGenericDetail("s", "S", "https://s.example", page("Adams"), "https://s.example/1"));
    assert.equal(withDetail(row({}), page("Adams")).productivityIndex, 125.9);
    assert.equal(withDetail(row({}), page("Knox")).productivityIndex, null);
  });
});
