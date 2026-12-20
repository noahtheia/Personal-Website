// The committed macro snapshots, loaded once per build and shared by the
// macro pages. Server-side only.

import activityJson from "@/data/macro-activity.json";
import globalJson from "@/data/macro-global.json";
import marketsJson from "@/data/macro-markets.json";
import nowcastJson from "@/data/macro-nowcast.json";
import signalsJson from "@/data/macro-signals.json";
import usJson from "@/data/macro-us.json";
import inflationJson from "@/data/inflation.json";
import type { InflationSnapshot } from "./inflation-stats";
import { buildPillar, PILLARS, type PillarKey, type PillarView, type Snapshots } from "./macro-pillars";
import type { SeriesSnapshot } from "./macro-series";
import { buildNowcastView, type NowcastSnapshot, type NowcastView } from "./nowcast";
import { buildCommodities, buildPolicy, buildRecession, buildValuation, type LensView, type PolicyView, type RecessionView, type ValuationView } from "./macro-signals";
import { buildAnalogs, type AnalogsView } from "./macro-analogs";
import { buildScorecard, type ScoreRow } from "./index-scorecard";

let snapshots: Snapshots | null = null;
const pillars = new Map<PillarKey, PillarView>();

export function macroSnapshots(): Snapshots {
  snapshots ??= {
    us: usJson as unknown as SeriesSnapshot,
    global: globalJson as unknown as SeriesSnapshot,
    inflation: inflationJson as unknown as InflationSnapshot,
    activity: activityJson as unknown as SeriesSnapshot,
    markets: marketsJson as unknown as SeriesSnapshot,
    signals: signalsJson as unknown as SeriesSnapshot,
    nowcast: nowcastJson as unknown as NowcastSnapshot,
  };
  return snapshots;
}

export function pillarView(key: PillarKey): PillarView {
  let view = pillars.get(key);
  if (!view) {
    view = buildPillar(key, macroSnapshots());
    pillars.set(key, view);
  }
  return view;
}

export function allPillarViews(): PillarView[] {
  return PILLARS.map((p) => pillarView(p.key));
}

/** Most recent retrieval across the macro snapshots, as "17 Dec 2026". */
export function macroRetrieved(): string {
  const s = macroSnapshots();
  const latest = [s.us.generatedAt, s.global.generatedAt, s.activity.generatedAt, s.markets.generatedAt, s.signals.generatedAt, s.nowcast.generatedAt].sort().pop() ?? "";
  const d = new Date(latest);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// The signal pages' views, built once per build.
let recession: RecessionView | null = null;
let policy: PolicyView | null = null;
let commodities: LensView | null = null;
let valuation: ValuationView | null = null;
let analogs: AnalogsView | null = null;
let nowcast: NowcastView | null | undefined;
let scorecard: ScoreRow[] | null = null;

export function recessionView(): RecessionView {
  return (recession ??= buildRecession(macroSnapshots()));
}

export function policyView(): PolicyView {
  return (policy ??= buildPolicy(macroSnapshots()));
}

export function commodityView(): LensView {
  return (commodities ??= buildCommodities(macroSnapshots()));
}

export function valuationView(): ValuationView {
  return (valuation ??= buildValuation(macroSnapshots()));
}

export function analogsView(): AnalogsView {
  return (analogs ??= buildAnalogs(macroSnapshots()));
}

/** How closely the growth, consumer and housing indexes track outcomes measured outside them. */
export function scorecardView(): ScoreRow[] {
  return (scorecard ??= buildScorecard(macroSnapshots()));
}

export function nowcastView(): NowcastView | null {
  if (nowcast === undefined) nowcast = buildNowcastView(macroSnapshots().nowcast);
  return nowcast;
}
