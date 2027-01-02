import type { CountyRef, Listing, ModelAssumptions } from "./types.ts";

export function expectedRentPerAcre(
  listing: Pick<Listing, "county" | "pi">,
  county: CountyRef | undefined,
  assumptions: ModelAssumptions,
): { rent: number | null; source: string } {
  const base = county?.usdaCashRent2026 ?? null;
  if (base == null) return { rent: null, source: "no USDA county cash rent" };
  if (listing.pi == null || county?.typicalPi == null || !(county.typicalPi > 0)) {
    return { rent: base, source: "USDA 2026 county cash rent" };
  }
  const ratio = listing.pi / county.typicalPi;
  const rent = base * ratio ** assumptions.piRentElasticity;
  return {
    rent,
    source: `USDA 2026 county rent × (PI / typical PI)^${assumptions.piRentElasticity.toFixed(2)}`,
  };
}
