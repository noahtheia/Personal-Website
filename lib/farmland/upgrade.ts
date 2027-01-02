import { piTier } from "./counties.ts";
import { holdIrr } from "./math.ts";
import type { PiTier } from "./types.ts";

export type UpgradeAssumptions = {
  tileCostPerAcre: number;
  limeCostPerAcre: number;
  conversionCostPerAcre: number;
  waterwayCostPerAcre: number;
  rentExcellent: number;
  rentGood: number;
  rentAverage: number;
  rentFair: number;
  solarRentLow: number;
  solarRentHigh: number;
  windRentLow: number;
  windRentHigh: number;
  batteryRentLow: number;
  energyCapRate: number;
};

export const DEFAULT_UPGRADE_ASSUMPTIONS: UpgradeAssumptions = {
  tileCostPerAcre: 1400,
  limeCostPerAcre: 75,
  conversionCostPerAcre: 500,
  waterwayCostPerAcre: 200,
  rentExcellent: 375,
  rentGood: 325,
  rentAverage: 273,
  rentFair: 200,
  solarRentLow: 1000,
  solarRentHigh: 2999,
  windRentLow: 8000,
  windRentHigh: 40000,
  batteryRentLow: 1500,
  energyCapRate: 0.09,
};

export type UpgradeInputs = {
  drainage: "pattern tiled" | "needs tile" | "poorly drained" | null;
  fertility: "lime needed" | "fertility stated" | null;
  crpExpiry: string | null;
  convertibleNote: string | null;
  currentRentPerAcre: number | null;
  wetAcres: number | null;
};

export type UpgradeItem = {
  key: string;
  label: string;
  status: "stated" | "unknown";
  acres: number | null;
  costPerAcre: number | null;
  rentUpliftPerAcre: number | null;
  valueUpliftPerAcre: number | null;
  note: string;
};

export type UpgradeScenario = {
  inputs: UpgradeInputs;
  items: UpgradeItem[];
  costPerAcre: number | null;
  valueAddIrr: number | null;
  reasons: string[];
};

const NEXT_TIER: Record<PiTier, PiTier | null> = {
  fair: "average",
  average: "good",
  good: "excellent",
  excellent: null,
  unknown: null,
};

export function rentForTier(tier: PiTier, assumptions: UpgradeAssumptions): number | null {
  if (tier === "excellent") return assumptions.rentExcellent;
  if (tier === "good") return assumptions.rentGood;
  if (tier === "average") return assumptions.rentAverage;
  if (tier === "fair") return assumptions.rentFair;
  return null;
}

/** Read upgrade clues only when the listing states them. */
export function parseUpgradeInputs(text: string | null | undefined): UpgradeInputs {
  const src = text ?? "";
  let drainage: UpgradeInputs["drainage"] = null;
  if (/pattern[- ]tiled/i.test(src)) drainage = "pattern tiled";
  else if (/needs? tile|untiled|not tiled/i.test(src)) drainage = "needs tile";
  else if (/poorly drained|wet acres|seasonal wet/i.test(src)) drainage = "poorly drained";
  const fertility = /needs? lime|lime needed|low pH/i.test(src) ? "lime needed" : /fertility/i.test(src) ? "fertility stated" : null;
  const crp = src.match(/CRP\s+(?:expires?|expiring|contract ends?)\s+(?:in\s+)?(\d{4}|[A-Za-z]+\s+\d{4})/i);
  const convertible = src.match(/([\d,.]+)\s+acres?\s+(?:of\s+)?(?:pasture|timber|CRP|waste)/i);
  const rent = src.match(/(?:current|cash)\s+rent\s+(?:of\s+)?\$?\s*([\d,]+(?:\.\d+)?)\s*(?:\/|per)\s*acre/i);
  const wet = src.match(/([\d,.]+)\s+(?:poorly drained|wet)\s+acres/i);
  return {
    drainage,
    fertility,
    crpExpiry: crp?.[1] ?? null,
    convertibleNote: convertible ? convertible[0] : /CRP|pasture|timber/i.test(src) && /convert|tillable/i.test(src) ? "convertible acres mentioned" : null,
    currentRentPerAcre: rent ? Number(rent[1].replace(/,/g, "")) : null,
    wetAcres: wet ? Number(wet[1].replace(/,/g, "")) : null,
  };
}

