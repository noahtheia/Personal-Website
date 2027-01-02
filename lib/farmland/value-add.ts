import { hasCautionLease, hasUpsideLease, parseEnergyLeases, type EnergyLease } from "./energy.ts";
import { powerForCounty, type PowerProximity } from "./power.ts";
import { DEFAULT_UNDERWRITING } from "./underwriting.ts";
import type { Listing } from "./types.ts";

export type EnergyContext = {
  power: PowerProximity | null;
  energyLeases: EnergyLease[];
  energyCaution: boolean;
  energyUpside: boolean;
  energyLeaseValuePerAcre: number | null;
  energyStage: "operating" | "option" | null;
};

/** Power distance and stated energy leases. None of this changes as-is fair value or a bid. */
export function energyContext(opts: {
  listing: Pick<Listing, "county" | "notes" | "windNotes" | "leaseStatus">;
  text?: string | null;
  capRate?: number;
}): EnergyContext {
  const text = opts.text ?? [opts.listing.notes, opts.listing.windNotes, opts.listing.leaseStatus].filter(Boolean).join(" ");
  const energyLeases = parseEnergyLeases(text);
  const paid = energyLeases.find((lease) => lease.annualPayment != null && lease.paymentUnit === "acre" && lease.type !== "pore_space");
  const cap = opts.capRate && opts.capRate > 0 ? opts.capRate : DEFAULT_UNDERWRITING.energyCapRate;
  const operating = paid?.annualPayment != null ? paid.annualPayment / cap : null;
  return {
    power: powerForCounty(opts.listing.county),
    energyLeases,
    energyCaution: hasCautionLease(energyLeases),
    energyUpside: hasUpsideLease(energyLeases),
    energyLeaseValuePerAcre: operating == null ? null : paid?.stage === "option" ? operating * 0.25 : operating,
    energyStage: paid?.stage ?? energyLeases[0]?.stage ?? null,
  };
}
