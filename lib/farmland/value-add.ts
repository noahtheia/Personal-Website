import { hasCautionLease, hasUpsideLease, parseEnergyLeases, type EnergyLease } from "./energy.ts";
import { powerForCounty, type PowerProximity } from "./power.ts";
import { buildUpgradeScenario, DEFAULT_UPGRADE_ASSUMPTIONS, type UpgradeAssumptions, type UpgradeScenario } from "./upgrade.ts";
import type { Listing } from "./types.ts";

export type ValueAdd = {
  power: PowerProximity | null;
  energyLeases: EnergyLease[];
  energyCaution: boolean;
  energyUpside: boolean;
  energyLeaseValuePerAcre: number | null;
  energyStage: "operating" | "option" | null;
  powerOptionPerAcre: number | null;
  asImprovedPerAcre: number | null;
  upgrade: UpgradeScenario;
};

/** Shared energy, power, and upgrade outputs. None of these change as-is fair value. */
export function valueAddForListing(opts: {
  listing: Pick<Listing, "county" | "notes" | "windNotes" | "leaseStatus" | "pi" | "acres" | "tillableAcres">;
  text?: string | null;
  fairValuePerAcre: number | null;
  dollarsPerPi: number | null;
  purchasePricePerAcre: number | null;
  assumptions?: UpgradeAssumptions;
  holdYears: number;
  appreciation: number;
  closingCostPct: number;
  saleCostPct: number;
}): ValueAdd {
  const assumptions = opts.assumptions ?? DEFAULT_UPGRADE_ASSUMPTIONS;
  const text = opts.text ?? [opts.listing.notes, opts.listing.windNotes, opts.listing.leaseStatus].filter(Boolean).join(" ");
  const energyLeases = parseEnergyLeases(text);
  const paid = energyLeases.find((lease) => lease.annualPayment != null && lease.paymentUnit === "acre" && lease.type !== "pore_space");
  const cap = assumptions.energyCapRate > 0 ? assumptions.energyCapRate : 0.09;
  const operatingValue = paid?.annualPayment != null ? paid.annualPayment / cap : null;
  const energyLeaseValuePerAcre = operatingValue == null ? null : paid?.stage === "option" ? operatingValue * 0.25 : operatingValue;
  const upgrade = buildUpgradeScenario({
    text,
    pi: opts.listing.pi,
    acres: opts.listing.acres,
    tillableAcres: opts.listing.tillableAcres,
    fairValuePerAcre: opts.fairValuePerAcre,
    dollarsPerPi: opts.dollarsPerPi,
    purchasePricePerAcre: opts.purchasePricePerAcre,
    assumptions,
    holdYears: opts.holdYears,
    appreciation: opts.appreciation,
    closingCostPct: opts.closingCostPct,
    saleCostPct: opts.saleCostPct,
  });
  const uplift = upgrade.items.reduce((sum, item) => {
    if (item.valueUpliftPerAcre == null || item.acres == null || !opts.listing.acres) return sum;
    return sum + (item.valueUpliftPerAcre * item.acres) / opts.listing.acres;
  }, 0);
  const asImproved = opts.fairValuePerAcre != null && upgrade.reasons.length
    ? opts.fairValuePerAcre + uplift - (upgrade.costPerAcre ?? 0)
    : opts.fairValuePerAcre;
  return {
    power: powerForCounty(opts.listing.county),
    energyLeases,
    energyCaution: hasCautionLease(energyLeases),
    energyUpside: hasUpsideLease(energyLeases),
    energyLeaseValuePerAcre,
    energyStage: paid?.stage ?? (energyLeases[0]?.stage ?? null),
    powerOptionPerAcre: null,
    asImprovedPerAcre: asImproved,
    upgrade,
  };
}