export function buildUpgradeScenario(opts: {
  text: string | null;
  pi: number | null;
  acres: number | null;
  tillableAcres: number | null;
  fairValuePerAcre: number | null;
  dollarsPerPi: number | null;
  purchasePricePerAcre: number | null;
  assumptions: UpgradeAssumptions;
  holdYears: number;
  appreciation: number;
  closingCostPct: number;
  saleCostPct: number;
}): UpgradeScenario {
  const inputs = parseUpgradeInputs(opts.text);
  const tier = piTier(opts.pi);
  const next = NEXT_TIER[tier];
  const currentRent = rentForTier(tier, opts.assumptions);
  const nextRent = next ? rentForTier(next, opts.assumptions) : null;
  const rentStep = currentRent != null && nextRent != null ? nextRent - currentRent : null;
  const valueStep = opts.dollarsPerPi != null && opts.pi != null ? opts.dollarsPerPi * Math.max(4, opts.pi * 0.04) : null;
  const items: UpgradeItem[] = [];
  const reasons: string[] = [];

  const tileAcres = inputs.wetAcres;
  items.push({
    key: "drainage",
    label: "Drainage and tiling",
    status: inputs.drainage ? "stated" : "unknown",
    acres: tileAcres,
    costPerAcre: inputs.drainage === "needs tile" || inputs.drainage === "poorly drained" ? opts.assumptions.tileCostPerAcre : null,
    rentUpliftPerAcre: inputs.drainage === "needs tile" || inputs.drainage === "poorly drained" ? rentStep : null,
    valueUpliftPerAcre: inputs.drainage === "needs tile" || inputs.drainage === "poorly drained" ? valueStep : null,
    note: inputs.drainage ? `Listing states ${inputs.drainage}.` : "Drainage condition was not stated.",
  });
  if (inputs.drainage === "needs tile" || inputs.drainage === "poorly drained") reasons.push("listing says the ground needs drainage work");

  items.push({
    key: "fertility",
    label: "Lime and fertility",
    status: inputs.fertility ? "stated" : "unknown",
    acres: inputs.fertility === "lime needed" ? opts.tillableAcres : null,
    costPerAcre: inputs.fertility === "lime needed" ? opts.assumptions.limeCostPerAcre : null,
    rentUpliftPerAcre: null,
    valueUpliftPerAcre: null,
    note: inputs.fertility ? `Listing states ${inputs.fertility}.` : "Lime or fertility need was not stated.",
  });

  const convertibleAcres = opts.acres != null && opts.tillableAcres != null ? Math.max(0, opts.acres - opts.tillableAcres) : null;
  const convertibleKnown = inputs.crpExpiry != null || inputs.convertibleNote != null || (opts.tillableAcres != null && opts.acres != null && opts.tillableAcres < opts.acres);
  items.push({
    key: "conversion",
    label: "Convert pasture, timber, CRP, or waste",
    status: convertibleKnown ? "stated" : "unknown",
    acres: convertibleKnown ? convertibleAcres : null,
    costPerAcre: convertibleKnown ? opts.assumptions.conversionCostPerAcre : null,
    rentUpliftPerAcre: convertibleKnown ? currentRent : null,
    valueUpliftPerAcre: convertibleKnown ? opts.fairValuePerAcre : null,
    note: inputs.crpExpiry
      ? `CRP expires ${inputs.crpExpiry}.`
      : convertibleKnown
        ? "Tillable acres are below total acres, so non-tillable acres are identified. Soil suitability is not inferred."
        : "Convertible acres were not stated.",
  });
  if (inputs.crpExpiry && convertibleAcres != null) reasons.push(`CRP expiring: ${convertibleAcres} ac convertible`);
  else if (inputs.crpExpiry) reasons.push(`CRP expiring ${inputs.crpExpiry}`);

  items.push({
    key: "waterway",
    label: "Waterway and erosion",
    status: /waterway|erosion|gully/i.test(opts.text ?? "") ? "stated" : "unknown",
    acres: null,
    costPerAcre: /needs?.{0,20}(waterway|erosion)|eroded/i.test(opts.text ?? "") ? opts.assumptions.waterwayCostPerAcre : null,
    rentUpliftPerAcre: null,
    valueUpliftPerAcre: null,
    note: /waterway|erosion|gully/i.test(opts.text ?? "") ? "Listing mentions waterway or erosion." : "Waterway or erosion condition was not stated.",
  });

  const marketRent = currentRent;
  const belowMarket = inputs.currentRentPerAcre != null && marketRent != null && inputs.currentRentPerAcre < marketRent;
  items.push({
    key: "release",
    label: "Re-lease below-market rent",
    status: inputs.currentRentPerAcre != null ? "stated" : "unknown",
    acres: opts.tillableAcres,
    costPerAcre: 0,
    rentUpliftPerAcre: belowMarket && marketRent != null && inputs.currentRentPerAcre != null ? marketRent - inputs.currentRentPerAcre : null,
    valueUpliftPerAcre: null,
    note: inputs.currentRentPerAcre == null
      ? "Current lease rent was not stated."
      : belowMarket
        ? `Stated rent $${inputs.currentRentPerAcre}/ac is below the ${tier} middle-third rent of $${marketRent}/ac.`
        : `Stated rent $${inputs.currentRentPerAcre}/ac is not below the tier rent.`,
  });
  if (belowMarket) reasons.push("current lease rent is below the tier rent");

  const knownCosts = items.filter((item) => item.costPerAcre != null && item.acres != null && opts.acres);
  const costTotal = knownCosts.reduce((sum, item) => sum + (item.costPerAcre ?? 0) * (item.acres ?? 0), 0);
  const costPerAcre = opts.acres && knownCosts.length ? costTotal / opts.acres : null;
  const rentUplift = items.reduce((sum, item) => sum + (item.rentUpliftPerAcre ?? 0), 0);
  const price = opts.purchasePricePerAcre;
  const valueAddIrr = price != null && currentRent != null && costPerAcre != null
    ? holdIrr({
        pricePerAcre: price + costPerAcre,
        rentPerAcre: currentRent + rentUplift,
        holdYears: opts.holdYears,
        appreciation: opts.appreciation,
        closingCostPct: opts.closingCostPct,
        saleCostPct: opts.saleCostPct,
        exitPricePerAcre: opts.fairValuePerAcre != null ? opts.fairValuePerAcre + (valueStep ?? 0) : null,
      })
    : null;

  return { inputs, items, costPerAcre, valueAddIrr, reasons };
}
