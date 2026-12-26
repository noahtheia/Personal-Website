# Signals v2: exploration results (exploratory)

**Exploratory.** These results come from one run of the committed 70-trial grid (`research/v2/grid-1.json`) on exploration data only. Under the quarantine, held-out members and returns before 1964 were never read.

- **Run:** 2026-12-22 17:14 UTC, from commit 3388b40 with a clean tree. The rules, code and data manifest were committed and pushed before the run.
- **Record:** every trial is in `research/v2/trials.jsonl`, each family's reality check in `research/v2/families.jsonl`, and the full output in `research/v2/exploration.json`.
- **Reading this:** nothing here is a confirmed result. Confirmation is Stage 3: one run on the held-out members and the pre-1964 data, after the Stage 2 freeze (`research/v2/PROTOCOL.md` section 6).

## What the run says

- **Family A (relative value within a panel) beats its noise test.**
  - **The test:** the best Brier skill among its 64 trials beats 95.8% of 690 placebo draws, which re-score all 64 trials on shifted outcomes each time. So p = 0.042, under the 0.10 bar. Net Sharpe gives p = 0.039.
  - **Who meets the rule:** 13 trials meet the selection rule (Brier skill > 0, net Sharpe > 0, family p ≤ 0.10).
  - **The short list:** the protocol allows two per family, ranked by Brier skill:
    1. **Commodity groups, 60–12-month reversal (value), 3-month horizon:** BSS +0.70%, net Sharpe 0.43, deflated Sharpe 0.41.
    2. **US equity factors, 12-month momentum, 3-month horizon:** BSS +0.63%, net Sharpe 0.18, deflated Sharpe 0.03.
  - **Just below the cut:** FX carry at 3 months (BSS +0.62%, IC 0.12 for the 3-month horizon) and factor momentum at 6 months.
- **Industry momentum has the strongest edge but weak Brier skill.** At the 1-month horizon, the 12-month (skip 1) momentum book on the 24 explored US industries earns a net Sharpe of 0.50 (Newey–West t 3.8, deflated Sharpe 0.95), the best of any trial. Its Brier skill is only +0.15% (+0.27% at 3 months), so it ranks below the cut. Section 1 ranks by Brier skill and breaks ties with deflated Sharpe, and the rule is applied as written.
- **What fails:**
  - country equity momentum and value (P1): every trial has negative Brier skill;
  - bond and FX momentum;
  - every combination signal outside the factors.
- **Family B (trend confirmation) does not meet the rule.**
  - Its reality-check p is 0.21, uncalibrated until Stage 2.
  - The trend tilts' net Sharpe (0.23 on factors, 0.08 on industries) is far below buy-and-hold (1.03 and 0.51).
  - So under the rule, v1's trend signal has no v2 candidate to confirm on pre-1964 data.
- **Family D (Treasury curve slope) shows the largest Brier skill of all, but is reported only, never confirmed.** BSS is +1.95% at 3 months, p 0.035 (uncalibrated), deflated Sharpe 0.96. Its tilt's net Sharpe (0.27) is half that of holding the curve (0.55).

**Size of the effects.** Brier skill of half a percent means the forecasts move only a little from the base rate. A 3-month relative event is still close to a coin flip. The edge comes from many small, scaled bets, not from confident calls.

## Every trial

Sorted by Brier skill.
- **BSS and log skill:** against expanding climatology.
- **IC:** rank information coefficient. A dash means the trial is directional with one member a month.
- **Net Sharpe:** the tilt book scaled to 10% volatility, net of costs.
- **DSR:** deflated Sharpe when the trial was run, against the family's trials so far.
- **Meets rule:** section 1's rule. Family D is never short-listed.

