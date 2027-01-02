import { driveHours, normalizeCounty, piTier } from "../counties.ts";
import { splitAcres } from "../land.ts";
import { buildReturnInputs, croplandValue, type DealInputs } from "../return-inputs.ts";
import { computeReturns } from "../returns.ts";
import { DEFAULT_UNDERWRITING, type UnderwritingAssumptions } from "../underwriting.ts";
import type { FarmlandDb, Listing, ModelVersion } from "../types.ts";
import { valueListing } from "../valuation.ts";
import { segmentMdapeFor } from "../backtest.ts";
import { restrictedOwnership } from "./fields.ts";
import { parseClues } from "../clues.ts";
import { energyContext } from "../value-add.ts";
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

/** Size range and crop share from the playbook's buy box. */
const BUY_BOX = { minAcres: 50, maxAcres: 200, minTillableShare: 0.8 };

export function scoreOpportunity(
  row: Opportunity,
  db: FarmlandDb,
  model: ModelVersion,
  now = new Date(),
  underwriting: UnderwritingAssumptions = DEFAULT_UNDERWRITING,
  deal: DealInputs | null = null,
): OpportunityScore {
  const listing = opportunityToListing(row, row.id);
  const context = {
    comps: db.comps,
    counties: db.counties,
    piTierValues: db.piTierValues,
    model,
    segmentMdape: segmentMdapeFor(db.backtests.filter((b) => b.modelVersionId === model.id).at(-1)?.walkForward ?? null, listing),
  };
  const valuation = valueListing(listing, context);
  const split = splitAcres(row.totalAcres, listing.tillableAcres, listing.landUse);
  const cropland = croplandValue(listing, context);

  const text = [row.name, row.notes, row.notesManual].filter(Boolean).join(" ");
  const clues = parseClues(text);
  const energy = energyContext({ listing, text, capRate: underwriting.energyCapRate });
  const returnInputs = buildReturnInputs({
    listing,
    fairValuePerAcre: valuation.fairValuePerAcre,
    croplandValuePerAcre: cropland,
    counties: db.counties,
    model,
    clues,
    energyDeveloperSigned: energy.energyLeases.some((lease) => lease.type === "solar" || lease.type === "battery"),
    deal,
  });
  const ask = row.pricePerAcre;
  const returns = computeReturns(returnInputs, underwriting, { askingPricePerAcre: ask });

  const hours = db.counties.find((c) => normalizeCounty(c.county) === listing.county)?.driveHoursFromChicago ?? driveHours(listing.county);
  const completeness: string[] = [];
  if (row.totalAcres == null) completeness.push("Missing total acres");
  if (listing.pi == null) completeness.push("Missing PI");
  if (row.tillableAcres == null && row.overrideTillableAcres == null) completeness.push("Missing tillable acres");
  if (row.farmLeaseStatus == null) completeness.push("Missing lease status");
  if (row.pricePerAcre == null && row.soldPricePerAcre == null) completeness.push("No asking or sold price");

  const cautions: string[] = [];
  if (clues.farmedAcres != null && split.tillableAcres != null && row.overrideTillableAcres == null && clues.farmedAcres < split.tillableAcres * 0.95) {
    cautions.push(`Only ${clues.farmedAcres} acres are being farmed, but ${split.tillableAcres} are on record as cropland. Returns use the larger figure. Override tillable acres if the rest cannot be farmed.`);
  }
  if (clues.crpMentioned) cautions.push(`Some ground is in CRP${clues.crpExpiry ? ` until ${clues.crpExpiry}` : ""}. Its yearly payment replaces crop rent on those acres.`);
  if (energy.energyCaution) cautions.push("Pore-space or CO2 lease on the title. Read it before bidding.");

  const reasons: string[] = [];
  let score = 0;
  const target = `${Math.round(underwriting.targetReturn * 1000) / 10}%`;
  if (returns.status === "meets") {
    score += 25;
    reasons.push(`Asking price earns the ${target} target with nothing improved`);
  } else if (returns.status === "meets with work") {
    score += 15;
    reasons.push(`Asking price earns the ${target} target once the improvements are made`);
  }
  const share = split.tillableShare;
  if (row.totalAcres != null && row.totalAcres >= BUY_BOX.minAcres && row.totalAcres <= BUY_BOX.maxAcres && !split.usedFallback && share != null && share >= BUY_BOX.minTillableShare) {
    score += 15;
    reasons.push(`${Math.round(row.totalAcres)} acres and ${Math.round(share * 100)}% tillable fits the buy box`);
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
  if (energy.power?.nearPower) {
    score += 8;
    reasons.push(...energy.power.reasons.map((reason) => `${reason} (from the county center; option value, not fair value)`));
  }
  if (energy.energyUpside) {
    score += 6;
    reasons.push(`existing ${energy.energyLeases.filter((lease) => lease.type !== "pore_space").map((lease) => lease.type.replace("_", " ")).join(", ")} lease`);
  }
  const counted = returns.levers.filter((lever) => lever.key !== "discount" && lever.status === "counted");
  const hasLever = counted.length > 0 || clues.drainage === "needs work" || clues.splitClue != null;
  if (hasLever) {
    score += 5;
    if (clues.drainage === "needs work") reasons.push("The listing points to drainage work");
    if (clues.splitClue) reasons.push(`Possible split. ${clues.splitClue}`);
    if (counted.some((lever) => lever.key === "lease")) reasons.push("The current rent is below the market estimate");
  }

  return {
    modelVersionId: model.id,
    modelVersion: model.version,
    scoredAt: now.toISOString(),
    fairValuePerAcre: valuation.fairValuePerAcre,
    fairValueLow: valuation.fairValueLow,
    fairValueHigh: valuation.fairValueHigh,
    expectedRentPerTillableAcre: returnInputs.currentRentPerAcre ?? returnInputs.marketRentPerAcre,
    rentSource: returnInputs.currentRentPerAcre != null ? "Current lease rent" : valuation.rentSource,
    returnInputs,
    clues,
    cautions,
    returnStatus: returns.status,
    discountVsFairValue: ask != null && valuation.fairValuePerAcre ? (valuation.fairValuePerAcre - ask) / valuation.fairValuePerAcre : null,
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
    nearPower: energy.power?.nearPower ?? false,
    power: energy.power,
    energyLeases: energy.energyLeases,
    energyCaution: energy.energyCaution,
    energyLeaseValuePerAcre: energy.energyLeaseValuePerAcre,
    hasEnergyLease: energy.energyLeases.length > 0,
    hasLever,
  };
}
