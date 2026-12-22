// Unit tests for evaluate.ts. Synthetic data only: every outcome here is a
// seeded random series or a planted signal, never a real return.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG, CONFIG_SHA256 } from "./config.ts";
import { EQ_DUR_INDEX, N_PRIMITIVE, N_TARGETS, TARGET_INDEX, calIndex, engineCalendar, nanVec } from "./engine-types.ts";
import type { CalibrationFile, DrawFamily, ForecastRun, OutcomeSet, Precomputed, TargetDrawStats } from "./engine-types.ts";
import {
  applyDemotions,
  benjaminiHochberg,
  calibrationGate,
  CALIBRATION_METHOD,
  calibrationNullSize,
  calibrationNullSizeMeta,
  calibrationOversizeTests,
  capGrade,
  chanceMeter,
  copyRun,
  countFlags,
  ctR2,
  cwT,
  descriptiveScores,
  episodeCondition,
  evalWindows,
  evaluateOutcomes,
  familyTests,
  forcedTargetNull,
  forecastRun,
  gradeTarget,
  H1_P_FLOOR_TEST,
  holm,
  icU,
  isCallNow,
  isWatchNow,
  LADDER_P_FLOOR_TEST,
  ladderPass,
  liveStats,
  loneTargetQFloor,
  MODERATE_BAR_TEST,
  oldRuleRate,
  oversizeConsequence,
  pairedDraw,
  pooledIcU,
  powerAnalysis,
  runMacroFamily,
  runMainFamily,
  selectLadder,
  STRONG_BAR_TEST,
  SYSTEM_GATE_TEST,
  targetPass,
  walkForwardStatus,
  westfallYoung,
  workspace,
} from "./evaluate.ts";
import type { GradeInput, MainFamilyResult } from "./evaluate.ts";
import { MACRO_OUTCOME_IDS, NAME_IDS, TARGET_IDS } from "./ids.ts";
import { applyDraw, applyDrawSet, drawFamily, drawMap, enumerateDraws, nullMean, observedP, rankPValues, rankPercentiles } from "./placebo.ts";
import type { RegimeLog } from "./schema.ts";
import { hysteresisPath } from "./score.ts";
import { M, NO_FLAGS, SIGMA, WF, calibrationWithRates, gauss, macroFixture, makeFixture, noLive, returnsBook, rng, validCalibration } from "./evaluate.fixture.ts";
import type { Grade, Month, TargetId } from "./types.ts";

const EV = CONFIG.evaluation;
const K_SPEC = CONFIG.specSearch.kSpec;

// ---------------------------------------------------------------- statistics

test("icU conventions: zero forecast → 0, no months → NaN, pooled excludes EQ_DUR", () => {
  const x = Float64Array.from([1, 2, NaN, -1]);
  const y = Float64Array.from([2, 1, 5, -3]);
  assert.equal(icU(x, y, [0, 3]), (2 + 2 + 3) / Math.sqrt(6 * 14));
  assert.equal(icU(new Float64Array(4), y, [0, 3]), 0);
  assert.equal(icU(x, new Float64Array(4), [0, 3]), 0);
  assert.ok(Number.isNaN(icU(x, y, [2, 2])));
  assert.ok(Number.isNaN(icU(x, y, [3, 2])));
  const xs = TARGET_IDS.map(() => x);
  const ys = TARGET_IDS.map(() => y);
  const bad = TARGET_IDS.map((_, a) => (a === EQ_DUR_INDEX ? Float64Array.from([-9, -9, -9, 9]) : y));
  assert.equal(pooledIcU(xs, ys, [0, 3]), icU(x, y, [0, 3]));
  assert.equal(pooledIcU(xs, bad, [0, 3]), icU(x, y, [0, 3]));
});

test("Holm and Benjamini-Hochberg", () => {
  const p = [0.01, 0.04, 0.03, 0.005];
  const h = holm(p);
  const expH = [0.03, 0.06, 0.06, 0.02];
  h.forEach((v, i) => assert.ok(Math.abs(v - expH[i]) < 1e-12, `holm ${i}`));
  const q = benjaminiHochberg(p);
  const expQ = [0.02, 0.04, 0.04, 0.02];
  q.forEach((v, i) => assert.ok(Math.abs(v - expQ[i]) < 1e-12, `bh ${i}`));
  assert.deepEqual(holm([0.5, 0.6]), [1, 1]);
  assert.deepEqual(holm([NaN, 0.01]), [1, 0.02]);
  assert.deepEqual(benjaminiHochberg([NaN, 0.01]), [1, 0.02]);
  assert.deepEqual(holm([]), []);
});

test("Westfall-Young step-down min-p: matches the algorithm by brute force and is monotone", () => {
  const r = rng(5);
  const m = 6;
  const D = 300;
  const stat = Array.from({ length: m }, () => Float64Array.from({ length: D }, () => gauss(r)));
  // correlated tests: add a common factor
  const f = Float64Array.from({ length: D }, () => gauss(r));
  stat.forEach((s) => s.forEach((v, k) => (s[k] = v + 0.7 * f[k])));
  const drawP = stat.map(rankPValues);
  const p = [0.004, 0.2, 0.03, NaN, 0.03, 0.8];
  const wy = westfallYoung(p, drawP);
  assert.ok(Number.isNaN(wy[3]));
  // brute force (alg. 4.1)
  const idx = [0, 2, 4, 1, 5];
  const raw = idx.map((_, j) => {
    let c = 0;
    for (let k = 0; k < D; k++) {
      let q = Infinity;
      for (let i = j; i < idx.length; i++) q = Math.min(q, drawP[idx[i]][k]);
      if (q <= p[idx[j]]) c++;
    }
    return (1 + c) / (1 + D);
  });
  for (let j = 1; j < raw.length; j++) raw[j] = Math.max(raw[j], raw[j - 1]);
  idx.forEach((i, j) => assert.ok(Math.abs(wy[i] - Math.min(1, raw[j])) < 1e-12, `test ${i}`));
  const order = idx.map((i) => wy[i]);
  for (let j = 1; j < order.length; j++) assert.ok(order[j] >= order[j - 1]);
  // ties in p give equal adjusted p
  assert.equal(wy[2], wy[4]);
  // WY never beats the single-test placebo p of the smallest test
  assert.ok(wy[0] >= 1 / (1 + D));
});

test("ctR2 and cwT: finite, zero for a zero forecast", () => {
  const r = rng(3);
  const y = Float64Array.from({ length: 200 }, () => gauss(r));
  const zero = new Float64Array(200);
  assert.equal(ctR2(zero, y, [0, 199]), 0);
  assert.equal(cwT(zero, y, [0, 199]), 0);
  assert.equal(ctR2(y, y, [0, 199]), 1);
  assert.ok(cwT(y, y, [0, 199]) > 5);
  assert.equal(ctR2(y, y, [5, 4]), 0);
  assert.equal(cwT(y, y, [5, 5]), 0);
  const half = y.map((v) => 0.5 * v);
  assert.ok(Math.abs(ctR2(half, y, [0, 199]) - 0.75) < 1e-12);
});

test("evalWindows follow the config", () => {
  const cal = engineCalendar("2026-11");
  const w = evalWindows(cal);
  const last = cal.n - 1;
  assert.deepEqual(w.main, [calIndex(cal, "1972-01"), last - 1]);
  assert.equal(w.main[1] - w.main[0] + 1, 658);
  assert.deepEqual(w.rung4, [calIndex(cal, "1977-01"), last - 1]);
  assert.equal(w.split, calIndex(cal, "2000-01"));
  assert.deepEqual(w.macro, [calIndex(cal, "1977-01"), last - 36]);
  assert.deepEqual(w.h1[TARGET_INDEX.HY], [calIndex(cal, "1995-01"), last - 1]);
  assert.deepEqual(w.h12[TARGET_INDEX.EQ], [calIndex(cal, "1972-01"), last - 12]);
  assert.deepEqual(w.pricing.policy, [calIndex(cal, "1972-01"), last - 12]);
  assert.deepEqual(w.pricing.growth, [calIndex(cal, "1972-01"), last - 7]);
  assert.deepEqual(
    w.decades.map((d) => d.label),
    EV.episodes.lodoDecades,
  );
  assert.deepEqual(w.decades[5].range, [calIndex(cal, "2020-01"), last]);
  // a decade after D is empty
  const early = evalWindows(engineCalendar("2002-12"));
  const d20 = early.decades[5].range;
  assert.ok(d20[0] > d20[1]);
});

// ---------------------------------------------------------------- grades and gates

function moderateInput(): GradeInput {
  return {
    gate: true,
    pWYPen: 0.2,
    qPen: 0.05,
    pct1: 95,
    pct12: 85,
    icA: 0.02,
    icB: 0.01,
    spellsTodaySign: 9,
    hitRate: 0.7,
    loeo: true,
    lodo: true,
    revisionDependent: false,
    liveMonths: 0,
    liveIcU: null,
    decisionMonth: "2026-11",
    absSToday: 0.9,
  };
}

