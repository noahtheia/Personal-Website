import { normalizeCounty } from "./counties.ts";
import { mergeAssumptions } from "./assumptions.ts";
import { median } from "./math.ts";
import { loadPowerLookup } from "./power.ts";
import { parseClues, type ListingClues } from "./clues.ts";
import { splitAcres } from "./land.ts";
import { expectedRentPerAcre } from "./rent.ts";
import type { ReturnInputs } from "./returns.ts";
import type { CountyRef, Listing, ModelVersion } from "./types.ts";
import { valueListing, type ValuationContext } from "./valuation.ts";

/** Facts you enter for one farm after a call, a site visit, or a look at the tax bill. */
export type DealInputs = {
  wetAcres: number | null;
  splitAcres: number | null;
  splitProceeds: number | null;
  propertyTaxTotal: number | null;
};

export const EMPTY_DEAL: DealInputs = { wetAcres: null, splitAcres: null, splitProceeds: null, propertyTaxTotal: null };

export function listingClues(listing: Pick<Listing, "notes" | "tileNotes" | "crpNotes" | "buildingNotes">): ListingClues {
  return parseClues([listing.tileNotes, listing.crpNotes, listing.buildingNotes, listing.notes].filter(Boolean).join(". "));
}

/** Middle cash rent of the four nearest counties. On counties with a known rent this is usually within about 8%. */
export function nearbyCountyRent(county: string, counties: CountyRef[]): number | null {
  const places = new Map(Object.entries(loadPowerLookup().counties).map(([name, place]) => [normalizeCounty(name), place]));
  const home = places.get(normalizeCounty(county));
  if (!home) return null;
  const nearest = counties
    .flatMap((row) => {
      const place = places.get(normalizeCounty(row.county));
      if (!place || row.usdaCashRent2026 == null || normalizeCounty(row.county) === normalizeCounty(county)) return [];
      // Miles per degree at Illinois latitudes.
      return [{ rent: row.usdaCashRent2026, miles: Math.hypot((place.lat - home.lat) * 69, (place.lon - home.lon) * 53) }];
    })
    .sort((a, b) => a.miles - b.miles)
    .slice(0, 4);
  return nearest.length === 4 ? median(nearest.map((row) => row.rent)) : null;
}

/** What the tillable acres would be worth on their own, as bare cropland. */
export function croplandValue(listing: Listing, context: ValuationContext): number | null {
  const { tillableAcres } = splitAcres(listing.acres, listing.tillableAcres, listing.landUse);
  if (tillableAcres == null || !(tillableAcres > 0)) return null;
  return valueListing({ ...listing, acres: tillableAcres, tillableAcres, landUse: "cropland" }, context).fairValuePerAcre;
}

export function buildReturnInputs(opts: {
  listing: Listing;
  fairValuePerAcre: number | null;
  /** Value with every acre tillable. Falls back to the farm value when not computed. */
  croplandValuePerAcre?: number | null;
  counties: CountyRef[];
  model: ModelVersion;
  clues: ListingClues;
  energyDeveloperSigned?: boolean;
  deal?: DealInputs | null;
}): ReturnInputs {
  const { listing, clues } = opts;
  const deal = opts.deal ?? EMPTY_DEAL;
  const county = opts.counties.find((row) => normalizeCounty(row.county) === normalizeCounty(listing.county));
  const split = splitAcres(listing.acres, listing.tillableAcres, listing.landUse);
  const rentEstimated = county?.usdaCashRent2026 == null;
  const rentCounty = rentEstimated ? { ...(county ?? ({ county: listing.county } as CountyRef)), usdaCashRent2026: nearbyCountyRent(listing.county, opts.counties) } : county;
  return {
    fairValuePerAcre: opts.fairValuePerAcre,
    croplandValuePerAcre: opts.croplandValuePerAcre ?? null,
    totalAcres: split.totalAcres,
    tillableAcres: split.tillableAcres,
    tillableEstimated: split.usedFallback,
    pi: listing.pi,
    marketRentPerAcre: expectedRentPerAcre(listing, rentCounty, mergeAssumptions(opts.model.assumptions)).rent,
    rentEstimated,
    currentRentPerAcre: listing.actualRentPerAcre ?? clues.currentRentPerAcre,
    leaseOpen: /open/i.test(listing.leaseStatus ?? ""),
    propertyTaxTotal: deal.propertyTaxTotal,
    drainage: clues.drainage,
    wetAcres: deal.wetAcres,
    splitClue: clues.splitClue,
    splitAcres: deal.splitAcres,
    splitProceeds: deal.splitProceeds,
    energyDeveloperSigned: opts.energyDeveloperSigned ?? false,
  };
}

/** Blank clears a field. A split needs both its acres and its cash, or neither. */
export function parseDealForm(form: FormData): DealInputs {
  const read = (key: keyof DealInputs, label: string): number | null => {
    const raw = String(form.get(key) ?? "").replace(/[$,\s]/g, "");
    if (!raw) return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) throw new Error(`${label} must be a number of zero or more.`);
    return value;
  };
  const deal: DealInputs = {
    wetAcres: read("wetAcres", "Wet acres"),
    splitAcres: read("splitAcres", "Acres to split off"),
    splitProceeds: read("splitProceeds", "Cash from the split"),
    propertyTaxTotal: read("propertyTaxTotal", "Property tax"),
  };
  if ((deal.splitAcres ?? 0) > 0 !== (deal.splitProceeds ?? 0) > 0) throw new Error("Enter both the acres to split off and the cash you expect after costs.");
  return deal;
}
