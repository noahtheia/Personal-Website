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