test("grade rules", () => {
  const g = (patch: Partial<GradeInput>): Grade => gradeTarget({ ...moderateInput(), ...patch }).grade;
  assert.equal(g({}), "moderate");
  assert.equal(g({ gate: false }), "none");
  assert.equal(g({ qPen: 0.11 }), "watch");
  assert.equal(g({ qPen: 0.11, absSToday: 0.7 }), "none");
  assert.equal(g({ qPen: 0.11, pct1: 80, pct12: 85 }), "none");
  assert.equal(g({ pct12: 79 }), "watch");
  assert.equal(g({ icA: 0 }), "watch");
  assert.equal(g({ icB: -0.01 }), "watch");
  assert.equal(g({ spellsTodaySign: 7 }), "watch");
  assert.equal(g({ hitRate: 0.59 }), "watch");
  assert.equal(g({ loeo: false }), "watch");
  assert.equal(g({ lodo: false }), "watch");
  assert.equal(g({ pct1: 50, pct12: 85, absSToday: 0.2 }), "moderate");
  // watch through either horizon
  assert.equal(g({ qPen: 0.5, pct1: 91, pct12: 10 }), "watch");
  assert.equal(g({ qPen: 0.5, pct1: 10, pct12: 91 }), "watch");
  const strong: Partial<GradeInput> = { pWYPen: 0.05, pct12: 90, liveMonths: 36, liveIcU: 0.01, decisionMonth: "2029-11" };
  assert.equal(g(strong), "strong");
  assert.equal(g({ ...strong, pWYPen: 0.051 }), "moderate");
  assert.equal(g({ ...strong, pct12: 89.9 }), "moderate");
  assert.equal(g({ ...strong, revisionDependent: true }), "moderate");
  assert.equal(g({ ...strong, liveMonths: 35 }), "moderate");
  assert.equal(g({ ...strong, liveIcU: null }), "moderate");
  assert.equal(g({ ...strong, liveIcU: -0.01 }), "moderate");
  assert.equal(g({ ...strong, decisionMonth: "2029-10" }), "moderate");
  assert.equal(g({ ...strong, pWYPen: NaN }), "moderate");
  const { gates } = gradeTarget({ ...moderateInput(), qPen: 0.24, absSToday: 0.6 });
  const q = gates.find((x) => x.gate === "q");
  assert.deepEqual(q, { gate: "q", pass: false, value: 0.24, bar: 0.1 });
  assert.equal(gates.find((x) => x.gate === "strength")?.pass, false);
  assert.equal(gates.find((x) => x.gate === "pct12")?.bar, 80);
  assert.equal(new Set(gates.map((x) => x.gate)).size, gates.length);
});

test("integrity caps and the calibration gate", () => {
  const none = { nullOffCentre: false, spliceSensitive: false, novelty: false };
  assert.equal(capGrade("strong", none), "strong");
  assert.equal(capGrade("strong", { ...none, nullOffCentre: true }), "watch");
  assert.equal(capGrade("moderate", { ...none, spliceSensitive: true }), "watch");
  assert.equal(capGrade("moderate", { ...none, novelty: true }), "watch");
  assert.equal(capGrade("none", { nullOffCentre: true, spliceSensitive: true, novelty: true }), "none");
  assert.equal(capGrade("watch", { ...none, novelty: true }), "watch");

  // amendment A9: the calibration-oversize cap
  assert.equal(capGrade("strong", { ...none, calibrationOversize: true }), "watch");
  assert.equal(capGrade("moderate", { ...none, calibrationOversize: true }), "watch");
  assert.equal(capGrade("watch", { ...none, calibrationOversize: true }), "watch");
  assert.equal(capGrade("none", { ...none, calibrationOversize: true }), "none");
  assert.equal(capGrade("moderate", { ...none, calibrationOversize: false }), "moderate");

  const file: CalibrationFile = validCalibration();
  const reason = EV.calibration.onMissingOrFailed.reason;
  const C = EV.calibration;
  const OK = { ok: true, reason: null, oversize: { rungs: [], targets: [] } };
  const REFUSED = { ok: false, reason, oversize: { rungs: [], targets: [] } };
  assert.deepEqual(calibrationGate(file), OK);
  assert.deepEqual(calibrationGate(null), REFUSED);
  assert.deepEqual(calibrationGate({ ...file, pass: false }), REFUSED);
  assert.deepEqual(calibrationGate({ ...file, configSha256: "0".repeat(64) }), REFUSED);
  assert.equal(reason, "calibration failed or missing");
  // F5: a file from the earlier method, or one where a gated test was never exercised, is refused
  assert.deepEqual(calibrationGate({ ...file, method: undefined }), REFUSED);
  assert.deepEqual(calibrationGate({ ...file, tests: file.tests.map((t) => (t.test === "h1:USD" ? { ...t, n: 0, rejection5: 0 } : t)) }), REFUSED);
  assert.deepEqual(calibrationGate({ ...file, tests: file.tests.filter((t) => t.test !== "ladder:r4") }), REFUSED);
  assert.deepEqual(calibrationGate({ ...file, tests: file.tests.map((t) => (t.test === "h1:EQ" ? { ...t, gated: false } : t)) }), REFUSED, "a gated test marked not gated");
  assert.deepEqual(calibrationGate({ ...file, tests: [...file.tests, { test: "h12:USD", rejection5: 0, n: 0, gated: false }] }), OK, "an unexercised reported test does not close the gate");
  // A9: the method changed with the pass semantics, so a v3 file (A8) is refused, as are the earlier ones
  assert.equal(CALIBRATION_METHOD, "forced-operative-v4-forward");
  assert.deepEqual(calibrationGate({ ...file, method: "forced-operative-v3-forward" }), REFUSED, "a v3 file (pass meant every gated test within maxRejection)");
  assert.deepEqual(calibrationGate({ ...file, method: "forced-operative-v2" }), REFUSED, "the both-direction stride-4 method");
  // A8: the production density, at least minDatasets datasets, and the system gate's false-opening rate
  assert.deepEqual(calibrationGate({ ...file, datasets: C.minDatasets - 1 }), REFUSED, "a smoke or scratch file");
  assert.deepEqual(calibrationGate({ ...file, drawStride: 4 }), REFUSED);
  assert.deepEqual(calibrationGate({ ...file, directions: ["forward", "reversed"] }), REFUSED);
  assert.deepEqual(calibrationGate({ ...file, directions: undefined }), REFUSED);
  assert.deepEqual(calibrationGate({ ...file, familyWise: [] }), REFUSED, "no system-gate row");
  assert.deepEqual(calibrationGate({ ...file, familyWise: [{ family: SYSTEM_GATE_TEST, rejection5: C.maxRejection + 0.001, calibrated: true }] }), REFUSED, "the system gate above maxRejection is system-level: it still fails the file");
  assert.deepEqual(calibrationGate({ ...file, familyWise: [{ family: SYSTEM_GATE_TEST, rejection5: C.maxRejection, calibrated: true }] }), OK, "at maxRejection exactly");
  // A8-MIN-6: at the configured density the gate can open, so a row marked not calibrated is refused, whatever its rate
  assert.deepEqual(calibrationGate({ ...file, familyWise: [{ family: SYSTEM_GATE_TEST, rejection5: 0.5, calibrated: false, note: "cannot open" }] }), REFUSED, "calibrated false at the production density");
  assert.deepEqual(calibrationGate({ ...file, familyWise: [{ family: SYSTEM_GATE_TEST, rejection5: 0.01, calibrated: false }] }), REFUSED, "even at a low rate");
  assert.deepEqual(calibrationGate({ ...file, familyWise: [{ family: SYSTEM_GATE_TEST, rejection5: 0.01 }] }), REFUSED, "calibrated not stated");
  // A9 review (A9-META-1): the record describes such a file the way the gate reads it, not as calibrated
  assert.deepEqual(calibrationNullSizeMeta({ ...file, familyWise: [{ family: SYSTEM_GATE_TEST, rejection5: 0.01 }] })?.systemGate, { rejection5: 0.01, calibrated: false });
  assert.equal(calibrationNullSizeMeta({ ...file, familyWise: [{ family: SYSTEM_GATE_TEST, rejection5: 0.01 }] })?.accepted, false);
  assert.deepEqual(calibrationNullSizeMeta(file)?.systemGate?.calibrated, true);
  // the grading-bar and p-floor rows (A8-STAT-2, A9) are reported, never gated
  assert.deepEqual(
    calibrationGate({
      ...file,
      familyWise: [
        ...file.familyWise,
        { family: MODERATE_BAR_TEST, rejection5: 0.2, calibrated: true, designLevel: 0.02, n: 2500 },
        { family: STRONG_BAR_TEST, rejection5: 0.2, calibrated: true, designLevel: 0.01, n: 2500 },
        { family: LADDER_P_FLOOR_TEST, rejection5: 0.3, calibrated: true, designLevel: 1 / 540, n: 2000, se: 0.01 },
        { family: H1_P_FLOOR_TEST, rejection5: 0.3, calibrated: true, designLevel: 1 / 540, n: 27500, se: 0.01 },
      ],
    }),
    OK,
  );
  // A9: an oversize gated test no longer fails the file; the gate lists it (rate above maxRejection, strictly)
  assert.deepEqual(calibrationGate(calibrationWithRates({ "h1:EQ": C.maxRejection + 0.006 })), { ok: true, reason: null, oversize: { rungs: [], targets: [{ target: "EQ", rejection5: C.maxRejection + 0.006 }] } });
  assert.deepEqual(calibrationGate(calibrationWithRates({ "h1:EQ": C.maxRejection })), OK, "a rate at maxRejection is not oversize");
  assert.deepEqual(calibrationGate(calibrationWithRates({ "ladder:r3": 0.081, "ladder:r1": 0.2, "h1:USD": 0.09, "h1:DUR": 0.0751 })), {
    ok: true,
    reason: null,
    oversize: {
      rungs: [
        { rung: 1, rejection5: 0.2 },
        { rung: 3, rejection5: 0.081 },
      ],
      targets: [
        { target: "DUR", rejection5: 0.0751 },
        { target: "USD", rejection5: 0.09 },
      ],
    },
  });
  // the gate recomputes the lists from the test rows: a stored oversize list that lies is ignored either way
  const lying = { ...calibrationWithRates({ "h1:CM": 0.1 }), oversize: [{ test: "ladder:r2" as const, rejection5: 0.2, consequence: "cannot pass" }] };
  assert.deepEqual(calibrationGate(lying).oversize, { rungs: [], targets: [{ target: "CM", rejection5: 0.1 }] });
  assert.deepEqual(calibrationGate({ ...file, oversize: [{ test: "h1:EQ", rejection5: 0.5, consequence: "capped at Watch" }] }), OK, "a stored list naming a test within maxRejection");
  // the reported h12 tests never become oversize; the system-gate row is not a gated test row
  assert.deepEqual(calibrationGate({ ...file, tests: [...file.tests, { test: "h12:EQ", rejection5: 0.5, n: 500, gated: false }] }), OK);
  // a refused file applies nothing, whatever its rows say
  assert.deepEqual(calibrationGate({ ...calibrationWithRates({ "ladder:r1": 0.2 }), datasets: 20 }), REFUSED);
  assert.deepEqual(calibrationOversizeTests(calibrationWithRates({ "ladder:r1": 0.2, "h1:EQ": 0.08 })), [
    { test: "ladder:r1", rejection5: 0.2 },
    { test: "h1:EQ", rejection5: 0.08 },
  ]);
  // a test listed twice: the larger rate counts
  assert.deepEqual(calibrationOversizeTests({ ...file, tests: [...file.tests, { test: "h1:AU", rejection5: 0.09, n: 10, gated: true }] }), [{ test: "h1:AU", rejection5: 0.09 }]);
  assert.match(oversizeConsequence("ladder:r2"), /^cannot pass: /);
  assert.match(oversizeConsequence("h1:EQ"), /^capped at Watch: .*"calibration oversize"/);
  // record.nullSize: this config and method only, gated and exercised tests, unrounded
  assert.deepEqual(calibrationNullSize(file), file.tests.map((t) => ({ test: t.test, rejection5: t.rejection5 })));
  assert.deepEqual(calibrationNullSize({ ...file, tests: [...file.tests, { test: "h12:USD", rejection5: 0.04, n: 10, gated: false }, { test: "ladder:r9" as never, rejection5: 0, n: 0, gated: true }] }).length, file.tests.length);
  assert.deepEqual(calibrationNullSize({ ...file, method: "forced-operative-v2" }), []);
  assert.deepEqual(calibrationNullSize(null), []);
  assert.equal(calibrationNullSize({ ...file, datasets: 20 }).length, file.tests.length, "a refused file of this method is still published");
});

