// Refresh daily market data for the gold miners' implied free cash flow yield
// history into data/gold-miner-daily.json: COMEX gold closes (the calendar),
// each company's daily close in US dollars on that calendar, and its reported
// share counts, so past market values use the shares outstanding at the time.
//
// Source: Yahoo Finance (keyless): the chart endpoint for daily closes and FX
// (closes are split-adjusted, not dividend-adjusted, as a market value needs),
// and the fundamentals timeseries endpoint for quarterly and annual share
// counts. Each company's symbol is `priceSymbol` in data/gold-miners.json.
//
// A company that fails keeps its previous entry. If gold or most companies
// fail, the previous file is left alone. Run: `npm run miners:daily`.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MinersFile } from "../lib/gold-miners.ts";
import { alignToDates, type DailyCompany, type MinerDaily } from "../lib/gold-miner-market.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data", "gold-miners.json");
const OUT = path.join(ROOT, "data", "gold-miner-daily.json");
const CHART = "https://query1.finance.yahoo.com/v8/finance/chart/";
const FUNDAMENTALS = "https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/";
const UA = "Mozilla/5.0 (compatible; Personal-Website-Miner-Daily/1.0)";
const GOLD = "GC=F";
// The model's first year is 2025, so the twelve-month-forward line can start on its first day.
const FROM = "2025-01-01";
// A few weeks earlier, so the first dates have a close to carry forward.
const FETCH_FROM = Date.UTC(2024, 11, 1) / 1000;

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
  meta: { currency: string; gmtoffset?: number };
  timestamp?: number[];
  indicators: { quote: { close: (number | null)[] }[] };
};

/**
 * Daily closes keyed by the exchange's trading date, oldest first. Bars are
 * stamped at the open (stocks) or local midnight (futures, FX); three hours
 * after local time is the right date for both, whatever the summer time.
 * A same-day intraday bar (Sydney lists one) replaces the earlier one.
 */
async function daily(symbol: string): Promise<{ currency: string; bars: [string, number][] }> {
  const to = Math.floor(Date.now() / 1000) + 86400;
  const json = (await getJson(`${CHART}${encodeURIComponent(symbol)}?period1=${FETCH_FROM}&period2=${to}&interval=1d`, symbol)) as {
    chart?: { result?: ChartResult[] };
  };
  const r = json.chart?.result?.[0];
  if (!r?.timestamp?.length) throw new Error(`${symbol}: no history`);
  const offset = r.meta.gmtoffset ?? 0;
  const closes = r.indicators.quote[0].close;
  const byDay = new Map<string, number>();
  r.timestamp.forEach((t, i) => {
    const v = closes[i];
    if (v == null || !Number.isFinite(v) || v <= 0) return;
    byDay.set(new Date((t + offset + 10800) * 1000).toISOString().slice(0, 10), v);
  });
  return { currency: r.meta.currency, bars: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)) };
}

function fxPair(currency: string): { pair: string; scale: number } | null {
  if (currency === "USD") return null;
  if (currency === "GBp" || currency === "GBX") return { pair: "GBPUSD=X", scale: 0.01 };
  return { pair: `${currency}USD=X`, scale: 1 };
}

const fxCache = new Map<string, Promise<[string, number][]>>();
function fxBars(currency: string): Promise<[string, number][]> {
  const fx = fxPair(currency);
  if (!fx) return Promise.resolve([]);
  if (!fxCache.has(currency)) {
    fxCache.set(
      currency,
      daily(fx.pair).then(({ bars }) => bars.map(([d, v]) => [d, v * fx.scale] as [string, number])),
    );
  }
  return fxCache.get(currency)!;
}

const round = (v: number) => Number(v.toPrecision(6));

/** Local closes to US dollars at each trading date's FX (or the latest before it). */
async function toUsd(currency: string, bars: [string, number][]): Promise<[string, number][]> {
  if (currency === "USD") return bars;
  const fx = await fxBars(currency);
  const rates = alignToDates(
    bars.map(([d]) => d),
    fx,
    10,
  );
  return bars.flatMap(([d, v], i) => (rates[i] != null ? [[d, v * rates[i]!] as [string, number]] : []));
}

type TimeseriesPoint = { asOfDate: string; reportedValue?: { raw: number } } | null;

