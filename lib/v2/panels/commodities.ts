// Panels P6 and P8 (P8 at the end of the file; amendment A17).
//
// Panel P6, commodity groups (research/v2/PROTOCOL.md section 2): five World
// Bank Pink Sheet group price indices (energy, agriculture, fertilizers, base
// metals ex. iron ore, precious metals). Month t's excess return is the
// index's change from t − 1 to t, taken as a log change and converted back to
// a simple return, less the US T-bill return for month t.
//
// These are spot index returns: a futures position would also earn roll yield
// (convenience yield less storage and financing), which they leave out. The
// Pink Sheet's monthly prices are averages of daily or weekly quotes, so
// "month t" runs from the average of t − 1 to the average of t, not between
// month ends; averaging smooths the series and adds positive first-order
// autocorrelation to its changes (Working 1960), so a signal that includes
// month t partly knows month t + 1's change. The panel is therefore marked
// `averaged`, and the lab starts every P6 event and book return one month
// after formation, over t + 2 .. t + h + 1 (research/v2/PROTOCOL.md amendment
// A1; lib/v2/lab/forecast.ts and portfolio.ts, `gap`).
//
// The T-bill return comes in as a parameter (the Ken French RF, in decimal),
// so this module fetches nothing; buildCommodityPanel reads the World Bank
// workbook from the git-ignored cache that scripts/v2/sources/worldbank.ts
// fills. Node only (it reads files); commodityPanelFrom is pure.

import { monthDiff } from "../../regime/months.ts";
import { frenchSource } from "../../../scripts/v2/sources/french.ts";
import { loadWorldBankIndices, loadWorldBankPrices, WB_LICENCE, WB_MONTHLY_NAME, WB_SOURCE, type WbGroup, type WorldBankIndices, type WorldBankPrices } from "../../../scripts/v2/sources/worldbank.ts";
import type { Member, Month, Panel } from "../types.ts";

export type PanelSource = Panel["sources"][number];

/** P6's members (protocol section 2), by World Bank group key, in panel order. */
export const P6_MEMBERS: readonly { id: WbGroup; label: string }[] = [
  { id: "energy", label: "Energy" },
  { id: "agriculture", label: "Agriculture" },
  { id: "fertilizers", label: "Fertilizers" },
  { id: "base_metals", label: "Base metals (ex. iron ore)" },
  { id: "precious_metals", label: "Precious metals" },
];

export const P6_LABEL = "Commodity groups";

export const P6_BASIS =
  "World Bank Pink Sheet group price index (nominal USD, monthly average of spot quotes, 2010 = 100): change from month t − 1 to t (log change converted to simple), less the month's US T-bill return (Ken French RF). Spot index returns without roll yield; not an investable futures return.";

/** The T-bill return used when the caller names no other: Ken French's RF (the one-month Treasury bill), with the French source line (manifest key, URL, licence) that scripts/v2/sources/french.ts fetches under. */
export const FRENCH_RF_SOURCE: PanelSource = frenchSource("ff3");

/**
 * The US T-bill return for each month, in decimal (French publishes RF in
 * percent: divide by 100 first), as a month → value map or as a monthly
 * series from `start` (the shape lib/regime uses).
 */
export type RiskFree = Map<Month, number> | { start: Month; values: ArrayLike<number> };

/** Above this, a "decimal" monthly T-bill return is a percentage passed by mistake (US one-month bills have never paid 2% in a month). */
const RF_MAX_DECIMAL = 0.05;

function rfLookup(rf: RiskFree): (m: Month) => number {
  const values = rf instanceof Map ? [...rf.values()] : Array.from(rf.values);
  for (const v of values) {
    if (Number.isFinite(v) && Math.abs(v) > RF_MAX_DECIMAL) {
      throw new Error(`commodities: a T-bill return of ${v} a month is not a decimal (French RF is in percent: divide by 100)`);
    }
  }
  if (rf instanceof Map) return (m) => rf.get(m) ?? NaN;
  return (m) => {
    const k = monthDiff(rf.start, m);
    return k >= 0 && k < rf.values.length ? rf.values[k] : NaN;
  };
}

/**
 * Simple return of an index over each month: exp(ln I(k) − ln I(k − 1)) − 1,
 * the same number as I(k) / I(k − 1) − 1. NaN for the first month and where
 * either level is missing or not positive.
 */
export function spotReturns(index: ArrayLike<number>): Float64Array {
  const out = new Float64Array(index.length).fill(NaN);
  for (let k = 1; k < index.length; k++) {
    const a = index[k - 1];
    const b = index[k];
    if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) out[k] = Math.expm1(Math.log(b) - Math.log(a));
  }
  return out;
}

/**
 * Panel P6 from parsed World Bank indices and a T-bill return. The calendar
 * runs from the first to the last month in which some member has an excess
 * return (a month without a T-bill rate, such as the latest Pink Sheet month
 * before French updates, has none). Pure.
 */
