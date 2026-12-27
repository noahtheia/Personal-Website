# Signals v2: amendment A33 and your choices before Stage 2

> **Decided on 2026-12-23.** The owner approved A33 with the recommended answers: "yes, approve A33 with your recommendations". A33 is now section 13 of `research/v2/PROTOCOL.md`. The later decisions (5 to 7) are still open. The packet below is unchanged.

*Written 2026-12-23 against commit c8ae454. This asks you to approve A33 and answer its four choices. Your section 6 review of the short list (keep or remove entries) comes later, at Stage 2 step 4, once the P8 audit, the books' correlations, B's and F's calibrations and the P9 publication-year variants are committed. Nothing is confirmed yet: every result here is exploratory.*

**Labels.** [measured]: recomputed from the committed records. [theory]: a model or simulation; its inputs are partly assumptions, stated in section 5. [in-sample hindsight]: uses the outcomes being scored. [literature]: published work.

## 1. What you are deciding

**Now** (A33 quotes your answers when it is committed):

0. **Approve A33?** *Recommended: yes* (section 3).
1. **Which data decide family B's two entries at Stage 3?** (A33 choice 1) *Recommended: P9's months before 1964 only.*
2. **How strict is the check on B's p?** (A33 choice 2) *Recommended: the 10% level B was declared at.*
3. **Should the second, reported-only live log also cover F's held-out bonds?** (A33 choice 3) *Recommended: no, P8 only.*
4. **Should v2 publish its books' monthly returns?** (A33 choice 4) *Recommended: no; statistics only, as today (R5).*

**Later:**

5. **Keep or remove entries,** at your section 6 review. *Provisional recommendation: keep all five.* No entry can be added, and a removed entry is not replaced (A28).
6. **Approve the freeze** of `config-v2.json`, after reading Stage 2's results.
7. **Authorise the one Stage 3 run** and its publication, whatever the result.

Odds are given at s = 0.8 (held-out signals 20% weaker than in exploration), with s = 0.5 to 1.0 in brackets [theory].

## 2. The five entries

**Terms.**
- **Brier skill (BSS):** how much lower the forecasts' Brier error is than always forecasting the base rate; 0% is no better. Of v2's 122 trials, 20 exceed +0.5% and 8 exceed +1% [measured].
- **IC:** the rank correlation of forecasts with outcomes.
- **Tilt book, net Sharpe:** the book holds each member long or short in proportion to how far its forecast is from the base rate. Net Sharpe is its yearly return per unit of risk after trading costs (gross: before costs).
- **p, placebo draws:** the share of placebo runs (the same forecasts with their timing shifted) that did at least as well. Small is good: 0.026 is about 1 run in 40.
- **Family:** trials judged together by one test at one level. A ranks members against each other, B forecasts each asset's own direction from its trend, and F ranks bonds by carry, a family the lead created after seeing grid 2's results.
- **Post hoc:** admitted by a rule written after the results were seen. Such entries enter Stage 3 with their p doubled (p′ = 2p).
- **Calibration, provisional:** a simulation of 400 markets with no real effect checks that a family's test does not pass too easily. F's and B's entries are provisional until it runs, and are removed if it does not support their p.
- **Holm:** Stage 3's test across the list. The p values are sorted; the smallest must be at most 0.01, then 0.0125, 0.0167, 0.025 and 0.05. The first entry that misses its bar fails, and so does every entry after it. m is the number of entries (5).
- **Held out, echo, ρ:** held-out members were never read in exploration. An echo is a held-out member that moves with explored data (same years, near-duplicate portfolios, linked currencies), so an entry with no real effect can pass on it. ρ measures how strongly; 0 means no echo.
- **s:** the share of the exploration signal that survives on held-out data. Published anomalies keep about 0.74 of their return out of sample and 0.42 after publication [literature: McLean and Pontiff 2016].
- **Map, warm-up:** the map turns a signal into a probability. It needs 120 months of resolved outcomes before its first forecast.
- **Live log, tilt, call:** from the month after the freeze, forecasts are published as they are made, each shown as a tilt. A tilt can become a call only after 36 live months with positive Brier skill and net Sharpe (section 6).
- **k_wf, SE, t, skew, kurtosis:** k_wf is the factor that would have sized the forecasts right, judged after the fact (1 is right; below 1 is too bold). An SE is roughly the ± range of an estimate. A t of about 2 or more is the usual bar for a return not being luck. Negative skew means occasional large losses; kurtosis far above 3 means a few extreme months.
- **Panels:** P8 single commodities (World Bank); P9 US anomaly portfolios (Open Source Asset Pricing, OSAP); P13 government bonds (OECD data via FRED); P2 US industries and P7 US factors (Ken French); P3 and P10 currencies; P4 six large bond markets; P6 commodity groups.

