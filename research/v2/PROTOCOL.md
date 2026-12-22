# Signals v2 research protocol (Stage 0)

Committed before any v2 data is fetched or any v2 statistic is computed. Nothing here changes v1: `lib/regime/config-v1.json` (1.2.0) stays frozen and keeps running unchanged as its own live record, at least to decision month 2029-11.

Why v2 exists: v1's published power table shows that its per-asset tests can rarely detect effects of the size that plausibly exist. At a correlation of 0.08 between forecast and return, power is 0.08–0.49. Its pooled tests do better but have thin breadth (about 3–4 independent bets a month). v2 looks for accuracy in more independent bets: relative-value signals within broad panels of assets. It scores forecasts as probabilities, judges them by Brier score and by the edge of the positions they imply, and confirms them on data that the search never touched.

## 1. Objective

Every candidate signal produces, each month t and for each asset i, a probability forecast

  p(i, t) = P(event(i, t, h))

The event depends on the family:
- **Directional:** asset i's excess return over cash from t to t + h is positive.
- **Relative:** asset i beats the equal-weight average of its panel's members over t to t + h.

The probability comes from the candidate's score through a walk-forward linear-probability map:
- each month the score is standardised across the panel's members;
- p = climatology + b·z, with b fitted by least squares only on events resolved by month t, pooled across members, with at least 120 months of history;
- p is clipped to [0.05, 0.95];
- before 120 months there is no forecast.

The linear map has running sums, so every placebo draw can refit it cheaply. A logistic map may be tried as a separate trial.

### Accuracy, primary

- **Brier skill score:** BSS = 1 − Brier / Brier(climatology).
  - Climatology is the expanding-window base rate of the event, pooled per panel. For relative events it is the expanding share of members beating the panel average.
  - It is reported with its reliability and resolution decomposition and a reliability diagram (10 bins).
- **Log score:** reported beside the Brier score, with skill against climatology.
- **Rank IC:** reported for comparability with v1. It is not a selection criterion.

### Edge, primary

- **The tilt portfolio:**
  - weights w(i, t) proportional to (p(i, t) − p̄(t)), where p̄ is the panel's climatology for relative families and 0.5 for directional ones;
  - each asset scaled by the inverse of its trailing 36-month volatility (known at t);
  - the book scaled to 10% annualised volatility by the trailing 60-month realised volatility of its own unscaled returns (known at t).
- **Reported:**
  - mean monthly excess return, Sharpe ratio and Newey–West t (lag h − 1 + 3);
  - turnover;
  - Sharpe net of costs: 10 bp per unit of one-way turnover for equities and bonds, 5 bp for G10 FX, 20 bp for commodities.
- **Deflated Sharpe ratio** (Bailey and López de Prado 2014), using the number of trials in the family and the variance of their Sharpe ratios.

### Selection rule

Brier and edge both count.
- A candidate is short-listed only if all three hold on exploration data:
  - BSS > 0;
  - net Sharpe > 0;
  - the family's reality-check p (section 4) ≤ 0.10.
- **Ranking:** by BSS, ties broken by deflated Sharpe.
- **Size of the confirmatory list:** at most 2 candidates per family and at most 8 in all.

## 2. Panels (members fixed here, by source and canonical id)

| Panel | Members | Source (licence) | Exploration window |
|---|---|---|---|
| P1 Developed country equities, USD | the countries in Ken French's International Research Returns file with data from 1975-01 | Ken French Data Library (derived statistics only) | 1975-01 – latest |
| P2 US industries | Ken French 49 industry portfolios (value-weighted) | Ken French Data Library (derived statistics only) | 1964-01 – latest |
| P3 G10 currencies vs USD, with carry | AUD, CAD, CHF, DKK, EUR (DEM before 1999-01), GBP, JPY, NOK, NZD, SEK | Federal Reserve Board H.10 (public domain); short rates from OECD (CC BY 4.0) and central banks | 1972-01 – latest (by member availability) |
| P4 10-year government bonds | US, DE, GB, CA, JP, AU, CH | Fed Board GSW (US), Bundesbank, Bank of England, Bank of Canada, other central banks (free reuse with attribution); month-end yields only | by member availability – latest |
| P5 US Treasury curve | 2y, 5y, 10y, 30y constructed from GSW zero-coupon yields | Federal Reserve Board (public domain) | 1972-01 – latest |
| P6 Commodity groups | World Bank Pink Sheet group indices: energy, base metals, precious metals, agriculture, fertilisers | World Bank (CC BY 4.0), spot prices | 1965-01 – latest |
| P7 US equity factors | market, size, value, profitability, investment, momentum | Ken French Data Library | 1964-01 – latest |

Fetches come from primary publishers. No new series is taken from FRED, whose terms forbid storing or caching its content. No new AQR dataset is used, because AQR's terms forbid publishing information from its site without written consent. Raw files stay in the git-ignored `.cache/v2/`. Each fetch records the source URL, retrieval time and SHA-256 in a committed manifest (`research/v2/manifest.json`), which holds no data.

## 3. Holdouts (quarantined from the search)

1. **Member holdout.**
   - **Rule:** in panels P1, P2 and P3, a member is held out iff the first byte of SHA-256("signals-v2-holdout|" + panel + "|" + id) is odd.
   - **Canonical ids:**
     - P1: the country name as printed in the French file;
     - P2: the French short industry name;
     - P3: the ISO currency code.
   - **Scope:** a held-out member's returns are never read in exploration, at any date. Exploration ranks are computed within the exploration members only.
   - **Membership:** the resulting membership is recorded in `research/v2/holdout.json`. P2 and P3 are recorded in this commit. P1's member ids are only known once the French file's headers are read, so its membership is added then, by the same rule. Code applies the rule, not the file, and a test checks that the two agree.
