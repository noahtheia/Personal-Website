import { championOf, freezePrediction, recordSaleResult, revalueAll } from "../engine.ts";
import { nowIso, slugUrl } from "../ids.ts";
import type { FarmlandDb } from "../types.ts";
import { opportunityToListing } from "./score.ts";
import type { Opportunity } from "./types.ts";

/** When a tracked opportunity sells at a stated price, add the comp and resolve the forward prediction. */
export function feedSoldOpportunity(db: FarmlandDb, row: Opportunity): boolean {
  if (row.listingStatus !== "sold" || row.soldPricePerAcre == null || !(row.soldPricePerAcre > 0)) return false;
  const tracked = row.score?.flagged || ["reviewing", "pursue", "bid", "won", "lost"].includes(row.triageStatus);
  if (!tracked) return false;
  // Without a past sale date the sale would be filed as today's and skew later values.
  if (!row.auctionDate || row.auctionDate > nowIso().slice(0, 10)) return false;
  const listingId = `src_${row.id}`;
  let listing = db.listings.find((item) => item.id === listingId || (row.originalListingUrl && item.url === row.originalListingUrl));
  if (!listing) {
    listing = opportunityToListing(row, listingId);
    listing.status = "upcoming";
    db.listings.push(listing);
    const champion = championOf(db);
    revalueAll(db, champion);
    listing = db.listings.find((item) => item.id === listingId) ?? listing;
    const valuation = db.valuations.find((item) => item.listingId === listing!.id);
    if (valuation) freezePrediction(db, listing, valuation);
  }
  recordSaleResult(db, listing.id, row.soldPricePerAcre);
  const compId = row.originalListingUrl ? `result:${slugUrl(row.originalListingUrl)}` : `result:${listing.id}`;
  if (!db.comps.some((comp) => comp.id === compId)) {
    db.comps.push({
      id: compId,
      source: row.sourceName,
      auction: row.name,
      tract: "1",
      county: row.county ?? "",
      region: null,
      saleDate: row.auctionDate || nowIso().slice(0, 10),
      seller: row.name,
      sellerType: "unknown",
      acres: row.totalAcres,
      pi: row.overridePi ?? row.productivityIndex,
      pricePerAcre: row.soldPricePerAcre,
      nTracts: row.tracts,
      method: row.saleType,
      landUse: "unknown",
      countyMedian: null,
      url: row.originalListingUrl,
      actualRentPerAcre: row.overrideRentPerAcre,
      tillableAcres: row.overrideTillableAcres ?? row.tillableAcres,
      energyLease: (row.score?.energyLeases.length ?? 0) > 0,
    });
  }
  return true;
}
