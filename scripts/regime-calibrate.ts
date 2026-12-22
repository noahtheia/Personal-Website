// Null-size calibration of the regime engine's gated tests (amendments A6, A8
// and A9; contract in lib/regime/ENGINE.md section 9).
//
// Run: node --experimental-strip-types scripts/regime-calibrate.ts [--datasets=N] [--minutes=M]
//        [--workers=K] [--smoke] [--stride=N] [--out=PATH]
//
// Synthetic data only. From the real cache it reads the calendar length and
// the missingness masks: the realtime panel's NaN pattern per coordinate and
// each target's first and last finite month, taken from BLINDED returns (the
// span is unchanged by blinding). No real outcome and no real return value
// enters. Each dataset j (seeded PRNG, seed j, so a run of N datasets is
// reproducible) has:
// - state: 14 coordinates, each AR(1) with phi = ar1Phi and N(0, 1 − phi²)
//   innovations, clipped ±3, with the real missingness;
// - returns: per target, iid N(0, 0.04²) monthly returns over the real span
//   (zero true predictability; every statistic is scale-free), rPred = r, so
//   the trend predictor TR is built from the synthetic returns;
// - the engine's own deriveTargets, buildAnalogWeights, novelty,
//   buildScoreBook, precompute and runMainFamily on the main window, on the
//   main family's production draw set (amendment A8: drawStride 1, forward
//   offsets only, L − 119 draws), so the system gate can open here as it can
//   in production;
// - the per-target tests under FORCED operative sets (reviewer fix F5):
//   evaluate.forcedTargetNull with each set of FORCED_SETS, i.e. the same
//   conditional null runMainFamily uses with the observed set. On null data
//   the observed ladder almost never selects a rung, so at the datasets' own
//   operative set every forecast is 0 and the per-target tests would never be
//   exercised: a "rejection 0" would say nothing about size.
// It records, per gated test (ladder:r1..r4, h1:<11 targets>) and per
// reported test (h12:<11 targets>), whether the raw one-sided placebo p is at
// most the nominal 5%, over the observations that exercise the test (ladder:
// every dataset; per target: dataset × forced set pairs except structural
// zeros, i.e. a forecast that is zero in the observed run AND every draw; a
// zero that depends on the outcomes, such as a pooled slope floored at 0 in
// the observed run, counts as part of the test), and the family-wise
// rejections (Holm over the four rungs, Westfall-Young over the exercised
// h = 1 tests per forced set, the system gate as built, and the two grading
// bars as built: K_spec × WY p ≤ the Strong bar and K_spec × BH q ≤ the
// Moderate bar, any target, per forced set; A8 review, A8-STAT-2), each beside
// its design level (the rate the bar is built to hold under the complete null:
// 5% for the unpenalised Holm and WY rows, alpha / K_spec = 1% for the system
// gate and the Strong bar, q / K_spec = 2% for the Moderate bar), and the two
// p-floor rows (amendment A9: the share of ladder and of exercised h = 1 tests
// whose p is the floor 1/(1 + draws), against that floor). Per-test standard
// errors are clustered by dataset (A8-MIN-7). It also writes, reported and
// never gated, each target's h = 1 rate under each single forced set
// (`byTargetSet`; A9 review, A9-STAT-3): oversize is judged on the pooled
// h1:<target> row, which averages the five sets, while a production test
// runs under one set, so these rows show how far a single set departs.
//
// Pass (amendment A9: a failure has the scope of the test that failed) =
// system-level checks only: every gated test exercised (n > 0; a gated test
// never exercised is "not calibrated") AND, when the draw density lets the gate
// open (A8: smallest Holm-penalised p 4·K_spec/(1 + D) ≤ alpha), the system
// gate's false-opening rate ≤ maxRejection. A gated test whose rate exceeds
// maxRejection is OVERSIZE: it is listed in the file's `oversize` with its
// consequence (config onOversize: a ladder rung cannot pass; a target is
// capped at Watch with the flag "calibration oversize"), and the run still
// passes. The design levels, the grading-bar rows and the p-floor rows are
// reported, not gated. The measured statistics (each dataset's ladder p, the
// forced-set per-target p, Westfall-Young, the system gate) are exactly those
// of method v3; only what follows from them changed (CALIBRATION_METHOD v4).
// Run rule (config runRule): one full run at the configured sizing; its result
// stands for this version. The file echoes it.
//
// Default size: as many datasets as fit evaluation.calibration.targetMinutes,
// at least minDatasets, on up to four worker threads. --smoke runs 20 datasets
// against smokeTest.maxRejection (oversize judged against it too), prints the
// table and exits 1 when the system-level checks fail.
// --stride=N (N ≠ drawStride) is a diagnostic at another draw density.
//
// Where the file goes (amendment A8): the full run (not --smoke, the config
// drawStride and directions, at least minDatasets datasets) writes
// config.evaluation.calibration.file, data/regime-calibration.json
// (CalibrationFile, 2-space JSON with a trailing newline), which the lead
// reviews and commits; the build and evaluate.calibrationGate read it, and CI
// never produces it. --out=PATH writes the file to PATH instead, for any run
// (smoke and scratch runs write nothing unless --out is given; a file from a
// smoke or scratch run is refused by the gate wherever it is written, since it
// has fewer than minDatasets datasets or another density).

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { buildAnalogWeights, novelty } from "../lib/regime/analog.ts";
import { CONFIG, CONFIG_SHA256, configHashMatches, family as familyConfig } from "../lib/regime/config.ts";
import { EQ_DUR_INDEX, engineCalendar, N_PRIMITIVE, nanVec, TARGET_INDEX } from "../lib/regime/engine-types.ts";
import type { Calendar, CalibrationFile, Memberships, ReturnsBook, StatePanel, TestId, Vec } from "../lib/regime/engine-types.ts";
import { CALIBRATION_METHOD, forcedTargetNull, holm, LADDER_P_FLOOR_TEST, liveStats, MODERATE_BAR_TEST, H1_P_FLOOR_TEST, oversizeConsequence, precompute, runMainFamily, STRONG_BAR_TEST, SYSTEM_GATE_TEST, workspace } from "../lib/regime/evaluate.ts";
import { COORD_IDS, NAME_IDS, REGIME_AXES, TARGET_IDS } from "../lib/regime/ids.ts";
import { drawFamily } from "../lib/regime/placebo.ts";
import { determineOfficialMonth, resolveSeries, stateSpliceChecks, type VintageCache } from "../lib/regime/realtime.ts";
import { buildReturns, deriveTargets } from "../lib/regime/returns.ts";
import { buildScoreBook } from "../lib/regime/score.ts";
import { loadRegimeInputs, zonedDate } from "../lib/regime/sources.ts";
import { buildPanel } from "../lib/regime/state.ts";
import type { CoordId, Month, TargetId } from "../lib/regime/types.ts";
import { codeRevision, ROOT } from "./build-regime.ts";

