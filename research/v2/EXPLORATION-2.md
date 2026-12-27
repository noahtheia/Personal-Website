# Signals v2: second exploration run (exploratory)

**Exploratory.** These results come from one run of the committed 48-trial second grid (`research/v2/grid-2.json`, amendment A20) on exploration data only. Under the quarantine, held-out members and returns before 1964 were never read.

- **Run:** 2026-12-22, finished at 22:11 UTC, from commit 2ab8135 with a clean tree. The amendments (A17 to A20), holdout lists, grid, code and data manifest were committed and pushed before the run read any return of the new panels.
- **Record:** every trial is in `research/v2/trials.jsonl` (lines 71 to 118). Each family's reality check is in `research/v2/families.jsonl` (lines 4 and 5). The full output is in `research/v2/exploration-2.json`.
- **Cross-grid check:** before appending anything, the runner re-scored grid 1's 68 trials in families A and B on the same data, and every one matched its ledger line.
- **Reading this:** nothing here is a confirmed result. Confirmation is Stage 3: one run on the held-out members and the pre-1964 data, after the Stage 2 freeze (`research/v2/PROTOCOL.md` section 6).

## What the run says

- **Family A no longer passes its noise test.**
  - **The result:** its reality check now covers all 110 relative trials of both grids (amendment A20). The best Brier skill among them beats 82.3% of 683 placebo draws, so p = 0.177, above the 0.10 bar. Net Sharpe gives p = 0.251.
  - **The consequence:** by the section 1 rule, no family A trial meets the rule. That includes grid 1's short list (commodity-group reversal and factor momentum at 3 months), whose own statistics are unchanged.
  - **Why the bar rose:** the test compares the best Brier skill across all of the family's trials with the best across the same trials on placebo draws. Its statistic is not standardised by each trial's own noise. The likely reason is P10: its 14 explored currencies are few and volatile, so its placebo Brier skills can spread widely and set the bar for every panel. The record does not say which panel's trial gives each placebo maximum, so this is an inference. The best observed trial is itself a P10 trial (carry, +2.00%), and the placebo maximum matches or beats it 17.7% of the time.
  - **What it means:** this is the multiple-testing price the protocol set before the run. It also exposes a design weakness: an unstandardised maximum across panels of very different noise loses power to the noisiest panel. See "Decision needed" below.
- **The strongest new results** (exploratory, none meets the rule):
  - **Emerging-market carry (P10):** Brier skill +2.00% at 3 months, the largest of any trial in either grid. IC 0.20, net Sharpe 0.51, Newey–West t 2.6.
  - **Emerging-market momentum (P10, 6 months):** +1.67% at 3 months. At 1 month the net Sharpe is 0.51 (t 3.3, deflated Sharpe 0.76 at the run).
  - **Anomaly momentum (P9, 12 months, skip 1):** +1.07% at 3 months. Its net Sharpe is 0.63 at 3 months and 0.67 at 1 month (t 4.2), the best edge in either grid. This is factor momentum across US anomaly portfolios. Read it with A17's hindsight caveat: the predictors are chosen and signed by their papers' own results.
  - **Single-commodity reversal (P8, 60–12 months):** +0.64% at 3 months, net Sharpe 0.48 (t 2.9). It repeats grid 1's commodity-group reversal (+0.70%) one level down, across 26 single commodities.
  - **Anomaly reversal (P9, 60–12 months):** +0.68% at 3 months, net Sharpe 0.63, but a negative IC (−0.08), so its Brier skill does not come from ranking.
- **What fails:**
  - single-commodity momentum: every trial is near zero Brier skill, with negative net Sharpe;
  - country value-factor momentum and reversal (P11): near zero;
  - FX value from real exchange rates (A18): negative on P3 (−0.00% and −0.26%) and on P10 (−0.09% and −0.27%);
  - emerging-market reversal.
