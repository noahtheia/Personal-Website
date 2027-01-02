import { clampAppreciation, mergeAssumptions } from "./assumptions.ts";
import { driveHours, isPreferredSeller, normalizeCounty, piTier, regionForCounty } from "./counties.ts";
import { splitAcres } from "./land.ts";
import { grossYield, holdIrr, maxPriceForIrr, median, priceForYield } from "./math.ts";
import type { Comp, CompUsed, Listing, ValuationResult } from "./types.ts";
import { expectedRentPerAcre } from "./rent.ts";
import type { ValuationContext } from "./valuation.ts";

export const V2_METHOD = "v2-tillable";

export function isV2Model(model: { method: string }): boolean {
  return model.method === V2_METHOD || model.method.startsWith("v2");
}

function dollarsPerPi(comp: Comp): number | null {
  if (comp.pi == null || !(comp.pi > 0) || !(comp.pricePerAcre > 0)) return null;
  return comp.pricePerAcre / comp.pi;
}

function eligible(ctx: ValuationContext, beforeDate?: string | null): Comp[] {
  return ctx.comps.filter((c) => {
    if (ctx.excludeCompIds?.has(c.id)) return false;
    if (!(c.pricePerAcre > 0)) return false;
    if (beforeDate && c.saleDate >= beforeDate) return false;
    if (ctx.asOfDate && c.saleDate > ctx.asOfDate) return false;
    return true;
  });
}

function croplandValuePerAcre(
  listing: Pick<Listing, "county" | "pi">,
  ctx: ValuationContext,
  pool: Comp[],
): { value: number | null; source: string; used: Comp[]; ppi: number | null; tier: number | null } {
  const assumptions = mergeAssumptions(ctx.model.assumptions);
  const countyName = normalizeCounty(listing.county);
  const county = ctx.counties.find((c) => normalizeCounty(c.county) === countyName);
  const region = county?.region ?? regionForCounty(countyName);
  const cropland = pool.filter((c) => c.landUse === "cropland");
  const countyComps = cropland.filter((c) => normalizeCounty(c.county) === countyName);
  const regionComps = cropland.filter((c) => (c.region ?? regionForCounty(c.county)) === region);
  const countyPpi = median(countyComps.map(dollarsPerPi).filter((v): v is number => v != null));
  const regionPpi = median(regionComps.map(dollarsPerPi).filter((v): v is number => v != null));
  const statePpi = median(cropland.map(dollarsPerPi).filter((v): v is number => v != null));
  let ppi: number | null = null;
  let source = "no cropland PI comps";
  let used = cropland;
  if (countyPpi != null && countyComps.filter((c) => dollarsPerPi(c) != null).length >= assumptions.minCountyComps) {
    ppi = countyPpi;
    source = `cropland county $/PI (n=${countyComps.length})`;
    used = countyComps;
  } else if (regionPpi != null && regionComps.filter((c) => dollarsPerPi(c) != null).length >= assumptions.minRegionComps) {
    ppi = regionPpi;
    source = `cropland regional $/PI (n=${regionComps.length})`;
    used = regionComps;
  } else if (statePpi != null) {
    ppi = statePpi;
    source = `cropland statewide $/PI (n=${cropland.length})`;
    used = cropland;
  }

  let compValue: number | null = null;
  if (ppi != null && listing.pi != null) compValue = ppi * listing.pi;
  else if (county?.medianSalePricePerAcre != null) compValue = county.medianSalePricePerAcre;

  const tier = piTier(listing.pi);
  const tierRow =
    ctx.piTierValues.find((v) => v.region === region && v.tier === tier) ??
    ctx.piTierValues.find((v) => v.region === "Illinois" && v.tier === tier);
  let tierAdj = tierRow?.valuePerAcre ?? null;
  if (tierAdj != null && listing.pi != null) {
    const mid = listing.pi >= 133 ? 138 : listing.pi >= 117 ? 124 : listing.pi >= 100 ? 108 : 95;
    tierAdj = tierAdj * (listing.pi / mid);
  }

  let value: number | null = null;
  if (compValue != null && tierAdj != null) value = assumptions.blendWeightComps * compValue + (1 - assumptions.blendWeightComps) * tierAdj;
  else value = compValue ?? tierAdj;
  return { value, source, used, ppi, tier: tierAdj };
}

