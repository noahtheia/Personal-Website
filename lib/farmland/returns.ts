import { irr, npv } from "./math.ts";
import { taxPerTillableAcre, type UnderwritingAssumptions } from "./underwriting.ts";

/** Facts about one farm. Unknown facts stay null and are never guessed into a bid. */
export type ReturnInputs = {
  /** Value of the farm with working drainage. Illinois soil ratings assume wet soils are drained. */
  fairValuePerAcre: number | null;
  /** Value of the tillable acres alone, used to price what is left after a split. */
  croplandValuePerAcre: number | null;
  totalAcres: number | null;
  tillableAcres: number | null;
  tillableEstimated: boolean;
  pi: number | null;
  marketRentPerAcre: number | null;
  /** No rent is published for this county, so nearby counties were used. */
  rentEstimated?: boolean;
  /** Rent in the current lease, per tillable acre, when known. */
  currentRentPerAcre: number | null;
  leaseOpen: boolean;
  /** Yearly property tax for the whole farm, when known from the tax bill. */
  propertyTaxTotal: number | null;
  drainage: "tiled" | "needs work" | null;
  wetAcres: number | null;
  splitClue: string | null;
  splitAcres: number | null;
  /** Cash from selling the split-off pieces, after survey and selling costs. */
  splitProceeds: number | null;
  energyDeveloperSigned: boolean;
};

export type LeverKey = "discount" | "lease" | "drainage" | "split";

export type LeverResult = {
  key: LeverKey;
  label: string;
  status: "counted" | "needs input" | "not available";
  /** Points of yearly return added on top of the steps above it. */
  added: number | null;
  returnAfter: number | null;
  note: string;
};

export type EnergyCase = {
  key: "solar" | "battery";
  label: string;
  ifBuilt: number | null;
  odds: number;
  weighted: number | null;
  note: string;
};

export type ReturnResult = {
  ok: boolean;
  problems: string[];
  pricePerAcre: number | null;
  priceBasis: "asking price" | "price you entered" | "fair value, no asking price";
  asIsValuePerAcre: number | null;
  netIncomePerAcre: number | null;
  netYield: number | null;
  /** Bought at fair value with nothing improved. */
  atFairValue: number | null;
  /** At the price, before improvements. This is what the farm-only bid is set on. */
  farmOnly: number | null;
  withLevers: number | null;
  levers: LeverResult[];
  energy: EnergyCase[];
  farmOnlyBidPerAcre: number | null;
  walkAwayPerAcre: number | null;
  /** "check facts" means the price would meet the target, but on estimated acres or an unknown soil rating. */
  status: "meets" | "meets with work" | "check facts" | "short" | "no price" | "incomplete";
};

type Plan = { lease: boolean; drainage: boolean; split: boolean; energy: "solar" | "battery" | null };

const NO_PLAN: Plan = { lease: false, drainage: false, split: false, energy: null };

type Farm = {
  total: number;
  tillable: number;
  other: number;
  fair: number;
  cropValue: number;
  otherValue: number;
  market: number;
  current: number | null;
  wet: number;
  splitOther: number;
  splitTillable: number;
  splitProceeds: number;
  inputs: ReturnInputs;
};

function farmFrom(inputs: ReturnInputs): Farm | null {
  const { totalAcres: total, tillableAcres, fairValuePerAcre: fair, marketRentPerAcre: market } = inputs;
  if (total == null || !(total > 0) || tillableAcres == null || fair == null || !(fair > 0) || market == null) return null;
  const tillable = Math.min(Math.max(0, tillableAcres), total);
  const other = total - tillable;
  const cropValue = inputs.croplandValuePerAcre ?? fair;
  const otherValue = other > 0 ? Math.max(0, (fair * total - cropValue * tillable) / other) : 0;
  const split = Math.min(Math.max(0, inputs.splitAcres ?? 0), total);
  const splitOther = Math.min(split, other);
  return {
    total, tillable, other, fair, cropValue, otherValue, market,
    current: inputs.currentRentPerAcre,
    wet: Math.min(Math.max(0, inputs.wetAcres ?? 0), tillable),
    splitOther,
    splitTillable: Math.min(split - splitOther, tillable),
    splitProceeds: inputs.splitProceeds ?? 0,
    inputs,
  };
}