| # | Entry | BSS: exploration → held-out, s = 0.8 / 0.5 | Net Sharpe (gross): exploration → held-out net, s = 0.8 / 0.5 | Stage 3 pass chance | Can it become a live call in v2? |
|---|---|---|---|---|---|
| 1 | US anomaly portfolios: 12-month momentum across them, 3 months ahead. A, post hoc | +1.07% → +0.62% / +0.15% | 0.63 (0.68) → 0.49 / 0.29 | 24% (7% to 43%) | No |
| 2 | Government bonds: carry, 3 months ahead. F, post hoc family | +0.81% → +0.46% / +0.08% | 0.31 (0.44) → 0.22 / 0.09 | 4% (2% to 8%) | Only if Stage 3 confirms it |
| 3 | Single commodities: 5-year reversal, 3 months ahead. A, post hoc | +0.64% → +0.35% / +0.04% | 0.48 (0.54) → 0.37 / 0.21 | 11% (3% to 20%) | Only if Stage 3 confirms it |
| 4 | US anomaly portfolios: each one's own 12-month trend, 3 months ahead. B | +0.38% → +0.18% / −0.03% | 0.40 (0.46) → 0.31 / 0.17 | 5% (2% to 8%) | No |
| 5 | As entry 4, 1 month ahead. B | +0.36% → +0.17% / −0.03% | 0.45 (0.54) → 0.34 / 0.18 | 5% (2% to 8%) | No |
| | At least one of the five | | | 37% (14% to 59%); expected confirmations 0.49 (0.16 to 0.87) | |

Exploration figures are [measured]. They are the best of 122 trials, so expect them to shrink. The held-out figures are A33's written predictions (A33 (j)) [theory]. Pass chances are [theory], with B scored on its pre-1964 months. "No": P9's data end 2025-12, and later releases give only delayed forecasts, which never count toward a call (A33 (i)). "Only if Stage 3 confirms it": A33 (j) bars an unconfirmed entry from ever becoming a call.

## 3. Your decisions now

**0. Approve A33?** *Recommended: yes, with your answers to choices 1 to 4.* A33 is the lead's amendment for Stages 2 to 4. It was written after every exploration result had been seen (so it is labelled post hoc) and before any held-out return is read. In plain words:
- (a) It fixes how Stage 3 scores entries 1, 3, 4 and 5, and states how A28's rule scores F, so nothing is chosen after held-out data are seen.
- (b) It sets which data decide family B's entries and how strictly B's p is checked (choices 1 and 2).
- (c) An entry that passes Holm is confirmed only if its held-out relation points the same way as in exploration. For F this is reported only.
- (d) It adds reported-only checks of calibration, tails and costs. Choice 4 decides whether the books' monthly returns are published.
- (e) Before your keep-or-remove review, it runs two checks on exploration data: an audit of entry 3's largest month, and the correlations of the five books.
- (f) It builds one combined book of the entries (family H), reported only and never confirmed. A33 predicts its held-out net Sharpe at 0.3 to 0.6, and 0.2 to 0.4 live, where only entries 2 and 3 trade [theory].
- (g) It tests the P9 publication-year variants in their own reported-only family (family I).
- (h) It lists every read Stage 3 makes and fixes the data files it reads, so nothing else can be read.
- (i) It sets the live log. Entries 1, 4 and 5 never issue live forecasts in v2. After Stage 3, a second, reported-only log covers all of P8's commodities, held-out ones included (choice 3).
- (j) It writes predictions down before Stage 3 and adds three live rules (below).
- (k) It reserves the data v2 has not read for a later v3 study.

Approving A33 does not approve A24 to A31, but A33 builds on them: family F, its 0.05 level and A28's lock stay as the lead set them after seeing grid 2's results. If you object to any of that, say so now. If you do not approve A33, Stage 2 cannot start, because the protocol does not yet say how entries 1, 3, 4 and 5 are scored at Stage 3.