function nonTillableValuePerAcre(
  listing: Pick<Listing, "county">,
  ctx: ValuationContext,
  pool: Comp[],
  croplandPpa: number | null,
): { value: number | null; source: string } {
  const county = ctx.counties.find((c) => normalizeCounty(c.county) === normalizeCounty(listing.county));
  const region = county?.region ?? regionForCounty(listing.county);
  const implied: { region: string; value: number }[] = [];
  for (const comp of pool) {
    if (comp.landUse !== "mixed" && comp.landUse !== "pasture") continue;
    const split = splitAcres(comp.acres, comp.tillableAcres, comp.landUse);
    if (split.tillableShare == null || split.tillableShare >= 0.98 || croplandPpa == null) continue;
    const nontill = (comp.pricePerAcre - split.tillableShare * croplandPpa) / (1 - split.tillableShare);
    if (nontill > 400 && croplandPpa > 0 && nontill < croplandPpa) {
      implied.push({ region: comp.region ?? regionForCounty(comp.county), value: nontill });
    }
  }
  const regional = median(implied.filter((x) => x.region === region).map((x) => x.value));
  if (regional != null && implied.filter((x) => x.region === region).length >= 3) {
    return { value: regional, source: `mixed-comp non-tillable $/ac (${region})` };
  }
  const statewide = median(implied.map((x) => x.value));
  if (statewide != null) return { value: statewide, source: "mixed-comp statewide non-tillable $/ac" };
  if (county?.usdaPastureRent2026 != null) {
    return { value: county.usdaPastureRent2026 / 0.04, source: "pasture rent capitalized at the 4% floor" };
  }
  if (croplandPpa != null) return { value: croplandPpa * 0.35, source: "35% of cropland $/ac fallback" };
  return { value: null, source: "no non-tillable comps" };
}

