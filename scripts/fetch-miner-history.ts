// Refresh the gold miners' track record into data/gold-miner-history.json:
// monthly dividend-adjusted share prices in US dollars (for total shareholder
// return) and the last four fiscal years of reported financials (for return on
// invested capital and cash returned to shareholders).
//
// Source: Yahoo Finance (keyless): the chart endpoint for monthly adjusted
// closes and FX, and the fundamentals timeseries endpoint for annual figures.
// Benchmarks are COMEX gold (GC=F) and the VanEck Gold Miners ETF (GDX).
//
// A company that fails keeps its previous entry. If most fail, or a benchmark
// fails, the previous file is left alone. Run: `npm run miners:history`.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MinersFile } from "../lib/gold-miners.ts";
import type { CompanyHistory, FundamentalYear, MinerHistory, MonthlySeries } from "../lib/gold-miner-history.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data", "gold-miners.json");
const OUT = path.join(ROOT, "data", "gold-miner-history.json");
const CHART = "https://query1.finance.yahoo.com/v8/finance/chart/";
const FUNDAMENTALS = "https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/";
const UA = "Mozilla/5.0 (compatible; Personal-Website-Miner-History/1.0)";
// December 2005, so 2006 has a full calendar-year return.
const FROM_MONTH = "2005-12";
const FROM_EPOCH = Date.UTC(2005, 10, 1) / 1000;

async function getJson(url: string, label: string, tries = 3): Promise<unknown> {
  let last = "request failed";
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { "user-agent": UA, accept: "application/json" } });
      const body = await res.text();
      if (res.ok) return JSON.parse(body);
      last = `${res.status} ${label}: ${body.slice(0, 160).replace(/\s+/g, " ")}`;
      if (res.status === 404) break;
    } catch (error) {
      last = `${label}: ${error instanceof Error ? error.message : String(error)}`;
    }
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  throw new Error(last);
}

type ChartResult = {
  meta: { currency: string };
  timestamp?: number[];
  indicators: { quote: { close: (number | null)[] }[]; adjclose?: { adjclose: (number | null)[] }[] };
};

/** Month-end closes (dividend-adjusted where Yahoo gives it), keyed "YYYY-MM" in the exchange's own calendar. */
async function monthly(symbol: string): Promise<{ currency: string; series: MonthlySeries }> {
  // An explicit period keeps monthly bars; range=max quietly switches long histories to quarterly.
  const to = Math.floor(Date.now() / 1000) + 86400;
  const url = `${CHART}${encodeURIComponent(symbol)}?period1=${FROM_EPOCH}&period2=${to}&interval=1mo&events=div%7Csplit`;
  const json = (await getJson(url, symbol)) as {
    chart?: { result?: ChartResult[] };
  };
  const r = json.chart?.result?.[0];
  if (!r?.timestamp?.length) throw new Error(`${symbol}: no history`);
  const values = r.indicators.adjclose?.[0]?.adjclose ?? r.indicators.quote[0].close;
  const byMonth = new Map<string, number>();
  r.timestamp.forEach((t, i) => {
    const v = values[i];
    if (v == null || !Number.isFinite(v) || v <= 0) return;
    // Bars are stamped at local midnight on the 1st, which in UTC can fall on the last day of the month before
    // (Sydney, or New York in winter against a summer-time stamp). Twelve hours later is the 1st everywhere.
    const month = new Date((t + 43200) * 1000).toISOString().slice(0, 7);
    if (month >= FROM_MONTH) byMonth.set(month, v);
  });
  return { currency: r.meta.currency, series: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)) };
}

function fxPair(currency: string): { pair: string; scale: number } | null {
  if (currency === "USD") return null;
  if (currency === "GBp" || currency === "GBX") return { pair: "GBPUSD=X", scale: 0.01 };
  return { pair: `${currency}USD=X`, scale: 1 };
}

const fxCache = new Map<string, Promise<Map<string, number>>>();
function fxHistory(currency: string): Promise<Map<string, number>> {
  const fx = fxPair(currency);
  if (!fx) return Promise.resolve(new Map());
  if (!fxCache.has(currency)) {
    fxCache.set(
      currency,
      monthly(fx.pair).then(({ series }) => new Map(series.map(([m, v]) => [m, v * fx.scale]))),
    );
  }
  return fxCache.get(currency)!;
}

/** Convert a local-currency monthly series to US dollars, using the latest FX on or before each month. */
async function inUsd(currency: string, series: MonthlySeries): Promise<MonthlySeries> {
  if (currency === "USD") return series;
  const fx = await fxHistory(currency);
  const months = [...fx.keys()].sort();
  let j = 0;
  let rate: number | null = null;
  const out: MonthlySeries = [];
  for (const [m, v] of series) {
    while (j < months.length && months[j] <= m) rate = fx.get(months[j++])!;
    if (rate != null) out.push([m, v * rate]);
  }
  return out;
}

const round = (v: number) => Number(v.toPrecision(6));

const TYPES: Record<string, keyof Omit<FundamentalYear, "fy">> = {
  annualTotalRevenue: "revenue",
  annualOperatingRevenue: "revenue",
  annualEBIT: "ebit",
  annualPretaxIncome: "pretax",
  annualTaxProvision: "tax",
  annualNetIncome: "netIncome",
  annualInvestedCapital: "investedCapital",
  annualStockholdersEquity: "equity",
  annualTotalDebt: "debt",
  annualCashAndCashEquivalents: "cash",
  annualCashDividendsPaid: "dividends",
  annualRepurchaseOfCapitalStock: "buybacks",
  annualFreeCashFlow: "fcf",
};

