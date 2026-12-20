// Pull monthly total-return series for investable assets into
// data/macro-assets.json, for the market-versus-macro gaps and the signal track
// record. Each is a Yahoo Finance month-end close adjusted for dividends and
// splits, carried back before the fund's launch by an older fund or index
// (scripts/asset-sources.ts). Keyless. A series whose source fails keeps its
// stored copy. Run: `npm run macro:assets`.

import path from "node:path";
import { ROOT, cleanPoints, getText, mergeSnapshot, readSnapshot, report, sleep, writeSnapshot, type Fresh } from "./macro-common.ts";
import { ASSETS, YAHOO_PAGE, parseYahooMonthly, spliceBack } from "./asset-sources.ts";
import type { SeriesPoint } from "../lib/macro-series.ts";

const OUT = path.join(ROOT, "data", "macro-assets.json");
// Yahoo's monthly bars start in 1985. With range=max it coarsens them to quarters,
// so the request names the window.
const FROM = Date.UTC(1985, 0, 1) / 1000;

async function yahoo(ticker: string): Promise<SeriesPoint[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${FROM}&period2=${Math.floor(Date.now() / 1000)}&interval=1mo`;
  const points = parseYahooMonthly(JSON.parse(await getText(url)));
  if (points.length < 24) throw new Error(`${ticker} has ${points.length} months`);
  return points;
}

async function main(): Promise<void> {
  const prev = readSnapshot(OUT);
  const fresh = new Map<string, Fresh>();
  const failures = new Map<string, string>();
  for (const asset of ASSETS) {
    try {
      const parts: SeriesPoint[][] = [];
      for (const [i, ticker] of asset.tickers.entries()) {
        try {
          parts.push(await yahoo(ticker));
        } catch (error) {
          // The fund itself is required; an older series only extends it.
          if (i === 0) throw error;
          console.warn(`  ${asset.id}: ${ticker} skipped: ${(error as Error).message}`);
        }
        await sleep(700);
      }
      fresh.set(asset.id, {
        name: asset.name,
        source: "Yahoo Finance",
        sourceUrl: YAHOO_PAGE(asset.tickers[0]),
        detail: `${asset.detail} Month-end close adjusted for dividends and splits (total return; the current month is the latest close), rescaled to meet the fund where an older series extends it.`,
        unit: "index, total return",
        freq: "M",
        points: cleanPoints(spliceBack(parts), 6),
      });
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 300);
      console.error(`FAIL ${asset.id}: ${message}`);
      failures.set(asset.id, message);
    }
  }
  const expected = ASSETS.map((a) => a.id);
  const { snapshot, refreshed, changed } = mergeSnapshot(prev, fresh, expected, failures);
  writeSnapshot(OUT, snapshot);
  console.log(`${changed ? "Wrote" : "Unchanged:"} ${path.relative(ROOT, OUT)}`);
  report(snapshot, expected, refreshed);
  if (refreshed < expected.length * 0.7) {
    console.error(`Only ${refreshed} of ${expected.length} series refreshed.`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
