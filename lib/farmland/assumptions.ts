import type { ModelAssumptions } from "./types.ts";

export const DEFAULT_ASSUMPTIONS: ModelAssumptions = {
  minGrossYield: 0.04,
  minGrossIrr: 0.1,
  baseAppreciation: 0.03,
  maxAppreciation: 0.06,
  holdYears: 7,
  closingCostPct: 0.02,
  saleCostPct: 0.05,
  rentGrowth: 0,
  blendWeightComps: 0.7,
  minCountyComps: 3,
  minRegionComps: 5,
  confidenceZ: 1.0,
  defaultConfidencePct: 0.12,
  realizeDiscountAtResale: true,
  minPurchaseDiscount: 0.1,
  maxBidVsFairValue: 1,
  piRentElasticity: 0.65,
  requirePreferredSeller: false,
  maxDriveHours: 4,
  preferredSellerTypes: ["estate", "trust", "estate_trust", "no_sale"],
  countyDollarsPerPi: {},
  regionDollarsPerPi: {},
  stateDollarsPerPi: null,
};

export function mergeAssumptions(partial?: Partial<ModelAssumptions> | null): ModelAssumptions {
  return {
    ...DEFAULT_ASSUMPTIONS,
    ...(partial ?? {}),
    preferredSellerTypes: partial?.preferredSellerTypes ?? DEFAULT_ASSUMPTIONS.preferredSellerTypes,
    countyDollarsPerPi: { ...(partial?.countyDollarsPerPi ?? {}) },
    regionDollarsPerPi: { ...(partial?.regionDollarsPerPi ?? {}) },
  };
}

export function clampAppreciation(value: number, assumptions: ModelAssumptions): number {
  return Math.min(assumptions.maxAppreciation, Math.max(-0.05, value));
}