const CAL = CONFIG.evaluation.calibration;
const SIGMA = 0.04;

// ================================================================ the real masks

/** What the synthetic datasets take from the real cache: the decision month, the panel's missingness and the target spans. */
export type Masks = {
  D: Month;
  /** Per coordinate (COORD_IDS order): 1 where the realtime panel's z is finite. */
  coord: Uint8Array[];
  /** Per primitive target: [first, last] finite month index of the (blinded) outcome copy, or [−1, −1]. */
  span: [number, number][];
};

/** Read the masks from the cache: blinded returns and the realtime panel at the latest official month. */
export function realMasks(runDate: string): Masks {
  const inputs = loadRegimeInputs(undefined, { allowMissing: true });
  const builds = new Map<Month, { cal: Calendar; panel: StatePanel; returns: ReturnsBook; book: ReturnType<typeof resolveSeries>; stateSplices: ReturnType<typeof stateSpliceChecks> }>();
  const build = (D: Month) => {
    const hit = builds.get(D);
    if (hit) return hit;
    const cal = engineCalendar(D);
    const returns = buildReturns(inputs, cal, { blind: true, spliceShift: 0 });
    const book = resolveSeries(inputs, returns, cal);
    const cache: VintageCache = new Map();
    const panel = buildPanel(book, { vintage: "realtime", cache });
    const b = { cal, panel, returns, book, stateSplices: stateSpliceChecks(inputs, cal) };
    builds.set(D, b);
    return b;
  };
  const official = determineOfficialMonth({ runDate, previous: null, build });
  const b = build(official.decisionMonth);
  const n = b.cal.n;
  const coord = COORD_IDS.map((c) => {
    const z = b.panel.z[c];
    const m = new Uint8Array(n);
    for (let t = 0; t < n; t++) m[t] = Number.isFinite(z[t]) ? 1 : 0;
    return m;
  });
  const span: [number, number][] = [];
  for (let a = 0; a < N_PRIMITIVE; a++) {
    const r = b.returns.r[a];
    let first = -1;
    let last = -1;
    for (let t = 0; t < n; t++)
      if (Number.isFinite(r[t])) {
        if (first < 0) first = t;
        last = t;
      }
    span.push([first, last]);
  }
  return { D: official.decisionMonth, coord, span };
}

// ================================================================ one synthetic dataset

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(r: () => number): () => number {
  let spare = NaN;
  return () => {
    if (!Number.isNaN(spare)) {
      const v = spare;
      spare = NaN;
      return v;
    }
    const u = Math.max(r(), 1e-300);
    const rad = Math.sqrt(-2 * Math.log(u));
    const th = 2 * Math.PI * r();
    spare = rad * Math.sin(th);
    return rad * Math.cos(th);
  };
}

