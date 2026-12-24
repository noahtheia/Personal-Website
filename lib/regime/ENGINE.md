# Regime engine: module contracts

This file is the contract for spec section 8, steps 3 to 7: real-time state, returns, regimes, analogs, scores, pricing, evaluation, takeaways and outputs. Eight implementers (I1 to I8) work in parallel from the stubs in `lib/regime/`. Every stub has its exported types, signatures and JSDoc; each body is `throw new Error("not implemented: <fn>")`. Shared shapes live in `lib/regime/engine-types.ts`.

Read with:

- the spec, `/tmp/claude-0/s/334796787253/scratchpad/design/spec.md`;
- the binding amendments, `/tmp/claude-0/s/334796787253/scratchpad/design/amendments.md`;
- `lib/regime/config-v1.json`, accessed through `config.ts`.

Rules for every implementer:

- Never hard-code a parameter the config holds. Read it from `CONFIG`.
- Use erasable TypeScript only: no enums, namespaces, parameter properties or decorators.
- Import local files with the `.ts` extension.
- Tests are `node --experimental-strip-types --test lib/regime/<module>.test.ts`, synthetic data only, each file under about 2 s.
- Delete the stub's `eslint-disable` line when implementing.
- Keep every exported signature as written. If a signature must change, change `engine-types.ts` or the stub and tell the dependent implementers listed under "Ownership".

## 1. Dataflow

```
.cache/regime (raw, git-ignored)
   │  sources.loadRegimeInputs()                                 [foundation]
   ▼
RegimeInputs ──► realtime.inputsSha256 ─────────────────────────► skip check, record.meta
   │
   ├─► returns.buildReturns(inputs, cal, {blind, spliceShift:0})  [I2] ──► ReturnsBook (base)
   │      └─ blind mode: blindTransform on every primitive r, before anything reads it;
   │         r = outcome copy, rPred = blindPredictorCopy(r) = predictor copy (section 5)
   ├─► returns.buildReturns(…, {spliceShift: 24})                [I2] ──► ReturnsBook (splice variant)
   │
   ├─► realtime.resolveSeries(inputs, returnsBase, cal)          [I1] ──► SeriesBook (RET_* from rPred)
   │      ├─► state.buildPanel(book, realtime)                    [I1] ──► StatePanel (official)
   │      ├─► state.buildPanel(book, latest)                      [I1] ──► StatePanel (hindsight, revised)
   │      ├─► state.revisedAxes(book, panel, 24)                  [I1] ──► x_rev
   │      ├─► realtime.stateSpliceChecks / dataHealth             [I1] ──► DataHealth, official month
   │
   ├─► returns.deriveTargets(returns)                             [I2] ──► TargetDerived (TR, m, σ, y¹, y¹²)
   │
   ├─► regimes.measurementModel / memberships / calibrate         [I3] ──► Memberships (rt, hindsight), Σ_t
   ├─► analog.buildAnalogWeights / novelty                        [I4] ──► AnalogWeights, NoveltyResult   (STATE ONLY)
   ├─► score.buildScoreBook(panel, derived)                       [I5] ──► ScoreBook                     (STATE ONLY)
   ├─► pricing.runPricingAll(panel, book, cal)                    [I6] ──► PricingResult  (macro data only)
   ├─► macro.runMacroAll(panel, book, weights, cal)               [I4] ──► MacroResult    (macro data only)
   │
   ├─► evaluate.precompute(base | revised | splice)               [I7] ──► Precomputed × 3 (STATE ONLY)
   │
   ▼
evaluate.runEvaluation({base, revised, splice, yBase, ySplice, macro, pricing, …})   [I7]
   │   main family:   pass 1 ladderPass × (1 + 539)  → per-draw ladder selection (ranks)
   │                  pass 2 forecastRun + targetPass × (1 + 539) → grading, counts
   │                  (forward offsets only, amendment A8; L − 119 = 539 at L = 658)
   │   splice family: same on the splice variant
   │   revised:       evaluateOutcomes once (no placebo)
   │   macro family:  888 draws;  pricing families: 1,066 / 1,066 / 1,056 draws (knownLag 7 / 7 / 12)
   │   power, old-rule rate, chance meter, walk-forward status, calibration gate
   ▼
EvaluationResult
   │
   ├─► regimes.runRegimes(…)      [I3] ──► RegimeResult (names, chips, flips, Σ_D)
   ├─► analog.runAnalog(…)        [I4] ──► AnalogResult (Kish N, spells, forward mix)
   ├─► takeaways.runTakeaways(…)  [I8] ──► verdict, cards, no-call, target rows, macro, pricing
   ▼
output.assembleNow / assembleHistory / assembleRecord / logEntry + appendLog         [I8]
   │   output.validateOutputs (zod, hashes, forbidden keys, no-leak scan, append-only)
   ▼
output.writeOutputsAtomic → data/ (real mode) or .cache/regime/blind/ (blind mode)
```

`runRegimes` needs `PricingResult` (for the pricing chips) and `AnalogResult` (for the novelty chip), so it runs after both. The published memberships are needed by analog spells and forward mix. The build therefore computes in this order:

1. `regimes.measurementModel` and `regimes.memberships`;
2. `regimes.publishedNames`;
3. `analog.runAnalog`;
4. `pricing.runPricingAll`;
5. `regimes.runRegimes`.

`runRegimes` may reuse the model and memberships passed to it. Its signature takes everything; I3 decides whether to recompute them or accept them precomputed. The integrator calls it once.

## 2. Ownership

| Id | Files | Exports used by others |
|---|---|---|
| I1 | `realtime.ts`, `state.ts` | `resolveSeries`, `memberRawAt`, `dataHealth`, `determineOfficialMonth`, `marketsAsOf`, `nextOfficialUpdate`, `dataDepth`, `inputsSha256`, `obsMonthsAt`, `mainObsMonth`; `buildPanel`, `revisedAxes`, `stateRows`, `nativeReading`, `zMoveToNative`, `coordPercentile` |
| I2 | `returns.ts` | `buildReturns`, `deriveTargets`, `blindTransform`, `realised12Pp`, `trNative`, `trNativeMove`, `standardisedOutcome` |
| I3 | `regimes.ts` | `measurementModel`, `memberships`, `publishedNames`, `calibrate`, `runRegimes`, `whyChip`, `panelAxes` |
| I4 | `analog.ts`, `macro.ts` | `stateMatrix`, `buildAnalogWeights`, `analogRowAt`, `contextTilts`, `piDecomposition`, `shapleyBlocks`, `nearestSpells`, `forwardMix`, `novelty`, `runAnalog`, `stateVectorAt`, `distanceWeights`, `solveBandwidth`; `prepareMacro`, `mapMacro`, `analogProbability`, `runMacro`, `runMacroAll`, `leaveOneRecessionOut`, `loroLeaveOut`, `irlsLogit`, `reliabilityTable`, `nberSpells`, `macroOutcomeAt` |
| I5 | `score.ts` | `buildScoreBook`, `operativeMask`, `pooledSlope`, `callStrength`, `contributions`, `spreadContributions`, `triggers`, `spreadTriggers`, `hysteresisPath`, `episodeSpells`, `range80`, `spellAggregates`, `callRecord`, `sizeUnits`, `activeWeightPct`, `trendChip`, `tiltPp`, `normalPp` |
| I6 | `pricing.ts` | `preparePricing`, `mapPricing`, `runPricing`, `pricingIcU`, `runPricingAll`, `pricingRowAt`, `pricingHistory`, `pricedPath` |
| I7 | `placebo.ts`, `evaluate.ts` | `drawFamily`, `applyDrawSet`, `rankPValues`, `observedP`, `percentile`, `histogram`; `evalWindows`, `precompute`, `workspace`, `evaluateOutcomes`, `runMainFamily`, `runEvaluation`, `calibrationGate`, `gradeTarget` |
| I8 | `takeaways.ts`, `output.ts` | `runTakeaways`; `assembleNow`, `assembleHistory`, `assembleRecord`, `logEntry`, `appendLog`, `checkAppendOnly`, `validateOutputs`, `readPrevious`, `writeOutputsAtomic`, `heldNow`, `outputDir` |
| architect | `engine-types.ts`, `ENGINE.md` | calendar, index constants, formatting helpers, every shared type |
| shared (A9 review) | `rate-text.ts` | `fmtRateNearLimit`, `fmtLimitPct`: a rate beside its limit, never reading as equal to it unless it is (no imports; used by takeaways, view, labels, the build and the pages; choice 50) |
| integrator (later) | `scripts/build-regime.ts`, `scripts/regime-calibrate.ts` | the flows in section 9 |

Import graph (no cycles):

- realtime → config, sources, months, linalg, hash
- state → realtime, release-calendar, linalg
- returns → config, sources, months, linalg
- regimes → state, pricing (`pricedPath` for the chips), linalg
- analog → linalg
- macro → analog types, linalg
- score → analog, regimes (`whyChip`), state, returns
- pricing → realtime, linalg
- placebo → config
- evaluate → score, analog, macro, pricing, placebo, returns
- takeaways → score, analog, macro, pricing, returns (`realised12Pp`), output (`largestRemainder`), rate-text
- output → schema, state (`stateRows`), realtime (`obsMonthsAt`, `nextOfficialUpdate`), pricing (`pricingHistory`), node:fs

Tests may import anything.

## 3. Shared conventions (`engine-types.ts`)

- **Calendar.** One per run: `engineCalendar(D)` runs from 1926-01 (the earliest target return month) to D. Every monthly quantity is a `Vec` (a `Float64Array` of length `cal.n`, NaN for missing). Index t is `cal.months[t]`; `calIndex(cal, m)` gives −1 outside the calendar. **Nothing after D exists in a run.** This is what makes the truncation test possible.
- **Ordering.** Targets use `TARGET_IDS` order: indices 0..9 are the primitives and 10 is `EQ_DUR` (`EQ_DUR_INDEX`). Pooled statistics run over `0 .. N_PRIMITIVE − 1`. Names use `NAME_IDS` order and axes `REGIME_AXES` order. Coordinates are keyed by `CoordId` and use `COORD_IDS` column order in `analog.StateMatrix`.
- **Units.** Returns are monthly log excess returns, in decimals. Standardised outcomes y are unitless. pp means percentage points (100 × decimal). Tilts and normals are pp over 12 months.
- **Precision.** Every module works at full precision. Only `output.ts` rounds (section 10). Sentences are rounded where they are built.
- **Native strings.** Use the `MINUS` sign (U+2212) for negatives (`fmtNum`, `fmtSigned`). Formats follow `scripts/fixtures/regime/make-fixtures.ts`, the page team's fixtures.
- **Purity.** All `lib/regime` engine modules are pure functions of their arguments. The exceptions are `output.readPrevious` and `output.writeOutputsAtomic`, which do file I/O, and anything reading the clock. The run date is passed in as `runDate`. Synthetic callers (unit tests, `regime-calibrate`) build their own `StatePanel`, `TargetDerived` and so on, and call the same functions.

## 4. Timing

**Decision month D.** D is the month a run is about. The candidate is the month before the run date's month: a run on 2026-12-21 has candidate 2026-11. It becomes official when `realtime.dataHealth` says all 14 coordinates can be built and every primitive target's legs have data through D (`ReturnsBook.availableAtD`). Otherwise the previous official month is held (spec 2.1, 6.6). A target whose splice check FAILS is stale (no tilt, no call; config `targets._doc`), but it does not hold the month: a failed overlap correlation does not go away by waiting, so a hold would freeze the page indefinitely. Today (2026-12-21) the expected official month is 2026-11, with macro through 2026-10 and markets at 2026-11-30.

**Observation month.** An input enters at observation month D − lag. The lag is the input's `obsLag` in the coordinate config; for bare series it is the timing group's lag:

| Group | Lag | Series |
|---|---|---|
| macro | 1 | CPI, payrolls, unemployment, industrial production, SAHMREALTIME |
| market | 0 | yields, fed funds, Moody's, returns |
| shillerEarnings | 6 | Shiller E |
| reference | none | NBER |

**"Known at t".** Decision month t (every month of the walk-forward, not only D) sees exactly what was published by the end of `lastDay(t)`:

| Input | Observation month at t | What "known at t" means |
|---|---|---|
| INDPRO, PAYEMS, UNRATE (ALFRED) | t − 1, read explicitly | The vintage in force on `lastDay(t)` (`sources.asOf`). Read observation t − 1 explicitly, never "the vintage's last value": in 1961–63 a few vintages already hold t, and in shutdown months the vintage may stop at t − 2, giving a missing value. y/y, 12-month changes and the prior minimum are computed inside that one vintage, because INDPRO is rebased across vintages. Before the series' first vintage the reading is pseudo-real-time: the vintage in force on `lastDay(min(D, evaluatedFrom − 1))` (1971-12-31 for every run from D = 1971-12; `realtime.pseudoVintageDate`), the same lag, and the `pseudo` flag set (warm-up only; evaluated months from 1972 are real-time). Config `pseudoRealtime.vintage: "latest"` is read as the latest vintage that does not reach into the evaluated span: the pseudo values stay in the expanding-frame history of every evaluated month, and the 1950–55 PAYEMS observations were revised as late as 2019, so a vintage dated `lastDay(D)` would let post-1971 revisions reach the 1972+ z. |
| CPIAUCNS, CPILFENS | t − 1 | The published value (NSA, unrevised). The isolated-gap fill (2025-10) is usable only once observation t has been published (`realtime.knownValue`): at decision 2025-11 the Oct-2025 value is missing; at 2025-12 it is interpolated. |
| SAHMREALTIME | t − 1 (REC benchmark) | As published (a real-time series). The 2025-10 NaN gets the gap rule. |
| FEDFUNDS, GS10, TB3MS, BAA, AAA, BAA10YM (monthly averages) | t | The month's average, computable from dailies through `lastDay(t)`. |
| ONE_YEAR (GS1 to 1961-12, then DGS1 month-end) | t | GS1 monthly average, then the DGS1 value on the last weekday of t. |
| DGS1MO (cash tail), DGS5 and DGS10 (par bond), DGS2, T10YIE | t (month-end) | `fred.monthEnd`, which includes a month only once its last weekday is published. Cash uses DGS1MO at the end of t − 1 for the return of month t. |
| SHILLER_P (Shiller P, then the ^GSPC monthly average) | t | The average of the daily closes in t. Shiller's partial or estimated months are excluded by `sources.ts`. |
| SHILLER_E | t − 6 | The E10 window ends at t − 6, in t − 1 dollars (CPI t − 1). |
| DAILY_MKT (French daily, then ^GSPC) | t | The daily returns within month t (realised volatility). |
| RET_EQ, RET_CD, RET_CM (state members of `m_growth` and `m_infl`) | t | Target returns of months ≤ t, from `ReturnsBook.rState`: the predictor copy `rPred`, except for a target whose splice (or the cash splice under it) failed, where it is the same segments without the fail-close (raw cash; reviewer fix R1, so a failed target splice does not hold the month through its state member, choice 27). In blind mode both are decoupled blinded copies (section 5). |
| Target returns `r_a` | outcome months t + 1 .. t + h | `y^h(t)` exists only when r(t + 1 .. t + h) ≤ D. Under `spliceShift` the tail serves 24 months earlier. |
| USREC | reference | The outcome definition and shading only, read at D. The 36-month embargo covers NBER's announcement lag. |
| Pricing outcomes | `knownLag` 7 / 7 / 12 | An outcome for t is usable in a fit at t′ only when t + knownLag ≤ t′, and appears in the record only when t + knownLag ≤ D. |

