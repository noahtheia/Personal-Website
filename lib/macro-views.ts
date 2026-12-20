// Chart and heatmap view models for the macro pillar pages, built from the
// committed snapshots. Pure: no I/O.

import { quarterlyYoy, buildQuarterlyHeatmap, type QuarterlyMarket } from "./quarterly-heatmap.ts";
import { bridgeGaps, diff, median, monthsBetween, pctChange, quarterlyFor, ratio, rollingMean, toMonthly, type Monthly } from "./macro-series.ts";
import { buildCentralBankView, buildMoneyView, buildNetLiquidity } from "./liquidity.ts";
import { PILLARS, SERIES_SLOTS, sahm, type PillarKey, type PillarView, type Snapshots } from "./macro-pillars.ts";
import type { AnalyticsView } from "./inflation-stats.ts";
import type { RegimePoint } from "./macro-regime.ts";
import { COINCIDENT, LENS_COLOR, fallingCount, policySeries, recessionBands, valuationSeries } from "./macro-signals.ts";
import type { AnalogsView } from "./macro-analogs.ts";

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
  /** Holds quarterly series: points three months apart are joined. */
  quarterly?: boolean;
  /** Every point is a quarter, dated by its last month: read and tabulate it as the quarter. */
  byQuarter?: boolean;
  /** Days a reading stands until the next: lines join across shorter gaps and the crosshair reads it that long. */
  holdDays?: number;
  /** Values the y-axis must cover, so small multiples share one scale. */
  domain?: [number, number];
  /** Shaded spans of months (inclusive), e.g. recessions, named once in the legend. */
  bands?: { from: string; to: string }[];
  bandLabel?: string;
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

function act(s: Snapshots, id: string): Monthly {
  const series = s.activity.series[id];
  return series ? toMonthly(series) : new Map();
}

function mk(s: Snapshots, id: string): Monthly {
  const series = s.markets.series[id];
  return series ? toMonthly(series) : new Map();
}

// --- overview ------------------------------------------------------------------

/**
 * One single-line model per pillar on a shared y-range, for small multiples:
 * eight hues cannot share one chart and stay apart, and a common scale keeps
 * the panels comparable.
 */
export function indexPanels(pillars: PillarView[]): { pillar: PillarView; model: LineChartModel }[] {
  const values = pillars.flatMap((p) => p.index.points.map((x) => x.value));
  const lo = Math.min(-1, ...values);
  const hi = Math.max(1, ...values);
  return pillars.map((p) => ({
    pillar: p,
    model: {
      id: `panel-${p.key}`,
      label: `${p.title} index since 2010, in standard deviations from trend`,
      unit: "σ",
      digits: 2,
      refs: [{ value: 0, label: "" }],
      domain: [lo, hi],
      series: [{ key: p.key, label: p.title, color: p.color, points: p.index.points.map((x) => [x.date, x.value]) }],
    },
  }));
}

/** Every index by month, newest first, for the overview's data table. */
export function indexTable(pillars: PillarView[], months = 24): { date: string; values: (number | null)[] }[] {
  const maps = pillars.map((p) => new Map(p.index.points.map((x) => [x.date, x.value])));
  const dates = [...new Set(pillars.flatMap((p) => p.index.points.map((x) => x.date)))].sort().reverse().slice(0, months);
  return dates.map((date) => ({ date, values: maps.map((m) => m.get(date) ?? null) }));
}

/** The growth and inflation indexes month by month where both exist, the last `months` of them. */
export function regimeTrail(pillars: PillarView[], months = 24): RegimePoint[] {
  const growth = pillars.find((p) => p.key === "growth")?.index.points ?? [];
  const inflation = new Map((pillars.find((p) => p.key === "inflation")?.index.points ?? []).map((x) => [x.date, x.value]));
  return growth
    .filter((g) => inflation.has(g.date))
    .map((g) => ({ date: g.date, growth: g.value, inflation: inflation.get(g.date)! }))
    .slice(-months);
}

