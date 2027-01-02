import { piTier, regionForCounty } from "./counties.ts";
import { splitAcres } from "./land.ts";
import { median } from "./math.ts";
import { powerForCounty } from "./power.ts";
import type { Comp, Listing, ValuationResult } from "./types.ts";
import { valueListingV2 } from "./valuation-v2.ts";
import type { ValuationContext } from "./valuation.ts";

export const V3_METHOD = "v3-knn-calibrated";
export const ENERGY_CAP_RATE = 0.09;

export function isV3Model(model: { method: string }): boolean {
  return model.method === V3_METHOD || model.method.startsWith("v3");
}

function share(comp: Pick<Comp, "tillableAcres" | "acres" | "landUse">): number {
  if (comp.tillableAcres != null && comp.acres) return Math.min(1, Math.max(0.05, comp.tillableAcres / comp.acres));
  if (comp.landUse === "cropland") return 1;
  if (comp.landUse === "mixed") return 0.62;
  return 0.85;
}

function listingShare(listing: Listing): number {
  return share({ tillableAcres: listing.tillableAcres, acres: listing.acres, landUse: listing.landUse });
}

/** Local comps adjusted for PI and tillable share. Uses only the comps passed in. */
export function knnPrice(listing: Listing, comps: Comp[], k = 8): { price: number | null; used: Comp[] } {
  if (listing.pi == null) return { price: null, used: [] };
  const scored: { dist: number; adj: number; comp: Comp }[] = [];
  const saleShare = listingShare(listing);
  for (const comp of comps) {
    if (!(comp.pricePerAcre > 0) || comp.pi == null) continue;
    const age = listing.auctionDate
      ? Math.max(0, (Date.parse(listing.auctionDate) - Date.parse(comp.saleDate)) / 86400000) / 365
      : 0;
    const dist =
      Math.abs(comp.pi - listing.pi) / 18 +
      (listing.acres && comp.acres ? Math.abs(Math.log(comp.acres / listing.acres)) : 0.5) +
      Math.abs(share(comp) - saleShare) * 2.2 +
      ((comp.region ?? regionForCounty(comp.county)) === regionForCounty(listing.county) ? 0 : 0.7) +
      (comp.county === listing.county ? 0 : 0.35) +
      age * 0.2;
    const adj = comp.pricePerAcre * (listing.pi / comp.pi) * (saleShare / share(comp)) ** 0.85;
    scored.push({ dist, adj, comp });
  }
  scored.sort((a, b) => a.dist - b.dist);
  const near = scored.slice(0, k);
  if (near.length < 5) return { price: null, used: near.map((row) => row.comp) };
  return { price: median(near.map((row) => row.adj)), used: near.map((row) => row.comp) };
}

export function blendPrice(v2: number | null, knn: number | null): number | null {
  if (v2 != null && knn != null) return 0.25 * v2 + 0.75 * knn;
  return knn ?? v2;
}

export type Residual = { date: string; landUse: string; err: number };

/** Walk-forward mean bias from earlier residuals only. */
export function biasFactor(residuals: Residual[], landUse: string, asOf: string | null): number {
  if (residuals.length < 30) return 1;
  const cutoff = asOf ? new Date(Date.parse(asOf) - 365 * 86400000).toISOString().slice(0, 10) : null;
  const recent = residuals.filter((row) => row.landUse === landUse && (!cutoff || row.date >= cutoff));
  const land = residuals.filter((row) => row.landUse === landUse);
  const use = recent.length >= 20 ? recent : land.length >= 30 ? land : residuals;
  const bias = use.reduce((sum, row) => sum + row.err, 0) / use.length;
  return 1 / (1 + 0.65 * bias);
}

export function residualBand(predicted: number, residuals: Residual[], landUse: string, coverage: number): { low: number; high: number } | null {
  const pool = residuals.filter((row) => row.landUse === landUse);
  const use = pool.length >= 30 ? pool : residuals;
  if (use.length < 30 || !(predicted > 0)) return null;
  const errs = use.map((row) => row.err).sort((a, b) => a - b);
  const tail = (1 - coverage) / 2;
  const at = (p: number) => errs[Math.min(errs.length - 1, Math.max(0, Math.floor(p * (errs.length - 1))))];
  const low = predicted / (1 + at(1 - tail));
  const high = predicted / (1 + at(tail));
  return low <= high ? { low, high } : { low: high, high: low };
}

const residualCache = new Map<string, Residual[]>();