test("pairedDraw (chance meter): main draw k pairs with the macro / pricing draw at the same relative position", () => {
  assert.equal(pairedDraw(0, 539, 1078), 0);
  assert.equal(pairedDraw(538, 539, 1078), 1076);
  assert.equal(pairedDraw(269, 539, 1078), 538);
  assert.equal(pairedDraw(538, 539, 200), 199);
  assert.equal(pairedDraw(5, 10, 10), 5, "equal counts pair k with k");
  // every pair index is in range, non-decreasing in k, and with D_f ≥ D_main no family draw is used twice
  for (const [nMain, dF] of [[539, 1078], [539, 1066], [539, 300], [7, 3]] as const) {
    let prev = -1;
    const used = new Set<number>();
    for (let k = 0; k < nMain; k++) {
      const j = pairedDraw(k, nMain, dF);
      assert.ok(j >= 0 && j < dF && j >= prev);
      prev = j;
      used.add(j);
    }
    if (dF >= nMain) assert.equal(used.size, nMain);
  }
  assert.equal(pairedDraw(3, 0, 10), 0);
  assert.equal(pairedDraw(3, 10, 0), 0);
});

test("episodeCondition: the Strong / Moderate episode rule", () => {
  const E = EV.episodes;
  const ok = { spellsTodaySign: E.minSpells, hitRate: E.minHitRate, loeo: true, lodo: true };
  assert.equal(episodeCondition(ok), true);
  assert.equal(episodeCondition({ ...ok, spellsTodaySign: E.minSpells - 1 }), false);
  assert.equal(episodeCondition({ ...ok, hitRate: E.minHitRate - 0.01 }), false);
  assert.equal(episodeCondition({ ...ok, lodo: false }), false);
  assert.equal(episodeCondition({ ...ok, loeo: false }), !E.loeo);
});

test("selectLadder: penalty, Holm, A/B and pctB conditions", () => {
  const ok = { icA: [0.1, 0.1, 0.1, 0.1], icB: [0.1, 0.1, 0.1, 0.1] };
  const s = selectLadder([0.001, 0.5, 0.5, NaN], [90, 90, 90, 90], ok);
  assert.deepEqual(s.pPen, [0.005, 1, 1, 1]);
  assert.deepEqual(s.pHolm, [0.02, 1, 1, 1]);
  assert.deepEqual(s.operative, [1]);
  assert.equal(s.gate, true);
  assert.deepEqual(selectLadder([0.001, 0.5, 0.5, 0.5], [79, 90, 90, 90], ok).operative, []);
  assert.deepEqual(selectLadder([0.001, 0.5, 0.5, 0.5], [90, 90, 90, 90], { ...ok, icB: [0, 1, 1, 1] }).gate, false);
  assert.deepEqual(selectLadder([0.0026, 0.5, 0.5, 0.5], [90, 90, 90, 90], ok).operative, []);
  // amendment A9: a blocked (oversize) rung cannot pass, join the operative set or open the gate
  const free = selectLadder([0.001, 0.001, 0.5, 0.5], [90, 90, 90, 90], ok);
  const blk = selectLadder([0.001, 0.001, 0.5, 0.5], [90, 90, 90, 90], ok, [true, false, false, false]);
  assert.deepEqual(free.operative, [1, 2]);
  assert.deepEqual(blk.operative, [2]);
  assert.deepEqual(blk.pass, [false, true, false, false]);
  assert.deepEqual(blk.pPen, free.pPen, "pPen is each rung's own");
  assert.equal(blk.pHolm[0], free.pHolm[0], "the blocked rung keeps its own adjusted p");
  // A9-STAT-2 (lead decision): the others' step-down sees the blocked rung as p = 1, m = 4: rung 2 is adjusted by 4, not 3
  assert.deepEqual(free.pHolm, [0.02, 0.02, 1, 1]);
  assert.deepEqual(blk.pHolm, [0.02, 0.02, 1, 1], "rung 2: 4 × 0.005 with the blocked rung at p = 1 (the step-down floor gives the same here)");
  // the reviewer's case: r1 blocked at the floor lent rung 3 its step-down credit; now rung 3 is adjusted by 3, not 2
  const D = 539;
  const caseP = [1 / (1 + D), 1 / (1 + D), 2 / (1 + D), 1];
  const lent = selectLadder(caseP, [100, 100, 100, 100], ok);
  const fixed = selectLadder(caseP, [100, 100, 100, 100], ok, [true, false, false, false]);
  assert.deepEqual(lent.operative, [1, 2, 3]);
  assert.deepEqual(fixed.operative, [2], "the blocked rung's rejection no longer adds rung 3");
  assert.ok(fixed.pHolm[2] > 0.05 && fixed.pHolm[2] > lent.pHolm[2]);
  assert.equal(fixed.pHolm[0], lent.pHolm[0]);
  // the others' pHolm with a blocked rung equal those with its p set to 1 (pass aside)
  const asOne = selectLadder([1, ...caseP.slice(1)], [100, 100, 100, 100], ok);
  assert.deepEqual(fixed.pHolm.slice(1), asOne.pHolm.slice(1));
  assert.equal(selectLadder([0.001, 0.5, 0.5, 0.5], [90, 90, 90, 90], ok, [true, false, false, false]).gate, false, "the only passing rung is blocked: the gate stays closed");
  assert.deepEqual(selectLadder([0.001, 0.5, 0.5, 0.5], [90, 90, 90, 90], ok, [false, false, false, false]), selectLadder([0.001, 0.5, 0.5, 0.5], [90, 90, 90, 90], ok));
});

// ---------------------------------------------------------------- forecasts

const PLANT = makeFixture({ D: "2002-12", seed: 11, rho: 0.3 });

test("forecastRun: empty operative set gives f ≡ 0 (IC 0), s ≡ 0, NaN before walkForwardFrom; tilt and normal", () => {
  const { pre, y, cal } = PLANT;
  const ws = workspace(pre);
  const run = forecastRun(ws, y, []);
  const wf = WF;
  for (let a = 0; a < N_TARGETS; a++) {
    assert.ok(Number.isNaN(run.f1[a][wf - 1]) && Number.isNaN(run.s[a][wf - 1]));
    for (let t = wf; t < cal.n; t++) {
      assert.equal(run.f1[a][t], 0);
      assert.equal(run.f12[a][t], 0);
      assert.equal(run.s[a][t], 0);
      assert.equal(run.tiltPp12[a][t], 0);
    }
    assert.equal(run.normalPp12[a][cal.n - 1], a === EQ_DUR_INDEX ? 0 : 1200 * M);
  }
  const t = targetPass(ws, y, run);
  for (const s of t) {
    assert.equal(s.icU1, 0);
    assert.equal(s.icU12, 0);
    assert.equal(s.spellsTodaySign, 0);
    assert.equal(s.callEligible, false);
    assert.equal(s.watchEligible, false);
  }
});

test("forecastRun: linear rung, EQ_DUR re-standardisation, tilt in pp", () => {
  const { pre, y, cal } = PLANT;
  const run = forecastRun(workspace(pre), y, [1]);
  const t = cal.n - 1;
  const eq = TARGET_INDEX.EQ;
  const dur = TARGET_INDEX.DUR;
  assert.ok(run.b[0][t] > 0 && run.b[1][t] > 0);
  assert.ok(Math.abs(run.f1[eq][t] - run.b[0][t] * pre.scores.cOp[1][eq][t]) < 1e-15);
  const ed = (run.f1[eq][t] * SIGMA - run.f1[dur][t] * SIGMA) / (SIGMA * Math.SQRT2);
  assert.ok(Math.abs(run.f1[EQ_DUR_INDEX][t] - ed) < 1e-15);
  assert.ok(Math.abs(run.tiltPp12[eq][t] - 100 * Math.sqrt(12) * run.f12[eq][t] * SIGMA) < 1e-12);
  assert.ok(Math.abs(run.tiltPp12[EQ_DUR_INDEX][t] - (run.tiltPp12[eq][t] - run.tiltPp12[dur][t])) < 1e-12);
  assert.ok(run.b3[0].every((v) => Number.isNaN(v)));
  assert.deepEqual(run.operative, [1]);
});