/** Undrained acres are worth less than the soil rating implies, by the rent they lose times the value of a rent dollar. */
function wetDiscount(farm: Farm, a: UnderwritingAssumptions): number {
  return farm.wet * a.tileRentGainPerAcre * a.valuePerRentDollar;
}

function asIsValue(farm: Farm, a: UnderwritingAssumptions): number {
  return Math.max(0, farm.fair * farm.total - wetDiscount(farm, a));
}

/** Cash flows for years 1 to the sale, for the whole farm. The purchase itself is left out so a bid can be solved directly. */
function ownerFlows(farm: Farm, a: UnderwritingAssumptions, plan: Plan): number[] {
  const years = Math.max(1, Math.round(a.holdYears));
  const energyAcres = plan.energy === "solar" ? Math.min(a.solarAcres, farm.tillable) : plan.energy === "battery" ? Math.min(a.batteryAcres, farm.tillable) : 0;
  const energyRent = plan.energy === "solar" ? a.solarRentPerAcre : a.batteryRentPerAcre;
  const energyMultiple = plan.energy === "solar" ? a.solarExitMultiple : a.batteryExitMultiple;
  const taxRate = taxPerTillableAcre(farm.inputs.pi, a);
  const estimatedTax = taxRate * farm.tillable + a.taxOtherAcres * farm.other;
  const taxScale = farm.inputs.propertyTaxTotal != null && estimatedTax > 0 ? farm.inputs.propertyTaxTotal / estimatedTax : 1;
  const flows: number[] = [];
  for (let t = 1; t <= years; t++) {
    const rentGrowth = (1 + a.rentGrowth) ** (t - 1);
    const costGrowth = (1 + a.costGrowth) ** (t - 1);
    const improved = t >= 2;
    const sold = plan.split && improved;
    const tillable = farm.tillable - (sold ? farm.splitTillable : 0);
    const other = farm.other - (sold ? farm.splitOther : 0);
    const energyOn = energyAcres > 0 && t >= a.energyStartYear;
    const farmed = Math.max(0, tillable - (energyOn ? energyAcres : 0));
    const atMarket = farm.current == null || (plan.lease && improved);
    const drained = plan.drainage && improved;
    // Market rent is for drained ground. A current rent already reflects wet spots.
    const wetAdjustment = atMarket ? (drained ? 0 : -a.tileRentGainPerAcre) : drained ? a.tileRentGainPerAcre : 0;
    const cropRent = Math.max(0, farmed * (atMarket ? farm.market : (farm.current as number)) + Math.min(farm.wet, farmed) * wetAdjustment) * rentGrowth;
    const energyIncome = energyOn ? energyAcres * energyRent * (1 + a.energyRentGrowth) ** (t - a.energyStartYear) : 0;
    const tax = (taxRate * tillable + a.taxOtherAcres * other) * taxScale * costGrowth;
    const insurance = a.insurancePerAcre * (tillable + other) * costGrowth;
    let flow = cropRent * (1 - a.managementPct) + energyIncome - tax - insurance;
    if (t === 1 && plan.drainage) flow -= farm.wet * a.tileCostPerAcre;
    if (t === 1 && plan.split) flow += farm.splitProceeds;
    flows.push(flow);
  }
  let value = asIsValue(farm, a) + (plan.drainage ? wetDiscount(farm, a) : 0);
  if (plan.split) value -= farm.splitTillable * farm.cropValue + farm.splitOther * farm.otherValue;
  if (energyAcres > 0 && years >= a.energyStartYear) value -= energyAcres * farm.cropValue;
  // A buyer at the sale pays a multiple of the next year's energy rent, if the project is running by then.
  const energyExit = energyAcres > 0 && years >= a.energyStartYear
    ? energyAcres * energyRent * (1 + a.energyRentGrowth) ** (years + 1 - a.energyStartYear) * energyMultiple
    : 0;
  const exit = Math.max(0, value) * (1 + a.landGrowth) ** years + energyExit;
  flows[years - 1] += exit * (1 - a.saleCostPct);
  return flows;
}

function returnAt(farm: Farm, a: UnderwritingAssumptions, plan: Plan, pricePerAcre: number): number | null {
  if (!(pricePerAcre > 0)) return null;
  return irr([-pricePerAcre * farm.total * (1 + a.buyCostPct), ...ownerFlows(farm, a, plan)], 0.05);
}