- **Family B (trend) passes on P9 only.**
  - **The test:** six trials, p = 0.042, which is uncalibrated until Stage 2 (A5).
  - **The trials:** 12-month trend on the US anomaly portfolios meets the rule at both horizons. Brier skill is +0.36% at 1 month and +0.38% at 3 months; net Sharpe 0.45 and 0.40; deflated Sharpe 0.97 and 0.89 over the family's six trials.
  - **The caveat:** holding every anomaly portfolio (the buy-and-hold book, A5) has a net Sharpe of 2.58, because each portfolio is signed to earn a positive return in its paper's sample. The trend tilt adds forecasting skill beyond that base rate, but little as a strategy beside it. Part of its skill may be the post-publication decline of anomalies. The Stage 2 robustness variant pre-registered in A17 (each predictor's months before its paper's publication year blanked) tests this.
- **The short list by rule:** P9 12-month trend at 3 months and at 1 month. Both are provisional (A12): they become binding only if the Stage 2 null-size calibration supports family B's p.

**Size of the effects.** The largest Brier skill, 2%, still means forecasts close to the base rate. A 3-month relative event remains near a coin flip; the edge, where there is one, comes from many small, scaled bets.

## Decision needed

*Decided on 2026-12-22: the owner chose option 2, written as amendment A21 and corrected before its run by A23. Its result is in the next section.*

The protocol's result stands: family A has no short-list entry from grids 1 and 2. Whether to change how family A is tested is the owner's decision. Any change now is made after seeing these results and must be labelled as such. Options:

1. **Keep the result.** The short list is P9 trend (provisional). Stage 2 calibrates family B.
2. **Add a labelled amendment for a studentised reality check.** Each trial's statistic would be standardised by its own spread across the placebo draws (Hansen 2005), with a step-down (Romano and Wolf 2005) so that more than one trial can be identified. It would be computed once on the same 110 trials and draws and reported beside the pre-registered p, never in place of it. A family A entry it admits would carry the post-hoc label into Stage 3. Stage 3's held-out test with Holm is what protects against false confirmation, and selection on exploration data cannot weaken it. *(Withdrawn by amendment A23 before the test ran: held-out members are contemporaneous with the exploration data and some are echoed in it, so selection can weaken Stage 3; and the test's nominal level is not its size. A23 calibrates the level and doubles an A21 entry's Stage 3 p.)*
3. **Split family A by asset class** (equities, FX, commodities, US anomalies) for future grids only, declared before they run.

## Amendment A21: the studentised step-down (post hoc, 2026-12-23)

**Post hoc.** A21 was written after this run's results were seen, at the owner's choice (option 2 above). Adversarial reviews before its run found its nominal level unreliable, so A23 corrected it: a calibrated level, admission only on panels with member holdouts, and a doubled Stage 3 p for any entry it admits. Section 4's p, 0.177, stays the pre-registered result. A21 is reported beside it, never in its place.

- **The calibration (A23), run once.** 400 null replicates, seeds 1 to 400, computed from commit 232e244 in 2.7 hours. Each keeps family A's real panel shapes, calendars, members, missing months and carry and value inputs, and replaces returns with a fat-tailed, volatility-clustering null.
  - **The step-down's size at the nominal 0.10:** its family p was at or below 0.10 in 36 of 400 replicates (9.0%). The rule takes α* as the smaller of 0.10 and the 40th smallest replicate p, so **α* = 0.10**.
  - **Per panel:** the observed studentised t is compressed on P10, the emerging-market currencies (null mean t² 0.13, maximum 1.7, never the top trial). On the other nine panels the null mean t² is 0.92 to 1.15. So A21 had almost no power on P10, and P10 trials not being admitted says little against them.
  - **Section 4's test on the same nulls** never had a p at or below 0.10, and its smallest was 0.126. *Descriptive only, not a test the protocol specifies:* 8 of the 400 null replicates had a section 4 p at or below the observed 0.177. On these shapes, section 4's p is far from its nominal size.
  - Record: `research/v2/stepdown-calibration.json`, committed (480233c) before the step-down ran.
- **The step-down, run once** from commit 480233c, on grid 2's family A line (110 trials, 683 draws).
  - It first reproduced section 4's p of 0.177 exactly.
  - **Family p: 0.037**, under α* = 0.10. On the null replicates, 15 of 400 had a family p at or below 0.037. The net Sharpe step-down's family p is 0.051 (reported only).
  - **10 trials meet A21:** BSS > 0, net Sharpe > 0, and adjusted p ≤ 0.10.
  - **7 are admitted.** P4 and P6 have no member holdout, so their three trials cannot be confirmed.
  - Record: `research/v2/stepdown.jsonl` and `research/v2/stepdown-2.json`, committed together (d51ab72).

