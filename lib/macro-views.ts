// Chart and heatmap view models for the macro pillar pages, built from the
// committed snapshots. Pure: no I/O.

import { quarterlyYoy, buildQuarterlyHeatmap, type QuarterlyMarket } from "./quarterly-heatmap.ts";
import { pctChange, toMonthly, type Monthly } from "./macro-series.ts";
import { buildCentralBankView, buildMoneyView, buildNetLiquidity } from "./liquidity.ts";
import { SERIES_SLOTS, type PillarView, type Snapshots } from "./macro-pillars.ts";
import type { AnalyticsView } from "./inflation-stats.ts";

export type LineSeries = {
  key: string;
  label: string;
  color: string;
  /** [date, value]; dates are "YYYY-MM" or "YYYY-MM-DD". */
  points: [string, number][];
};

export type LineChartModel = {
  id: string;
  label: string;
  /** Appended to axis and tooltip values: "%", "σ", "m". */
  unit: string;
  digits: number;
  series: LineSeries[];
  /** Horizontal reference lines, e.g. the 2% inflation target. */
  refs?: { value: number; label: string }[];
  /** Weekly or daily dates (crosshair snaps to days) instead of months. */
  daily?: boolean;
  /** Prefix for values, e.g. "$". */
  prefix?: string;
};

export type StackModel = {
  id: string;
  label: string;
  unit: string;
  prefix: string;
  digits: number;
  layers: { key: string; label: string; color: string; points: [string, number][] }[];
  total: [string, number][];
};

/** Central bank stack colors, in stack order; checked for adjacent-pair separation. "Other" is gray context. */
export const CB_COLORS = ["#c2502a", "#2563b8", "#b88a12", "#c0507e", "#7048c8", "#1f8a70", "#a39e92"];

function since(map: Monthly, from: string, digits = 3): [string, number][] {
  return [...map.entries()]
    .filter(([d]) => d >= from)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([d, v]) => [d, Number(v.toFixed(digits))]);
}

function us(s: Snapshots, id: string): Monthly {
  const series = s.us.series[id];
  return series ? toMonthly(series) : new Map();
}

// --- overview ------------------------------------------------------------------

export function indexHistory(pillars: PillarView[]): LineChartModel {
  return {
    id: "macro-index-history",
    label: "Macro pillar indexes since 2010, in standard deviations from each component's 10-year trend",
    unit: "σ",
    digits: 2,
    refs: [{ value: 0, label: "" }],
    series: pillars.map((p) => ({ key: p.key, label: p.title, color: p.color, points: p.index.points.map((x) => [x.date, x.value]) })),
  };
}

// --- inflation -------------------------------------------------------------------

export function coreMeasures(s: Snapshots, from = "2015-01"): LineChartModel {
  const corePce: Monthly = new Map((s.inflation.cpiContributions?.indexes.corePce ?? []).map((p) => [p.date, p.value]));
  return {
    id: "us-core-measures",
    label: "US headline and core inflation measures, year over year",
    unit: "%",
    digits: 1,
    refs: [{ value: 2, label: "2% target" }],
    series: [
      { key: "cpi", label: "CPI", color: SERIES_SLOTS[0], points: since(pctChange(us(s, "cpi")), from, 2) },
      { key: "core", label: "Core CPI", color: SERIES_SLOTS[1], points: since(pctChange(us(s, "core_cpi")), from, 2) },
      { key: "core_pce", label: "Core PCE", color: SERIES_SLOTS[2], points: since(pctChange(corePce), from, 2) },
      { key: "supercore", label: "Services less shelter", color: SERIES_SLOTS[3], points: since(pctChange(us(s, "supercore")), from, 2) },
    ],
  };
}

// --- labor -------------------------------------------------------------------------

export function openingsVsUnemployed(s: Snapshots, from = "2010-01"): LineChartModel {
  const toMillions = (m: Monthly) => new Map([...m].map(([d, v]) => [d, v / 1000]));
  return {
    id: "us-openings-unemployed",
    label: "US job openings and unemployed people, millions",
    unit: "m",
    digits: 1,
    series: [
      { key: "openings", label: "Job openings", color: SERIES_SLOTS[0], points: since(toMillions(us(s, "jolts_openings")), from) },
      { key: "unemployed", label: "Unemployed", color: SERIES_SLOTS[1], points: since(toMillions(us(s, "unemployed")), from) },
    ],
  };
}