/** Highest price per acre that still earns the target, never above what the farm is worth as it stands. */
function bidFor(farm: Farm, a: UnderwritingAssumptions, plan: Plan): number {
  const worth = npv(a.targetReturn, [0, ...ownerFlows(farm, a, plan)]);
  const price = worth / (1 + a.buyCostPct) / farm.total;
  return Math.max(0, Math.min(price, asIsValue(farm, a) / farm.total));
}

export function computeReturns(
  inputs: ReturnInputs,
  a: UnderwritingAssumptions,
  opts: { askingPricePerAcre?: number | null; testPricePerAcre?: number | null } = {},
): ReturnResult {
  const test = opts.testPricePerAcre != null && opts.testPricePerAcre > 0 ? opts.testPricePerAcre : null;
  const ask = opts.askingPricePerAcre != null && opts.askingPricePerAcre > 0 ? opts.askingPricePerAcre : null;
  const priceBasis: ReturnResult["priceBasis"] = test != null ? "price you entered" : ask != null ? "asking price" : "fair value, no asking price";
  const farm = farmFrom(inputs);
  if (!farm) {
    const problems: string[] = [];
    if (inputs.totalAcres == null) problems.push("Total acres are missing.");
    if (inputs.tillableAcres == null) problems.push("Tillable acres are missing.");
    if (inputs.fairValuePerAcre == null) problems.push("Fair value could not be computed.");
    if (inputs.marketRentPerAcre == null) problems.push("No county cash rent is on file.");
    return {
      ok: false, problems, pricePerAcre: test ?? ask, priceBasis, asIsValuePerAcre: null, netIncomePerAcre: null, netYield: null,
      atFairValue: null, farmOnly: null, withLevers: null, levers: [], energy: [], farmOnlyBidPerAcre: null, walkAwayPerAcre: null, status: "incomplete",
    };
  }

  const asIs = asIsValue(farm, a) / farm.total;
  const price = test ?? ask ?? asIs;
  const atFairValue = returnAt(farm, a, NO_PLAN, asIs);
  const farmOnly = returnAt(farm, a, NO_PLAN, price);
  const levers: LeverResult[] = [];
  let plan: Plan = { ...NO_PLAN };
  let running = farmOnly;

  const gap = asIs > 0 ? 1 - price / asIs : 0;
  levers.push({
    key: "discount",
    label: gap >= 0 ? "Buy below fair value" : "Price above fair value",
    status: test == null && ask == null ? "needs input" : "counted",
    added: test == null && ask == null ? null : farmOnly != null && atFairValue != null ? farmOnly - atFairValue : null,
    returnAfter: farmOnly,
    note: test == null && ask == null ? "No asking price. Enter a price to test one." : `${Math.abs(gap * 100).toFixed(0)}% ${gap >= 0 ? "below" : "above"} fair value.`,
  });

  const count = (key: LeverKey, label: string, next: Plan, note: string) => {
    plan = next;
    const after = returnAt(farm, a, plan, price);
    levers.push({ key, label, status: "counted", added: after != null && running != null ? after - running : null, returnAfter: after, note });
    running = after;
  };
  const skip = (key: LeverKey, label: string, status: "needs input" | "not available", note: string) =>
    levers.push({ key, label, status, added: null, returnAfter: running, note });

  const leaseLabel = "Reset a low rent";
  if (farm.tillable === 0) skip("lease", leaseLabel, "not available", "No tillable acres.");
  else if (farm.current == null) {
    if (inputs.leaseOpen) skip("lease", leaseLabel, "not available", "The lease is open, so market rent is already assumed from year one.");
    else skip("lease", leaseLabel, "needs input", "Ask for the current rent and the lease end date. Market rent is assumed until then.");
  } else if (farm.current >= farm.market) skip("lease", leaseLabel, "not available", `Current rent of $${Math.round(farm.current)} is at or above the market estimate of $${Math.round(farm.market)}.`);
  else count("lease", leaseLabel, { ...plan, lease: true }, `From $${Math.round(farm.current)} to $${Math.round(farm.market)} an acre from year two.`);

  const drainLabel = "Fix drainage";
  if (farm.wet > 0) count("drainage", drainLabel, { ...plan, drainage: true }, `${farm.wet.toFixed(0)} wet acres at $${Math.round(a.tileCostPerAcre)} an acre. Fair value is marked down until they are tiled.`);
  else if (inputs.drainage === "tiled") skip("drainage", drainLabel, "not available", "The listing says it is tiled. Ask for the tile map.");
  else if (inputs.drainage === "needs work") skip("drainage", drainLabel, "needs input", "The listing points to wet ground. Enter the wet acres after checking spring aerial photos and the outlet.");
  else skip("drainage", drainLabel, "needs input", "Drainage is not stated. Check spring aerial photos, then enter wet acres if there are any.");

  const splitLabel = "Split off house or timber";
  if ((inputs.splitAcres ?? 0) > 0 && (inputs.splitProceeds ?? 0) > 0) {
    count("split", splitLabel, { ...plan, split: true }, `Sell ${(farm.splitOther + farm.splitTillable).toFixed(0)} acres in year one for $${Math.round(farm.splitProceeds).toLocaleString("en-US")} after costs.`);
  } else if (inputs.splitClue || farm.other >= 10) {
    skip("split", splitLabel, "needs input", `${inputs.splitClue ?? `${farm.other.toFixed(0)} acres are not farmed.`} Price the pieces from local sales, then enter acres and cash after costs.`);
  } else skip("split", splitLabel, "not available", "Nearly all of the farm is tillable.");

  const odds = inputs.energyDeveloperSigned ? a.energyOddsFiled : a.energyOddsUnfiled;
  const plain = ownerFlows(farm, a, NO_PLAN);
  const energy: EnergyCase[] = ([
    { key: "solar", label: "Solar lease", acres: a.solarAcres, floor: 25 },
    { key: "battery", label: "Battery lease", acres: a.batteryAcres, floor: 5 },
  ] as const).filter((item) => item.acres > 0 && farm.tillable >= item.floor).map((item) => {
    const ifBuilt = returnAt(farm, a, { ...NO_PLAN, energy: item.key }, price);
    const built = ownerFlows(farm, a, { ...NO_PLAN, energy: item.key });
    const acres = Math.min(item.acres, farm.tillable);
    return {
      key: item.key,
      label: item.label,
      ifBuilt,
      odds,
      weighted: irr([-price * farm.total * (1 + a.buyCostPct), ...plain.map((flow, i) => flow + odds * (built[i] - flow))], 0.05),
      note: `${acres.toFixed(0)} acres at $${Math.round(item.key === "solar" ? a.solarRentPerAcre : a.batteryRentPerAcre).toLocaleString("en-US")} an acre from year ${a.energyStartYear}.`,
    };
  });

  const farmOnlyBid = bidFor(farm, a, NO_PLAN);
  const walkAway = Math.max(farmOnlyBid, bidFor(farm, a, plan));
  const firstYear = ownerFlows(farm, { ...a, holdYears: 2 }, NO_PLAN)[0];
  const realPrice = test ?? ask;
  const problems: string[] = [];
  if (inputs.tillableEstimated) problems.push("Tillable acres are not stated, so an estimate is used.");
  if (inputs.pi == null) problems.push("The soil rating is not stated, so fair value and rent use the county average.");
  const unproven = problems.length > 0;
  if (inputs.rentEstimated) problems.push("No cash rent is published for this county. Rent is the middle of the four nearest counties.");
  return {
    ok: true,
    problems,
    pricePerAcre: price,
    priceBasis,
    asIsValuePerAcre: asIs,
    netIncomePerAcre: firstYear / farm.total,
    netYield: price > 0 ? firstYear / farm.total / price : null,
    atFairValue,
    farmOnly,
    withLevers: running,
    levers,
    energy,
    farmOnlyBidPerAcre: farmOnlyBid,
    walkAwayPerAcre: walkAway,
    status: realPrice == null ? "no price" : realPrice > walkAway ? "short" : unproven ? "check facts" : realPrice <= farmOnlyBid ? "meets" : "meets with work",
  };
}

/** Returns across purchase discounts and growth rates, before improvements. Rent grows at the same rate as land. */
export function sensitivity(inputs: ReturnInputs, a: UnderwritingAssumptions): { discount: number; cells: { growth: number; value: number | null }[] }[] {
  const farm = farmFrom(inputs);
  if (!farm) return [];
  const asIs = asIsValue(farm, a) / farm.total;
  return [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3].map((discount) => ({
    discount,
    cells: [0, 0.03, 0.045].map((growth) => ({ growth, value: returnAt(farm, { ...a, landGrowth: growth, rentGrowth: growth }, NO_PLAN, asIs * (1 - discount)) })),
  }));
}
