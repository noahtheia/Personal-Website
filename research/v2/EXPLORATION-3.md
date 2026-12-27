# Signals v2: third exploration run (exploratory)

**Exploratory, post hoc family (A24).** These results come from one run of the committed four-trial third grid (`research/v2/grid-3.json`, amendment A29) on exploration data only. Families E and F, their levels and their one-entry caps were set by the lead after grid 2's family A result was seen (A24, A28). A24 was drafted before A23's calibration and A21's step-down results were committed, and revised after them; A24 lists each revision and treats it as possibly informed by those results. The revisions include F's signal and timing, the book's volatility-scale lag on P12 and P13 (which enters every E and F net Sharpe) and the rule that picks a family's entry. An E or F entry is provisional (A28), and its p is uncalibrated until Stage 2. Under the quarantine, no statistic used P12's 55 or P13's 17 held-out members, or any return before 1964.

- **Data:**
  - **Fetched once:** `npm run v2:fetch:fred` ran once, between about 14:26 and 14:30 UTC on 2026-12-23, from commit cdf8c0d.
  - **Committed before the fetch:** amendments A24 to A32, the holdout lists and the grid.
  - **What it fetched:**
    - the four AQR workbooks, pinned by SHA-256 (AQR keeps no vintages and rebuilds its full history at each update);
    - P13's 74 OECD series through FRED, each requested at FRED vintage 2026-12-22.
  - **Pins and shapes:** the pins (`research/v2/a24-pins.json`) and the shape report (`research/v2/a24-shapes.json`) were committed (1286c3f) before the run.
  - **Shapes:** P12's exploration window starts in 1985-01 and P13's in 1964-07, as A26 computes them.
  - **AQR cross-check:** the three AQR factor workbooks agree on SMB, UMD and HML Devil in every exploration country-month they share (A26).
- **Pseudo-real-time:** both panels are (A25 R3, A26, A27).
  - **P12:** AQR rebuilds its full history at each update.
  - **P13:** every series is read as FRED held it on 2026-12-22.
  - **Timing:** each trial waits for its panel's publication gap. The timing is approximate on P12 for any month AQR posted later than its aim of about two months. It is also approximate on P13, whose lag is irregular, for any member whose month t reached FRED after the end of t + 2. The values are not as first published.
- **The book's volatility scale** lags by the panel's publication gap (A27):
  - on P12, the scale at the trade at the end of t + 2 uses book returns through t;
  - on P13, the scale at the trade at the end of t + 3 uses book returns through t + 1.
- **Run:** 2026-12-23, finished at 14:30 UTC, from commit 1286c3f with a clean tree.
- **Record:**
  - every trial is in `research/v2/trials.jsonl` (lines 119 to 122);
  - each family's reality check is in `research/v2/families.jsonl` (lines 6 and 7);
  - the full output is in `research/v2/exploration-3.json`, committed unedited (c00ff6d).
  - Families A, B and D were not re-scored (A29).
- **P13's licences:**
  - **What rests on the owner's decision:** 33 of P13's 74 series are used on the owner's decision of 2026-12-23 (A32), not under their holders' terms:
    - 24 of its 3-month rates, which the OECD attributes to benchmarks such as EURIBOR and LIBOR;
    - New Zealand's and Korea's 3-month rates and Finland's 10-year yield, whose holders' terms are unclear;
    - both series of Israel, South Africa and Costa Rica, whose central banks' website terms restrict reuse.
  - **Publication:** only derived statistics are published. That does not meet every holder's terms (A32, item 5).
  - **Still open:** section 11's three questions on the AQR and FRED consents.
  - **If the scope narrows:** if an answer, or the owner, narrows it, the affected cached files are deleted, and the outputs derived from them are withdrawn from the site and the PR. A later amendment records it (A24; A32, items 1 and 3). That covers E's results if P12's files are affected, and F's results, its entry included, if P13's are.
- **Sources:**
  - **P12** uses AQR Capital Management, LLC's Data Library:
    - Betting Against Beta (Copyright ©2014 Andrea Frazzini and Lasse Heje Pedersen);
    - Quality Minus Junk (Copyright ©2014 Cliff Asness, Andrea Frazzini and Lasse Heje Pedersen);
    - The Devil in HML's Details (Copyright ©2013 Cliff Asness and Andrea Frazzini).
  - **P13** uses OECD (2026), Main Economic Indicators (Interest rates: long-term government bond yields, 10-year; 3-month rates), accessed via FRED, Federal Reserve Bank of St. Louis.
  - This product uses the FRED® API but is not endorsed or certified by the Federal Reserve Bank of St. Louis.