// --- housing -------------------------------------------------------------------------

export function housingActivity(s: Snapshots, from = "2010-01"): LineChartModel {
  return {
    id: "us-housing-activity",
    label: "US housing starts, permits and new home sales, thousands at a seasonally adjusted annual rate",
    unit: "k",
    digits: 0,
    series: [
      { key: "starts", label: "Starts", color: SERIES_SLOTS[0], points: since(us(s, "starts"), from, 0) },
      { key: "permits", label: "Permits", color: SERIES_SLOTS[1], points: since(us(s, "permits"), from, 0) },
      { key: "sales", label: "New home sales", color: SERIES_SLOTS[2], points: since(us(s, "new_home_sales"), from, 0) },
    ],
  };
}

export function mortgageRates(s: Snapshots, from = "2015-01-01"): LineChartModel {
  const weekly = (id: string): [string, number][] => (s.us.series[id]?.points ?? []).filter(([d]) => d >= from).map(([d, v]) => [d, v]);
  return {
    id: "us-mortgage-rates",
    label: "US 30-year and 15-year fixed mortgage rates, weekly",
    unit: "%",
    digits: 2,
    daily: true,
    series: [
      { key: "m30", label: "30-year fixed", color: SERIES_SLOTS[0], points: weekly("mortgage30") },
      { key: "m15", label: "15-year fixed", color: SERIES_SLOTS[1], points: weekly("mortgage15") },
    ],
  };
}

/** BIS market ids → the inflation snapshot's market ids, for names and groups. */
const BIS_TO_SITE: Record<string, string> = {
  US: "us", GB: "uk", XM: "ez", JP: "jp", AU: "au", CN: "cn", IN: "in", KR: "kr", TW: "tw",
  ID: "id", MY: "my", TH: "th", BR: "br", MX: "mx", TR: "tr", ZA: "za",
};

function bisMarkets(s: Snapshots, build: (area: string) => { points: [string, number][]; extra?: Record<string, string> } | null, sourceKey: string): QuarterlyMarket[] {
  const out: QuarterlyMarket[] = [];
  for (const [area, siteId] of Object.entries(BIS_TO_SITE)) {
    const market = s.inflation.markets.find((m) => m.id === siteId);
    const built = build(area);
    const stored = s.global.series[`${sourceKey}.${area}`];
    if (!market || !built || !built.points.length || !stored) continue;
    out.push({
      id: siteId,
      name: market.name,
      group: market.group,
      source: stored.source,
      sourceDetail: stored.detail,
      sourceUrl: stored.sourceUrl,
      points: built.points,
      extra: built.extra,
    });
  }
  return out;
}

export function housePriceHeatmap(s: Snapshots): AnalyticsView["heatmap"] {
  const markets = bisMarkets(
    s,
    (area) => {
      const nominal = s.global.series[`spp_n.${area}`];
      if (!nominal) return null;
      const real = new Map(s.global.series[`spp_r.${area}`]?.points ?? []);
      const extra: Record<string, string> = {};
      for (const [q] of nominal.points) {
        const r = real.get(q);
        if (r != null) extra[q] = `${r > 0 ? "+" : ""}${r.toFixed(1)}% after inflation`;
      }
      return { points: nominal.points.map(([q, v]) => [q, Number(v.toFixed(2))]), extra };
    },
    "spp_n",
  );
  return buildQuarterlyHeatmap(markets, {
    recent: 8,
    measure: "house prices",
    unitPhrase: "year over year",
    retrieved: s.global.generatedAt,
    method:
      "Each cell is residential property price growth, year over year, from the BIS selected series (nominal; the tooltip adds the inflation-adjusted rate). Color is the z-score of that reading against the market's own prior 40 quarters: green is slower than that market's trend, red is faster. A hatched cell is not yet published. Taiwan has no BIS series.",
  });
}