| Family | Panel | Signal | h | BSS | Log skill | IC | Net Sharpe | NW t | DSR | Meets rule | Short list |
|---|---|---|---|---|---|---|---|---|---|---|---|
| D | US Treasury curve | Slope 10y–2y | 3 | +1.95% | +1.43% | – | 0.27 | 1.70 | 0.96 | yes |  |
| D | US Treasury curve | Slope 10y–2y | 1 | +1.22% | +0.89% | – | 0.29 | 1.89 | 0.99 | yes |  |
| A | Commodity groups | Reversal 60–12m (value) | 3 | +0.70% | +0.51% | 0.101 | 0.43 | 2.63 | 0.41 | yes | **yes** |
| A | US equity factors | Momentum 12m (skip 1) | 3 | +0.63% | +0.46% | 0.082 | 0.18 | 1.67 | 0.02 | yes | **yes** |
| A | G10 currencies | Carry | 3 | +0.62% | +0.45% | 0.124 | 0.19 | 1.36 | 0.06 | yes |  |
| A | US equity factors | Momentum 6m (skip 1) | 3 | +0.42% | +0.30% | 0.071 | 0.18 | 1.83 | 0.03 | yes |  |
| A | Commodity groups | Reversal 60–12m (value) | 1 | +0.41% | +0.29% | 0.088 | 0.45 | 2.98 | 0.57 | yes |  |
| A | 10-year bonds | Carry | 1 | +0.37% | +0.26% | 0.078 | 0.08 | 1.43 | 0.04 | yes |  |
| A | US equity factors | Combination | 3 | +0.35% | +0.25% | 0.062 | 0.12 | 1.31 | 0.01 | yes |  |
| A | G10 currencies | Carry | 1 | +0.28% | +0.20% | 0.075 | 0.18 | 1.26 | 0.05 | yes |  |
| A | US industries | Momentum 12m (skip 1) | 3 | +0.27% | +0.19% | 0.070 | 0.47 | 3.42 | 0.75 | yes |  |
| A | 10-year bonds | Carry | 3 | +0.22% | +0.16% | 0.083 | 0.09 | 1.21 | 0.02 | yes |  |
| A | US industries | Momentum 12m (skip 1) | 1 | +0.15% | +0.11% | 0.052 | 0.50 | 3.77 | 0.95 | yes |  |
| A | US equity factors | Momentum 6m (skip 1) | 1 | +0.13% | +0.09% | 0.062 | 0.14 | 1.69 | 0.02 | yes |  |
| A | US equity factors | Momentum 12m (skip 1) | 1 | +0.12% | +0.08% | 0.067 | 0.22 | 1.98 | 0.05 | yes |  |
| B | US equity factors | Trend 12m | 1 | +0.11% | +0.07% | 0.086 | 0.23 | 1.96 | 0.84 | no |  |
| A | US equity factors | Momentum 3m (skip 1) | 3 | +0.00% | +0.00% | 0.039 | -0.10 | 0.01 | 0.00 | no |  |
| A | 10-year bonds | Momentum 3m | 1 | -0.00% | -0.00% | -0.038 | -0.32 | 0.90 | 0.02 | no |  |
| A | US equity factors | Reversal 60–12m (value) | 1 | -0.00% | -0.00% | -0.015 | 0.13 | 1.10 | 0.01 | no |  |
| A | 10-year bonds | Momentum 3m | 3 | -0.02% | -0.01% | -0.060 | -0.16 | 1.06 | 0.03 | no |  |
| A | US industries | Combination | 1 | -0.02% | -0.01% | 0.033 | 0.29 | 2.66 | 0.38 | no |  |
| A | US industries | Momentum 6m (skip 1) | 1 | -0.02% | -0.02% | 0.031 | 0.21 | 2.23 | 0.24 | no |  |
| A | Commodity groups | Momentum 3m | 1 | -0.02% | -0.02% | -0.031 | -0.21 | -0.41 | 0.00 | no |  |
| A | US industries | Reversal 60–12m (value) | 1 | -0.02% | -0.02% | -0.022 | 0.27 | 1.89 | 0.20 | no |  |
| A | US equity factors | Combination | 1 | -0.03% | -0.02% | 0.044 | 0.10 | 1.38 | 0.01 | no |  |
| B | US equity factors | Trend 12m | 3 | -0.03% | -0.03% | 0.079 | 0.16 | 1.40 | 0.62 | no |  |
| A | US industries | Momentum 6m (skip 1) | 3 | -0.04% | -0.03% | 0.039 | 0.29 | 2.66 | 0.29 | no |  |
| A | US industries | Momentum 3m (skip 1) | 1 | -0.04% | -0.03% | 0.020 | 0.06 | 1.59 | 0.09 | no |  |
| A | 10-year bonds | Momentum 6m | 1 | -0.05% | -0.04% | -0.053 | -0.25 | 0.43 | 0.01 | no |  |
| A | Country equities | Momentum 3m (skip 1) | 1 | -0.06% | -0.04% | 0.010 | -0.11 | 0.19 | 0.46 | no |  |
| A | US equity factors | Momentum 3m (skip 1) | 1 | -0.06% | -0.04% | 0.026 | -0.13 | 0.05 | 0.00 | no |  |
| A | Country equities | Momentum 3m (skip 1) | 3 | -0.06% | -0.04% | -0.014 | -0.25 | -0.99 | 0.06 | no |  |
| A | Commodity groups | Momentum 3m | 3 | -0.07% | -0.05% | -0.021 | -0.06 | 0.32 | 0.00 | no |  |
| A | Country equities | Reversal 60–12m (value) | 1 | -0.07% | -0.05% | -0.006 | -0.25 | -1.22 | 0.03 | no |  |
| A | Commodity groups | Combination | 1 | -0.07% | -0.05% | 0.027 | -0.08 | 0.18 | 0.00 | no |  |
| A | Country equities | Combination | 1 | -0.08% | -0.06% | 0.025 | -0.21 | -0.63 | 0.08 | no |  |
| A | US industries | Combination | 3 | -0.09% | -0.07% | 0.040 | 0.29 | 2.53 | 0.27 | no |  |
| A | Country equities | Momentum 6m (skip 1) | 1 | -0.09% | -0.07% | 0.019 | -0.10 | 0.05 | 0.43 | no |  |
| A | Commodity groups | Momentum 6m | 1 | -0.09% | -0.07% | 0.002 | -0.21 | -0.58 | 0.00 | no |  |
| A | Commodity groups | Momentum 12m | 1 | -0.11% | -0.08% | 0.006 | -0.26 | -1.10 | 0.00 | no |  |
| B | US industries | Trend 12m | 1 | -0.12% | -0.09% | 0.055 | 0.08 | 0.72 | 0.76 | no |  |
| A | Country equities | Momentum 12m (skip 1) | 1 | -0.12% | -0.09% | 0.022 | -0.03 | 0.25 | 0.60 | no |  |
| A | Country equities | Momentum 6m (skip 1) | 3 | -0.14% | -0.10% | 0.021 | -0.10 | -0.18 | 0.33 | no |  |
| A | Country equities | Momentum 12m (skip 1) | 3 | -0.16% | -0.11% | 0.000 | -0.09 | -0.26 | 0.32 | no |  |
| A | 10-year bonds | Combination | 1 | -0.16% | -0.11% | 0.007 | -0.61 | -2.49 | 0.00 | no |  |
| A | US equity factors | Reversal 60–12m (value) | 3 | -0.16% | -0.11% | -0.034 | 0.14 | 0.87 | 0.01 | no |  |
| A | Commodity groups | Combination | 3 | -0.17% | -0.12% | 0.031 | -0.30 | -1.42 | 0.00 | no |  |
| A | 10-year bonds | Reversal 60–12m (value) | 1 | -0.18% | -0.13% | 0.009 | -0.56 | -2.45 | 0.00 | no |  |
| A | US industries | Reversal 60–12m (value) | 3 | -0.18% | -0.13% | -0.030 | 0.11 | 0.82 | 0.03 | no |  |
| A | Commodity groups | Momentum 12m | 3 | -0.18% | -0.13% | -0.039 | -0.04 | 0.22 | 0.00 | no |  |
| A | Country equities | Reversal 60–12m (value) | 3 | -0.19% | -0.14% | -0.033 | -0.12 | -0.54 | 0.11 | no |  |
| A | Country equities | Combination | 3 | -0.19% | -0.14% | 0.005 | -0.23 | -0.96 | 0.03 | no |  |
| A | Commodity groups | Momentum 6m | 3 | -0.21% | -0.15% | 0.024 | -0.13 | -0.36 | 0.00 | no |  |
| A | US industries | Momentum 3m (skip 1) | 3 | -0.21% | -0.16% | 0.023 | 0.10 | 1.51 | 0.07 | no |  |
| A | 10-year bonds | Combination | 3 | -0.24% | -0.17% | 0.005 | -0.20 | -0.18 | 0.00 | no |  |
| A | 10-year bonds | Reversal 60–12m (value) | 3 | -0.24% | -0.17% | 0.010 | -0.37 | -1.69 | 0.00 | no |  |
| B | US industries | Trend 12m | 3 | -0.24% | -0.18% | 0.079 | -0.07 | -0.34 | 0.22 | no |  |
| A | G10 currencies | Momentum 6m | 3 | -0.28% | -0.20% | 0.006 | -0.09 | -0.35 | 0.00 | no |  |
| A | G10 currencies | Reversal 60–12m (value) | 1 | -0.28% | -0.21% | 0.020 | 0.21 | 1.46 | 0.10 | no |  |
| A | 10-year bonds | Momentum 6m | 3 | -0.31% | -0.22% | -0.047 | -0.12 | 0.47 | 0.01 | no |  |
| A | G10 currencies | Momentum 6m | 1 | -0.33% | -0.24% | -0.026 | -0.19 | -0.87 | 0.00 | no |  |
| A | G10 currencies | Reversal 60–12m (value) | 3 | -0.36% | -0.27% | -0.005 | 0.16 | 1.08 | 0.05 | no |  |
| A | 10-year bonds | Momentum 12m | 1 | -0.37% | -0.27% | -0.015 | -0.45 | -1.31 | 0.00 | no |  |
| A | G10 currencies | Momentum 3m | 3 | -0.43% | -0.31% | -0.067 | 0.01 | 0.67 | 0.01 | no |  |
| A | G10 currencies | Momentum 12m | 1 | -0.45% | -0.33% | -0.017 | -0.12 | -0.40 | 0.00 | no |  |
| A | G10 currencies | Combination | 3 | -0.46% | -0.34% | -0.004 | 0.04 | 0.55 | 0.01 | no |  |
| A | G10 currencies | Momentum 12m | 3 | -0.47% | -0.34% | -0.036 | -0.12 | -0.60 | 0.00 | no |  |
| A | 10-year bonds | Momentum 12m | 3 | -0.51% | -0.37% | -0.022 | -0.40 | -1.63 | 0.00 | no |  |
| A | G10 currencies | Combination | 1 | -0.53% | -0.39% | 0.014 | 0.02 | 0.64 | 0.01 | no |  |
| A | G10 currencies | Momentum 3m | 1 | -0.69% | -0.51% | -0.030 | -0.24 | -0.95 | 0.00 | no |  |

## Next (needs the owner's review)

- **Stage 2:** freeze `config-v2.json` with the short list, and run the null-size calibration once. It adds the A5 cases: drift, persistent and overlapping scores.
- **Stage 3:** one confirmatory run of the short list on the 11 held-out countries, the 25 held-out industries, the 5 held-out currencies and the pre-1964 data, with Holm across the list. It is published whatever the result.
- **Nothing reaches the site's Signals page before Stage 3.** v2 signals start as tilts with their probability and record (Stage 4).