/** The synthetic panel and returns of dataset `seed` on the real calendar and masks. */
export function syntheticDataset(masks: Masks, seed: number, phi: number = CAL.ar1Phi): { cal: Calendar; panel: StatePanel; returns: ReturnsBook } {
  const cal = engineCalendar(masks.D);
  const n = cal.n;
  const g = gaussian(mulberry32(seed * 0x9e3779b1 + 1));
  const c = Math.sqrt(1 - phi * phi);
  const z = {} as Record<CoordId, Vec>;
  COORD_IDS.forEach((id, j) => {
    const v = nanVec(n);
    let x = g();
    const mask = masks.coord[j];
    for (let t = 0; t < n; t++) {
      x = phi * x + c * g();
      if (mask[t]) v[t] = Math.max(-3, Math.min(3, x));
    }
    z[id] = v;
  });
  const full = new Uint8Array(n);
  let firstFull = -1;
  for (let t = 0; t < n; t++) {
    full[t] = COORD_IDS.every((id) => Number.isFinite(z[id][t])) ? 1 : 0;
    if (full[t] && firstFull < 0) firstFull = t;
  }
  const members = {} as Record<CoordId, never[]>;
  for (const id of COORD_IDS) members[id] = [];
  const panel: StatePanel = { cal, vintage: "realtime", z, members, full, firstFull, pseudo: new Uint8Array(n), alt: {} };

  const r: Vec[] = [];
  for (let a = 0; a < N_PRIMITIVE; a++) {
    const v = nanVec(n);
    const [f, l] = masks.span[a];
    for (let t = Math.max(0, f); f >= 0 && t <= l; t++) v[t] = SIGMA * g();
    r.push(v);
  }
  const ed = nanVec(n);
  const eq = r[TARGET_INDEX.EQ];
  const dur = r[TARGET_INDEX.DUR];
  for (let t = 0; t < n; t++) if (Number.isFinite(eq[t]) && Number.isFinite(dur[t])) ed[t] = eq[t] - dur[t];
  r[EQ_DUR_INDEX] = ed;
  const returns: ReturnsBook = {
    cal,
    blind: false,
    spliceShift: 0,
    cash: new Float64Array(n),
    parBond: new Float64Array(n),
    r,
    rPred: r,
    availableAtD: TARGET_IDS.map(() => true),
    segment: TARGET_IDS.map(() => new Int8Array(n).fill(-1)),
    tailFrom: TARGET_IDS.map(() => -1),
    stale: TARGET_IDS.map(() => null),
    splices: [],
  };
  return { cal, panel, returns };
}

/** Test ids in result order: four rungs, then h1 and h12 per target. */
export const RESULT_TESTS: TestId[] = [
  ...([1, 2, 3, 4] as const).map((r) => `ladder:r${r}` as TestId),
  ...TARGET_IDS.map((id) => `h1:${id}` as TestId),
  ...TARGET_IDS.map((id) => `h12:${id}` as TestId),
];

/** Gated tests (amendment A6): the four rungs and h = 1 for every target. */
export function isGated(test: TestId): boolean {
  return test.startsWith("ladder:") || test.startsWith("h1:");
}

/**
 * Operative sets the per-target tests are calibrated under (F5): each rung
 * alone (rung 3 and rung 4 give some targets f ≡ 0, which then do not count)
 * and all four together (the linear combination plus the rung-4 tilt).
 */
export const FORCED_SETS: readonly (readonly (1 | 2 | 3 | 4)[])[] = [[1], [2], [3], [4], [1, 2, 3, 4]];

/** "1+2+3+4" */
export function setLabel(set: readonly number[]): string {
  return set.join("+");
}

export type ForcedResult = {
  set: string;
  /** Raw one-sided p per TargetId (NaN where the forced forecast does not exercise the test). */
  p1: number[];
  p12: number[];
  /** Westfall-Young (unpenalised) over the exercised h = 1 tests ≤ nominal (any target); false when none is exercised. */
  wyAny: boolean;
  /** The Strong bar as built: some exercised target with min(1, K_spec × WY p) ≤ grades.strong.pWYPenMax (A8-STAT-2; reported). */
  strongBar: boolean;
  /** The Moderate bar as built: some exercised target with min(1, K_spec × BH q) ≤ grades.moderate.qBHPenMax (A8-STAT-2; reported). */
  moderateBar: boolean;
  /** At least one h = 1 test exercised. */
  anyExercised: boolean;
};

export type DatasetResult = {
  seed: number;
  /** Raw one-sided placebo p of the four rungs (runMainFamily, the dataset's own ladder). */
  ladderP: number[];
  /** Per FORCED_SETS entry: the per-target tests under that operative set. */
  forced: ForcedResult[];
  /** Holm over the four raw rung p ≤ nominal (any rung). */
  holmAny: boolean;
  /** The system gate exactly as built (kSpec-penalised Holm, confirmation window). */
  gate: boolean;
  /** The dataset's own observed ladder selected at least one rung. */
  operative: boolean;
  draws: number;
  seconds: number;
};

