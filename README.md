# Trader Noah

Personal site. Analytics has a sidebar of sections: Macro (`/analytics/macro` for the overview of eight macro indexes, then `/analytics/macro/growth`, `/analytics/macro/labor`, `/analytics/macro/consumer`, `/analytics/macro/housing`, `/analytics/macro/inflation`, `/analytics/macro/liquidity`, `/analytics/macro/financial-conditions` and `/analytics/macro/fiscal`, `/analytics/macro/signals` for the pre-registered Signals engine (takeaways, then `/regime`, `/pricing`, `/assets` with one page per asset, and `/method` under it), the signal pages `/analytics/macro/recession`, `/analytics/macro/policy`, `/analytics/macro/commodities` and `/analytics/macro/valuation`, and `/analytics/macro/data` for data status; the sidebar lists only the overview and Signals, and the overview links to the rest), Gold (`/analytics/gold` for central banks, `/analytics/gold/miners` for the miners comps sheet, `/analytics/gold/market` for market analytics, `/analytics/gold/drivers` for gold against its macro drivers, `/analytics/gold/management` for management scores) and NAV trackers (`/analytics/nav`, one page per fund at `/analytics/nav/<slug>`, plus RVII's return model at `/analytics/nav/rvii/returns`); `/analytics` redirects to Macro. Every chart is rendered from a committed snapshot, not a live request.

```bash
npm run dev
npm test
npm run lint
```

`npm run lint` is ESLint 9 with Next.js's core-web-vitals and TypeScript rules (`eslint.config.mjs`); `next lint` is deprecated in Next 15.5 and asks to be set up interactively.

## Inflation snapshot

`data/inflation.json` holds monthly headline CPI year-over-year for 16 markets, daily US breakevens, and (after fetch) US CPI contribution indexes. The inflation page (`/analytics/macro/inflation`) reads that file; the labor and liquidity pages read its unemployment and policy-rate blocks. Quarterly averages and z-scores are computed in `lib/inflation-stats.ts`.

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

## Macro trackers and indexes

Six more snapshots feed the macro pages:

- `data/macro-us.json` (`npm run macro:us`, `scripts/fetch-macro-us.ts`): 38 US series, from 1960 where the source goes back that far. BLS payrolls, unemployment and underemployment, participation, prime-age employment, hours, earnings and aggregate weekly hours (all private employees from 2006, and production and nonsupervisory workers from 1964 to extend them back), temporary help, JOLTS openings, quits, hires and layoffs, CPI detail (core, services less shelter, core goods, shelter, OER, rent), PPI and import prices; Census housing starts, permits, new home sales, homes for sale and months' supply (the `*_cust.xlsx` history files); the FHFA purchase-only house price index; Freddie Mac 30- and 15-year mortgage rates; University of Michigan 1-year and 5-to-10-year inflation expectations.
- `data/macro-global.json` (`npm run macro:global`, `scripts/fetch-macro-global.ts`): BIS central bank total assets in US dollars (34 central banks), BIS residential property prices (nominal and real, 15 markets) and private non-financial credit (15 markets); Fed H.4.1 total assets, Treasury General Account and reverse repos, H.6 M2 and H.8 bank credit; ECB euro-area M2 and euro reference rates; Bank of Japan M2; Bank of England M4.
- `data/macro-activity.json` (`npm run macro:activity`, `scripts/fetch-macro-activity.ts`): Fed G.17 industrial production and capacity utilization, G.19 consumer credit and bank delinquency rates; BEA real and nominal GDP and domestic nonfinancial corporate profits (quarterly), real disposable income, real income excluding transfers, the saving rate and real consumer spending (monthly), real private residential investment (a quantity index, from 1947), and federal receipts, expenditures, net borrowing and interest (quarterly), read from the NIPA "Survey" workbooks (real consumer spending before 2007 is table 2.6 spending deflated by the PCE price index implied by disposable income, which matches table 2.8.6 to seven digits where they overlap); the Philadelphia Fed's GDPplus, quarterly growth estimated from GDP and GDI together, latest vintage, and its Aruoba-Diebold-Scotti business conditions index (daily from 1960, stored as monthly averages; latest vintage, since the model re-estimates its whole history with each update); Census retail sales; the Chicago Fed National Activity Index; the Empire State and Philadelphia Fed manufacturing surveys; University of Michigan sentiment, current conditions and expectations; Monthly Treasury Statement receipts, outlays and deficit from the Fiscal Data API (from fiscal 2014); OECD composite leading indicators, business confidence and consumer confidence for 14 economies.
- `data/macro-markets.json` (`npm run macro:markets`, `scripts/fetch-macro-markets.ts`): the Chicago Fed NFCI, adjusted NFCI and its risk, credit and leverage subindexes; the Cboe VIX; S&P 500 month-end closes (Yahoo Finance: monthly bars from 1985, and the last daily close of each month before that); the Fed's H.10 broad dollar index and H.15 fed funds, 3-month, 2-year, 10-year and 10-year TIPS yields. Weekly and daily readings are stored as monthly averages, so the current month averages the days so far.
- `data/macro-signals.json` (`npm run macro:signals`, `scripts/fetch-macro-signals.ts`): for the signal pages. New York Fed recession probability from the yield curve, the curve spread and NBER recession months (`allmonth.xls`), the Laubach-Williams and Holston-Laubach-Williams neutral rates and output gap, the Global Supply Chain Pressure Index and the Adrian-Crump-Moench 10-year term premium; the Fed's Senior Loan Officer Survey and the Z.1 market value of nonfinancial corporate equity; the World Bank Pink Sheet's monthly commodity price indexes and 12 prices (the page is scraped for the current workbook link, which changes with each release). Four of these files are legacy `.xls`; `readXls` in `scripts/macro-common.ts` reads them without a dependency; its tests read two workbooks LibreOffice wrote (`scripts/fixtures/`, rebuilt by `python3 scripts/fixtures/make-readxls-fixture.py`), which cover shared strings that run across CONTINUE records, 16-bit text, RK, MULRK and NUMBER cells, numeric and text formula results, and a workbook small enough to sit in the compound file's mini stream.
- `data/macro-nowcast.json` (`npm run macro:nowcast`, `scripts/fetch-nowcast.ts`, readers in `scripts/nowcast-sources.ts`): GDP nowcasts for the growth page. The Atlanta Fed's GDPNow workbook (`GDPTrackingModelDataAndForecasts.xlsx`) has every update since July 2011 with the releases behind it (TrackingDeepArchives, TrackingArchives, and CurrentQtrEvolution for the quarter in progress) and BEA's advance estimate for each quarter (TrackRecord; its newest row has given the quarter's last day as the release day, so the archive's "Publication Date of Advance Estimate" is used instead). The New York Fed Staff Nowcast's chart-data download has each quarter's weekly estimates since the model's 2023 relaunch. The file holds each quarter's path from both models (`quarters`) plus three flat series for the indicator board and the data check: the estimate for the quarter being tracked on each update day, for each model, and the advance estimates. It also holds the Cleveland Fed's inflation nowcasts (`nowcast_month.json` behind its Inflation Nowcasting page, since 2013): month-over-month CPI, core CPI, PCE and core PCE, keeping each month's last estimate (for a published month, the one made just before the release).
- `data/macro-assets.json` (`npm run macro:assets`, `scripts/fetch-macro-assets.ts`, the asset list and readers in `scripts/asset-sources.ts`): monthly total-return series for 14 investable assets, each a Yahoo Finance month-end close adjusted for dividends and splits. US, small-cap, developed and emerging stocks, long and 7–10 year Treasuries, TIPS, investment-grade and high-yield credit, REITs, gold, broad commodities, the dollar and bitcoin. Each is an ETF carried back before its launch by an older index fund that tracks the same market (SPY by VFINX, TLT by VUSTX, HYG by VWEHX and so on), rescaled to meet it, so most reach 1985 to 1996. Commodities before DBC (2006) use the S&P GSCI price index, and the dollar before UUP (2007) the ICE dollar index, neither of which earns the carry the funds do. Gold starts with GLD in November 2004: Yahoo's continuous gold future would reach back to 2000 but skips 8 of the 51 months before it.

```bash
npm run macro:us
npm run macro:global
npm run macro:activity
npm run macro:markets
npm run macro:signals
npm run macro:nowcast
npm run macro:assets
npm run index:log
npm run data:check
npm test
```

All seven scripts are keyless (`BLS_API_KEY` widens the BLS request window, as for CPI). Histories run from 1960 where the source has them, for the index histories and the scorecard. The keyless BLS API serves 10 years and 25 series a request and 25 requests a day, so `fetch-macro-us.ts` asks for the last 10 years of every series (which picks up revisions) plus any older window a series' stored copy still lacks back to its start (`historyPlan` in `scripts/macro-common.ts`): one long backfill, then 2 requests a day. A series whose source fails keeps its previous points, and a refreshed series replaces the stored one only if it ends no earlier and keeps at least 80% of its length; each script exits non-zero if fewer than 70% of series refreshed (the nowcast script if none did, and a model whose workbook fails keeps its stored quarters). The daily workflow runs all seven, then `npm run index:log`, and commits whichever file changed.

### Data status

Because a failing source keeps its old points, a fetch can fail for days without the data visibly going missing; in December 2026 ten CPI markets failed this way for two weeks. Each snapshot's `failures` list therefore records `since`, the time of the first run in an unbroken streak of failures (`withSince` in `lib/data-status.ts`, used by `mergeSnapshot` and the CPI fetch). `npm run data:check` (`scripts/check-data.ts`) reads every macro snapshot and `data/inflation.json`, and sorts each series into:

- current: fetched cleanly, and its latest period ended within its source's usual lag (10 days for daily data, 21 for weekly, 100 for monthly, 160 for quarterly; BIS monthly 200 and quarterly 300, OECD monthly 150);
- late: fetched cleanly but older than that, usually a source that has not published yet;
- retrying: the latest fetch failed, for under three days;
- failing: the fetch has failed three days running.

The daily workflow runs the check after committing, writes the problems to the run summary, and fails the run if any series is failing. `/analytics/macro/data` shows the same table, re-rendered at most hourly. Unemployment months filled by carrying an earlier print forward do not count as new data. Each unemployment market's source failing is recorded on its own row (`unemployment.<id>`), and the market keeps its last series. Taiwan comes from DGBAS's SDMX query (key `12.1..M`: the table's empty second classification still needs its place). China comes from NBS's series on DBnomics, with any newer months read from NBS's English monthly "National Economy" releases, since DBnomics has stalled and gone down; it counts as failing only when both fail. Malaysia's data.gov.my query sorts newest first, so its row limit cannot cut off recent months.

What is not covered, and why: China's M2 (the PBoC and NBS block automated requests, and the IMF and DBnomics mirrors are empty or down), so broad money is G4 (US, euro area, Japan, UK) while China is still in central bank assets; US initial jobless claims (the Labor Department site refuses automated requests); anything only on FRED (its keyless CSV does not answer from CI, and its API needs a key); corporate bond spreads (the ICE BofA indexes are licensed and the Fed's H.15 dropped Moody's yields), so credit stress comes through the NFCI credit subindex; ISM surveys (licensed), so the regional Fed surveys and the Chicago Fed index stand in. Fed net liquidity uses total reverse repos (RESPPLLR_N.WW), which include foreign official accounts; the H.4.1 file also has the two parts (RESPPLLRD_N.WW, the overnight facility and other counterparties, and RESPPLLRF_N.WW, foreign official) if the measure is ever narrowed.

The Shiller CAPE is not used: the Yale workbook stopped updating in 2023 and its successor site refuses automated requests, so stock valuation uses the Z.1 equity value against GDP and against after-tax profits instead. There is no futures-implied policy path (fed funds futures are licensed); the 2-year Treasury yield less fed funds stands in.

Federal Reserve Board data (G.17, G.19, H.4.1, H.6, H.8, H.10, H.15, Z.1, the Senior Loan Officer Survey, and charge-offs and delinquencies) comes from the full-history XML file on each release's landing page, read by `fedRelease` in `scripts/macro-common.ts`. The Board is retiring its Data Download Program (packages end March 31, 2027; the pages go July 1, 2027) and keeps these files; its other suggested route, FRED's API, needs a key. The files are streamed and only the series asked for are kept, since some are large (Z.1's is over 600 MB unzipped).

Each pillar page (`lib/macro-pillars.ts`) shows a board of indicators and a composite index (`lib/macro-index.ts`):

1. Each indicator's latest reading is scored against its own prior 120 months (240 for growth and consumer, which read growth rates whose trend moves slowly; `indexWindow` in `lib/macro-pillars.ts`) with a robust z-score (median and 1.4826 × median absolute deviation, falling back to the standard deviation), needing 60 prior months (20 quarters for quarterly data), clipped at ±3. The indicator boards use the same window.
2. The score is signed so positive always means faster growth, a tighter labor market, stronger consumers, more housing activity, hotter prices, easier liquidity, easier financial conditions or more fiscal support.
3. The index is the weighted mean of the components with a reading that month, starting in 2010. Weights are equal except in growth, where industrial production, capacity utilization and the regional surveys get a third each and the two global surveys a half each, so manufacturing (about a tenth of output) is about a sixth of the index rather than half. Growth reads income, spending, industrial production and aggregate hours as the 3-month average against the 3 months before, annualized; housing adds the year-over-year change in permits and new home sales to their levels. A late component carries its last print for up to 3 months (6 for quarterly data); a month needs half the components; the index ends at the latest month at least half have printed.
4. Where a nowcast exists, it stands in for a component's months not yet published (`estimates` on a pillar def, `estimatedAfter` on an index component): real GDP growth in growth, from GDPNow's latest update made by each month's end (BEA's advance estimate once out; `nowcastGdpYoy` in `lib/nowcast.ts`), and CPI y/y, core CPI 3-month annualized and core PCE y/y in inflation, from the price level carried on by the Cleveland Fed's month-over-month nowcast (`extendByChange` in `lib/macro-series.ts`). The index panel marks those readings "est.", the boards still show published data, and estimates do not count toward the half the index needs to reach a month.
5. Global components are the median across markets of each market's own z-score (`medianZAcross`), so market membership changing from month to month does not move the reading.

`npm run index:scorecard` (`scripts/index-scorecard.ts`, `lib/index-scorecard.ts`) checks the indexes that have an outside measure of the same thing: each quarter's mean index reading against that quarter's real GDP and GDPplus growth (growth), real consumer spending growth (consumer) and the year-over-year change in real residential investment (housing), as r² since 1990, 2000 and 2012, leaving out 2020 Q1 to 2021 Q1. The overview shows the same table. Run it before and after changing a pillar's components or weights. The weights, windows and housing additions above raised growth's r² against GDPplus since 1990 from 0.42 to 0.55 (against GDP from 0.26 to 0.40), consumer's from 0.25 to 0.31 and housing's from 0.56 to 0.71; adding GDPNow and the ADS index took growth to 0.58 against GDPplus and 0.44 against GDP. Some inputs overlap their check (GDP and real spending in growth, real spending in consumer).

The scorecard uses today's data, so it cannot show what the indexes said at the time. A simulation that cut each component back by its usual publication lag, rebuilt GDP from the quarters BEA had published and the GDPNow updates made by each month's end, and kept each month-end's latest reading, put the 2016–2025 growth index (pandemic quarters left out) at r² 0.06 against GDP and 0.29 against GDPplus as it was, and 0.21 and 0.40 with the GDPNow fill and the two trackers. It flatters ADS a little, since only its latest vintage is kept. The same exercise for inflation cut the gap between each month's first reading and its value today (root mean square, 2014–2025) from 0.025 to 0.018 with the Cleveland Fed fill. Jobless claims made the growth fit worse and are left out.

`npm run index:log` (`scripts/log-index-readings.ts`, `lib/index-log.ts`) appends each index's latest month and value to `data/macro-index-log.json` whenever either changes; the daily workflow runs it after the fetches. The overview compares each month's first logged reading with its value now once three months have moved past their first reading. The log holds only readings the site showed and starts on 20 December 2026; it is not backfilled.

Central bank, G4 money and net liquidity aggregates are in `lib/liquidity.ts`; the BIS house price and credit heatmaps in `lib/quarterly-heatmap.ts`; chart view models in `lib/macro-views.ts`. The overview draws the eight indexes as small multiples on one scale (eight hues cannot share one chart and stay distinguishable), places each month on a growth-versus-inflation grid (`lib/macro-regime.ts`), and lists what moved each index in its latest month (`moveDrivers` in `lib/macro-index.ts`: each component's score change times its share of the index weight).

The growth page's nowcast figures come from `lib/nowcast.ts`: the latest estimate from each model for the earliest quarter without an advance estimate, every update that quarter, and each model's miss against the advance estimate. A model's final nowcast is its last update for the quarter, which matches what each bank publishes as its final: GDPNow's the day before the advance estimate, the New York Fed's in the same week (sometimes the day after). GDPNow is in the growth index twice over: as a component (its month-end estimate for the quarter it was tracking, scored from 2011) and as the stand-in for GDP until BEA publishes. The New York Fed's nowcast sits on the board for context; its history starts in late 2022, too short to score.

The Signals pages are the front end of a pre-registered regime engine (`lib/regime/`; the design, every choice where the specification is silent and the lead's decisions are in `lib/regime/ENGINE.md`). The rules are frozen in `lib/regime/config-v1.json` and hashed byte for byte; every output carries the hash, and the build refuses to run if the file was edited.

- `/analytics/macro/signals`: the takeaways (the verdict, at most a few asset calls, the Watch list, and what changed since last month).
- `/analytics/macro/signals/regime`: the current state (14 coordinates in six blocks), the eight named regimes as calibrated probabilities, the closest past states and the recession and inflation odds.
- `/analytics/macro/signals/pricing`: markets vs data, three readouts (growth, inflation, policy) of what market prices add to a data-only forecast. A badge only, never an input to the asset scores.
- `/analytics/macro/signals/assets` and `/analytics/macro/signals/assets/<asset>`: each asset's score, grade and evidence (out-of-sample tests, placebo distribution, past spells, how its return series is built, and its live record).
- `/analytics/macro/signals/method`: the configuration in plain English, the specification-search penalty, the test families and bars, the placebo, the null-size calibration, power, data depth, splices, the variant log and the live log.

The old pages redirect: `/analytics/macro/markets` to `/signals/pricing`, `/analytics/macro/track-record` to `/signals/assets` and `/analytics/macro/analogs` to `/signals/regime`.

The pages read four committed files through `lib/regime/view.ts`, each validated with `lib/regime/schema.ts`: `data/regime-now.json` (this month), `data/regime-history.json` (the monthly series behind the charts), `data/regime-record.json` (the walk-forward and live evidence) and the append-only `data/regime-log.json` (one entry per official month from December 2026, never edited). `REGIME_FIXTURE=calls|no-call|no-edge npm run dev` shows the synthetic fixtures in `scripts/fixtures/regime/` instead (`npm run regime:fixtures` rebuilds them).


### First results

The engine was unblinded once, on 2026-12-21 (New York time), under config 1.2.0. The null-size calibration was committed first (`data/regime-calibration.json`). It ran 717 noise datasets with 539 placebo draws each. On those datasets the system gate opened 2.2% of the time, within the 7.5% limit (design level 1%). One gated test is oversize: the macro-momentum rung, at 7.7%, so it cannot pass. The rest are within the limit.

The results below are walk-forward from 1972, at decision month 2026-11:

- **Price trend is the only signal in use.** Rung 1 beats every one of its 539 placebo draws, with rank IC 0.056 and Holm-adjusted p 0.037 after the ×5 search penalty, positive in both halves of the sample. Its p sits at the placebo floor, and the calibration found that floor values turn up on noise about 4 times as often as their face value. So trend passes under the frozen rules but still needs confirmation on data the design never saw.
- **The other layers add nothing.**
  - Valuation adds nothing that clears the bar beyond trend (rung 3, Holm p 0.53), and neither does regime context (rung 4).
  - Macro momentum is not counted because it is oversize; its IC was 0.003 in any case.
- **No asset clears a call bar.** Two are on Watch, both pointing underweight for the next 12 months:
  - 7–10y Treasuries: the one-month test beats every placebo, but the false-discovery q is 0.102 after the search penalty, above the 0.10 bar. That is the lowest q a single asset can reach until the placebo window grows in September 2027.
  - Gold: placebo 92nd percentile.
- **The evidence as a whole is more than noise, but no single asset's is enough.** Nine of the 31 tests beat 95% of their placebos, against about 1.6 expected by chance (0–6 in 90% of placebo runs). None survives the corrections for testing many things at once and for the design search.
- **The live record starts with December 2026.** Its first entry is written in early January 2027. Strong grades need 36 live months.

A real build after the unblinded run reproduces the record, history and log byte for byte. Only wording in `regime-now.json` changes with page-text edits.

```bash
npm run regime:fetch      # raw inputs into .cache/regime (git-ignored); FRED and ALFRED need FRED_API_KEY
npm run regime:build      # blind by default; real mode only with --unblind or a committed record with a real unblindedAt and the current config hash
npm run regime:calibrate  # the null-size check on synthetic data, about an hour; writes data/regime-calibration.json
```

`npm run regime:fetch` (`scripts/fetch-regime-inputs.ts`) caches FRED and ALFRED vintages, the Ken French library, Goyal, AQR, Shiller, the Bank of England gold price and Yahoo prices. Without `FRED_API_KEY` FRED and ALFRED are skipped and the official month is held (fail closed). Raw third-party data never leave `.cache/regime`; only derived statistics are committed. The owner reported AQR's and FRED's consent to this use on 2026-12-22. On 2026-12-22, asked whether AQR's consent extends to AQR's other datasets including publishing derived statistics, and whether to seek permission for or replace the third-party series v1 reads through FRED, the owner answered "yes, use all datasets from aqr and fred". FRED's consent is read as covering FRED's own content (the owner did not contradict this reading). It cannot license series that FRED redistributes for other owners, such as the Moody's yields; those are used on the owner's decision, not under a licence from their owners, and only derived statistics are published. (The real-time Sahm rule indicator SAHMREALTIME, once listed here among them, is marked public domain, citation requested, on FRED.) The OECD series v2 reads through FRED (amendment A24) are used under the OECD's terms. This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.

`npm run regime:build` (`scripts/build-regime.ts`) advances the official month only when every core input is through it, and otherwise rewrites `regime-now.json` as held. It skips when nothing changed. A blind build (the default until a record with a real `unblindedAt` and the current config hash is committed) runs on transformed returns and writes only to `.cache/regime/blind/`, so nothing from before unblinding reaches the committed files; its log shows timings, data health and paths only. A real build writes the four `data/regime-*.json` files after checking schemas, cross-file consistency, the append-only log and that no published series reproduces a cached return.

`npm run regime:calibrate` (`scripts/regime-calibrate.ts`) runs the whole pipeline on at least 500 synthetic datasets with no true predictability, at the production placebo density, and writes `data/regime-calibration.json` (synthetic data only). The lead runs it locally and commits the file; CI never runs it. Run rule: the full calibration runs once, at the configured size, and its result stands for this version (no re-run with other seeds or sizes). Its consequences match the scope of what failed. Nothing is graded only when the check as a whole fails: the file is missing, stale (another config or method), too small, run at another draw density, a gated test was never exercised, or the system gate opened on more than 7.5% of the noise datasets; that gives the verdict "no demonstrated edge", and in real mode a missing or unreadable file stops the build with nothing written and exit 1. A single test that passes more than 7.5% of the time on pure noise is "oversize": an oversize ladder rung cannot pass, and an oversize asset is capped at Watch with the flag "calibration oversize". Neither can help another test pass: the corrections for testing several things at once still count it, but as if it had found nothing. Everything else is graded as usual. `--smoke` and other scratch runs write only with `--out=PATH`.

The daily workflow runs `regime:fetch` and `regime:build`, and commits the regime files when the build wrote them.

The single-topic signal pages, linked from the Signals page, are built in `lib/macro-signals.ts`:

- Recession risk: six warning lights (yield-curve probability, the Sahm rule, the Chicago Fed index, banks tightening business lending, the OECD leading indicator, and how many of payrolls, real income less transfers, real spending and industrial production are falling). Watch and warning levels are set by hand from how each behaved before past recessions, not fitted.
- Policy stance: the real fed funds rate (less core PCE inflation) against the average of the two New York Fed neutral-rate estimates, a Taylor (1993) rule with a moving r*, and the 2-year yield less fed funds.
- Commodities: a commodity pressure index built like the pillars, from the year-over-year change in the World Bank energy, food, metals and fertilizer indexes and the supply chain pressure index.
- Valuation: each measure's percentile in its own history (equity value to GDP and to profits, the profit yield less the real 10-year yield, the real yield, the term premium, real house prices and price to rent, and oil and gold in today's dollars), averaged by asset class.

## Signals v2 research lab

v2 is a separate research track that looks for signals across eleven asset panels. Its rules were committed before any data was mined, in `research/v2/PROTOCOL.md`. The first trials are declared in `research/v2/grid-1.json`, and the second grid (four panels added by amendments A17–A20) in `research/v2/grid-2.json`. v1 (`lib/regime/`) stays frozen.

The exploration runs are written up in `research/v2/EXPLORATION.md` (the first, 70 trials) and `research/v2/EXPLORATION-2.md` (the second, 48 more on four new panels). Both are exploratory.
- **First run:** relative value within panels beat its noise test (p = 0.042), with commodity 60–12-month reversal and US factor momentum at 3 months on the short list.
- **Second run:** the relative family's noise test now covers all 110 of its trials, and its p rose to 0.177, above the 0.10 bar. So by the protocol's rule no relative trial is short-listed, though emerging-market carry and momentum, anomaly momentum and single-commodity reversal show the strongest results so far.
- **Short list by rule:** 12-month trend on US anomaly portfolios, provisional until Stage 2. The owner chose to add a post hoc studentised step-down for the relative family (amendment A21), corrected before its run by A23: its level is calibrated on null panels first, it admits only trials on panels with held-out members, and an entry it admits has its Stage 3 p doubled. Run once on 2026-12-23 at the calibrated level of 0.10, it gave a family p of 0.037 and admitted seven trials. Two join the short list, labelled post hoc: anomaly momentum (P9, 12 months, Brier skill +1.07% at 3 months) and single-commodity reversal (P8, +0.64%). Section 4's p, 0.177, stays the pre-registered result.

Nothing is confirmed until the Stage 3 run on held-out data.

- **Panels:**
  - P1 developed-country equities (every country in the Ken French country file, each from its first month), P2 US industries and P7 US equity factors (Ken French Data Library);
  - P3 G10 currencies with carry (Fed H.10 spot rates; short rates from the OECD and central banks);
  - P4 10-year government bonds of the US, Germany, the UK, Japan, Australia and Switzerland (the Fed's GSW 10-year par yield for the US; Bundesbank, Bank of England, Japan's Ministry of Finance, RBA and SNB). The UK's Bank of England zero-coupon yield is continuously compounded, so it is converted to an annual-effective yield, expm1(y), before the bond return, carry and yield inputs (protocol amendment A13). The other yields are used as published, and the P4 basis text states each one's convention. Treating the zero-coupon yields (UK, Switzerland) as par yields is an approximation. Canada was dropped: its benchmark yield is CanDeal data, whose terms forbid reuse, so it is no longer fetched;
  - P5 the US Treasury curve (Fed GSW zero-coupon yields, less the Ken French one-month T-bill return);
  - P6 commodity groups (World Bank Pink Sheet).
  - Added after the first run (amendment A17), each with its own member holdout:
    - P8 single commodities: one Pink Sheet price series for each of the 40 commodities the World Bank's indices weight;
    - P9 US anomaly long-short portfolios (Open Source Asset Pricing), every predictor except the six closest to P7's factors (Size, BM, BMdec, Mom12m, OperProf, AssetGrowth), whose returns are used as published;
    - P10 emerging and pre-euro currencies against the US dollar, with policy-rate carry (BIS), traded only in months the member passes amendment A19's eligibility rule (policy rate at most 50%, not effectively pegged);
    - P11 country value factors, High minus Low book-to-market in each P1 country (Ken French), which holds out exactly P1's held-out countries.
  - FX value (amendment A18) is minus the 5-year change in the BIS real effective exchange rate, lagged one month, for P3 and P10.
- **Short rates:**
  - The UK's 1975-85 rate is the Bank of England's 3-month Treasury bill discount rate d, converted to a money-market yield y = d / (1 − d·91/365).
  - Switzerland's rate starts in 1992-01 with the SNB's 3-month Swiss government money-market rate (EG3M), then switches to the OECD rate. CHF LIBOR is not used: it is outside-source data whose reuse rights the SNB leaves to the user (protocol amendment A14). So the Swiss franc in P3 and Switzerland's bond returns in P4 start in 1992.
  - Wherever a country's 3-month rate switches source (UK, Japan, Switzerland, Germany's move to the euro-area rate, US gaps filled by the GSW curve), the P3 and P4 basis text lists the switch and the two sources' gap over every month both publish from 1964-01: mean, mean absolute and maximum absolute difference, in percentage points. `node --experimental-strip-types scripts/v2/sources/rates.ts --cached` prints all but the US one from the cache.
- **Data and licences:**
  - Downloads come from primary publishers only. v2's panels use no FRED or AQR data, because their standard terms forbid caching or republishing without consent. The owner reported consent from both on 2026-12-22 (protocol amendment A22); a v2 dataset from either would be declared by a later amendment, with its terms and holdout, before any of its returns is read.
  - Raw files stay in the git-ignored `.cache/v2/`. `research/v2/manifest.json` records each file's URL, licence terms, retrieval time and SHA-256, and holds no data.
  - The manifest is append-only. A fetch adds an entry when a file's bytes change, or when the same bytes are fetched under new licence terms or from a new URL, so the newest entry always records the terms the code states; otherwise it updates that entry's `lastSeenAt`. `v2:explore` refuses to run if a file's recorded terms differ from the code's, or if the entry that records them is not committed. Three sources change bytes on every request without changing their data, so every fetch adds an entry for them: the Bank of Japan's API (its JSON carries the response time) and the Fed's two H.10 history pages (per-request page tokens).
  - The site is non-commercial, keeps raw files out of the repository, and publishes derived statistics only, each with its source's credit. The terms recorded for each source, and the credit it asks for:

| Source | Used for | Terms | Credit |
| --- | --- | --- | --- |
| Federal Reserve Board (H.10, GSW) | P3 spot, P4 US yield, P5 | Public domain unless otherwise indicated | Board of Governors of the Federal Reserve System |
| Ken French Data Library | P1, P2, P7, P11, the risk-free rate | Summary statistics, charts and figures only; no redistribution in any form; permission can be withdrawn | Kenneth R. French Data Library |
| OECD (financial market statistics) | short rates; CA, NZ, NO, SE, DK long rates (not in P4) | CC BY 4.0 (OECD terms and conditions) | OECD |
| World Bank (Pink Sheet) | P6, P8 | CC BY 4.0 (dataset terms); the Commodity Markets page, read only for the workbook link, is under the website terms (non-commercial use with attribution) | World Bank Commodity Price Data (The Pink Sheet) |
| Bank of England | UK yield and short rates | UK Open Government Licence v3.0 | Bank of England; SONIA data licensed under the Open Government Licence v3.0 and copyright the Governor and Company of the Bank of England |
| Deutsche Bundesbank | German yield | Terms of Use for the reuse of ESCB statistics: free reuse, commercial or not, if the source is quoted and the statistics (with their metadata) are not modified; third-party data need the originator's permission. The BBSIS 10-year par yield is used on that basis, and only derived statistics are published; the series itself is not republished (protocol amendment A15, correcting A11's "no explicit licence") | Source: Deutsche Bundesbank |
| Ministry of Finance, Japan | Japanese yield | Public Data License 1.0 | Source: Ministry of Finance, Japan |
| Reserve Bank of Australia | Australian yield | CC BY 4.0, third-party material excepted | Source: Reserve Bank of Australia |
| Swiss National Bank | Swiss yield and short rate | Non-commercial use with reference to the source. Only the 3-month Swiss government money-market rate (EG3M) is requested from the money-market table; its CHF LIBOR series (outside-source data from ICE Benchmark Administration, whose reuse rights the SNB leaves to the user) is not used (protocol amendment A14) | Source: Swiss National Bank |
| Bank of Japan | Japanese short rates | Reproduction with credit to the Bank of Japan; commercial use needs permission | Source: Bank of Japan |
| Bank for International Settlements (WS_XRU, WS_CBPOL, WS_EER) | P10, FX value for P3 and P10 | BIS terms of permitted use of BIS statistics: unrestricted use if the BIS is cited as the source, no misleading use (such as implying endorsement), no extra charge in a commercial product; the exchange-rate and policy-rate documentation also asks that the national source be quoted | Source: BIS (and the national sources the BIS lists per economy) |
| Open Source Asset Pricing (Chen and Zimmermann) | P9 | CC BY 4.0 (dataset card); please cite the paper | Chen, A. Y. and T. Zimmermann (2022), "Open Source Cross-Sectional Asset Pricing", Critical Finance Review 11(2), 207–264 |

- **Holdouts:**
  - Held-out members of P1, P2, P3 and P8–P11 (SHA-256 rule; the lists are in `research/v2/holdout.json`, P8–P11's recorded by `v2:fetch` the first time their member ids are read) and every return before 1964-01 are never read in exploration. Some exploration data still echo held-out members of other panels. P6's group indices average P8's members, P1's US-dollar returns contain currency returns held out in P3 or P10, Deutsche Mark-bloc currencies moved together, P2's mining and oil industries move with P8's commodities, and a real effective exchange rate (FX value) averages rates against held-out trading partners. The protocol (amendments A17 and A18) lists the known cases, and the Stage 3 report states, beside each result, which of the held-out members it rests on have such counterparts.
  - `lib/v2/quarantine.ts` enforces this. The lab's loader (`loadExplorePanels` in `lib/v2/panels/index.ts`) also applies each panel's exploration window.
  - Confirm mode is refused until a frozen `config-v2.json` exists.
- **Search accounting:**
  - Every evaluated trial is appended to `research/v2/trials.jsonl`, an append-only, hash-chained ledger, before the next one runs.
  - Each family's reality check (White 2000, forward circular-shift draws) goes to `research/v2/families.jsonl`.
  - `research/v2/exploration.json` (the first grid) and `research/v2/exploration-2.json` (the second) hold derived statistics only: Brier skill, log skill, rank IC, reliability tables, net Sharpe, deflated Sharpe, trial counts, quarantine digests, each panel's basis text (with the measured short-rate splices) and the manifest hashes and recorded terms of the files used.
  - Its short list by rule never includes a family D trial: the protocol reports family D but does not confirm it.
  - A family B entry on the short list is marked provisional, with a note quoting protocol amendment A12: family B's reality-check p is uncalibrated until Stage 2, and the entry becomes binding only if the Stage 2 null-size calibration supports its p.

```bash
NODE_USE_ENV_PROXY=1 npm run v2:fetch    # download every raw file into .cache/v2 (sequential, polite); add -- --cached to only summarise the cache
npm run v2:panels                        # shapes of the explore-mode panels (counts, months, missing values); no statistics
npm run v2:explore -- --dry-run          # check the grid, commit state, ledger and panels, then run the pipeline on synthetic panels
npm run v2:explore                       # the exploration run (once per grid, by the lead); -- --grid research/v2/grid-2.json for the second
```

`NODE_USE_ENV_PROXY=1` is needed only behind a proxy. `v2:explore` refuses to run unless the protocol, the grid, the quarantine rule, the holdout record and the lab's code are committed and unchanged from `HEAD`. It also refuses if the working ledger is not the committed one with lines appended, or if any grid trial is already in the ledger. `--resume` continues after a crash; `--rerun "<reason>"` repeats a run, and the reason is recorded.

**All v2 results are exploratory** until the short list is frozen (Stage 2) and confirmed once on the holdouts (Stage 3).

## Gold reserves snapshot

`data/gold-reserves.json` holds month-end official gold holdings, in tonnes, for every reporter in the IMF's International Liquidity dataset (indicator `RGV_REVS`, gold reserves in fine troy ounces, converted at 32,150.7466 oz per tonne), from 2010. The BIS and IMF are left out. The page at `/analytics/gold` reads that file; total and per-bank holdings, monthly flows, reporting coverage, and the heatmap are computed in `lib/gold-flows.ts`.

```bash
npm run gold:fetch
npm test
```

The IMF API is keyless. If the request fails or the response looks wrong (too few reporters, or a stale series for the US, China, Germany or India), the previous file stays. The file is rewritten only when a number changed. The same daily workflow runs it after the inflation fetch, and either fetch failing does not block the other one's commit.

The holdings total starts in January 2013, the first month Uzbekistan reports, and counts a bank that has not filed a month at its last reported holdings. Flows are changes in reported holdings, so they include swaps, deposits and reclassifications and miss unreported buying. Recent months are incomplete until slower reporters file; the chart marks a month partial until reporters cover 90% of typical gross flows.

Data: International Monetary Fund, International Liquidity (IL). IMF data may be reused with attribution; commercial reuse needs the IMF's permission.

### Gold and its macro drivers

`/analytics/gold/drivers` (`lib/gold-drivers.ts`) reads the macro snapshots and the gold reserves file; it fetches nothing of its own. Gold is the World Bank's monthly average; the drivers are the 10-year TIPS yield (H.15), the broad dollar (H.10) and 10-year breakeven inflation (the nominal 10-year yield less the TIPS yield). Two fits, both over February 2006 to December 2021, before the relationship broke:

- monthly gold log returns on the monthly changes in the three drivers (OLS with an intercept). Each year's change is split into each driver's changes times its sensitivity, the intercept (the trend) and the rest (not explained), scaled so the parts add up to the simple percent change.
- the log of gold in today's dollars (deflated by CPI, with the missing October 2025 print bridged) on the level of the real yield, for the price that relationship implies and gold's premium over it.

The page also shows 36-month rolling correlations of gold with each driver, and central bank net purchases reported to the IMF over 12 months next to the premium. Reported purchases miss unreported buying, so the page treats them as context, not cause.

## Gold miners comps

`/analytics/gold/miners` is a comps table of gold miners and gold royalty and streaming companies listed on US exchanges, the TSX and the TSX Venture, filterable by tier and by exchange. Each company has a profile at `/analytics/gold/miners/<slug>` with three tabs: Overview, Model (a per-mine net asset value you can rerun at another gold price, discount rate or cost growth) and Management.

- `data/gold-miners.json` holds the research: business, thesis, risks, catalysts, 2025 results and 2026 guidance, reserves, balance sheet, management, and for each mine its stage, ownership, country and a yearly production, AISC and build-capital profile, each with sources. It was researched by hand from company filings and mining press, dated in `researchedAt`, and is not refreshed automatically. Where a figure is judgment rather than disclosed, the mine's `basis` or `notes` says so. Coverage: every gold-focused company on NYSE, NYSE American and Nasdaq whatever its size, every TSX and TSX Venture gold company worth more than C$200M at the December 2026 screen, and those between C$100M and C$200M researched so far (from TMX's listed-issuer file, Yahoo prices and share counts, cross-checked against Yahoo's screener of current listings so that 2026 listings and renamed companies are caught). "Gold-focused" means gold is the largest single metal by value (by revenue for producers, by contained value at spot for developers), so Sibanye-Stillwater qualifies: gold is its biggest single metal even though platinum-group metals together outweigh it. For it, as for Pan American's silver projects, the non-gold businesses are valued as other assets, so its cash flow yields cover the gold mines only. Explorers with a resource but no study carry a conceptual, judgment-only production profile risked at 20% (the Resource stage); a discovery with no resource has no profile, so its NAV and cash flow yields are left empty. Enterprise value per resource ounce (measured, indicated and inferred, reserves included) is the yardstick that works for all of them.
- `data/gold-miner-prices.json` holds the gold price (COMEX front month, `GC=F`), each company's last share price, and the FX rates used to put them in US dollars, from Yahoo Finance's chart endpoint. A symbol that fails keeps its previous quote; the script fails if fewer than 70% refresh.
- `data/gold-miner-history.json` holds each company's month-end dividend-adjusted share price in US dollars back to December 2005 (or its listing), the same for GDX and gold, and the last four fiscal years of reported financials (EBIT, tax, invested capital, dividends, buybacks, free cash flow) in the reporting currency, from Yahoo Finance's chart and fundamentals endpoints. A company that fails keeps its previous entry; the script fails if fewer than 70% refresh.

- `data/gold-miner-daily.json` holds COMEX gold's daily closes since January 2025 (the calendar), each company's daily close in US dollars on that calendar (split-adjusted, converted at each day's FX, carried over exchange holidays), and its reported share counts from quarterly and annual balance sheets, from Yahoo Finance. A company that fails keeps its previous closes; the script fails if fewer than 70% refresh.

```bash
npm run miners:prices
npm run miners:daily
npm run miners:history
npm test
```

The daily workflow runs the price and daily fetches after the gold reserves fetch and commits the files that changed. It runs the history fetch on Mondays and on manual runs.

`/analytics/gold/market` (Market analytics) charts the sector's implied free cash flow yield day by day, for the next twelve months and each year from 2027 to 2030, by tier and by listing. Each day takes today's model cash flow for the year at that day's gold price (the model runs on a US$25 gold grid and is read off by interpolation) over that day's market value (close x today's diluted shares x the reported share count then over the latest), and the line is the median of the group. Next twelve months blends this year and next by the share of the year left. A company counts from the first day it had at least half of today's shares, and past share counts above 1.25x the latest are dropped as unadjusted for a consolidation. A second NTM line holds gold at today's price, so only share prices move it. The pure functions are in `lib/gold-miner-market.ts`.

The Overview tab's returns section and the Management tab's track record come from `lib/gold-miner-history.ts`. ROIC is EBIT after the year's effective tax rate (held between 0% and 60%, and 0% on a loss) over the average of opening and closing invested capital (equity plus debt, cash not netted off), compared with the median of the company's tier for fiscal years ending in the same calendar year (shown where at least three companies report). Over several years ROIC is pooled, total after-tax operating profit over total capital, so a year on very little capital cannot swamp the rest. Total shareholder return is the change in the dividend-adjusted US$ price. The track record runs from the month before the chief executive's start date in the management research (or the year before, if only the year is known); with no start date it shows the last five years. The comps table adds four-year pooled ROIC and three-year TSR.

`/analytics/gold/management` (Management scores) rates every management team from 1 to 10 on a global scale: 10 is Warren Buffett, 5 an average public company team, 1 Sam Bankman-Fried or Adam Neumann. Six pillars are weighted: capital allocation 25%, shareholder returns 20%, execution and candour 15%, alignment 15%, integrity and governance 15%, experience 10%. Five are researched judgments stored in each company's `management.assessment` (score, reasons and evidence per pillar), alongside the full executive team and board, governance facts (`management.governance`) and sourced flags (`management.flags`). Shareholder returns are computed in `lib/management-score.ts`: total return against GDX since the chief executive started (5 for matching GDX, a point per 4% a year ahead or behind, and per 4 pp of ROIC) blended 60/40 with pooled ROIC in office against the tier median (not for developers), capped at 9.5 and weighted by the length of the record up to five years. The total is capped at the integrity score plus 2. The Management tab shows the score, its pillars and evidence; the comps table adds a Mgmt column.

The model is in `lib/gold-miners.ts`. Per mine and year after the balance-sheet date: attributable ounces times gold, less AISC (optionally grown each year), less any stream, less tax on a positive margin, less a country haircut, discounted mid-year at 10% by default. Build capital is discounted the same way, without the haircut, and subtracted, and the result is multiplied by a chance of production set by stage (producing 100%, construction 90%, feasibility 70%, PFS 55%, PEA 40%, resource 20%). Company NAV adds other assets, cash and investments and subtracts debt and corporate costs that sit outside AISC. Country haircuts and stage chances are this site's judgment and can be changed per mine on the Model tab.

Royalty and streaming companies (tier `Royalty`) use the same shape: each stream or royalty is an asset whose `production` is the gold-equivalent ounces received, whose `aisc` is any fixed transfer price per ounce, whose optional `costPctSpot` is a transfer price set as a percent of spot, and whose `buildCapex` is deposits still to pay on unbuilt mines.

Model outputs are for research, not investment advice.

## NAV trackers

`/analytics/nav` tracks listed funds that hold private companies: Robinhood Ventures Fund I (NYSE: RVI, a closed-end fund of late-stage companies) at `/analytics/nav/rvi` and Robinhood Ventures Fund II (NYSE: RVII, a business development company holding Y Combinator seed SAFEs and, until it invests it, cash) at `/analytics/nav/rvii`. These funds report NAV once a quarter, six weeks to two months late, while their shares trade daily. Each page carries the fund's last filed holdings forward with secondary-market prices to estimate today's NAV, and compares it with the share price.

- `data/nav-funds.json` (hand-maintained) lists the funds: SEC CIK, ticker, listing date, `holdingsForm` (`NPORT-P` for a registered fund, `10-Q` for a BDC, which files its schedule in its 10-Q and 10-K), `fiscalYearEnd`, a one-line `description`, `fees` (below), and for each portfolio company the substrings that match its filed security names plus where its price is read: `forge` (the slug of its forgeglobal.com page), `clarity` (its clarity.com page; Clarity is Hiive's new name) and `listed` (a Yahoo symbol, once it has listed, e.g. SpaceX as `SPCX`). A holding that matches no issuer is carried at the fund's own mark, so when a new filing adds a company, add it here. `proxy` names the index a holding drifts with between prints of its own price (`{ "symbol": "^NDX", "label": "Nasdaq-100" }` for RVI; an optional `beta` scales its moves).
- `data/nav-holdings.json` holds every quarter's schedule of investments from SEC EDGAR. For an NPORT-P fund: shares, fair value and % of net assets per position and net assets from the NPORT, with shares outstanding and reported NAV per share from the N-CSR and N-CSRS shareholder reports; a quarter without a shareholder report carries the last share count forward, and the script stops if the NPORT shows shares sold, redeemed or reinvested. For a BDC: every position's cost, fair value and principal or shares from the XBRL of each 10-Q and 10-K (tagged by `InvestmentIdentifierAxis`), the security type from the schedule's subtotals, and net assets, shares outstanding, NAV per share, unrealized gains and the accrued incentive fee from the same filing. Quarters before the fund listed are skipped. Only new filings are downloaded, and the file changes only when one arrives.
- `data/nav-prices.json` holds the fund's daily closes, each listed holding's closes, the 13-week bill yield (`^IRX`) and the proxy index from Yahoo Finance, and for each private holding the full daily history of its Forge Price and Clarity Price plus its priced funding rounds, read from the two sites' public company pages. A page that fails keeps its previous series; the script fails if the fund's own price fails or fewer than 60% of pages refresh.

```bash
SEC_USER_AGENT="Your Name you@example.com" npm run nav:holdings
npm run nav:prices
npm test
```

SEC EDGAR refuses requests that do not declare who is making them, so the holdings fetch needs `SEC_USER_AGENT` (a name and a contact email). Set it as a repository secret for Actions. The daily workflow runs both fetches after the miner fetches; the holdings fetch is a no-op until a fund files a new NPORT-P, 10-Q or 10-K, so new quarterly weights land within a day of filing.

The estimate (`lib/nav-tracker.ts`, view model in `lib/nav-data.ts`) starts from the latest quarter's fair values and moves each company by the percentage change in its price since the filing date, never to the price level, because the fund mostly holds preferred stock while secondary prices often reflect common stock or SPV units. Four bases are offered: the average of the Forge and Clarity changes (default), Forge first, Clarity first, and last priced round only (close to how the fund marks its own book). A price that has not changed in 180 days is dropped as no longer quoted; a company with no usable price moves with its latest priced round, else stays at the fund's mark; a listed holding moves with its close. Between prints (the default, switchable to "Hold last price" on the page), each holding also moves with the proxy index from its last price change, round or the filing, whichever is latest, and takes its own price again when that next changes; Clarity prices change most days so barely drift, while Forge prices, rounds and the fund's marks can drift for weeks or months. Cash earns the bill yield daily and other assets less liabilities are held flat. Fees then come off the holdings' moves day by day from the filing (`fees` in the config): the management fee (`management.rate` a year of net assets, with optional `from` and dated `steps` for waivers), other operating expenses (`other.perYear` in dollars and/or `other.rate`), each charged on the average of the filed and estimated net assets, and an optional incentive fee on capital gains (`incentive.rate`), accrued as that share of the change in cumulative gains above cost, so it releases when marks fall back. The page shows the estimate before fees as a dotted line, the fee rows in the holdings table, and the fund's running cost against what its cash earns at the bill yield. A fund with more than eight holdings under 1% of net assets folds them into one expandable row. Each page also carries every filing forward to the next quarter end and compares the result with the NAV the fund then reported (the tracking check), with and without the proxy drift, against holding the NAV flat and moving it with the index alone. New investments made during a quarter are invisible until the next filing.

RVII also has a return model at `/analytics/nav/rvii/returns`, reached from the "NAV tracker" | "Return model" chips under the fund's header: what a share returns over 15 years after every fee, as a function of the post-money valuation RVII pays in YC Demo Day rounds, for an IPO buyer at $25 and a buyer at any price (the latest RVII close by default), with 1,000 simulated portfolios for the odds of a 15% IRR. The model and its wording are in `lib/rvii-returns` (`data.ts` for the fixed inputs and benchmarks, `model.ts` for the fund model and simulations, `text.ts` for every sentence and label, `view.ts` for the page state; tested against the original artifact's output in `golden.json`), the page in `components/nav/rvii`. Its price charts read the same `data/nav-prices.json` closes as the tracker.

Estimates are for research, not investment advice.