test("copyRun owns its vectors (the workspace is reused by the next run)", () => {
  const { pre, y } = PLANT;
  const ws = workspace(pre);
  const run = forecastRun(ws, y, [1]);
  const kept = copyRun(run);
  const before = kept.f1[0].slice();
  forecastRun(ws, y, []);
  assert.equal(run.f1[0][run.f1[0].length - 1], 0, "the view was overwritten");
  assert.deepEqual(kept.f1[0], before);
});

test("descriptive scores are state only and finite", () => {
  const a = descriptiveScores(PLANT.pre);
  const other = makeFixture({ D: "2002-12", seed: 12, rho: 0 });
  assert.equal(a.length, N_TARGETS);
  const last = PLANT.cal.n - 1;
  for (const s of a) assert.ok(Number.isFinite(s[last]));
  // replacing the outcomes changes nothing
  const pre2: Precomputed = { ...PLANT.pre, m: other.pre.m };
  assert.deepEqual(descriptiveScores(pre2), a);
});

test("rung 4: residuals, tilts and x4⊥ on a kernel-weight fixture", () => {
  const fx = makeFixture({ D: "1995-12", seed: 21, rho: 0.2, kernel: true });
  const ws = workspace(fx.pre);
  const st = ladderPass(ws, fx.y);
  assert.ok(Number.isFinite(st.icU[3]) && Number.isFinite(st.icA[3]));
  // sub-period B (2000-01 on) is empty at D = 1995-12: NaN, which selectLadder treats as failing
  assert.ok(Number.isNaN(st.icB[3]));
  const { run } = evaluateOutcomes(ws, fx.y, [4]);
  const t = fx.cal.n - 1;
  let finite = 0;
  for (let a = 0; a < N_PRIMITIVE; a++) {
    // mask 0: the linear part is 0 and f = A
    if (Number.isFinite(run.A[0][a][t])) {
      assert.ok(Math.abs(run.f1[a][t] - run.A[0][a][t]) < 1e-15);
      finite++;
    }
    const e = run.e[0][a][t - 20];
    assert.ok(Math.abs(e - (fx.y.y1[a][t - 20] - run.b3[0][t - 20] * fx.pre.scores.cHat[2][a][t - 20])) < 1e-12);
  }
  assert.equal(finite, N_PRIMITIVE);
});

// ---------------------------------------------------------------- targetPass: spells, LOEO, LODO

test("targetPass: spell merging, today's sign, hit rate, LOEO and LODO", () => {
  const { pre, y, cal } = PLANT;
  const ws = workspace(pre);
  const base = copyRun(forecastRun(ws, y, []));
  const a = TARGET_INDEX.EQ;
  const [h0, h1] = pre.windows.h1[a];
  const last = cal.n - 1;
  const g = new Float64Array(cal.n);
  const r = rng(9);
  for (let t = 0; t < cal.n; t++) g[t] = gauss(r);
  const yy: OutcomeSet = { y1: y.y1.map((v, i) => (i === a ? g : v)), y12: y.y12 };
  const s = new Float64Array(cal.n);
  const i0 = calIndex(cal, "1985-01");
  // spell 1: 3 strong months, 3 weak, 3 strong → merged (gap ≤ mergeGap = 3)
  for (const k of [0, 1, 2, 6, 7, 8]) s[i0 + k] = 1.2;
  // gap of 4 → a separate spell of 3
  for (const k of [13, 14, 15]) s[i0 + k] = 1.5;
  // a negative spell, and a too-short positive one
  for (const k of [30, 31, 32, 33]) s[i0 + k] = -1.1;
  for (const k of [40, 41]) s[i0 + k] = 1.1;
  s[last] = 1.3;
  for (let t = h0; t <= h1; t++) assert.ok(Number.isFinite(g[t]));
  // y1 mean over spell 1 positive, spell 2 negative
  for (let k = 0; k <= 8; k++) g[i0 + k] = 1;
  for (const k of [13, 14, 15]) g[i0 + k] = -1;
  const f1 = new Float64Array(cal.n);
  for (let t = h0; t <= h1; t++) f1[t] = g[t];
  const run: ForecastRun = { ...base, f1: base.f1.map((v, i) => (i === a ? f1 : v)), s: base.s.map((v, i) => (i === a ? s : v)) };
  let st = targetPass(ws, yy, run)[a];
  assert.equal(st.spellsTodaySign, 2);
  assert.equal(st.hitRate, 0.5);
  assert.equal(st.sToday, 1.3);
  assert.equal(st.loeo, true);
  assert.equal(st.lodo, true);
  assert.ok(Math.abs(st.icU1 - 1) < 1e-12);
  assert.ok(Number.isNaN(st.decades[4]) && Number.isNaN(st.decades[5]));
  // all the skill sits in spell 1 (1985): LOEO and LODO fail, the full IC stays positive
  for (let t = h0; t <= h1; t++) f1[t] = t >= i0 && t <= i0 + 8 ? g[t] : -0.01 * g[t];
  st = targetPass(ws, yy, run)[a];
  assert.ok(st.icU1 > 0);
  assert.equal(st.loeo, false);
  assert.equal(st.lodo, false);
  // today's sign negative: the negative spell counts
  s[last] = -0.8;
  st = targetPass(ws, yy, run)[a];
  assert.equal(st.spellsTodaySign, 1);
  assert.equal(st.watchEligible, true);
  s[last] = 0;
  st = targetPass(ws, yy, run)[a];
  assert.equal(st.spellsTodaySign, 0);
  assert.equal(st.hitRate, 0);
});

// ---------------------------------------------------------------- the main family

/**
 * The main family plus one near-identity draw (σ(t) = t except the first 60
 * window months, which run backwards): it keeps most of the planted signal,
 * so its own ladder passes and the per-draw grading is exercised, while its
 * statistics stay below the observed ones (the observed p is unchanged).
 */
/**
 * Both directions here (and in the F1 test): the 30-year fixture's
 * forward-only production set (amendment A8: L − 119 = 241 draws) cannot
 * reach Holm × K_spec ≤ 0.05 (it needs at least 400 draws); these tests check
 * the two-pass mechanics, not the direction choice.
 */
const BOTH = { directions: ["forward", "reversed"] as ("forward" | "reversed")[] };

function familyWithNearIdentity(pre: Precomputed): DrawFamily {
  const fam = drawFamily("main", pre.windows.main, BOTH);
  const [w0, w1] = fam.window;
  const map = drawMap({ direction: "forward", offset: fam.L }, w0, w1);
  for (let j = 0; j < 60; j++) map[j] = w0 + 59 - j;
  return { ...fam, draws: [...fam.draws, { direction: "forward", offset: fam.L }], maps: [...fam.maps, map] };
}

let PLANT_MAIN: MainFamilyResult | null = null;
function plantedMain(): MainFamilyResult {
  if (!PLANT_MAIN) {
    PLANT_MAIN = runMainFamily(workspace(PLANT.pre), PLANT.y, { family: familyWithNearIdentity(PLANT.pre), live: noLive(), revisionDependent: NO_FLAGS, decisionMonth: PLANT.cal.end });
  }
  return PLANT_MAIN;
}

test("planted ρ = 0.3 signal in rung 1 is detected", () => {
  const main = plantedMain();
  assert.deepEqual(main.observed.operative, [1]);
  assert.equal(main.observed.gate, true);
  const r1 = main.observed.rows[0];
  assert.equal(r1.pass, true);
  assert.ok(r1.pHolm <= 0.05);
  assert.equal(r1.pct, 100);
  assert.ok(Math.abs(r1.nullMean) < 0.02);
  assert.ok(r1.window[0] === "1972-01" && r1.window[1] === "2002-11");
  // rung 4 has no weights: no statistic, p = 1, never passes
  assert.equal(main.observed.rows[3].p, 1);
  assert.equal(main.observed.rows[3].pass, false);
  for (const id of ["EQ", "DUR", "IG", "CD", "SL", "CM"] as const) {
    const a = TARGET_INDEX[id];
    assert.ok(main.tests.h1[a].pct === 100, id);
    assert.ok(main.tests.h1[a].q <= 0.1, id);
    assert.ok(main.observed.targets[a].icU1 > 0.15, id);
  }
  assert.equal(main.family.draws.length, 2 * (main.family.L - 119) + 1);
});

test("pass 1/pass 2 equivalence and aliasing: observed run survives the draws", () => {
  const main = plantedMain();
  const fresh = evaluateOutcomes(workspace(PLANT.pre), PLANT.y, main.observed.operative);
  assert.deepEqual(main.observed.targets, fresh.targets);
  for (let a = 0; a < N_TARGETS; a++) {
    assert.deepEqual(main.observed.run.f1[a], fresh.run.f1[a]);
    assert.deepEqual(main.observed.run.s[a], fresh.run.s[a]);
  }
  // the near-identity draw keeps most of the signal, below the observed statistic
  const k = main.family.draws.length - 1;
  assert.equal(main.drawOperative[k], 1);
  assert.ok(main.ladderDraws.icU[0][k] > 0.15 && main.ladderDraws.icU[0][k] < main.observed.ladder.icU[0]);
  assert.ok(Object.is(main.ladderDraws.icB[0][k], main.observed.ladder.icB[0]));
});