/** Run the main family on dataset `seed`, then the per-target tests under every forced operative set. */
export function runDataset(masks: Masks, seed: number, opts: { stride?: number } = {}): DatasetResult {
  const t0 = performance.now();
  const { cal, panel, returns } = syntheticDataset(masks, seed);
  const derived = deriveTargets(returns);
  const weights = buildAnalogWeights(panel);
  const nov = novelty(panel);
  const n = cal.n;
  const memberships: Memberships = {
    names: NAME_IDS.map(() => new Float64Array(n).fill(1 / NAME_IDS.length)),
    axisP: REGIME_AXES.map(() => new Float64Array(n).fill(0.5)),
    flagged: new Uint8Array(n),
  };
  const targetsOkAtD = Object.fromEntries(TARGET_IDS.map((id) => [id, true])) as Record<TargetId, boolean>;
  const pre = precompute({ variant: "base", cal, scores: buildScoreBook(panel, derived), weights, novelty: nov, derived, memberships, targetsOkAtD });
  const family = drawFamily("main", pre.windows.main, { stride: opts.stride ?? CAL.drawStride, directions: CAL.directions });
  const ws = workspace(pre);
  const res = runMainFamily(ws, derived.outcomes, {
    family,
    live: liveStats(null, returns, derived, cal),
    revisionDependent: TARGET_IDS.map(() => false),
    decisionMonth: masks.D,
  });
  const ladderP = res.observed.rows.map((r) => r.p);
  const nominal = CAL.nominal;
  const holmAny = holm(ladderP).some((p) => p <= nominal);
  const K = CONFIG.specSearch.kSpec;
  const G = CONFIG.evaluation.grades;
  const forced = FORCED_SETS.map((set): ForcedResult => {
    const f = forcedTargetNull(ws, derived.outcomes, family, set);
    return {
      set: setLabel(set),
      p1: f.p1,
      p12: f.p12,
      wyAny: f.wy1.some((p) => Number.isFinite(p) && p <= nominal),
      strongBar: f.wy1.some((p) => Number.isFinite(p) && Math.min(1, K * p) <= G.strong.pWYPenMax),
      moderateBar: f.bh1.some((q) => Number.isFinite(q) && Math.min(1, K * q) <= G.moderate.qBHPenMax),
      anyExercised: f.exercised1.some(Boolean),
    };
  });
  return { seed, ladderP, forced, holmAny, gate: res.observed.gate, operative: res.observed.operative.length > 0, draws: family.draws.length, seconds: (performance.now() - t0) / 1000 };
}

// ================================================================ summary

export type Summary = {
  datasets: number;
  tests: CalibrationFile["tests"];
  familyWise: CalibrationFile["familyWise"];
  pass: boolean;
  /**
   * Gated tests exercised (n > 0) whose rejection rate exceeds maxRejection,
   * in RESULT_TESTS order, with the consequence onOversize gives them in the
   * real build (amendment A9; informational: the gate recomputes the list
   * from the test rows and never reads this one).
   */
  oversize: NonNullable<CalibrationFile["oversize"]>;
  undersize: TestId[];
  /** Per forced set: pooled h = 1 rejection over the exercised (dataset, target) pairs, their count and the se clustered by dataset (diagnostic). */
  bySet: { set: string; rejection5: number; n: number; se: number }[];
  /**
   * Per target and forced set (A9 review, A9-STAT-3; written to the file,
   * reported, never gated): the h = 1 rejection rate over the datasets that
   * exercised the test under that set, n and se (clustered by dataset: one
   * observation each). Pairs no dataset exercised (n = 0) are left out.
   * TARGET_IDS order, then FORCED_SETS order.
   */
  byTargetSet: NonNullable<CalibrationFile["byTargetSet"]>;
};

/** Smallest Holm-penalised ladder p a dataset can reach with `draws` placebo draws: 4 rungs × K_spec / (1 + draws). */
export function minHolmPenalised(draws: number): number {
  return (4 * CONFIG.specSearch.kSpec) / (1 + draws);
}

/**
 * The p floor with `draws` placebo draws, 1 / (1 + draws): the smallest
 * one-sided placebo p (evaluate.observedP), reached when the observed
 * statistic beats every draw (amendment A9: the "p-floor" rows).
 */
export function pFloor(draws: number): number {
  return 1 / (1 + draws);
}

/** True when p sits at the floor of `draws` draws (p·(1 + draws) = 1, up to rounding). */
export function atPFloor(p: number, draws: number): boolean {
  return Number.isFinite(p) && draws > 0 && p * (1 + draws) <= 1 + 1e-9;
}

/**
 * A rejection rate over observations grouped by dataset, with its standard
 * error clustered by dataset (A8-MIN-7): per dataset i, r_i rejections out of
 * n_i observations; rate = Σr / Σn; se² = G/(G − 1) · Σ(r_i − rate·n_i)² /
 * (Σn)² over the G datasets with n_i > 0 (0 when G < 2). The 5 forced sets of
 * a dataset are strongly correlated, so a binomial se over the Σn pairs
 * understates the uncertainty of the per-target rows; for one observation per
 * dataset (the ladder rows) this is the binomial se up to G/(G − 1).
 */
