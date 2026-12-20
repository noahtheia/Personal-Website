// The committed macro snapshots, loaded once per build and shared by the
// macro pages. Server-side only.

import activityJson from "@/data/macro-activity.json";
import assetsJson from "@/data/macro-assets.json";
import globalJson from "@/data/macro-global.json";
import marketsJson from "@/data/macro-markets.json";
import nowcastJson from "@/data/macro-nowcast.json";
import signalsJson from "@/data/macro-signals.json";
import usJson from "@/data/macro-us.json";
import inflationJson from "@/data/inflation.json";
import indexLogJson from "@/data/macro-index-log.json";
import type { InflationSnapshot } from "./inflation-stats";
import { buildPillar, PILLARS, type PillarKey, type PillarView, type Snapshots } from "./macro-pillars";
import type { SeriesSnapshot } from "./macro-series";
import { buildNowcastView, type NowcastSnapshot, type NowcastView } from "./nowcast";
import { buildCommodities, buildPolicy, buildRecession, buildValuation, type LensView, type PolicyView, type RecessionView, type ValuationView } from "./macro-signals";
import { buildAnalogs, type AnalogsView } from "./macro-analogs";
import { buildScorecard, type ScoreRow } from "./index-scorecard";
import { logStart, revisionStats, type IndexLog, type RevisionStats } from "./index-log";
import { buildMarketViews, type MarketViews } from "./market-views";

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
    assets: assetsJson as unknown as SeriesSnapshot,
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

let market: MarketViews | null = null;

/** The market-versus-macro gaps and the signal track record, built once per build. */
export function marketViews(): MarketViews {
  return (market ??= buildMarketViews(macroSnapshots()));
}

export type RevisionView = { start: string | null; rows: { key: PillarKey; title: string; stats: RevisionStats }[] };

/** How far each index's logged first readings have since moved; rows only for pillars with enough settled months. */
export function revisionView(): RevisionView {
  const log = indexLogJson as unknown as IndexLog;
  const rows = PILLARS.flatMap((p) => {
    const current = new Map(pillarView(p.key).index.points.map((x) => [x.date, x.value]));
    const stats = revisionStats(log.readings[p.key] ?? [], current);
    return stats ? [{ key: p.key, title: p.title, stats }] : [];
  });
  return { start: logStart(log), rows };
}

export function nowcastView(): NowcastView | null {
  if (nowcast === undefined) nowcast = buildNowcastView(macroSnapshots().nowcast);
  return nowcast;
}
