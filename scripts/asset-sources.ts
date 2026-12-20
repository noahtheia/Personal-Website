// Investable assets for the return series in data/macro-assets.json, and the
// readers behind scripts/fetch-macro-assets.ts. Each asset is an exchange-traded
// fund, carried back before its launch by an older index fund or index that
// tracks the same market, so the history reaches the 1980s or 1990s.

import { chainSplice, type Monthly, type SeriesPoint } from "../lib/macro-series.ts";

export type AssetSource = {
  id: string;
  name: string;
  /** Yahoo Finance symbols, the fund itself first, then the series that extend it back, newest first. */
  tickers: string[];
  detail: string;
};

export const ASSETS: AssetSource[] = [
  { id: "us_stocks", name: "US stocks", tickers: ["SPY", "VFINX"], detail: "S&P 500: SPDR S&P 500 ETF Trust (SPY) from 1993, Vanguard 500 Index Fund (VFINX) before." },
  { id: "us_small", name: "US small caps", tickers: ["IWM", "NAESX"], detail: "iShares Russell 2000 ETF (IWM) from 2000, Vanguard Small-Cap Index Fund (NAESX) before." },
  { id: "intl_stocks", name: "Developed ex-US stocks", tickers: ["EFA", "VTMGX"], detail: "iShares MSCI EAFE ETF (EFA) from 2001, Vanguard Developed Markets Index Fund (VTMGX) before." },
  { id: "em_stocks", name: "Emerging market stocks", tickers: ["EEM", "VEIEX"], detail: "iShares MSCI Emerging Markets ETF (EEM) from 2003, Vanguard Emerging Markets Stock Index Fund (VEIEX) before." },
  { id: "treasuries_long", name: "Long Treasuries", tickers: ["TLT", "VUSTX"], detail: "iShares 20+ Year Treasury Bond ETF (TLT) from 2002, Vanguard Long-Term Treasury Fund (VUSTX) before." },
  { id: "treasuries_mid", name: "7–10 year Treasuries", tickers: ["IEF", "VFITX"], detail: "iShares 7-10 Year Treasury Bond ETF (IEF) from 2002, Vanguard Intermediate-Term Treasury Fund (VFITX) before." },
  { id: "tips", name: "TIPS", tickers: ["TIP", "VIPSX"], detail: "iShares TIPS Bond ETF (TIP) from 2003, Vanguard Inflation-Protected Securities Fund (VIPSX) before." },
  { id: "ig_credit", name: "Investment-grade credit", tickers: ["LQD", "VWESX"], detail: "iShares iBoxx $ Investment Grade Corporate Bond ETF (LQD) from 2002, Vanguard Long-Term Investment-Grade Fund (VWESX, longer duration) before." },
  { id: "hy_credit", name: "High-yield credit", tickers: ["HYG", "VWEHX"], detail: "iShares iBoxx $ High Yield Corporate Bond ETF (HYG) from 2007, Vanguard High-Yield Corporate Fund (VWEHX) before." },
  { id: "reits", name: "US REITs", tickers: ["VNQ", "VGSIX"], detail: "Vanguard Real Estate ETF (VNQ) from 2004, Vanguard Real Estate Index Fund (VGSIX) before." },
  // Yahoo's continuous gold future (GC=F) would reach back to 2000, but it skips 8 of the 51 months before GLD.
  { id: "gold", name: "Gold", tickers: ["GLD"], detail: "SPDR Gold Shares (GLD), from November 2004." },
  { id: "commodities", name: "Broad commodities", tickers: ["DBC", "^SPGSCI"], detail: "Invesco DB Commodity Index Tracking Fund (DBC) from 2006, the S&P GSCI before (a price index, without roll yield or interest on collateral)." },
  { id: "dollar", name: "US dollar", tickers: ["UUP", "DX-Y.NYB"], detail: "Invesco DB US Dollar Index Bullish Fund (UUP) from 2007, the ICE US Dollar Index (DXY, price only, without the interest-rate carry UUP earns) before." },
  { id: "bitcoin", name: "Bitcoin", tickers: ["BTC-USD"], detail: "Bitcoin in US dollars, from September 2014." },
];

export const YAHOO_PAGE = (ticker: string) => `https://finance.yahoo.com/quote/${encodeURIComponent(ticker)}/`;

type YahooChart = {
  chart: {
    result: {
      timestamp?: number[];
      indicators: { quote: { close: (number | null)[] }[]; adjclose?: { adjclose: (number | null)[] }[] };
    }[];
  };
};

/**
 * Month-end closes adjusted for dividends and splits from a Yahoo monthly chart
 * response ("YYYY-MM"); the close where there is no adjusted close (an index).
 * Yahoo adds the latest quote as an extra bar inside the current month, so the
 * last value of a month wins.
 */
export function parseYahooMonthly(body: YahooChart): SeriesPoint[] {
  const result = body.chart.result[0];
  const values = result.indicators.adjclose?.[0]?.adjclose ?? result.indicators.quote[0].close;
  const byMonth = new Map<string, number>();
  (result.timestamp ?? []).forEach((ts, i) => {
    const v = values[i];
    if (v == null || !Number.isFinite(v) || v <= 0) return;
    byMonth.set(new Date(ts * 1000).toISOString().slice(0, 7), v);
  });
  return [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

/** The first series carried back by each later one in turn, each rescaled to meet the series built so far. */
export function spliceBack(parts: SeriesPoint[][]): SeriesPoint[] {
  let out: Monthly = new Map(parts[0] ?? []);
  for (const older of parts.slice(1)) out = chainSplice(out, new Map(older));
  return [...out.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}