test("per-draw grading: Watch and call counts follow isCallNow / isWatchNow and the EQ_DUR rule", () => {
  const main = plantedMain();
  const fam = main.family;
  const nD = fam.draws.length;
  const rp1 = main.targetDraws.icU1.map(rankPValues);
  const rpct1 = main.targetDraws.icU1.map(rankPercentiles);
  const rpct12 = main.targetDraws.icU12.map(rankPercentiles);
  const ws = workspace(PLANT.pre);
  const check = [nD - 1, 0, 1, 2, 3, 100, 200, 300, 400, 500];
  for (let k = 0; k < nD; k++) if (main.drawGate[k] && !check.includes(k)) check.push(k);
  for (const k of check) {
    const yk = applyDrawSet(PLANT.y, fam.maps[k], fam.window[0]);
    // The conditional null (F1): every draw keeps the observed operative set and gate.
    const { targets } = evaluateOutcomes(ws, yk, main.observed.operative);
    const q = benjaminiHochberg(rp1.map((p) => p[k]));
    const gate = main.observed.gate;
    const isCall: boolean[] = [];
    const isWatch: boolean[] = [];
    targets.forEach((t: TargetDrawStats, a) => {
      assert.equal(t.icU1, main.targetDraws.icU1[a][k]);
      const grade = gradeTarget({
        gate,
        pWYPen: NaN,
        qPen: Math.min(1, K_SPEC * q[a]),
        pct1: rpct1[a][k],
        pct12: rpct12[a][k],
        icA: t.icA,
        icB: t.icB,
        spellsTodaySign: t.spellsTodaySign,
        hitRate: t.hitRate,
        loeo: t.loeo,
        lodo: t.lodo,
        revisionDependent: false,
        liveMonths: 0,
        liveIcU: null,
        decisionMonth: PLANT.cal.end,
        absSToday: Math.abs(t.sToday),
      }).grade;
      const c = isCallNow(grade, t, { nullOffCentre: false, spliceSensitive: false, stale: false });
      isCall.push(c);
      isWatch.push(isWatchNow(grade, t, { gate, isCall: c, stale: false }));
    });
    if (isCall[TARGET_INDEX.EQ] || isCall[TARGET_INDEX.DUR]) {
      isCall[EQ_DUR_INDEX] = false;
      isWatch[EQ_DUR_INDEX] = false;
    }
    assert.equal(main.drawCalls[k], isCall.filter(Boolean).length, `calls in draw ${k}`);
    assert.equal(main.drawWatch[k], isWatch.filter(Boolean).length, `watch in draw ${k}`);
  }
  // the near-identity draw carries the signal: its gate passes and it grades something
  assert.equal(main.drawGate[nD - 1], 1);
  assert.ok(main.drawCalls[nD - 1] + main.drawWatch[nD - 1] > 0);
  assert.ok(main.drawRawPasses[nD - 1] >= 1);
});

test("A9 oversize rung: it cannot pass in the observed selection or in any draw's re-selection; the statistics are unchanged", () => {
  const main = plantedMain();
  const nD = main.family.draws.length;
  const blocked = runMainFamily(workspace(PLANT.pre), PLANT.y, {
    family: main.family,
    live: noLive(),
    revisionDependent: NO_FLAGS,
    decisionMonth: PLANT.cal.end,
    oversize: { rungs: [{ rung: 1, rejection5: 0.081 }], targets: [] },
  });
  // observed: rung 1 (the planted signal) is blocked, so nothing operates and the gate stays closed
  assert.deepEqual(blocked.observed.operative, []);
  assert.equal(blocked.observed.gate, false);
  assert.equal(blocked.observed.rows[0].oversize, true);
  assert.equal(blocked.observed.rows[0].pass, false);
  assert.deepEqual(
    blocked.observed.rows.map((r) => r.oversize),
    [true, false, false, false],
  );
  assert.deepEqual(
    main.observed.rows.map((r) => r.oversize),
    [false, false, false, false],
    "no oversize list: no rung is marked",
  );
  // every statistic of the rows is the same: only pass and oversize differ
  const strip = (r: (typeof main.observed.rows)[number]) => ({ ...r, pass: null, oversize: null });
  assert.deepEqual(blocked.observed.rows.map(strip), main.observed.rows.map(strip));
  assert.deepEqual(blocked.ladderDraws, main.ladderDraws);
  // per draw: no draw's own re-selection includes rung 1, and the gate opens no more often (the near-identity draw opened it on rung 1)
  assert.equal(main.drawGate[nD - 1], 1);
  assert.equal(blocked.drawGate[nD - 1], 0);
  for (let k = 0; k < nD; k++) {
    assert.equal(blocked.drawOperative[k] & 1, 0, `draw ${k} selects rung 1`);
    assert.equal(blocked.drawOperative[k], main.drawOperative[k] & ~1, `draw ${k}: the other rungs are selected as before`);
    assert.ok(blocked.drawGate[k] <= main.drawGate[k]);
  }
  // the conditional per-target null now runs with the (empty) observed operative set: nothing is graded
  assert.ok(blocked.gradesUncapped.every((g) => g === "none"));
  assert.ok(blocked.drawCalls.every((c) => c === 0) && blocked.drawWatch.every((c) => c === 0));
});

test("A9 oversize target: capped at Watch in every draw's grading, so the chance meter's calls follow the observed rule", () => {
  const main = plantedMain();
  const nD = main.family.draws.length;
  const all = TARGET_IDS.map((target) => ({ target, rejection5: 0.08 }));
  const capped = runMainFamily(workspace(PLANT.pre), PLANT.y, {
    family: main.family,
    live: noLive(),
    revisionDependent: NO_FLAGS,
    decisionMonth: PLANT.cal.end,
    oversize: { rungs: [], targets: all },
  });
  // the selection, the tests and the observed uncapped grades are unchanged (the observed cap is applied in runEvaluation)
  assert.deepEqual(capped.observed.operative, main.observed.operative);
  assert.equal(capped.observed.gate, true);
  assert.deepEqual(capped.tests, main.tests);
  assert.deepEqual(capped.gradesUncapped, main.gradesUncapped);
  assert.deepEqual(capped.drawGate, main.drawGate);
  assert.deepEqual(capped.drawRawPasses, main.drawRawPasses);
  // premise: without the cap, the near-identity draw makes a call
  assert.ok(main.drawCalls[nD - 1] > 0);
  for (let k = 0; k < nD; k++) {
    assert.equal(capped.drawCalls[k], 0, `draw ${k}: a capped target cannot be a call`);
    // a call capped at Watch becomes a Watch item (its strength already clears the Watch bar); nothing else moves
    assert.ok(capped.drawWatch[k] >= main.drawWatch[k], `draw ${k}`);
    assert.ok(capped.drawWatch[k] <= main.drawWatch[k] + main.drawCalls[k] + 1, `draw ${k}`);
  }
  assert.equal(capped.drawWatch[nD - 1], main.drawWatch[nD - 1] + main.drawCalls[nD - 1]);
  // the chance meter reads the capped counts
  const meter = chanceMeter(capped, [], [], { rawPasses: 0, watch: 0, calls: 0 }, true);
  assert.deepEqual(meter.callsExpected, [0, 0, 0]);
  // one capped target only: the other targets' draw grades are those of the uncapped run, so calls can only fall
  const one = runMainFamily(workspace(PLANT.pre), PLANT.y, {
    family: main.family,
    live: noLive(),
    revisionDependent: NO_FLAGS,
    decisionMonth: PLANT.cal.end,
    oversize: { rungs: [], targets: [{ target: "EQ", rejection5: 0.08 }] },
  });
  for (let k = 0; k < nD; k++) assert.ok(one.drawCalls[k] <= main.drawCalls[k] && one.drawCalls[k] >= capped.drawCalls[k]);
});

test("A9-STAT-1 per draw: oversize targets lend the others nothing in any draw's BH/WY (only CD uncapped: the near-identity draw makes no call)", () => {
  // Without the masking, the 10 capped targets' floor p values in the near-identity draw would carry CD's q under the Moderate
  // bar, and that draw would count a CD call (the reviewer's mutant gave 1).
  const main = plantedMain();
  const nD = main.family.draws.length;
  const others = TARGET_IDS.filter((id) => id !== "CD").map((target) => ({ target, rejection5: 0.081 }));
  const capped = runMainFamily(workspace(PLANT.pre), PLANT.y, {
    family: main.family,
    live: noLive(),
    revisionDependent: NO_FLAGS,
    decisionMonth: PLANT.cal.end,
    oversize: { rungs: [], targets: others },
  });
  assert.equal(capped.drawCalls[nD - 1], 0, "CD alone cannot reach Moderate in the near-identity draw");
  for (let k = 0; k < nD; k++) assert.ok(capped.drawCalls[k] <= main.drawCalls[k], `draw ${k}`);
});

test("A9-STAT-1 observed: oversize targets lend the others nothing in BH/WY (only IG uncapped: its q rises past the Moderate bar)", () => {
  const fx = makeFixture({ D: "2017-12", seed: 11, rho: 0.3 });
  const fam = drawFamily("main", fx.pre.windows.main);
  const opts = { family: fam, live: noLive(), revisionDependent: NO_FLAGS, decisionMonth: fx.cal.end };
  const plain = runMainFamily(workspace(fx.pre), fx.y, opts);
  const ig = TARGET_INDEX.IG;
  assert.equal(plain.gradesUncapped[ig], "moderate", "premise: IG is Moderate with every target in the family");
  const others = TARGET_IDS.filter((id) => id !== "IG").map((target) => ({ target, rejection5: 0.081 }));
  const capped = runMainFamily(workspace(fx.pre), fx.y, { ...opts, oversize: { rungs: [], targets: others } });
  assert.ok(capped.tests.h1[ig].q > CONFIG.evaluation.grades.moderate.qBHPenMax, `IG's q is ${capped.tests.h1[ig].q}`);
  assert.ok(capped.tests.h1[ig].q > plain.tests.h1[ig].q);
  assert.equal(capped.tests.h1[ig].p, plain.tests.h1[ig].p, "raw p is untouched");
  assert.notEqual(capped.gradesUncapped[ig], "moderate", "IG can no longer lean on the oversize targets");
  // the oversize targets keep their own (unmasked) tests
  for (const { target } of others) assert.deepEqual(capped.tests.h1[TARGET_INDEX[target]], plain.tests.h1[TARGET_INDEX[target]], target);
});

