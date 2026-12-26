# Signals v2: Stage 2 results and your keep-or-remove review

*Written 2026-12-25 against commit f9d81d2, for the owner's section 6 review (A33's Stage 2 order, step 4). Everything here is exploratory. No held-out return has been read. Terms and labels are those of `REVIEW-STAGE2.md`.*

**Decided on 2026-12-25 (UTC).** The owner answered: "yes, remove entry 4 and keep going". Entry 4 is removed and not replaced. Entries 1, 2, 3 and 5 go on, so Stage 3's test has four entries. The decision is recorded as A34 in `PROTOCOL.md` section 14. The rest of this packet is as it was when the owner decided.

## 1. The short version

- **The two calibrations removed nothing.** Entries 2, 4 and 5 are no longer provisional. All five entries are on the list until you decide.
- **The three anomaly-portfolio entries are much weaker after publication.** When each portfolio counts only from its paper's year, entry 1's net Sharpe falls from 0.63 to 0.29, entry 5's from 0.45 to 0.24, and entry 4's from 0.40 to about zero.
- **Entries 4 and 5 are nearly the same bet.** Their net returns correlate at 0.97, and each correlates with entry 1 at 0.84 to 0.89.
- **Recommendation: remove entry 4; keep 1, 2, 3 and 5.** The earlier provisional recommendation was to keep all five. Sections 3 and 4 explain the change. It is a close call, and keeping all five is also sound.

| # | Entry | What Stage 2 found | Recommendation |
|---|---|---|---|
| 1 | US anomaly portfolios, 12-month momentum, 3 months ahead | About half the net Sharpe is left after publication | Keep |
| 2 | Government bonds, carry, 3 months ahead | Its p passes the calibrated 0.05 level | Keep |
| 3 | Single commodities, 5-year reversal, 3 months ahead | One month supplied 23% of its gross return; its Sharpe is higher without that month | Keep |
| 4 | US anomaly portfolios, own 12-month trend, 3 months ahead | Its p passes the calibrated 0.10 level, but it duplicates entry 5 and has no edge after publication | **Remove** |
| 5 | As entry 4, 1 month ahead | As entry 4, but some edge is left after publication | Keep |

No entry can be added, and a removed entry is not replaced.

## 2. What ran

Each step ran once, from a committed tree, with no refusal and no rerun.

| Step | Run from | Record | Outcome |
|---|---|---|---|
| 1. Diagnostics (A33 (e)) | 3bebadf | `a33-diagnostics.json` | All 14 trials it reports were reproduced |
| 2. Family F's calibration (A28) | 2e95f34 | `f-calibration.json` | Level stays 0.05; entry 2 stays |
| 2. Family B's calibration (A33 (b)) | c1572f9 | `b-calibration.json` | Level stays 0.10; entries 4 and 5 become binding |
| 3. Family I's grid (A33 (g)) | 1ea37d3 | `exploration-4.json`, 3 ledger lines | Reported only; decides nothing |

## 3. What was found

### The calibrations support entries 2, 4 and 5 [measured]

Each calibration ran the family's own test on 400 simulated markets with no real effect.

| Family | Simulated markets that passed at the stated level | Calibrated level | The family's p | Result |
|---|---|---|---|---|
| F (entry 2) | 2.5% at 0.05 | 0.05 | 0.0256 | Stays |
| B (entries 4 and 5) | 9.75% at 0.10 | 0.10 | 0.0419 | Stay |

Neither test passes too easily. F's is stricter than its stated rate.

### After publication, the anomaly entries weaken [measured]

Family I repeats entries 1, 4 and 5 with each portfolio's returns blanked before January of its paper's year.

| Entry | Brier skill: all months → after publication | IC | Net Sharpe | Net t |
|---|---|---|---|---|
| 1 | +1.07% → +0.06% | 0.124 → 0.076 | 0.63 → 0.29 | 4.08 → 1.52 |
| 4 | +0.38% → −0.19% | 0.084 → −0.007 | 0.40 → −0.01 | 2.25 → −0.03 |
| 5 | +0.36% → +0.08% | 0.078 → 0.024 | 0.45 → 0.24 | 2.63 → 1.26 |

- **None of the three is clearly different from zero after publication.** The family's p is 0.44. It is uncalibrated and decides nothing.
- **This is not a clean measure of decay.** The variants also start later (first forecasts 1986 to 1990, against 1975 to 1978), score fewer portfolios (43 to 54 a month, against 95) and have less data to learn from. The committed records cannot separate these causes.
- **It fits what others found.** Published anomalies keep about 0.42 of their return after publication [literature: McLean and Pontiff 2016]. Entry 1 keeps 0.46 of its net Sharpe, and entry 5 keeps 0.54.

