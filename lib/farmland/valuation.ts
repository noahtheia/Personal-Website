import { clampAppreciation, mergeAssumptions } from "./assumptions.ts";
import {
  driveHours,
  isPreferredSeller,
  normalizeCounty,
  piTier,
  regionForCounty,
} from "./counties.ts";
import {
  grossYield,
  holdIrr,
  maxPriceForIrr,
  median,
  priceForYield,
  quantile,
} from "./math.ts";
import type {
  Comp,
  CompUsed,
  CountyRef,
  Listing,
  ModelAssumptions,
  ModelVersion,
  PiTierValue,
  ValuationResult,
} from "./types.ts";
import { valueListingV2 } from "./valuation-v2.ts";
import { valueListingV3 } from "./valuation-v3.ts";

export type ValuationContext = {
  comps: Comp[];
  counties: CountyRef[];
  piTierValues: PiTierValue[];
  model: ModelVersion;
  asOfDate?: string | null;
  excludeCompIds?: Set<string>;
  segmentMdape?: number | null;
  /** Backtests apply the v3 bias correction themselves from walk-forward residuals. */
  skipV3Calibration?: boolean;
};

function dollarsPerPi(comp: Comp): number | null {
  if (comp.pi == null || !(comp.pi > 0) || !(comp.pricePerAcre > 0)) return null;
  return comp.pricePerAcre / comp.pi;
}

function eligibleComps(ctx: ValuationContext, beforeDate?: string | null): Comp[] {
  return ctx.comps.filter((c) => {
    if (ctx.excludeCompIds?.has(c.id)) return false;
    if (!(c.pricePerAcre > 0)) return false;
    if (beforeDate && c.saleDate >= beforeDate) return false;
    if (ctx.asOfDate && c.saleDate > ctx.asOfDate) return false;
    return true;
  });
}

function lookupCounty(counties: CountyRef[], county: string): CountyRef | undefined {
  const key = normalizeCounty(county);
  return counties.find((c) => normalizeCounty(c.county) === key);
}

function tierValue(
  values: PiTierValue[],
  region: string,
  pi: number | null,
): number | null {
  const tier = piTier(pi);
  if (tier === "unknown") return null;
  const exact = values.find((v) => v.region === region && v.tier === tier);
  if (exact) return exact.valuePerAcre;
  const statewide = values.find((v) => v.region === "Illinois" && v.tier === tier);
  return statewide?.valuePerAcre ?? null;
}

function calibratedPpi(
  assumptions: ModelAssumptions,
  county: string,
  region: string,
  countyComps: Comp[],
  regionComps: Comp[],
  stateComps: Comp[],
): { value: number | null; source: string; used: Comp[] } {
  const countyKey = normalizeCounty(county);
  if (assumptions.countyDollarsPerPi[countyKey] != null) {
    return {
      value: assumptions.countyDollarsPerPi[countyKey],
      source: `calibrated county $/PI (${countyKey})`,
      used: countyComps,
    };
  }
  const countyPpi = median(countyComps.map(dollarsPerPi).filter((v): v is number => v != null));
  if (countyPpi != null && countyComps.filter((c) => dollarsPerPi(c) != null).length >= assumptions.minCountyComps) {
    return { value: countyPpi, source: `county comps $/PI (n=${countyComps.length})`, used: countyComps };
  }
  if (assumptions.regionDollarsPerPi[region] != null) {
    return {
      value: assumptions.regionDollarsPerPi[region],
      source: `calibrated region $/PI (${region})`,
      used: regionComps,
    };
  }
  const regionPpi = median(regionComps.map(dollarsPerPi).filter((v): v is number => v != null));
  if (regionPpi != null && regionComps.filter((c) => dollarsPerPi(c) != null).length >= assumptions.minRegionComps) {
    return { value: regionPpi, source: `regional comps $/PI (n=${regionComps.length})`, used: regionComps };
  }
  if (assumptions.stateDollarsPerPi != null) {
    return { value: assumptions.stateDollarsPerPi, source: "calibrated statewide $/PI", used: stateComps };
  }
  const statePpi = median(stateComps.map(dollarsPerPi).filter((v): v is number => v != null));
  if (statePpi != null) {
    return { value: statePpi, source: `statewide comps $/PI (n=${stateComps.length})`, used: stateComps };
  }
  if (countyPpi != null) {
    return { value: countyPpi, source: `thin county comps $/PI (n=${countyComps.length})`, used: countyComps };
  }
  return { value: null, source: "no PI comps", used: [] };
}

import { expectedRentPerAcre } from "./rent.ts";
export { expectedRentPerAcre };