export function creditHeatmap(s: Snapshots): AnalyticsView["heatmap"] {
  const markets = bisMarkets(
    s,
    (area) => {
      const levels = s.global.series[`credit.${area}`];
      if (!levels) return null;
      const ratio = new Map(s.global.series[`credit_gdp.${area}`]?.points ?? []);
      const extra: Record<string, string> = {};
      for (const [q] of levels.points) {
        const r = ratio.get(q);
        if (r != null) extra[q] = `${r.toFixed(0)}% of GDP`;
      }
      return { points: quarterlyYoy(levels.points), extra };
    },
    "credit",
  );
  return buildQuarterlyHeatmap(markets, {
    recent: 8,
    measure: "private credit",
    unitPhrase: "year over year",
    retrieved: s.global.generatedAt,
    method:
      "Each cell is the growth of credit to households and non-financial companies from all lenders, year over year in local currency, from the BIS total credit statistics (the tooltip adds the stock as a share of GDP). Color is the z-score against the market's own prior 40 quarters: green is slower credit growth than that market's trend, red is faster. A hatched cell is not yet published. Taiwan has no BIS series.",
  });
}

// --- liquidity -------------------------------------------------------------------------

export function centralBankStack(s: Snapshots, from = "2007-01"): (StackModel & { end: string; yoy: [string, number][]; reporters: number; carried: string[] }) | null {
  const areas = Object.keys(s.global.series).filter((k) => k.startsWith("cb_usd.")).map((k) => k.slice(7));
  const view = buildCentralBankView(s.global, areas, from);
  if (!view) return null;
  return {
    id: "cb-assets",
    label: "Total assets of central banks in US dollar trillions",
    unit: "tn",
    prefix: "$",
    digits: 2,
    layers: view.groups.map((g, i) => ({ key: g.key, label: g.label, color: CB_COLORS[i] ?? CB_COLORS[CB_COLORS.length - 1], points: g.points })),
    total: view.total,
    end: view.end,
    yoy: view.yoy,
    reporters: view.reporters,
    carried: view.carried,
  };
}

export function moneyGrowth(s: Snapshots, from = "2008-01"): (LineChartModel & { latestUsd: number; end: string }) | null {
  const view = buildMoneyView(s.global, from);
  if (!view) return null;
  return {
    id: "g4-money",
    label: "G4 broad money growth, year over year: in US dollars and at constant exchange rates",
    unit: "%",
    digits: 1,
    refs: [{ value: 0, label: "" }],
    series: [
      { key: "usd", label: "In US dollars", color: SERIES_SLOTS[0], points: view.yoyUsd },
      { key: "const", label: "Constant exchange rates", color: SERIES_SLOTS[1], points: view.yoyConstant },
    ],
    latestUsd: view.latestUsd,
    end: view.end,
  };
}

export function g4Levels(s: Snapshots, from = "2008-01"): StackModel | null {
  const view = buildMoneyView(s.global, from);
  if (!view) return null;
  return {
    id: "g4-levels",
    label: "G4 broad money in US dollar trillions",
    unit: "tn",
    prefix: "$",
    digits: 1,
    layers: view.economies.map((e, i) => ({ key: e.key, label: e.label, color: CB_COLORS[i], points: e.points })),
    total: view.totalUsd,
  };
}

export function netLiquidity(s: Snapshots, from = "2019-01-01"): (LineChartModel & { latest: NonNullable<ReturnType<typeof buildNetLiquidity>>["latest"] }) | null {
  const view = buildNetLiquidity(s.global, from);
  if (!view) return null;
  return {
    id: "fed-net-liquidity",
    label: "Fed total assets, net liquidity, Treasury General Account and reverse repos, US dollar trillions, weekly",
    unit: "tn",
    prefix: "$",
    digits: 2,
    daily: true,
    series: [
      { key: "assets", label: "Fed total assets", color: SERIES_SLOTS[0], points: view.assets },
      { key: "net", label: "Net liquidity", color: SERIES_SLOTS[1], points: view.net },
      { key: "tga", label: "Treasury General Account", color: SERIES_SLOTS[2], points: view.tga },
      { key: "rrp", label: "Reverse repos", color: SERIES_SLOTS[3], points: view.rrp },
    ],
    latest: view.latest,
  };
}
