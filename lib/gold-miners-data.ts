// Server-side access to the committed gold miners research, prices and history.
import minersJson from "@/data/gold-miners.json";
import pricesJson from "@/data/gold-miner-prices.json";
import historyJson from "@/data/gold-miner-history.json";
import {
  compsRow,
  defaultInputs,
  modelCompany,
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

const miners = minersJson as unknown as MinersFile;
const prices = pricesJson as unknown as MinerPrices;
const history = historyJson as unknown as MinerHistory;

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