function confidenceBand(
  fair: number,
  used: Comp[],
  ppi: number | null,
  listingPi: number | null,
  assumptions: ModelAssumptions,
  segmentMdape: number | null | undefined,
): { low: number; high: number; pct: number } {
  const prices = used
    .map((c) => {
      const d = dollarsPerPi(c);
      if (d != null && listingPi != null) return d * listingPi;
      return c.pricePerAcre;
    })
    .filter((v) => v > 0);
  const q1 = quantile(prices, 0.25);
  const q3 = quantile(prices, 0.75);
  let pct = assumptions.defaultConfidencePct;
  if (segmentMdape != null && segmentMdape > 0) pct = Math.max(pct * 0.5, segmentMdape);
  else if (q1 != null && q3 != null && fair > 0) pct = Math.max(0.06, ((q3 - q1) / 2) / fair);
  pct = Math.min(0.35, Math.max(0.05, pct * assumptions.confidenceZ));
  return { low: fair * (1 - pct), high: fair * (1 + pct), pct };
}

export function valueListing(listing: Listing, ctx: ValuationContext): ValuationResult {
  if (ctx.model.method === "v3-knn-calibrated" || ctx.model.method.startsWith("v3")) {
    return valueListingV3(listing, ctx);
  }
  if (ctx.model.method === "v2-tillable" || ctx.model.method.startsWith("v2")) {
    return valueListingV2(listing, ctx);
  }
  return valueListingV1(listing, ctx);
}

