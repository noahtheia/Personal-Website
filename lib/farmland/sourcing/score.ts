import { driveHours, normalizeCounty, piTier } from "../counties.ts";
import { grossYield } from "../math.ts";
import { splitAcres } from "../land.ts";
import type { FarmlandDb, Listing, ModelVersion } from "../types.ts";
import { valueListing } from "../valuation.ts";
import { segmentMdapeFor } from "../backtest.ts";
import { powerForCounty } from "../power.ts";
import { holdIrr } from "../math.ts";
import { mergeAssumptions } from "../assumptions.ts";
import { restrictedOwnership } from "./fields.ts";
import { hasCautionLease, hasUpsideLease, parseEnergyLeases } from "./energy.ts";
import { buildUpgradeScenario, DEFAULT_UPGRADE_ASSUMPTIONS, type UpgradeAssumptions } from "./upgrade.ts";
import type { Opportunity, OpportunityScore, ParsedOpportunity } from "./types.ts";

const RESTRICTED_NOTE = "Restricted-state ownership rules apply (IA, KS, ND, SD, MN)";

export function opportunityToListing(row: Opportunity | ParsedOpportunity, id: string): Listing {
  const overrides = "overridePi" in row ? row : null;
  const pi = overrides?.overridePi ?? row.productivityIndex;
  const tillable = overrides?.overrideTillableAcres ?? row.tillableAcres;
  const seller = row.sellerType === "estate" || row.sellerType === "trust" ? "estate_trust" : row.sellerType === "lender" ? "other" : "unknown";
  return {
    id,
    source: row.sourceName,
    sourceId: row.sourceId,
    url: row.originalListingUrl,
    name: row.name,
    county: normalizeCounty(row.county ?? ""),
    township: row.townshipSectionRange,
    acres: row.totalAcres,
    tillableAcres: tillable,
    pi,
    csr: null,
    saleType: row.saleType?.startsWith("auction") || row.saleType === "sealed_bid" ? "auction" : "listing",
    sellerType: seller,
    sellerName: row.name,
    auctionDate: row.auctionDate,
    auctionMethod: row.saleType,
    askingPricePerAcre: row.pricePerAcre,
    leaseStatus: row.farmLeaseStatus,
    tileNotes: null,
    crpNotes: null,
    windNotes: null,
    buildingNotes: null,
    motivationFlags: row.sellerType === "estate" || row.sellerType === "trust" || row.sellerType === "lender" ? ["motivated"] : [],
    landUse: "unknown",
    status: row.listingStatus === "sold" ? "sold" : "upcoming",
    actualSalePricePerAcre: row.soldPricePerAcre,
    actualRentPerAcre: overrides?.overrideRentPerAcre ?? null,
    notes: row.notes,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function scoreOpportunity(row: Opportunity, db: FarmlandDb, model: ModelVersion, now = new Date(), upgradeAssumptions: UpgradeAssumptions = DEFAULT_UPGRADE_ASSUMPTIONS): OpportunityScore {
  const listing = opportunityToListing(row, row.id);
  if (row.overrideRentPerAcre != null) listing.actualRentPerAcre = row.overrideRentPerAcre;
  const valuation = valueListing(listing, {
    comps: db.comps,
    counties: db.counties,
    piTierValues: db.piTierValues,
    model,
    segmentMdape: segmentMdapeFor(db.backtests.filter((b) => b.modelVersionId === model.id).at(-1)?.walkForward ?? null, listing),
  });

  const rent = row.overrideRentPerAcre ?? valuation.expectedRentPerAcre;
  const split = splitAcres(row.totalAcres, listing.tillableAcres, listing.landUse);
  const farmRent = rent != null && split.tillableShare != null ? rent * split.tillableShare : null;
  const ask = row.pricePerAcre;
  const yieldAtMax = valuation.maxBidPerAcre != null && farmRent != null ? grossYield(farmRent, valuation.maxBidPerAcre) : null;
  const hours = db.counties.find((c) => normalizeCounty(c.county) === listing.county)?.driveHoursFromChicago ?? driveHours(listing.county);
  const completeness: string[] = [];
  if (listing.pi == null) completeness.push("Missing PI");
  if (row.tillableAcres == null && row.overrideTillableAcres == null) completeness.push("Missing tillable acres");
  if (row.farmLeaseStatus == null) completeness.push("Missing lease status");
  if (row.pricePerAcre == null && row.soldPricePerAcre == null) completeness.push("No asking or sold price");

  const reasons: string[] = [];
  let score = 0;
  const priceForScreen = ask ?? valuation.fairValuePerAcre;
  if (priceForScreen != null && valuation.maxBidPerAcre != null && priceForScreen <= valuation.maxBidPerAcre) {
    score += 25;
    reasons.push(ask != null ? "Asking price is at or below the max bid" : "No ask; fair value is at or below the max bid");
  }
  if (yieldAtMax != null && yieldAtMax >= 0.04) {
    score += 15;
    reasons.push("Gross yield at the max bid is at least 4% on tillable acres");
  }
  if (row.sellerType === "estate" || row.sellerType === "trust" || row.sellerType === "lender" || row.saleType === "estate" || row.saleType === "foreclosure" || row.saleType === "tax_deed") {
    score += 15;
    reasons.push(`Motivated seller signal: ${row.sellerType ?? row.saleType}`);
  }
  if (row.farmLeaseStatus === "open") {
    score += 10;
    reasons.push("Lease is open");
  }
  if (row.auctionDate) {
    const days = (Date.parse(`${row.auctionDate}T12:00:00Z`) - now.getTime()) / 86400000;
    if (days >= 0 && days <= 14) {
      score += 10;
      reasons.push("Auction is within 14 days");
    }
  }
  if (hours != null && hours <= 4) {
    score += 10;
    reasons.push(`About ${hours.toFixed(1)} hours from Chicago`);
  }
  if (listing.pi != null && (piTier(listing.pi) === "good" || piTier(listing.pi) === "excellent")) {
    score += 10;
    reasons.push(`PI ${listing.pi} is good or excellent`);
  }
  if (!restrictedOwnership(row.state)) {
    score += 5;
    reasons.push("Illinois ownership is open to a taxable investor LLC");
  } else {
    reasons.push(RESTRICTED_NOTE);
  }

  const power = powerForCounty(row.county);
  if (power?.nearPower) {
    score += 8;
    reasons.push(...power.reasons.map((reason) => `${reason} (county centroid; option value, not fair value)`));
  }
  const text = [row.name, row.notes, row.notesManual].filter(Boolean).join(" ");
  const energyLeases = parseEnergyLeases(text);
  if (hasUpsideLease(energyLeases)) {
    score += 6;
    reasons.push(`existing ${energyLeases.filter((lease) => lease.type !== "pore_space").map((lease) => lease.type.replace("_", " ")).join(", ")} lease`);
  }
  if (hasCautionLease(energyLeases)) reasons.push("pore-space or CO2 lease: caution, not a score boost");

  const assumptions = mergeAssumptions(model.assumptions);
  const upgrade = buildUpgradeScenario({
    text,
    pi: listing.pi,
    acres: row.totalAcres,
    tillableAcres: listing.tillableAcres,
    fairValuePerAcre: valuation.fairValuePerAcre,
    dollarsPerPi: valuation.dollarsPerPi,
    purchasePricePerAcre: ask ?? valuation.fairValuePerAcre,
    assumptions: upgradeAssumptions,
    holdYears: assumptions.holdYears,
    appreciation: assumptions.baseAppreciation,
    closingCostPct: assumptions.closingCostPct,
    saleCostPct: assumptions.saleCostPct,
  });
  if (upgrade.reasons.length) {
    score += 5;
    reasons.push(...upgrade.reasons);
  }

  const energyIncome = energyLeases.find((lease) => lease.annualPayment != null && lease.paymentUnit === "acre")?.annualPayment;
  const baseRent = farmRent;
  const energyIrr = (income: number | null) => {
    const price = ask ?? valuation.fairValuePerAcre;
    if (price == null || baseRent == null || income == null) return null;
    return holdIrr({
      pricePerAcre: price,
      rentPerAcre: baseRent + income,
      holdYears: assumptions.holdYears,
      appreciation: assumptions.baseAppreciation,
      closingCostPct: assumptions.closingCostPct,
      saleCostPct: assumptions.saleCostPct,
    });
  };
  const solarAcres = energyLeases.find((lease) => lease.type === "solar")?.acresAffected;
  const illustrativeLow = energyIncome ?? (solarAcres != null && row.totalAcres ? (upgradeAssumptions.solarRentLow * solarAcres) / row.totalAcres : null);
  const illustrativeHigh = energyIncome ?? (solarAcres != null && row.totalAcres ? (upgradeAssumptions.solarRentHigh * solarAcres) / row.totalAcres : null);

  const discount = ask != null && valuation.fairValuePerAcre ? (valuation.fairValuePerAcre - ask) / valuation.fairValuePerAcre : null;
  return {
    modelVersionId: model.id,
    modelVersion: model.version,
    scoredAt: now.toISOString(),
    fairValuePerAcre: valuation.fairValuePerAcre,
    fairValueLow: valuation.fairValueLow,
    fairValueHigh: valuation.fairValueHigh,
    expectedRentPerTillableAcre: rent,
    rentSource: row.overrideRentPerAcre != null ? "Manual rent override" : valuation.rentSource,
    grossYieldAtAsk: valuation.yieldAtAsking,
    grossYieldAtMaxBid: yieldAtMax,
    maxBidPerAcre: valuation.maxBidPerAcre,
    maxBidTotal: valuation.maxBidTotal,
    impliedIrr: valuation.irrAtAsking,
    discountVsFairValue: discount,
    driveHoursFromChicago: hours,
    completeness,
    worthALook: score,
    reasons,
    flagged: score >= 40,
    compsUsed: valuation.compsUsed.slice(0, 8).map((c) => ({
      id: c.id,
      county: c.county,
      saleDate: c.saleDate,
      pricePerAcre: c.pricePerAcre,
      pi: c.pi,
    })),
    modelNotes: valuation.notes,
    nearPower: power?.nearPower ?? false,
    power,
    energyLeases,
    energyCaution: hasCautionLease(energyLeases),
    energyIrrLow: energyIrr(illustrativeLow),
    energyIrrHigh: energyIrr(illustrativeHigh),
    upgrade,
    hasEnergyLease: energyLeases.length > 0,
    upgradeFlag: upgrade.reasons.length > 0,
  };
}