/** Reported shares outstanding (millions) from quarterly and annual balance sheets. */
async function shareReports(symbol: string): Promise<[string, number][]> {
  const types = ["quarterlyOrdinarySharesNumber", "annualOrdinarySharesNumber", "quarterlyShareIssued", "annualShareIssued"];
  const to = Math.floor(Date.now() / 1000) + 86400 * 30;
  const url = `${FUNDAMENTALS}${encodeURIComponent(symbol)}?symbol=${encodeURIComponent(symbol)}&type=${types.join(",")}&period1=1640995200&period2=${to}`;
  const json = (await getJson(url, `${symbol} shares`)) as {
    timeseries?: { result?: ({ meta: { type: string[] } } & Record<string, TimeseriesPoint[]>)[] };
  };
  // Ordinary shares where reported, shares issued otherwise; one figure per balance-sheet date.
  const ordinary = new Map<string, number>();
  const issued = new Map<string, number>();
  for (const r of json.timeseries?.result ?? []) {
    const type = r.meta.type[0];
    for (const p of r[type] ?? []) {
      const v = p?.reportedValue?.raw;
      if (!p || v == null || !(v > 0)) continue;
      (type.includes("Ordinary") ? ordinary : issued).set(p.asOfDate, v / 1e6);
    }
  }
  const merged = new Map([...issued, ...ordinary]);
  return [...merged.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => [d, round(v)]);
}

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function main() {
  const miners = JSON.parse(readFileSync(DATA, "utf8")) as MinersFile;
  const previous: MinerDaily | null = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;

  const gold = await daily(GOLD);
  const calendar = gold.bars.filter(([d]) => d >= FROM);
  if (calendar.length < 200) throw new Error(`gold: only ${calendar.length} daily closes since ${FROM}`);
  const last = calendar[calendar.length - 1][1];
  if (last < 500 || last > 20000) throw new Error(`gold price looks wrong: ${last}`);
  const dates = calendar.map(([d]) => d);

  const failures: string[] = [];
  const companies: Record<string, DailyCompany> = {};
  const results = await pool(miners.companies, 4, async (company) => {
    try {
      const { currency, bars } = await daily(company.priceSymbol);
      const usd = await toUsd(currency, bars);
      const closeUsd = alignToDates(dates, usd).map((v) => (v == null ? null : round(v)));
      if (!closeUsd.some((v) => v != null)) throw new Error("no closes in the window");
      let shares: [string, number][] = [];
      try {
        shares = await shareReports(company.priceSymbol);
      } catch {
        // Share counts are a refinement; without them the latest count is used throughout.
      }
      return [company.slug, { symbol: company.priceSymbol, currency, closeUsd, shares }] as const;
    } catch (error) {
      failures.push(`${company.slug} (${company.priceSymbol}): ${error instanceof Error ? error.message : error}`);
      return null;
    }
  });
  for (const r of results) if (r) companies[r[0]] = r[1];

  // A failed company keeps its previous closes, re-aligned to today's calendar.
  for (const company of miners.companies) {
    const old = previous?.companies[company.slug];
    if (companies[company.slug] || !old || !previous) continue;
    const bars = previous.dates.flatMap((d, i) => (old.closeUsd[i] != null ? [[d, old.closeUsd[i]!] as [string, number]] : []));
    companies[company.slug] = { ...old, closeUsd: alignToDates(dates, bars) };
  }

  const fresh = miners.companies.length - failures.length;
  if (fresh < Math.ceil(miners.companies.length * 0.7)) {
    throw new Error(`only ${fresh} of ${miners.companies.length} companies refreshed:\n  ${failures.join("\n  ")}`);
  }

  // One company per line keeps the daily diff readable.
  const entries = miners.companies
    .filter((c) => companies[c.slug])
    .map((c) => `    ${JSON.stringify(c.slug)}: ${JSON.stringify(companies[c.slug])}`);
  const text = [
    "{",
    `  "retrievedAt": ${JSON.stringify(new Date().toISOString())},`,
    `  "source": "Yahoo Finance",`,
    `  "dates": ${JSON.stringify(dates)},`,
    `  "gold": ${JSON.stringify(calendar.map(([, v]) => round(v)))},`,
    `  "companies": {`,
    entries.join(",\n"),
    "  }",
    "}",
    "",
  ].join("\n");
  writeFileSync(OUT, text);
  const withShares = Object.values(companies).filter((c) => c.shares.length).length;
  console.log(
    `Wrote ${path.relative(ROOT, OUT)}: ${dates.length} days (${dates[0]} to ${dates[dates.length - 1]}), ${entries.length} companies, ${withShares} with share counts`,
  );
  if (failures.length) console.warn(`Kept previous data for:\n  ${failures.join("\n  ")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
