# Signals v2, Stage 3: the one confirmatory run

Run once on 2026-12-27, from commit b20cd7a with the frozen `config-v2.json` (amendments A38 and A39). The full report is `research/v2/stage3.json`, as the run wrote it. It is not repeated.

## Result

Two of the four entries are confirmed.

| Entry | Scored on | Brier skill (exploration) | Net Sharpe (exploration) | Adjusted p | Holm bar | Verdict |
|---|---|---|---|---|---|---|
| 1. Anomaly momentum, 3 months | 104 held-out US anomaly portfolios, 1937 to 2025 | +1.17% (+1.07%) | 0.85 (0.63) | 0.0051 | 0.0125 | **Confirmed** |
| 3. Commodity reversal, 3 months | 14 held-out commodities, 1975 to 2026 | +0.86% (+0.64%) | 0.50 (0.48) | 0.0054 | 0.0167 | **Confirmed** |
| 5. Anomaly trend, 1 month | anomaly portfolios before 1964 | +0.09% (+0.36%) | −0.09 (0.45) | 0.0788 | 0.025 | Not confirmed |
| 2. Bond carry, 3 months | 17 held-out bond markets, 1994 to 2026 | +1.81% (+0.81%) | 0.68 (0.31) | 0.0827 | 0.05 | Not confirmed |

- **Adjusted p** is the placebo p of the Brier skill, doubled for entries 1, 2 and 3 because they were admitted after results were seen (A23, A28). Holm's procedure takes the entries in order of p and stops at the first that misses its bar.
- **The same-sign rule** holds for entries 1, 3 and 5.
- **Before the run,** all eight exploration results were reproduced with no difference.

## What limits each result

**Entry 1 is confirmed, but its skill comes from before the papers were published.** When each held-out portfolio counts only from the January of its paper's publication year, the Brier skill is −0.26% (p = 0.92) and the net Sharpe 0.27. Exploration showed the same pattern (+0.06% and 0.29). This variant is reported only and does not change the verdict. It is still the better guide to what the signal would do now.
- The portfolios were chosen and signed with hindsight by the papers that found them, and many held-out ones are close relatives of explored ones.
- The net Sharpe leaves out the cost of rebalancing the stocks inside each portfolio, so it overstates what could be earned.
- The data end in 2025-12, so entry 1 has no live forecast in v2 (A33 (i)).

**Entry 3 is confirmed on a small, volatile set.**
- Its book fell 79% from peak to trough, net of cost. Its largest month, +41%, came from potassium chloride in 2004-08; without that month the net Sharpe is 0.48.
- Its deflated Sharpe probability, which allows for the 110 trials searched, is 0.15. The confirmation is of its probabilities, not of its book.
- The prices are monthly averages, not prices at which a trade could be made.
- Some held-out commodities echo explored ones, such as triple superphosphate and phosphate rock.

**Entry 2 has the highest Brier skill and is still not confirmed.** Its raw p of 0.041 doubles to 0.083. It keeps its label, "not confirmed at Stage 3", and can never become a call in v2.

**Entry 5 did not hold up.** Its book lost money before 1964, when simply holding the same portfolios did well (net Sharpe 2.05).
- On the broad set, which adds the held-out portfolios after 1964, its p is 0.0008. That set was declared in advance as reported only, so it does not count (A33 (b)). In the protocol's model, an entry with no real effect would pass on it 15% to 53% of the time at the 5% level.

**Both confirmations carry a higher risk of error than 5%.** Held-out members share their months with explored ones. In A23's model, an entry with no real effect that looked this strong in exploration would pass about 15% of the time.

## Against the predictions written in advance (A33 (j), A34 (b))

| | Predicted, hopeful / cautious | Result |
|---|---|---|
| At least one entry passes Holm | 40% / 15% | yes, two |
| Entry 1: Brier skill; net Sharpe | 0.62% / 0.15%; 0.49 / 0.29 | 1.17%; 0.85 |
| Entry 2 | 0.46% / 0.08%; 0.22 / 0.09 | 1.81%; 0.68 |
| Entry 3 | 0.35% / 0.04%; 0.37 / 0.21 | 0.86%; 0.50 |
| Entry 5 | 0.17% / −0.03%; 0.34 / 0.18 | 0.09%; −0.09 |
| Combined book, net Sharpe | 0.3 to 0.6 | 0.80 |

Entries 1, 2 and 3 beat the hopeful figure; entry 5 fell short of it.

## The combined book (reported only)

It holds all four entries in three equal sleeves, as declared before the run, including the two that were not confirmed.

| | Net Sharpe | Net maximum drawdown | Net Sharpe at twice the cost |
|---|---|---|---|
| Combined book, 1943 to 2026 | 0.80 | 38.3% | 0.71 |
| Variant that caps large weights | 0.89 | 12.7% | 0.80 |

The forecast for live months stays at 0.2 to 0.4 (A33 (j)). Live, the anomaly sleeve is held in cash.

**The Century check** (A28, reported only): AQR's fixed-income carry factor earned 0.27% a month from 1926-07 to 1963-12, with a Newey–West t of 3.7.

## What follows

- **Entry 3** can be shown as a tilt, with its probability and record. It can become a call only after 36 live months with positive Brier skill and a positive net Sharpe (section 6). Its first live formation month is 2027-01.
- **Entry 1** has no live forecast in v2. If a later release extends its data, those forecasts go in a separate log labelled "delayed issue, not live" and never count toward a call.
- **Entry 2** stays in the live log, labelled as not confirmed. **Entry 5** has the same data limit as entry 1.
- **Nothing on the site changes** with this file. The live log's code is not written yet (A35 (g)).
  - *Later on 2026-12-27:* it now is (amendment A41; `scripts/v2/live.ts`), and the Signals page shows entry 3 as a tilt. No live forecast has been made.