export function valueListingV1(listing: Listing, ctx: ValuationContext): ValuationResult {
  const assumptions = mergeAssumptions(ctx.model.assumptions);
  const countyName = normalizeCounty(listing.county);
  const county = lookupCounty(ctx.counties, countyName);
  const region = county?.region ?? regionForCounty(countyName);
  const pool = eligibleComps(ctx, listing.status === "sold" ? listing.auctionDate : null);
  const countyComps = pool.filter((c) => normalizeCounty(c.county) === countyName);
  const regionComps = pool.filter((c) => (c.region ?? regionForCounty(c.county)) === region);
  const ppiInfo = calibratedPpi(assumptions, countyName, region, countyComps, regionComps, pool);
  const notes: string[] = [];

  let compValue: number | null = null;
  if (ppiInfo.value != null && listing.pi != null) {
    compValue = ppiInfo.value * listing.pi;
  } else if (county?.medianSalePricePerAcre != null) {
    compValue = county.medianSalePricePerAcre;
    notes.push("No PI on the listing, so the county median sale price stands in for the comp value.");
  }

  const rawTier = tierValue(ctx.piTierValues, region, listing.pi);
  let tierAdj = rawTier;
  if (rawTier != null && listing.pi != null) {
    const mid = listing.pi >= 133 ? 138 : listing.pi >= 117 ? 124 : listing.pi >= 100 ? 108 : 95;
    tierAdj = rawTier * (listing.pi / mid);
  }

  let fair: number | null = null;
  if (compValue != null && tierAdj != null) {
    fair = assumptions.blendWeightComps * compValue + (1 - assumptions.blendWeightComps) * tierAdj;
  } else {
    fair = compValue ?? tierAdj;
  }

  const usedSource = ppiInfo.used.length > 0 ? ppiInfo.used : countyComps.length > 0 ? countyComps : regionComps;
  const used: CompUsed[] = usedSource.slice(0, 12).map((c) => ({
    id: c.id,
    county: c.county,
    saleDate: c.saleDate,
    acres: c.acres,
    pi: c.pi,
    pricePerAcre: c.pricePerAcre,
    dollarsPerPi: dollarsPerPi(c),
  }));

  const band = fair != null ? confidenceBand(fair, usedSource, ppiInfo.value, listing.pi, assumptions, ctx.segmentMdape) : null;
  const rentInfo = listing.actualRentPerAcre != null
    ? { rent: listing.actualRentPerAcre, source: "known lease rent" }
    : expectedRentPerAcre(listing, county, assumptions);

  const appreciation = clampAppreciation(assumptions.baseAppreciation, assumptions);
  const ask = listing.askingPricePerAcre;
  const yieldAtAsking = ask != null && rentInfo.rent != null ? grossYield(rentInfo.rent, ask) : null;
  const yieldAtFair = fair != null && rentInfo.rent != null ? grossYield(rentInfo.rent, fair) : null;
  const yieldFloorPrice = rentInfo.rent != null ? priceForYield(rentInfo.rent, assumptions.minGrossYield) : null;

  const discountToFair = ask != null && fair != null && fair > 0 ? 1 - ask / fair : null;
  const canRealizeDiscount =
    assumptions.realizeDiscountAtResale &&
    fair != null &&
    ((discountToFair != null && discountToFair >= assumptions.minPurchaseDiscount) || ask == null);

  const irrBase = {
    rentPerAcre: rentInfo.rent ?? 0,
    holdYears: assumptions.holdYears,
    appreciation,
    closingCostPct: assumptions.closingCostPct,
    saleCostPct: assumptions.saleCostPct,
    rentGrowth: assumptions.rentGrowth,
    exitPricePerAcre: canRealizeDiscount && fair != null ? fair : null,
  };

  const irrAtAsking = ask != null && rentInfo.rent != null ? holdIrr({ ...irrBase, pricePerAcre: ask, exitPricePerAcre: assumptions.realizeDiscountAtResale && fair != null && ask < fair ? fair : null }) : null;
  const irrAtFair = fair != null && rentInfo.rent != null ? holdIrr({ ...irrBase, pricePerAcre: fair, exitPricePerAcre: null }) : null;

  const irrMaxPrice =
    rentInfo.rent != null
      ? maxPriceForIrr(assumptions.minGrossIrr, {
          ...irrBase,
          exitPricePerAcre: assumptions.realizeDiscountAtResale && fair != null ? fair : null,
        })
      : null;

  let maxBid: number | null = null;
  let discountExceptionUsed = false;
  if (irrMaxPrice != null && yieldFloorPrice != null) {
    if (irrMaxPrice <= yieldFloorPrice) {
      maxBid = irrMaxPrice;
    } else if (assumptions.realizeDiscountAtResale && fair != null && irrMaxPrice <= fair * (1 - assumptions.minPurchaseDiscount)) {
      maxBid = irrMaxPrice;
      discountExceptionUsed = true;
      notes.push("Yield is below the 4% floor, but an appraisal-backed discount realized at resale still clears the IRR hurdle.");
    } else {
      maxBid = yieldFloorPrice;
    }
  } else {
    maxBid = irrMaxPrice ?? yieldFloorPrice;
  }
  if (maxBid != null && fair != null) {
    maxBid = Math.min(maxBid, fair * assumptions.maxBidVsFairValue);
  }

  const irrAtMaxBid =
    maxBid != null && rentInfo.rent != null
      ? holdIrr({
          ...irrBase,
          pricePerAcre: maxBid,
          exitPricePerAcre: assumptions.realizeDiscountAtResale && fair != null ? fair : null,
        })
      : null;

  const sensitivity: ValuationResult["sensitivity"] = [];
  if (fair != null && rentInfo.rent != null) {
    for (const discount of [0, 0.05, 0.1, 0.15, 0.2, 0.25]) {
      for (const g of [0, 0.03, 0.06]) {
        const price = fair * (1 - discount);
        sensitivity.push({
          discount,
          appreciation: clampAppreciation(g, assumptions),
          irr: holdIrr({
            pricePerAcre: price,
            rentPerAcre: rentInfo.rent,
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

  const acres = listing.acres;
  const expectedErrorPct = ctx.segmentMdape ?? band?.pct ?? assumptions.defaultConfidencePct;

  return {
    listingId: listing.id,
    modelVersionId: ctx.model.id,
    assumptionVersion: ctx.model.version,
    fairValuePerAcre: fair,
    fairValueLow: band?.low ?? null,
    fairValueHigh: band?.high ?? null,
    confidencePct: band?.pct ?? null,
    dollarsPerPi: ppiInfo.value,
    dollarsPerPiSource: ppiInfo.source,
    tierValuePerAcre: tierAdj,
    expectedRentPerAcre: rentInfo.rent,
    rentSource: rentInfo.source,
    askingPricePerAcre: ask,
    yieldAtAsking,
    yieldAtFairValue: yieldAtFair,
    maxBidPerAcre: maxBid,
    maxBidTotal: maxBid != null && acres != null ? maxBid * acres : null,
    yieldFloorPrice,
    irrMaxPrice,
    irrAtAsking,
    irrAtFairValue: irrAtFair,
    irrAtMaxBid,
    discountExceptionUsed,
    sensitivity,
    flags: {
      inBuyBox,
      preferredSeller,
      yieldFloor,
      irrHurdle,
      withinMaxBid,
      pass,
      reasons,
    },
    expectedErrorPct,
    expectedErrorLow: fair != null ? fair * (1 - expectedErrorPct) : null,
    expectedErrorHigh: fair != null ? fair * (1 + expectedErrorPct) : null,
    compsUsed: used,
    notes,
  };
}

export function listingFromComp(comp: Comp): Listing {
  const now = new Date().toISOString();
  return {
    id: `sale:${comp.id}`,
    source: comp.source,
    sourceId: comp.auction,
    url: comp.url,
    name: `${comp.auction} tract ${comp.tract}`,
    county: comp.county,
    township: null,
    acres: comp.acres,
    tillableAcres: comp.tillableAcres ?? null,
    pi: comp.pi,
    csr: null,
    saleType: "auction",
    sellerType: comp.sellerType,
    sellerName: comp.seller,
    auctionDate: comp.saleDate,
    auctionMethod: comp.method,
    askingPricePerAcre: null,
    leaseStatus: null,
    tileNotes: null,
    crpNotes: null,
    windNotes: null,
    buildingNotes: null,
    motivationFlags: [],
    landUse: comp.landUse,
    status: "sold",
    actualSalePricePerAcre: comp.pricePerAcre,
    actualRentPerAcre: comp.actualRentPerAcre,
    notes: null,
    createdAt: now,
    updatedAt: now,
  };
}