test("F1: a partial null (one target without signal) gets a continuous per-target null, not a point mass at 0", () => {
  // Rung 1 carries ρ = 0.3 on every target but USD, whose outcomes are replaced by noise; the gate opens on the others.
  const usd = TARGET_INDEX.USD;
  const r = rng(77);
  const n = PLANT.cal.n;
  const y1 = PLANT.y.y1.slice();
  const y12 = PLANT.y.y12.slice();
  const noise = nanVec(n);
  for (let t = 0; t < n - 1; t++) noise[t] = gauss(r);
  const n12 = nanVec(n);
  for (let t = 0; t + 12 <= n - 1; t++) {
    let acc = 0;
    for (let k = 0; k < 12; k++) acc += noise[t + k];
    n12[t] = acc / Math.sqrt(12);
  }
  y1[usd] = noise;
  y12[usd] = n12;
  const y = { y1, y12 };
  // the full both-direction family (BOTH): fewer draws cannot reach Holm × K_spec ≤ 0.05
  const fam = drawFamily("main", PLANT.pre.windows.main, BOTH);
  const main = runMainFamily(workspace(PLANT.pre), y, { family: fam, live: noLive(), revisionDependent: NO_FLAGS, decisionMonth: PLANT.cal.end });
  assert.equal(main.observed.gate, true);
  assert.deepEqual(main.observed.operative, [1]);
  const nD = fam.draws.length;
  const draws = main.targetDraws.icU1[usd];
  const zeros = Array.from(draws).filter((x) => x === 0).length;
  assert.equal(zeros, 0, "no draw collapses to f ≡ 0 (each draw keeps the observed operative set)");
  assert.ok(Math.abs(nullMean(draws)) < 0.02, `null centred (${nullMean(draws)})`);
  assert.equal(main.tests.h1[usd].p, observedP(main.observed.targets[usd].icU1, draws));
  // the draws' own selection is kept for the system level: chance rarely opens the gate
  const opened = Array.from(main.drawGate).filter((g) => g === 1).length;
  assert.ok(opened < nD / 2, `gate opened in ${opened} of ${nD} draws`);
  // a planted target is still significant against the same kind of null
  assert.ok(main.tests.h1[TARGET_INDEX.EQ].pct >= 95);
});

test("F2/F3: power tests the fixed predictor against a null of the same statistic (no point mass), rung 4 with x4⊥ held fixed", () => {
  const fx = makeFixture({ D: "2004-12", seed: 23, rho: 0, kernel: true });
  const ws = workspace(fx.pre);
  const full = drawFamily("main", fx.pre.windows.main);
  const fam = { ...full, draws: full.draws.slice(0, 6), maps: full.maps.slice(0, 6) };
  const main0 = runMainFamily(ws, fx.y, { family: fam, live: noLive(), revisionDependent: NO_FLAGS, decisionMonth: fx.cal.end });
  // a synthetic ladder null N(0, 0.03²) of 999 draws (the real one needs ≥ 400 draws to pass Holm × K_spec), other rungs at p = 1
  const r = rng(5);
  const nullDraws = () => Float64Array.from({ length: 999 }, () => 0.03 * gauss(r));
  const main: MainFamilyResult = {
    ...main0,
    ladderDraws: { icU: [0, 1, 2, 3].map(nullDraws), icA: [0, 1, 2, 3].map(nullDraws), icB: [0, 1, 2, 3].map(nullDraws) },
    observed: { ...main0.observed, rows: main0.observed.rows.map((row) => ({ ...row, pPen: 1 })) },
  };
  const { power } = powerAnalysis(ws, fx.y, main);
  const at = (test: string, rho: number) => power.find((p) => p.test === test && p.rho === rho)!.power;
  const top = EV.power.rhos[EV.power.rhos.length - 1];
  const low = EV.power.rhos[0];
  // F3: the injected ρ·x4⊥ is what the rung-4 statistic measures
  assert.ok(at("ladder:r4", top) >= 0.75, `rung 4 power at ρ = ${top}: ${at("ladder:r4", top)}`);
  assert.ok(at("ladder:r4", low) <= 0.2, `rung 4 power at ρ = ${low}: ${at("ladder:r4", low)}`);
  // F2: no observed operative set (no edge): the per-target null is the fixed predictor's own, so a tiny ρ is rarely detected
  assert.deepEqual(main0.observed.operative, []);
  for (const id of TARGET_IDS) assert.ok(at(`h1:${id}`, low) <= 0.3, `h1:${id} power at ρ = ${low}: ${at(`h1:${id}`, low)}`);

  // Amendment A9 (lead decisions A9-STAT-1/2): an oversize test cannot pass, so its power is 0 and its mde null; the others'
  // corrections see it as p = 1. With rung 4 the only rung below p = 1, blocking rung 1 (p = 1 already) changes nothing for
  // rung 4; blocking rung 4 makes its own power 0.
  const blocked4 = powerAnalysis(ws, fx.y, main, { rungs: [{ rung: 4, rejection5: 0.081 }], targets: [{ target: "EQ", rejection5: 0.08 }] });
  const atB = (test: string, rho: number) => blocked4.power.find((p) => p.test === test && p.rho === rho)!.power;
  for (const rho of EV.power.rhos) {
    assert.equal(atB("ladder:r4", rho), 0, `blocked rung 4 at ρ = ${rho}`);
    assert.equal(atB("h1:EQ", rho), 0, `oversize EQ at ρ = ${rho}`);
  }
  assert.equal(blocked4.mde["ladder:r4"], null);
  assert.equal(blocked4.mde["h1:EQ"], null);
  // the other targets' WY can only get harder with EQ at p = 1 (its null draws stay in the minima)
  for (const id of TARGET_IDS) if (id !== "EQ") for (const rho of EV.power.rhos) assert.ok(atB(`h1:${id}`, rho) <= at(`h1:${id}`, rho), `${id} at ρ = ${rho}`);
  const blocked1 = powerAnalysis(ws, fx.y, main, { rungs: [{ rung: 1, rejection5: 0.081 }], targets: [] });
  for (const rho of EV.power.rhos) assert.equal(blocked1.power.find((p) => p.test === "ladder:r4" && p.rho === rho)!.power, at("ladder:r4", rho));
});

test("A9-STAT-2 in power: a blocked rung lends the simulated rung no Holm credit", () => {
  // Rung 1's observed penalised p is small (0.005). Unblocked it is rejected first, so rung 4 is adjusted by 3; blocked it enters
  // as p = 1, so rung 4 is adjusted by 4, and rung 4's power can only fall (strictly, where its simulated p lands between).
  const fx = makeFixture({ D: "2004-12", seed: 23, rho: 0, kernel: true });
  const ws = workspace(fx.pre);
  const full = drawFamily("main", fx.pre.windows.main);
  const fam = { ...full, draws: full.draws.slice(0, 6), maps: full.maps.slice(0, 6) };
  const main0 = runMainFamily(ws, fx.y, { family: fam, live: noLive(), revisionDependent: NO_FLAGS, decisionMonth: fx.cal.end });
  const r = rng(5);
  const nullDraws = () => Float64Array.from({ length: 999 }, () => 0.03 * gauss(r));
  const main: MainFamilyResult = {
    ...main0,
    ladderDraws: { icU: [0, 1, 2, 3].map(nullDraws), icA: [0, 1, 2, 3].map(nullDraws), icB: [0, 1, 2, 3].map(nullDraws) },
    observed: { ...main0.observed, rows: main0.observed.rows.map((row, k) => ({ ...row, pPen: k === 0 ? 0.005 : 1 })) },
  };
  const free = powerAnalysis(ws, fx.y, main);
  const blocked = powerAnalysis(ws, fx.y, main, { rungs: [{ rung: 1, rejection5: 0.081 }], targets: [] });
  const r4 = (res: typeof free) => EV.power.rhos.map((rho) => res.power.find((p) => p.test === "ladder:r4" && p.rho === rho)!.power);
  const [pf, pb] = [r4(free), r4(blocked)];
  pf.forEach((x, i) => assert.ok(pb[i] <= x, `ρ = ${EV.power.rhos[i]}: blocked ${pb[i]} vs free ${x}`));
  assert.ok(pb.some((x, i) => x < pf[i]), `rung 1's credit changed no rung-4 power: free ${pf}, blocked ${pb}`);
  assert.ok(blocked.power.filter((p) => p.test === "ladder:r1").every((p) => p.power === 0), "the blocked rung's own power is 0");
});

test("forcedTargetNull (calibration, F5): conditional null with a forced operative set; a target with f ≡ 0 is not exercised", () => {
  const full = drawFamily("main", PLANT.pre.windows.main);
  const fam = { ...full, draws: full.draws.slice(0, 60), maps: full.maps.slice(0, 60) };
  const r = forcedTargetNull(workspace(PLANT.pre), PLANT.y, fam, [1]);
  assert.ok(r.exercised1.every(Boolean) && r.exercised12.every(Boolean));
  assert.equal(r.p1[TARGET_INDEX.EQ], 1 / 61, "the planted signal beats every draw");
  assert.ok(r.wy1.every((p) => p >= 1 / 61 && p <= 1));
  // USD's rung-1 score is zeroed: its forecast is identically zero, so its test is not exercised (NaN p, no part in WY)
  const usd = TARGET_INDEX.USD;
  const sc = PLANT.pre.scores;
  const pre: Precomputed = { ...PLANT.pre, scores: { ...sc, cOp: sc.cOp.map((k, mask) => (mask === 1 ? k.map((v, a) => (a === usd ? new Float64Array(v.length) : v)) : k)) } };
  const z = forcedTargetNull(workspace(pre), PLANT.y, fam, [1]);
  assert.equal(z.exercised1[usd], false);
  assert.equal(z.exercised12[usd], false);
  assert.ok(Number.isNaN(z.p1[usd]) && Number.isNaN(z.p12[usd]) && Number.isNaN(z.wy1[usd]));
  assert.equal(z.p1[TARGET_INDEX.EQ], r.p1[TARGET_INDEX.EQ]);
  // A zero that depends on the outcomes is part of the test: on this pure-noise dataset the observed pooled
  // slope stays at 0 (t-shrinkage and sign floor: f ≡ 0, IC 0), but the draws' slopes are not all 0, so every
  // test counts, with a p far from rejection. Leaving such datasets out keeps only those whose observed slope
  // came out positive and overstates the size (the first full calibration run did: about half the noise
  // datasets have f ≡ 0 under a forced rung).
  const noise = makeFixture({ D: "2002-12", seed: 1, rho: 0 });
  const nf = forecastRun(workspace(noise.pre), noise.y, [1], { detail: false }).f1[TARGET_INDEX.EQ];
  const [h0, h1] = noise.pre.windows.h1[TARGET_INDEX.EQ];
  assert.ok(Array.from(nf.subarray(h0, h1 + 1)).every((v) => !Number.isFinite(v) || v === 0), "premise: the observed forecast is identically zero");
  const nz = forcedTargetNull(workspace(noise.pre), noise.y, fam, [1]);
  assert.ok(nz.exercised1.every(Boolean) && nz.exercised12.every(Boolean));
  assert.ok(nz.p1.every((p) => p > 0.3), "IC 0 against draws of either sign");
  // A8-STAT-2: bh1 is the BH q over the exercised p1 (NaN elsewhere), for the Moderate-bar calibration row
  const bh = benjaminiHochberg(Array.from(r.p1, (p) => (Number.isFinite(p) ? p : 1)));
  assert.deepEqual(Array.from(r.bh1), bh);
  assert.ok(Number.isNaN(z.bh1[usd]));
  assert.ok(z.bh1.every((q, a) => a === usd || (q >= z.p1[a] && q <= 1)));
});

