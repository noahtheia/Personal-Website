// Server-side access to the committed gold miners research, prices and history.
import minersJson from "@/data/gold-miners.json";
import pricesJson from "@/data/gold-miner-prices.json";
import historyJson from "@/data/gold-miner-history.json";
import dailyJson from "@/data/gold-miner-daily.json";
import {
  canadaListing,
  compsRow,
  defaultInputs,
  inMarket,
  modelCompany,
  usListing,
  type CompanyResult,
  type CompsRow,
  type MinerCompany,
  type MinerPrices,
  type MinersFile,
  type Quote,
  type Tier,
} from "@/lib/gold-miners";
import {
  pooledRoic,
  pooledRoicMedian,
  recent,
  roicByYear,
  roicMedianByYear,
  trailingReturns,
  type CompanyHistory,
  type MinerHistory,
  type PeerMedian,
  type RoicYear,
} from "@/lib/gold-miner-history";
import {
  goldGrid,
  interpolate,
  marketCaps,
  shareScale,
  yieldHistory,
  type IndexCompany,
  type MinerDaily,
  type YieldHistory,
} from "@/lib/gold-miner-market";

const miners = minersJson as unknown as MinersFile;
const prices = pricesJson as unknown as MinerPrices;
const history = historyJson as unknown as MinerHistory;
const daily = dailyJson as unknown as MinerDaily;

export function minerPrices(): MinerPrices {
  return prices;
}

export function researchedAt(): string {
  return miners.researchedAt;
}

export function allMiners(): MinerCompany[] {
  return miners.companies;
}

export function getMiner(slug: string): MinerCompany | null {
  return miners.companies.find((c) => c.slug === slug) ?? null;
}

export function quoteFor(slug: string): Quote | null {
  return prices.quotes[slug] ?? null;
}

/** The company valued at today's gold price and the default assumptions. */
export function spotModel(company: MinerCompany): CompanyResult {
  return modelCompany(company, defaultInputs(prices.gold.price), quoteFor(company.slug));
}

// ---------------------------------------------------------------------------
// Track record
// ---------------------------------------------------------------------------

export function minerHistory(): MinerHistory {
  return history;
}

export function historyFor(slug: string): CompanyHistory | null {
  return history.companies[slug] ?? null;
}

/** Latest FX to US dollars for a reporting currency; null if the history file has none. */
export function fxToUsd(currency: string): number | null {
  return currency === "USD" ? 1 : (history.fxToUsd[currency] ?? null);
}

/** ROIC for the last four reported fiscal years (an earlier year, if present, supplies the opening balance). */
export function roicFor(slug: string): RoicYear[] {
  return recent(roicByYear(history.companies[slug]?.fundamentals?.years ?? []));
}

export type RoicPeers = { byYear: Record<number, PeerMedian>; average: PeerMedian };

let peerCache: Map<Tier, RoicPeers> | null = null;

/** Median ROIC of a tier, by fiscal year and over each company's four years pooled. */
export function roicPeers(tier: Tier): RoicPeers {
  if (!peerCache) {
    peerCache = new Map();
    const byTier = new Map<Tier, RoicYear[][]>();
    for (const c of miners.companies) byTier.set(c.tier, [...(byTier.get(c.tier) ?? []), roicFor(c.slug)]);
    for (const [t, group] of byTier) peerCache.set(t, { byYear: roicMedianByYear(group), average: pooledRoicMedian(group) });
  }
  return peerCache.get(tier) ?? { byYear: {}, average: { median: null, n: 0 } };
}

export function compsRows(): CompsRow[] {
  return miners.companies.map((c) => {
    const series = history.companies[c.slug]?.monthlyUsd ?? [];
    return {
      ...compsRow(c, spotModel(c), quoteFor(c.slug)),
      roic4y: pooledRoic(roicFor(c.slug)),
      tsr3y: series.length ? (trailingReturns(series)[3]?.annualized ?? null) : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Implied free cash flow yield over time
// ---------------------------------------------------------------------------

/** Groups the yield history is cut by: everything, each tier, and each listing. */
export const YIELD_GROUPS = ["All", "Senior", "Mid-tier", "Junior", "Developer", "Royalty", "US", "TSX", "TSXV"] as const;

export function minerDaily(): MinerDaily {
  return daily;
}

let yieldCache: YieldHistory | null = null;

/**
 * Median implied free cash flow yield per group and day. Each company's model
 * runs on a US$25 gold grid spanning the window, and each day reads its cash
 * flow off that grid, so 500 days cost about a hundred model runs a company.
 */
export function yieldHistoryData(): YieldHistory {
  if (yieldCache) return yieldCache;
  const todayGold = daily.gold[daily.gold.length - 1];
  const grid = goldGrid([...daily.gold, todayGold]);
  const firstYear = Number(daily.dates[0].slice(0, 4));
  const companies: IndexCompany[] = [];
  for (const c of miners.companies) {
    const d = daily.companies[c.slug];
    const shares = c.capital.sharesDilutedM ?? c.capital.sharesBasicM;
    if (!d || !shares) continue;
    const byYear = new Map<number, number[]>();
    for (const g of grid) {
      for (const y of modelCompany(c, defaultInputs(g), null).years) {
        if (y.year < firstYear || y.year > 2031) continue;
        byYear.set(y.year, [...(byYear.get(y.year) ?? []), y.freeCashFlow]);
      }
    }
    const listing = { usListing: usListing(c.listings), canadaListing: canadaListing(c.listings) };
    companies.push({
      slug: c.slug,
      groups: ["All", c.tier, ...(["US", "TSX", "TSXV"] as const).filter((m) => inMarket(listing, m))],
      marketCap: marketCaps(d.closeUsd, shareScale(daily.dates, d.shares), shares),
      fcf: (gold, year) => {
        const ys = byYear.get(year);
        return ys ? interpolate(grid, ys, gold) : null;
      },
    });
  }
  yieldCache = yieldHistory(daily.dates, daily.gold, todayGold, companies);
  return yieldCache;
}