export function clusteredRate(perDataset: readonly (readonly boolean[])[]): { rejection5: number; n: number; se: number; clusters: number } {
  let rej = 0;
  let cnt = 0;
  let G = 0;
  for (const obs of perDataset) {
    if (!obs.length) continue;
    G++;
    cnt += obs.length;
    for (const o of obs) if (o) rej++;
  }
  const rate = cnt ? rej / cnt : 0;
  let ss = 0;
  for (const obs of perDataset) {
    if (!obs.length) continue;
    let r = 0;
    for (const o of obs) if (o) r++;
    ss += (r - rate * obs.length) ** 2;
  }
  const se = G > 1 && cnt ? Math.sqrt((G / (G - 1)) * ss) / cnt : 0;
  return { rejection5: rate, n: cnt, se, clusters: G };
}

/**
 * Rejection rates over datasets. Ladder rungs: over the datasets with a
 * finite p. Per target (h1, h12): over the (dataset, forced set) pairs that
 * exercise the test, with the se clustered by dataset (clusteredRate).
 * Family-wise: Holm (any rung), Westfall-Young (any target, over the
 * (dataset, set) pairs exercising at least one h = 1 test), the system gate
 * as built (the share of datasets whose gate opened), which is "not
 * calibrated" when the smallest reachable Holm-penalised p exceeds the ladder
 * alpha at this draw density, the two grading bars as built over the same
 * pairs as Westfall-Young (A8-STAT-2: "h1:strong-bar", K_spec × WY p ≤
 * pWYPenMax; "h1:moderate-bar", K_spec × BH q ≤ qBHPenMax), and the two
 * p-floor rows (amendment A9): "ladder:p-floor" = the share of (dataset,
 * rung) tests whose p is the floor 1/(1 + draws) (the observed statistic beat
 * every draw), "h1:p-floor" = the same share over the exercised (dataset,
 * forced set, target) h = 1 tests, both with the se clustered by dataset.
 * Each row carries its design level (the rate its bar is built to hold under
 * the complete null: nominal for the unpenalised Holm and WY rows, alpha /
 * K_spec for the system gate and the Strong bar, q / K_spec for the Moderate
 * bar, 1/(1 + draws) for the p-floor rows) and n. Only the system gate's row
 * gates; the grading-bar and p-floor rows are reported, never gated.
 *
 * pass (amendment A9: system-level checks only) = at least one dataset,
 * every gated test exercised (n > 0), and, when the system gate is calibrated
 * (amendment A8: it is at the production density), its false-opening rate ≤
 * maxRejection. A gated test whose rate exceeds maxRejection no longer fails
 * the run: it is listed in `oversize` with the consequence onOversize gives
 * it in the real build (a rung cannot pass; a target is capped at Watch).
 * These rates are the same as before A9: only what follows from them changed.
 */