| Panel | Signal | h | BSS | Net Sharpe | Studentised t | Adjusted p | Admitted |
|---|---|---|---|---|---|---|---|
| Commodity groups (P6) | Reversal 60–12m | 3 | +0.70% | 0.43 | 7.17 | 0.037 | no (no member holdout) |
| Commodity groups (P6) | Reversal 60–12m | 1 | +0.41% | 0.45 | 7.15 | 0.037 | no (no member holdout) |
| US industries (P2) | Momentum 12m (skip 1) | 1 | +0.15% | 0.50 | 6.05 | 0.052 | yes |
| Government bonds (P4) | Carry | 1 | +0.37% | 0.08 | 5.61 | 0.059 | no (no member holdout) |
| US anomaly portfolios (P9) | Momentum 12m (skip 1) | 1 | +0.59% | 0.67 | 5.54 | 0.063 | yes |
| US industries (P2) | Momentum 12m (skip 1) | 3 | +0.27% | 0.47 | 5.13 | 0.068 | yes |
| US anomaly portfolios (P9) | Combination | 1 | +0.22% | 0.38 | 4.85 | 0.075 | yes |
| US anomaly portfolios (P9) | Momentum 12m (skip 1) | 3 | +1.07% | 0.63 | 4.83 | 0.076 | yes |
| Single commodities (P8) | Reversal 60–12m | 3 | +0.64% | 0.48 | 4.76 | 0.084 | yes |
| Single commodities (P8) | Reversal 60–12m | 1 | +0.28% | 0.53 | 4.64 | 0.092 | yes |

The next trials are P9 momentum 6m at h = 1 (adjusted p 0.125), P10's combination at h = 1 (0.221) and P10 carry at h = 1 (0.314). Every trial's statistics are in `stepdown-2.json`.

- **The short list with A21**, under section 1's caps (two per family, ranked by Brier skill):
  - **Family A, post hoc (A21):**
    - anomaly momentum, P9, 12 months, h = 3: BSS +1.07%, net Sharpe 0.63, adjusted p 0.076;
    - single-commodity reversal, P8, h = 3: BSS +0.64%, net Sharpe 0.48, adjusted p 0.084.
  - **Family B, provisional (A12):** P9 12-month trend at h = 3 and h = 1, unchanged.