function trailingResiduals(pool: Comp[], ctx: ValuationContext): Residual[] {
  const key = `${ctx.model.id}:${pool.length}:${pool.at(-1)?.id ?? ""}`;
  const cached = residualCache.get(key);
  if (cached) return cached;
  const ordered = pool.slice().sort((a, b) => a.saleDate.localeCompare(b.saleDate) || a.id.localeCompare(b.id));
  const residuals: Residual[] = [];
  const prior: Comp[] = [];
  for (const sale of ordered) {
    const earlier = prior.filter((comp) => comp.saleDate < sale.saleDate);
    const listing = {
      id: sale.id,
      county: sale.county,
      pi: sale.pi,
      acres: sale.acres,
      tillableAcres: sale.tillableAcres ?? null,
      landUse: sale.landUse,
      auctionDate: sale.saleDate,
      status: "sold",
    } as Listing;
    const v2 = valueListingV2(listing, { ...ctx, comps: earlier }).fairValuePerAcre;
    const raw = blendPrice(v2, knnPrice(listing, earlier).price);
    if (raw != null && sale.pricePerAcre > 0) {
      const predicted = raw * biasFactor(residuals, sale.landUse, sale.saleDate);
      residuals.push({ date: sale.saleDate, landUse: sale.landUse, err: (predicted - sale.pricePerAcre) / sale.pricePerAcre });
    }
    prior.push(sale);
  }
  residualCache.set(key, residuals);
  return residuals;
}

function energyFromNotes(listing: Listing): { flag: boolean; payment: number | null; stage: "operating" | "option" | null } {
  const text = `${listing.notes ?? ""} ${listing.windNotes ?? ""} ${listing.leaseStatus ?? ""}`;
  const operating = /\b(wind|solar|battery)\b.{0,40}\b(lease|easement)\b/i.test(text) && !/\boption\b/i.test(text);
  const option = /\b(wind|solar|battery)\b.{0,40}\boption\b/i.test(text);
  const pay = text.match(/\$\s*([\d,]+(?:\.\d+)?)\s*(?:\/|per)\s*(?:acre|year|yr)/i);
  return {
    flag: operating || option,
    payment: pay ? Number(pay[1].replace(/,/g, "")) : null,
    stage: operating ? "operating" : option ? "option" : null,
  };
}

export function valueListingV3(listing: Listing, ctx: ValuationContext): ValuationResult {
  const before = listing.status === "sold" ? listing.auctionDate : null;
  const pool = ctx.comps.filter((comp) => {
    if (ctx.excludeCompIds?.has(comp.id)) return false;
    if (!(comp.pricePerAcre > 0)) return false;
    if (before && comp.saleDate >= before) return false;
    return true;
  });
  const v2 = valueListingV2(listing, { ...ctx, comps: pool });
  const local = knnPrice(listing, pool);
  const raw = blendPrice(v2.fairValuePerAcre, local.price);
  const residuals = ctx.skipV3Calibration ? [] : trailingResiduals(pool, ctx);
  const fair = raw != null ? raw * biasFactor(residuals, listing.landUse, listing.auctionDate ?? ctx.asOfDate ?? null) : null;
  const band68 = fair != null ? residualBand(fair, residuals, listing.landUse, 0.68) : null;
  const power = powerForCounty(listing.county);
  const energy = energyFromNotes(listing);
  const leaseValue = energy.payment != null ? energy.payment / ENERGY_CAP_RATE : null;
  const split = splitAcres(listing.acres, listing.tillableAcres, listing.landUse);
  const notes = [
    "v3 as-is value blends v2 with PI- and tillable-share-adjusted local comps.",
    `Location precision: county centroid. Parcel, township, section, and address were not on the comp records.`,
    power ? `Power: substation ${power.substationMiles ?? "—"} mi, line ${power.lineMiles ?? "—"} mi, ${power.lineClass}. Option value is separate from as-is fair value.` : "Power lookup missing for this county.",
    energy.flag
      ? `Energy lease ${energy.stage}; payment ${energy.payment ?? "not stated"}; capitalized at ${(ENERGY_CAP_RATE * 100).toFixed(0)}% only when payment is stated.`
      : "No energy lease stated.",
    split.tillableShare != null && split.tillableShare < 0.98
      ? `As-improved scenario can count non-tillable share ${(1 - split.tillableShare).toFixed(2)} only where the listing states convertible acres.`
      : "As-improved value equals as-is unless an upgrade input is stated.",
  ];
  return {
    ...v2,
    fairValuePerAcre: fair,
    fairValueLow: band68?.low ?? (fair != null ? fair * 0.88 : null),
    fairValueHigh: band68?.high ?? (fair != null ? fair * 1.12 : null),
    confidencePct: band68 && fair ? (band68.high - band68.low) / (2 * fair) : 0.12,
    dollarsPerPiSource: "v3 blend of v2 and local comps",
    compsUsed: local.used.slice(0, 12).map((comp) => ({
      id: comp.id,
      county: comp.county,
      saleDate: comp.saleDate,
      acres: comp.acres,
      pi: comp.pi,
      pricePerAcre: comp.pricePerAcre,
      dollarsPerPi: comp.pi ? comp.pricePerAcre / comp.pi : null,
    })),
    notes,
    v3: {
      asIsFairValuePerAcre: fair,
      energyLeaseValuePerAcre: leaseValue,
      energyStage: energy.stage,
      powerOptionPerAcre: null,
      asImprovedPerAcre: fair,
      locationPrecision: "county",
      piTier: piTier(listing.pi),
    },
  };
}