**Real-time vs latest.** The official panel (`vintage: "realtime"`) reads each month t as known at `lastDay(t)`. The latest panel reads every month as known at `lastDay(D)`; it drives the hindsight ribbon and the real-time vs revised re-run. Revised axes for the measurement model read month u at `lastDay(min(u + 24, D))` with the real-time reference median and scale at u (`state.revisedAxes`).

**Purges and embargoes** (spec 5.2), each enforced where noted:

- slopes: s + h ≤ t (`score.pooledSlope`);
- analog pool: i ≤ t − 36 (`analog.buildAnalogWeights`);
- macro logits: i ≤ t − 36 (`macro.runMacro`);
- pricing: s + knownLag ≤ t (`pricing.runPricing`);
- 80% ranges: u + 12 ≤ D (`score.range80`);
- novelty: i ≤ t − 12;
- Σ_t: s + 27 ≤ t (`regimes.measurementModel`);
- γ: s ≤ t − 1 (`score.residualise`).

**Truncation property.** Cutting the inputs at any month T < D with T ≥ evaluatedFrom − 1 (1971-12) and running with D = T gives bit-identical values for every t ≤ T. One-sided z, expanding statistics, calendar-bounded vintages and the fixed pseudo-real-time vintage date (`lastDay(min(D, evaluatedFrom − 1))`) guarantee it; runs with D < 1971-12 may differ in the pseudo-real-time warm-up months only. This is a test in `state.test.ts` (including a fixture that revises pre-first-vintage observations in 1980), `score.test.ts` and `analog.test.ts`.

## 5. Blind mode

The blindness rule (pre-registration): nobody looks at return-based results on real targets before the single unblinding run, which the lead does.

**Modes.**

- `--blind`, `RunMode` "blind". In `returns.buildReturns(…, {blind: true})`, every primitive target's spliced monthly series is replaced by `blindTransform(r)` before anything else reads it. The transform is:
  - a circular shift forward by 331 months within the series' own finite span;
  - then time reversal within that span.

  The book then holds two blinded copies and no real one (reviewer fix, below):
  - `r`, the **outcome copy** = `blindTransform(r)`. It feeds m, σ, y¹ and y¹², live statistics, spell outcomes, 80% ranges, call records and the no-leak references.
  - `rPred`, the **predictor copy** = `blindPredictorCopy(r)`: the outcome copy rotated by ⌊L/2⌋ months within its span. It feeds TR (`deriveTargets`) and the `RET_*` state members (`resolveSeries`), and nothing else.

  In real and synthetic mode `rPred` is `r` (the same arrays), so nothing changes there. EQ_DUR is formed in each copy from that copy's legs. Outputs go to `.cache/regime/blind/` only, never to `data/`.
- **Real mode.** The build refuses real mode unless `--unblind` is passed, or `data/regime-record.json` exists with a real `meta.unblindedAt` date (matching `^\d{4}-\d{2}-\d{2}$`; the fixtures' "synthetic fixture" text and the blind record's "blind run" do not count) and the current config hash. The first real run sets `unblindedAt` to the run date. **With no mode flag** the build runs real only when that committed record qualifies, and blind otherwise; it never falls into real mode by default before unblinding.
- `--state-only`, a diagnostic. It builds the real state, regimes, chips, pricing readouts, macro outcomes, splice overlap checks and data health, and writes a summary to `.cache/regime/state-only.json`. It never calls `deriveTargets` outcomes or `runEvaluation`, and it calls `runAnalog` with `returns = null`: the analog spells' per-spell realised returns are a statistic linking state similarity to target returns, so state-only spells carry no outcomes. Everything else is allowed on real data (rule 3).

**Never in real mode before unblinding:** forecast skill, ICs, placebo percentiles, grades, tilts, or any statistic linking predictors to real target returns. Implementers test only on synthetic data. Integration runs use `--blind` or `--state-only`. Reports never quote return-forecast numbers from either mode, and a blind build prints only D, data health, stage timings and output paths (section 9, step 21): never the verdict kind, operative rungs, grades or counts.

**The choke point.** Only `realtime.ts` and `returns.ts` take `RegimeInputs`. Inside them, only `buildReturns` (with `cashReturns`, `parBondReturns` and the splice checks, which are data health) reads the target legs, and in blind mode it returns no real target series: its `cash` and `parBond` legs are blinded too, because DUR is exactly par bond − cash (I2). Splice checks, `availableAtD` and `stale` are computed on the real legs in every mode (data health). The `SeriesBook` still carries `DAILY_MKT` (real daily market returns) and `SHILLER_P` (index level): they are state inputs (`s_vol`, `v_eq`; rule 3), and no module may derive a return outcome or a target statistic from them.

