// Refresh the prices behind each tracked fund's daily NAV estimate into
// data/nav-prices.json.
//
// - The fund's own share price, each listed holding's price, the 13-week
//   Treasury bill yield (^IRX, what the fund's cash earns) and the fund's proxy
//   index (what a holding drifts with between prints, e.g. ^NDX): Yahoo
//   Finance's chart endpoint, daily closes.
// - Secondary-market prices of the private holdings: the public company pages
//   of Forge (forgeglobal.com, "Forge Price") and Clarity (clarity.com, the
//   "Clarity Price"; Clarity was Hiive). Both pages carry the price's full
//   daily history and the company's priced funding rounds. Forge gives round
//   dates to the day; Clarity to the month, which is stored as the month's
//   last day.
//
// A source that fails keeps its previous series. The script fails, leaving
// the file alone, if the fund's own price fails or fewer than 60% of the
// secondary pages refresh. Run: `npm run nav:prices` (optionally a fund slug).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FundingRound, ListedQuote, NavFund, NavFundPrices, NavPricesFile, SecondarySource, Series, SourceKey } from "../lib/nav-tracker.ts";
import { BROWSER_UA, PRICES_PATH, ROOT, getText, isoDay, layoutJson, round, selectFunds, sleep } from "./nav-common.ts";

const CHART = "https://query1.finance.yahoo.com/v8/finance/chart/";
const BILLS = "^IRX";

// ---------------------------------------------------------------------------
// Yahoo Finance
// ---------------------------------------------------------------------------

async function yahooCloses(symbol: string, since: string): Promise<ListedQuote> {
  const p1 = Math.floor(Date.parse(`${since}T00:00:00Z`) / 1000);
  const p2 = Math.floor(Date.now() / 1000) + 86400;
  const body = await getText(`${CHART}${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=1d&events=split`, {
    "user-agent": BROWSER_UA,
    accept: "application/json",
  });
  const result = JSON.parse(body)?.chart?.result?.[0];
  const stamps: number[] = result?.timestamp ?? [];
  const closes: (number | null)[] = result?.indicators?.quote?.[0]?.close ?? [];
  const offset: number = result?.meta?.gmtoffset ?? 0;
  const series: Series = [];
  stamps.forEach((t, i) => {
    const c = closes[i];
    if (c == null || !Number.isFinite(c)) return;
    const day = isoDay((t + offset) * 1000);
    if (series.length && series[series.length - 1][0] === day) series[series.length - 1][1] = round(c);
    else series.push([day, round(c)]);
  });
  if (!series.length) throw new Error(`${symbol}: no closes`);
  return { symbol, currency: result?.meta?.currency ?? "USD", closes: series, retrievedAt: new Date().toISOString() };
}

// ---------------------------------------------------------------------------
// Forge
// ---------------------------------------------------------------------------

const money = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const v = Number(s.replace(/[^0-9.]/g, ""));
  return Number.isFinite(v) && v > 0 ? v : null;
};

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

/** The daily Forge Price history: the first (longest) series of the page's chart. */
export function forgeSeries(html: string, since: string): Series {
  const m = html.match(/var\s+chartData\s*=\s*\[\s*(\[\s*\[[\s\S]*?\]\s*\])/);
  if (!m) return [];
  const raw = JSON.parse(m[1]) as [number, number][];
  return raw.map(([t, v]) => [isoDay(t), v] as [string, number]).filter(([d, v]) => d >= since && Number.isFinite(v) && v > 0);
}

export function forgeRounds(html: string): FundingRound[] {
  const rounds: FundingRound[] = [];
  for (const row of html.matchAll(/<tr class="overview"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => text(c[1]));
    const date = cells[1]?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!date) continue;
    rounds.push({
      date: `${date[3]}-${date[1]}-${date[2]}`,
      round: cells[2] || "Round",
      pps: money(cells[4]),
      postMoney: cells[5] && cells[5] !== "--" ? cells[5] : null,
    });
  }
  return rounds.sort((a, b) => a.date.localeCompare(b.date));
}

