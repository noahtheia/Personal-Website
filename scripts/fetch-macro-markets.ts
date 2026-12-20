// Pull the market series behind the financial conditions tracker into
// data/macro-markets.json, as monthly series (daily and weekly readings are
// averaged by month, so the stored file stays small; the current month averages
// the days so far). Every source is keyless:
//   Chicago Fed      National Financial Conditions Index and its subindexes
//   Cboe             VIX
//   Yahoo Finance    S&P 500 monthly closes
//   Federal Reserve  H.10 broad dollar index, H.15 Treasury and policy rates
// A series whose source fails keeps its stored copy. Run: `npm run macro:markets`.

import path from "node:path";
import {
  ROOT,
  cleanPoints,
  fedRelease,
  fedReleasePage,
  getText,
  mergeSnapshot,
  monthlyFrom,
  parseCsv,
  readSnapshot,
  report,
  settle,
  sleep,
  writeSnapshot,
  type Fresh,
} from "./macro-common.ts";
import type { SeriesPoint } from "../lib/macro-series.ts";

const OUT = path.join(ROOT, "data", "macro-markets.json");
/** First month kept, where the source goes back that far (NFCI starts in 1971, VIX in 1990). */
const FROM = "1960-01";

const usDate = (s: string): string | null => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s?.trim() ?? "");
  return m ? `${m[3]}-${m[1]}-${m[2]}` : null;
};

async function fetchNfci(): Promise<Map<string, SeriesPoint[]>> {
  const rows = parseCsv(await getText("https://api.data.chicagofed.org/NFCI/nfci-data-series-csv.csv"));
  const cols = { nfci: "NFCI", anfci: "ANFCI", nfci_risk: "Risk", nfci_credit: "Credit", nfci_leverage: "Leverage" } as const;
  const out = new Map<string, SeriesPoint[]>();
  for (const [id, col] of Object.entries(cols)) {
    const weekly: SeriesPoint[] = [];
    for (const r of rows) {
      const date = usDate(r.Friday_of_Week);
      const value = Number(r[col]);
      if (date && date >= FROM && r[col] !== "" && Number.isFinite(value)) weekly.push([date, value]);
    }
    out.set(id, monthlyFrom(weekly));
  }
  if ((out.get("nfci")?.length ?? 0) < 300) throw new Error("NFCI is short");
  return out;
}

async function fetchVix(): Promise<SeriesPoint[]> {
  const daily: SeriesPoint[] = [];
  for (const r of parseCsv(await getText("https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv"))) {
    const date = usDate(r.DATE);
    const value = Number(r.CLOSE);
    if (date && date >= FROM && r.CLOSE !== "" && Number.isFinite(value)) daily.push([date, value]);
  }
  const out = monthlyFrom(daily);
  if (out.length < 300) throw new Error(`VIX has ${out.length} months`);
  return out;
}

// Yahoo's monthly S&P 500 bars start in 1985; its daily bars go back further.
const SPX_MONTHLY_FROM = Date.UTC(1985, 1, 1) / 1000;

async function yahooSpx(period1: number, period2: number, interval: "1d" | "1mo"): Promise<SeriesPoint[]> {
  const body = JSON.parse(
    await getText(`https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?period1=${period1}&period2=${period2}&interval=${interval}`),
  ) as {
    chart: { result: { timestamp?: number[]; indicators: { quote: { close: (number | null)[] }[] } }[] };
  };
  const result = body.chart.result[0];
  const closes = result.indicators.quote[0].close;
  const points: SeriesPoint[] = [];
  (result.timestamp ?? []).forEach((ts, i) => {
    const close = closes[i];
    // Bars open at midnight New York time, which is already the right day in UTC
    // (shifting by the exchange's current offset would push summer months back a day).
    const date = new Date(ts * 1000).toISOString().slice(0, 10);
    if (close != null && date >= FROM) points.push([date, close]);
  });
  return points;
}

async function fetchSpx(): Promise<SeriesPoint[]> {
  // With range=max Yahoo coarsens the bars to quarters; an explicit window keeps them monthly.
  const period1 = Date.UTC(Number(FROM.slice(0, 4)), 0, 1) / 1000;
  const recent = await yahooSpx(SPX_MONTHLY_FROM, Math.floor(Date.now() / 1000), "1mo");
  // Before 1985 the month-end close comes from the daily bars (the last close of each month).
  let early: SeriesPoint[] = [];
  try {
    await sleep(1500);
    early = (await yahooSpx(period1, SPX_MONTHLY_FROM, "1d")).filter(([d]) => d < "1985-02");
  } catch (e) {
    console.warn(`  S&P 500 before 1985 skipped: ${(e as Error).message}`);
  }
  // Yahoo appends the latest quote as an extra bar inside the current month; the last value of a month wins.
  const out = monthlyFrom([...early, ...recent], "last");
  if (out.length < 300) throw new Error(`S&P 500 has ${out.length} months`);
  return out;
}