test("loneTargetQFloor (A8-STAT-1): one target alone reaches Moderate only from 549 draws", () => {
  const K = CONFIG.specSearch.kSpec;
  const qMax = EV.grades.moderate.qBHPenMax;
  assert.equal(K, 5);
  assert.equal(TARGET_IDS.length, 11);
  // the smallest q a lone target can have is K·m·(1/(1+D)): the other ten p are 1
  for (const D of [60, 300, 539, 548, 549, 575, 1000]) assert.ok(Math.abs(loneTargetQFloor(D) - Math.min(1, (K * TARGET_IDS.length) / (1 + D))) < 1e-12, `D = ${D}`);
  assert.ok(loneTargetQFloor(539) > qMax, "at the A8 draw count (L = 658) a lone target cannot reach Moderate");
  assert.ok(loneTargetQFloor(548) > qMax);
  assert.ok(loneTargetQFloor(549) <= qMax, "549 draws: 5 · 11 / 550 = 0.1");
  // the draw count follows the window: D = L − 119, so the first qualifying window is 668 months
  const first = Array.from({ length: 2000 }, (_, D) => D).find((D) => loneTargetQFloor(D) <= qMax);
  assert.equal(first, 549);
});

test("chanceMeter (A8-CONF-4, A8-MIN-5): conditional bands; calls and Watch are zero when the effective gate is closed", () => {
  const nD = 100;
  const drawWatch = new Uint16Array(nD).map((_, k) => k % 3);
  const drawCalls = new Uint16Array(nD).map((_, k) => (k % 10 === 0 ? 2 : 0));
  const drawGate = new Uint8Array(nD).map((_, k) => (k < 7 ? 1 : 0));
  const main = { drawWatch, drawCalls, drawGate, drawRawPasses: new Uint16Array(nD).fill(1), drawOperative: new Uint8Array(nD) } as unknown as MainFamilyResult;
  const observed = { rawPasses: 3, watch: 2, calls: 1 };
  const open = chanceMeter(main, [], [], observed, true);
  assert.equal(open.gateOpenRate, 0.07, "share of draws whose own re-selection opens the gate");
  assert.ok(open.watchExpected[0] > 0 && open.callsExpected[0] > 0, "the draws' own Watch items and calls under today's selection");
  const shut = chanceMeter(main, [], [], observed, false);
  assert.deepEqual(shut.watchExpected, [0, 0, 0], "a closed effective gate (calibration or demotion) grades nothing in the draws either");
  assert.deepEqual(shut.callsExpected, [0, 0, 0]);
  assert.equal(shut.watchOnMain, true, "observed Watch items above a zero bar");
  assert.deepEqual(shut.rawExpected, open.rawExpected, "raw passes do not depend on the gate");
  assert.equal(shut.gateOpenRate, 0.07, "the gate frequency is reported either way");
  assert.deepEqual([STRONG_BAR_TEST, MODERATE_BAR_TEST], ["h1:strong-bar", "h1:moderate-bar"]);
});

test("isWatchNow: one rule (gate, not a call, graded, strong enough, not stale)", () => {
  const t = { watchEligible: true } as TargetDrawStats;
  const ok = { gate: true, isCall: false, stale: false };
  assert.equal(isWatchNow("moderate", t, ok), true);
  assert.equal(isWatchNow("watch", t, ok), true);
  assert.equal(isWatchNow("none", t, ok), false);
  assert.equal(isWatchNow("watch", t, { ...ok, gate: false }), false);
  assert.equal(isWatchNow("watch", t, { ...ok, isCall: true }), false);
  assert.equal(isWatchNow("watch", t, { ...ok, stale: true }), false);
  assert.equal(isWatchNow("watch", { watchEligible: false } as TargetDrawStats, ok), false);
  const c = { callEligible: true } as TargetDrawStats;
  const f = { nullOffCentre: false, spliceSensitive: false, stale: false };
  assert.equal(isCallNow("moderate", c, f), true);
  assert.equal(isCallNow("watch", c, f), false);
  assert.equal(isCallNow("strong", c, { ...f, spliceSensitive: true }), false);
  assert.equal(isCallNow("strong", { callEligible: false } as TargetDrawStats, f), false);
});

test("null-size smoke test: 20 synthetic nulls, rejection at 5% stays ≤ 15%", () => {
  // As in the A6 calibration: persistent AR(1) predictors (φ 0.97), no true
  // predictability. The three linear ladder rungs are tested (rung 4 has no
  // weights here, and with no operative rung every forecast is 0, so the
  // per-target tests are degenerate). Note: with φ 0.97 and short windows the
  // size of the excluded-near-offset shift null runs above 5% (about 8% at
  // L = 227 over 150 datasets; nominal with φ ≤ 0.5): the draws cluster while
  // the observed is far from all of them. The A6 calibration measures it at
  // the real window length.
  let tests = 0;
  let rejected = 0;
  for (let i = 0; i < 20; i++) {
    const fx = makeFixture({ D: "1990-12", seed: 1000 + i, rho: 0, phi: 0.97 });
    const w = fx.pre.windows.main;
    const draws = enumerateDraws(w[1] - w[0] + 1, { stride: 4 });
    const fam: DrawFamily = { id: "main", window: w, L: w[1] - w[0] + 1, draws, maps: draws.map((d) => drawMap(d, w[0], w[1])) };
    const main = runMainFamily(workspace(fx.pre), fx.y, { family: fam, live: noLive(), revisionDependent: NO_FLAGS, decisionMonth: fx.cal.end });
    for (const r of main.observed.rows.slice(0, 3)) {
      tests++;
      if (r.p <= 0.05) rejected++;
    }
    assert.equal(main.observed.gate, false, "no ladder rung can pass Holm with 54 draws");
  }
  assert.ok(rejected / tests <= 0.15, `rejection ${rejected}/${tests}`);
});

test("oldRuleRate: the old |t| ≥ 2.5 Newey-West dummy rule under placebo, against a brute-force version", () => {
  const { pre, y } = PLANT;
  const fam = drawFamily("main", pre.windows.main, { stride: 60 });
  const got = oldRuleRate(pre, y, fam);
  assert.equal(got.nominal, EV.oldRule.nominal);
  // brute force: OLS of y12 on [1, dummy], Bartlett NW with lag 24 by the double loop
  const [w0, w1] = pre.windows.main;
  const names = pre.memberships.names;
  const modal = (t: number) => {
    let best = -1;
    for (let k = 0; k < names.length; k++) if (best < 0 || names[k][t] > names[best][t]) best = k;
    return best;
  };
  let sum = 0;
  let used = 0;
  for (const map of fam.maps) {
    let run = 0;
    let pass = 0;
    for (let a = 0; a < N_PRIMITIVE; a++) {
      const yy = applyDraw(y.y12[a], map, w0);
      const ys: number[] = [];
      const st: number[] = [];
      for (let t = w0; t <= w1; t++) {
        if (!Number.isFinite(yy[t])) continue;
        ys.push(yy[t]);
        st.push(modal(t));
      }
      if (ys.length < 60) continue;
      for (let k = 0; k < names.length; k++) {
        const inS = ys.filter((_, j) => st[j] === k);
        const outS = ys.filter((_, j) => st[j] !== k);
        if (inS.length < 24 || !outS.length) continue;
        const mi = inS.reduce((p, c) => p + c, 0) / inS.length;
        const mo = outS.reduce((p, c) => p + c, 0) / outS.length;
        const h = ys.map((v, j) => (st[j] === k ? (v - mi) / inS.length : -(v - mo) / outS.length));
        const L = Math.min(24, h.length - 1);
        let v = h.reduce((p, c) => p + c * c, 0);
        for (let l = 1; l <= L; l++) {
          let acc = 0;
          for (let j = l; j < h.length; j++) acc += h[j] * h[j - l];
          v += 2 * (1 - l / (L + 1)) * acc;
        }
        run++;
        if (Math.abs((mi - mo) / Math.sqrt(v)) >= EV.oldRule.tAbs) pass++;
      }
    }
    if (run) {
      sum += pass / run;
      used++;
    }
  }
  assert.ok(used > 0);
  assert.ok(Math.abs(got.placebo - sum / used) < 1e-12, `${got.placebo} vs ${sum / used}`);
  assert.ok(got.placebo > 0, "overlapping 12-month outcomes make the old rule pass under placebo");
});

// ---------------------------------------------------------------- live record, status, demotions