2. **Time holdout.** Returns dated before 1964-01 are never read in exploration, for any panel. This covers French industries and factors back to 1926 and the long US bond yield before 1962, and it is the window for confirming the trend rule (family B).
3. **Forward holdout.** Every month after the v2 freeze.

Enforcement is in code: the lab's loader reads `research/v2/holdout.json` and returns no quarantined observation unless it runs in confirm mode with a frozen v2 config hash. A test asserts this for every panel. Exploration output files carry the loader's quarantine digest.

## 4. Search accounting

- **Trials ledger.** Every evaluated candidate appends one line to the append-only `research/v2/trials.jsonl`, including failures and abandoned ideas. Each line records:
  - its family, panel and spec hash;
  - the date;
  - its exploration BSS, log-score skill, IC, gross and net Sharpe, and deflated Sharpe.
  The ledger is never edited.
- **Initial grid.** `research/v2/grid-1.json` is committed with this protocol and declares the first trials:
  - Family A, panels P1, P2, P3, P4, P6 and P7, signals:
    - momentum over 12, 6 and 3 months (skipping the latest month for P1, P2 and P7);
    - reversal over months 60 to 12 as the value proxy;
    - carry where the panel has it (P3 short-rate differential, P4 term spread);
    - the equal-weight z-score combination of the panel's signals.
  - Family A events: relative, at h = 1 and h = 3.
  - Family B: the 12-month trend, directional, on P2 and P7.
  - Family D: P5 curve slope (10y − 2y), directional.
  - Every later trial is added to the ledger before it is run.
- **Reality check (White 2000).** It runs per family against forward circular-shift placebo draws of the forecast-to-outcome alignment, the same draw scheme as v1's main family. On each draw, every trial in the family so far is re-scored and the maximum BSS (and maximum net Sharpe) is taken. The reality-check p is the share of draws whose maximum is at least the observed best. It is reported beside every short-listed candidate.
- **Exploration results are labelled as exploratory** wherever they appear, with the trial count.

## 5. Families (hypotheses, in priority order)

- **A. Cross-asset relative value within panels P1–P4 and P6:**
  - momentum (3, 6 and 12 months, skipping the latest month for equities);
  - value (country: dividend/price and book/market from the French file; bonds: real-yield or term-spread proxy; FX: long-run real exchange rate);
  - carry (FX: short-rate differential; bonds: term spread);
  - their equal-weight combination.
  - Relative events at h = 1 and h = 3.
- **B. Trend confirmation:** v1's rung-1 trend rule as frozen in config 1.2.0 (12-month excess return), applied to the US assets that exist before 1964 (P2 industries and P7 factors), at h = 1, directional events.
- **C. Relative macro momentum, Brooks-style:** country growth and inflation momentum from OECD real-time vintages, from 1999 (vintages); earlier data is pseudo-real-time and exploratory only.
- **D. Secondary, reported, not confirmed:** Treasury curve slope and term premium for P5; commodity group momentum with CFTC positioning for P6; volatility scaling of outcomes.

## 6. Stages

- **Stage 0 (this commit):** protocol, holdout membership and quarantine rule.
- **Stage 1, exploration:**
  - fetch, build the lab, search freely on exploration data;
  - every trial goes in the ledger;
  - results are reviewed by the owner in a pull request.
- **Stage 2, freeze:** a `config-v2.json` with the short list, hashed, plus a null-size calibration on synthetic panels with fat tails and volatility clustering. It runs once and its result stands.
- **Stage 3, one confirmatory run:**
  - the short list is scored on the member holdout (full time) and the time holdout (family B), once;
  - Holm across the short list, one-sided placebo p ≤ 0.05 on BSS, with the net Sharpe and deflated Sharpe reported;
  - published whatever the result.
- **Stage 4, live:** the v2 live log starts the month after the freeze. A v2 signal is shown as a tilt with its probability and record. It can become a call only after 36 live months with BSS > 0 and net Sharpe > 0, in line with v1's rule for a loosening.

## 7. What would make the result untrustworthy

- Any look at quarantined returns before Stage 3, including plots and "sanity checks".
- Editing the ledger or the holdout membership.
- Re-running the confirmatory test after any change.
- Choosing short-list members, windows or exclusions after seeing holdout data.
- Counting pseudo-real-time macro as confirmatory.
- Treating literature-known results (country momentum, value and carry since 1972) as discoveries rather than as replications of others' work.

## 8. Amendments before the first exploration run (2026-12-22)

Made by the lead after the Stage 1 build's adversarial reviews, and committed before `v2:explore` was run on real data. When they were made, no exploration statistic had been computed on real data. The only real-data checks were shapes: member counts, spans, gaps and out-of-range values. Every amendment comes from a synthetic test, a licence or a definition, never from a real-data result. The amendments replace any conflicting text above.

- **A1. Period-average panels skip a month (P6).** The World Bank Pink Sheet indices are monthly averages, so the outcome avg(t+1)/avg(t) is partly known at the end of month t. On pure noise, momentum that includes month t shows skill: BSS > 0 in 10 of 10 synthetic seeds, against 2 of 10 for month-end sampling.
  - For a panel built from period-average prices, the event and the book return for a signal formed at t run over t+2 … t+h+1, one month after formation, so they never overlap month t's average.
  - Signals are unchanged.
  - The gap is part of every P6 trial's spec.
  - A regression test checks that P6 momentum on averaged random walks shows no skill on average.