async function fetchFed(): Promise<Map<string, SeriesPoint[]>> {
  const out = new Map<string, SeriesPoint[]>();
  const dollar = await fedRelease("H10", ["JRXWTFB_N.M"], { from: `${FROM}-01`, units: "raw" });
  out.set("dollar_broad", dollar.get("JRXWTFB_N.M")!);
  await sleep(3000);
  const codes = { fed_funds: "RIFSPFF_N.M", t3m: "RIFLGFCM03_N.M", t2y: "RIFLGFCY02_N.M", t10y: "RIFLGFCY10_N.M", tips10y: "RIFLGFCY10_XII_N.M" };
  const rates = await fedRelease("H15", Object.values(codes), { from: `${FROM}-01`, units: "raw" });
  for (const [id, code] of Object.entries(codes)) out.set(id, rates.get(code)!);
  if ((out.get("t10y")?.length ?? 0) < 300) throw new Error("H.15 10-year yield is short");
  return out;
}

function meta(): Record<string, Omit<Fresh, "points">> {
  const chicago = (name: string, detail: string) => ({
    name,
    source: "Chicago Fed",
    sourceUrl: "https://www.chicagofed.org/research/data/nfci/current-data",
    detail: `${detail} Weekly, averaged by month. Zero is average conditions since 1971; positive is tighter than average.`,
    unit: "index, 0 = average",
    freq: "M" as const,
  });
  const h15 = (name: string, code: string, what: string) => ({
    name,
    source: "Federal Reserve",
    sourceUrl: fedReleasePage("H15"),
    detail: `H.15 selected interest rates, ${what}, monthly average (${code}).`,
    unit: "%",
    freq: "M" as const,
  });
  return {
    nfci: chicago("National Financial Conditions Index", "Chicago Fed NFCI: 105 measures of risk, credit and leverage in money, debt and equity markets and the banking system."),
    anfci: chicago("Adjusted NFCI", "Chicago Fed adjusted NFCI: the NFCI with the part explained by economic conditions and inflation removed."),
    nfci_risk: chicago("NFCI risk subindex", "Chicago Fed NFCI risk subindex: volatility and funding risk in the financial sector."),
    nfci_credit: chicago("NFCI credit subindex", "Chicago Fed NFCI credit subindex: credit conditions, including spreads and lending standards."),
    nfci_leverage: chicago("NFCI leverage subindex", "Chicago Fed NFCI leverage subindex: debt and equity measures of leverage."),
    vix: { name: "VIX", source: "Cboe", sourceUrl: "https://www.cboe.com/tradable_products/vix/vix_historical_data/", detail: "Cboe Volatility Index, daily close, averaged by month.", unit: "index", freq: "M" },
    spx: { name: "S&P 500", source: "Yahoo Finance", sourceUrl: "https://finance.yahoo.com/quote/%5EGSPC/", detail: "S&P 500 index, month-end close (the current month is the latest close).", unit: "index", freq: "M" },
    dollar_broad: { name: "Broad dollar index", source: "Federal Reserve", sourceUrl: fedReleasePage("H10"), detail: "H.10, nominal broad trade-weighted dollar index (goods and services, January 2006 = 100), monthly average (JRXWTFB_N.M).", unit: "index, Jan 2006 = 100", freq: "M" },
    fed_funds: h15("Effective fed funds rate", "RIFSPFF_N.M", "effective federal funds rate"),
    t3m: h15("3-month Treasury yield", "RIFLGFCM03_N.M", "3-month Treasury constant maturity"),
    t2y: h15("2-year Treasury yield", "RIFLGFCY02_N.M", "2-year Treasury constant maturity"),
    t10y: h15("10-year Treasury yield", "RIFLGFCY10_N.M", "10-year Treasury constant maturity"),
    tips10y: h15("10-year real yield", "RIFLGFCY10_XII_N.M", "10-year inflation-indexed Treasury constant maturity"),
  };
}

async function main(): Promise<void> {
  const prev = readSnapshot(OUT);
  const META = meta();
  const fresh = new Map<string, Fresh>();
  const failures = new Map<string, string>();
  const put = (id: string, points: SeriesPoint[]) => {
    if (META[id]) fresh.set(id, { ...META[id], points: cleanPoints(points) });
  };
  const [nfci, vix, spx, fed] = await Promise.all([
    settle("nfci", fetchNfci),
    settle("vix", fetchVix),
    settle("spx", fetchSpx),
    settle("fed", fetchFed),
  ]);
  if (nfci.ok) for (const [id, points] of nfci.value) put(id, points);
  else for (const id of ["nfci", "anfci", "nfci_risk", "nfci_credit", "nfci_leverage"]) failures.set(id, nfci.error);
  if (vix.ok) put("vix", vix.value);
  else failures.set("vix", vix.error);
  if (spx.ok) put("spx", spx.value);
  else failures.set("spx", spx.error);
  if (fed.ok) for (const [id, points] of fed.value) put(id, points);
  else for (const id of ["dollar_broad", "fed_funds", "t3m", "t2y", "t10y", "tips10y"]) failures.set(id, fed.error);

  const expected = Object.keys(META);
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