type TimeseriesPoint = { asOfDate: string; reportedValue?: { raw: number }; currencyCode?: string } | null;

async function fundamentals(symbol: string): Promise<CompanyHistory["fundamentals"]> {
  const now = Math.floor(Date.now() / 1000) + 86400 * 30;
  const url = `${FUNDAMENTALS}${encodeURIComponent(symbol)}?symbol=${encodeURIComponent(symbol)}&type=${Object.keys(TYPES).join(",")}&period1=946684800&period2=${now}`;
  const json = (await getJson(url, `${symbol} fundamentals`)) as {
    timeseries?: { result?: ({ meta: { type: string[] } } & Record<string, TimeseriesPoint[]>)[] };
  };
  const years = new Map<string, FundamentalYear>();
  let currency: string | null = null;
  for (const r of json.timeseries?.result ?? []) {
    const type = r.meta.type[0];
    const field = TYPES[type];
    if (!field) continue;
    for (const p of r[type] ?? []) {
      if (!p?.reportedValue || !Number.isFinite(p.reportedValue.raw)) continue;
      currency ??= p.currencyCode ?? null;
      const row =
        years.get(p.asOfDate) ??
        ({ fy: p.asOfDate, revenue: null, ebit: null, pretax: null, tax: null, netIncome: null, investedCapital: null, equity: null, debt: null, cash: null, dividends: null, buybacks: null, fcf: null } as FundamentalYear);
      // Revenue: prefer total revenue when both are given.
      if (field === "revenue" && row.revenue != null && type === "annualOperatingRevenue") continue;
      row[field] = round(p.reportedValue.raw / 1e6);
      years.set(p.asOfDate, row);
    }
  }
  const list = [...years.values()].sort((a, b) => a.fy.localeCompare(b.fy));
  if (!list.length || !currency) return null;
  return { currency, years: list };
}

async function pool<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await work(items[i]);
      }
    }),
  );
  return out;
}

async function main() {
  const miners = JSON.parse(readFileSync(DATA, "utf8")) as MinersFile;
  const previous: MinerHistory | null = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;

  const gold = await monthly("GC=F");
  const gdx = await monthly("GDX");

  const failures: string[] = [];
  const companies: Record<string, CompanyHistory> = {};
  const results = await pool(miners.companies, 4, async (c) => {
    try {
      const prices = await monthly(c.priceSymbol);
      const usd = await inUsd(prices.currency, prices.series);
      let fund: CompanyHistory["fundamentals"] = null;
      try {
        fund = await fundamentals(c.priceSymbol);
      } catch (error) {
        failures.push(`${c.slug} fundamentals: ${error instanceof Error ? error.message : error}`);
        fund = previous?.companies[c.slug]?.fundamentals ?? null;
      }
      return { slug: c.slug, entry: { symbol: c.priceSymbol, currency: prices.currency, monthlyUsd: usd.map(([m, v]) => [m, round(v)]), fundamentals: fund } as CompanyHistory };
    } catch (error) {
      failures.push(`${c.slug} (${c.priceSymbol}): ${error instanceof Error ? error.message : error}`);
      return { slug: c.slug, entry: previous?.companies[c.slug] ?? null };
    }
  });
  for (const r of results) if (r.entry) companies[r.slug] = r.entry;

  const fresh = miners.companies.length - failures.filter((f) => !f.includes(" fundamentals: ")).length;
  if (fresh < Math.ceil(miners.companies.length * 0.7)) {
    throw new Error(`only ${fresh} of ${miners.companies.length} histories refreshed:\n  ${failures.join("\n  ")}`);
  }

  // Latest FX for every reporting currency, to state cash returned in US dollars.
  const fxToUsd: Record<string, number> = { USD: 1 };
  for (const cur of new Set(Object.values(companies).flatMap((c) => (c.fundamentals ? [c.fundamentals.currency] : [])))) {
    if (cur === "USD") continue;
    try {
      const fx = await fxHistory(cur);
      const last = [...fx.entries()].sort(([a], [b]) => a.localeCompare(b)).at(-1);
      if (last) fxToUsd[cur] = round(last[1]);
    } catch (error) {
      failures.push(`FX ${cur}: ${error instanceof Error ? error.message : error}`);
      if (previous?.fxToUsd[cur] != null) fxToUsd[cur] = previous.fxToUsd[cur];
    }
  }

  const out: MinerHistory = {
    retrievedAt: new Date().toISOString(),
    source: "Yahoo Finance",
    fxToUsd,
    benchmarks: {
      gold: { symbol: "GC=F", label: "Gold", monthlyUsd: gold.series.map(([m, v]) => [m, round(v)]) },
      gdx: { symbol: "GDX", label: "Gold miners ETF (GDX)", monthlyUsd: gdx.series.map(([m, v]) => [m, round(v)]) },
    },
    companies,
  };
  writeFileSync(OUT, JSON.stringify(out) + "\n");
  const withFund = Object.values(companies).filter((c) => c.fundamentals?.years.length).length;
  console.log(`Wrote ${path.relative(ROOT, OUT)}: ${Object.keys(companies).length} price histories, ${withFund} with financials`);
  if (failures.length) console.warn(`Problems:\n  ${failures.join("\n  ")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