export function commodityPanelFrom(wb: Pick<WorldBankIndices, "months" | "index">, rf: RiskFree, sources: PanelSource[]): Panel {
  const rfAt = rfLookup(rf);
  const rfs = wb.months.map(rfAt);
  const excess = P6_MEMBERS.map(({ id }) => {
    const level = wb.index[id];
    if (!level || level.length !== wb.months.length) throw new Error(`commodities: index ${id} does not span the ${wb.months.length} months`);
    const r = spotReturns(level);
    return r.map((x, k) => x - rfs[k]);
  });
  const any = (k: number) => excess.some((e) => Number.isFinite(e[k]));
  let k0 = 0;
  while (k0 < wb.months.length && !any(k0)) k0++;
  let k1 = wb.months.length - 1;
  while (k1 >= k0 && !any(k1)) k1--;
  if (k0 > k1) throw new Error("commodities: no month has both an index return and a T-bill return");
  const members: Member[] = P6_MEMBERS.map(({ id, label }, j) => ({ id, label, excess: excess[j].slice(k0, k1 + 1), inputs: {} }));
  return { id: "P6", label: P6_LABEL, months: wb.months.slice(k0, k1 + 1), members, basis: P6_BASIS, sources, averaged: true };
}

/**
 * Panel P6 from the cached Pink Sheet workbook (fetch it with
 * scripts/v2/sources/worldbank.ts; the "Monthly Indices" sheet) and the given
 * T-bill return. The World Bank source line is the manifest key and the URL
 * the manifest recorded for the cached bytes.
 */
export function buildCommodityPanel(rf: RiskFree, opts: { rfSource?: PanelSource; cacheDir?: string; manifestFile?: string } = {}): Panel {
  const wb = loadWorldBankIndices({ cacheDir: opts.cacheDir, manifestFile: opts.manifestFile });
  if (!wb.url) throw new Error(`commodities: the cached ${WB_SOURCE}/${WB_MONTHLY_NAME} is not in the manifest; fetch it again`);
  const source: PanelSource = { name: `${WB_SOURCE}/${WB_MONTHLY_NAME}`, url: wb.url, licence: WB_LICENCE };
  return commodityPanelFrom(wb, rf, [source, opts.rfSource ?? FRENCH_RF_SOURCE]);
}

// ---------------------------------------------------------------------------
// P8: single commodities (research/v2/PROTOCOL.md amendment A17)
// ---------------------------------------------------------------------------
//
// One price series for each of the 40 commodities the World Bank weights in
// its commodity price indices (sheet "Index Weights"). The series is the World
// Bank's composite where the Monthly Prices sheet has one (crude oil average,
// natural gas index, tea average of 3 auctions); sugar is the world
// (free-market) price, not the EU or US administered import prices; otherwise
// the grade with the longest history, ties broken by sheet order. Returns,
// excess and the one-month gap (`averaged`, amendment A1) are as P6's.
// A member's series is read only from the month the workbook's Description
// sheet describes it as a market price (`from`; earlier levels are treated as
// missing, so its first return is the month after): iron ore from 2006-01
// (before: annual contract prices), chicken from 1980-01 (before: "World Bank
// estimates").

/**
 * P8's members: id (the commodity key), the Index Weights row that names the
 * commodity, the Monthly Prices series used (both normalised labels), and,
 * where the Description sheet says the series was not a market price before
 * some month, that month (`from`).
 */
export const P8_MEMBERS: readonly { id: string; weight: string; series: string; from?: Month }[] = [
  { id: "coal", weight: "coal", series: "coal, australian" },
  { id: "crude_oil", weight: "crude oil", series: "crude oil, average" },
  { id: "natural_gas", weight: "natural gas", series: "natural gas index" },
  { id: "rice", weight: "rice", series: "rice, thai 5%" },
  { id: "wheat", weight: "wheat", series: "wheat, us hrw" },
  { id: "maize", weight: "maize", series: "maize" },
  { id: "barley", weight: "barley", series: "barley" },
  { id: "soybeans", weight: "soybeans", series: "soybeans" },
  { id: "soybean_oil", weight: "soybean oil", series: "soybean oil" },
  { id: "soybean_meal", weight: "soybean meal", series: "soybean meal" },
  { id: "palm_oil", weight: "palm oil", series: "palm oil" },
  { id: "coconut_oil", weight: "coconut oil", series: "coconut oil" },
  { id: "groundnut_oil", weight: "groundnut oil", series: "groundnut oil" },
  { id: "sugar", weight: "sugar", series: "sugar, world" },
  { id: "bananas", weight: "bananas", series: "banana, us" },
  { id: "beef", weight: "meat, beef", series: "beef" },
  { id: "chicken", weight: "meat, chicken", series: "chicken", from: "1980-01" },
  { id: "oranges", weight: "oranges", series: "orange" },
  { id: "coffee", weight: "coffee", series: "coffee, arabica" },
  { id: "cocoa", weight: "cocoa", series: "cocoa" },
  { id: "tea", weight: "tea", series: "tea, avg 3 auctions" },
  { id: "logs", weight: "logs", series: "logs, malaysian" },
  { id: "sawnwood", weight: "sawnwood", series: "sawnwood, malaysian" },
  { id: "cotton", weight: "cotton", series: "cotton, a index" },
  { id: "rubber", weight: "natural rubber", series: "rubber, rss3" },
  { id: "tobacco", weight: "tobacco", series: "tobacco, us import u.v." },
  { id: "aluminum", weight: "aluminum", series: "aluminum" },
  { id: "copper", weight: "copper", series: "copper" },
  { id: "iron_ore", weight: "iron ore", series: "iron ore, cfr spot", from: "2006-01" },
  { id: "lead", weight: "lead", series: "lead" },
  { id: "nickel", weight: "nickel", series: "nickel" },
  { id: "tin", weight: "tin", series: "tin" },
  { id: "zinc", weight: "zinc", series: "zinc" },
  { id: "phosphate_rock", weight: "natural phosphate rock", series: "phosphate rock" },
  { id: "phosphate", weight: "phosphate", series: "tsp" },
  { id: "potassium", weight: "potassium", series: "potassium chloride" },
  { id: "urea", weight: "nitogenous", series: "urea" },
  { id: "gold", weight: "gold", series: "gold" },
  { id: "silver", weight: "silver", series: "silver" },
  { id: "platinum", weight: "platinum", series: "platinum" },
];