- **Reading this:** nothing here is a confirmed result. Confirmation is Stage 3: one run on the held-out members, after the Stage 2 freeze (`research/v2/PROTOCOL.md` section 6, A28).

## What the run says

- **Family F, bond carry across countries (P13), meets its rule.**
  - **The test:** two trials, 742 placebo draws, family p = 0.026 (uncalibrated until Stage 2).
  - **The trials:** both horizons have positive Brier skill and positive net Sharpe:
    - at h = 3, BSS +0.81%, IC 0.11, net Sharpe 0.31 (Newey–West t 1.8);
    - at h = 1, BSS +0.46%, IC 0.09, net Sharpe 0.26 (t 1.5).
  - **The entry:** F places one entry, the trial with the higher Brier skill: **carry at h = 3**. It is provisional (A28) and marked post hoc family (A24).
  - **Its edge is thin.**
    - **Gross Sharpe:** 0.44 at h = 3 and 0.46 at h = 1. Costs of 20 bp take about 30% of it at h = 3 and about 45% at h = 1, where turnover is higher.
    - **The tails:** the gross book's returns have negative skew (−0.89 at h = 3) and fat tails (kurtosis 11 at h = 3, against 3 for a normal distribution). Its net drawdown reaches 52% at h = 3 and 61% at h = 1.
    - **The t-statistics:** neither net Sharpe has a Newey–West t above 2.
    - **Against its placebo draws, though,** F's edge holds up a little better than E's: its best net Sharpe has p = 0.036, against E's 0.043 (both uncalibrated; reported, not used).
  - **Tradability:** P13's returns are local-currency returns built from yields (A26).
    - Capital controls, foreign-investor limits and dual markets limit what a foreign investor could earn in several members' bonds.
    - A yield-based return does not capture default or restructuring losses.
    - So the book's returns are not necessarily what such an investor could have earned.
  - **Compared with earlier carry trials** (h = 1, then h = 3):
    - P4, the six developed bond markets (grid 1): BSS +0.37% and +0.22%, net Sharpe 0.08 and 0.09, at 10 bp;
    - P3, the G10 currencies (grid 1): BSS +0.28% and +0.62%, net Sharpe 0.18 and 0.19, at 5 bp;
    - P13, its 20 explored economies: higher than both on both measures, though charged 20 bp;
    - P10, emerging-market currencies (grid 2): still well above P13, at BSS +1.19% and +2.00% and net Sharpe 0.51 and 0.51, at 20 bp.