### The five entries are about three bets [measured]

Correlations of the books' monthly net returns, over common months:

| | 2 | 3 | 4 | 5 |
|---|---|---|---|---|
| **1** | 0.00 | 0.00 | 0.89 | 0.84 |
| **2** | | −0.10 | 0.00 | −0.01 |
| **3** | | | 0.02 | 0.02 |
| **4** | | | | 0.97 |

Bonds, commodities and anomaly portfolios are unrelated to each other. Entries 1, 4 and 5 are mostly one bet.

### No entry depends on its largest month, but entry 3 is concentrated [measured]

| # | Largest month | Book's gross return | Main member (held weight) | Net Sharpe: all months → without it |
|---|---|---|---|---|
| 1 | 1978-10 | −27% | MaxRet (−0.13) | 0.63 → 0.71 |
| 2 | 1983-08 | −24% | New Zealand (−1.08) | 0.31 → 0.37 |
| 3 | 2007-09 | +99% | Phosphate rock (3.07) | 0.48 → 0.62 |
| 4 | 2000-02 | +31% | tang (0.05) | 0.40 → 0.37 |
| 5 | 2000-02 | +29% | tang (0.05) | 0.45 → 0.43 |

- **Entry 3** held about three times its capital in phosphate rock when the price jumped. That month is 23% of the sum of its monthly gross returns since 1983. Its Sharpe rises without the month, because the month adds more risk than return.
- The same phosphate-rock month is the largest in 9 of the 10 single-commodity trials, so it reflects how these books size positions more than the reversal signal itself.
- Family H's capped variant (A33 (f), step 5) would show how a cap on single positions changes the combined book.

## 4. Your decision

Odds are [theory], from the model in `REVIEW-STAGE2.md` section 5, re-run with 4,000,000 draws. It reproduces that packet's table. Each cell gives the odds if held-out signals are as strong as in exploration, 20% weaker, or half as strong.

| Remove | At least one entry confirms | Entry 2 or 3 confirms (the only possible live calls) |
|---|---|---|
| Nothing | 59% / 37% / 14% | 26% / 14% / 5% |
| **Entry 4 (recommended)** | 62% / 40% / 15% | 29% / 16% / 6% |
| Entries 4 and 5 | 65% / 42% / 15% | 34% / 20% / 7% |
| Entries 1, 4 and 5 | 37% / 23% / 9% | 37% / 23% / 9% |

**Why remove entry 4**
- It repeats entry 5: the same signal on the same portfolios, with returns that correlate at 0.97.
- It is the weaker of the two in net Sharpe, both over all months and after publication, where nothing is left.
- With four entries, Stage 3's bars ease slightly for the others.

**Why keep the rest**
- **Entry 5:** its Stage 3 test uses months before 1964, which share no month with exploration. That makes it the cleanest test on the list.
- **Entry 1:** it has the best chance of confirming. A pass would show that the pattern was real in the past. It would not show that it still pays: entries 1, 4 and 5 can never become live calls in v2.
- **Entries 2 and 3:** they are the only ones that can become live calls. Both have weaknesses: entry 2's net t is 1.78 and its worst net drawdown 52%, and entry 3 is concentrated.

**If you care only about live calls,** removing 1, 4 and 5 gives entries 2 and 3 their best odds, but it lowers the chance that anything confirms from 37% to 23% at 20% weaker signals.

**What removal does not do.** It reads no held-out data and changes no recorded result. It is a judgement made after seeing exploration results, and `config-v2.json` will record it as yours.

## 5. For the record

- **Family E's calibration (A28) was not run.** E placed no entry (p 0.0514 against 0.05), and A33 names only B's and F's.
- **One checklist figure was corrected before F's run.** The lab's private checklist expected 190 bond pairs in F's correlation estimate, and the code used 149. The 190 came from rehearsals on synthetic full histories. The spans recorded in `a24-shapes.json` leave 149 pairs with at least the 36 common months the code requires. The code was right and did not change.
- **The predictions in A33 (j) stand.** Stage 2 may annotate a row for a removed entry but never changes a number.
- **Next steps in A33's order:** family H's combined book (step 5), the amendment for live data fetches (step 6), Stage 3's code with a synthetic dry run (step 7) and the freeze (step 8). None has started. The freeze and the one Stage 3 run each need your approval.
