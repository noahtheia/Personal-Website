import { piTier } from "./counties.ts";

/**
 * Buyer's assumptions: the target return, the costs of owning, and the size of
 * each improvement. They are separate from the price models on purpose, so
 * changing a target never moves fair value or its accuracy record.
 * Defaults are the base case of the January 2027 return playbook.
 */
export type UnderwritingAssumptions = {
  targetReturn: number;
  holdYears: number;
  landGrowth: number;
  rentGrowth: number;
  costGrowth: number;
  buyCostPct: number;
  saleCostPct: number;
  managementPct: number;
  insurancePerAcre: number;
  taxExcellent: number;
  taxGood: number;
  taxAverage: number;
  taxFair: number;
  taxOtherAcres: number;
  valuePerRentDollar: number;
  tileCostPerAcre: number;
  tileRentGainPerAcre: number;
  solarRentPerAcre: number;
  solarAcres: number;
  solarExitMultiple: number;
  batteryRentPerAcre: number;
  batteryAcres: number;
  batteryExitMultiple: number;
  energyStartYear: number;
  energyRentGrowth: number;
  energyOddsFiled: number;
  energyOddsUnfiled: number;
  energyCapRate: number;
};

export const DEFAULT_UNDERWRITING: UnderwritingAssumptions = {
  targetReturn: 0.08,
  holdYears: 10,
  landGrowth: 0.03,
  rentGrowth: 0.03,
  costGrowth: 0.03,
  buyCostPct: 0.01,
  saleCostPct: 0.04,
  managementPct: 0.06,
  insurancePerAcre: 5,
  taxExcellent: 80,
  taxGood: 62,
  taxAverage: 45,
  taxFair: 30,
  taxOtherAcres: 10,
  valuePerRentDollar: 40,
  tileCostPerAcre: 1200,
  tileRentGainPerAcre: 40,
  solarRentPerAcre: 1500,
  solarAcres: 30,
  solarExitMultiple: 11,
  batteryRentPerAcre: 4000,
  batteryAcres: 10,
  batteryExitMultiple: 10,
  energyStartYear: 6,
  energyRentGrowth: 0.02,
  energyOddsFiled: 0.19,
  energyOddsUnfiled: 0.05,
  energyCapRate: 0.09,
};

export type UnderwritingField = {
  key: keyof UnderwritingAssumptions;
  label: string;
  unit: "percent" | "dollars" | "number";
  min: number;
  max: number;
};

/** Form order. Percent fields are shown and posted as percentages, so 8 means 8%. */
export const UNDERWRITING_GROUPS: { title: string; fields: UnderwritingField[] }[] = [
  {
    title: "Target and hold",
    fields: [
      { key: "targetReturn", label: "Target return", unit: "percent", min: 0, max: 30 },
      { key: "holdYears", label: "Years held", unit: "number", min: 2, max: 40 },
      { key: "landGrowth", label: "Land value growth", unit: "percent", min: -5, max: 8 },
      { key: "rentGrowth", label: "Rent growth", unit: "percent", min: -5, max: 8 },
      { key: "costGrowth", label: "Cost growth", unit: "percent", min: -5, max: 10 },
      { key: "buyCostPct", label: "Cost to buy", unit: "percent", min: 0, max: 10 },
      { key: "saleCostPct", label: "Cost to sell", unit: "percent", min: 0, max: 15 },
    ],
  },
  {
    title: "Yearly costs",
    fields: [
      { key: "managementPct", label: "Farm manager, share of rent", unit: "percent", min: 0, max: 20 },
      { key: "insurancePerAcre", label: "Insurance per acre", unit: "dollars", min: 0, max: 100 },
      { key: "taxExcellent", label: "Property tax, excellent soil", unit: "dollars", min: 0, max: 300 },
      { key: "taxGood", label: "Property tax, good soil", unit: "dollars", min: 0, max: 300 },
      { key: "taxAverage", label: "Property tax, average soil", unit: "dollars", min: 0, max: 300 },
      { key: "taxFair", label: "Property tax, fair soil", unit: "dollars", min: 0, max: 300 },
      { key: "taxOtherAcres", label: "Property tax, acres not farmed", unit: "dollars", min: 0, max: 300 },
    ],
  },
  {
    title: "Improvements",
    fields: [
      { key: "tileCostPerAcre", label: "Drainage tile cost per acre", unit: "dollars", min: 0, max: 5000 },
      { key: "tileRentGainPerAcre", label: "Rent gain on drained acres", unit: "dollars", min: 0, max: 200 },
      { key: "valuePerRentDollar", label: "Land value per $1 of rent", unit: "number", min: 0, max: 80 },
    ],
  },
  {
    title: "Energy, never counted in a bid",
    fields: [
      { key: "solarRentPerAcre", label: "Solar rent per acre", unit: "dollars", min: 0, max: 10000 },
      { key: "solarAcres", label: "Solar acres", unit: "number", min: 0, max: 1000 },
      { key: "solarExitMultiple", label: "Solar sale value, times rent", unit: "number", min: 0, max: 30 },
      { key: "batteryRentPerAcre", label: "Battery rent per acre", unit: "dollars", min: 0, max: 30000 },
      { key: "batteryAcres", label: "Battery acres", unit: "number", min: 0, max: 200 },
      { key: "batteryExitMultiple", label: "Battery sale value, times rent", unit: "number", min: 0, max: 30 },
      { key: "energyStartYear", label: "First year of energy rent", unit: "number", min: 1, max: 20 },
      { key: "energyRentGrowth", label: "Energy rent growth", unit: "percent", min: 0, max: 8 },
      { key: "energyOddsFiled", label: "Odds if a developer is signed", unit: "percent", min: 0, max: 100 },
      { key: "energyOddsUnfiled", label: "Odds with no developer", unit: "percent", min: 0, max: 100 },
      { key: "energyCapRate", label: "Yield used to value a stated lease", unit: "percent", min: 1, max: 30 },
    ],
  },
];

export function mergeUnderwriting(partial?: Partial<UnderwritingAssumptions> | null): UnderwritingAssumptions {
  return { ...DEFAULT_UNDERWRITING, ...(partial ?? {}) };
}

/** Read the settings form. Blank fields keep their current value; out-of-range values are an error, not a silent clamp. */
export function parseUnderwritingForm(form: FormData, current: UnderwritingAssumptions): UnderwritingAssumptions {
  const next = { ...current };
  for (const field of UNDERWRITING_GROUPS.flatMap((group) => group.fields)) {
    const raw = form.get(field.key);
    if (typeof raw !== "string" || raw.trim() === "") continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < field.min || value > field.max) {
      throw new Error(`${field.label} must be between ${field.min} and ${field.max}.`);
    }
    next[field.key] = field.unit === "percent" ? value / 100 : value;
  }
  next.holdYears = Math.round(next.holdYears);
  next.energyStartYear = Math.round(next.energyStartYear);
  return next;
}

/** Property tax per tillable acre. Illinois assesses farmland on its soil rating, so it rises with PI. Estimates. */
export function taxPerTillableAcre(pi: number | null, assumptions: UnderwritingAssumptions): number {
  const tier = piTier(pi);
  if (tier === "excellent") return assumptions.taxExcellent;
  if (tier === "good") return assumptions.taxGood;
  if (tier === "fair") return assumptions.taxFair;
  return assumptions.taxAverage;
}