export function pillarColor(key: PillarKey): string {
  return PILLARS.find((p) => p.key === key)!.color;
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

// --- growth ------------------------------------------------------------------------

export function outputGrowth(s: Snapshots, from = "2015-01"): LineChartModel {
  return {
    id: "us-output-growth",
    label: "US industrial production, real GDP and real income excluding transfers, year over year",
    unit: "%",
    digits: 1,
    quarterly: true,
    refs: [{ value: 0, label: "" }],
    series: [
      { key: "ip", label: "Industrial production", color: SERIES_SLOTS[0], points: since(pctChange(act(s, "ip_total")), from, 2) },
      { key: "gdp", label: "Real GDP", color: SERIES_SLOTS[1], points: since(pctChange(act(s, "gdp_real")), from, 2) },
      { key: "income", label: "Real income ex transfers", color: SERIES_SLOTS[2], points: since(pctChange(act(s, "income_ex_transfers_real")), from, 2) },
    ],
  };
}

export function regionalSurveys(s: Snapshots, from = "2015-01"): LineChartModel {
  return {
    id: "regional-surveys",
    label: "Empire State and Philadelphia Fed manufacturing surveys, general conditions, three-month average",
    unit: "",
    digits: 1,
    refs: [{ value: 0, label: "" }],
    series: [
      { key: "empire", label: "Empire State", color: SERIES_SLOTS[0], points: since(rollingMean(act(s, "empire"), 3), from, 2) },
      { key: "philly", label: "Philadelphia", color: SERIES_SLOTS[1], points: since(rollingMean(act(s, "philly"), 3), from, 2) },
    ],
  };
}

export function leadingIndicators(s: Snapshots, from = "2015-01"): LineChartModel {
  const area = (code: string) => since(act(s, `cli.${code}`), from, 2);
  return {
    id: "oecd-cli",
    label: "OECD composite leading indicators for the US, euro area, China and Japan, amplitude adjusted, 100 is trend",
    unit: "",
    digits: 1,
    refs: [{ value: 100, label: "" }],
    series: [
      { key: "us", label: "United States", color: SERIES_SLOTS[0], points: area("US") },
      { key: "xm", label: "Euro area (big four)", color: SERIES_SLOTS[1], points: area("XM") },
      { key: "cn", label: "China", color: SERIES_SLOTS[2], points: area("CN") },
      { key: "jp", label: "Japan", color: SERIES_SLOTS[3], points: area("JP") },
    ],
  };
}

// --- consumer ------------------------------------------------------------------------

export function realSpending(s: Snapshots, from = "2023-01"): LineChartModel {
  return {
    id: "us-real-spending",
    label: "US real consumer spending, real disposable income and real retail sales, year over year",
    unit: "%",
    digits: 1,
    refs: [{ value: 0, label: "" }],
    series: [
      { key: "pce", label: "Real spending", color: SERIES_SLOTS[0], points: since(pctChange(act(s, "pce_real")), from, 2) },
      { key: "dpi", label: "Real disposable income", color: SERIES_SLOTS[1], points: since(pctChange(act(s, "dpi_real")), from, 2) },
      { key: "retail", label: "Real retail sales", color: SERIES_SLOTS[2], points: since(pctChange(ratio(act(s, "retail_sales"), bridgeGaps(us(s, "cpi")), 100)), from, 2) },
    ],
  };
}

export function sentiment(s: Snapshots, from = "2010-01"): LineChartModel {
  return {
    id: "umich-sentiment",
    label: "University of Michigan consumer sentiment, current conditions and expectations",
    unit: "",
    digits: 1,
    series: [
      { key: "ics", label: "Sentiment", color: SERIES_SLOTS[0], points: since(act(s, "umich_sentiment"), from, 1) },
      { key: "icc", label: "Current conditions", color: SERIES_SLOTS[1], points: since(act(s, "umich_current"), from, 1) },
      { key: "ice", label: "Expectations", color: SERIES_SLOTS[2], points: since(act(s, "umich_expectations"), from, 1) },
    ],
  };
}

export function delinquencies(s: Snapshots, from = "2005-01"): LineChartModel {
  return {
    id: "us-delinquencies",
    label: "Delinquency rates on credit card and all consumer loans at US commercial banks, quarterly",
    unit: "%",
    digits: 2,
    quarterly: true,
    series: [
      { key: "cards", label: "Credit cards", color: SERIES_SLOTS[0], points: since(act(s, "delinq_cards"), from, 2) },
      { key: "consumer", label: "All consumer loans", color: SERIES_SLOTS[1], points: since(act(s, "delinq_consumer"), from, 2) },
    ],
  };
}

// --- financial conditions ------------------------------------------------------------

export function nfciFamily(s: Snapshots, from = "2007-01"): LineChartModel {
  return {
    id: "nfci",
    label: "Chicago Fed National Financial Conditions Index and its risk, credit and leverage subindexes, monthly average; positive is tighter than average",
    unit: "",
    digits: 2,
    refs: [{ value: 0, label: "" }],
    series: [
      { key: "nfci", label: "NFCI", color: SERIES_SLOTS[0], points: since(mk(s, "nfci"), from) },
      { key: "risk", label: "Risk", color: SERIES_SLOTS[1], points: since(mk(s, "nfci_risk"), from) },
      { key: "credit", label: "Credit", color: SERIES_SLOTS[2], points: since(mk(s, "nfci_credit"), from) },
      { key: "leverage", label: "Leverage", color: SERIES_SLOTS[3], points: since(mk(s, "nfci_leverage"), from) },
    ],
  };
}

export function treasuryYields(s: Snapshots, from = "2015-01"): LineChartModel {
  return {
    id: "us-yields",
    label: "Effective fed funds rate, 2-year and 10-year Treasury yields and the 10-year real yield, monthly average",
    unit: "%",
    digits: 2,
    series: [
      { key: "ff", label: "Fed funds", color: SERIES_SLOTS[0], points: since(mk(s, "fed_funds"), from, 2) },
      { key: "t2", label: "2-year", color: SERIES_SLOTS[1], points: since(mk(s, "t2y"), from, 2) },
      { key: "t10", label: "10-year", color: SERIES_SLOTS[2], points: since(mk(s, "t10y"), from, 2) },
      { key: "real", label: "10-year real", color: SERIES_SLOTS[3], points: since(mk(s, "tips10y"), from, 2) },
    ],
  };
}

export function vixHistory(s: Snapshots, from = "2007-01"): LineChartModel {
  return {
    id: "vix",
    label: "Cboe VIX, monthly average of daily closes",
    unit: "",
    digits: 1,
    series: [{ key: "vix", label: "VIX", color: pillarColor("financial"), points: since(mk(s, "vix"), from, 2) }],
  };
}

// --- fiscal ------------------------------------------------------------------------------

export function deficitHistory(s: Snapshots, from = "2000-01"): LineChartModel {
  const gdp = act(s, "gdp_nominal");
  const nipa = ratio(new Map([...act(s, "fed_net_saving")].map(([d, v]) => [d, -v])), gdp, 100);
  // Treasury's 12-month cash deficit over the GDP of the same quarter (or the latest published).
  const mts = new Map([...rollingMean(act(s, "mts_deficit"), 12)].map(([d, v]) => [d, v * 12]));
  const mtsGdp = ratio(mts, quarterlyFor(gdp, mts.keys(), 6), 100);
  return {
    id: "us-deficit",
    label: "US federal deficit as a percent of GDP: national accounts, quarterly, and the Treasury's 12-month cash deficit, monthly",
    unit: "%",
    digits: 1,
    quarterly: true,
    series: [
      { key: "nipa", label: "National accounts", color: SERIES_SLOTS[0], points: since(nipa, from, 2) },
      { key: "mts", label: "Treasury, last 12 months", color: SERIES_SLOTS[1], points: since(mtsGdp, from, 2) },
    ],
  };
}

export function receiptsAndSpending(s: Snapshots, from = "2000-01"): LineChartModel {
  const gdp = act(s, "gdp_nominal");
  return {
    id: "us-receipts-spending",
    label: "US federal current receipts, current expenditures and interest payments as a percent of GDP, national accounts, quarterly",
    unit: "%",
    digits: 1,
    quarterly: true,
    series: [
      { key: "spending", label: "Expenditures", color: SERIES_SLOTS[0], points: since(ratio(act(s, "fed_expenditures"), gdp, 100), from, 2) },
      { key: "receipts", label: "Receipts", color: SERIES_SLOTS[1], points: since(ratio(act(s, "fed_receipts"), gdp, 100), from, 2) },
      { key: "interest", label: "Interest payments", color: SERIES_SLOTS[2], points: since(ratio(act(s, "fed_interest"), gdp, 100), from, 2) },
    ],
  };
}

export function fiscalImpulse(s: Snapshots, from = "2000-01"): LineChartModel {
  const gdp = act(s, "gdp_nominal");
  const deficit = ratio(new Map([...act(s, "fed_net_saving")].map(([d, v]) => [d, -v])), gdp, 100);
  return {
    id: "us-fiscal-impulse",
    label: "US fiscal impulse: change in the federal deficit over four quarters, percentage points of GDP",
    unit: " pp",
    digits: 1,
    quarterly: true,
    refs: [{ value: 0, label: "" }],
    series: [{ key: "impulse", label: "Fiscal impulse", color: pillarColor("fiscal"), points: since(diff(deficit, 12), from, 2) }],
  };
}

// --- recession risk ------------------------------------------------------------------------

const RECESSIONS = "NBER recessions";

function sig(s: Snapshots, id: string): Monthly {
  const series = s.signals.series[id];
  return series ? toMonthly(series) : new Map();
}

export function recessionProbability(s: Snapshots, from = "1960-01"): LineChartModel {
  return {
    id: "recession-probability",
    label: "Probability of a US recession implied by the yield curve 12 months earlier, New York Fed model, with NBER recessions shaded",
    unit: "%",
    digits: 0,
    refs: [{ value: 25, label: "" }],
    bands: recessionBands(s, from),
    bandLabel: RECESSIONS,
    series: [{ key: "prob", label: "Recession probability", color: LENS_COLOR, points: since(sig(s, "rec_prob"), from, 1) }],
  };
}

export function sahmHistory(s: Snapshots, from = "2001-01"): LineChartModel {
  return {
    id: "sahm-rule",
    label: "Sahm rule indicator: 3-month average unemployment rate less its low of the prior 12 months, percentage points, with NBER recessions shaded",
    unit: " pp",
    digits: 2,
    refs: [{ value: 0.5, label: "" }],
    bands: recessionBands(s, from),
    bandLabel: RECESSIONS,
    series: [{ key: "sahm", label: "Sahm rule", color: LENS_COLOR, points: since(sahm(us(s, "unrate")), from, 2) }],
  };
}

export function lendingStandards(s: Snapshots, from = "1990-01"): LineChartModel {
  return {
    id: "lending-standards",
    label: "Net percentage of US banks tightening lending standards, Senior Loan Officer Opinion Survey, with NBER recessions shaded",
    unit: "%",
    digits: 0,
    quarterly: true,
    refs: [{ value: 0, label: "" }],
    bands: recessionBands(s, from),
    bandLabel: RECESSIONS,
    series: [
      { key: "large", label: "Business loans, large firms", color: SERIES_SLOTS[0], points: since(sig(s, "sloos_ci_large"), from, 1) },
      { key: "small", label: "Business loans, small firms", color: SERIES_SLOTS[1], points: since(sig(s, "sloos_ci_small"), from, 1) },
      { key: "cards", label: "Credit cards", color: SERIES_SLOTS[2], points: since(sig(s, "sloos_cards"), from, 1) },
    ],
  };
}

export function coincidentBreadth(s: Snapshots, from = "2000-07"): LineChartModel {
  const series = COINCIDENT.map((c) => (s.us.series[c.id] ? us(s, c.id) : act(s, c.id)));
  return {
    id: "coincident-breadth",
    label: "How many of four coincident indicators (payrolls, real income less transfers, real consumer spending, industrial production) are lower than six months earlier, with NBER recessions shaded",
    unit: "",
    digits: 0,
    bands: recessionBands(s, from),
    bandLabel: RECESSIONS,
    series: [{ key: "falling", label: "Falling", color: LENS_COLOR, points: since(fallingCount(series), from, 0) }],
  };
}

// --- policy stance --------------------------------------------------------------------------

export function policyVsRule(s: Snapshots, from = "2000-01"): LineChartModel {
  const p = policySeries(s);
  return {
    id: "policy-vs-rule",
    label: "Effective fed funds rate and a Taylor rule with a moving neutral rate, percent, with NBER recessions shaded",
    unit: "%",
    digits: 2,
    bands: recessionBands(s, from),
    bandLabel: RECESSIONS,
    series: [
      { key: "ff", label: "Fed funds", color: SERIES_SLOTS[0], points: since(p.fedFunds, from, 2) },
      { key: "taylor", label: "Taylor rule", color: SERIES_SLOTS[1], points: since(p.taylor, from, 2) },
    ],
  };
}

export function realVsNeutral(s: Snapshots, from = "2000-01"): LineChartModel {
  const p = policySeries(s);
  return {
    id: "real-vs-neutral",
    label: "Real fed funds rate (less core PCE inflation) and two New York Fed estimates of the neutral real rate, percent, with NBER recessions shaded",
    unit: "%",
    digits: 2,
    refs: [{ value: 0, label: "" }],
    bands: recessionBands(s, from),
    bandLabel: RECESSIONS,
    series: [
      { key: "real", label: "Real fed funds", color: SERIES_SLOTS[0], points: since(p.realRate, from, 2) },
      { key: "lw", label: "Neutral, LW", color: SERIES_SLOTS[1], points: since(p.rstarLw, from, 2) },
      { key: "hlw", label: "Neutral, HLW", color: SERIES_SLOTS[2], points: since(p.rstarHlw, from, 2) },
    ],
  };
}

export function marketPath(s: Snapshots, from = "2000-01"): LineChartModel {
  return {
    id: "market-path",
    label: "2-year Treasury yield less the effective fed funds rate, percentage points, with NBER recessions shaded",
    unit: " pp",
    digits: 2,
    refs: [{ value: 0, label: "" }],
    bands: recessionBands(s, from),
    bandLabel: RECESSIONS,
    series: [{ key: "path", label: "2-year less fed funds", color: LENS_COLOR, points: since(policySeries(s).marketPath, from, 2) }],
  };
}

// --- commodities ------------------------------------------------------------------------------

export function commodityIndexes(s: Snapshots, from = "2015-01"): LineChartModel {
  return {
    id: "commodity-indexes",
    label: "World Bank commodity price indexes for energy, food, metals and minerals, and fertilizers, nominal US dollars, 2010 = 100",
    unit: "",
    digits: 0,
    series: [
      { key: "energy", label: "Energy", color: SERIES_SLOTS[0], points: since(sig(s, "wb_energy"), from, 1) },
      { key: "food", label: "Food", color: SERIES_SLOTS[1], points: since(sig(s, "wb_food"), from, 1) },
      { key: "metals", label: "Metals and minerals", color: SERIES_SLOTS[2], points: since(sig(s, "wb_metals"), from, 1) },
      { key: "fertilizers", label: "Fertilizers", color: SERIES_SLOTS[3], points: since(sig(s, "wb_fertilizers"), from, 1) },
    ],
  };
}

export function oilPrices(s: Snapshots, from = "2015-01"): LineChartModel {
  return {
    id: "oil-prices",
    label: "Brent and WTI crude oil, dollars per barrel, monthly average",
    unit: "",
    prefix: "$",
    digits: 0,
    series: [
      { key: "brent", label: "Brent", color: SERIES_SLOTS[0], points: since(sig(s, "brent"), from, 2) },
      { key: "wti", label: "WTI", color: SERIES_SLOTS[1], points: since(sig(s, "wti"), from, 2) },
    ],
  };
}

export function gasPrices(s: Snapshots, from = "2015-01"): LineChartModel {
  return {
    id: "gas-prices",
    label: "Natural gas in the US (Henry Hub) and Europe (TTF), dollars per million British thermal units, monthly average",
    unit: "",
    prefix: "$",
    digits: 1,
    series: [
      { key: "eu", label: "Europe", color: SERIES_SLOTS[0], points: since(sig(s, "natgas_eu"), from, 2) },
      { key: "us", label: "United States", color: SERIES_SLOTS[1], points: since(sig(s, "natgas_us"), from, 2) },
    ],
  };
}

export function supplyChainPressure(s: Snapshots, from = "1998-01"): LineChartModel {
  return {
    id: "gscpi",
    label: "New York Fed Global Supply Chain Pressure Index, standard deviations from the average, with NBER recessions shaded",
    unit: "σ",
    digits: 1,
    refs: [{ value: 0, label: "" }],
    bands: recessionBands(s, from),
    bandLabel: RECESSIONS,
    series: [{ key: "gscpi", label: "Supply chain pressure", color: LENS_COLOR, points: since(sig(s, "gscpi"), from, 2) }],
  };
}

// --- valuation -------------------------------------------------------------------------------

export function equityToGdp(s: Snapshots, from = "1960-01"): LineChartModel {
  const v = valuationSeries(s);
  const values = [...v.eqGdp].filter(([d]) => d >= from).map(([, x]) => x);
  return {
    id: "equity-gdp",
    label: "Market value of US nonfinancial corporate equity as a percent of GDP, quarterly, with its median since 1960 dashed and NBER recessions shaded",
    unit: "%",
    digits: 0,
    quarterly: true,
    refs: values.length ? [{ value: Number(median(values).toFixed(1)), label: "" }] : [],
    bands: recessionBands(s, from),
    bandLabel: RECESSIONS,
    series: [{ key: "eq_gdp", label: "Equity value to GDP", color: LENS_COLOR, points: since(v.eqGdp, from, 1) }],
  };
}

export function equityYieldGap(s: Snapshots, from = "2003-01"): LineChartModel {
  const v = valuationSeries(s);
  return {
    id: "equity-yield-gap",
    label: "After-tax nonfinancial corporate profits as a percent of equity market value (quarterly) and the 10-year real Treasury yield (monthly), percent",
    unit: "%",
    digits: 1,
    quarterly: true,
    series: [
      { key: "profit_yield", label: "Profit yield on stocks", color: SERIES_SLOTS[0], points: since(v.profitYield, from, 2) },
      { key: "real", label: "10-year real yield", color: SERIES_SLOTS[1], points: since(v.realYield, from, 2) },
    ],
  };
}

export function termPremiumHistory(s: Snapshots, from = "1961-06"): LineChartModel {
  return {
    id: "term-premium",
    label: "Adrian-Crump-Moench 10-year Treasury term premium, percent, month-end, with NBER recessions shaded",
    unit: "%",
    digits: 1,
    refs: [{ value: 0, label: "" }],
    bands: recessionBands(s, from),
    bandLabel: RECESSIONS,
    series: [{ key: "tp", label: "Term premium", color: LENS_COLOR, points: since(sig(s, "acm_tp10"), from, 2) }],
  };
}

export function housingValuation(s: Snapshots, from = "2000-01"): LineChartModel {
  const v = valuationSeries(s);
  return {
    id: "housing-valuation",
    label: "US house prices (FHFA) relative to consumer prices and to rents, January 2000 = 100",
    unit: "",
    digits: 0,
    refs: [{ value: 100, label: "" }],
    series: [
      { key: "real", label: "Real house prices", color: SERIES_SLOTS[0], points: since(v.realHouse, from, 1) },
      { key: "rent", label: "Prices to rents", color: SERIES_SLOTS[1], points: since(v.priceRent, from, 1) },
    ],
  };
}

// --- analogs ---------------------------------------------------------------------------------

export function analogDistance(s: Snapshots, view: AnalogsView): LineChartModel {
  const from = view.distance[0]?.[0] ?? "2006-01";
  return {
    id: "analog-distance",
    label: "How far each month's eight index readings sat from today's, root-mean-square distance in standard deviations; lower is more alike",
    unit: "σ",
    digits: 2,
    bands: recessionBands(s, from).filter((b) => monthsBetween(b.from, view.window.to) >= 0),
    bandLabel: RECESSIONS,
    series: [{ key: "distance", label: "Distance from today", color: LENS_COLOR, points: view.distance }],
  };
}