**1. Which data decide family B's entries? (A33 choice 1)**
- *Recommended: P9's months before 1964 only.* This is the window the protocol named for confirming family B before any data were read (section 3; A20). These months share none with exploration, so a pass is cleaner evidence. Each B entry would pass about 5% of the time (2% to 8%), and the list would expect 0.49 confirmations [theory]. How many portfolios have data before 1964 stays unknown until Stage 3, because it is quarantined, so these odds rest on an assumed window size.
- *Alternative: the broad set* (held-out portfolios at all dates plus explored ones before 1964), entered at a doubled p. Each B entry would pass about 19% of the time (5% to 34%), and the list would expect 0.78 confirmations [theory]. The cost: those portfolios share exploration's years, so a B entry with no real effect would pass Holm's strictest bar 2% to 10% of the time (ρ = 0.3 to 0.8), against about 1% on the pre-1964 months [theory].
- Either way, the other set is scored and reported beside it, never in Holm.

**2. How strict is the check on B's p? (A33 choice 2)** Before your review, the lab simulates 400 markets with no real trend effect but with rising prices, fat tails and overlapping windows (A5), runs B's six-trial search in each, and records each market's best p. B's entries stay only if B's real p, 0.0419 (30 of 739 placebo draws did as well [measured]), is no worse than a cut-off set from those 400 results.
- *Recommended: the 10% cut-off* (the 40th best of 400), the level B was declared and selected at (section 1).
- *Alternative: the 5% cut-off* (the 20th best), the level A28 set for families E and F. Choosing it now, after seeing B's p, would tighten B's bar after the fact.

Chance that B's two entries are removed [theory: binomial count of 400 null replicates]:

| If B's test passes no-effect searches ... | Recommended (10%) | Alternative (5%) |
|---|---|---|
| at exactly its stated rate | under 0.1% | about 20% |
| 1.25 times too often | under 0.1% | about 55% |
| 1.5 times too often | 0.2% | about 85% |
| 2 times too often | about 11% | over 99% |

In A23's stylised tests with persistent scores, the type of test B uses ran at 0.9 to 1.3 times its stated rate [theory]. If B's entries go, the other entries' odds rise slightly (section 4). F's check is fixed by A28 at 5%: it would remove F with about a 10% chance if F's test passes no-effect searches 1.5 times too often, and about half the time at 2 times [theory].

**3. Should the second, reported-only live log also cover F's held-out bonds? (A33 choice 3)**
- *Recommended: no, P8 only.* F's held-out bonds are then read once, at Stage 3, and nothing v3 reserves is read month after month.
- *Alternative: yes, except Denmark and Sweden.* Five held-out bonds still publish (Chile, Colombia, Hungary, Israel and India), beside the 12 to 13 explored ones [measured: A26 spans and shape report], so you would see F's live accuracy on about 1.4 times as many forecasts. The log never counts toward a call or a withdrawal. The cost: each live month reads bond and rate series of five economies whose currencies are held out in P10 for v3, so v3 must treat them as touched echoes. Israel's two series are among the 33 whose terms the record finds restrictive (A32). Denmark's and Sweden's 3-month rates are part of P3's held-out DKK and SEK returns, so A33 excludes them in either case.

**4. Should v2 publish its books' monthly returns? (A33 choice 4)**
- *Recommended: no.* A33 keeps each book's monthly returns with the run's record in the git-ignored cache, commits their SHA-256, and publishes statistics of them (Sharpe ratios, correlations, the largest month), as R5 allows today.
- *Alternative: yes.* R5 then lists the books' monthly returns, and the README and method page change. Exposure, stated as fact (A32): entry 2's returns derive from P13's FRED files, 33 of whose 74 carry terms the record finds restrictive or unclear; P8's are World Bank prices (CC BY 4.0) less Ken French's T-bill rate, whose recorded terms are "summary statistics, charts and figures only; no redistribution"; P9's are OSAP's (CC BY 4.0) [measured: manifest]. Publishing them changes no forecast or result.

