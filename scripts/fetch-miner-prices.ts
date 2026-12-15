// Refresh share prices, FX and the gold price for the gold miners comps into
// data/gold-miner-prices.json.
//
// Source: Yahoo Finance chart endpoint (keyless). Each company's quote symbol
// comes from data/gold-miners.json (`priceSymbol`). Gold is the COMEX
// front-month future (GC=F). Non-US$ quotes are converted with Yahoo FX pairs.
//
// A symbol that fails keeps its previous quote (its `asOf` shows how old it
// is). If gold or most symbols fail, the previous file is left alone.
// Run: `npm run miners:prices`.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MinerPrices, MinersFile, Quote } from "../lib/gold-miners.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data", "gold-miners.json");
const OUT = path.join(ROOT, "data", "gold-miner-prices.json");
const CHART = "https://query1.finance.yahoo.com/v8/finance/chart/";
const UA = "Mozilla/5.0 (compatible; Personal-Website-Miner-Prices/1.0)";
const GOLD = "GC=F";

type ChartMeta = {
  symbol: string;
  currency: string;
  regularMarketPrice: number;
  regularMarketTime: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
};

async function chartMeta(symbol: string, tries = 3): Promise<ChartMeta> {
  let last = "request failed";
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${CHART}${encodeURIComponent(symbol)}?range=5d&interval=1d`, {
        signal: AbortSignal.timeout(30000),
        headers: { "user-agent": UA, accept: "application/json" },
      });
      const body = await res.text();
      if (res.ok) {
        const meta = JSON.parse(body)?.chart?.result?.[0]?.meta as ChartMeta | undefined;
        if (!meta || !Number.isFinite(meta.regularMarketPrice)) throw new Error(`${symbol}: no price in response`);
        return meta;
      }
      last = `${res.status} ${symbol}: ${body.slice(0, 160).replace(/\s+/g, " ")}`;
      if (res.status === 404) break;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
  }
  throw new Error(last);
}

const day = (epochSeconds: number) => new Date(epochSeconds * 1000).toISOString().slice(0, 10);

/** Yahoo quotes London lines in pence (GBp); convert to the pound pair. */
function fxPair(currency: string): { pair: string; scale: number } | null {
  if (currency === "USD") return null;
  if (currency === "GBp" || currency === "GBX") return { pair: "GBPUSD=X", scale: 0.01 };
  return { pair: `${currency}USD=X`, scale: 1 };
}

async function main() {
  const miners = JSON.parse(readFileSync(DATA, "utf8")) as MinersFile;
  const previous: MinerPrices | null = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;

  const goldMeta = await chartMeta(GOLD);
  if (goldMeta.regularMarketPrice < 500 || goldMeta.regularMarketPrice > 20000) {
    throw new Error(`gold price looks wrong: ${goldMeta.regularMarketPrice}`);
  }

  const fxToUsd: Record<string, number> = { USD: 1 };
  const quotes: Record<string, Quote> = {};
  const failures: string[] = [];
  for (const company of miners.companies) {
    try {
      const meta = await chartMeta(company.priceSymbol);
      const fx = fxPair(meta.currency);
      if (fx && fxToUsd[meta.currency] == null) {
        const pair = await chartMeta(fx.pair);
        fxToUsd[meta.currency] = pair.regularMarketPrice * fx.scale;
      }
      quotes[company.slug] = {
        symbol: meta.symbol,
        currency: meta.currency,
        price: meta.regularMarketPrice,
        priceUsd: meta.regularMarketPrice * (fxToUsd[meta.currency] ?? 1),
        asOf: day(meta.regularMarketTime),
        high52: meta.fiftyTwoWeekHigh ?? null,
        low52: meta.fiftyTwoWeekLow ?? null,
      };
    } catch (error) {
      failures.push(`${company.slug} (${company.priceSymbol}): ${error instanceof Error ? error.message : error}`);
      const old = previous?.quotes[company.slug];
      if (old) quotes[company.slug] = old;
    }
  }

  const fresh = miners.companies.length - failures.length;
  if (fresh < Math.ceil(miners.companies.length * 0.7)) {
    throw new Error(`only ${fresh} of ${miners.companies.length} quotes refreshed:\n  ${failures.join("\n  ")}`);
  }

  const out: MinerPrices = {
    retrievedAt: new Date().toISOString(),
    source: "Yahoo Finance",
    gold: {
      symbol: GOLD,
      label: "COMEX gold, front month",
      price: goldMeta.regularMarketPrice,
      asOf: day(goldMeta.regularMarketTime),
      high52: goldMeta.fiftyTwoWeekHigh ?? null,
      low52: goldMeta.fiftyTwoWeekLow ?? null,
    },
    fxToUsd,
    quotes,
  };
  writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(`Wrote ${path.relative(ROOT, OUT)}: gold US$${out.gold.price} (${out.gold.asOf}), ${fresh} quotes`);
  if (failures.length) console.warn(`Kept previous quote for:\n  ${failures.join("\n  ")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