- **How to read them.**
  - **Stage 3 bar:** each A21 entry enters Stage 3's Holm procedure with p′ = min(1, 2p). Its report says that its held-out members are contemporaneous with the exploration data, and names every echo A17 lists. For P9 those are near-variant predictors on both sides of the holdout and the hindsight in how predictors are chosen and signed; A17's Stage 2 robustness variant (months before each paper's publication blanked) now applies to both P9 entries. For P8 they are the P6 overlap and P2's Gold and Mines.
  - **Related entries:** P9 anomaly momentum (cross-sectional) and P9 trend (time-series) are two forms of factor momentum on the same panel. If both confirm, that is not two independent findings.
  - **Grid 1's commodity-group reversal** has the largest studentised t of all, but P6 cannot be confirmed. P8's single-commodity reversal is the confirmable form of the same hypothesis, and it is on the list.

## Every grid-2 trial

The columns are as in `research/v2/EXPLORATION.md`, sorted by Brier skill.
- **IC:** a dash means the trial is directional.
- **DSR:** the deflated Sharpe when the trial was run, against the family's trials so far. The final DSR over all 110 family A trials is lower and is in `exploration-2.json` (book.dsr).
- **Meets rule:** section 1's rule, with the family p of this run.

| Family | Panel | Signal | h | BSS | Log skill | IC | Net Sharpe | NW t | DSR | Meets rule | Short list |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A | EM and pre-euro currencies | Carry | 3 | +2.00% | +1.47% | 0.201 | 0.51 | 2.58 | 0.16 | no |  |
| A | EM and pre-euro currencies | Momentum 6m | 3 | +1.67% | +1.20% | 0.179 | 0.44 | 2.96 | 0.37 | no |  |
| A | EM and pre-euro currencies | Combination | 3 | +1.51% | +1.10% | 0.155 | 0.47 | 2.75 | 0.29 | no |  |
| A | EM and pre-euro currencies | Carry | 1 | +1.19% | +0.87% | 0.147 | 0.51 | 2.73 | 0.18 | no |  |
| A | US anomaly portfolios | Momentum 12m (skip 1) | 3 | +1.07% | +0.70% | 0.124 | 0.63 | 4.08 | 0.73 | no |  |
| A | EM and pre-euro currencies | Combination | 1 | +1.03% | +0.75% | 0.114 | 0.42 | 2.43 | 0.38 | no |  |
| A | EM and pre-euro currencies | Momentum 3m | 3 | +0.84% | +0.60% | 0.124 | 0.25 | 1.64 | 0.17 | no |  |
| A | EM and pre-euro currencies | Momentum 6m | 1 | +0.71% | +0.51% | 0.113 | 0.51 | 3.32 | 0.76 | no |  |
| A | US anomaly portfolios | Reversal 60–12m (value) | 3 | +0.68% | +0.42% | -0.081 | 0.63 | 3.29 | 0.56 | no |  |
| A | US anomaly portfolios | Momentum 6m (skip 1) | 3 | +0.66% | +0.46% | 0.095 | 0.52 | 3.35 | 0.50 | no |  |
| A | Single commodities | Reversal 60–12m (value) | 3 | +0.64% | +0.47% | 0.087 | 0.48 | 2.87 | 0.54 | no |  |
| A | US anomaly portfolios | Momentum 12m (skip 1) | 1 | +0.59% | +0.39% | 0.099 | 0.67 | 4.23 | 0.88 | no |  |
| A | EM and pre-euro currencies | Momentum 3m | 1 | +0.41% | +0.29% | 0.101 | 0.21 | 1.26 | 0.32 | no |  |
| A | US anomaly portfolios | Momentum 6m (skip 1) | 1 | +0.39% | +0.27% | 0.077 | 0.42 | 2.64 | 0.38 | no |  |
| B | US anomaly portfolios | Trend 12m | 3 | +0.38% | +0.20% | – | 0.40 | 2.25 | 0.89 | yes | **yes** |
| B | US anomaly portfolios | Trend 12m | 1 | +0.36% | +0.22% | – | 0.45 | 2.63 | 0.98 | yes | **yes** |
| A | US anomaly portfolios | Reversal 60–12m (value) | 1 | +0.36% | +0.24% | -0.061 | 0.65 | 3.64 | 0.69 | no |  |
| A | US anomaly portfolios | Combination | 3 | +0.29% | +0.20% | 0.075 | 0.40 | 2.53 | 0.13 | no |  |
| A | Single commodities | Reversal 60–12m (value) | 1 | +0.28% | +0.20% | 0.065 | 0.53 | 3.20 | 0.79 | no |  |
| A | US anomaly portfolios | Momentum 3m (skip 1) | 3 | +0.24% | +0.16% | 0.067 | 0.27 | 1.82 | 0.08 | no |  |
| A | US anomaly portfolios | Combination | 1 | +0.22% | +0.15% | 0.065 | 0.38 | 2.43 | 0.18 | no |  |
| A | US anomaly portfolios | Momentum 3m (skip 1) | 1 | +0.21% | +0.15% | 0.059 | 0.27 | 1.86 | 0.16 | no |  |
| A | EM and pre-euro currencies | Momentum 12m | 1 | +0.20% | +0.14% | 0.072 | 0.37 | 2.24 | 0.24 | no |  |
| A | EM and pre-euro currencies | Momentum 12m | 3 | +0.19% | +0.11% | 0.123 | 0.34 | 2.05 | 0.11 | no |  |
| A | Country value factors | Momentum 3m (skip 1) | 3 | +0.05% | +0.03% | 0.076 | 0.28 | 1.89 | 0.01 | no |  |
| A | Single commodities | Momentum 3m | 3 | +0.01% | +0.01% | -0.023 | -0.08 | -0.50 | 0.00 | no |  |
| A | Single commodities | Momentum 6m | 3 | +0.01% | +0.01% | -0.032 | 0.04 | 0.26 | 0.00 | no |  |
| A | G10 currencies | Value (real exchange rate) | 1 | -0.00% | -0.00% | 0.025 | 0.24 | 1.50 | 0.07 | no |  |
| A | Single commodities | Combination | 1 | -0.00% | -0.00% | 0.022 | -0.08 | -0.53 | 0.00 | no |  |
| A | Country value factors | Reversal 60–12m (value) | 1 | -0.00% | -0.00% | -0.034 | 0.01 | 0.06 | 0.00 | no |  |
| A | Country value factors | Momentum 12m (skip 1) | 1 | -0.02% | -0.01% | 0.027 | 0.30 | 1.69 | 0.01 | no |  |
| A | Single commodities | Momentum 12m | 3 | -0.02% | -0.01% | -0.016 | 0.04 | 0.28 | 0.00 | no |  |
| A | Country value factors | Momentum 6m (skip 1) | 1 | -0.02% | -0.01% | 0.037 | 0.23 | 1.49 | 0.01 | no |  |
| A | Single commodities | Momentum 3m | 1 | -0.02% | -0.01% | -0.003 | -0.34 | -2.20 | 0.00 | no |  |
| A | Single commodities | Momentum 12m | 1 | -0.02% | -0.02% | 0.009 | -0.16 | -1.00 | 0.00 | no |  |
| A | Single commodities | Momentum 6m | 1 | -0.03% | -0.02% | -0.010 | -0.10 | -0.63 | 0.00 | no |  |
| A | Country value factors | Momentum 6m (skip 1) | 3 | -0.04% | -0.03% | 0.074 | 0.37 | 2.33 | 0.04 | no |  |
| A | Country value factors | Combination | 1 | -0.05% | -0.03% | 0.020 | 0.16 | 0.99 | 0.00 | no |  |
| A | Country value factors | Momentum 3m (skip 1) | 1 | -0.06% | -0.04% | 0.018 | 0.04 | 0.27 | 0.00 | no |  |
| A | Single commodities | Combination | 3 | -0.07% | -0.05% | 0.012 | -0.34 | -2.02 | 0.00 | no |  |
| A | EM and pre-euro currencies | Reversal 60–12m (value) | 1 | -0.08% | -0.05% | -0.050 | -0.44 | -2.43 | 0.00 | no |  |
| A | EM and pre-euro currencies | Value (real exchange rate) | 1 | -0.09% | -0.07% | -0.051 | -0.10 | -0.59 | 0.00 | no |  |
| A | Country value factors | Reversal 60–12m (value) | 3 | -0.11% | -0.08% | -0.068 | 0.02 | 0.13 | 0.00 | no |  |
| A | Country value factors | Combination | 3 | -0.12% | -0.09% | 0.059 | 0.28 | 1.78 | 0.01 | no |  |
| A | Country value factors | Momentum 12m (skip 1) | 3 | -0.14% | -0.10% | 0.060 | 0.26 | 1.45 | 0.01 | no |  |
| A | EM and pre-euro currencies | Reversal 60–12m (value) | 3 | -0.24% | -0.17% | -0.045 | -0.07 | -0.39 | 0.00 | no |  |
| A | G10 currencies | Value (real exchange rate) | 3 | -0.26% | -0.19% | 0.019 | 0.28 | 1.77 | 0.10 | no |  |
| A | EM and pre-euro currencies | Value (real exchange rate) | 3 | -0.27% | -0.20% | -0.063 | -0.11 | -0.55 | 0.00 | no |  |

## Next (needs the owner's review)

- **The owner's review of the short list** (four entries: two post hoc A21 entries from family A and two provisional family B entries), then Stage 2: freeze `config-v2.json` and run the null-size calibration once, with A17's P9 robustness variant declared and ledgered for each P9 entry.
- **Stage 3:** one confirmatory run of the short list on the held-out members and the pre-1964 data, with Holm across the list. Beside each result it states the disclosures of A17 to A19, including the echoes across panels. It is published whatever the result.
- **Nothing reaches the site's Signals page before Stage 3.**