- **Family E, factor momentum across countries (P12), misses its rule by one draw.**
  - **The test:** two trials, 485 placebo draws, family p = 0.0514, above A28's 0.05 level.
    - **The count:** in 24 of the 485 draws the best Brier skill reached the observed best. The lab's p counts the observed alignment as one more draw: p = (1 + 24)/(1 + 485) = 0.0514 (`lib/v2/lab/reality-check.ts`). That is v1's placebo convention, and every family line since grid 1 has used it. With 23 such draws, p would have been 0.0494, and E would have placed one provisional entry.
    - **The protocol's wording:** section 4 calls the p "the share of draws whose maximum is at least the observed best". Read literally, that gives 24/485 = 0.0495, under 0.05. E is the first family whose verdict turns on the difference. The run reports the lab's p as committed. A28's lock bars any change to E's test after a grid-3 result is seen, and the owner's review is told of the difference.
    - **The level:** A28's 0.05 is E's half of section 1's 0.10, since two families at 0.05 together spend 0.10. Had E's trials been added to family A instead, neither could have met section 1's rule without beating family A's observed best of +2.00% (A29). Stage 2's calibration could only have lowered E's level: α* is at most 0.05 (A28).
  - **The trials:** both horizons have positive Brier skill, and each book has a strong net Sharpe:
    - at h = 3, BSS +0.86%, IC 0.12, net Sharpe 0.75 (t 2.9);
    - at h = 1, BSS +0.55%, IC 0.10, net Sharpe 0.86 (t 3.9).
  - **Its edge, with its caveats:**
    - **The comparison:** its net Sharpe ratios, 0.86 and 0.75, are the two highest of the 122 trials in the ledger. The next is US anomaly momentum's 0.67 (grid 2), whose t of 4.2 is higher.
    - **Why both overstate what could have been earned, and why E's evidence is weaker than its p says:**
      - P12's members, like P9's, are long-short returns as published, gross of their own trading costs; the 20 bp applies only to the tilt between them (P12's basis; A17).
      - BAB, QMJ and HML Devil are published, successful factors whose papers' samples end about 2012, so a momentum score across them partly reflects that hindsight (A26).
      - E's styles also move with P7's and P9's US factors, whose results were seen (A29).
  - **The result stands.**
    - A28's lock forbids any change to E's level, test, caps or entry rule after a grid-3 result is seen, and no grid-3 trial reaches the short list by another route.
    - So E places no entry, and family G (E's publication-year variant) does not run.
- **What the two families show together.**
  - **E is ahead on both objectives.** At each horizon E's trials score higher than F's on forecasting and on edge:
    - Brier skill +0.86% and +0.55%, against F's +0.81% and +0.46% (h = 3, then h = 1), with log skill and IC also higher;
    - net Sharpe 0.75 and 0.86, against 0.31 and 0.26.
  - **What separates them is the Brier skill reality check.** E's observed best is reached in 24 of its 485 placebo draws (p = (1 + 24)/(1 + 485) = 0.051), F's in 18 of 742 (p = (1 + 18)/(1 + 742) = 0.026). Each family's draws come from its own panel.
  - **The rule:** A28's rule, which replaces section 1's for these families, needs BSS > 0, net Sharpe > 0 and the family's Brier skill p ≤ 0.05. F meets it and E does not.

**Size of the effects.** The largest Brier skill here, +0.86%, means forecasts close to the base rate, as in grids 1 and 2. A relative event over 1 to 3 months stays near a coin flip. The edge comes from many small, scaled bets.

## How to read F's entry

- **It re-reads P4.**
  - **The overlap:** six of P13's 20 explored members are P4's (AU CH DE GB JP US), whose carry result was seen in grid 1 (A26).
    - Before 1970-02, every explored member is one of P4's.
    - From 1970-02 to 1998, 4 of its 5 to 11 explored members are (A29).
  - **So:** F's pass is weaker evidence than its level says.
- **Its first test without P4's members is not a test on untouched data.**
  - **Stage 3:** F's held-out members exclude P4's six (AT BE CL CO DK ES FI HU IE IL IN IS IT LT LU SE SI), so Stage 3 is the first test of F that does not re-read P4.
  - **The echoes:** the held-out bonds are contemporaneous with the explored ones and share world rate shocks. The Stage 3 report must name the echoes A26 lists (A28), among them:
    - before 1999, AT's, BE's and DK's bonds moved closely with Germany's;
    - in 1995 to 1998, held-out IT, ES, BE, AT, FI and IE converged with explored FR, NL, PT and GR.
- **Its p is uncalibrated.** Before Stage 2 freezes, A28 calibrates F's level once, on 400 null replicates (seeds 2001 to 2400) with A23's null model. If F's p of 0.026 is above that calibrated level (α*), the entry is removed and not replaced.
- **Its Stage 3 bar:**
  - **The scoring:** the entry is scored once on P13's held-out members alone: 17 are declared, and 16 ever have a return (LU has none; A26). Scoring starts in the first month in which at least 3 of them have a return.
  - **The bar:** it enters Holm with p′ = min(1, 2p), so it needs a held-out placebo p of 0.025 or less at Holm's most lenient step.
- **Its power is low.** The held-out set has a return for 1 to 3 members before 1985, up to 10 in 1995 to 1998, and 4 to 9 after 1999. So F's Stage 3 power is lower than E's would have been (A26).
- **The Century check:** at Stage 3, the mean monthly return of the Century of Factor Premia's Fixed income Carry column before 1964, with its Newey–West t, is reported beside the entry.
  - It is never a Holm entry and decides nothing.
  - It is not blind:
    - it is an in-sample replication of the Century paper's own data;
    - its outcome is partly known from the paper's published results;
    - six months of the column in the 1920s were printed in v1's research (A28).
- **Missing returns:** a held member's missing return counts as zero in the book (`lib/v2/lab/portfolio.ts`, step 4). That happened in 42 member-months at h = 1 and 65 at h = 3, against about 11 scored members a month over 584 and 580 book months.
- **The deflated Sharpe is not comparable across families.**
  - E's and F's final DSRs (0.997 to 1.000) deflate over their own family's two trials only; family A's final DSRs deflate over 110 trials.
  - In the table, each family's h = 1 trial ran first, so its DSR at the run deflates over that trial alone.
  - F's net DSR is 0.97 at h = 3 and 0.95 at h = 1.

## The merged short list

A28 assembles the short list frozen at Stage 2 from three records. Its caps are 2 per family for A and B, 1 each for E and F, and 8 in all.

| # | Family | Panel | Signal | h | BSS | Net Sharpe | Basis |
|---|---|---|---|---|---|---|---|
| 1 | A | US anomaly portfolios (P9) | Momentum 12m (skip 1) | 3 | +1.07% | 0.63 | post hoc (A21), step-down adjusted p 0.076; section 4's family p 0.177 |
| 2 | F | Government bonds by country (P13) | Carry | 3 | +0.81% | 0.31 | post hoc family (A24), provisional (A28), family p 0.026 uncalibrated |
| 3 | A | Single commodities (P8) | Reversal 60–12m | 3 | +0.64% | 0.48 | post hoc (A21), step-down adjusted p 0.084; section 4's family p 0.177 |
| 4 | B | US anomaly portfolios (P9) | Trend 12m | 3 | +0.38% | 0.40 | section 1, provisional (A12), family p 0.042 uncalibrated |
| 5 | B | US anomaly portfolios (P9) | Trend 12m | 1 | +0.36% | 0.45 | section 1, provisional (A12), family p 0.042 uncalibrated |

- **Holm's m** is the number of entries in `config-v2.json`. With five entries, m = 5 in Stage 3. It falls if the owner removes an entry or a Stage 2 calibration removes one (F's α*, A28; family B's, A12). It rises only if a later amendment adds an entry from trials it declares before they run (A28's lock).
- **Related entries:** entries 1, 4 and 5 are forms of factor momentum on the same panel. If they confirm together, that is not three independent findings. Entry 2 is the only fixed-income entry, and the only one outside US data and commodities.

## What comes next

1. **The owner's review** of the short list (section 6), before Stage 2 (A21, A23), including whether each entry can be confirmed on held-out members. An entry the owner removes is not replaced.
2. **Stage 2, before the freeze,** with each step run once from a committed tree:
   - F's level, as above (A28);
   - family B's null-size calibration (A12);
   - A17's robustness variant for each P9 entry (entries 1, 4 and 5): the same trial with each predictor's months before its paper's publication year blanked. It is declared in a grid file and ledgered as its own trial before it runs.
   - A21's level is already calibrated (A23).
   - The code for the two calibrations and for the variant is not written yet. Each is reviewed and committed before it runs.
3. **The freeze:** `config-v2.json` with the short list, hashed.
4. **Stage 3, once:** on the member holdouts, and on the time holdout for family B. It is published whatever the result.
5. **The site:** nothing reaches the site's Signals page before Stage 3.

## Every grid-3 trial

- **The columns** are as in `research/v2/EXPLORATION-2.md`, sorted by Brier skill, with a family p column added.
- **NW t:** the Newey–West t of the net book return, as in `EXPLORATION-2.md`. In `EXPLORATION.md` (grid 1) that column is the gross book's t.
- **DSR:** the deflated Sharpe when the trial was run, against its family's trials so far.
- **Meets rule:** A28's rule (BSS > 0, net Sharpe > 0, family p ≤ 0.05).

| Family | Panel | Signal | h | BSS | Log skill | IC | Net Sharpe | NW t | DSR | Family p | Meets rule | Short list |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| E | International equity factors (P12) | Momentum 12m | 3 | +0.86% | +0.62% | 0.125 | 0.75 | 2.95 | 1.00 | 0.051 | no |  |
| F | Government bonds by country (P13) | Carry | 3 | +0.81% | +0.58% | 0.109 | 0.31 | 1.78 | 1.00 | 0.026 | yes | **yes** (provisional) |
| E | International equity factors (P12) | Momentum 12m | 1 | +0.55% | +0.40% | 0.095 | 0.86 | 3.91 | 1.00 | 0.051 | no |  |
| F | Government bonds by country (P13) | Carry | 1 | +0.46% | +0.33% | 0.094 | 0.26 | 1.49 | 1.00 | 0.026 | yes | no (one entry per family) |

| Family | Panel | h | Scored forecasts | Forecast months | Book months | Members a month | Gross Sharpe | Turnover a month | Net max drawdown |
|---|---|---|---|---|---|---|---|---|---|
| E | P12 | 1 | 16,406 | 1996-02 to 2026-07 | 1999-07 to 2026-10 (328) | 44.8 | 0.99 | 0.66 | 34% |
| E | P12 | 3 | 16,240 | 1996-04 to 2026-05 | 1999-11 to 2026-10 (324) | 44.9 | 0.83 | 0.42 | 40% |
| F | P13 | 1 | 6,860 | 1974-10 to 2026-07 | 1978-04 to 2026-11 (584) | 11.0 | 0.46 | 0.92 | 61% |
| F | P13 | 3 | 6,718 | 1974-12 to 2026-05 | 1978-08 to 2026-11 (580) | 10.9 | 0.44 | 0.59 | 52% |