export function summarise(results: readonly DatasetResult[], maxRejection: number = CAL.maxRejection): Summary {
  const nominal = CAL.nominal;
  const N = results.length;
  const rej = (p: number) => p <= nominal;
  const tests = RESULT_TESTS.map((test) => {
    let per: boolean[][];
    if (test.startsWith("ladder:")) {
      const r = Number(test.slice("ladder:r".length)) - 1;
      per = results.map((x) => (Number.isFinite(x.ladderP[r]) ? [rej(x.ladderP[r])] : []));
    } else {
      const a = TARGET_INDEX[test.slice(test.indexOf(":") + 1) as TargetId];
      const h12 = test.startsWith("h12:");
      per = results.map((x) => x.forced.map((f) => (h12 ? f.p12[a] : f.p1[a])).filter(Number.isFinite).map(rej));
    }
    const r = clusteredRate(per);
    return { test, rejection5: r.rejection5, n: r.n, gated: isGated(test), se: r.se, clusters: r.clusters };
  });
  const frac = (xs: readonly boolean[]) => (xs.length ? xs.filter(Boolean).length / xs.length : 0);
  const exercisedPairs = results.flatMap((x) => x.forced.filter((f) => f.anyExercised));
  const pairRate = (pick: (f: ForcedResult) => boolean) => frac(exercisedPairs.map(pick));
  const draws = N ? Math.max(...results.map((x) => x.draws)) : 0;
  const K = CONFIG.specSearch.kSpec;
  const G = CONFIG.evaluation.grades;
  const alphaL = familyConfig("ladder").alpha ?? 0.05;
  const gateReachable = N > 0 && minHolmPenalised(draws) <= alphaL;
  const gateRate = frac(results.map((x) => x.gate));
  const nPairs = exercisedPairs.length;
  const familyWise: CalibrationFile["familyWise"] = [
    { family: "ladder:holm", rejection5: frac(results.map((x) => x.holmAny)), calibrated: N > 0, designLevel: nominal, n: N },
    { family: "h1:westfall-young", rejection5: pairRate((f) => f.wyAny), calibrated: nPairs > 0, designLevel: nominal, n: nPairs },
    gateReachable
      ? { family: SYSTEM_GATE_TEST, rejection5: gateRate, calibrated: true, designLevel: alphaL / K, n: N }
      : {
          family: SYSTEM_GATE_TEST,
          rejection5: gateRate,
          calibrated: false,
          note: `not calibrated: with ${draws} draws the smallest Holm-penalised ladder p is ${minHolmPenalised(draws).toFixed(4)} > ${alphaL}, so the gate cannot open; it is a monotone transform of the calibrated raw rung p values`,
          designLevel: alphaL / K,
          n: N,
        },
    { family: STRONG_BAR_TEST, rejection5: pairRate((f) => f.strongBar), calibrated: nPairs > 0, designLevel: G.strong.pWYPenMax / K, n: nPairs },
    { family: MODERATE_BAR_TEST, rejection5: pairRate((f) => f.moderateBar), calibrated: nPairs > 0, designLevel: G.moderate.qBHPenMax / K, n: nPairs },
  ];
  // p-floor rows (amendment A9; reported): how often a test beats every draw, against 1/(1 + draws).
  const ladderFloor = clusteredRate(results.map((x) => x.ladderP.filter(Number.isFinite).map((p) => atPFloor(p, x.draws))));
  const h1Floor = clusteredRate(results.map((x) => x.forced.flatMap((f) => f.p1.filter(Number.isFinite).map((p) => atPFloor(p, x.draws)))));
  const floor = N > 0 ? pFloor(draws) : 0;
  familyWise.push(
    { family: LADDER_P_FLOOR_TEST, rejection5: ladderFloor.rejection5, calibrated: ladderFloor.n > 0, designLevel: floor, n: ladderFloor.n, se: ladderFloor.se },
    { family: H1_P_FLOOR_TEST, rejection5: h1Floor.rejection5, calibrated: h1Floor.n > 0, designLevel: floor, n: h1Floor.n, se: h1Floor.se },
  );
  // pass: system-level checks only (amendment A9); an oversize gated test is listed, not failed.
  const pass = N > 0 && tests.every((t) => !t.gated || t.n > 0) && (!gateReachable || gateRate <= maxRejection);
  const oversize = tests.filter((t) => t.gated && t.n > 0 && t.rejection5 > maxRejection).map((t) => ({ test: t.test, rejection5: t.rejection5, consequence: oversizeConsequence(t.test) }));
  const undersize = tests.filter((t) => t.n > 0 && t.rejection5 < nominal).map((t) => t.test);
  const bySet = FORCED_SETS.map((set, i) => {
    const label = setLabel(set);
    const r = clusteredRate(results.map((x) => (x.forced[i]?.set === label ? x.forced[i].p1.filter(Number.isFinite).map(rej) : [])));
    return { set: label, rejection5: r.rejection5, n: r.n, se: r.se };
  });
  // A9 review (A9-STAT-3): the size of each target's test under each single forced set, beside the pooled row oversize is judged on.
  const byTargetSet: Summary["byTargetSet"] = [];
  for (let a = 0; a < TARGET_IDS.length; a++) {
    FORCED_SETS.forEach((set, i) => {
      const label = setLabel(set);
      const r = clusteredRate(results.map((x) => (x.forced[i]?.set === label && Number.isFinite(x.forced[i].p1[a]) ? [rej(x.forced[i].p1[a])] : [])));
      if (r.n > 0) byTargetSet.push({ target: TARGET_IDS[a], set: label, rejection5: r.rejection5, n: r.n, se: r.se });
    });
  }
  return { datasets: N, tests, familyWise, pass, oversize, undersize, bySet, byTargetSet };
}

/** The printed table: per test, family-wise rows with their design levels, oversize tests and their consequence (amendment A9), per forced set. */
export function table(s: Summary, maxRejection: number): string {
  const pct = (x: number) => `${(100 * x).toFixed(2).padStart(6)}%`;
  const lines = [`test              rate  se(clust)      n  datasets  gated  verdict`];
  for (const t of s.tests) {
    const v = t.n === 0 ? (t.gated ? "NOT CALIBRATED (never exercised: the file fails)" : "never exercised (reported)") : t.gated ? (t.rejection5 <= maxRejection ? "ok" : `OVERSIZE: ${oversizeConsequence(t.test)}`) : "reported";
    lines.push(
      `${t.test.padEnd(16)} ${pct(t.rejection5)} ${pct(t.se ?? NaN)} ${String(t.n).padStart(6)}  ${String(t.clusters ?? "").padStart(8)}  ${t.gated ? "yes" : "no "}    ${v}${t.n > 0 && t.rejection5 < CAL.nominal ? " (undersize)" : ""}`,
    );
  }
  lines.push("family-wise (rate, design level the bar is built to hold, n):");
  for (const f of s.familyWise) {
    const gates = f.family === SYSTEM_GATE_TEST && f.calibrated !== false;
    const v = f.calibrated === false ? `  ${f.note ?? "not calibrated"}` : gates ? (f.rejection5 <= maxRejection ? `  gated (≤ ${pct(maxRejection).trim()}): ok` : `  gated (≤ ${pct(maxRejection).trim()}): FAIL (the file fails)`) : "  reported";
    const ratio = f.designLevel !== undefined && f.designLevel > 0 && f.rejection5 > f.designLevel ? ` (${(f.rejection5 / f.designLevel).toFixed(1)}×)` : "";
    const design = f.designLevel === undefined ? "" : `  design ${f.designLevel < 0.01 ? `${(100 * f.designLevel).toFixed(3)}%` : pct(f.designLevel)}${ratio}`;
    lines.push(`${f.family.padEnd(18)} ${pct(f.rejection5)}${design}${f.se === undefined ? "" : `  se ${pct(f.se).trim()}`}${f.n === undefined ? "" : `  n ${f.n}`}${v}`);
  }
  lines.push(
    s.oversize.length
      ? `oversize gated tests (rate above ${pct(maxRejection).trim()}; amendment A9: they do not fail the file; the consequence applies in every build that accepts it):`
      : `oversize gated tests: none (no rate above ${pct(maxRejection).trim()})`,
  );
  for (const o of s.oversize) lines.push(`  ${o.test.padEnd(16)} ${pct(o.rejection5)}  → ${o.consequence}`);
  lines.push("per-target h = 1 by forced operative set (pooled over exercised targets; se clustered by dataset):");
  for (const b of s.bySet) lines.push(`  rungs ${b.set.padEnd(9)} ${pct(b.rejection5)}  se ${pct(b.se).trim()}  n ${b.n}`);
  const above = s.byTargetSet.filter((b) => b.rejection5 > maxRejection);
  lines.push(
    above.length
      ? `target × forced set above ${pct(maxRejection).trim()} (reported, not gated; oversize is judged on the pooled row above):`
      : `target × forced set: none above ${pct(maxRejection).trim()} (${s.byTargetSet.length} exercised pairs; reported, not gated)`,
  );
  for (const b of above) lines.push(`  h1:${b.target.padEnd(7)} rungs ${b.set.padEnd(9)} ${pct(b.rejection5)}  se ${pct(b.se ?? NaN).trim()}  n ${b.n}`);
  return lines.join("\n");
}