**What A33's live rules mean (A33 (i) and (j)).**
- Only entries 2 and 3 can ever issue live forecasts in v2.
- An entry that Stage 3 does not confirm is never a call. Section 6 did not require this; A33 adds it. So a v2 call needs entry 2 or 3 to confirm, which has about a 14% chance (5% to 26%) [theory], and then 36 live months with positive Brier skill and net Sharpe: about 2030 at the earliest.
- After 36 live months, an entry is withdrawn for good at the first month-end where its live Brier skill and net Sharpe are both zero or below, and a call reverts to a tilt at the first month-end where either is. Three years of returns are noisy: at A33's predicted net Sharpe for entries 2 and 3 (0.22 and 0.37), a real signal still shows a zero-or-negative live Sharpe after 36 months about 1 time in 3 and 1 time in 4 [theory: a Sharpe ratio's sampling sd ≈ 1/√years]. Withdrawal also needs Brier skill ≤ 0, which makes it rarer.

## 4. Later decisions

**5. Keep or remove entries** (your section 6 review, Stage 2 step 4). *Provisional recommendation: keep all five.* You decide with the P8 audit, the books' correlations and the calibrations in hand. In the planning review's simulation (section 5), removing an entry changes the odds as follows [theory]:

| Removed | Expected confirmations, s = 1.0 / 0.8 | At least one, s = 1.0 / 0.8 | Entry 2 or 3 confirms, s = 1.0 / 0.8 |
|---|---|---|---|
| none | 0.87 / 0.49 | 59% / 37% | 26% / 14% |
| entry 1 | 0.47 / 0.28 | 34% / 21% | 28% / 16% |
| entry 2 (F) | 0.89 / 0.52 | 59% / 38% | 23% / 13% |
| entry 3 | 0.74 / 0.44 | 52% / 33% | 9% / 5% |
| entry 4 or 5 | 0.88 / 0.50 | 62% / 40% | 29% / 16% |
| entries 4 and 5 | 0.89 / 0.51 | 65% / 42% | 34% / 20% |

Removing entry 1 or 3 costs a lot. Removing F or a B entry raises the odds slightly, because m falls and the remaining bars ease. The recommendation does not rest on these odds: each entry met the rule that admitted it, and dropping one on these odds would itself be a choice made after seeing results. F is one of the two entries that can trade live, and entries 4 and 5 are the only ones that met the protocol's original rule (section 1). v2's combined signals never beat their panel's best single signal on Brier skill or net Sharpe (0 of 20 [measured]; one of 20 did on gross Sharpe), though that best single signal is picked after the fact, which favours it.

**6. Approve the freeze.** *Recommended:* only after reading Stage 2's committed results: B's and F's calibrations, the P9 publication-year variants (family I), the P8 audit and the books' correlations, the combined book's exploration result (family H) and the tested Stage 3 code. The live log starts the month after the freeze (section 6).

**7. Authorise the one Stage 3 run.** *Recommended:* one run and its publication, whatever the result; there is no rerun. At s = 0.8 there is about a 63% chance that nothing confirms (41% to 86%) [theory].

## 5. Stage 3 odds

Expected confirmations out of five, then the chance of at least one [theory]:

| Strength on held-out data | B on pre-1964 months, raw p (recommended) | B on the broad set, raw p | B on the broad set, p′ = 2p (alternative) |
|---|---|---|---|
| s = 1.0, as in exploration | 0.87; 59% | 1.65; 73% | 1.45; 69% |
| s = 0.8 | 0.49; 37% | 0.93; 51% | 0.78; 46% |
| s = 0.5 | 0.16; 14% | 0.29; 20% | 0.23; 17% |

The middle column is for comparison only: A33 offers the broad set only at p′ = 2p.