export function valueListingV2(listing: Listing, ctx: ValuationContext): ValuationResult {
  const assumptions = mergeAssumptions(ctx.model.assumptions);
  const countyName = normalizeCounty(listing.county);
  const county = ctx.counties.find((c) => normalizeCounty(c.county) === countyName);
  const before = listing.status === "sold" ? listing.auctionDate : null;
  const pool = eligible(ctx, before);
  const crop = croplandValuePerAcre(listing, ctx, pool);
  const split = splitAcres(listing.acres, listing.tillableAcres, listing.landUse);
  const nontill = nonTillableValuePerAcre(listing, ctx, pool, crop.value);
  const notes: string[] = [];
  if (split.note) notes.push(split.note);

  let fair: number | null = null;
  if (crop.value != null && split.tillableShare != null && nontill.value != null) {
    fair = split.tillableShare * crop.value + (1 - split.tillableShare) * nontill.value;
  } else {
    fair = crop.value;
  }

  const rentInfo = listing.actualRentPerAcre != null
    ? { rent: listing.actualRentPerAcre, source: "known lease rent, treated as tillable-acre rent" }
    : expectedRentPerAcre(listing, county, assumptions);
  const tillableShare = split.tillableShare ?? 1;
  const farmRentPerAcre = rentInfo.rent != null ? rentInfo.rent * tillableShare : null;

  const appreciation = clampAppreciation(assumptions.baseAppreciation, assumptions);
  const ask = listing.askingPricePerAcre;
  const yieldAtAsking = ask != null && farmRentPerAcre != null ? grossYield(farmRentPerAcre, ask) : null;
  const yieldAtFair = fair != null && farmRentPerAcre != null ? grossYield(farmRentPerAcre, fair) : null;
  const yieldFloorPrice = farmRentPerAcre != null ? priceForYield(farmRentPerAcre, assumptions.minGrossYield) : null;

  const discountToFair = ask != null && fair != null && fair > 0 ? 1 - ask / fair : null;
  const canRealizeDiscount =
    assumptions.realizeDiscountAtResale &&
    fair != null &&
    ((discountToFair != null && discountToFair >= assumptions.minPurchaseDiscount) || ask == null);

  const irrBase = {
    rentPerAcre: farmRentPerAcre ?? 0,
    holdYears: assumptions.holdYears,
    appreciation,
    closingCostPct: assumptions.closingCostPct,
    saleCostPct: assumptions.saleCostPct,
    rentGrowth: assumptions.rentGrowth,
    exitPricePerAcre: canRealizeDiscount && fair != null ? fair : null,
  };

  const irrAtAsking = ask != null && farmRentPerAcre != null
    ? holdIrr({ ...irrBase, pricePerAcre: ask, exitPricePerAcre: assumptions.realizeDiscountAtResale && fair != null && ask < fair ? fair : null })
    : null;
  const irrAtFair = fair != null && farmRentPerAcre != null ? holdIrr({ ...irrBase, pricePerAcre: fair, exitPricePerAcre: null }) : null;
  const irrMaxPrice = farmRentPerAcre != null
    ? maxPriceForIrr(assumptions.minGrossIrr, {
        ...irrBase,
        exitPricePerAcre: assumptions.realizeDiscountAtResale && fair != null ? fair : null,
      })
    : null;

  let maxBid: number | null = null;
  let discountExceptionUsed = false;
  if (irrMaxPrice != null && yieldFloorPrice != null) {
    if (irrMaxPrice <= yieldFloorPrice) maxBid = irrMaxPrice;
    else if (assumptions.realizeDiscountAtResale && fair != null && irrMaxPrice <= fair * (1 - assumptions.minPurchaseDiscount)) {
      maxBid = irrMaxPrice;
      discountExceptionUsed = true;
      notes.push("Yield is below the 4% floor, but an appraisal-backed discount realized at resale still clears the IRR hurdle.");
    } else maxBid = yieldFloorPrice;
  } else {
    maxBid = irrMaxPrice ?? yieldFloorPrice;
  }
  if (maxBid != null && fair != null) maxBid = Math.min(maxBid, fair * assumptions.maxBidVsFairValue);

  const irrAtMaxBid = maxBid != null && farmRentPerAcre != null
    ? holdIrr({
        ...irrBase,
        pricePerAcre: maxBid,
        exitPricePerAcre: assumptions.realizeDiscountAtResale && fair != null ? fair : null,
      })
    : null;

  const sensitivity: ValuationResult["sensitivity"] = [];
  if (fair != null && farmRentPerAcre != null) {
    for (const discount of [0, 0.05, 0.1, 0.15, 0.2, 0.25]) {
      for (const g of [0, 0.03, 0.06]) {
        sensitivity.push({
          discount,
          appreciation: clampAppreciation(g, assumptions),
          irr: holdIrr({
            pricePerAcre: fair * (1 - discount),
            rentPerAcre: farmRentPerAcre,
            holdYears: assumptions.holdYears,
            appreciation: clampAppreciation(g, assumptions),
            closingCostPct: assumptions.closingCostPct,
            saleCostPct: assumptions.saleCostPct,
            rentGrowth: assumptions.rentGrowth,
            exitPricePerAcre: assumptions.realizeDiscountAtResale ? fair : null,
          }),
        });
      }
    }
  }

  const hours = county?.driveHoursFromChicago ?? driveHours(countyName);
  const inBuyBox = hours == null ? true : hours <= assumptions.maxDriveHours;
  const preferredSeller = assumptions.preferredSellerTypes.includes(listing.sellerType) || isPreferredSeller(listing.sellerType);
  const yieldFloor = yieldAtAsking == null ? null : yieldAtAsking >= assumptions.minGrossYield || discountExceptionUsed;
  const irrHurdle = irrAtAsking == null ? null : irrAtAsking >= assumptions.minGrossIrr;
  const withinMaxBid = ask == null || maxBid == null ? null : ask <= maxBid;
  const reasons: string[] = [];
  if (!inBuyBox) reasons.push(`Outside the ${assumptions.maxDriveHours}-hour Chicago buy box`);
  if (assumptions.requirePreferredSeller && !preferredSeller) reasons.push("Seller is not estate, trust, or no-sale");
  if (yieldFloor === false) reasons.push("Gross yield at asking is below the floor");
  if (irrHurdle === false) reasons.push("Gross IRR at asking is below the hurdle");
  if (withinMaxBid === false) reasons.push("Asking price is above the max bid");
  if (fair == null) reasons.push("Fair value could not be computed");
  const pass =
    inBuyBox &&
    fair != null &&
    maxBid != null &&
    (ask == null ? true : yieldFloor !== false && irrHurdle !== false && withinMaxBid !== false) &&
    (!assumptions.requirePreferredSeller || preferredSeller);

  const used: CompUsed[] = crop.used.slice(0, 12).map((c) => ({
    id: c.id,
    county: c.county,
    saleDate: c.saleDate,
    acres: c.acres,
    pi: c.pi,
    pricePerAcre: c.pricePerAcre,
    dollarsPerPi: dollarsPerPi(c),
  }));

  const bandPct = assumptions.defaultConfidencePct;
  return {
    listingId: listing.id,
    modelVersionId: ctx.model.id,
    assumptionVersion: ctx.model.version,
    fairValuePerAcre: fair,
    fairValueLow: fair != null ? fair * (1 - bandPct) : null,
    fairValueHigh: fair != null ? fair * (1 + bandPct) : null,
    confidencePct: bandPct,
    dollarsPerPi: crop.ppi,
    dollarsPerPiSource: `${crop.source}; non-tillable ${nontill.source}`,
    tierValuePerAcre: crop.tier,
    expectedRentPerAcre: rentInfo.rent,
    rentSource: `${rentInfo.source}; yield uses tillable acres only`,
    askingPricePerAcre: ask,
    yieldAtAsking,
    yieldAtFairValue: yieldAtFair,
    maxBidPerAcre: maxBid,
    maxBidTotal: maxBid != null && listing.acres != null ? maxBid * listing.acres : null,
    yieldFloorPrice,
    irrMaxPrice,
    irrAtAsking,
    irrAtFairValue: irrAtFair,
    irrAtMaxBid,
    discountExceptionUsed,
    sensitivity,
    flags: { inBuyBox, preferredSeller, yieldFloor, irrHurdle, withinMaxBid, pass, reasons },
    expectedErrorPct: bandPct,
    expectedErrorLow: fair != null ? fair * (1 - bandPct) : null,
    expectedErrorHigh: fair != null ? fair * (1 + bandPct) : null,
    compsUsed: used,
    notes,
  };
}