function logEntry(m: Month, s: Partial<Record<TargetId, number>>, calls: { target: TargetId; dir: 1 | -1 }[] = [], watch: TargetId[] = []): RegimeLog["entries"][number] {
  return {
    decisionMonth: m,
    loggedAt: "2027-01-05T00:00:00Z",
    configSha256: CONFIG_SHA256,
    operativeRungs: [1],
    names: Object.fromEntries(NAME_IDS.map((k) => [k, 1 / NAME_IDS.length])) as RegimeLog["entries"][number]["names"],
    calls: calls.map((c) => ({ ...c, grade: "moderate" as const, tiltPp12: 1 })),
    watch,
    s: Object.fromEntries(TARGET_IDS.map((id) => [id, s[id] ?? 0])) as Record<TargetId, number>,
    rec: 0.1,
    inf: 0.2,
  };
}


test("liveStats: months, IC_u of logged s, call outcomes after 12 months", () => {
  const { cal, derived } = PLANT;
  const D = cal.n - 1;
  const entries: RegimeLog["entries"] = [];
  for (let t = calIndex(cal, "2000-01"); t <= D; t++) {
    const y = derived.outcomes.y1[TARGET_INDEX.EQ][t];
    entries.push(logEntry(cal.months[t], { EQ: Number.isFinite(y) ? y : 0, DUR: 0 }, t <= calIndex(cal, "2001-12") ? [{ target: "EQ", dir: -1 }] : []));
  }
  const log: RegimeLog = { about: "test", entries };
  const live = liveStats(log, returnsBook(cal, 0.01), derived, cal);
  const eq = live[TARGET_INDEX.EQ];
  assert.equal(eq.months, D - calIndex(cal, "2000-01"));
  assert.ok(eq.icU !== null && Math.abs(eq.icU - 1) < 1e-12);
  assert.equal(live[TARGET_INDEX.DUR].icU, 0);
  // calls in 2000-01 .. 2001-12 (t + 12 ≤ D): realised 12 pp − normal 6 pp, against a short call
  assert.equal(eq.callOutcomes.length, 24);
  for (const c of eq.callOutcomes) {
    assert.equal(c.hit, false);
    assert.ok(Math.abs(c.vsNormalPp + 6) < 1e-9);
  }
  assert.deepEqual(liveStats(null, returnsBook(cal, 0.01), derived, cal)[0], { months: 0, icU: null, callOutcomes: [] });
});

test("walkForwardStatus: log months are copied, D takes atD, earlier months follow the path", () => {
  const main = plantedMain();
  const { pre, cal } = PLANT;
  const D = cal.n - 1;
  const run = main.observed.run;
  const grades: Grade[] = TARGET_IDS.map(() => "moderate");
  const first = calIndex(cal, "2002-06");
  const entries = [logEntry("2002-06", {}, [{ target: "IG", dir: 1 }]), logEntry("2002-08", {}, [], ["DUR"])];
  const atD = { isCall: TARGET_IDS.map((id) => id === "CM"), isWatch: TARGET_IDS.map((id) => id === "SL") };
  const { status, noCallShare } = walkForwardStatus(run, grades, pre, true, { log: { about: "t", entries }, atD });
  const ig = TARGET_INDEX.IG;
  assert.equal(status[ig][first], "C");
  assert.equal(status[TARGET_INDEX.EQ][first], "");
  assert.equal(status[TARGET_INDEX.DUR][calIndex(cal, "2002-08")], "W");
  // a held month after the first entry has no official decision
  assert.equal(status[ig][calIndex(cal, "2002-07")], "");
  assert.equal(status[TARGET_INDEX.CM][D], "C");
  assert.equal(status[TARGET_INDEX.SL][D], "W");
  assert.equal(status[ig][D], "");
  for (const a of [TARGET_INDEX.CD, TARGET_INDEX.AU]) {
    const path = hysteresisPath(run.s[a], run.f1[a], run.f12[a], pre.novelty.unusual, pre.inputsOk[a], [WF, D], false);
    for (let t = WF; t < first; t++) {
      const want = path[t] ? "C" : Math.abs(run.s[a][t]) >= EV.grades.watch.absSMin ? "W" : "";
      assert.equal(status[a][t], want, `${TARGET_IDS[a]} ${cal.months[t]}`);
    }
  }
  for (let t = 0; t < WF; t++) assert.equal(status[0][t], "");
  assert.ok(noCallShare >= 0 && noCallShare <= 1);
  // EQ_DUR is never "C"/"W" in a month where a leg is "C"
  for (let t = WF; t < first; t++) if (status[TARGET_INDEX.EQ][t] === "C" || status[TARGET_INDEX.DUR][t] === "C") assert.equal(status[EQ_DUR_INDEX][t], "");
  // a failed gate leaves only the log months and D
  const off = walkForwardStatus(run, grades, pre, false, { log: { about: "t", entries }, atD });
  assert.equal(off.status[ig][first], "C");
  assert.equal(off.status[TARGET_INDEX.CM][D], "C");
  assert.equal(countFlags(Uint8Array.from(off.status[ig].map((s) => (s === "C" ? 1 : 0))), [0, D]), 1);
});

test("applyDemotions: no-op before 36 live months; target and system demotions", () => {
  const { pre, y, cal } = PLANT;
  const D = cal.n - 1;
  const observed = plantedMain().observed.run;
  const grades: Grade[] = TARGET_IDS.map((id) => (id === "EQ" ? "moderate" : id === "DUR" ? "watch" : "none"));
  const none = applyDemotions({ grades, live: noLive(), log: null, observed, y, pre });
  assert.deepEqual(none, { grades, systemDemoted: false, demotions: [] });

  // 40 live months; EQ and DUR called in 3 episodes each with negative outcomes
  const from = D - 40;
  const entries: RegimeLog["entries"] = [];
  for (let t = from; t < D; t++) {
    const k = t - from;
    const dir: 1 | -1 = k < 20 ? 1 : -1;
    const called = (k >= 2 && k <= 4) || (k >= 8 && k <= 9) || (k >= 20 && k <= 22);
    const s = Object.fromEntries(TARGET_IDS.map((id, a) => [id, a < N_PRIMITIVE ? y.y1[a][t] : 0]));
    entries.push(logEntry(cal.months[t], s, called ? [{ target: "EQ", dir }, { target: "DUR", dir }] : []));
  }
  const log: RegimeLog = { about: "t", entries };
  const live = noLive();
  const bad = { months: 40, icU: 0.1, callOutcomes: [{ month: "2000-01" as Month, hit: false, vsNormalPp: -3 }] };
  live[TARGET_INDEX.EQ] = bad;
  live[TARGET_INDEX.DUR] = bad;
  const t1 = applyDemotions({ grades, live, log, observed, y, pre });
  assert.equal(t1.grades[TARGET_INDEX.EQ], "watch");
  assert.equal(t1.grades[TARGET_INDEX.DUR], "watch");
  assert.deepEqual(
    t1.demotions.map((d) => d.target),
    ["EQ"],
  );
  assert.equal(t1.systemDemoted, false, "logged s = y1 is a perfect live record");

  // system: the logged s is the opposite of the outcomes; the backtest's rolling IC is high
  const perfect: ForecastRun = { ...observed, s: y.y1.map((v) => v.slice()) };
  const flipped: RegimeLog = { about: "t", entries: entries.map((e) => ({ ...e, s: Object.fromEntries(Object.entries(e.s).map(([k, v]) => [k, -v])) as Record<TargetId, number>, calls: [] })) };
  const sys = applyDemotions({ grades, live: noLive(), log: flipped, observed: perfect, y, pre });
  assert.equal(sys.systemDemoted, true);
  assert.equal(sys.demotions[0].target, "system");
});

// ---------------------------------------------------------------- the whole evaluation (no-edge path)

test("familyTests: p, percentile, penalty, Holm across the family, null mean", () => {
  const d1 = Float64Array.from({ length: 99 }, (_, i) => i / 100);
  const d2 = Float64Array.from({ length: 99 }, (_, i) => (i % 2 ? NaN : i / 100));
  const res = familyTests(["pricing:growth", "pricing:policy", "pricing:inflation"], [0.985, 0.5, NaN], [d1, d1, d2]);
  assert.equal(res[0].p, 1 / 100);
  assert.equal(res[0].pct, 100);
  assert.equal(res[0].pPen, 5 / 100);
  assert.equal(res[1].p, (1 + 49) / 100);
  assert.equal(res[2].p, 1);
  assert.equal(res[2].pct, 0);
  assert.deepEqual(
    res.map((r) => r.pHolm),
    holm(res.map((r) => r.pPen)),
  );
  assert.ok(Math.abs(res[0].nullMean - 0.49) < 1e-12);
  assert.equal(familyTests(["macro:rec"], [0], [new Float64Array([NaN])])[0].nullMean, 0);
});

test("runMacroFamily: draws over the macro window; LORO only for the outcome the config marks", () => {
  const fx = makeFixture({ D: "1990-12", seed: 41 });
  const mac = macroFixture(fx);
  const res = runMacroFamily({ ...mac, loro: [{ left: "1980-01", dBrier: 0.01 }] }, fx.pre.weights, fx.pre.windows);
  const L = fx.pre.windows.macro[1] - fx.pre.windows.macro[0] + 1;
  assert.equal(res.family.draws.length, 2 * (L - 119));
  assert.equal(res.draws.length, MACRO_OUTCOME_IDS.length);
  for (const id of MACRO_OUTCOME_IDS) {
    const usesLoro = CONFIG.macroOutcomes.outcomes.find((o) => o.id === id)?.loro;
    assert.equal(res.tests[id].loroOk, usesLoro ? true : null);
    assert.equal(res.tests[id].id, `macro:${id}`);
    assert.equal(res.tests[id].supported, false, "a degenerate outcome supports nothing");
  }
  const noLoro = runMacroFamily(mac, fx.pre.weights, fx.pre.windows);
  for (const id of MACRO_OUTCOME_IDS) if (noLoro.tests[id].loroOk !== null) assert.equal(noLoro.tests[id].loroOk, false);
});