export const P8_LABEL = "Single commodities";

export const P8_BASIS =
  "World Bank Pink Sheet price of each commodity weighted in the World Bank's commodity price indices (nominal USD, monthly averages; the World Bank composite where it has one, the world price for sugar, else the longest-running grade; amendment A17): change from month t − 1 to t (log change converted to simple), less the month's US T-bill return (Ken French RF). Most members are averages of spot or nearby-futures quotes; some are import or contract prices (the natural gas index's European and Japanese components are import prices, tobacco is a US import unit value whose two latest months are estimates), as the workbook's Description sheet states. Iron ore is read from 2006-01 (annual contract prices before) and chicken from 1980-01 (World Bank estimates before). Spot returns without roll yield; some members are not investable; events and book returns start one month after formation (amendment A1).";

/**
 * Panel P8 from the parsed Monthly Prices and Index Weights sheets and a
 * T-bill return. Throws when a member's Index Weights name or price series is
 * missing (a layout change). Members enter when their price starts and leave
 * when it stops (A16: gaps stay gaps). Pure.
 */
export function singleCommodityPanelFrom(wb: Pick<WorldBankPrices, "months" | "prices"> & { weightNames: readonly string[] }, rf: RiskFree, sources: PanelSource[]): Panel {
  const rfAt = rfLookup(rf);
  const rfs = wb.months.map(rfAt);
  const ids = new Set<string>();
  const excess = P8_MEMBERS.map(({ id, weight, series, from }) => {
    if (ids.has(id)) throw new Error(`commodities: P8 member ${id} appears twice`);
    ids.add(id);
    if (!wb.weightNames.includes(weight)) throw new Error(`commodities: P8 member ${id}: "${weight}" is not a commodity in the Index Weights sheet`);
    const level = wb.prices.get(series);
    if (!level) throw new Error(`commodities: P8 member ${id}: no Monthly Prices series "${series}"`);
    if (level.length !== wb.months.length) throw new Error(`commodities: P8 series ${series} does not span the ${wb.months.length} months`);
    // Before `from` the series is not a market price: its levels are missing, so its first return is the month after.
    const read = from ? Float64Array.from(level, (v, k) => (wb.months[k] < from ? NaN : v)) : level;
    return spotReturns(read).map((x, k) => x - rfs[k]);
  });
  const any = (k: number) => excess.some((e) => Number.isFinite(e[k]));
  let k0 = 0;
  while (k0 < wb.months.length && !any(k0)) k0++;
  let k1 = wb.months.length - 1;
  while (k1 >= k0 && !any(k1)) k1--;
  if (k0 > k1) throw new Error("commodities: P8 has no month with both a price return and a T-bill return");
  const members: Member[] = P8_MEMBERS.map(({ id, series }, j) => ({ id, label: series, excess: excess[j].slice(k0, k1 + 1), inputs: {} }));
  return { id: "P8", label: P8_LABEL, months: wb.months.slice(k0, k1 + 1), members, basis: P8_BASIS, sources, averaged: true };
}

/** Panel P8 from the cached Pink Sheet workbook and the given T-bill return (as buildCommodityPanel). */
export function buildSingleCommodityPanel(rf: RiskFree, opts: { rfSource?: PanelSource; cacheDir?: string; manifestFile?: string } = {}): Panel {
  const wb = loadWorldBankPrices({ cacheDir: opts.cacheDir, manifestFile: opts.manifestFile });
  if (!wb.url) throw new Error(`commodities: the cached ${WB_SOURCE}/${WB_MONTHLY_NAME} is not in the manifest; fetch it again`);
  const source: PanelSource = { name: `${WB_SOURCE}/${WB_MONTHLY_NAME}`, url: wb.url, licence: WB_LICENCE };
  return singleCommodityPanelFrom(wb, rf, [source, opts.rfSource ?? FRENCH_RF_SOURCE]);
}