**Why two blinded copies (reviewer fix, replacing the architect's open caveat; the lead may override).** Time reversal preserves a series' autocovariances, and the circular shift preserves them except at one seam. With one blinded copy, TR and the outcomes come from the same series, so Cov(TR(t), y^h(t)) on the blinded data equals the real own-trend autocovariance: blind rung-1 and trend-driven per-target statistics would reproduce the real ones, which is a look at real results before unblinding. The `RET_*` 6-month sums in `m_growth` and `m_infl` carried the same leak into the analog distance.

The predictor copy is the outcome copy shifted by ⌊L/2⌋ (at least 250 months for every v1 target), so TR(t) and y^h(t) come from real months about L/2 apart and the own-trend autocovariance at that lag is negligible. It is a further deterministic circular shift of the already blinded series, so the real series is still read only by `blindTransform`, as the rule requires. The architect's option (b), real predictors against blinded outcomes, would let the real series be read by something other than the blinding step.

**Residual, accepted.** Real state inputs (valuations, credit, rates, daily volatility) still meet the blinded outcomes. Near the reversal's fixed point the blinded outcome month t + 1 is the real month t − 1. For EQ the fixed points are about 1962-12 and 2013-02; for every target one is near 2013-02. For about 24 months around each fixed point, the state at t therefore faces its own recent past returns, a contemporaneous rather than predictive relation. That is a small share of each window. Blind numbers are pipeline checks and are never read as evidence either way.

## 6. State-only precomputation vs `evaluateOutcomes`

**STATE ONLY (built once per variant, never per draw):**

- `StatePanel` (base and latest);
- `TargetDerived` predictors and scales (TR, m, σ);
- `ScoreBook`: c^k, RMS, ĉ^k, γ and x⊥ for rungs 2–3, ĉ^op for all 8 masks;
- `AnalogWeights` (ragged rows, λ, Kish);
- `NoveltyResult`;
- `Memberships`;
- the evaluation windows;
- `inputsOk`.

They are bundled into `Precomputed`: three variants, "base", "revised" and "splice". `y` is not part of `Precomputed`; it is the argument.

**OUTCOME-DEPENDENT (pure functions of an `OutcomeSet`):**

| Function | What it does |
|---|---|
| `evaluate.ladderPass(ws, y)` | Stage A: the 4 pooled ladder ICs, with A and B. Rung 4 re-runs b3¹, e¹, A¹ and γ4. |
| `evaluate.selectLadder(p, pctB, stats, blocked?)` | Holm on penalised p plus the A/B/pctB conditions, giving the operative rungs and the gate; a blocked (oversize, A9) rung cannot pass and enters the other rungs' Holm as p = 1, keeping its own pHolm (choice 47). |
| `evaluate.forecastRun(ws, y, operative)` | b¹ and b¹² with shrinkage; when rung 4 operates, b3, e, A¹ and A¹²; f¹, f¹², s, tilts. |
| `evaluate.targetPass(ws, y, run)` | Per-target ICs (h1, h12, A, B, decades), spells, hit rate, LOEO, LODO, call and Watch eligibility at D. |
| `evaluate.evaluateOutcomes(ws, y, operative)` | `forecastRun` then `targetPass`: the outcome-dependent core when the operative set is known. |

The observed run and every placebo draw call the same functions with a different `y`. Draws use `placebo.applyDrawSet(y, map, w0, buffers)` into preallocated buffers, and a `Workspace` holds every intermediate vector, so a draw allocates nothing.

**Why two passes.** Spec 5.4 re-runs the ladder selection inside each draw. Spec 5.4 and 5.5 make per-draw p-values rank-based against the other draws. A draw's operative set is therefore known only after every draw's stage A statistics exist:

1. Pass 1 stores 12 numbers per draw (4 rungs × icU, icA, icB).
2. `selectLadder` runs per draw on rank p and rank pctB. Each draw's own operative set and gate (`drawOperative`, `drawGate`) feed one system-level quantity only: `chance.gateOpenRate`, the share of main draws in which chance alone opens the system gate (A8 review, A8-CONF-4, confirmed by the lead with A9; choice 33). Nothing else reads them: the old-rule comparison regresses on fixed regime names and uses no selection, and the chance meter's bands keep the observed set (item 4). An oversize rung (amendment A9) is blocked in every draw's re-selection as in the observed one (`selectLadder(…, blocked)`), so `gateOpenRate` counts the gate the rules can actually open.
3. Pass 2 runs forecasts and target statistics with the OBSERVED operative set held fixed in every draw (reviewer fix F1, a conditional null; choice 33). Under a re-selected null about 99% of draws select nothing, so their per-target statistic is exactly 0 and a positive observed IC beat the whole null (per-target size about 50% on gate-open synthetic data).
4. Grading runs per draw with the observed gate, rank p, BH within the draw and rank percentiles. The per-target p-values, percentiles, WY/BH inputs, null means (null centring), histograms and the chance meter's Watch and call bands all read this conditional null. When the EFFECTIVE gate is closed (no observed gate, a refused calibration, or a system demotion), `evaluate.chanceMeter` zeroes the draws' Watch and call counts, as the observed ones are (A8-MIN-5, choice 43). The chance meter thus grades each draw with this month's operative set and effective gate (A8-CONF-4, confirmed by the lead with A9). An oversize target (amendment A9) is capped at Watch in every draw's grade too (`runMainFamily` opts.oversize), so a draw can count it as a Watch item but never as a call, exactly as the observed run.

Memory is O(draws × tests).

**An identically zero forecast has IC 0, not NaN.** When the observed ladder selects nothing, every draw forecasts the historical mean (f ≡ 0), and every per-target statistic, observed and drawn, is 0. A 0 counts as "≥" an observed 0, so p is 1. Treating 0/0 as NaN, and dropping it, would be anti-conservative.

### Each placebo step against spec 5.4

| Spec 5.4 | Implementation | Why it matches |
|---|---|---|
| Offsets k ∈ [60, L − 60], forward σ(t) = W0 + ((t − W0 + k) mod L), reversed σ(t) = W1 − ((t − W0 + k) mod L); 2(L − 119) draws; no RNG | `placebo.enumerateDraws`, `drawMap`, `drawFamily` | The same formulas. The count is asserted against `config.placeboDrawCount(L, family)`, with no duplicate maps (test). AMENDMENT A8 (config 1.1.0, `placebo.directionsByFamily`): the main family (ladder, per-target h1/h12, splice re-run, old-rule rate, null centring, histograms, chance meter) uses the FORWARD maps only, L − 119 draws: the main window [1972-01, D − 1] has L = 658 and 539 draws. A reversed map is an involution, so for the own-trend predictor TR the reversed draws share terms with the outcome; on synthetic nulls rung 1 rejected 0.7% at nominal 5% with both directions and 5.0% forward only. The macro family (888) and the pricing families (1,066 / 1,066 / 1,056) keep both directions: they are not blinded, so their real results were already computed during development, and changing them would be a change after seeing results. `placebo.drawFamily(id, …)` defaults to `directionsByFamily[id] ?? directions` (`config.familyDirections`; "pricing:<id>" falls back to "pricing"). |
| Every y^h_a(t) is replaced by y^h_a(σ(t)), jointly for all targets with one calendar map | `applyDrawSet` applies one map to all 11 targets and both horizons | Joint shift; the cross-target structure is kept. |
| A target with no outcome at σ(t) drops that month | NaN propagates; slopes, ICs, tilts and spells skip NaN | Dropped, not imputed. |
| Predictors (state, TR, scores) and analog weights stay fixed | `Precomputed` is built once and read-only | Fixed. |
| Re-run: b1, b12 and their shrinkage | `score.pooledSlope` inside `forecastRun` per draw | Running sums over the mapped y. |
| Re-run: residuals | e^h = y^h − b3_h ĉ^3 per draw | b3 is re-fitted on the mapped y. |
| Re-run: analog tilts A (fixed weights × shifted residuals) | `analog.contextTilts(weights, e, …)` per draw | Fixed W, shifted e. |
| Re-run: γ | Rung 4's γ4 (on A) is re-run per draw. Rungs 2–3 γ are computed once. | Rungs 2–3 γ is a function of ĉ^k and ĉ^{k−1} only, both state-only, so re-running it per draw returns identical numbers. Computing it once is the same computation. |
| Re-run: the ladder selection | Pass 1, then `selectLadder` per draw on rank p and rank pctB | Each draw has its own operative set and gate; the gate feeds `chance.gateOpenRate` only. DEVIATION (F1, choice 33): the per-target tests and the chance meter's bands do not use the draw's selection. |
| Re-run: operative forecasts | `forecastRun(ws, yDraw, observedOperative)` | Conditional null: the observed operative set held fixed (F1). |
| Re-run: per-target statistics | `targetPass` | |
| Re-run: grade logic, including episode conditions | `gradeTarget` per draw with the observed gate: BH within the draw × K_spec, rank percentiles for h1 and h12, A and B ICs, episodes on the draw's own s | Strong needs 36 live months, which no draw has before 2029-11, so draws skip WY unless the observed live record allows Strong. |
| Re-run: Watch and call counts | `MainFamilyResult.drawWatch`, `drawCalls`; calls need grade ≥ Moderate and conditions 2–5 on the draw's own hysteresis path; Watch is `isWatchNow` and the EQ_DUR rule applies, exactly as in the observed run | Integrity flags (null centring, revision dependence, splice sensitivity) are properties of the observed run and are not applied in draws. The calibration-oversize cap (A9) is a property of the target's test, not of the observed run, so it IS applied in every draw (grade ≤ Watch). The counts use the observed operative set and gate (F1); `chanceMeter` zeroes them when the effective gate is closed (A8-MIN-5). |
| Max statistic: WY with rank-based min-p | `placebo.rankPValues`, then `evaluate.westfallYoung` (alg. 4.1, successive minima), then × K_spec | As config: "WY step-down min-p, then × K_spec". |
| Macro family: outcome block and benchmark inputs shifted together against the fixed state | `macro.mapMacro` maps O, eligibility and benchmark X; weights and λ stay fixed; `runMacro` re-fits both logits | The benchmark keeps its skill; the analog's is broken. |
| Pricing family: data and outcome block against the market regressor | `pricing.mapPricing` maps outcome, level and data-only X; market X stays fixed; `pricingIcU` re-fits | |
| (Not in the spec) months before W0 | Keep their observed outcomes in every draw | The draws permute the family window. The slopes' and the analog pool's warm-up history before W0 is not part of it. |

## 7. Runtime plan

The budget is the whole monthly run in about 3 minutes in Node 22; the daily no-new-month run skips (section 9). Estimates assume about 1 GFLOP/s in typed-array loops, with exp counted as about 20 flops.

| Step | Work | Estimate |
|---|---|---|
| `loadRegimeInputs` | read `.cache/regime` | 0.5 s |
| Returns, base and splice | 11 targets × 1,211 months | < 0.5 s |
| Series book, real-time panel | about 25 members × 900 months; ALFRED vintages cached per (series, `lastDay(t)`) | 1–2 s |
| Latest panel and revised axes | one vintage per series; revised axes for about 900 months × 3 ALFRED series | about 1 s |
| Measurement model and memberships | 3 × 750 months × 4,096 Halton points | < 0.5 s |
| Analog weights, base and revised | 600 rows × ≤ 560 pool × (14-dim distance + ≤ 60 bisection steps) | about 1 s |
| Novelty, score book, pricing and macro observed runs | | < 1 s |
| Main placebo, base: pass 1 | 540 × stage A (forward only, A8); the hot loop is `contextTilts` over 10 series, about 4M flops | 2–3 s |
| Main placebo, base: pass 2 | 540 × forecasts (2 × `contextTilts` when rung 4 operates) + target statistics | 1–5 s |
| Main placebo, splice variant | same | 3–8 s |
| Revised re-run | 1 × `evaluateOutcomes` | < 0.1 s |
| Power | 7 ρ × 200 draws (every 2nd forward offset, the first 200; A5, A8); fixed predictors (F2, F3): pooled and per-target ICs are O(n), no stage A re-run | < 1 s (0.5 s measured) |
| Macro placebo (hot spot) | 888 draws × 2 outcomes × about 550 months × 2 warm-started IRLS fits on ≤ 550 rows: about 2,200 fits per draw at about 40k flops each (2 iterations, p ≤ 4), so about 80 GFLOP. The walk-forward refit makes this O(T²) per draw by construction. | 60–90 s (reviewer estimate; the architect's was 30–60 s) |
| Pricing placebo | 3 rows × about 1,060 draws × running X'X OLS | < 1 s |
| Old-rule rate | 539 draws × 80 in-state regressions with Newey-West lag 24 | 1–2 s |
| Shapley, triggers, flips, spells at D | 62 restricted bandwidth solves, shared by all targets (`shapleyBlocks` takes every series at once); trigger scan rows cached per (coordinate, δ) and shared by all targets | < 1 s |
| Assembly, validation, no-leak scan | | < 1 s |
| **Total, worst case** | | **about 90–140 s** (inside the 3-minute budget) |

**Performance rules for I4, I5 and I7:**

- `contextTilts` computes all series in one pass over each weight row. Rows are ragged `Float64Array`s from p0 to t − 36.
- Draws reuse buffers (`Workspace`, `outcomeBuffers`). Do not use `Array.prototype.map` in the per-draw path.
- `pooledSlope` uses running sums, O(1) per month.
- The macro logits are warm-started from the previous month's coefficients. This needs a `start` option on `linalg.logitFit` (foundation owner) or a local IRLS in `macro.ts`. The convergence tolerance and the 25-iteration cap are unchanged, so results equal a cold start to within the tolerance. (I4: local IRLS `macro.irlsLogit`. A warm start is used only after an unclamped fit, and a warm fit that ends clamped or singular is redone from 0. A warm start from a clamped, separated early fit never moves again, because no descent step is accepted at the clamp. Unit test: every walk-forward prediction equals a cold `logitFit`.)
- The build logs each stage's wall time (`onProgress`). If the macro placebo exceeds 90 s, profile before changing anything. The definition of the statistic must not change.

`regime-calibrate` (amendment A8): at least 500 datasets at the production draw density, every forward offset (539 draws at L = 658), each a synthetic build of about 1 s + the main family + 5 forced operative sets × 539 draws: about 26 s per dataset on one core (smoke run of 20 datasets on 4 workers, 2026-12-21: 132 s wall, 25.75 s per dataset per worker), so about 6.6 s per dataset of wall time on 4 workers and about 55 minutes for 500. The default dataset count is as many as fit `targetMinutes` 60, at least `minDatasets` 500; the run is local only (the lead), never CI. Only the main family's gated tests and the system gate are calibrated (the ladder through the main family, the per-target tests with forced operative sets, the gate as built).

## 8. Choices where the spec is silent (architect decisions; flag them in review)

1. **The first state month is emergent.** Config `firstStateMonth` values are informational. `dataHealth.firstStateMonths` reports differences; for `g_mom` and `m_growth` the config values look one month later than the rules give.
2. **Pseudo-real-time** uses the vintage in force on `lastDay(min(D, evaluatedFrom − 1))` (reviewer fix LA-1: `lastDay(D)` let post-1971 revisions of 1950–55 PAYEMS reach the expanding-frame z of every evaluated month). Config `pseudoRealtime.vintage: "latest"` is read as "the latest vintage that does not reach into the evaluated span"; the lead confirmed this reading with amendment A8 (config 1.1.0, logged in `record.variantLog`).
3. **Gap fill.** It is log-linear. It falls back to linear interpolation when a neighbour is ≤ 0, which is not expected in v1.
4. **Macro logits.**
   - A logit is fitted only when the sample has both classes. Otherwise the prediction is the sample base rate.
   - The combo falls back to the benchmark when it cannot be fitted, so those months add 0 to ΔBrier.
   - REC fits use expansion months only.
   - λ for P_analog is the full pool's (the same λ as the tilt).
5. **LORO.**
   - Each recession's 12 onset-window months are dropped from evaluation, from both logit fits and from the analog sums.
   - The bandwidth is not re-solved.
   - It runs on the observed run only.
6. **Pricing minimum sample.** A fit needs ≥ 60 months (`pricing.MIN_FIT`), and so does the OOS RMSE. `convergenceShare` is 0 when no month is flagged; the additive `convergenceN` (number of past flagged months, in the now and record pricing rows) lets the page say "no flagged months yet" instead of 0% (reviewer fix CONF-3; confirmed by the lead with A8, logged in `record.variantLog`), and the additive `convergenceHits` (A8 page round, `pricing.convergenceStats`) is how many of them the data then moved toward markets, so the page can print an exact "X of N". Further pricing choices (I6, `pricing.ts` header):
   - The data-only and augmented models are nested and fitted on one common sample (rows where the outcome and every data-only and market regressor are finite), so the gap reflects the market regressor rather than a different sample. The policy row's pure market-implied model [1, 1y − FF] uses its own rows.
   - Forecasts are made at every month a fit exists, not only from the window start, so the data-only OOS RMSE (and the flag) is warmed up when the 1972 window opens. The IC, convergence share and published history use the window only (history: null before `pricing.start`).
   - "First release" for growth and inflation outcomes: the realtime panel's reading at decision month t + months; when that vintage does not hold the observation yet (a delayed release, such as the 2025 shutdown, or a gap-filled CPI month), the first later reading `realtime.memberRawAt` finds by lastDay(t + knownLag).
   - A zero gap is never flagged (matters only if the OOS RMSE is 0). IC_u is 0 when either sum of squares is 0 (zero rule).
   - Additive optional fields: `PricingPrepared.context` (T10YIE from 2003-01 for inflation, DGS2 − FEDFUNDS in pp for policy, as known at t; I3 may read the policy one for the priced-path chip's "2y − fed funds" clause) and `PricingResult.cal` (set by `runPricingAll`). `pricingHistory(result, id)` returns arrays aligned with the history months `regimes.historyFrom`..D (from historyFrom's index on `result.cal`; index 0 when `cal` is absent), so `output.assembleHistory` uses them as they are, after rounding.
7. **Analog spells.**
   - Analog months are the top-weight pool months covering 80% of Σw.
   - They are merged with gaps ≤ 3; share is the analog-month weight share.
   - Spells are listed until 50% of the weight is covered; spells80 is the count of all spells.
   - Regime is the argmax of weighted published memberships.
   - Outcomes are given for every primitive target with data. The fixtures show 4: coordinate with the page team.
8. **80% range.** `rangeSpells` counts distinct strong-score spells of either sign that contain band months.
9. **Strong-score spells.** The minimum length counts strong months, not the span; the span is first to last strong month.
10. **Call record.** `meanVsNormalPp` is expressed in the current call's direction (a right underweight shows a negative value, as in the fixtures). Hit means the spell's mean vs normal has the spell's sign.
11. **Triggers.**
    - Without rung 4: closed form, with A held.
    - With rung 4: a joint scan over all coordinates, with RMS_op and RMS_f held at their D values.
    - "Not close" has no schema field: `triggers` is `[]` and the nearest move is returned for logging only (open issue).
    - EQ_DUR triggers are scanned in pp space over the shared coordinates, without TR.
12. **Hysteresis.**
    - The observed run is seeded with the previous committed regime-now's calls, or the walk-forward path at D − 1 when there is none.
    - Draws and the history are seeded false.
13. **Walk-forward status.**
    - Final grades are applied to the whole s path (descriptive).
    - Watch ("W") means |s| ≥ 0.75 and grade not "none", when not already a call (the path form of `evaluate.isWatchNow`).
    - Live months (with a log entry) are copied from the log, and month D uses the run's own call and Watch flags (spec 6.5; reviewer fix).
    - `noCallShare` is computed over [1972-01, D].
14. **Old-rule calibration.**
    - Draws only.
    - For each draw: OLS of y¹² on [1, 1(modal real-time name = n)] for 8 names × 10 targets, with ≥ 24 in-state months and NW lag 24.
    - A pass is |t| ≥ 2.5. The rate is passes over tests run, averaged over draws.
15. **Power** (reviewer fixes F2, F3; amendment A5).
    - Covers ladder rungs and per-target h1 only.
    - The per-target predictor is the observed f¹, or, when that is identically zero (empty operative set), the descriptive f¹ (ĉ^op of mask 7). Power is never NaN.
    - Ladder power holds the injected predictor fixed: for rung k the statistic is the pooled IC_u of the observed x_k (x4⊥ for rung 4) against y_sim over that rung's window, with the A/B split, ranked against the observed rung-k placebo null (`ld.icU`, `ld.icB`), × K_spec, and Holm with the other rungs' observed p (a blocked rung's at p = 1, A9). An oversize rung or target has power 0 and mde null, since the engine cannot pass it, and an oversize target enters the other targets' WY as p = 1 with its null draws still in the minima (A9-STAT-1/2 applied to power, choice 47). `ladderPass` is not re-run on y_sim (F3: it re-estimated γ4 and x4⊥ from y_sim, so the injected predictor was not the one tested and rung-4 power stayed near 0).
    - Single-target power: ρ is injected into one target at a time, the others stay at null, and each target's statistic IC_u(x̃_a, y1_a) is ranked against the null of the same FIXED predictor over the main family's draws (not the re-selected per-target null of F1). The full WY step-down over the 11 targets runs, then × K_spec ≤ alpha (F2; an exact early exit when K_spec·p already exceeds alpha). It assumes the gate is open.
    - Draws (amendments A5, A8): `placebo.powerDraws(L)`, config `power.offsetStride` 2 and `power.directions` ["forward"], capped at `power.maxDraws` 200: every 2nd forward offset of the main window, the first 200 (60, 62, …, 458 at L = 658), each simulation with its own outcome draws. A window too short for any draw gives none and power 0.
    - Macro and pricing power are not computed (open issue).
16. **Real-time vs revised.** One observed re-run on the revised variant with the base operative rungs. Flag when rt < 0.5·rev and rev > 0.
17. **Splice sensitivity.** A full second main placebo on the splice variant. The state is unchanged; TR, m, σ, y and the scores change. Grades are compared before the splice cap.
18. **WY penalty order.** WY first, then × K_spec, as the config says. Spec 5.1 says the penalty comes before; Holm and BH are invariant to the order, but WY is not exactly.
19. **Rounding not in the config.** These are output defaults, listed in `output.ts`: pp 1 dp, percentiles 1 dp, p 3 dp, IC 3 dp, and so on.
20. **Skip key.** The build skips (exit 0, no writes) when all of these match the committed files: `decisionMonth`, `record.meta.inputsSha256` (the inputs as a run at D can use them: values through D, ALFRED vintages dated ≤ lastDay(D), fetch days capped at "after D", file hashes left out; reviewer fix R4, so a new daily bar no longer forces a 2-minute rebuild and a record rewrite), `configSha256`, `codeRev`, the run date's release-calendar state (`state.releaseCalendarState`: the month end and next cpi / employment / g17 / fomc dates, everything the outputs read from the run date; R6) and the calibration state (`build-regime.calibrationKey`: whether the committed `data/regime-calibration.json` passes `evaluate.calibrationGate`, the `nullSize` rows and the `nullSizeMeta` it publishes; stored in the build state of the run that used it, and the committed record's `nullSize` and `nullSizeMeta` must equal what the current file publishes; amendment A8: the gate now checks datasets, density and the system gate, which `nullSize` alone does not show, so the stored key carries the gate's answer; amendment A9: the key also carries the gate's oversize lists, `calibrationState().oversize`, because 0.0750 and 0.0754 publish alike in `nullSize` at 3 dp but only the second is oversize and changes the grades). `codeRev` is a content hash (sha256, 12 hex digits) of the build's import closure plus `lib/regime/*.json` (`build-regime.codeRevision`; reviewer fix R3: git history gave HEAD in a depth-1 CI clone, so every commit changed it), so data-only and page-only commits do not defeat the skip. Without the calibration term, a calibration file produced after the month's first build would not reach the page until the next month (reviewer fix). The release state and the SHA-256 of the four files the last full build wrote are kept in `.cache/regime/build-state.json` (keyed by output directory; CI saves that directory), so a missing entry or any change to the files forces a rebuild; all four files must also parse against their schemas and pass `output.validateOutputs` before a skip (R7). `--force` overrides it.
21. **Byte determinism** is not checked in CI (amendment A3).
22. **No-leak references.**
    - Blind mode: the blinded copies of the target returns (`r`, `rPred`, and `rState` where a failed splice makes it differ).
    - Real mode: the real target returns plus the raw legs and cash.
    - The scan reports offending paths only, never values.

**Reviewer decisions (adversarial contract review; the lead confirms or overrides):**

23. **Blind mode uses two blinded copies** (section 5): outcomes from `r = blindTransform(r)`, TR and `RET_*` from `rPred = blindPredictorCopy(r)`.
24. **Zero rule.** ĉ ≡ 0 where n = 0 or RMS = 0, and s = 0 for an identically zero forecast (`score.ts` header). `ctR2` and `cwT` are 0, not NaN, for an identically zero forecast. Every schema field typed `finiteNum` is therefore finite under no-edge.
25. **Descriptive scores.** With an empty observed operative set, `targets[].s`, `history.scores` and the log's `s` are `evaluate.descriptiveScores` (state only: ĉ^op of mask 7 with unit slope, through `callStrength`), and `EvaluationResult.scoreKind` is "descriptive". This matches spec 5.5 ("every score is labelled descriptive") and the page fixtures' no-edge scenario, which shows nonzero scores with no operative rungs.
26. **One Watch rule**, `evaluate.isWatchNow`: gate, not a call, grade not "none", |s(D)| ≥ 0.75, not stale. When EQ or DUR is a call, EQ_DUR is neither a call nor Watch. This rule applies to the cards, the observed and per-draw chance-meter counts, the log and `history.status` alike. A Moderate target that is not a call can be a Watch card sized 0.
27. **A failed target splice makes the target stale; it does not hold the month** (`ReturnsBook.availableAtD`; section 4). The `RET_*` state members read `ReturnsBook.rState`, the ungated copy, so a failed EQ, CD or CM splice does not hold it through `m_growth` / `m_infl` either (reviewer fix R1). dataHealth names a failed target splice by its id (`INTL_EFA`), not as "INTL return".
28. **Demotion** (spec 5.7) is `evaluate.applyDemotions`. Each demotion is logged as a `record.variantLog` entry ("demotion: …"), because the schema has no dedicated field.
29. **Live months and Strong.** `liveStats` counts log entries t with t + 1 ≤ D. At D = 2029-11 that gives 35 scored months, so Strong is first reachable at D = 2029-12, one month after the config's `earliestDecisionMonth` 2029-11, which counts entries rather than scored months. This is conservative; the lead may instead count entries.
30. **Integrity caps.** Null off-centre is checked on both the h = 1 and h = 12 nulls of a target. Splice sensitivity can only flag targets with a target splice (EQ, IG, CD, SL, CM, AU, INTL, and EQ_DUR through EQ).
31. **History carry-forward.** A real-time membership month that is undefined (the 2025-10 and 2025-11 shutdown decision months) takes the previous month's memberships in `history.names`, with a build warning (`output.assembleHistory`).
32. **INTL splices compare the long legs** (`returns.LEG_LEVEL_SPLICES`; reviewer fix CONF-1). Spec 6.4's table checks "Ind_all vs Dev ex US" and "Dev ex US vs EFA", not the spreads against US equities (whose short leg changes from French Mkt to SPY; that change is EQ_SPY's own check). Every other splice compares the segment returns, as the table writes them. A splice row's `overlap` is the first and last month both compared series are finite (CONF-2), not the configured window.
33. **Conditional per-target null (reviewer fix F1; deviation from spec 5.4 read literally).** Spec 5.4 re-runs the ladder selection inside each draw. Re-selection stays for one system-level quantity, `record.chance.gateOpenRate` (the share of main draws whose own selection opens the gate; A8 review, A8-CONF-4: before that round `drawGate` was computed but read by nothing, and the texts claimed it fed system-level counts). The per-target h1/h12 tests, their percentiles, WY/BH, null means, histograms and the chance meter's Watch and call bands use draws with the observed operative set held fixed: the null of "this model, conditional on its selection, has no target-level skill". With re-selection almost every draw selected nothing (f ≡ 0, IC exactly 0), so any positive observed IC passed. Logged in `record.variantLog` (`output.METHOD_LOG`). Confirmed by the lead with amendment A8 (config 1.1.0), and the chance-meter reading (A8-CONF-4: each draw graded with this month's operative set and effective gate; each draw's own re-selection feeds only `gateOpenRate`) again with amendment A9 (config 1.2.0), as are LA-1 (pseudo-real-time "latest" = the vintage in force on lastDay(min(D, evaluatedFrom − 1))), CONF-1 (choice 32) and CONF-3 (choice 6).
34. **First run that steps back (reviewer fix R8).** With no previous output, `determineOfficialMonth` steps back to the latest official month and returns the candidate's failing health as `candidateHealth`. The build writes that month in full (the log gets its entry), but `regime-now.json` has `officialHeld` true, `staleInputs` from the candidate, and `nextOfficialUpdate` the day after the run date.
35. **Unreadable cache (reviewer fix R10).** When `loadRegimeInputs` throws (a truncated or unparsable cache file), the build marks the previous `regime-now.json` held with the item listed as `"<source>/<item> (cache file unreadable)"`, keeps the other files, and exits 1 so CI reports it. With no previous file it writes nothing and exits 1. `sources.ts` (the data agent's) is unchanged.
36. **Variant log (amendment A8 round).** `record.variantLog` starts with `output.METHOD_LOG`: the method's history before unblinding in plain English, each entry with the config version it belongs to, the date it was made (2026-12-21: the v1.0.0 freeze, commit c8bd92d, the reviewer fixes and A8) and kSpec 5 (unchanged throughout: no entry followed from a look at real return results). 1.0.0: the initial version; F1; F2/F3; F5; LA-1; CONF-1/R1 (INTL long legs); CONF-3 (convergenceN). 1.1.0 (A8): forward-only main placebo and why; power every 2nd forward offset, at most 200; calibration at production density, ≥ 500 datasets, committed as `data/regime-calibration.json`; the system gate calibrated and gated; three A8-review entries (the lone-asset Moderate floor, choice 41; a p at its floor overstating the evidence and the new bar rows, choice 42; the chance meter under a closed effective gate and the refused not-calibrated system-gate row, choices 43–44); the lead's confirmation of F1, LA-1, CONF-1 and CONF-3 as part of the method. 1.2.0 (A9, six entries dated 2026-12-21 in New York time, as every engine date, kSpec 5): the scoped calibration consequences (system-level failures still give no-edge; an oversize rung cannot pass; an oversize asset is on Watch but never a call, flag "calibration oversize"; the chance meter applies the same rules; K_spec stays 5); the run rule (one full run, its result stands; a file written under the earlier pass rule is refused); and the lead's confirmations of A8-STAT-1 (choice 41), A8-STAT-2 (choice 42) and A8-CONF-4 (choice 33); then the lead's decisions on the A9 review, made the same evening before both runs (an oversize test cannot help another pass: it enters the others' corrections as p = 1; the per-set rows stay reported only; section 12 item 14). The F1 entry says the draws' own selections only count how often chance opens the gate (choice 33). The forward-only entry says kSpec stays 5 because the change was decided on synthetic data. A blind record's log is rebuilt every run; an unblinded record's log is carried forward and extended (missing METHOD_LOG entries, then each run's demotions dated by their run). Entries can share a version and a date, so a page keyed on version + date must add the index.
37. **Chance meter pairing (A8).** The chance meter pairs main draw k with the macro and pricing draw at the same relative position, ⌊k·D_f / D_main⌋ (`evaluate.pairedDraw`), not k mod D_f: with 539 main draws and about 1,060 pricing draws, k mod D_f would use only the forward half of each both-direction family. With D_f ≥ D_main no family draw is used twice.
38. **gapPctile (addition for the page, A8 round).** `pricing.gapPctileAt` (regime-now and the record alike) over `pricing.gapPercentile`: the one-sided percentile of today's |gap| among the row's own past |gaps| (months from the window start to D − 1 whose walk-forward gap is finite, i.e. computable as of their own date), 100 × #{smaller} / n, ties not counted; null when today's readout is unavailable (`pricing.readoutAvailable`: the level, augmented and data-only forecasts, and for policy the pure market-implied change, finite at D) or n = 0; `gapPctileN` = n, counted either way. Markets against the data-only forecast only: no outcome or return enters.
39. **Episodes (addition for the page, A8 round).** `TargetEvaluation.episodes` / `record.targets[].episodes`: spells (strong-score spells over the h1 window with today's sign), hits, hitRate (null when spells = 0), loeoPass, lodoPass and pass (`evaluate.episodeCondition`, the rule `gradeFlags` uses), from the observed run's `targetPass`, on every run whatever the gate or grade. No new statistic: these are the grade's own inputs.
40. **Calibration metadata and exact counts (additions for the page, A8 page round).** `record.nullSizeMeta` describes the committed calibration file the record's `nullSize` comes from (`evaluate.calibrationNullSizeMeta`: datasets, method, drawStride, directions, pass, createdAt, `accepted` = `calibrationGate(file).ok`, and the system-gate row's family-wise rate and `calibrated` flag; null for a missing file or one of another config or method, exactly when `nullSize` is empty for that reason; a refused file of this config and method is still described, with `accepted` false). `record.meta.draws[].family` names each draw family (`main`, `macro`, `pricing:growth`, `pricing:inflation`, `pricing:policy`), so the page need not rely on the order. `pricing[].convergenceHits` (regime-now and record) is the integer behind `convergenceShare` (= hits / N when N > 0). All three are optional, so files written before them still parse; the skip key compares `nullSizeMeta` too (choice 20). Synthetic or market-only quantities: no real return result enters.

**A8 review round (the lead confirms or overrides; nothing here was decided from a real return result):**

41. **A lone asset cannot reach Moderate at the A8 draw count (A8-STAT-1).** Moderate needs BH q × K_spec ≤ 0.10 over the 11 targets. An asset whose p is at its floor 1/(1 + D) while the other ten are at 1 has q = K_spec · 11 / (1 + D) (`evaluate.loneTargetQFloor`): 5 · 11 / 540 = 0.1019 at D = 539 (L = 658), above the bar. It first reaches it at D = 549 (5 · 11 / 550 = 0.100; L = 668, decision month 2027-09), and one month at a time thereafter. Until then Moderate needs at least two targets that beat every draw (in general k targets with p ≤ about (k − 1)/540). Strong is unaffected in practice (it needs 36 live months, so not before 2029-11). Recorded in `output.METHOD_LOG` and on the technical method page; config unchanged. LEAD DECISION (amendment A9): ACCEPTED. The bar stays as pre-registered: a lone target cannot reach Moderate until 549 draws (decision month 2027-09), since the best q until then is 0.102 > 0.10. Logged as a 1.2.0 entry.
42. **A placebo p at its floor overstates the evidence (A8-STAT-2).** Neighbouring circular shifts share all but a few months, so D draws act like far fewer independent ones and the rank-p distribution has a heavy lower tail: on synthetic nulls the smallest p turns up several times as often as 1/(1 + D), and the system gate opened about 3.5% of the time against its design level alpha/K_spec = 1% (in the reviewer's runs). The calibration file now reports, beside the gated rows, `h1:strong-bar` (share of (dataset, forced set) pairs where some target has min(1, K_spec · WY p) ≤ 0.05; design level 0.05 / K_spec) and `h1:moderate-bar` (some target with min(1, K_spec · BH q) ≤ 0.10; design 0.10 / K_spec), and every family-wise row carries its `designLevel` and `n` (`scripts/regime-calibrate.ts summarise`; `CalibrationFile.familyWise[].designLevel`, `.n`; `record.nullSizeMeta.familyWise`). The pass rule and the gate are unchanged: the grading-bar rows are reported, not gated. The technical method page and the variant log say that a p at its floor overstates the evidence. LEAD DECISION (amendment A9): the bar rows and the new p-floor rows (choice 48) are REPORTED, NOT GATED, and the bars are not tightened; the texts say that a p at its floor overstates the evidence and that the system gate opens on noise more often than its 1% design level. Logged as a 1.2.0 entry.
43. **The chance meter under a closed effective gate (A8-MIN-5).** The observed Watch items and calls are zero whenever the effective gate (`observed.gate && calibration.ok && !systemDemoted`) is closed, but the draws were graded with the observed ladder gate, so a refused calibration or a demotion showed nonzero "chance alone" bands beside zero observations. `chanceMeter(…, effectiveGate)` now zeroes the draws' Watch and call counts in that case; raw passes do not depend on the gate.
44. **A system-gate row not marked calibrated is refused (A8-MIN-6).** At the configured density (drawStride 1, forward) the smallest Holm-penalised ladder p is 4 · K_spec / (L − 118) ≤ 0.05 for every main window of at least 518 months (decision months from 2015-03 on), so the gate can open and must be calibrated: `calibrationGate` requires `calibrated === true`. Before, a row with `calibrated: false` (and any rate) was accepted.
45. **Clustered standard errors (A8-MIN-7).** The per-target calibration rows pool 5 forced sets per dataset, which are strongly correlated, so a binomial se over the pairs understates the uncertainty. `regime-calibrate.clusteredRate` clusters by dataset: se² = G/(G − 1) · Σ(r_i − p̂ n_i)² / (Σn)² over the G datasets with n_i > 0; tests rows and `bySet` carry `se` and `clusters`. For the ladder rows (one observation per dataset) it equals the binomial se up to √(G/(G − 1)). The config's "binomial standard error about 1%" (calibration `_doc`, frozen) holds for the ladder and system-gate rows only; the per-target rows' se is larger.
46. **Real mode and a missing calibration file (A8 review, INT-2).** A missing or unreadable `data/regime-calibration.json` in real mode is an operational error, not a verdict: `build-regime.calibrationAction` logs a GitHub `::error` annotation, writes nothing and exits 1 (status "no-calibration"), so the previous graded files are kept and no ungraded month is appended to the record. A valid file the gate refuses (failed, another config or method, too few datasets, another density, a system-gate row not calibrated) still gives the designed no-edge record, with a `::warning` annotation naming the first failing condition (`calibrationRefusal`). Blind builds go on in both cases with a plain log line. The check runs right after the previous files are read, before the inputs are loaded and before any write path (A9 review, INT-A9-4): before, a held official month rewrote `regime-now.json` and exited 0 ahead of it, so a missing file went unreported until the month advanced. Now a real build with a missing or unreadable file always exits 1 with nothing written (`decisionMonth` null in the result), held month or not.

**Amendment A9 (config 1.2.0; decided by the lead before the full calibration run, on synthetic evidence only; resolves A8-STAT-3):**

47. **Scope-matched calibration consequences (config `evaluation.calibration.onOversize`, `runRule`).** Before A9 any gated test above maxRejection failed the whole file, so one oversize per-asset test turned the whole system to no-edge. Now the consequence matches the scope of the failing test. System-level failures still refuse the file (verdict no-edge, "calibration failed or missing"): a missing file, another config or method, fewer than minDatasets datasets, another draw density or direction, a gated test never exercised, a system-gate row not marked calibrated, or the system gate's false-opening rate above maxRejection. A gated test whose rate exceeds maxRejection (7.5% against a nominal 5%) is "oversize": (a) an oversize ladder rung cannot pass (`onOversize.ladderRung` "cannot pass"): `selectLadder(…, blocked)` sets its pass false in the observed selection and in every draw's re-selection, so it cannot open the system gate, join the operative set or feed `gateOpenRate`; Holm still runs over all four rungs (m = 4; dropping the rung would loosen the others' correction), but the other rungs' step-down treats the blocked rung's p as 1, so it lends them no step-down credit: its untrusted rejection cannot add a rung to the operative set or open the system gate, in the observed selection or in any draw's re-selection (`gateOpenRate`). The blocked rung's own pPen and pHolm are those of the unmasked family, so the record shows what it would have scored (lead decision on A9-STAT-2, 2026-12-21, section 12 item 14; before, its rejection could lower the others' multipliers from 4 to 3 and 2). The record's ladder row says `oversize: true`. (b) An oversize target is capped at Watch (`onOversize.target` "watch"): `capGrade` with `calibrationOversize`, the flag "calibration oversize" (`onOversize.flag`) on its Watch card and `TargetEvaluation.flags.calibrationOversize`; every draw's grade is capped the same way (`runMainFamily` opts.oversize), so the chance meter's expected calls do not count it either. An oversize target also cannot support another target: it stays in the h = 1 Westfall-Young and BH families (m = 11), but the other targets' adjustments see its p as 1, observed and in every draw (`runMainFamily`: `p1Masked` and `pkMasked`). In WY that orders its test last, so its draws still enter every successive minimum and the others' adjusted p can only rise. Its own pWY and q are those of the unmasked family (what it would have scored), so its uncapped grade and Watch basis read as before. Without this, an oversize target at the p floor could be the second of the two floor tests that, before 2027-09 (choice 41), let another target reach Moderate (the reviewer's check: at D = 539, EQ oversize and DUR both at p = 1/540 gave DUR qPen 0.0509; masked, DUR's qPen is 0.1019). Lead decision on A9-STAT-1, 2026-12-21, section 12 item 14. The no-call card says in plain words why it cannot be a call ("its test fires too often on pure noise (8.1% against a 7.5% limit), so it can be on Watch but not a call"), and the verdict sentence names an oversize rung ("Valuation is not counted: …"); a rate just above the limit shows more decimals ("7.52% against a 7.5% limit", choice 50). The lists are recomputed by `calibrationGate` from the file's test rows (`calibrationOversizeTests`; a stored `oversize` list is informational and never trusted) and apply only when the gate accepts the file. `CALIBRATION_METHOD` is "forced-operative-v4-forward": the measured statistics are those of v3 (A8), but a v3 file's `pass` meant "every gated test within maxRejection", so it is refused. The run rule (`calibration.runRule`, echoed in the file and in `record.nullSizeMeta.runRule`): one full run at the configured sizing; its result stands for this version, with no re-run and no pilot that could steer it. Deterministic: same file, same lists, same grades; the skip key carries the lists (choice 20). K_spec stays 5: the change was decided before the full run, from synthetic evidence only.
48. **The p-floor rows (A8-STAT-2 follow-up).** The calibration file reports two more family-wise rows, never gated: `ladder:p-floor` (the share of (dataset, rung) ladder tests whose rank p sits at its floor 1/(1 + draws)) and `h1:p-floor` (the same over (dataset, forced set, target) 1-month tests), each with `designLevel` = 1/(1 + draws) (1/540 = 0.00185 at the production density), `n` and `se` clustered by dataset (`regime-calibrate.pFloor`, `atPFloor`, `clusteredRate`). If these rates sit well above the floor, the floor p is reached far more often than its face value, which is what "a p at its floor overstates the evidence" means. They are computed from quantities the script already measured (`DatasetResult.ladderP`, `ForcedResult.p1`), so the gated statistics do not change. Published in `record.nullSizeMeta.familyWise` with n and se (design levels to 6 significant digits, so 1/540 = 0.00185185 reads back as the calibration's own 539 draws: round(1/level) − 1; A9 review, INT-A9-5). The technical method page quotes the floor from the row's design level, "1 in 540, from the calibration's 539 draws", not from this month's draw count: under the run rule the calibration is not re-run while the main window grows one draw a month. Its paragraph on whether a p at its floor overstates the evidence is built from the rows: it claims an excess only where a measured rate is above its design level, names both floor rows, and says plainly when the system gate is within its design level (A9 review, INT-A9-1).
49. **K_spec stays 5 through A9.** No entry of 1.2.0 followed from a look at a real return result; the lead confirms K_spec = 5 (`specSearch.kSpec`).
50. **A9 review fixes (reporting only; no gated statistic changes).** (a) Rates beside the 7.5% limit (A9-TEXT-1, INT-A9-2): one formatter, `rate-text.fmtRateNearLimit(rate, limit)`, gives 1 dp and more decimals (up to 4) whenever 1 dp would read as equal to the limit while the rate differs (0.0752 → "7.52%", 0.07501 → "7.501%", 0.0749 → "7.49%"); the takeaways texts (`oversizeReason`, `oversizeRungClause`), the build's oversize log lines, the cross-file check messages and every page (`labels.fmtCalibrationRate`) use it. `output.publishedOversizeRate` publishes an oversize rate at 5 dp but never on or below the limit (rounded up when 5 dp would land there), so 187/2493 = 0.075010 publishes 0.07501 where 4 dp gave 0.0750. (b) `calibrationNullSizeMeta` marks the system gate calibrated only when the file says `calibrated: true`, the gate's own test (A9-META-1). (c) Per target and forced set rows (A9-STAT-3, the minimum fix; reported, never gated): `regime-calibrate.summarise` writes `byTargetSet` [{target, set, rejection5, n, se}] over the datasets that exercised each (target, set) pair (n = 0 pairs left out); `record.nullSizeMeta.byTargetSet` publishes them (rates and se 4 dp) and the technical method page lists those above the limit, marking the one equal to this month's operative set. Oversize is still judged on the pooled h1:<target> row (config frozen); the lead declined to apply onOversize to the row for the observed operative set in 1.2.0 (section 12 item 14). The measured statistics of `runDataset` are untouched: `byTargetSet` reads the forced-set p values it already returned.

## 9. Build and calibrate scripts (integrator)

### `scripts/build-regime.ts`

```
flags: --blind | --unblind | --state-only, --force, --run-date=YYYY-MM-DD (tests), --verbose
1. Parse flags. Mode: blind | real | state-only. Real mode is refused unless --unblind, or the
   committed record has a real unblindedAt and the current config hash (section 5). No mode flag:
   real only when that committed record qualifies, otherwise blind. onProgress logs stage names,
   draw counts and wall times only, in every mode.
2. inputs = loadRegimeInputs()                       (reads .cache/regime only)
3. config.configHashMatches() (the loaded config-v1.json bytes hash to the frozen CONFIG_SHA256); abort on mismatch.
4. previous = output.readPrevious(outputDir(mode))
5. official = realtime.determineOfficialMonth({runDate, previous: previous.now?.meta.decisionMonth,
      build: D => {cal = engineCalendar(D); returns = buildReturns(…blind…); book = resolveSeries(…);
                    panel = buildPanel(book, realtime); stateSplices = stateSpliceChecks(…)}})
   If official.held: write heldNow(previous.now, …) only (now.json), exit 0. A first run that steps
   back writes the earlier month in full with now.json marked held (choice 34). An unreadable cache
   in step 2 marks the previous now.json held and exits 1 (choice 35).
6. Skip check (choice 20): same D, inputsSha256 (through D), configSha256, codeRev, calibration state
   and release-calendar state as committed, all four files valid (validateOutputs) and unchanged since
   the last full build (.cache/regime/build-state.json), and no --force → log "unchanged" and exit 0.
7. cal = engineCalendar(D); returnsBase = buildReturns(inputs, cal, {blind, spliceShift: 0});
   returnsSplice = buildReturns(inputs, cal, {blind, spliceShift: CONFIG.targets.spliceShiftMonths})
8. book = resolveSeries(inputs, returnsBase, cal)
9. panel = buildPanel(book, {vintage: "realtime", altFrameCoords}); panelLatest = buildPanel(book, {vintage: "latest"})
10. derived = deriveTargets(returnsBase); derivedSplice = deriveTargets(returnsSplice)
11. health = dataHealth(book, panel, returnsBase, stateSpliceChecks(inputs, cal))
12. revised = revisedAxes(book, panel, 24); model = measurementModel(panel, revised);
    realtimeM = memberships(panelAxes(panel), model); published = publishedNames(realtimeM, previous.log, cal)
13. analog = runAnalog(panel, {names: published}, mode === "state-only" ? null : returnsBase, cal);
    (state-only spells carry no outcomes: section 5)
    weightsRev = buildAnalogWeights(panelLatest); noveltyRev = novelty(panelLatest)
14. pricing = runPricingAll(panel, book, cal); macro = runMacroAll(panel, book, analog.weights, cal)
15. regimes = runRegimes({book, panel, panelLatest, revised, pricing, analog, log: previous.log, runDate})
    --state-only: write .cache/regime/state-only.json (state rows, regime, chips, pricing rows without
    badges, macro lines without tests, splices, health, firstStateMonths, analog spells without
    outcomes) and exit 0.
16. base = precompute({variant: "base", scores: buildScoreBook(panel, derived), weights: analog.weights, …});
    revisedPre = precompute({variant: "revised", scores: buildScoreBook(panelLatest, derived), weights: weightsRev, …});
    splicePre = precompute({variant: "splice", scores: buildScoreBook(panel, derivedSplice), weights: analog.weights, …})
17. calibration = readCalibration() (data/regime-calibration.json, config evaluation.calibration.file,
    committed, resolved against the repository root in every mode; parsed with
    schema.CalibrationFileSchema: null if missing, and null with a build warning if it is not valid
    JSON or not a calibration file, so a malformed file closes the gate instead of breaking the record)
    evaluation = runEvaluation({base, revised: revisedPre, splice: splicePre, yBase: derived.outcomes,
                  ySplice: derivedSplice.outcomes, macro, pricing, returns: returnsBase, derived,
                  log: previous.log, previousNow: previous.now, calibration,
                  staleTargets, unusualAtD, onProgress})
    The calibration gate (amendments A6, A8, A9) is inside. System-level failures refuse the file:
    a missing or failed file (pass false), one whose config hash, method, datasets (< minDatasets),
    drawStride or directions differ, one with a gated test that has no exercised row, a system-gate
    row not marked calibrated (A8-MIN-6), or a system-gate rate above maxRejection → verdict no-edge
    "calibration failed or missing", grades "none", no tilts. A gated test above maxRejection no
    longer refuses the file (amendment A9, config calibration.onOversize, choice 47): the gate
    recomputes the oversize lists from the file's test rows (a stored list is never trusted) and
    runEvaluation applies them in the observed run and in every draw: an oversize rung cannot pass
    (observed selection, gate, operative set, and every draw's re-selection for gateOpenRate); an
    oversize target is capped at Watch (grade ≤ Watch, flag "calibration oversize", never a call),
    and each draw's grading caps it the same way, so the chance meter counts it as the observed
    run does. Neither lends the others anything: an oversize rung enters the other rungs' Holm, and an
    oversize target the other targets' WY and BH, as p = 1 (observed, per draw and in power; choice 47).
    Everything else is graded as usual.
    The calibration check runs before the inputs are loaded and before any write path (held
    month, unreadable cache; A9 review, INT-A9-4), calibrationAction (choice 46): real mode with a
    missing or unreadable file logs ::error, writes nothing and exits 1 (status "no-calibration"); real mode with a file the
    gate refuses logs ::warning with the reason (calibrationRefusal) and goes on to the no-edge
    record; blind mode logs one line and goes on. An accepted file with oversize tests logs one
    line per test with its consequence (calibrationOversizeLines: ::notice in real mode, a
    "[regime] calibration oversize:" line in blind mode).
18. takeaways = runTakeaways({D, runDate, panel, derived, pre: base, matrix: analog.matrix, evaluation,
                  regimes, analog, macro, pricing, health, previousNow: previous.now, returns: returnsBase})
19. bundle (with marketsAsOf = realtime.marketsAsOf(book)) → outs = {assembleNow(bundle, {warnings}),
      assembleHistory(bundle, {warnings}), assembleRecord, appendLog(previous.log, logEntry, official)};
    log the warnings (carried-forward membership months). Wrap 19–21 in try/catch: an assembly throw
    (e.g. undefined memberships at D) is handled like a validation failure (keep the files, exit 0).
20. v = validateOutputs(outs, previous, references); if !v.ok: log the errors, keep the previous files,
    exit 0 (spec 6.6; the workflow's failure check sees the stale meta).
21. writeOutputsAtomic(outs, outputDir(mode)); record the build state (release state, file hashes); print a short summary. Real mode: D, verdict kind,
    timings. Blind mode: D, data health (stale inputs, held or not), stage timings and the output
    paths ONLY. Never the verdict kind, operative rungs, grades, call or Watch counts, or any
    statistic: the verdict kind alone says whether a blind ladder rung passed. --verbose does not
    change this in blind mode.
```

The integrator also adds:

- `regime:build`, `regime:calibrate` and the test list to `package.json` (the lead's decision);
- the workflow build step (`.github/workflows/update-inflation.yml`, "Build the regime engine"): `npm run
  regime:build` after the fetch, with no mode flag: blind until a qualifying unblinded record exists
  (section 5: a real `meta.unblindedAt` date and the current config hash), real since the committed
  record of the one unblinded run (2026-12-21). It rebuilds only when a new official month enters or an
  input, the config, the code or the calibration changed. CI never runs `regime:calibrate`: the lead runs it locally (about an hour) and commits
  data/regime-calibration.json.

### `scripts/regime-calibrate.ts` (amendments A6, A8, A9)

```
flags: --datasets=N (default: as many as fit targetMinutes 60, at least minDatasets 500),
       --smoke (20 datasets, maxRejection 0.15), --stride=N (diagnostic density), --workers=K,
       --out=PATH (write the file to PATH instead; any run)
1. inputs = loadRegimeInputs(); D = the latest official month; cal = engineCalendar(D).
   Only the real calendar length and the missingness masks are read (the panel's NaN pattern
   per coordinate, each target's first and last finite return month). The spans come from
   buildReturns(inputs, cal, {blind: true, spliceShift: 0}) (the span is unchanged by blinding);
   the script never builds real-mode returns. No real outcome enters.
2. For dataset j = 1..N (a seeded PRNG local to the script, seed j; the RNG is allowed here,
   the placebo draws stay deterministic):
   - state: 14 coordinates, each AR(1) with phi = ar1Phi and N(0, 1 − phi²) innovations, clipped ±3,
     the real missingness applied;
   - returns: per target, iid N(0, 0.04²) monthly log returns over the real span (a fixed sd,
     `SIGMA` in the script: no real or blinded return is read), so the true predictability is zero;
   - derived = deriveTargets(synthetic ReturnsBook, rPred = r as in synthetic mode): TR is built
     from the synthetic returns, so the own-trend null is calibrated with the real coupling;
   - weights = buildAnalogWeights(synthetic panel); memberships = uniform 1/8 (unused by gated tests);
   - pre = precompute(…); family = drawFamily("main", windows.main, {stride: drawStride 1,
     directions: calibration.directions ["forward"]}): the production draw set (A8);
   - res = runMainFamily(workspace(pre), derived.outcomes, {family, live: empty, …}): the ladder
     tests (ladder:r1..r4, raw p ≤ nominal, and Holm × K_spec family-wise);
   - the per-target tests with FORCED operative sets (reviewer fixes F5, R5; method
     "forced-operative-v4-forward" since A9; the measured statistics are those of v3, A8): for each
     set in FORCED_SETS ([1], [2], [3], [4], [1,2,3,4])
     evaluate.forcedTargetNull runs the observed and every draw's forecasts with that set held
     fixed (the conditional null the build uses, F1) and records h1 / h12 raw p ≤ nominal per
     target and the WY h1 family-wise rejection. On null data the ladder almost never selects a
     rung, so calibrating the per-target tests through the gate would test nothing: they would
     almost always see f ≡ 0. At the production density the gate CAN open (A8: min
     Holm-penalised p = 4·K_spec/(1 + 539) ≈ 0.037 ≤ alpha), and the share of datasets whose
     gate opened is the system gate's false-opening rate. Structural zeros
     (a forecast that is zero in the observed run and every draw) are left out; a zero
     that depends on the outcomes (score.pooledSlope floors b at 0) counts as a p near 1.
     v1 left those out too and overstated the per-target rates (about half the null
     datasets have an observed f ≡ 0 under a forced rung).
3. Write the CalibrationFile (2-space JSON, trailing newline; key order fixed): configSha256,
   codeRev (content hash, provenance only), createdAt, datasets, drawStride, directions,
   decisionMonth, maxRejection, seconds, method, forcedSets, tests (rejection5, n exercised
   observations, gated, and the se clustered by dataset with its number of clusters, choice 45),
   familyWise (ladder:holm, h1:westfall-young, system-gate, h1:strong-bar, h1:moderate-bar, each
   with its designLevel and n: the nominal 5% for Holm and WY, alpha/K_spec = 1% for the system
   gate and the Strong bar, q/K_spec = 2% for the Moderate bar; choice 42; and since A9
   ladder:p-floor and h1:p-floor: the share of (dataset, rung) and (dataset, forced set, target)
   tests whose p sits at its floor 1/(1 + draws), designLevel = that floor, with n and the se
   clustered by dataset; choice 48), pass, oversize, undersize, runRule and byTargetSet (A9 review,
   A9-STAT-3: per target and forced set, the h = 1 rate over the datasets that exercised it, n and
   se; reported, never gated; choice 50), in that key order (bySet, the per-set rate pooled over
   targets, is printed in the table, not written; the table also lists the target × set rows
   above maxRejection).
   A gated test with n = 0 is "NOT CALIBRATED" and fails the file. The system gate is gated when
   it can open (calibrated: true; its rate must be ≤ maxRejection for pass) and reported
   calibrated: false with a note otherwise. The grading-bar and p-floor rows are reported, never
   gated. pass (amendment A9) = the system-level checks only: every gated test exercised, and the
   calibrated system gate ≤ maxRejection. oversize (A9, informational) = the gated tests whose
   rate exceeds maxRejection, each with its consequence in words (oversizeConsequence); the build
   ignores it and recomputes the list from the test rows. runRule echoes config
   calibration.runRule: one full run at the configured sizing, and its result stands for this
   version (no second run, no pilot that could steer the choice). The printed table marks each
   oversize test "OVERSIZE: <consequence>", lists the oversize tests and states the verdict as
   "PASS/FAIL (system-level checks)". The measured gated statistics are unchanged from v3: A9
   changed only what the file's numbers lead to.
   Where: the full run (not --smoke, drawStride = config, ≥ minDatasets datasets) writes
   data/regime-calibration.json, which the lead reviews and commits (synthetic data only); --out=PATH
   writes PATH instead, for any run; smoke and scratch runs write nothing without --out.
   evaluate.calibrationGate returns {ok, reason, oversize: {rungs, targets}}. It accepts a file
   only with configSha256 = CONFIG_SHA256, method = CALIBRATION_METHOD (a v3 or older file is
   refused: its pass meant every gated test within maxRejection), pass, datasets ≥ minDatasets,
   drawStride and directions as configured, every gated test (ladder r1..r4, h1 for the 11
   targets) present with every row gated, n > 0 and a finite rate, and a system-gate row marked
   calibrated: true whose rate is ≤ maxRejection (a row marked calibrated: false is refused: at
   the production density the gate can open, A8-MIN-6). A gated test's rate above maxRejection
   does not refuse the file (A9): evaluate.calibrationOversizeTests recomputes the oversize tests
   from the rows (the largest rate per test, strictly above maxRejection) and the gate returns
   them as oversize.rungs [{rung, rejection5}] and oversize.targets [{target, rejection5}], in
   rung and target order; both lists are empty when the file is refused.
4. Print the rejection table and the gate-open count (synthetic, so allowed). The build publishes
   nullSize in the record (evaluate.calibrationNullSize: the committed file's gated, exercised
   tests, 3 dp; empty for a file of another config or method) and nullSizeMeta (A8 page round,
   evaluate.calibrationNullSizeMeta: datasets, method, drawStride, directions, pass, createdAt,
   whether calibrationGate accepted the file, the system-gate row, and every family-wise row with
   its design level, familyWise, A8 review, plus n and se and the oversize list and runRule since
   A9, and byTargetSet since the A9 review; null for a missing file or one of another config or
   method).
```

## 10. Schema fields and their producers

Output rounds everything. "→" means "assembled by".

### `data/regime-now.json` (`RegimeNowSchema`)

**meta**

| Field | Producer |
|---|---|
| `meta.version` | `CONFIG.version` → `output.assembleNow` |
| `meta.configSha256` | `config.CONFIG_SHA256` → `output.assembleNow` |
| `meta.codeRev` | build script (content hash of the engine files) → `EngineBundle.codeRev` |
| `meta.generatedAt` | build script (clock) → `EngineBundle.generatedAt` |
| `meta.decisionMonth` | `realtime.determineOfficialMonth` |
| `meta.obsMonths` | `realtime.obsMonthsAt(D)` |
| `meta.marketsAsOf` | `realtime.marketsAsOf(book)` → `EngineBundle.marketsAsOf` (the bundle carries no book) |
| `meta.officialHeld` | `realtime.determineOfficialMonth` (`held`); `output.heldNow` sets it true |
| `meta.staleInputs` | `realtime.dataHealth` (`stale`: id, expected, last) |
| `meta.nextOfficialUpdate` | `realtime.nextOfficialUpdate` |
| `meta.statisticsExamined` | `CONFIG.statisticsExamined.total` |

**verdict**

| Field | Producer |
|---|---|
| `verdict.kind`, `verdict.sentence` | `takeaways.verdict` (gate from `evaluate.runEvaluation`: `systemGate`, `calibration.ok`, `systemDemoted`); since A9 the sentence names an oversize rung in plain words (`takeaways.oversizeRungClause`, from `calibration.oversize.rungs`: "Valuation is not counted: its test fires too often on pure noise (8.1% against a 7.5% limit).") instead of saying it "adds nothing measurable" (`operativeClause(operative, oversize)`), and the gate-closed no-edge sentence carries the same clause (choice 47) |
| `verdict.sinceLastMonth` | `takeaways.sinceLastMonth` |
| `verdict.operativeRungs` | `evaluate.selectLadder` → `EvaluationResult.operative` |
| `verdict.chance.tests`, `rawPasses`, `rawExpected`, `watchExpected` | `evaluate.chanceMeter` → `takeaways.verdict` |
| `verdict.chance.expectedFalseCalls` | `takeaways.expectedFalseCalls` |

**Cards** (`calls[]` and `watch[]`, both by `takeaways.buildCards` → `takeaways.cardFor`)

| Card field | Producer |
|---|---|
| `target`, `kind` | `takeaways.buildCards` |
| `headline`, `direction` | `takeaways.cardFor` |
| `tiltPp12`, `normalPp12` | `evaluate.forecastRun` (observed `tiltPp12`, `normalPp12` at D) via `takeaways.targetRows` |
| `range80`, `rangeSpells` | `score.range80` |
| `grade` | `evaluate` (`gradeTarget`, `capGrade`; an oversize target is capped at Watch, A9) |
| `basis` | `takeaways.cardFor` (from `TargetEvaluation`); an oversize target's Watch basis gives the reason: "placebo 93rd at h = 1, not a call: its test fires too often on pure noise (8.1% against a 7.5% limit)" (A9) |
| `status` | `takeaways.statusFor` |
| `size.units`, `size.activeWeightPct` | `score.sizeUnits`, `score.activeWeightPct` |
| `why` | `score.contributions` / `spreadContributions` (largest 3–5) |
| `regimeContext` | `analog.piDecomposition` → pp in `takeaways.cardFor` |
| `conflicts` | `takeaways.conflictsFor` |
| `triggers` | `score.triggers` / `spreadTriggers` |
| `record.spells`, `record.hit`, `record.meanVsNormalPp` | `score.callRecord` |
| `record.liveMonths`, `record.liveIcU` | `evaluate.liveStats` |
| `flags` | `evaluate` (`realtimeVsRevised.flag` → "revision-dependent"; `TargetEvaluation.flags.calibrationOversize` → "calibration oversize", config `calibration.onOversize.flag`, amendment A9) → `takeaways.cardFor`, in that order. `schema.CardSchema`: the enum is `["revision-dependent", "calibration oversize"]`, and "calibration oversize" is allowed on a Watch card only (an oversize target is capped at Watch, so it is never a call) |

**No-call card, macro and pricing**

| Field | Producer |
|---|---|
| `watchOnMain` | `evaluate.chanceMeter` (`watchOnMain`; false when `watch` is empty) |
| `noCall.nearest[]` (target, grade, lacks, trigger) | `takeaways.buildNoCall` (gates from `evaluate.gradeTarget`, trigger from `score.triggers` "qualify"); for an oversize target the first cap line is "its test fires too often on pure noise (8.1% against a 7.5% limit), so it can be on Watch but not a call" (`takeaways.oversizeLack` → `oversizeReason`, the rate from `calibration.oversize.targets`, 1 dp, more decimals when 1 dp would read as the limit, choice 50; A9), and it is not called "demoted on its live record" |
| `noCall.noCallShare` | `evaluate.walkForwardStatus` |
| `macro.rec` / `macro.inf`: `p`, `benchmark`, `baseRate` | `macro.runMacroAll` (P_analog, P_bench, base at D) → `macro.macroOutcomeAt` |
| `macro.*.supported`, `pPen` | `evaluate.runMacroFamily` |
| `macro.*.dBrier` | `macro.runMacro` |
| `macro.*.loro` | `macro.leaveOneRecessionOut` (REC), null (INF) |
| `macro.*.sentence` | `macro.macroOutcomeAt` |
| `pricing[]`: `id`, `unit`, `now`, `obsMonth`, `marketImplied`, `dataOnly`, `gap`, `flagged`, `convergenceShare`, `sentence` | `pricing.runPricingAll` → `pricing.pricingRowAt` |
| `pricing[].convergenceN`, `convergenceHits` (optional; hits ≤ N) | `pricing.convergenceStats` → `PricingRun` → `pricing.pricingRowAt` (choice 6) |
| `pricing[].gapPctile`, `gapPctileN` (optional) | `pricing.gapPctileAt` (1 dp; null when the readout is not available; choice 38) |
| `pricing[].badge`, `pricing[].pPen` | `evaluate.runPricingFamily` |

**regime**

| Field | Producer |
|---|---|
| `regime.names` (id, label, p) | `regimes.publishedNames` at D → `regimes.runRegimes` |
| `regime.modal`, `since`, `mixed`, `alert` | `regimes.headline` |
| `regime.inflationDir` | `regimes.headline` (axis P of `i_mom`) |
| `regime.display` | `regimes.displayMode(regimes.calibrate(…))` |
| `regime.chips[]` (id, label, word, z, native, obsMonth) | `regimes.buildChips` (`state.nativeReading`, `pricing.pricedPath`, the pricing rows, `analog.novelty`) |
| `regime.frameNote` | `CONFIG.regimes.frameSensitivity.frameNote` → `regimes.runRegimes` |
| `regime.altFrame` | `regimes.frameSensitivity` |
| `regime.flips` | `regimes.flipDistances` (`state.zMoveToNative`) |
| `regime.novelty` (pct, unusual) | `analog.novelty` at D → `output.assembleNow` |
| `regime.analogs.kish`, `spells80`, `spells[]` (start, end, share, regime, outcomes) | `analog.runAnalog`, `analog.nearestSpells(weights, t, memberships, returns, cal)` (outcomes = the `returns.realised12Pp` formula, kept local; `cal` labels the spell months, since `returns` may be null) |
| `regime.forward12` | `analog.forwardMix` |
| `regime.measurementCov` | `regimes.measurementModel` (Σ_D) → `regimes.runRegimes` |

**State, targets and provisional**

| Field | Producer |
|---|---|
| `state[]` (id, block, z, pct, d1, d3, native, obsMonth, frame) | `state.stateRows` (`coordPercentile`, `nativeReading`, `realtime.mainObsMonth`) |
| `targets[].id`, `status` | `takeaways.targetRows` (status from `realtime.dataHealth.targetsOk`) |
| `targets[].s` | `EvaluationResult.scores` at D (observed s, or `evaluate.descriptiveScores` when the operative set is empty; 0 when NaN) → `takeaways.targetRows` |
| `targets[].tiltPp12`, `normalPp12` | `evaluate.forecastRun` (observed) → `takeaways.targetRows` |
| `targets[].grade`, `isCall` | `evaluate.runEvaluation` → `takeaways.targetRows` |
| `targets[].why` | `score.contributions`, `score.spreadContributions` |
| `targets[].shapleyPp` | `analog.shapleyBlocks` × 100·σ·√12 → `takeaways.targetRows` |
| `targets[].triggers` | `score.triggers`, `score.spreadTriggers` |
| `provisional` | always null (`output.assembleNow`; amendment A1) |

### `data/regime-history.json` (`RegimeHistorySchema`)

| Field | Producer |
|---|---|
| `months` | `CONFIG.regimes.historyFrom`..D → `output.assembleHistory` |
| `coords.<id>` | `state.buildPanel` (real-time) z |
| `names.<id>` | `regimes.publishedNames` (live months copied from the log; undefined months carry the previous month's, choice 31) |
| `namesHindsight.<id>` | `regimes.memberships(panelAxes(panelLatest), model)` (same carry-forward) |
| `scores.<target>` | `EvaluationResult.scores`; live months copied from the log's `s` |
| `status.<target>` | `evaluate.walkForwardStatus` (live months from the log's calls and watch; D from the run's flags) |
| `rec`, `inf` | `macro.runMacroAll` → `runs.<id>.pAnalog`; live months copied from the log |
| `recBenchmark`, `infBenchmark` | `macro.runMacroAll` → `runs.<id>.pBench` |
| `pricing.<id>` (marketImplied, dataOnly, actual, flagged) | `pricing.pricingHistory` |
| `nber` | `macro.nberSpells` |

### `data/regime-record.json` (`RegimeRecordSchema`)

**meta, ladder and targets**

| Field | Producer |
|---|---|
| `meta.inputsSha256` | `realtime.inputsSha256` |
| `meta.configSha256`, `meta.version` | `config.CONFIG_SHA256`, `CONFIG.version` |
| `meta.draws` (window, n, family) | `evaluate.runEvaluation` → `EvaluationResult.draws` (main, macro, pricing ×3; `family` is the draw family id, `schema.DrawFamilyIdSchema`, optional and unique, A8 page round) |
| `meta.unblindedAt` | build script (first real run date, carried forward; "blind run" in blind mode) |
| `ladder[]` (rung, window, icU, pct, pPen, pHolm, icA, icB, pctB, pass, nullMean, oversize) | `evaluate.runMainFamily` (`ladderPass`, `selectLadder`, `placebo.nullMean`); `output` drops `LadderRow.p` (strict schema). `oversize` (boolean, optional, amendment A9): the accepted calibration found the rung's test oversize, so `selectLadder` blocks it (pass false whatever its p; Holm still runs over all four rungs, but the other rungs' pHolm treat it as p = 1, while its own pHolm is the unmasked one, choice 47); the schema refuses oversize true with pass true |
| `targets[].id`, `start` | `CONFIG` targets (`inferenceStart`) |
| `targets[].h1` (icU, pct, pWY, pPen, q), `h12` (icU, pct) | `evaluate.runMainFamily` (`observedP`, `percentile`, `westfallYoung`, `benjaminiHochberg`, `penalise`); pWY = min(1, K_spec × WY p), q = min(1, K_spec × BH q) |
| `targets[].icA`, `icB`, `decades`, `lodo`, `loeo` | `evaluate.targetPass` (observed); decades only where the h1 window has months |
| `targets[].spells[]` | `score.episodeSpells` + `score.spellAggregates` |
| `targets[].callRecord` | `score.callRecord` |
| `targets[].placeboHist`, `placeboRange` | `placebo.histogram` |
| `targets[].realtimeVsRevised` | `evaluate.runEvaluation` (revised `evaluateOutcomes`) |
| `targets[].splice` | `returns.buildReturns` (`splices` row of the target's live-tail splice) + `evaluate` (`spliceSensitive`) |
| `targets[].nullMean` | `placebo.nullMean` |
| `targets[].ctR2`, `cwT` | `evaluate.ctR2`, `evaluate.cwT` (0 for an identically zero forecast, choice 24) |
| `targets[].grade` | `evaluate.runEvaluation` |
| `targets[].live` | `evaluate.liveStats` |

**Splices, families and the rest**

| Field | Producer |
|---|---|
| `splices[]` | `returns.buildReturns` (target splices, cash) + `realtime.stateSpliceChecks`; `output` drops `SpliceCheck.n` (strict schema) |
| `macro[]`: dBrier, pct, pPen, pHolm | `evaluate.runMacroFamily` |
| `macro[].loro` | `macro.leaveOneRecessionOut` (INF: []) |
| `macro[].reliability` | `macro.reliabilityTable` (P_analog) |
| `pricing[]`: icU, pct, pPen, pHolm | `evaluate.runPricingFamily` |
| `pricing[].oosRmseDataOnly`, `convergenceShare`, `convergenceN`, `convergenceHits` (optional) | `pricing.runPricing` (`oosRmse` at D; `convergenceStats`) |
| `pricing[].gapPctile`, `gapPctileN` (optional) | `pricing.gapPctileAt` at D (1 dp; as in regime-now, null when the readout is not available; choice 38) |
| `targets[].episodes` (optional) | `TargetEvaluation.episodes` (`evaluate.targetPass` + `episodeCondition`; hitRate to the probability dp; choice 39) |
| `calibration[]` | `regimes.calibrate` |
| `power[]`, `mde` | `evaluate.powerAnalysis` |
| `chance` | `evaluate.chanceMeter` (bands under the observed operative set; Watch and call bands zero when the effective gate is closed, choice 43); `chance.gateOpenRate` (optional, A8 review): the share of main draws whose own ladder re-selection opens the gate, 3 dp (choice 33) |
| `nullSize[]` | `data/regime-calibration.json` (`scripts/regime-calibrate.ts`, committed; read by `build-regime.readCalibration`) → `evaluate.calibrationNullSize` → `output.publishedNullSize` → `output.assembleRecord` |
| `nullSizeMeta` (optional, nullable) | the same file → `evaluate.calibrationNullSizeMeta` (datasets, method, drawStride, directions, pass, accepted = `calibrationGate` ok, createdAt, systemGate {rejection5, calibrated} or null, and familyWise [{family, rejection5, designLevel or null, n or null, se or null}] (optional, A8 review, choice 42; n and se and the rows "ladder:p-floor" and "h1:p-floor" since A9, choice 48), oversize [{test, rejection5, consequence}] (optional, A9: the gated tests above maxRejection, recomputed from the file's test rows, with the consequence in words from `evaluate.oversizeConsequence`; informational, applied only when accepted is true) and runRule (string or null, optional, A9: the run rule the file echoes), and byTargetSet [{target, set, rejection5, n, se or null}] (optional, A9 review, A9-STAT-3: the file's per target and forced set h = 1 rates, n > 0 rows only; reported, never gated; choice 50); systemGate.calibrated is true only when the file's row says `calibrated: true`, as the gate reads it (A9-META-1)) → `output.publishedNullSizeMeta` (familyWise rates 3 dp, design levels 6 significant digits so the p floor 1/540 = 0.00185185 reads back as 539 draws, se 4 dp; oversize rates by `publishedOversizeRate`, 5 dp and never on or below the 0.075 limit, so 0.075010 stays visibly above it; byTargetSet rates and se 4 dp); null for a missing file or one of another config or method (choice 40) |
| `oldRuleCalibration` | `evaluate.oldRuleRate` |
| `statisticsExamined` | `CONFIG.statisticsExamined`: oldPage = `.oldPage.total`, pilots = `.pilots.total`, v1, total (the config nests the first two) |
| `variantLog` | `output.METHOD_LOG` (choice 36; carried forward only from an unblinded record), plus one entry per `EvaluationResult.demotions` item |
| `dataDepth[]` | `realtime.dataDepth` |

### `data/regime-log.json` (`RegimeLogSchema`)

| Field | Producer |
|---|---|
| `about` | `output.appendLog` |
| `entries[].decisionMonth`, `loggedAt`, `configSha256` | `output.logEntry` |
| `entries[].operativeRungs` | `evaluate` → `output.logEntry` |
| `entries[].names` | `regimes.publishedNames` at D → `output.logEntry` |
| `entries[].calls`, `watch` | `takeaways.buildCards` (calls) and `TargetEvaluation.isWatch` (watch) → `output.logEntry` |
| `entries[].s` | `EvaluationResult.scores` at D (0 when NaN) → `output.logEntry` |
| `entries[].rec`, `inf` | `macro.runMacroAll` P_analog at D → `output.logEntry` |

## 11. Tests per module

Every test is synthetic. Spec section 8 "Tests" items are marked (spec).

**`realtime.test.ts` (I1)**

- Lag and observation-month table for every coordinate at D = 2026-11 (spec).
- ALFRED as-of reconstruction from a fixture, with observation D − 1 read explicitly when a vintage already holds D (1961-like case) and missing when the vintage ends at D − 2 (shutdown case) (spec).
- Gap rule: one-month gap filled log-linearly; two-month gap not filled; ends not filled. `knownValue` hides a filled month until its right neighbour is known.
- Pseudo-real-time before the first vintage is flagged.
- Official month: held when a core input is missing; a first run steps back at most 12 months and carries the candidate's health (R8).
- A failed target splice (legs through D, overlap correlation below minCorr) makes the target stale and `targetsOk` false, but `official` stays true. A target leg not through D holds the month.
- `resolveSeries` takes `RET_*` from `rPred`: with a synthetic book whose `r` and `rPred` differ, the members follow `rPred`.
- `nextOfficialUpdate`, `marketsAsOf`.
- `inputsSha256` changes with anything a run at D can read and with nothing dated after lastDay(D) (R4).

**`state.test.ts` (I1)**

- One-sided z: perturbing values after t leaves z, med and scale at t unchanged, on both frames (spec).
- Minimum counts; clip at ±3; the coordinate is the mean of its members.
- Truncation of a 420-month synthetic book at a random month gives bit-identical panels (spec).
- `revisedAxes` equals the real-time axes when there are no revisions.
- `zMoveToNative`: a composite moves the member released next by m·Δz·scale.
- `stateRows` order and blocks.

**`returns.test.ts` (I2)**

- Par bond against hand-computed prices, including y = 0 (spec).
- Splice fail-closed on a synthetic mismatched tail (spec).
- `spliceShift` is clamped to the overlap start.
- Cash splice.
- `blindTransform`: shift-then-reverse on a small vector; NaN outside the span; idempotence is not expected.
- `blindPredictorCopy`: the rotation by ⌊L/2⌋ on a small vector. Decoupling, on a synthetic AR(1) return series with φ = 0.3: in blind mode, corr(TR(t), y¹(t)) is near 0, while the same statistic built from `r` alone reproduces the autocorrelation. Synthetic data only.
- Real and synthetic mode: `rPred === r`. `availableAtD` is true despite a failed splice.
- EQ_DUR = EQ − DUR, in both copies.
- `standardisedOutcome`, m and σ windows; TR z.

**`regimes.test.ts` (I3)**

- Halton probabilities sum to 1 and match the product of Φ when Σ is diagonal (spec).
- The error covariance uses only s + 27 ≤ t.
- `since`, `mixed` and `alert` rules.
- `displayMode` band.
- Flip scan finds the smallest move; "not close".
- Chips' words at thresholds.

**`analog.test.ts` (I4)**

- Kish bisection within 0.5% (spec).
- Embargo: no pool month after t − 36 (spec).
- The first weight row at `analog.firstPoolMonth` (1976-12, 120 pool months) for a panel full from 1964-01; analog-based windows start the month after (1977-01).
- Shapley efficiency: the six values sum to A (spec).
- π decomposition sums to A.
- Spread equals its legs: one weight vector, so A(EQ) − A(DUR) equals A of the spread residual (spec).
- `nearestSpells` covers ≥ 50%; with `returns = null` every spell has `outcomes: []`.
- `shapleyBlocks` on several series equals one call per series.
- Novelty percentile.
- Truncation.

**`macro.test.ts` (I4)**

- Onsets from USREC.
- REC eligibility on expansion months only.
- The logit fit rule (one-class sample gives the base rate).
- ΔBrier = 0 when the combo falls back.
- LORO drops 12 months per onset.
- `mapMacro` shifts O and X together and leaves the weights alone.
- Reliability bins.

**`score.test.ts` (I5)**

- Contributions sum to ĉ, and linear triggers zero the score (spec).
- Slope shrinkage and floor (spec).
- Zero rule: mask 4 for a target without V gives ĉ^op ≡ 0 and s ≡ 0, never NaN; `callStrength` of an all-zero f12 is 0.
- `pooledSlope` purge (s + h ≤ t) and the 120-month minimum.
- γ is one-sided.
- Operative masks.
- Episode merging (spec).
- `range80` with too few spells gives null.
- Hysteresis.
- Spread contributions sum.
- Truncation of forecasts.

**`pricing.test.ts` (I6)**

- Walk-forward purge (s + knownLag ≤ t).
- Running X'X OLS equals `linalg.ols` refits.
- Flag rule.
- `mapPricing` leaves the market regressor alone.
- Convergence share.
- Sentence formats.
- Native-unit outcomes published only when t + knownLag ≤ D; IC_u against the hand formula, equal in `runPricing` and `pricingIcU`; history alignment; truncation; per-draw speed (written).

**`placebo.test.ts` (I7)**

- Draw count = 2(L − 119) per both-direction family with no duplicates (spec); `drawFamily("main")` is forward only, L − 119 (A8); macro and pricing keep both directions; power draws are every 2nd forward offset, capped at 200.
- Forward and reversed maps are permutations of the window.
- `applyDraw` keeps values outside the window.
- `rankPValues`, `observedP`, `percentile` and `histogram` edge cases (ties, NaN).

**`evaluate.test.ts` (I7)**

- WY monotonicity; Holm; BH against hand examples (spec).
- IC_u conventions (a zero forecast gives 0).
- A planted ρ = 0.3 signal is detected (spec). Use a small synthetic panel (about 420 months) and a strided draw set to stay under 2 s.
- Null-size smoke test: 20 synthetic nulls, rejection ≤ 15% (spec; may be gated behind an env var if it exceeds 2 s, with `regime:calibrate --smoke` as the CI step).
- Grade rules table.
- Integrity caps.
- The calibration gate (missing, failed or hash-mismatched file gives no-edge).
- Amendment A9 (`evaluate.test.ts`, `evaluate-run.test.ts`): `calibrationGate` returns the oversize lists recomputed from the test rows (a stored list that lies is ignored; a v3 file and a system gate above maxRejection are refused); `selectLadder` with a blocked rung (pass false; its own pHolm unchanged; the others' Holm with it at p = 1, including the A9 reviewer's case that now selects only rung 2); the A9-STAT-1 masking in `runMainFamily`, observed (only IG uncapped on the 2017-12 fixture: its q rises past the Moderate bar) and per draw (only CD uncapped: the near-identity draw makes no call), each shown to fail when that half of the masking is removed; power with an oversize rung or target (power 0, mde null, the others' power no higher) and a blocked rung's lost Holm credit in power; `runMainFamily` with an oversize rung (observed and per-draw: the rung never selected, `drawGate` never above the unblocked run) and with oversize targets (no draw makes a call; uncapped grades and tests unchanged); `runEvaluation` with an oversize target (Watch, flag, not a call, the rest graded as before) and an oversize rung (gate closed, ladder row marked). `takeaways.test.ts`: the oversize lack line, the card flag, `operativeClause` and the verdict sentences. `schema.test.ts`: the new optional fields and their refinements. `build-regime.test.ts`: `summarise` pass semantics, the oversize list and the p-floor rows; the skip key and the oversize log lines.
- A9 review (choice 50): `takeaways.test.ts`: `rate-text.fmtRateNearLimit` (rates just above, just below and at the limit) and the near-limit wording of `oversizeRungClause` and `oversizeReason`; `output.test.ts`: `publishedOversizeRate`, `ceilTo`, `roundSig`, design levels that read back as the draw count, `byTargetSet` published (n = 0 rows dropped); `evaluate.test.ts`: a system-gate row without the calibrated flag is published as not calibrated (A9-META-1); `build-regime.test.ts`: `summarise.byTargetSet` (order, rates, se, unexercised pairs left out, no measured rate changes), the table's target × set lines, near-limit oversize log lines, and the calibration check logged before the first write path (blind mode; INT-A9-4); `schema.test.ts`: `byTargetSet` in both schemas and in the fixtures (EQ above the limit under set 2 alone in calls and no-call, its pooled row within it).
- Pass-1/pass-2 equivalence: the observed result of `runMainFamily` equals `evaluateOutcomes` with the selected operative set.
- Aliasing: `observed.run` is unchanged after the draws (compare with a `copyRun` taken before them).
- No-edge outputs are finite: with an empty operative set, `ctR2`, `cwT`, power, `scores` (descriptive) and every per-target record number are finite, and `scoreKind` is "descriptive".
- `isWatchNow`: the same flags drive the cards, the counts and `history.status` at D; the EQ_DUR rule holds in draws.
- `walkForwardStatus` copies live months from a synthetic log, even when the recomputed path disagrees.
- `applyDemotions`: a no-op below 36 live months; target demotion on wrong-sign call outcomes; system demotion below the 5th percentile.
- `decades` omits decades without months (a target starting in 1995 lists 1990s to 2020s).

**`takeaways.test.ts` (I8)**

- Verdict kinds and sentences.
- At most 5 cards; EQ_DUR only without a leg call.
- Ordering.
- Statuses vs a previous file.
- `why` + Σ `shapleyPp` = `tiltPp12` at full precision.
- Stale targets carry no tilt.
- No-call `lacks` lines.

**`output.test.ts` (I8)**

- zod round trip of assembled synthetic outputs (spec).
- Append-only log: changing a past entry throws (spec).
- Forbidden keys and the no-leak scan: a planted copy of a return series and of its 12-month sums is caught (spec).
- `largestRemainder` sums to exactly 1.
- Rounding.
- `heldNow` changes only meta.
- Atomic write leaves no `.tmp` files.
- `assembleRecord` drops `SpliceCheck.n` and `LadderRow.p` and maps `statisticsExamined` from the nested config. A blind bundle's `unblindedAt` is not a date.
- `assembleHistory` carries forward an undefined membership month (with a warning) and copies live months (names, scores, status, rec, inf) from the log.
- `logEntry` never writes NaN (stale target s → 0).

**`engine-types.test.ts` (architect, written):** calendar, index constants and formatting. It passes.

**Integration (the integrator, later):**

- `scripts/build-regime.test.ts` on a synthetic cache: blind-mode outputs land only in `.cache/regime/blind/`; real mode is refused without `--unblind`; no mode flag runs blind before unblinding; the blind summary prints no verdict kind, rung, grade or count; `--state-only` writes no spell outcomes; the skip on unchanged inputs; a held month rewrites only now.json.

## 12. Coordination

1. **Foundation (`linalg.ts`).** Add an optional `start` (warm-start coefficients) to `logitFit`, or I4 writes a local IRLS. The 25-iteration cap and tolerance stay.
2. **Page team** (`view.ts`, components, fixtures). Agree on:
   - analog spell outcomes listing every primitive target with data (the fixtures show 4);
   - triggers `[]` when not close, since the schema has no field for the "Not close: …" sentence (propose an optional `notClose` string on `TargetRowSchema` and `Card` if the page needs it);
   - `why` chip words ("Growth · flat" when |z| < 0.5; "Trend · rising/falling");
   - conflict-line prefixes ("Agrees:", "Conflicts:", "Neutral:");
   - pp at 1 dp.
3. **I3 ↔ I5.** `regimes.whyChip` produces the chip text of why lines; `score.contributions` calls it.
4. **I4 ↔ I5 ↔ I7.** `analog.contextTilts` is the per-draw hot loop: keep it allocation-free. `analog.analogRowAt` serves the trigger scan, with rows cached per (coordinate, δ) across targets.
5. **I1 ↔ I2.** `resolveSeries` needs the `ReturnsBook` (the `RET_*` members), so returns are built first. `buildReturns` must not depend on `SeriesBook`.
6. **I6 ↔ I3.** The priced-path and pricing-gap chips read `PricingResult` (`pricing.pricedPath`, `runs.<id>.gap`, `flagged`).
7. **I7 ↔ integrator.** `runEvaluation` takes the three `Precomputed` variants and both outcome sets; the calibrate script uses `precompute`, `workspace` and `runMainFamily` directly.
8. **Lead.**
   - Confirm or override the blind-mode fix (section 5, choice 23). It replaces the architect's open caveat. Until confirmed, still treat blind ladder rung 1 and per-target h1 statistics as sensitive.
   - Add the `package.json` scripts `regime:build` and `regime:calibrate` and the test list.
   - Add the workflow build step.
   - Confirm the choices in section 8, including reviewer decisions 23–31.
9. **Calibration file in CI (resolved by amendment A8).** The calibration file is a committed derived output, `data/regime-calibration.json` (synthetic data only): the lead runs `npm run regime:calibrate` locally (about an hour, ≥ 500 datasets) and commits it. CI never runs the calibration; the build and `evaluate.calibrationGate` read the committed file: a failed or refused one gives the verdict no-edge with the reason "calibration failed or missing", and in real mode a missing or unreadable one stops the build with nothing written (choice 46). The gate does not compare the file's `codeRev` with the build's (provenance only): an engine code change after calibration does not close the gate by itself, so recalibrate after any change to the main family's statistics.
10. **I8 additions to the contract (additive; nothing removed).**
    - `TakeawayInputs.returns: ReturnsBook` (the base book: `realised12Pp` for the 80% ranges, `ReturnsBook.stale` for stale lines) and `TakeawayInputs.deps?: Partial<TakeawayDeps>` (test replacements for the score, analog, macro, pricing and returns functions it calls).
    - `EngineBundle.marketsAsOf: string` (required; `realtime.marketsAsOf(book)`).
    - `takeaways.statusFor(…, direction?)`: a previous card in the other direction makes the status "new" (a reversed call is a new call); `takeaways.ordinal` exported.
    - `output.assembleNow(b, opts?)` and `assembleHistory(b, opts?)` take `AssembleOptions = {deps?, warnings?}` (warnings go to `console.warn` when no sink is given); `output.roundToSum` (a row's why pp and Shapley pp are rounded together so they still sum to the rounded tilt; the card's why lines carry the row's values); `output.validateAndWrite(outs, previous, references, dir)` (writes only when valid); `LOG_ABOUT`, `BLIND_UNBLINDED_AT`.
    - `writeOutputsAtomic` refuses (throws, writes nothing) when the log on disk is not valid JSON or its entries are not a deep-equal prefix of the new log, so an invalid log that `readPrevious` reports as absent is never replaced by a fresh one.
    - `noLeakScan` also checks the forward 3- and 12-month sums (realised outcomes), beyond the spec's trailing sums.
11. **Demotion logging (I7 ↔ I8).** `EvaluationResult.demotions` goes into `record.variantLog`, because the schema has no demotion field. If the page needs a dedicated field, the schema owner adds one.
12. **Page team: descriptive scores.** Under no-edge the target scores are descriptive (`scoreKind`), as the no-edge fixture already assumes. The page labels them from `verdict.kind`, since the schema has no `scoreKind` field.
13. **Lead decisions before the full calibration (A8 review): RESOLVED by amendment A9 (config 1.2.0), decided before the full run.**
    - **A FAIL rule decided in advance (A8-STAT-3): resolved (choice 47).** A gated test above maxRejection no longer fails the file: an oversize rung cannot pass and an oversize asset is capped at Watch with the flag "calibration oversize"; only system-level failures (including the system gate above maxRejection) give no-edge. The run rule: one full run at the configured sizing, and its result stands for this version (no second run, no pilot). The original question, for the record: The reviewer's synthetic runs at the production density put several gated rates near or above the 7.5% bar: ladder r3 7.69% (pooled), h1:EQ 6.75%, h1:EQ_DUR 6.88%, EQ in forced set [2] 11.7%, the system gate 5.19%; on those numbers about a 37% chance that every gated row passes in one full run. Decide before running what happens if it fails: which change would follow (for example, a stricter rung or per-target bar, fewer forced sets, or a different draw density), whether a second run is allowed and on what terms, and whether a short pilot (about 100 datasets, `--out` outside `data/`) is run first to estimate the rates. Writing the rule down first keeps a failed run from becoming a search over calibrations.
    - **The lone-target Moderate floor (choice 41): accepted** (A8-STAT-1; Moderate for a lone target from 549 draws, decision month 2027-09). **The bar rows (choice 42): reported, not gated**, with the p-floor rows added (choice 48).
    - **The chance-meter reading (A8-CONF-4, choice 33): confirmed.** Each draw is graded with this month's operative set and effective gate; per-draw re-selection feeds only `gateOpenRate`.
    - **K_spec: stays 5** (choice 49).
    - **Recalibrate after this round: DONE.** The one full run (method `forced-operative-v4-forward`, 717 datasets, decision month 2026-11, codeRev `8fa207c97d89`, commit 9d891b7) finished at 2026-12-22T01:48Z UTC, 21 Dec 2026 20:48 in New York, and its result stands for this version under the run rule. The gated rows are computed as before; the file carries the v4 (A9) p-floor rows, the oversize list, the run rule and the reported `byTargetSet` rows (choice 50).
14. **Lead decisions from the A9 review (decided 2026-12-21, before the one full run and before any return-based result).** None changes what the calibration measures (`runDataset` passes no oversize lists), but each changes what a real build does with an oversize test, so each is a pre-registration choice, recorded in the 1.2.0 variant log (dated 2026-12-21).
    - **A9-STAT-1, adopted (conservative): an oversize target cannot support other targets (choice 47).** Before BH and WY the other targets see its p as 1, observed (`p1Masked`) and in every draw (`pkMasked`), keeping m = 11; in WY that moves its test last, so its draws still enter every successive minimum and the others' adjusted p can only rise. Its own pWY and q stay those of the unmasked family. Tests: `evaluate-run.test.ts` (no other grade rises, q and WY p cannot fall, its own tests unchanged).
    - **A9-STAT-2, adopted (conservative): a blocked rung lends no Holm step-down credit (choice 47).** Inside `selectLadder`, the other rungs' Holm runs with the blocked rung at p = 1 (m = 4), in the observed selection and in every draw's re-selection; the blocked rung keeps its own pPen and pHolm in the record. Tests: `evaluate.test.ts` (the reviewer's case: p = [1/540 blocked, 1/540, 2/540, 1] now selects only rung 2).
    - **A9-STAT-3, stricter option declined for 1.2.0: oversize stays judged on the pooled per-target row (choice 50).** The pooled h1:<target> row averages the five forced sets while a month's test runs under one operative set; synthetic pilots put some single-set rates far above the bar with the pooled row below it (EQ pooled 6.75%, 11.7% under set 2). The per-set rows are reported and published, never gated: applying onOversize per set would need a new amendment and more forced sets (most observed operative sets, for example 1+2, are not among the five), and the frozen config names the pooled row.
15. **The unblinded run (2026-12-21, New York time).** The single unblinded build ran with decision month D = 2026-11 on engine commit 9d891b7, codeRev `8fa207c97d89`, the same code as the calibration above (generatedAt 2026-12-22T01:52Z UTC, 21 Dec 2026 20:52 New York); it was published in commit 4832b45, where one date in `record.variantLog` (2026-12-22 → 2026-12-21, the New York date of the A9 decisions) was corrected by hand, and `output.ts` (`METHOD_LOG_DATE_A9_REVIEW`) and comments in `evaluate.ts` were changed to the same date. No statistic was changed, but those edits alone give later builds a new codeRev. The synthetic fixtures (`scripts/fixtures/regime`) were regenerated during the real-data audit and now carry the same 2026-12-21 date.
    - **Page-wording changes after the run (real-data audit, text only).** The audit changed only engine-written text, not any statistic, threshold, grade, selection, placebo or calibration: q near the 0.10 bar is printed with enough decimals not to read as equal to it (`rate-text.fmtNearBar`: 0.102, not 0.10); the hold phrase is now "No tactical tilt is supported" (`takeaways` hold and no-call sentences); `operativeClause` says "nothing that clears the bar" instead of "nothing measurable". Because `takeaways.ts` and `rate-text.ts` are in the engine's file closure, the next build carries a new codeRev and rewrites the texts in `data/regime-now.json`; it must reproduce the same statistics for D = 2026-11. If it does not, that is an engine finding, not a page fix.
    - **Yahoo user agent (2026-12-23, fetching only).** Since Dec 21, Yahoo Finance has answered the shared browser user-agent string (`UA` in `scripts/macro-common.ts`) with HTTP 429. The first daily run on main (Dec 22) therefore got none of its 16 Yahoo series. With an empty input cache, it held the official reading with 13 inputs stale. `request()` in `scripts/macro-common.ts` now sends Yahoo's hosts a plain "compatible" string (`YAHOO_UA`, chosen by `userAgentFor`). That file is in the engine's file closure through `lib/regime/sources.ts`, so later builds carry codeRev `8f6533595167` instead of `e9a8dacbae88`. No statistic, threshold, config or calibration changed. The calibration gate compares only `configSha256`.
    - **Engine observation, not fixed (audit STATS-04).** `score.callStrength` counts the leading zero forecasts in its expanding RMS (from 1966-12 for EQ, IG, CD, SL and CM), so the first non-zero forecast in late 1973 is scaled against about 85 zeros and reads about ±√85 ≈ ±9.2. The IC tests use the forecasts, not s, so they are unaffected; but the strong-score spells and the call record use s, and each of those five assets has a spell starting 1973-12 or 1974-01 that the inflated scale helps create, which feeds the episode condition. The pages cap the score chart at ±4 and mark those months; a fix would be a specification change for a later version.
