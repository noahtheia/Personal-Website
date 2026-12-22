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
