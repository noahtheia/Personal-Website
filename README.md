# Trader Noah

Personal site. Analytics has a sidebar of sections: Macro (`/analytics/macro`) and Gold (`/analytics/gold`); `/analytics` redirects to Macro. Macro includes a global inflation heatmap rendered from a committed snapshot, not a live request.

## Inflation snapshot

`data/inflation.json` holds monthly headline CPI year-over-year for 16 markets, daily US breakevens, and (after fetch) US CPI contribution indexes. The page at `/analytics/macro` reads that file. Quarterly averages and z-scores are computed in `lib/inflation-stats.ts`.

December CPI-U relative-importance weights for the contributors panel live in `data/cpi-relative-importance.json` (update manually when BLS publishes a new December table; automated BLS RI pages often block bots).

Refresh it locally:

```bash
npm run inflation:fetch
npm run inflation:fetch-cpi
npm test
```

The fetch script keeps the previous series for any market whose source fails. It rewrites the file only with new numbers; `generatedAt` stays put when nothing moved. GitHub Actions (`.github/workflows/update-inflation.yml`) runs the same script daily and commits `data/inflation.json` when it changed.

No API key is required. Optional keys, also listed in `.env.example`:

| Variable | What it does |
| --- | --- |
| `BLS_API_KEY` | Lets the US CPI request cover 20 years at a time. Without it, the script uses the public BLS API in 10-year chunks. |
| `FRED_API_KEY` | Used when FRED's keyless CSV (`fredgraph.csv?id=T5YIE`) does not respond. Without either, breakevens are Treasury constant-maturity nominal yields minus TIPS real yields, which are the inputs to FRED `T5YIE`, `T10YIE`, and `T5YIFR`. |

Set the same names as repository secrets if you want Actions to use them, and in the Vercel project only if a runtime ever needs them. The deployed site does not call these APIs; it serves the committed JSON.

## Gold reserves snapshot

`data/gold-reserves.json` holds month-end official gold holdings, in tonnes, for every reporter in the IMF's International Liquidity dataset (indicator `RGV_REVS`, gold reserves in fine troy ounces, converted at 32,150.7466 oz per tonne), from 2010. The BIS and IMF are left out. The page at `/analytics/gold` reads that file; total and per-bank holdings, monthly flows, reporting coverage, and the heatmap are computed in `lib/gold-flows.ts`.

```bash
npm run gold:fetch
npm test
```

The IMF API is keyless. If the request fails or the response looks wrong (too few reporters, or a stale series for the US, China, Germany or India), the previous file stays. The file is rewritten only when a number changed. The same daily workflow runs it after the inflation fetch, and either fetch failing does not block the other one's commit.

The holdings total starts in January 2013, the first month Uzbekistan reports, and counts a bank that has not filed a month at its last reported holdings. Flows are changes in reported holdings, so they include swaps, deposits and reclassifications and miss unreported buying. Recent months are incomplete until slower reporters file; the chart marks a month partial until reporters cover 90% of typical gross flows.

Data: International Monetary Fund, International Liquidity (IL). IMF data may be reused with attribution; commercial reuse needs the IMF's permission.
