// The stores the live log's panels are built from (research/v2/PROTOCOL.md
// amendments A35 (a) to (c) and A41 (a) and (e)): the exploration calendar from
// the recorded bytes, then each later month from the first fetch that carries
// it. Pure; no I/O. Fetches are added in the order the log lists them, and a
// number once read is never replaced.

import { addMonths, monthDiff, monthRange } from "../../regime/months.ts";
import { fredSeriesRole, type FredCanonical } from "../../../scripts/v2/sources/fred.ts";
import type { WorldBankPrices } from "../../../scripts/v2/sources/worldbank.ts";
import { P8_MEMBERS, spotReturns, type RiskFree } from "../panels/commodities.ts";
import { EXPLORATION_FROM, explorePanel } from "../panels/index.ts";
import { buildOecdBondPanelFrom, P13_CALENDAR_FROM } from "../panels/oecdbonds.ts";
import { P13_MEMBERS } from "../panels/a24-members.ts";
import { isHeldOut } from "../quarantine.ts";
import type { Month, Panel } from "../types.ts";
import { LIVE_ENTRIES } from "./rules.ts";

type Prices = Pick<WorldBankPrices, "months" | "prices">;

const blankBefore = (v: Float64Array, k: number) => {
  const out = Float64Array.from(v);
  out.fill(NaN, 0, Math.max(0, k));
  return out;
};

// ---------------------------------------------------------------------------
// P8
// ---------------------------------------------------------------------------

export type P8Store = {
  /** Adds one attempt's workbook, then its T-bill file, if it has them. Returns the members whose series the workbook lacks. */
  add: (f: { prices?: Prices; rf?: RiskFree }) => string[];
  /** P8 with all its members, cut at t. */
  raw: (t: Month) => Panel;
};

const rfSeries = (rf: RiskFree): [Month, number][] => (rf instanceof Map ? [...rf] : Array.from(rf.values, (v, k): [Month, number] => [addMonths(rf.start, k), v]));

/** Members whose price for t a workbook does not have (A33 (i): they get no forecast for t). */
export function withoutPrice(prices: Prices, t: Month): Set<string> {
  const k = prices.months.indexOf(t);
  return new Set(P8_MEMBERS.filter(({ series }) => !(k >= 0 && Number.isFinite(prices.prices.get(series)?.[k]))).map((m) => m.id));
}

/** The store that starts from P8 as exploration built it, with the workbook and T-bill return it was built from (which may already carry later months). */
export function p8Store(recorded: Panel, first: { prices: Prices; rf: RiskFree }, exploredTo: Month = LIVE_ENTRIES[3].exploredTo): P8Store {
  const start = recorded.months[0];
  const T0 = recorded.months.length;
  if (recorded.months[T0 - 1] !== exploredTo) throw new Error(`live store: P8's exploration calendar ends in ${recorded.months[T0 - 1]}, not ${exploredTo}`);
  /** By member, then month: the price change P_s / P_(s−1) − 1 of each later month. */
  const change = P8_MEMBERS.map(() => new Map<Month, number>());
  const bill = new Map<Month, number>();
  const add: P8Store["add"] = ({ prices, rf }) => {
    const lacking: string[] = [];
    if (prices) {
      P8_MEMBERS.forEach(({ id, series }, i) => {
        const level = prices.prices.get(series);
        if (!level) {
          lacking.push(id);
          return;
        }
        spotReturns(level).forEach((r, k) => {
          const m = prices.months[k];
          if (m > exploredTo && Number.isFinite(r) && !change[i].has(m)) change[i].set(m, r);
        });
      });
    }
    if (rf) for (const [m, v] of rfSeries(rf)) if (m > exploredTo && Number.isFinite(v) && !bill.has(m)) bill.set(m, v);
    return lacking;
  };
  if (recorded.members.some((m, i) => m.id !== P8_MEMBERS[i].id)) throw new Error("live store: P8's members are not the declared ones");
  add(first);
  return {
    add,
    raw: (t) => {
      const months = monthRange(start, t);
      if (months.length < T0) throw new Error(`live store: ${t} is inside the exploration calendar`);
      const members = recorded.members.map((m, i) => {
        const excess = new Float64Array(months.length).fill(NaN);
        excess.set(m.excess);
        for (let k = T0; k < months.length; k++) excess[k] = (change[i].get(months[k]) ?? NaN) - (bill.get(months[k]) ?? NaN);
        return { ...m, excess };
      });
      return { ...recorded, months, members };
    },
  };
}

/** The panel of the full-panel log (A41 (e)): every member, blank before the exploration window. */
export function fullPanel(raw: Panel): Panel {
  const from = EXPLORATION_FROM[raw.id];
  if (typeof from !== "string") throw new Error(`live store: ${raw.id} has no fixed exploration window`);
  const cut = monthDiff(raw.months[0], from);
  return { ...raw, members: raw.members.map((m) => ({ ...m, excess: blankBefore(m.excess, cut), inputs: Object.fromEntries(Object.entries(m.inputs).map(([k, v]) => [k, blankBefore(v, cut)])) })) };
}

/** The panel of the main log: exploration's quarantine and window. */
export const mainPanel = (raw: Panel): Panel => explorePanel(raw);

// ---------------------------------------------------------------------------
// P13
// ---------------------------------------------------------------------------

/** The 40 series entry 2 reads (A35 (c)): both rates of each explored member, and no held-out one. */
export const P13_LIVE_SERIES: readonly string[] = P13_MEMBERS.filter((m) => !isHeldOut("P13", m.cc))
  .flatMap((m) => [m.y10, m.s3])
  .sort();

export type P13Store = {
  /** Adds one attempt's series. */
  add: (files: readonly Pick<FredCanonical, "id" | "obs">[]) => void;
  /** P13 cut at t; a held-out member is there, as the panel builder needs, with no observation. */
  raw: (t: Month) => Panel;
};

export function p13Store(recorded: readonly Pick<FredCanonical, "id" | "obs">[], exploredTo: Month = LIVE_ENTRIES[2].exploredTo): P13Store {
  const obs = new Map<string, Map<Month, number>>(P13_LIVE_SERIES.map((id) => [id, new Map()]));
  const read = (files: readonly Pick<FredCanonical, "id" | "obs">[], keep: (m: Month) => boolean) => {
    for (const f of files) {
      const have = obs.get(f.id);
      if (!have) throw new Error(`live store: ${fredSeriesRole(f.id).member.cc}'s ${f.id} is held out and is never read here`);
      for (const [m, v] of f.obs) if (v !== null && keep(m) && !have.has(m)) have.set(m, v);
    }
  };
  if (recorded.length !== P13_LIVE_SERIES.length) throw new Error(`live store: ${recorded.length} recorded P13 series, not ${P13_LIVE_SERIES.length}`);
  read(recorded, (m) => m <= exploredTo);
  return {
    add: (files) => read(files, (m) => m > exploredTo),
    raw: (t) => {
      const series = new Map<string, Pick<FredCanonical, "obs">>();
      for (const m of P13_MEMBERS) for (const id of [m.y10, m.s3]) series.set(id, { obs: [...(obs.get(id) ?? [])].filter(([k]) => k <= t).sort(([a], [b]) => (a < b ? -1 : 1)) });
      return buildOecdBondPanelFrom(series, [], [P13_CALENDAR_FROM, t]);
    },
  };
}
