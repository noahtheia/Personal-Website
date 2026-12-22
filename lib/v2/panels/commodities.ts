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
import { loadWorldBankIndices, WB_LICENCE, WB_MONTHLY_NAME, WB_SOURCE, type WbGroup, type WorldBankIndices } from "../../../scripts/v2/sources/worldbank.ts";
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
  const source: PanelSource = { name: `${WB_SOURCE}/${WB_MONTHLY_NAME}`, url: wb.url, licence: wb.licence || WB_LICENCE };
  return commodityPanelFrom(wb, rf, [source, opts.rfSource ?? FRENCH_RF_SOURCE]);
}
