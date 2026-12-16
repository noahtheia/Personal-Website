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
  findCeo,
  pooledRoic,
  pooledRoicMedian,
  recent,
  roicByYear,
  roicMedianByYear,
  tenureRecord,
  tenureStart,
  trailingReturns,
  type CompanyHistory,
  type MinerHistory,
  type PeerMedian,
  type RoicYear,
} from "@/lib/gold-miner-history";
import {
  RESEARCHED,
  ranks,
  returnsPillar,
  teamScore,
  type PillarKey,
  type ResearchedPillar,
  type TeamScore,
} from "@/lib/management-score";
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
      mgmtScore: managementScore(c)?.score ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// Management score
// ---------------------------------------------------------------------------

export type ManagementScore = TeamScore & {
  slug: string;
  ceo: string | null;
  /** Month the returns record runs from, when there is one. */
  from: string | null;
  /** Return relative to GDX and ROIC gap inputs, as shown on the page. */
  tsr: { company: number; gdx: number; months: number } | null;
  roic: { company: number; peers: number; years: number } | null;
};

const scoreCache = new Map<string, ManagementScore | null>();

/**
 * Researched pillars from the company file plus the computed returns pillar:
 * total return against GDX since the chief executive started, and pooled ROIC
 * over the fiscal years in office against the tier median (not for
 * developers, whose returns on capital are not yet operating returns).
 */
export function managementScore(company: MinerCompany): ManagementScore | null {
  if (scoreCache.has(company.slug)) return scoreCache.get(company.slug)!;
  const a = company.management.assessment;
  let out: ManagementScore | null = null;
  if (a) {
    const ceo = findCeo(company.management.people);
    const start = tenureStart(ceo?.since);
    const h = history.companies[company.slug];
    const record = h && start ? tenureRecord(h, history.benchmarks, start, h.fundamentals ? (fxToUsd(h.fundamentals.currency) ?? 1) : 1) : null;
    const tsr =
      record?.company && record.gdx ? { company: record.company.cumulative, gdx: record.gdx.cumulative, months: record.company.months } : null;
    const peers = roicPeers(company.tier).average.median;
    const roic =
      company.tier !== "Developer" && record?.pooledRoic != null && peers != null
        ? { company: record.pooledRoic, peers, years: record.roic.length }
        : null;
    const researched = Object.fromEntries(RESEARCHED.map((k) => [k, a.pillars[k]?.score ?? NaN])) as Record<ResearchedPillar, number>;
    out = {
      ...teamScore(researched, returnsPillar(tsr, roic)),
      slug: company.slug,
      ceo: ceo?.name ?? null,
      from: tsr ? record!.from : null,
      tsr,
      roic,
    };
  }
  scoreCache.set(company.slug, out);
  return out;
}

export type ScoreRow = {
  slug: string;
  name: string;
  ticker: string;
  tier: Tier;
  ceo: string | null;
  score: number;
  rank: number;
  tierRank: number;
  tierCount: number;
  pillars: Partial<Record<PillarKey, number>>;
  capped: boolean;
  flags: { minor: number; moderate: number; severe: number };
};

let rowsCache: ScoreRow[] | null = null;

/** Every scored team with its rank overall and within its tier, best first. */
export function managementScores(): ScoreRow[] {
  if (rowsCache) return rowsCache;
  const scored = miners.companies.flatMap((c) => {
    const s = managementScore(c);
    return s ? [{ c, s }] : [];
  });
  const overall = ranks(scored.map(({ s }) => s.score));
  const rows = scored.map(({ c, s }, i) => {
    const tierScores = scored.filter((x) => x.c.tier === c.tier).map((x) => x.s.score);
    const flags = { minor: 0, moderate: 0, severe: 0 };
    for (const f of c.management.flags ?? []) flags[f.severity] += 1;
    return {
      slug: c.slug,
      name: c.name,
      ticker: c.ticker,
      tier: c.tier,
      ceo: s.ceo,
      score: s.score,
      rank: overall[i],
      tierRank: 1 + tierScores.filter((v) => v > s.score).length,
      tierCount: tierScores.length,
      pillars: Object.fromEntries(s.pillars.map((p) => [p.key, p.score])),
      capped: s.capped,
      flags,
    };
  });
  rowsCache = rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return rowsCache;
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