- **A2. P1 ids and membership.**
  - **Ids:** a P1 member's canonical id is the country name as printed in the per-country file names of `F-F_International_Countries.zip`, trimmed and in lower case (for example `austrlia`, `nethrlnd`, `newzland`). This is the definition `lib/v2/types.ts` gave in the Stage 0 commit, 249ae52. It settles the case, which section 3 left open.
  - **Membership:** every country in the file, each entering when its data start. No rule uses later data availability, so there is no minimum length. "With data from 1975-01" in section 2 describes the file's start, not a filter. This puts 21 members in P1, Malaysia (1994-01 – 2001-10) included.
- **A3. Reality-check draws.** v1's offsets k ∈ [60, L − 60] reject too often when scores are persistent: at AR 0.98, 8–13% at a nominal 5%. Their last offsets also pair a score with returns inside its own window (rev_12_60).
  - v2 draws every forward offset k ∈ [1, L − G − 1], where G is the family's longest signal lookback plus its longest horizon (62 for family A).
  - On exogenous persistent scores this test has the nominal size.
  - A unit test with an AR(0.98) carry score checks that the 5% rejection rate is near nominal.
- **A4. Directional scores are centred.** A raw directional score (trend_12 in family B, slope_10y_2y in family D) is standardised with its own expanding mean and standard deviation known at t before the probability map. An uncentred score in p = clim + b·z (fitted with no intercept) loses BSS and biases the forecast.
- **A5. Directional books are centred on climatology.** In section 1, directional weights are proportional to p(i, t) − clim(i, t), where clim(i, t) is the expanding base rate known at t, in place of 0.5. Centring at 0.5 holds a near-constant long position, so null trials pass "net Sharpe > 0".
  - Each directional result also reports the net Sharpe of the matching buy-and-hold book.
  - The Stage 2 null-size calibration adds directional books with positive drift, and persistent (AR ≥ 0.98) or overlapping scores, to fat tails and volatility clustering.
  - Until that calibration has run, the reality-check p of families B and D is reported as uncalibrated.
- **A6. Canada leaves P4.** The Bank of Canada's 10-year benchmark yield is CanDeal data, whose terms forbid reuse. P4 is US, DE, GB, JP, AU and CH.
- **A7. P4 and P5 definitions.**
  - The US P4 yield is the GSW 10-year par yield (SVENPY10), the closest match to the par-bond return formula and to the other members' par or constant-maturity yields.
  - P5's cash return is the French one-month T-bill rate, the same cash as P1, P2 and P6. The Svensson curve's 1-month point lies outside the maturities GSW fits.
- **A8. Short-rate splices.**
  - GB 1975–85 uses the Bank of England 3-month Treasury bill discount rate, converted to a money-market yield.
  - Every splice (GB, JP overnight before 1989, the US 3-month gaps filled from GSW) is listed in the P3 and P4 basis text, with its measured gap over the overlap.
- **A9. Family B horizons.** `grid-1.json`, committed with this protocol, declares family B at h = 1 and h = 3. Section 5 says h = 1. The grid is the operative declaration, so family B runs at both horizons and both count in its trial accounting.
- **A10. Records and implementation choices.**
  - Each family's reality-check summary is appended to `research/v2/families.jsonl` (append-only, hash-chained). It goes there because `trials.jsonl` holds trial lines only.
  - **cross-sectional default:** relative-family scores are cross-sectional z-scores, and directional ones follow A4.
  - **DSR:** the ledger's DSR is computed against the family's trials so far, and `exploration.json` reports the final DSR over the whole family.
  - **Exploration windows:** applied by blanking data before each panel's window.
  - **Manifest:** three sources (the BoJ API and two Fed H.10 pages) change bytes on every request without changing data, so each fetch records a new manifest version for them.
- **A11. Licences.** Section 2's licence column is too broad for some P3 and P4 sources:
  - the SNB and Bank of Japan terms are for non-commercial use;
  - the Bundesbank gives no explicit licence.

  This site is non-commercial, keeps raw files out of the repository and publishes derived statistics only, with each source's credit. The recorded terms for every source are in `research/v2/manifest.json`.
- **A12. Family B short-list entries are provisional.** Family B's reality-check p is uncalibrated until Stage 2 (A5). Its trials may meet the section 1 rule in exploration, but any short-list entry from family B is marked provisional. It becomes binding only if the Stage 2 null-size calibration supports its p. Family D is never short-listed (section 5).
- **A13. P4 compounding.** The Bank of England's GB yield is continuously compounded and zero-coupon. It is converted to an annual-effective yield, expm1(y), before the par-bond return and the carry input. The other members' yields enter as published (par or constant-maturity), and their conventions are listed in the P4 basis. Treating zero-coupon yields (GB, CH) as par yields is an approximation, recorded there.
- **A14. CH short rate without LIBOR.** CHF LIBOR (ICE/BBA, carried in SNB table zimoma) is outside-source data, whose reuse rights the SNB leaves to the user. It is not used. CH's short rate starts in 1992-01 with the SNB 3-month Swiss government money-market rate (EG3M), then switches to OECD CHE as before. CHF in P3 and CH in P4 therefore start in 1992. The splice is measured and listed under A8.
- **A15. Bundesbank terms (correcting A11).** The Bundesbank's Terms of Use allow reuse of ESCB statistics, commercial or not, if the source is quoted and the statistics (with their metadata) are not modified. The BBSIS 10-year par yield is used on that basis, credited "Source: Deutsche Bundesbank", and only derived statistics are published. The series itself is not republished.
- **A16. Missing months stay missing.** A month a source does not publish is not filled. Any signal window that covers it has no score for that member. Example: EG3M has no value for six quarter-end months in 1992–93, so CHF in P3 and CH in P4 have no 12-month momentum until 1995 and no rev_12_60 until 1999.

## 9. Amendments after the first exploration run (2026-12-22)