// ================================================================ the run

/**
 * stride: placebo draw stride (anything but config drawStride is a diagnostic
 * run); out: where to write the file instead of config calibration.file
 * (resolved against the working directory), for any run.
 */
type Flags = { datasets: number | null; minutes: number; workers: number; smoke: boolean; stride: number; out: string | null };

export function parseCalibrateFlags(argv: readonly string[]): Flags {
  const f: Flags = { datasets: null, minutes: CAL.targetMinutes, workers: Math.max(1, Math.min(4, os.availableParallelism?.() ?? os.cpus().length)), smoke: false, stride: CAL.drawStride, out: null };
  for (const a of argv) {
    const [k, v] = a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, ""];
    const int = (): number => {
      const x = Number(v);
      if (!Number.isFinite(x) || x <= 0) throw new Error(`${k} needs a positive number, got "${v}"`);
      return x;
    };
    if (k === "--datasets") f.datasets = Math.floor(int());
    else if (k === "--minutes") f.minutes = int();
    else if (k === "--workers") f.workers = Math.floor(int());
    else if (k === "--smoke") f.smoke = true;
    else if (k === "--stride") f.stride = Math.floor(int());
    else if (k === "--out") {
      if (!v) throw new Error("--out needs a path (--out=PATH)");
      f.out = path.resolve(v);
    } else throw new Error(`unknown flag ${a}`);
  }
  if (f.smoke && f.datasets === null) f.datasets = CAL.smokeTest.datasets;
  return f;
}

/**
 * Where a finished run writes its file (amendment A8): flags.out when given
 * (any run); otherwise ROOT/config calibration.file only for a full run (not
 * smoke, the config drawStride, at least minDatasets datasets); null = not
 * written.
 */
export function calibrationOutPath(flags: Pick<Flags, "smoke" | "stride" | "out">, datasets: number, root: string = ROOT): string | null {
  if (flags.out !== null) return flags.out;
  if (flags.smoke || flags.stride !== CAL.drawStride || datasets < CAL.minDatasets) return null;
  return path.join(root, CAL.file);
}