- **How to read it.** At s = 0.8 there is about a 63% chance that nothing confirms. It is 41% if held-out signals are as strong as in exploration, and 86% at half strength. s = 1.0 is the hopeful case, and even s = 0.8 is slightly hopeful (section 2). Half the expected confirmations come from entry 1, which can never be a live call in v2.
- **If no signal is real.** If held-out data were independent of exploration, about 0.04 false confirmations would be expected, with a 3% chance of any [theory]. They are not independent for entries 1, 2 and 3, or for B's broad set, because their held-out members share exploration's years. In one echo model (A23's and A28's form: the exploration result selected at the threshold shown, the held-out result correlated ρ with it, a one-sided test), the chance that an entry with no real effect passes Holm's strictest bar is [theory]:

  | Entry (selected at) | ρ = 0 | 0.3 | 0.5 | 0.7 |
  |---|---|---|---|---|
  | 1 and 3 (exploration z ≥ 3, A23), p′ = 2p | 0.5% | 5% | 14% | 35% |
  | 2, F (1.88, A28's bar for its 0.05 level), p′ = 2p | 0.5% | 2% | 5% | 10% |
  | 4 and 5 (B's p of 0.042, score 1.73), pre-1964 months, raw p (recommended) | 1% | 4% | 8% | 14% |
  | 4 and 5 (the same), broad set, p′ = 2p (alternative) | 0.5% | 2% | 4% | 8% |

  The pre-1964 months share no month with exploration, so their ρ should be near 0, unless OSAP's hindsight signing (A17) links them. At Holm's most lenient bar (0.05) the rates are higher: for entries 1 and 3, 15% at ρ = 0.3 (A23's figure), 36% at 0.5 and 68% at 0.7; for F, 9%, 17% and 31% (A28's). No one knows ρ. A pass on same-year members shows that an effect carries to other members; only B's pre-1964 months and the live months test months that no exploration month echoes.
- **Sign.** The map can learn a reversed sign and still score. A33's same-sign rule counts a pass only if the held-out slope, as A33 defines it, has the exploration sign. Without echoes it removes about half of the false passes of entries 1, 3, 4 and 5 (none of F's), so expected false confirmations fall from about 0.04 to 0.02 [theory]. It does almost nothing about echo-driven false passes, which point the same way as exploration: it removes only a few percent of them [theory: the echo model with a two-sided test]. For F it is reported only, because A28 locks F's test.
- **Where the inputs come from.** The odds come from the planning review's simulation (a scratch script, not a committed record), re-implemented and run with 3,000,000 replicates; its own 40,000-replicate run agrees within 1 point. Each entry's held-out statistic is a unit normal around s × z × √r with a two-sided p, so a reversed sign can pass (see Sign). Entry 1 and each B entry correlate 0.3, the two B entries about 0.86, and F and entry 3 are independent of every other entry [theory]. No committed record documents z or r.
  - **z, the strength of the exploration evidence.** Entries 1 and 3's 2.61 and 2.59 reproduce from A21's t values (4.83, 4.76 [measured]) as z = √(√2 × t). F's 1.99 reproduces from its family p of 0.026 [measured] as z = √(q² − 1), with q the two-sided normal score of p; the one-sided normal score of 0.026 would give 1.94. Both conversions were reconstructed; the script does not record them. B's 2.10 could not be reconstructed: it needs a per-trial p of 0.020, which no record holds. The records give only a floor, for entry 4: its own p cannot exceed B's family p of 0.042, so its z is at least 1.77. Nothing caps it short of the placebo floor (p = 1/740, z 3.05); a six-way split of 0.042 (z 2.50) is not a cap, because B's P2 and P7 trials are far noisier than P9's and may supply most of the family's 30 exceedances. No record bounds entry 5's z.
  - **r, held-out data relative to explored data,** taken as a ratio of forecast counts. P9's 1.0 is close to its ratio of portfolios, 104/102 = 1.02 [measured], but entry 1's set also has months before 1964 that exploration never scored, so its r may be well above 1: at r = 1.5, entry 1 would pass 41% of the time at s = 0.8 (66% at s = 1.0) [theory]. P8's 0.55 is close to its ratio, 14/26 = 0.54 [measured]. F's 0.43 is close to the 0.44 implied by A26's spans by forecast count; by months it is 0.62, and F and P8 at 0.62 would give 0.53 expected confirmations at s = 0.8 [theory]. B's 0.25 (pre-1964) and 1.2 (broad) could not be reconstructed, because P9's pre-1964 coverage is quarantined; 0.25 would mean about 48 portfolios a month over 1940 to 1963 [theory].
  - **Sensitivity** [theory]. Holding r, expected confirmations at s = 0.8 run from about 0.47 (B's z at entry 4's floor of 1.77) to about 0.62 (B's z at 3.05 and F's at 2.28, half its p), and from 0.83 to 1.12 at s = 1.0. B's r from 0.10 to 0.75 gives 0.44 to 0.70 (0.78 to 1.27 at s = 1.0). With B's z and r both at those highs, about 1.15 (about 2.0 at s = 1.0).

## 6. Entry cards

### Entry 1. A · P9 · mom_1_12 · 3 months
*Admitted post hoc by A21: adjusted p 0.076 against a calibrated level of 0.10. Family A's own p, 0.177, failed [measured].*
- **Signal.** It ranks the explored US anomaly portfolios (about 95 a month [measured]) by past-12-month return, skipping the latest month, and forecasts which will beat the group average over the next 3 months.
- **Accuracy** [measured]. BSS +1.07%, log skill +0.70%, IC 0.124 (57,923 forecasts, 1975–2025). k_wf 0.80, slightly too bold, with SE 0.03 to 0.31 [theory]. Resized, BSS would have been 1.14% [in-sample hindsight].
- **Edge** [measured]. Net Sharpe 0.63 (gross 0.68): costs take 0.05 (8%) at turnover 0.53 a month. Net Newey–West t 4.08.
- **Tails.** Skew −0.36, kurtosis 14.4, net max drawdown 29% [measured]. No single month explains the tails: one carrying the skew would give kurtosis 4.8, not 14.4 [theory].
- **Stage 3.** 104 held-out portfolios at all dates, at p′ = 2p. **Live:** never in v2 (P9's data end 2025-12; a later release only feeds a "delayed issue, not live" log).
- **Investability.** Costs cover only the tilt between portfolios, not each portfolio's own trading, so net Sharpe is optimistic (A17). After costs and decay, the average published anomaly earns a few basis points a month [literature: Chen and Velikov 2023].
- **Echoes.** Held-out portfolios share the explored years, and some are near-duplicates of explored ones: held-out zerotrade1M of explored zerotrade6M and zerotrade12M, held-out cfp of explored CF, and held-out ReturnSkew3F of explored ReturnSkew [measured: holdout.json]. OSAP signs portfolios with hindsight (A17). Entries 1, 4 and 5 are two forms of factor momentum on one panel, not independent findings.
- **Licence.** OSAP, CC BY 4.0. No exposure [measured: manifest].

### Entry 2. F · P13 · carry · 3 months
*Post hoc family (A24): family p 0.026 (18 of 742 draws did as well) against 0.05. Not yet calibrated, so provisional (A28) [measured].*
- **Signal.** It ranks the explored government bonds (about 11 a month [measured]) by carry, the 10-year yield minus the 3-month rate, and forecasts which will beat the group average over 3 months. Its data are monthly averages published two months late, so it skips 3 months first (A27).
- **Accuracy** [measured]. BSS +0.81%, log skill +0.58%, IC 0.109 (6,718 forecasts, 1974–2026). k_wf 0.86, with SE 0.12 to 0.38 [theory].
- **Edge** [measured]. Net Sharpe 0.31 (gross 0.44): costs take 0.13 (29%) at turnover 0.59. Net t 1.78, below the usual bar of 2.
- **Tails.** Skew −0.89, kurtosis 11.1, net max drawdown 52% [measured]. Inferred largest month: about −25%; without it, Sharpe would be about 0.51 gross and 0.38 net [theory, inferred].
- **Stage 3.** Held-out bonds only. Their window opens in 1984-02, the first month with 3 of them, and after the map's warm-up about 8 bonds a month are scored from 1994-07 [theory, from A26's recorded spans]. It enters at p′ = 2p. AQR's Century bond-carry column before 1964 is reported beside it, never in Holm (A28); its outcome is partly known from the published paper, so it is not a blind check.
- **Live.** Yes, on the explored bonds, once the monthly fetch that a later amendment defines exists (A30).
- **Investability.** Returns are in local currency, built from monthly-average yields, with no default losses. Capital controls limit some markets. 65 missing member-months count as zero [measured].
- **Echoes.** Held-out bonds share the explored years. Before 1999 some moved closely with explored ones, through the Deutsche Mark bloc and euro convergence (A26). Six of the 20 explored bonds are P4's, whose carry result was seen. The holdout is keyed on currencies, so Stage 3 reads the bonds and 3-month rates of 12 economies whose currencies are held out in P10 (ATS, BEF, CLP, COP, ESP, HUF, ILS, INR, ISK, ITL) and P3 (DKK, SEK) [measured: holdout.json]. A33 (k) lists this for v3.
- **Licence** [measured: manifest]. All 74 FRED series rest on your A32 decision. 33 carry a note naming a holder, or for IL, ZA and CR a central bank, whose terms restrict reuse or are unclear. 16 of those notes are for EURIBOR, but P13 uses EURIBOR months only for Germany: other euro members leave P13 when they adopt the euro, so only their pre-euro national rates are used, and the record names no holder for those. 13 of the 33 are held-out economies' series, first read at Stage 3.

### Entry 3. A · P8 · rev_12_60 · 3 months
*Admitted post hoc by A21: adjusted p 0.084 against 0.10. Family A's p failed [measured].*
- **Signal.** It ranks the explored commodities (about 25 a month [measured]) by price change from five years ago to one year ago, favouring the biggest fallers, and forecasts which will beat the group average over 3 months. Prices are monthly averages, so it skips a month first (A1).
- **Accuracy** [measured]. BSS +0.64%, log skill +0.47%, IC 0.087 (13,953 forecasts, 1980–2026). k_wf 0.92, with SE 0.10 to 0.49 [theory]: about the right size.
- **Edge** [measured]. Net Sharpe 0.48 (gross 0.54): costs take 0.06 (11%) at turnover 0.46. Net t 2.87.
- **Tails.** Skew +12.7, kurtosis 233, net max drawdown 52% [measured]. The skew and kurtosis fit one month of about +100%; without it, Sharpe would rise to about 0.73 gross and 0.63 net, as that month adds more risk than return [theory, inferred]. BSS barely notices it, since outcomes count only as beat or not. A33's audit names the month and commodity before your review.
- **Stage 3.** 14 held-out commodities at all dates, each from when its price is a market price (A17), at p′ = 2p.
- **Live.** Yes, on the explored commodities, from the World Bank's monthly prices, once the same amendment defines their fetch.
- **Investability.** Returns are monthly-average prices less the T-bill rate, without roll yield. Some are import or contract prices, and some members cannot be traded directly (A17).
- **Echoes.** Held-out commodities fed P6's explored group indices, including all of energy. P2's explored Oil industry moves with held-out crude oil and gas (A17). v1 publishes statistics of AQR's Century commodity column, which includes held-out commodities (A26). The idea itself was seen on P6's groups in grid 1 (BSS +0.70%) [measured].
- **Licence.** World Bank, CC BY 4.0, plus Ken French's T-bill rate (statistics only). No exposure as v2 publishes today [measured: manifest].

### Entry 4. B · P9 · trend_12 · 3 months
*Section 1's own rule: family p 0.042 (30 of 739 draws did as well) against 0.10 [measured]. Not yet calibrated, so provisional (A12).*
- **Signal.** It treats each US anomaly portfolio on its own. Its past-12-month return, scaled against its own history (A4), forecasts whether its next 3 months' return is positive. The book goes long or short relative to each portfolio's base rate (A5).
- **Accuracy** [measured]. BSS +0.38%, log skill +0.20%, IC 0.084 (54,459 forecasts, 1978–2025). k_wf 0.72, with SE 0.05 to 0.46 [theory].
- **Edge** [measured]. Net Sharpe 0.40 (gross 0.46): costs take 0.06 (13%) at turnover 0.62. Net t 2.25. A5 compares the book with simply holding every portfolio, which scored a net Sharpe of 2.55, largely because OSAP signs each portfolio so that its in-sample return is positive (A17); neither figure could have been earned in real time.
- **Tails.** Skew +1.8, kurtosis 18.0, net max drawdown 52% [measured]. No single month carries the skew: one that did (about +37%) would by itself give kurtosis 18.0, leaving nothing for the other months. So the largest month is at most about +37%, and the records cannot say what Sharpe would be without it [theory, inferred].
- **Stage 3 (recommended set).** P9's months before 1964, never read in exploration; after the map's warm-up, forecasts cover at most about 1940 to 1963 [theory]. Coverage then is quarantined, so the inputs are assumptions; A33 fixes the start rule and how the map and base rate are fitted before those months are read.
- **Live and investability.** As entry 1.
- **Echoes.** The pre-1964 months share no month with exploration, but they come from the same portfolios, which OSAP signed with hindsight (A17). They are also likely to move with P2's and P7's pre-1964 months, which A33 reserves for v3 [theory: those months are quarantined]. The broad set shares exploration's years and near-duplicates.
- **Licence.** OSAP, CC BY 4.0. No exposure [measured: manifest].

### Entry 5. B · P9 · trend_12 · 1 month
*As entry 4, one month ahead. It shares B's p and calibration.*
- **Accuracy** [measured]. BSS +0.36%, log skill +0.22%, IC 0.078 (54,827 forecasts, 1977–2025). k_wf 0.73, with SE 0.05 to 0.48 [theory].
- **Edge** [measured]. Net Sharpe 0.45 (gross 0.54): costs take 0.09 (16%), from the highest turnover of the five (0.93). Net t 2.63.
- **Tails.** Skew +1.7, kurtosis 16.3, net max drawdown 42% [measured]. As for entry 4, no single month carries the skew (one that did would give kurtosis 17.0, above the 16.3 measured), so the largest month is at most about +35% [theory, inferred].
- **Stage 3.** As entry 4, with the same pass chances, since the simulation gives the two identical inputs; it moves almost in step with entry 4 (an assumed correlation of about 0.86).
- **Everything else.** As entry 4.

## 7. For the record (no decision needed)
- **Licences.** You set them aside in A32 ("ignore licenses for now"). Entries 1, 3, 4 and 5 carry no licence exposure as v2 publishes today; entry 2 carries all of it [measured: manifest]. A33 adds exposure only if you choose to publish the books' monthly returns (choice 4). Section 11's three licence questions stay open with you. If an answer narrows the scope, F's outputs are withdrawn (A32).
- **A23's corrections.** A23 withdrew two statements in the option you chose on 2026-12-22: that selecting on exploration data cannot weaken Stage 3, and that the step-down test runs at its stated level. Every A23 change makes admission harder.
- **Labels.** `config-v2.json` will mark entries 1 and 3 "post hoc (A21)", entry 2 "post hoc family (A24)" and "provisional (A28)", and entries 4 and 5 provisional (A12); what A33 adds is marked "post hoc (A33)". The lead set family F, its level and its cap after seeing grid 2's family A result. Beyond the data consent, you have approved nothing in A24 to A31.
- **Family E** missed its 0.05 level by one placebo draw. The lab's p is (1 + 24)/(1 + 485) = 0.0514; section 4's literal wording gives 24/485 = 0.0495 [measured]. A28's lock keeps the lab's p, so E has no entry.

## 8. Appendix: calibration (k_wf). Reported only; no decision.

k_wf = (ΔB + V)/(2V), from each trial's committed reliability table and Brier scores, where ΔB is the Brier gain over the base rate (column G of the table) and V is the spread of the forecasts [measured]. It is close to exact only when the base rate holds steady (median gap fraction 0.04 for strong trials, 0.18 overall). The records hold no SE, so both SE columns are theory, and k_wf is an in-sample, whole-period figure.
- **All 122 trials** [measured]. Median 0.41; 115 below 1, 74 below 0.5, 39 below 0. The 7 above 1 (1.02 to 1.68) are all four D and E trials, two P7 momentum trials and one P6 reversal trial. Family medians: A 0.34, B 0.52, D 1.29, E 1.43, F 0.88.
- **Strong trials** (the 31 relative trials with |IC| ≥ 0.07). Median 0.81, range 0.38 to 1.68, 26 below 1. Their median SE is 0.12 to 0.48 [theory], so most single trials cannot be told apart from 1.
- **What resizing would buy** [in-sample hindsight]. Resizing every trial after the fact would lift the count with BSS above 0 from 48 to 83, but the count above 0.5% only from 20 to 22, and the count above 1% would stay at 8. The five entries' k_wf is 0.72 to 0.92, mildly too bold, which costs at most 0.07 BSS points.

The full table is `kwf-appendix.json` beside this packet: 122 rows with column labels, the definition and the caveats, checked against the committed records with 0 mismatches.

---
*Method.* Every [measured] figure was recomputed from the committed records at c8ae454 by Python scripts that read only committed files. The [theory] figures come from the models stated beside them. These scripts are not kept; the committed records and this packet are the record. No file under `.cache` was opened, no repository code was run, and the repository was not changed.