Made by the lead after the first exploration run (`research/v2/EXPLORATION.md`), and committed before any return of the panels they add is read. They are informed by that run, and say so. The first run's short list was commodity-group 5-year reversal (P6) and factor momentum (P7). Neither panel has a member holdout, so neither entry could be confirmed. The panels below add held-out members for those two hypotheses, and more independent relative bets for FX carry and value. Every member list is fixed by a rule stated here, from source documentation and column headers only: no member, window or exclusion was chosen with any return of these panels in view. Family C (OECD real-time vintages) and BEA input-output weights are not built in this round.

- **A17. Four new panels.** Each has a member holdout by the section 3 rule (SHA-256 of "signals-v2-holdout|" + key + "|" + id, held out iff the first byte is odd, where the key is the panel's id except for P11, which uses P1's: see its row), the time holdout before 1964-01, and the forward holdout. `research/v2/holdout.json` records P8–P11's lists, written by `v2:fetch` when their member ids were first read. P1–P7 keep the Stage 0 rule digest, so their recorded quarantine digests are unchanged.

  | Panel | Members (fixed by rule) | Source (licence) | Exploration window | Cost |
  |---|---|---|---|---|
  | P8 Single commodities | One price series for each of the 40 commodities that carry a weight in the World Bank's own commodity price indices (workbook sheet "Index Weights", dated 2023-05-02). Where the "Monthly Prices" sheet has a World Bank composite for the commodity, that composite is used (crude oil average, natural gas index, tea average of 3 auctions); sugar uses the world (free-market) price, not the EU and US administered prices; otherwise the grade with the longest history, ties broken by sheet order. The map from commodity to series is in `lib/v2/panels/commodities.ts` (P8_MEMBERS). A member's series is read only from the month the workbook's Description sheet describes it as a market price: iron ore from 2006-01 (annual contract prices before; spot 63.5% Fe from 2006, 62% Fe from 2008-12, a grade change read as an ordinary month) and chicken from 1980-01 ("World Bank estimates" before). Id: the commodity key. | World Bank Pink Sheet (CC BY 4.0; data catalog dataset 0038238), monthly averages, mostly of spot or nearby-futures quotes (some import or contract prices, as the Description sheet states; tobacco is a US import unit value whose two latest months are estimates) | 1965-01 | 20 bp |
  | P9 US anomaly portfolios | Every predictor in Open Source Asset Pricing's long-short return file (release 2026.10, `PredictorLSretWide.parquet`), except the six that are P7's factors: Size, BM, BMdec, Mom12m, OperProf, AssetGrowth. Id: the OSAP signal acronym. | Chen and Zimmermann, Open Source Asset Pricing (CC BY 4.0) | 1964-01 | 10 bp |
  | P10 Emerging and pre-euro currencies vs USD, with carry | Every economy in the BIS central bank policy rate dataset (WS_CBPOL), except: the US; the economies of P3's currencies (AU, CA, CH, DK, DE, the euro area, GB, JP, NO, NZ, SE); currency boards and conventional pegs to the US dollar (HK, SA); pegs or tight management against the euro or a basket (KW, MA, MK, RS, HR); and rates under exchange controls or sanctions, where the published official rate is not freely tradable (AR, CN, RU). Euro-area members (AT, BE, ES, FR, GR, IT, NL, PT) are members only before they adopted the euro (to 1998-12; GR to 2000-12). Id: the ISO currency code. | BIS WS_XRU end-of-month US dollar exchange rates and WS_CBPOL end-of-month policy rates (free reuse, citing the BIS) | 1972-01 | 20 bp |
  | P11 Country value factors | The P1 countries. Each member's return is High minus Low book-to-market (the BE/ME columns of the value-weighted US-dollar table, all firms) in Ken French's country files. Its holdout is P1's: a country is held out in P11 iff it is held out in P1 (`HOLDOUT_KEY`), so no held-out country's returns are read through either panel. Id: the P1 country id. | Ken French Data Library (derived statistics only) | 1975-01 | 10 bp |

  - **P8 and P6 overlap.** P6's group indices are averages of P8's members, weighted as in the Index Weights sheet. A held-out P8 member's own series was never read, but its returns entered a P6 group that was explored: entirely for energy (coal, crude oil and natural gas are all held out) and in part for the other groups (for example precious metals through silver; gold and platinum are exploration members). The P8 test ranks single commodities against each other, which P6 did not do, but its held-out members are less fresh than P1–P3's. The Stage 3 report states this beside any P8 result.
  - **P9 and P7 overlap.** Excluding P7's six characteristics keeps the obvious duplicates out of P9's held-out half. Many other predictors are correlated with them (for example Mom6m with Mom12m, EP with BM), and near-variants of one predictor can fall on both sides of P9's holdout (for example zerotrade1M against zerotrade6M and zerotrade12M, cfp against CF, ReturnSkew3F against ReturnSkew), so a held-out P9 member is not always independent of the exploration members. The Stage 3 report states this beside any P9 result. P9's long-short returns are gross of the trading cost of rebalancing each portfolio; the 10 bp cost applies only to the tilt between portfolios, so P9's net Sharpe overstates what could be earned. P9's data end with the release (2025-12), so it serves exploration and confirmation, not live forecasts, until a later release.
  - **P10 returns.** As P3's: excess = (S_t / S_{t−1})·(1 + i*_{t−1}/12)/(1 + i_{t−1}/12) − 1, with S in US dollars per unit of the currency (the inverse of BIS WS_XRU, end of month) and i*, i the member's and the US end-of-month policy rates (WS_CBPOL). A policy rate is a proxy for the money-market rate an investor earns, a cruder one than P3's 3-month rates. `inputs.carry` = i*_t − i_t.
  - **P8 returns.** As P6's, including the one-month gap of amendment A1 (monthly averages).
  - **P9's predictors are chosen and signed with hindsight.** OSAP keeps the predictors whose original papers found them significant, and signs each long-short portfolio so that its in-sample return is positive. Much of P9's history is the papers' own samples, so a momentum or trend signal on P9 partly picks up that selection rather than a return that could have been forecast at the time. The Stage 3 report states this beside any P9 result. Stage 2 adds a robustness variant for every P9 trial that reaches the short list: the same trial with each predictor's months before its paper's publication year blanked (the Year column of `SignalDoc.csv`, the only column read for it). It is declared in a grid file and ledgered as its own trial before it runs.
  - **Echoes across panels.** A held-out member of one panel can have a close counterpart in another panel's exploration data: a currency, commodity or industry that moves with it. The known cases:
    - **Currencies inside P1.** P1's returns are in US dollars, so each P1 member's return contains its currency's return. P1 exploration members carry currencies held out elsewhere (italy carries ITL, held out in P10; japan and canada carry JPY and CAD, held out in P3). The currencies of held-out P1 members are explored elsewhere (nethrlnd's NLG in P10; swtzrlnd's CHF and uk's GBP in P3).
    - **The Deutsche Mark bloc.** The European snake, the EMS or a shadow peg tied NLG and FRF (P10 exploration members) to the DEM (P3's held-out EUR before 1999-01), to DKK (held out in P3) and to ATS and BEF (held out in P10). So exploring P10 reads close echoes of held-out P3 and P10 returns, as grid 1's exploration of P1's france already did.
    - **Commodities and industries.** P8 explores gold, platinum and the base metals (aluminum, copper, lead, tin, zinc, iron ore), while P2 holds out its Gold and Mines industries. P2's Oil industry, explored in grid 1, moves with crude oil and natural gas, both held out in P8.
    - The P6 and P8 overlap, P9's near-variants and A18's real exchange rates, described in their own entries.

    Beside each result, the Stage 3 report states which of the held-out members it is confirmed on have such counterparts. It uses this list and any further case found before Stage 3, so that no confirmation is presented as resting on untouched data when it does not.
- **A18. FX value from real exchange rates (P3 and P10).** Section 5 defines FX value as the long-run real exchange rate; the first run used rev_12_60 as a proxy. `inputs.value` = −(ln R_{t−1} − mean of ln R over months t−67 … t−55), where R is the BIS real effective exchange rate (WS_EER, CPI-based): the narrow basket where the economy is in it (from 1964), otherwise the broad basket (from 1994). The one-month lag is because BIS publishes month t's rate after month t ends. P3's EUR member uses Germany's rate before 1999-01 and the euro area's from 1999-01, chain-linked at 1999-01. All 13 base months and month t−1 must be present. BIS revises these rates without keeping vintages, so this input is pseudo-real-time. The signal is `value`, scored like `carry`; its lookback for the reality check's reach (A3) is 67 months. P3 gets value trials, but its combo keeps grid-1's components, because changing it would change a trial already in the ledger. A real effective exchange rate averages the economy's rates against its trading partners, held-out P10 members and P3 currencies among them, so an exploration member's value input carries a little information about held-out members' exchange rates (not their returns at the US policy rate). The Stage 3 report states this beside any value result.
- **A19. P10 eligibility.** A P10 member has no score in a month t (every signal is NaN) unless (a) its policy rate at t is finite and at most 50% a year, and (b) the annualised standard deviation of its monthly log spot changes over months t−35 … t (at least 24 present) is at least 3%. Rule (a) leaves out hyperinflation months, where neither the rate convention nor tradability can be trusted. Rule (b) leaves out months when a currency is effectively pegged; otherwise the inverse-volatility weights of the tilt book would load on a pegged currency just before a devaluation. Both read only data known at t. Ineligible members still count in the panel average that defines the relative event. The rule is `inputs.eligible` (1 or 0), applied by `lib/v2/lab/signals.ts`. Since every P10 score passes the gate, a P10 trial's lookback for the reality check's reach (A3) is at least 35 months. (c) A P10 member has no excess return in month t when its policy rate at t − 1 is above 50% a year, since the accrual i*_{t−1}/12 relies on the same untrusted convention. Without (c), a few hyperinflation months would give enormous returns that set the relative event for every other member in those months and enter the member's momentum and reversal windows for up to five years. Rule (c) was added after the P10 code review, before any P10 return was read. The review flagged BIS documentation that calls Brazil's 1986–96 rate an "official market intervention rate", and BRL's count of ineligible months. BRL is held out. That count, like the other eligible-month counts printed during the build (all 27 members, held-out ones included), depends on held-out members' rates and spot volatility, though not on any return's direction or mean. Apart from prompting rule (c), neither it nor the other printed counts is used. The Stage 3 report states this beside any P10 result. (d) A P10 member has no score, carry, value or excess return in a month in which its economy ran a separate exchange market, and no excess return in the month after such a month. A month counts if, for all or part of it, the economy legally operated a separate exchange market or a separate official rate through which non-residents' capital or portfolio transactions in its currency had to be settled at a rate different from the official or commercial rate, which is the rate the BIS publishes. Examples are a two-tier or dual market, a financial against a commercial rate, an investment or securities currency, and a legally segmented offshore market at a different rate. Illegal parallel markets do not count. Nor do capital controls, inconvertibility or limits on non-resident investment without a separate legal rate, multiple rates that applied only to residents' current transactions, or tax-like measures (unremunerated reserve requirements, exit levies), unless they created a legally separate onshore and offshore market at a different rate. In such months the published rate is not the rate at which a US-dollar investor could move money in or out.

  The months are in `lib/v2/panels/emfx.ts` (P10_SEPARATE_MARKET), each with its documentation, and `research/v2/p10-separate-markets.md` records the research for all 27 P10 economies, held-out ones included:
  - BEF 1972-01 to 1990-03;
  - FRF 1972-01 to 1974-03;
  - ITL 1973-01 to 1974-03;
  - NLG 1972-01 to 1974-01;
  - ISK 2008-10 to 2019-03;
  - BRL 1989-01 to 1999-01;
  - ZAR 1981-01 to 1983-02 and 1985-09 to 1995-03;
  - INR 1992-03 to 1993-02;
  - THB 2006-12 to 2008-03.

  The rule was written before the research. Three researchers compiled the months from published documentation only (IMF, Reinhart–Rogoff and Ilzetzki–Reinhart–Rogoff chronologies, central bank and BIS publications), within each economy's span (the months its P10 series covers, a shape of the files). They were told never to open any exchange-rate, rate or return data. An adversarial verifier per group checked each period against its sources and searched for missed episodes. All of this happened before any P10 return was read. The months are the verifiers' output, unedited; each entry's description and source line are taken from their notes. Brazil's entry is borderline (registered portfolio investment used the commercial rate, and only non-resident banks' real balances had to pass through the floating market), and is kept because the rule says "capital or portfolio transactions". Rule (d) was prompted by the P10 code review, which named South Africa's and France's dual markets from general knowledge. Months before 1972-01 were not researched: before any P10 month before 1972-01 is read (for example in Stage 3), the same research is done for those months, by the same rule, and recorded as an amendment. Belgium's, France's and the Netherlands' separate markets began before 1972 (July 1955, August 1971 and September 1971).
- **A20. Second exploration grid and its accounting.** `research/v2/grid-2.json` declares the new trials before they run:
  - Family A, relative, h = 1 and 3: on P8, momentum over 12, 6 and 3 months (no skip), rev_12_60 and their combo; on P9 and P11, momentum over 12, 6 and 3 months skipping the latest month, rev_12_60 and their combo; on P10, the P8 signals plus carry and value, and their combo; on P3, value.
  - Family B, directional, h = 1 and 3: trend_12 on P9 (time-series factor momentum; its pre-1964 months are the family B time holdout).
  - The reality check of families A and B is run again over every trial the ledger holds for the family, grid-1's included, so the family p accounts for both grids. Grid-2's report is written to `research/v2/exploration-2.json`; `exploration.json` keeps the first run.
  - The short-list amendment the owner was asked about (which candidates go to Stage 2) waits for this run.

## 10. Amendments after the second exploration run (2026-12-22)

Made by the lead after the second exploration run (`research/v2/EXPLORATION-2.md`) and after the owner's choice below. **A21 was written after every family A result of both runs had been seen, and is labelled post hoc wherever it is reported.** It is committed before the computation it defines is run.

- **A21. A studentised step-down reality check for family A (post hoc).** *Corrected by A23, written before A21 was run. A23 replaces its level, its error-rate claim, its count of draws in each step, its rule (a calibrated level, and only trials on panels with member holdouts admitted), its run conditions and its last bullet, and it qualifies "exactly as a draw is". Where A21 and A23 differ, A23 governs.*
  - **Why:** section 4's test compares the best BSS in the family with the best BSS on each placebo draw, without standardising each trial. So the trials whose placebo scores spread most widely set the bar for every trial. In the second run, family A's reality check covered 110 trials (A20) and its p rose from 0.042 (grid 1, 64 trials) to 0.177, above the 0.10 bar, so no family A trial meets section 1's rule. On 2026-12-22 the owner chose, from three options offered (keep the result; this test; separate families by asset class for future grids), to add a test that measures each trial in units of its own placebo spread and identifies trials one by one. It is reported beside section 4's p, never in its place.
  - **The draws:** exactly those of family A's latest line in `research/v2/families.jsonl` (grid 2: 110 trials, 683 draws, G 70, stride 1). The computation first reruns that reality check and must reproduce the line's p, p on net Sharpe, draws, finite draws, G, calendars and observed best exactly, or it writes nothing. The trials are re-scored on the same exploration data, as every run does (A20). No trial is added to `trials.jsonl`, none is run as a new trial, and no holdout changes.
  - **Studentisation:** for trial i with observed BSS x_i and BSS x_i^k on draw k, m_i and s_i are the mean and standard deviation (n − 1) of x_i and its finite draw values together, so the observed score is treated exactly as a draw is. Then t_i = (x_i − m_i)/s_i, and on draw k, t_i^k = (x_i^k − m_i)/s_i. A trial with fewer than 30 finite draw values, or whose draw values do not vary, is left out and reported as left out. A trial with no finite observed BSS is not tested, but its draws stay in every maximum.
  - **Step-down** (the max-T adjusted p of Westfall and Young 1993; the step-down of Romano and Wolf 2005): order the tested trials by t, largest first (ties by spec hash). For the j-th, p_j = (1 + #{k : the maximum of t^k over the trials ranked j or below ≥ t_(j)}) / (1 + #{k : that maximum is finite}), and its adjusted p is the largest of p_1 … p_j. The first trial's adjusted p is the family's studentised p. An adjusted p ≤ 0.10 controls the family-wise error rate at 10% across the family's trials, under the same premise as section 4's test (the observed alignment is exchangeable with the draws).
  - **Rule:** a family A trial meets A21 if its BSS > 0, its net Sharpe > 0 and its adjusted p ≤ 0.10. The short list with A21 ranks section 1's eligible trials (family B's, provisional under A12) and the family A trials that meet A21 together, by BSS (ties by deflated Sharpe), at most 2 per family and 8 in all. An entry admitted only by A21 is marked "post hoc (A21)" in the step-down report, in `config-v2.json` and in the Stage 3 report. The same step-down on net Sharpe is reported, not used.
  - **Once:** `scripts/v2/stepdown.ts` computes it once, from a committed tree. It appends one line to the append-only, hash-chained `research/v2/stepdown.jsonl` and writes `research/v2/stepdown-2.json`. It refuses a second computation for the same family line. No variant (minimum p, Hansen's 2005 recentring, other statistics or other draws) is computed.
  - **Scope:** family A only. Families B and D keep section 4's test, and section 1's result for family A (p = 0.177, no entry) stays the pre-registered record.
  - **Before Stage 2:** the owner reviews the short list, as section 6 requires, including whether each entry can be confirmed on held-out members.
  - **Why this is not a back door:** Stage 3 confirms the short list once on held-out data, with Holm across the list. Choosing candidates on exploration data cannot make a false confirmation there more likely; a weaker candidate is only more likely to fail.
- **A22. AQR and FRED consent.** On 2026-12-22 the owner reported consent from AQR and from the Federal Reserve Bank of St. Louis (FRED) for the site's use of their data. The consents are held by the owner, not in this repository. Nothing in v2 changes yet: section 2's sentences on FRED and AQR explain why v2's first panels avoided them. A later amendment may add an AQR or FRED dataset, stating the terms it is used under and its holdout, before any of its returns is read. FRED's terms leave series that it redistributes for other owners (for example Moody's bond yields) to those owners' terms.
- **A23. A21 corrected before its run (post hoc, 2026-12-22).** Adversarial reviews of A21 and its code, made before A21's one computation, found that the test as written rejects more often than its nominal level, and that A21's last bullet is false. A21 had not been computed on family A's real trials when this was written, and no result of it has been seen. This amendment is part of A21 and carries its post hoc label. Where A21 and A23 differ, A23 governs.
  - **What the reviews found.** (1) Size: in stylised nulls with persistent scores and family A's calendars and offset rule (AR(0.98) scores for 60 trials, a mix of AR 0.5 to 0.98 for 110), the step-down's family p was at or below 0.10 in 14% to 26% of replicates, against 9% to 13% for section 4's test; with every offset allowed (G = 0) it was nominal. The circular-shift draws of a persistent score are few in effect, and the observed alignment sits at one end of the arc of allowed offsets, so the observed studentised score has heavier tails than a draw's, and a max-T over many trials works in that tail. A21's statement that an adjusted p ≤ 0.10 controls the family-wise error rate at 10% is withdrawn. A second review, on null panels with family A's real shapes, found the opposite on about half the panels. Draws far from the observed alignment can score far fewer forecasts (staggered membership, the A19 gate; for P10 carry at 3 months about 3,990 observed against as few as 191 on mid-arc draws), so their scores spread more and the observed studentised t is compressed. With this amendment's null (12 replicates at stride 4, seeds 201 to 212, not calibration seeds), the mean t² of the observed t, about 1 under exchangeability, was 0.12 on P10, 0.48 on P2 and P9, 0.54 on P11 and 0.73 on P1, against 1.16 to 1.48 on P3, P4, P6, P7 and P8; P2's compression is not explained by fewer forecasts (its count is constant). One of those 12 replicates had a family p at or below 0.10 (with the earlier null parameters, none of 12), which cannot tell a size of 0.10 from 0.05. Studentising by the draws' spread therefore does not put the trials on a common scale. The family's critical value is set mostly by the panels with wider observed t (P3, P4, P6, P7 and P8, of which P4, P6 and P7 cannot be confirmed). Trials on P10, and to a lesser degree P1, can pass only with an effect far beyond their own end-of-arc noise. A21 may be conservative, which the calibration measures, and has little power on those panels; a result that admits nothing is not evidence against them. (2) A21's last bullet is false. Family A's held-out members (on P1, P2, P3 and P8 to P11) are contemporaneous with the exploration members, and A17 and A18 list echoes of several of them in exploration data. So a null trial selected on exploration data is more likely than chance to pass Stage 3, and admitting more candidates raises the chance of a false confirmation. In the review's bivariate model at a holdout correlation of 0.3, a null entry passes a one-sided 0.05 bar in about 14% of cases when selected at a one-sided 5% level, and in about 25% when selected at z ≈ 3, the strength of selection a step-down over 110 trials needs. Under a complete null, admitting a family A trial when either section 4's test or A21's step-down passes about doubles section 4's exploration-stage error. (3) A draw on which a tested trial's score was not finite still counted, with that trial missing from the draw's maximum, which made p too small. (4) Draw k shifts each calendar by its own paired offset, so the draws keep the trials' joint dependence only among calendars with the same window and draw count; across other calendars it is lost, which is conservative when that dependence is positive. Only P2 and P7 have the family's 683 draws. On the other eight calendars some offsets count twice (142 on P1 and P11, 95 on P3 and P10, 66 on P4, 12 on P6 and P8, 10 on P9), so A21's "the observed score is treated exactly as a draw is" holds only approximately: read it as "like one more draw".
  - **The owner's choice.** Option 2 of `research/v2/EXPLORATION-2.md`, which the owner chose on 2026-12-22, said that selection on exploration data cannot weaken Stage 3 and described a test at its nominal level. Both statements are withdrawn here. Every change in A23 makes admission harder (a calibrated level at or below 0.10, no entries on P4, P6 or P7, a doubled Stage 3 p). The owner is told of these corrections with the results, and reviews the short list before Stage 2 as section 6 requires; an A21 entry the owner removes is not replaced.
  - **The level is calibrated.** Before the step-down is computed on the real trials, `scripts/v2/stepdown-calibrate.ts` computes it on 400 null replicates (seeds 1 to 400), once, from a committed tree, and writes `research/v2/stepdown-calibration.json`, which is committed before the step-down runs. In each replicate every panel that family A's trials use keeps its explore-mode calendar, members, missing months, inputs (carry, value and the A19 gate) and averaging flag. Only the members' excess returns are replaced, by r_it = exp(y_it) − 1 with y_it = σ_i (b f_t + √(1 − b²) e_it). Here σ_i is the member's sample sd over its readable months; b² is the panel's mean pairwise correlation of those returns (pairs with at least 36 common months, clipped to [0, 0.9]); f_t (one per panel, so panels are independent of one another) and each e_it are GARCH(1,1) paths, x_t = √h_t z_t with h_{t+1} = 0.05 + 0.05 x_t² + 0.90 h_t and h_0 = 1, whose innovations z_t are Student-t(5) scaled to unit variance (the process has a finite fourth moment, (α + β)² + (κ − 1)α² = 0.9225 < 1 with κ = 9, and kurtosis about 11; the earlier parameters ω 0.02, α 0.08, β 0.90 had none). Simple returns are kept above −100% by the exponential. The null omits cross-panel dependence (conservative under positive dependence) and the small serial correlation of real relative returns (lag 1 about 0.03 to 0.12), which in a stylised check moved the size little. Each path has its own random stream (sfc32 seeded from SHA-256 of the panel, the seed and the path). Momentum and reversal scores are recomputed from the null returns; carry and value scores use the real inputs, so each score keeps its own persistence. The A21 family line's 110 trials are scored, section 4's reality check is run with the same draw rule (A3, stride 1, every trial's BSS draws kept), and the step-down is computed; each replicate must have the line's 683 draws. The critical level α* is the smaller of 0.10 and the 40th smallest of the 400 replicates' family p values, stepping down past ties so that at most 40 replicates are at or below it (k = floor(0.10 × 401) = 40). A replicate in which no trial is tested counts as not rejecting. If no level above 0 qualifies, α* is 0, A21 admits nothing and its step-down is not computed. Under the null model the real family p is then at or below α* with probability at most 40/401, an exact Monte Carlo test. Conditional on the replicates drawn, the size at α* (when the test is oversized at 0.10) is random with mean about 0.10 and sd about 0.015. α* is calibrated on the family p over all 110 trials, which is conservative for the rule: a trial on P4, P6 or P7, or with BSS ≤ 0, can set the family p without being admitted. The calibration file also records, per panel, its trials' observed studentised t across the replicates (mean t², 95th percentile, maximum, and the share of replicates in which the panel ranks first), so the power left to each panel can be read beside α*. No calibration replicate (seeds 1 to 400) of this design was computed before this amendment was committed; timing runs used seed 0, and did not show its p. The calibration's workers run only under its coordinator, which refuses if the calibration file exists or is committed, if the step-down has written anything, unless the rules, ledger, family lines and code are committed and unchanged, and unless the ledger's family A trials and the raw files are the A21 family line's.
  - **Rule, as corrected.** A family A trial meets A21 if its BSS > 0, its net Sharpe > 0 and its BSS step-down adjusted p ≤ α*. It is admitted to the short list with A21 only if its panel has a member holdout (P1, P2, P3, P8, P9, P10 or P11), since Stage 3 cannot confirm a trial on P4, P6 or P7 on held-out members; those trials stay in the step-down's maxima, as they were part of the search. Ranking and caps are A21's. If the owner removes an entry admitted by A21 in the section 6 review, its place is not filled from family A's lower-ranked trials. For a family A trial's place on the short list with A21, the calibrated step-down stands in for section 1's condition on section 4's p; section 4's p stays the pre-registered result and is reported beside it.
  - **A stricter Stage 3 bar.** An entry admitted only by A21 enters Stage 3's Holm procedure with p′ = min(1, 2p) in place of its one-sided placebo p. Holm orders the list by these values, with m the number of entries in `config-v2.json`, and the Stage 3 report gives both p and p′. The factor 2 is a fixed penalty set before the run, not a derived correction: in the review's model above, it brings the pass rate of a null entry selected at z ≈ 3 from about 25% to about 15%, not to 5%. The entry's Stage 3 report says that its held-out members are contemporaneous with the exploration data and names every echo of them that A17 or A18 lists.
  - **Missing draw values.** Each step of the step-down counts only the draws on which every trial in its maximum (the trials ranked at or below it, and every trial not tested) is finite. The report and the line record each step's p before the running maximum and the draws it counted.
  - **The run.** `scripts/v2/stepdown.ts` refuses unless family A's latest line in `families.jsonl` is the grid-2 line with SHA-256 e1eeab6af03c7f0370aca8461f127bf0fb20f92ebe39ad7094027398c9e900da (110 trials, 683 draws, G 70, stride 1); unless the calibration is committed and was computed by `stepdown-calibrate.ts` with the settings above, on these 110 trials and raw files, every replicate with 683 draws and its level the rule's, from a clean tree with the current protocol, and no rule, ledger, family line or code file has changed since its commit; and if `stepdown.jsonl` holds an A21 line, or `stepdown-2.json` (or a staged copy of it) exists or is committed. It writes the report to a temporary file, appends the line, then moves the report into place; if the append fails the staged report is removed. Both files are committed together right after the run. An entry admitted only by A21 is marked "post hoc (A21)".
  - **What α* does not cover.** The calibration checks the family p under a complete null with simulated returns. It does not check the step-down's lower-ranked trials under partial nulls, or return dynamics other than the null's. It cannot raise the level above 0.10, so it does not restore power to the panels whose observed t is compressed; no change to the test's design for power is made after seeing results. Nor does it remove the selection effect on Stage 3; the doubled p reduces it.