/** The file a run writes: stable key order, 2-space JSON, trailing newline. */
export function calibrationJson(file: CalibrationFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

type WorkerIn = { seed: number; stride: number } | { stop: true };
type WorkerOut = { result: DatasetResult } | { error: string };

function workerMain(): void {
  const masks = (workerData as { masks: Masks }).masks;
  parentPort!.on("message", (msg: WorkerIn) => {
    if ("stop" in msg) {
      parentPort!.close();
      return;
    }
    try {
      parentPort!.postMessage({ result: runDataset(masks, msg.seed, { stride: msg.stride }) } satisfies WorkerOut);
    } catch (e) {
      parentPort!.postMessage({ error: (e as Error).stack ?? String(e) } satisfies WorkerOut);
    }
  });
}

async function main(argv: readonly string[]): Promise<number> {
  const flags = parseCalibrateFlags(argv);
  if (!configHashMatches()) throw new Error("lib/regime/config-v1.json does not hash to CONFIG_SHA256");
  const t0 = performance.now();
  const runDate = zonedDate(Date.now());
  const masks = realMasks(runDate);
  const elapsed = () => (performance.now() - t0) / 1000;
  const fixed = flags.datasets;
  const budget = flags.minutes * 60;
  const minN = fixed ?? CAL.minDatasets;
  console.log(
    `[calibrate] decision month ${masks.D}; ${fixed !== null ? `${fixed} datasets` : `about ${flags.minutes} min, at least ${minN} datasets`}; ${flags.workers} workers; drawStride ${flags.stride}${flags.stride !== CAL.drawStride ? " (diagnostic)" : ""}, ${CAL.directions.join(" + ")} offsets; phi ${CAL.ar1Phi}`,
  );

  const results: DatasetResult[] = [];
  let next = 1;
  const want = (): boolean => (fixed !== null ? next <= fixed : results.length < minN || elapsed() < budget);
  const workers = Array.from({ length: flags.workers }, () => new Worker(fileURLToPath(import.meta.url), { workerData: { masks, role: "regime-calibrate" } }));
  let lastPrint = 0;
  await new Promise<void>((resolve, reject) => {
    let active = 0;
    const feed = (w: Worker) => {
      if (want()) {
        active++;
        w.postMessage({ seed: next++, stride: flags.stride } satisfies WorkerIn);
      } else {
        w.postMessage({ stop: true } satisfies WorkerIn);
        if (active === 0) resolve();
      }
    };
    for (const w of workers) {
      w.on("message", (m: WorkerOut) => {
        active--;
        if ("error" in m) {
          reject(new Error(m.error));
          return;
        }
        results.push(m.result);
        if (elapsed() - lastPrint > 30) {
          lastPrint = elapsed();
          console.log(`[calibrate] ${results.length} datasets, ${elapsed().toFixed(0)} s`);
        }
        feed(w);
      });
      w.on("error", reject);
      feed(w);
    }
  });
  await Promise.all(workers.map((w) => w.terminate()));
  results.sort((a, b) => a.seed - b.seed);
  // Keep seeds 1..N contiguous (every dispatched seed completes, so this is a no-op unless a worker died).
  const N = results.findIndex((r, i) => r.seed !== i + 1);
  const used = N < 0 ? results : results.slice(0, N);

  const maxRejection = flags.smoke ? CAL.smokeTest.maxRejection : CAL.maxRejection;
  const s = summarise(used, maxRejection);
  const seconds = elapsed();
  const meanDraws = used.reduce((x, r) => x + r.draws, 0) / Math.max(1, used.length);
  const meanSec = used.reduce((x, r) => x + r.seconds, 0) / Math.max(1, used.length);
  console.log(table(s, maxRejection));
  console.log(`[calibrate] the datasets' own ladder selected a rung in ${used.filter((r) => r.operative).length}/${used.length} datasets; the system gate opened in ${used.filter((r) => r.gate).length}/${used.length}`);
  console.log(
    `[calibrate] ${s.datasets} datasets × ${meanDraws.toFixed(0)} draws (${meanSec.toFixed(2)} s each, ${seconds.toFixed(0)} s wall); max rejection ${maxRejection}; ${s.pass ? "PASS" : "FAIL"} (system-level checks); oversize: ${s.oversize.map((o) => o.test).join(", ") || "none"}; undersize: ${s.undersize.join(", ") || "none"}`,
  );
  console.log(`[calibrate] run rule: ${CAL.runRule}`);
  const out = calibrationOutPath(flags, s.datasets);
  if (out === null) {
    const why = flags.smoke ? "smoke run" : flags.stride !== CAL.drawStride ? `diagnostic run at drawStride ${flags.stride}` : `${s.datasets} datasets < minDatasets ${CAL.minDatasets}`;
    console.log(`[calibrate] ${why}: the calibration file is not written (pass --out=PATH to keep it)`);
    return s.pass ? 0 : 1;
  }
  const file: CalibrationFile = {
    configSha256: CONFIG_SHA256,
    codeRev: codeRevision(),
    createdAt: new Date().toISOString(),
    datasets: s.datasets,
    drawStride: flags.stride,
    directions: [...CAL.directions],
    decisionMonth: masks.D,
    maxRejection,
    seconds: Math.round(seconds),
    method: CALIBRATION_METHOD,
    forcedSets: FORCED_SETS.map(setLabel),
    tests: s.tests,
    familyWise: s.familyWise,
    pass: s.pass,
    oversize: s.oversize,
    undersize: s.undersize,
    runRule: CAL.runRule,
    byTargetSet: s.byTargetSet,
  };
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(`${out}.tmp`, calibrationJson(file));
  renameSync(`${out}.tmp`, out);
  const rel = path.relative(ROOT, out);
  console.log(`[calibrate] wrote ${rel.startsWith("..") ? out : rel}${flags.smoke || flags.stride !== CAL.drawStride || s.datasets < CAL.minDatasets ? " (a smoke or scratch file: evaluate.calibrationGate refuses it)" : ""}`);
  return s.pass ? 0 : 1;
}

if (!isMainThread && (workerData as { role?: string } | null)?.role === "regime-calibrate") {
  workerMain();
} else if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      console.error(`[calibrate] failed: ${(e as Error).stack ?? String(e)}`);
      process.exitCode = 1;
    },
  );
}