async function forge(slug: string, since: string): Promise<SecondarySource> {
  const url = `https://forgeglobal.com/${slug}/`;
  const html = await getText(url, { "user-agent": BROWSER_UA, accept: "text/html" });
  if (!/<title>[^<]*Forge/i.test(html)) throw new Error(`${url}: not a Forge company page`);
  const points = forgeSeries(html, since);
  const shown = money(html.match(/<title>[^<]*?\$([\d,.]+) Forge Price/)?.[1]);
  const last = points[points.length - 1];
  if (shown != null && last && Math.abs(last[1] - shown) > shown * 0.01) {
    throw new Error(`${url}: chart ends at ${last[1]} but the page shows ${shown}`);
  }
  return {
    url,
    price: shown ?? null,
    asOf: shown != null && last ? last[0] : null,
    points: shown != null ? points : [],
    rounds: forgeRounds(html),
    roundDates: "day",
    retrievedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Clarity (formerly Hiive)
// ---------------------------------------------------------------------------

/** The Next.js flight payload: the page's data, as one string. */
function flight(html: string): string {
  return [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)].map((m) => JSON.parse(`"${m[1]}"`) as string).join("");
}

/** The JSON object that opens at `start` (a "{"), read by matching braces outside strings. */
function objectAt(s: string, start: number): unknown {
  let depth = 0;
  let inString = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(s.slice(start, i + 1));
  }
  throw new Error("unterminated object");
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "November 2026" → "2026-11-30" (the month's last day: the round closed no later). */
function monthEnd(label: string): string | null {
  const m = label.trim().toLowerCase().match(/^([a-z]+)\s+(\d{4})$/);
  const mi = m ? MONTHS.indexOf(m[1]) : -1;
  if (!m || mi < 0) return null;
  return new Date(Date.UTC(Number(m[2]), mi + 1, 0)).toISOString().slice(0, 10);
}

type ClarityCompany = {
  nameSlug: string;
  price?: { clarityPrice?: string };
  chart?: { points?: { day: string; value: number }[] };
  priceDate?: string;
  funding?: { rounds?: { closeDate?: string; seriesClass?: string; pps?: string; postMoney?: string }[] };
};

export function clarityCompany(html: string): ClarityCompany {
  const data = flight(html);
  const at = data.indexOf('"company":{"nameSlug"');
  if (at < 0) throw new Error("no company data in the page");
  return objectAt(data, at + '"company":'.length) as ClarityCompany;
}

async function clarity(slug: string, since: string): Promise<SecondarySource> {
  const url = `https://www.clarity.com/browse-companies/${slug}`;
  const company = clarityCompany(await getText(url, { "user-agent": BROWSER_UA, accept: "text/html" }));
  const points: Series = (company.chart?.points ?? [])
    .filter((p) => p.day >= since && Number.isFinite(p.value) && p.value > 0)
    .map((p) => [p.day, p.value]);
  const shown = money(company.price?.clarityPrice);
  const last = points[points.length - 1];
  if (shown != null && last && Math.abs(last[1] - shown) > shown * 0.01) {
    throw new Error(`${url}: chart ends at ${last[1]} but the page shows ${shown}`);
  }
  const rounds: FundingRound[] = [];
  for (const r of company.funding?.rounds ?? []) {
    const date = r.closeDate ? monthEnd(r.closeDate) : null;
    if (!date) continue;
    const post = r.postMoney?.replace(/^\$+/, "$");
    rounds.push({ date, round: r.seriesClass ?? "Round", pps: money(r.pps), postMoney: post && post !== "—" ? post : null });
  }
  return {
    url,
    price: shown,
    asOf: shown != null && last ? last[0] : null,
    points: shown != null ? points : [],
    rounds: rounds.sort((a, b) => a.date.localeCompare(b.date)),
    roundDates: "month",
    retrievedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------

async function refreshFund(fund: NavFund, previous: NavFundPrices | undefined): Promise<NavFundPrices> {
  const failures: string[] = [];
  const market = await yahooCloses(fund.quoteSymbol, fund.listedOn);
  let bills: ListedQuote;
  try {
    bills = await yahooCloses(BILLS, fund.historyStart);
  } catch (error) {
    if (!previous?.bills) throw error;
    failures.push(`${BILLS}: ${error instanceof Error ? error.message : error}`);
    bills = previous.bills;
  }

  let proxy: ListedQuote | undefined;
  if (fund.proxy) {
    try {
      proxy = await yahooCloses(fund.proxy.symbol, fund.historyStart);
    } catch (error) {
      failures.push(`proxy (${fund.proxy.symbol}): ${error instanceof Error ? error.message : error}`);
      proxy = previous?.proxy;
    }
  }

  const listed: Record<string, ListedQuote> = {};
  for (const issuer of fund.issuers.filter((i) => i.listed)) {
    try {
      listed[issuer.key] = await yahooCloses(issuer.listed!, fund.historyStart);
    } catch (error) {
      failures.push(`${issuer.key} (${issuer.listed}): ${error instanceof Error ? error.message : error}`);
      if (previous?.listed[issuer.key]) listed[issuer.key] = previous.listed[issuer.key];
    }
  }

  const secondary: NavFundPrices["secondary"] = {};
  let tried = 0;
  let fresh = 0;
  const fetchers: Record<SourceKey, (slug: string, since: string) => Promise<SecondarySource>> = { forge, clarity };
  for (const issuer of fund.issuers) {
    for (const source of ["forge", "clarity"] as SourceKey[]) {
      const slug = issuer[source];
      if (!slug) continue;
      tried++;
      try {
        const data = await fetchers[source](slug, fund.historyStart);
        (secondary[issuer.key] ??= {})[source] = data;
        fresh++;
      } catch (error) {
        failures.push(`${issuer.key} (${source} ${slug}): ${error instanceof Error ? error.message : error}`);
        const old = previous?.secondary[issuer.key]?.[source];
        if (old) (secondary[issuer.key] ??= {})[source] = old;
      }
      await sleep(800);
    }
  }
  if (tried && fresh < Math.ceil(tried * 0.6)) {
    throw new Error(`${fund.slug}: only ${fresh} of ${tried} secondary pages refreshed:\n  ${failures.join("\n  ")}`);
  }
  if (failures.length) console.warn(`${fund.slug}: kept previous data for:\n  ${failures.join("\n  ")}`);

  const priced = Object.entries(secondary)
    .map(([k, v]) => `${k} ${(["forge", "clarity"] as SourceKey[]).filter((s) => v[s]?.points.length).join("+") || "rounds only"}`)
    .join(", ");
  console.log(
    `${fund.slug}: ${fund.quoteSymbol} ${market.closes[market.closes.length - 1].join(" ")}${proxy ? `, ${proxy.symbol} ${proxy.closes[proxy.closes.length - 1].join(" ")}` : ""}, ${Object.keys(listed).length} listed, ${fresh}/${tried} secondary pages (${priced})`,
  );
  return { retrievedAt: new Date().toISOString(), since: fund.historyStart, market, bills, ...(proxy ? { proxy } : {}), listed, secondary };
}

async function main() {
  const funds = selectFunds(process.argv.slice(2));
  const file: NavPricesFile = existsSync(PRICES_PATH) ? JSON.parse(readFileSync(PRICES_PATH, "utf8")) : { funds: {} };
  const failures: string[] = [];
  for (const fund of funds) {
    try {
      file.funds[fund.slug] = await refreshFund(fund, file.funds[fund.slug]);
    } catch (error) {
      failures.push(`${fund.slug}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (failures.length === funds.length) throw new Error(failures.join("\n"));
  writeFileSync(PRICES_PATH, layoutJson(file, 7) + "\n");
  console.log(`Wrote ${path.relative(ROOT, PRICES_PATH)}`);
  if (failures.length) throw new Error(`Kept the previous prices for:\n  ${failures.join("\n  ")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
