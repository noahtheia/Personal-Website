// Where markets and the macro data disagree. Each gap sets what market prices
// imply against what the data show: growth priced by stocks, credit and copper
// against the growth index; inflation priced by breakevens and commodities
// against the inflation index; and the policy path priced by the 2-year yield
// against a Taylor rule. Pure: no I/O.

import { buildCompositeIndex, INDEX_CLIP, type IndexComponentInput } from "./macro-index.ts";
import { monthlyOf, type Snapshots } from "./macro-pillars.ts";
import { policySeries } from "./macro-signals.ts";
import { addMonths, pctChange, percentileRank, ratio, spread, toMonthly, type Monthly } from "./macro-series.ts";

/** Trailing months each market reading is scored against, as for most indexes. */
export const GAP_WINDOW = 120;
/** Months over which market moves are measured. */
export const GAP_MOVE = 6;

export type GapComponentReading = {
  id: string;
  label: string;
  /** Robust z against the prior 10 years, signed and clipped as in the composite. */
  score: number;
  display: string;
  /** Where the latest reading sits among every earlier one, 0–100, and the month those start. */
  percentile: number | null;
  since: string;
};

export type Gap = {
  id: "growth" | "inflation" | "policy";
  label: string;
  /** What the market side is built from, in a few words. */
  marketLabel: string;
  /** Reads after "against the": lower case but for proper nouns. */
  macroLabel: string;
  unit: "σ" | "pp";
  market: Monthly;
  macro: Monthly;
  /** market − macro, on months both have. */
  gap: Monthly;
  latest: { date: string; market: number; macro: number; gap: number; percentile: number | null } | null;
  /** The market readings behind the latest month, for the σ gaps. */
  components: GapComponentReading[];
  reading: string;
};

const sub = (a: Monthly, b: Monthly): Monthly => {
  const out: Monthly = new Map();
  for (const [d, x] of a) {
    const y = b.get(d);
    if (y != null) out.set(d, x - y);
  }
  return out;
};

const assetLevel = (s: Snapshots, id: string): Monthly => {
  const series = s.assets?.series[id];
  return series ? toMonthly(series, "last") : new Map();
};

const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
const pp = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} pp`;

/** The market side of a σ gap: the mean of each component's robust z against its prior 10 years. */
export function marketComposite(components: IndexComponentInput[], start = "1990-01"): { series: Monthly; components: GapComponentReading[] } {
  const index = buildCompositeIndex(components, { start, window: GAP_WINDOW, clip: INDEX_CLIP });
  return {
    series: new Map(index.points.map((p) => [p.date, p.value])),
    components: index.components.map((c) => {
      const raw = components.find((x) => x.id === c.id)?.series ?? new Map<string, number>();
      const earlier = [...raw].filter(([d]) => d < c.date).sort((a, b) => a[0].localeCompare(b[0]));
      return {
        id: c.id,
        label: c.label,
        score: c.score,
        display: c.display,
        percentile: percentileRank(c.value, earlier.map(([, v]) => v)),
        since: earlier[0]?.[0] ?? c.date,
      };
    }),
  };
}

function lastOf(gap: Monthly): string | null {
  return [...gap.keys()].sort().pop() ?? null;
}

function finish(g: Omit<Gap, "latest" | "reading">, describe: (gap: number) => string): Gap {
  const date = lastOf(g.gap);
  if (!date) return { ...g, latest: null, reading: "Not enough data." };
  const value = g.gap.get(date)!;
  const history = [...g.gap].filter(([d]) => d < date).map(([, v]) => v);
  const latest = { date, market: g.market.get(date)!, macro: g.macro.get(date)!, gap: value, percentile: percentileRank(value, history) };
  return { ...g, latest, reading: describe(value) };
}

/**
 * The three gaps. `growth` and `inflation` are the pillar index histories the
 * market sides are set against (σ from each component's own trend).
 */
export function buildGaps(s: Snapshots, indexes: { growth: Monthly; inflation: Monthly }): Gap[] {
  const move = (m: Monthly) => pctChange(m, GAP_MOVE);
  const stocks = assetLevel(s, "us_stocks");
  const growthParts: IndexComponentInput[] = [
    { id: "stocks", label: "US stocks, 6-month return", series: move(stocks), sign: 1, format: pct },
    { id: "credit", label: "High yield less Treasuries, 6-month return", series: sub(move(assetLevel(s, "hy_credit")), move(assetLevel(s, "treasuries_mid"))), sign: 1, format: pct },
    { id: "small", label: "Small caps less S&P 500, 6-month return", series: sub(move(assetLevel(s, "us_small")), move(stocks)), sign: 1, format: pct },
    { id: "copper_gold", label: "Copper/gold ratio, 6-month change", series: move(ratio(monthlyOf(s, "copper"), monthlyOf(s, "gold"))), sign: 1, format: pct },
  ];
  const breakeven = spread(monthlyOf(s, "t10y"), monthlyOf(s, "tips10y"));
  const inflationParts: IndexComponentInput[] = [
    { id: "breakeven", label: "10-year breakeven inflation", series: breakeven, sign: 1, format: (v) => `${v.toFixed(2)}%` },
    { id: "breakeven_move", label: "10-year breakeven, 6-month change", series: new Map([...breakeven].flatMap(([d, v]) => {
      const before = breakeven.get(addMonths(d, -GAP_MOVE));
      return before == null ? [] : [[d, v - before]];
    })), sign: 1, format: pp },
    { id: "commodities", label: "Commodities, 6-month return", series: move(assetLevel(s, "commodities")), sign: 1, format: pct },
  ];
  const growthMarket = marketComposite(growthParts);
  const inflationMarket = marketComposite(inflationParts);
  const policy = policySeries(s);
  const t2y = monthlyOf(s, "t2y");
  const pricedPath = sub(t2y, policy.fedFunds);
  const rulePath = sub(policy.taylor, policy.fedFunds);

  const sigma = (word: string, more: string, less: string) => (gap: number) =>
    Math.abs(gap) < 0.5 ? `Markets and the data roughly agree on ${word}.` : gap > 0 ? `Markets price ${more} than the data show.` : `Markets price ${less} than the data show.`;

  return [
    finish(
      {
        id: "growth",
        label: "Growth",
        marketLabel: "Stocks, credit, small caps and copper",
        macroLabel: "growth index",
        unit: "σ",
        market: growthMarket.series,
        macro: indexes.growth,
        gap: sub(growthMarket.series, indexes.growth),
        components: growthMarket.components,
      },
      sigma("growth", "stronger growth", "weaker growth"),
    ),
    finish(
      {
        id: "inflation",
        label: "Inflation",
        marketLabel: "Breakevens and commodities",
        macroLabel: "inflation index",
        unit: "σ",
        market: inflationMarket.series,
        macro: indexes.inflation,
        gap: sub(inflationMarket.series, indexes.inflation),
        components: inflationMarket.components,
      },
      sigma("inflation", "more inflation", "less inflation"),
    ),
    finish(
      {
        id: "policy",
        label: "Policy path",
        marketLabel: "2-year yield less fed funds",
        macroLabel: "Taylor rule less fed funds",
        unit: "pp",
        market: pricedPath,
        macro: rulePath,
        gap: sub(pricedPath, rulePath),
        components: [],
      },
      (gap) =>
        Math.abs(gap) < 0.5
          ? "The 2-year yield sits close to where the rule puts policy."
          : gap > 0
            ? "Markets price a higher path for rates than the rule calls for."
            : "Markets price a lower path for rates than the rule calls for.",
    ),
  ];
}
